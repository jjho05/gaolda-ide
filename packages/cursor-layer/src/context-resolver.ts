import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import {
  type ContextMention,
  type ContextMentionKind,
  ContextMentionSchema,
  type ResolvedContextItem,
  ResolvedContextItemSchema,
} from "@gaolda/contracts";

const execFileAsync = promisify(execFile);

const MENTION_RE = /@(file|folder|symbol|git|terminal|docs|web)(?::([^\s,;)\]]+))?/gi;
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "lib", ".turbo", "target", ".gaolda"]);

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Extracts structured `@file`, `@folder`, `@symbol`, `@git`, `@terminal`, `@docs`, and `@web`
 * mentions from a Composer prompt.
 */
export function parseContextMentions(prompt: string): ContextMention[] {
  const results: ContextMention[] = [];
  const seen = new Set<string>();
  for (const match of prompt.matchAll(MENTION_RE)) {
    const kind = (match[1] ?? "").toLowerCase() as ContextMentionKind;
    const target = (match[2] ?? "").trim();
    const raw = match[0];
    const key = `${kind}:${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(ContextMentionSchema.parse({ kind, target, raw }));
  }
  return results;
}

function safeResolveInsideRepo(repoRoot: string, relTarget: string): string {
  const root = path.resolve(repoRoot);
  const resolved = path.resolve(root, relTarget);
  const rel = path.relative(root, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Context path "${relTarget}" escapes repository root`);
  }
  return resolved;
}

function readBoundedTextFile(
  absPath: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  const stat = fs.statSync(absPath);
  const limit = Math.max(1024, Math.floor(maxBytes));
  if (stat.size <= limit) {
    return { text: fs.readFileSync(absPath, "utf8"), truncated: false };
  }
  const buf = Buffer.allocUnsafe(limit);
  const fd = fs.openSync(absPath, "r");
  try {
    const bytesRead = fs.readSync(fd, buf, 0, limit, 0);
    return { text: buf.subarray(0, bytesRead).toString("utf8"), truncated: true };
  } finally {
    fs.closeSync(fd);
  }
}

function isBlockedPrivateIp(ip: string): boolean {
  const normalized = ip
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map((n) => Number.parseInt(n, 10));
    const [a = 0, b = 0] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("::ffff:")) {
      return isBlockedPrivateIp(normalized.slice(7));
    }
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // ULA fc00::/7
    if (
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true; // link-local fe80::/10
    }
    return false;
  }
  return false;
}

/**
 * Validates that a remote `@web:` / `@docs:` URL does not target loopback, RFC1918 private LAN,
 * link-local, or cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`, etc.).
 */
export async function validateSafeRemoteContextUrl(
  rawUrl: string,
  opts: { skipDnsLookup?: boolean } = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid remote context URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}" for remote context`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Remote context URL must not contain embedded credentials");
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname === "metadata.google.internal" ||
    isBlockedPrivateIp(hostname)
  ) {
    throw new Error(`SSRF blocked: private or metadata host "${hostname}" is not allowed`);
  }

  if (!opts.skipDnsLookup && net.isIP(hostname) === 0) {
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      for (const addr of addresses) {
        if (isBlockedPrivateIp(addr.address)) {
          throw new Error(
            `SSRF blocked: host "${hostname}" resolved to private/link-local IP "${addr.address}"`,
          );
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("SSRF blocked:")) {
        throw err;
      }
      // Unresolvable host will fail cleanly in fetch()
    }
  }
  return parsed;
}

function truncateToTokens(
  content: string,
  maxTokens: number,
): { text: string; truncated: boolean } {
  const maxChars = Math.max(64, maxTokens * 4);
  if (content.length <= maxChars) {
    return { text: content, truncated: false };
  }
  return {
    text: `${content.slice(0, maxChars)}\n... [truncated to fit context budget]`,
    truncated: true,
  };
}

