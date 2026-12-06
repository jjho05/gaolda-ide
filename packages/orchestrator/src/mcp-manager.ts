import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type McpImportResult,
  McpImportResultSchema,
  type McpServerConfig,
  McpServerConfigSchema,
  type McpServerInput,
  McpServerInputSchema,
  type McpSource,
  type McpToolInfo,
  McpToolInfoSchema,
} from "@gaolda/contracts";
import { type TrustApprovalRecord, assertRepositoryTrusted } from "./trust-grant.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function validateMcpUrl(rawUrl: string, offlineMode: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid MCP server URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported MCP URL protocol "${parsed.protocol}"; use http: or https:`);
  }
  if (offlineMode && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Offline Mode active: remote MCP server "${parsed.hostname}" is blocked (loopback only).`,
    );
  }
  return parsed;
}

/**
 * Normalizes and builds a persisted `McpServerConfig` from validated user or imported input.
 * Secret env values are NEVER persisted; only env key names are kept.
 */
export function buildMcpServerConfig(input: McpServerInput): McpServerConfig {
  const parsed = McpServerInputSchema.parse(input);
  const now = new Date().toISOString();
  const id =
    parsed.id ??
    crypto
      .createHash("sha256")
      .update(`${parsed.projectId ?? "global"}:${parsed.source}:${parsed.name}`)
      .digest("hex")
      .slice(0, 16);

  return McpServerConfigSchema.parse({
    id,
    projectId: parsed.projectId ?? null,
    name: parsed.name,
    transport: parsed.transport,
    command: parsed.transport === "stdio" ? (parsed.command ?? null) : null,
    args: parsed.transport === "stdio" ? parsed.args : [],
    url: parsed.transport === "stdio" ? null : (parsed.url ?? null),
    envKeys: Array.from(new Set(parsed.envKeys)).sort(),
    enabled: parsed.enabled,
    source: parsed.source,
    createdAt: now,
    updatedAt: now,
  });
}

interface RawExternalMcpEntry {
  command?: unknown;
  args?: unknown;
  url?: unknown;
  type?: unknown;
  transport?: unknown;
  env?: unknown;
}

function extractRawEntries(rawJson: unknown): Record<string, RawExternalMcpEntry> {
  if (!rawJson || typeof rawJson !== "object") return {};
  const obj = rawJson as Record<string, unknown>;
  const container =
    (obj.mcpServers && typeof obj.mcpServers === "object"
      ? obj.mcpServers
      : obj.servers && typeof obj.servers === "object"
        ? obj.servers
        : null) ?? null;
  if (!container || typeof container !== "object") return {};
  return container as Record<string, RawExternalMcpEntry>;
}

export interface ImportMcpConfigsOptions {
  projectId: string | null;
  repoPath?: string | null;
  homeDir?: string;
  extraConfigFiles?: Array<{ filePath: string; source: McpSource }>;
}

/**
 * Imports MCP server definitions from Claude (`.mcp.json` / `~/.claude.json`),
 * Cursor (`.cursor/mcp.json` / `~/.cursor/mcp.json`), and VS Code (`.vscode/mcp.json`).
 * Strips raw secret values from `env` maps and retains only `envKeys`.
 */
export function importExternalMcpConfigs(opts: ImportMcpConfigsOptions): McpImportResult {
  const home = opts.homeDir ?? os.homedir();
  const candidates: Array<{ filePath: string; source: McpSource; projectId: string | null }> = [];

  if (opts.repoPath) {
    const repoRoot = path.resolve(opts.repoPath);
    candidates.push(
      { filePath: path.join(repoRoot, ".mcp.json"), source: "claude", projectId: opts.projectId },
      {
        filePath: path.join(repoRoot, ".gaolda", "mcp.json"),
        source: "repo",
        projectId: opts.projectId,
      },
      {
        filePath: path.join(repoRoot, ".cursor", "mcp.json"),
        source: "cursor",
        projectId: opts.projectId,
      },
      {
        filePath: path.join(repoRoot, ".vscode", "mcp.json"),
        source: "vscode",
        projectId: opts.projectId,
      },
    );
  }

  candidates.push(
    { filePath: path.join(home, ".claude.json"), source: "claude", projectId: null },
    { filePath: path.join(home, ".cursor", "mcp.json"), source: "cursor", projectId: null },
  );

  for (const extra of opts.extraConfigFiles ?? []) {
    candidates.push({
      filePath: path.resolve(extra.filePath),
      source: extra.source,
      projectId: opts.projectId,
    });
  }

  const imported: McpServerConfig[] = [];
  const skipped: Array<{ name: string; source: McpSource; reason: string }> = [];
  const sourcesScanned: string[] = [];
  const seenKey = new Set<string>();

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate.filePath)) continue;
    sourcesScanned.push(candidate.filePath);

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(fs.readFileSync(candidate.filePath, "utf8"));
    } catch (err) {
      skipped.push({
        name: path.basename(candidate.filePath),
        source: candidate.source,
        reason: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    const entries = extractRawEntries(parsedJson);
    for (const [name, entry] of Object.entries(entries)) {
      const dedupKey = `${candidate.projectId ?? "global"}:${name.toLowerCase()}`;
      if (seenKey.has(dedupKey)) {
        skipped.push({ name, source: candidate.source, reason: "Duplicate MCP server name" });
        continue;
      }

      const envKeys =
        entry.env && typeof entry.env === "object"
          ? Object.keys(entry.env as Record<string, unknown>).filter((k) => k.trim().length > 0)
          : [];

      const rawUrl = typeof entry.url === "string" && entry.url.trim() ? entry.url.trim() : null;
      const rawCommand =
        typeof entry.command === "string" && entry.command.trim() ? entry.command.trim() : null;
      const rawArgs = Array.isArray(entry.args)
        ? entry.args.filter((a): a is string => typeof a === "string")
        : [];
      const explicitType =
        typeof entry.type === "string"
          ? entry.type.toLowerCase()
          : typeof entry.transport === "string"
            ? entry.transport.toLowerCase()
            : null;

      let transport: "stdio" | "http" | "sse";
      if (rawUrl) {
        transport = explicitType === "sse" ? "sse" : "http";
      } else if (rawCommand) {
        transport = "stdio";
      } else {
        skipped.push({
          name,
          source: candidate.source,
          reason: "Missing both command (stdio) and url (http/sse)",
        });
        continue;
      }

      try {
        const cfg = buildMcpServerConfig({
          projectId: candidate.projectId,
          name,
          transport,
          command: rawCommand,
          args: rawArgs,
          url: rawUrl,
          envKeys,
          enabled: true,
          source: candidate.source,
        });
        seenKey.add(dedupKey);
        imported.push(cfg);
      } catch (err) {
        skipped.push({
          name,
          source: candidate.source,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return McpImportResultSchema.parse({
    imported,
    skipped,
    sourcesScanned,
  });
}

export interface ProbeMcpToolsOptions {
  server: McpServerConfig;
  repoPath?: string | null;
  storedTrustApproval?: TrustApprovalRecord | null;
  offlineMode?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface CallMcpToolOptions extends ProbeMcpToolsOptions {
  toolName: string;
  arguments?: Record<string, unknown>;
}

export interface McpToolCallResult {
  content: unknown[];
  isError: boolean;
  raw?: unknown;
}

function killStdioProcessGroup(child: ReturnType<typeof spawn>): void {
  const pid = child.pid;
  if (pid && pid > 0 && process.platform !== "win32") {
    try {
      process.kill(-pid, "SIGKILL");
      return;
    } catch {
      // fall back to direct kill
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // already dead
  }
}

async function runHttpOrSseMcpRpc(opts: {
  server: McpServerConfig;
  offlineMode: boolean;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  method: string;
  params: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const { server, offlineMode, timeoutMs, fetchImpl, method, params } = opts;
  if (!server.url) {
    throw new Error(`MCP server "${server.name}" has no URL configured.`);
  }
  const url = validateMcpUrl(server.url, offlineMode);

  // Real SSE transport: discover message endpoint via `event: endpoint` when transport === "sse",
  // falling back gracefully to direct JSON-RPC POST if the server responds directly with JSON.
  let postUrl = url.toString();
  if (server.transport === "sse") {
    try {
      const sseController = new AbortController();
      const sseTimer = setTimeout(() => sseController.abort(), Math.min(2500, timeoutMs));
      sseTimer.unref?.();
      try {
        const sseRes = await fetchImpl(url.toString(), {
          method: "GET",
          headers: { Accept: "text/event-stream" },
          signal: sseController.signal,
        });
        const contentType = sseRes.headers.get("content-type")?.toLowerCase() ?? "";
        if (sseRes.ok && contentType.includes("text/event-stream") && sseRes.body) {
          const reader = sseRes.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          let eventType = "";
          for (let i = 0; i < 16; i++) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split(/\r?\n/);
            buf = lines.pop() ?? "";
            let foundEndpoint: string | null = null;
            for (const line of lines) {
              if (line.startsWith("event:")) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith("data:") && eventType === "endpoint") {
                const candidate = line.slice(5).trim();
                if (candidate) {
                  foundEndpoint = new URL(candidate, url).toString();
                  break;
                }
              }
            }
            if (foundEndpoint) {
              validateMcpUrl(foundEndpoint, offlineMode);
              postUrl = foundEndpoint;
              break;
            }
          }
          await reader.cancel().catch(() => undefined);
        }
      } finally {
        clearTimeout(sseTimer);
        sseController.abort();
      }
    } catch {
      // Fallback to direct POST against server.url for JSON-over-HTTP SSE endpoints
    }
  }

  const res = await fetchImpl(postUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`MCP HTTP server "${server.name}" responded with HTTP ${res.status}`);
  }
  const resType = res.headers.get("content-type")?.toLowerCase() ?? "";
  let payload: { result?: Record<string, unknown>; error?: { message?: string } };
  if (resType.includes("text/event-stream")) {
    const text = await res.text();
    const dataLine = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith("data:"));
    if (!dataLine) {
      throw new Error(`MCP SSE server "${server.name}" returned empty event stream`);
    }
    payload = JSON.parse(dataLine.slice(5).trim()) as typeof payload;
  } else {
    payload = (await res.json()) as typeof payload;
  }
  if (payload.error) {
    throw new Error(payload.error.message ?? `MCP server "${server.name}" returned an error`);
  }
  return payload.result ?? {};
}

async function runStdioMcpRpc(opts: {
  server: McpServerConfig;
  repoPath?: string | null;
  timeoutMs: number;
  method: string;
  params: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const { server, repoPath, timeoutMs, method, params } = opts;
  if (!server.command) {
    throw new Error(`MCP stdio server "${server.name}" has no command configured.`);
  }

  const safeEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    SystemRoot: process.env.SystemRoot,
    TMPDIR: process.env.TMPDIR,
    TEMP: process.env.TEMP,
  };
  for (const key of server.envKeys) {
    if (process.env[key] !== undefined) {
      safeEnv[key] = process.env[key];
    }
  }

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = spawn(server.command as string, server.args, {
      cwd: repoPath ? path.resolve(repoPath) : undefined,
      shell: false,
      detached: process.platform !== "win32",
      windowsHide: true,
      env: safeEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let initialized = false;
    let buffer = "";
    let stderr = "";

    const cleanup = () => {
      clearTimeout(timer);
      killStdioProcessGroup(child);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (result: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const timer = setTimeout(() => {
      fail(new Error(`Timed out waiting for MCP stdio server "${server.name}" (${timeoutMs}ms)`));
    }, timeoutMs);
    timer.unref?.();

    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < 16 * 1024) {
        stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      }
    });

    child.stdout?.on("data", (chunk: Buffer | string) => {
      buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number | string;
            result?: Record<string, unknown>;
            error?: { message?: string };
          };
          // Step 1: Wait for `initialize` response (id=1), then send `notifications/initialized` + target method (id=2)
          if (msg.id === 1 && !initialized) {
            if (msg.error) {
              fail(new Error(msg.error.message ?? "MCP initialize error"));
              return;
            }
            initialized = true;
            const initializedNotif = JSON.stringify({
              jsonrpc: "2.0",
              method: "notifications/initialized",
              params: {},
            });
            const req = JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method,
              params,
            });
            child.stdin?.write(`${initializedNotif}\n${req}\n`);
            continue;
          }
          if (msg.id === 2) {
            if (msg.error) {
              fail(new Error(msg.error.message ?? `MCP ${method} error`));
              return;
            }
            succeed(msg.result ?? {});
            return;
          }
        } catch {
          // ignore non-JSON stdout lines
        }
      }
    });

    child.once("error", (err) => fail(err));
    child.once("exit", (code) => {
      if (!settled) {
        fail(
          new Error(
            `MCP stdio server "${server.name}" exited (code=${code ?? "null"}) before returning ${method}${stderr ? `: ${stderr.trim()}` : ""}`,
          ),
        );
      }
    });

    const initReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "gaolda-ide", version: "0.1.0" },
      },
    });
    child.stdin?.write(`${initReq}\n`);
  });
}

/**
 * Probes an MCP server (`stdio` with full initialize → notifications/initialized → tools/list
 * handshake OR `http`/`sse`) for its declared tool list.
 * Enforces Repository Trust Grant for project-scoped servers and Offline Mode for non-loopback URLs.
 */
export async function listMcpServerTools(opts: ProbeMcpToolsOptions): Promise<McpToolInfo[]> {
  const { server } = opts;
  if (!server.enabled) {
    throw new Error(`MCP server "${server.name}" is disabled.`);
  }

  if (server.projectId && opts.repoPath) {
    assertRepositoryTrusted(
      server.projectId,
      opts.repoPath,
      opts.storedTrustApproval ?? null,
      `mcp.listTools(${server.name})`,
    );
  }

  const timeoutMs = opts.timeoutMs ?? 8_000;
  const result =
    server.transport === "http" || server.transport === "sse"
      ? await runHttpOrSseMcpRpc({
          server,
          offlineMode: opts.offlineMode ?? false,
          timeoutMs,
          fetchImpl: opts.fetchImpl ?? fetch,
          method: "tools/list",
          params: {},
        })
      : await runStdioMcpRpc({
          server,
          repoPath: opts.repoPath,
          timeoutMs,
          method: "tools/list",
          params: {},
        });

  const tools = Array.isArray(result.tools) ? result.tools : [];
  return tools.map((t) => McpToolInfoSchema.parse(t));
}

/**
 * Invokes an MCP tool (`tools/call`) on a trusted & enabled `stdio`, `http`, or `sse` MCP server.
 */
export async function callMcpServerTool(opts: CallMcpToolOptions): Promise<McpToolCallResult> {
  const { server, toolName } = opts;
  if (!server.enabled) {
    throw new Error(`MCP server "${server.name}" is disabled.`);
  }
  if (!toolName || toolName.trim().length === 0) {
    throw new Error("toolName must not be blank.");
  }

  if (server.projectId && opts.repoPath) {
    assertRepositoryTrusted(
      server.projectId,
      opts.repoPath,
      opts.storedTrustApproval ?? null,
      `mcp.callTool(${server.name}:${toolName})`,
    );
  }

  const timeoutMs = opts.timeoutMs ?? 15_000;
  const params = { name: toolName.trim(), arguments: opts.arguments ?? {} };
  const result =
    server.transport === "http" || server.transport === "sse"
      ? await runHttpOrSseMcpRpc({
          server,
          offlineMode: opts.offlineMode ?? false,
          timeoutMs,
          fetchImpl: opts.fetchImpl ?? fetch,
          method: "tools/call",
          params,
        })
      : await runStdioMcpRpc({
          server,
          repoPath: opts.repoPath,
          timeoutMs,
          method: "tools/call",
          params,
        });

  return {
    content: Array.isArray(result.content) ? result.content : [],
    isError: result.isError === true,
    raw: result,
  };
}