function searchSymbolInWorkspace(repoRoot: string, symbolName: string, maxHits = 12): string {
  if (!symbolName) return "";
  const escaped = symbolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declRe = new RegExp(
    `(?:export\\s+)?(?:async\\s+)?(?:function|class|interface|type|const|let|var|def|fn|struct|enum)\\s+${escaped}\\b|\\b${escaped}\\s*[:=(]`,
  );

  const hits: string[] = [];
  const stack: string[] = [repoRoot];

  while (stack.length > 0 && hits.length < maxHits) {
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (hits.length >= maxHits) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        if (!/\.(ts|tsx|js|jsx|mjs|cjs|rs|py|go|java|css|json|md)$/i.test(entry.name)) continue;
        try {
          const stat = fs.statSync(full);
          if (stat.size > 256 * 1024) continue;
          const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
          const rel = path.relative(repoRoot, full).split(path.sep).join("/");
          for (let i = 0; i < lines.length && hits.length < maxHits; i++) {
            const line = lines[i] ?? "";
            if (declRe.test(line)) {
              const snippet = lines
                .slice(Math.max(0, i - 1), Math.min(lines.length, i + 4))
                .join("\n");
              hits.push(`${rel}:${i + 1}\n${snippet}`);
            }
          }
        } catch {
          // ignore unreadable file
        }
      }
    }
  }

  return hits.join("\n---\n");
}

export interface ResolveContextOptions {
  repoPath: string;
  mentions: readonly ContextMention[];
  maxTotalTokens?: number;
  offlineMode?: boolean;
  terminalOutput?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Resolves `@file`, `@folder`, `@symbol`, `@git`, `@terminal`, `@docs`, and `@web` mentions
 * within a strict token budget (protecting Eco 8 GB hosts) and fails closed on remote fetches
 * when `offlineMode === true`.
 */
export async function resolveContextMentions(
  opts: ResolveContextOptions,
): Promise<ResolvedContextItem[]> {
  const repoRoot = path.resolve(opts.repoPath);
  const maxTotalTokens = opts.maxTotalTokens ?? 6_000;
  const offlineMode = opts.offlineMode ?? false;
  const fetchFn = opts.fetchImpl ?? fetch;

  let remainingTokens = maxTotalTokens;
  const resolved: ResolvedContextItem[] = [];

  for (const mention of opts.mentions) {
    if (remainingTokens <= 32) break;
    const perItemBudget = Math.min(remainingTokens, Math.max(256, Math.floor(maxTotalTokens / 2)));

    if (mention.kind === "file") {
      if (!mention.target) continue;
      const abs = safeResolveInsideRepo(repoRoot, mention.target);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        throw new Error(`Referenced file not found: ${mention.target}`);
      }
      const bounded = readBoundedTextFile(abs, Math.max(16_384, perItemBudget * 5));
      const truncatedResult = truncateToTokens(bounded.text, perItemBudget);
      const text =
        bounded.truncated && !truncatedResult.truncated
          ? `${truncatedResult.text}\n... [truncated to fit context budget]`
          : truncatedResult.text;
      const truncated = bounded.truncated || truncatedResult.truncated;
      const tokens = estimateTokens(text);
      remainingTokens -= tokens;
      resolved.push(
        ResolvedContextItemSchema.parse({
          kind: "file",
          target: mention.target,
          label: `@file:${mention.target}`,
          content: text,
          estimatedTokens: tokens,
          truncated,
        }),
      );
    } else if (mention.kind === "folder") {
      const targetDir = mention.target || ".";
      const abs = safeResolveInsideRepo(repoRoot, targetDir);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
        throw new Error(`Referenced folder not found: ${targetDir}`);
      }
      const treeLines: string[] = [];
      const entries = fs.readdirSync(abs, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (SKIP_DIRS.has(e.name)) continue;
        treeLines.push(e.isDirectory() ? `${e.name}/` : e.name);
      }
      const { text, truncated } = truncateToTokens(treeLines.join("\n"), perItemBudget);
      const tokens = estimateTokens(text);
      remainingTokens -= tokens;
      resolved.push(
        ResolvedContextItemSchema.parse({
          kind: "folder",
          target: targetDir,
          label: `@folder:${targetDir}`,
          content: text,
          estimatedTokens: tokens,
          truncated,
        }),
      );
    } else if (mention.kind === "symbol") {
      const hits = searchSymbolInWorkspace(repoRoot, mention.target);
      const body = hits || `No symbol matches found for "${mention.target}".`;
      const { text, truncated } = truncateToTokens(body, perItemBudget);
      const tokens = estimateTokens(text);
      remainingTokens -= tokens;
      resolved.push(
        ResolvedContextItemSchema.parse({
          kind: "symbol",
          target: mention.target,
          label: `@symbol:${mention.target}`,
          content: text,
          estimatedTokens: tokens,
          truncated,
        }),
      );
    } else if (mention.kind === "git") {
      let gitBody = "";
      try {
        const [{ stdout: statusOut }, { stdout: diffOut }] = await Promise.all([
          execFileAsync("git", ["status", "--short"], { cwd: repoRoot, windowsHide: true }),
          execFileAsync("git", ["diff", "--stat"], { cwd: repoRoot, windowsHide: true }),
        ]);
        gitBody = `Status:\n${statusOut.trim() || "(clean)"}\n\nDiff Stat:\n${diffOut.trim() || "(none)"}`;
      } catch (err) {
        gitBody = `Git unavailable: ${err instanceof Error ? err.message : String(err)}`;
      }
      const { text, truncated } = truncateToTokens(gitBody, perItemBudget);
      const tokens = estimateTokens(text);
      remainingTokens -= tokens;
      resolved.push(
        ResolvedContextItemSchema.parse({
          kind: "git",
          target: mention.target || "status",
          label: "@git",
          content: text,
          estimatedTokens: tokens,
          truncated,
        }),
      );
    } else if (mention.kind === "terminal") {
      const termText = opts.terminalOutput?.trim() || "(no recent terminal output)";
      const { text, truncated } = truncateToTokens(termText, perItemBudget);
      const tokens = estimateTokens(text);
      remainingTokens -= tokens;
      resolved.push(
        ResolvedContextItemSchema.parse({
          kind: "terminal",
          target: mention.target || "latest",
          label: "@terminal",
          content: text,
          estimatedTokens: tokens,
          truncated,
        }),
      );
    } else if (mention.kind === "docs" || mention.kind === "web") {
      const isRemoteUrl = /^https?:\/\//i.test(mention.target);
      if (mention.kind === "docs" && !isRemoteUrl && mention.target) {
        // Local markdown doc inside repo works 100% offline
        const abs = safeResolveInsideRepo(repoRoot, mention.target);
        const raw =
          fs.existsSync(abs) && fs.statSync(abs).isFile()
            ? readBoundedTextFile(abs, Math.max(16_384, perItemBudget * 5)).text
            : "";
        const { text, truncated } = truncateToTokens(raw || "(doc not found)", perItemBudget);
        const tokens = estimateTokens(text);
        remainingTokens -= tokens;
        resolved.push(
          ResolvedContextItemSchema.parse({
            kind: "docs",
            target: mention.target,
            label: `@docs:${mention.target}`,
            content: text,
            estimatedTokens: tokens,
            truncated,
          }),
        );
        continue;
      }

      if (offlineMode) {
        throw new Error(
          `Offline Mode active: remote @${mention.kind} fetch ("${mention.target}") is blocked.`,
        );
      }
      if (!isRemoteUrl) {
        throw new Error(`@${mention.kind} requires a valid http(s) URL`);
      }

      await validateSafeRemoteContextUrl(mention.target, {
        skipDnsLookup: opts.fetchImpl !== undefined,
      });

      const res = await fetchFn(mention.target, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        throw new Error(`Failed to fetch @${mention.kind} URL (${res.status})`);
      }
      const rawText = (await res.text())
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const { text, truncated } = truncateToTokens(rawText, perItemBudget);
      const tokens = estimateTokens(text);
      remainingTokens -= tokens;
      resolved.push(
        ResolvedContextItemSchema.parse({
          kind: mention.kind,
          target: mention.target,
          label: `@${mention.kind}:${mention.target}`,
          content: text,
          estimatedTokens: tokens,
          truncated,
        }),
      );
    }
  }

  return resolved;
}
