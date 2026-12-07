import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_CLI_PROFILES,
  ExternalCliSupervisor,
  RepositoryUntrustedError,
  buildEnrichedPath,
  buildMcpServerConfig,
  callMcpServerTool,
  discoverAvailableClis,
  evaluateTrustGrant,
  importExternalMcpConfigs,
  listBusMessages,
  listMcpServerTools,
  parseStructuredCliLine,
  publishBusMessage,
  validateMcpUrl,
} from "../src/index.js";

const tempDirs: string[] = [];
const supervisors: ExternalCliSupervisor[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (supervisors.length > 0) {
    await supervisors.pop()?.dispose();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("MCP Manager & Multi-IDE Importer", () => {
  it("imports MCP configs from Claude, Cursor, and VS Code while stripping raw secret values", () => {
    const repo = makeTempDir("gaolda-mcp-repo-");
    const home = makeTempDir("gaolda-mcp-home-");

    fs.writeFileSync(
      path.join(repo, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          filesystem: {
            command: "npx",
            args: ["-y", "mcp-fs"],
            env: { SECRET_TOKEN: "super-secret-value-123" },
          },
        },
      }),
    );
    fs.mkdirSync(path.join(repo, ".cursor"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          localApi: { url: "http://127.0.0.1:9001/mcp", type: "http" },
        },
      }),
    );
    fs.mkdirSync(path.join(repo, ".vscode"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".vscode", "mcp.json"),
      JSON.stringify({
        servers: {
          docsSse: { url: "https://docs.example.com/sse", transport: "sse" },
        },
      }),
    );

    const res = importExternalMcpConfigs({ projectId: "proj-1", repoPath: repo, homeDir: home });
    expect(res.imported).toHaveLength(3);
    const fsServer = res.imported.find((s) => s.name === "filesystem");
    expect(fsServer?.envKeys).toEqual(["SECRET_TOKEN"]);
    expect(JSON.stringify(res)).not.toContain("super-secret-value-123");
  });

  it("blocks remote MCP URLs in Offline Mode, gates project MCPs behind Trust Grant, and probes stdio tools/list", async () => {
    expect(() => validateMcpUrl("https://remote.example.com/mcp", true)).toThrow(/Offline Mode/i);
    expect(validateMcpUrl("http://127.0.0.1:8787/mcp", true).hostname).toBe("127.0.0.1");

    const repo = makeTempDir("gaolda-mcp-stdio-");
    const fakeMcp = path.join(repo, "fake-mcp.mjs");
    fs.writeFileSync(
      fakeMcp,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05" } }) + "\\n");
  } else if (req.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "read_schema", description: "Reads DB schema" }] } }) + "\\n");
  }
});
`,
      "utf8",
    );

    const server = buildMcpServerConfig({
      projectId: "proj-1",
      name: "fake-stdio",
      transport: "stdio",
      command: process.execPath,
      args: [fakeMcp],
      envKeys: [],
      enabled: true,
      source: "repo",
    });

    // Untrusted repo is blocked
    await expect(
      listMcpServerTools({ server, repoPath: repo, storedTrustApproval: null }),
    ).rejects.toBeInstanceOf(RepositoryUntrustedError);

    // After Trust Grant approval, stdio tools/list succeeds
    const grant = evaluateTrustGrant("proj-1", repo, null);
    const tools = await listMcpServerTools({
      server,
      repoPath: repo,
      storedTrustApproval: {
        approvedHash: grant.currentHash,
        approvedAt: "2026-12-01T15:00:00.000Z",
      },
    });
    expect(tools).toEqual([{ name: "read_schema", description: "Reads DB schema" }]);
  });

  it("Sprint 3: enforces MCP notifications/initialized handshake, executes tools/call, and supports SSE endpoint discovery", async () => {
    const repo = makeTempDir("gaolda-mcp-s3-");
    const strictMcp = path.join(repo, "strict-mcp.mjs");
    fs.writeFileSync(
      strictMcp,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let initializedNotified = false;
rl.on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05" } }) + "\\n");
  } else if (req.method === "notifications/initialized") {
    initializedNotified = true;
  } else if (req.method === "tools/call") {
    if (!initializedNotified) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, error: { code: -32002, message: "Missing notifications/initialized" } }) + "\\n");
      return;
    }
    const text = "echo:" + String(req.params?.arguments?.msg ?? "");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { content: [{ type: "text", text }], isError: false } }) + "\\n");
  }
});
`,
      "utf8",
    );

    const server = buildMcpServerConfig({
      projectId: "proj-1",
      name: "strict-stdio",
      transport: "stdio",
      command: process.execPath,
      args: [strictMcp],
      envKeys: [],
      enabled: true,
      source: "repo",
    });

    const grant = evaluateTrustGrant("proj-1", repo, null);
    const callRes = await callMcpServerTool({
      server,
      toolName: "echo_msg",
      arguments: { msg: "hola-gaolda" },
      repoPath: repo,
      storedTrustApproval: {
        approvedHash: grant.currentHash,
        approvedAt: "2026-12-06T12:00:00.000Z",
      },
    });
    expect(callRes.isError).toBe(false);
    expect(callRes.content).toEqual([{ type: "text", text: "echo:hola-gaolda" }]);

    // SSE transport endpoint discovery + POST tools/list
    const sseServer = buildMcpServerConfig({
      projectId: null,
      name: "local-sse",
      transport: "sse",
      url: "http://127.0.0.1:9911/sse",
      enabled: true,
      source: "gaolda",
    });

    const calls: string[] = [];
    const mockFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const target = String(input);
      calls.push(`${init?.method ?? "GET"} ${target}`);
      if ((init?.method ?? "GET") === "GET") {
        return new Response("event: endpoint\ndata: /messages?sessionId=abc\n\n", {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: { tools: [{ name: "sse_ping", description: "Ping via SSE" }] },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const sseTools = await listMcpServerTools({
      server: sseServer,
      repoPath: null,
      storedTrustApproval: null,
      offlineMode: true,
      fetchImpl: mockFetch as typeof fetch,
    });
    expect(sseTools).toEqual([{ name: "sse_ping", description: "Ping via SSE" }]);
    expect(calls[0]).toBe("GET http://127.0.0.1:9911/sse");
    expect(calls[1]).toBe("POST http://127.0.0.1:9911/messages?sessionId=abc");
  });
});

describe("Declarative 2-Layer Adapter for Built-In CLIs & .gaolda/bus/ (Review Focus #5)", () => {
  it("exposes all 7 builtin CLIs (including agy & shell), loads user/trusted repo harnesses, and parses structured NDJSON safely", () => {
    expect(BUILTIN_CLI_PROFILES.map((p) => p.kind)).toEqual([
      "claude",
      "opencode",
      "codex",
      "pi",
      "gemini",
      "agy",
      "shell",
    ]);

    const repo = makeTempDir("gaolda-cli-profiles-");
    const userHarnessesDir = makeTempDir("gaolda-user-harnesses-");
    fs.writeFileSync(
      path.join(userHarnessesDir, "global-tool.json"),
      JSON.stringify({
        id: "my-global-cli",
        kind: "custom",
        displayName: "My Global CLI",
        command: process.execPath,
        structuredArgs: ["-e", ""],
      }),
    );

    const harnessDir = path.join(repo, ".gaolda", "harnesses");
    fs.mkdirSync(harnessDir, { recursive: true });
    fs.writeFileSync(
      path.join(harnessDir, "custom.json"),
      JSON.stringify({
        id: "my-custom-cli",
        kind: "custom",
        displayName: "My Custom CLI",
        command: process.execPath,
        structuredArgs: ["-e", ""],
      }),
    );

    // Untrusted repo ignores custom repo harness, but loads user global harnesses
    const untrusted = discoverAvailableClis({
      repoPath: repo,
      repoTrusted: false,
      userHarnessesDir,
    });
    expect(untrusted.some((c) => c.id === "my-custom-cli")).toBe(false);
    expect(untrusted.find((c) => c.id === "my-global-cli")?.source).toBe("user");

    // Trusted repo loads custom harness and resolves process.execPath as installed
    const trusted = discoverAvailableClis({
      repoPath: repo,
      repoTrusted: true,
      userHarnessesDir,
    });
    const custom = trusted.find((c) => c.id === "my-custom-cli");
    expect(custom?.installed).toBe(true);
    expect(custom?.source).toBe("repo");

    // Malformed line never crashes parser
    expect(parseStructuredCliLine("s1", 0, "not-json output")).toEqual({
      card: null,
      resumeToken: null,
    });
    const parsed = parseStructuredCliLine(
      "s1",
      1,
      JSON.stringify({ type: "tool_call", tool_name: "bash", input: "ls", session_id: "res-9" }),
    );
    expect(parsed.resumeToken).toBe("res-9");
    expect(parsed.card?.kind).toBe("tool_call");
    expect(parsed.card?.toolName).toBe("bash");
  });

  it("streams Layer-1 Turn Cards, scrubs cloud API keys in Offline Mode, handles Layer-2 input/stop, and coordinates via .gaolda/bus/", async () => {
    const repo = makeTempDir("gaolda-cli-run-");
    const fakeCli = path.join(repo, "fake-cli.mjs");
    fs.writeFileSync(
      fakeCli,
      `
const hasCloudKey = Boolean(process.env.ANTHROPIC_API_KEY);
console.log("plain non-json banner");
console.log(JSON.stringify({ type: "assistant", text: "offline-key-present=" + hasCloudKey, session_id: "tok-42" }));
console.log(JSON.stringify({ type: "tool_result", tool_name: "grep", output: "3 matches" }));
`,
      "utf8",
    );

    const cards: string[] = [];
    const sup = new ExternalCliSupervisor({
      onTurnCard: (c) => cards.push(`${c.kind}:${c.content}`),
    });
    supervisors.push(sup);

    const sess = sup.startSession({
      projectId: "proj-1",
      cwd: repo,
      mode: "structured",
      prompt: "Check repo",
      offlineMode: true,
      extraEnv: { ANTHROPIC_API_KEY: "sk-must-be-scrubbed" },
      resolvedExecutable: process.execPath,
      profile: {
        id: "claude",
        kind: "claude",
        displayName: "Claude Code",
        command: process.execPath,
        structuredArgs: [fakeCli],
        promptArgFlag: null,
        resumeArgFlag: "--resume",
        ptyArgs: [],
        protocol: "ndjson",
        envAllowlist: [],
      },
    });

    const deadline = Date.now() + 5_000;
    while (sup.getLogs(sess.id).session?.status === "running" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }

    const logs = sup.getLogs(sess.id);
    expect(logs.session?.status).toBe("exited");
    expect(logs.session?.resumeToken).toBe("tok-42");
    expect(logs.rawLog).toContain("plain non-json banner");
    expect(cards.some((c) => c.includes("offline-key-present=false"))).toBe(true);
    expect(cards.some((c) => c.includes("tool_result:3 matches"))).toBe(true);

    // Layer-2 interactive echo + clean stop
    const echoCli = path.join(repo, "echo-cli.mjs");
    fs.writeFileSync(
      echoCli,
      `process.stdin.on("data", (d) => process.stdout.write("ECHO:" + d.toString())); setInterval(() => {}, 1000);`,
      "utf8",
    );
    const ptySess = sup.startSession({
      projectId: "proj-1",
      cwd: repo,
      mode: "pty",
      resolvedExecutable: process.execPath,
      profile: {
        id: "codex",
        kind: "codex",
        displayName: "Codex CLI",
        command: process.execPath,
        structuredArgs: [],
        promptArgFlag: null,
        resumeArgFlag: null,
        ptyArgs: [echoCli],
        protocol: "pty",
        envAllowlist: [],
      },
    });
    expect(sup.resize(ptySess.id, 100, 40)).toBe(true);
    expect(sup.sendInput(ptySess.id, "hello\n")).toBe(true);
    const echoDeadline = Date.now() + 3_000;
    while (!sup.getLogs(ptySess.id).rawLog.includes("ECHO:hello") && Date.now() < echoDeadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(sup.getLogs(ptySess.id).rawLog).toContain("ECHO:hello");
    await sup.stopSession(ptySess.id);

    // .gaolda/bus/ cross-session messaging
    publishBusMessage(repo, {
      projectId: "proj-1",
      sender: "claude",
      topic: "tests.passed",
      worktreeId: null,
      payload: { count: 12 },
    });
    const bus = listBusMessages(repo);
    expect(bus).toHaveLength(1);
    expect(bus[0]?.topic).toBe("tests.passed");
  });

  it("Sprint 3: allocates real POSIX kernel TTY in PTY mode, propagates busDir + envAllowlist, and resizes via TIOCSWINSZ", async () => {
    const repoRoot = makeTempDir("gaolda-pty-repo-");
    const worktreeCwd = makeTempDir("gaolda-pty-wt-");
    const sharedBusDir = path.join(repoRoot, ".gaolda", "bus");

    const probeCli = path.join(worktreeCwd, "probe-pty.mjs");
    fs.writeFileSync(
      probeCli,
      `
import tty from "node:tty";
console.log("IS_TTY=" + tty.isatty(0) + ";BUS=" + process.env.GAOLDA_BUS_DIR + ";ALLOWED=" + Boolean(process.env.OPENAI_API_KEY) + ";BLOCKED=" + Boolean(process.env.ANTHROPIC_API_KEY));
process.stdout.on("resize", () => {
  console.log("RESIZED=" + process.stdout.columns + "x" + process.stdout.rows);
});
setInterval(() => {}, 1000);
`,
      "utf8",
    );

    const sup = new ExternalCliSupervisor();
    supervisors.push(sup);

    const sess = sup.startSession({
      projectId: "proj-1",
      cwd: worktreeCwd,
      busDir: sharedBusDir,
      mode: "pty",
      offlineMode: false,
      extraEnv: {
        OPENAI_API_KEY: "sk-allowed-key",
        ANTHROPIC_API_KEY: "sk-disallowed-for-profile",
      },
      resolvedExecutable: process.execPath,
      profile: {
        id: "codex",
        kind: "codex",
        displayName: "Codex CLI",
        command: process.execPath,
        structuredArgs: [],
        promptArgFlag: null,
        resumeArgFlag: null,
        ptyArgs: [probeCli],
        protocol: "pty",
        envAllowlist: ["OPENAI_API_KEY"],
      },
      cols: 90,
      rows: 28,
    });

    const deadline = Date.now() + 5_000;
    while (!sup.getLogs(sess.id).rawLog.includes("IS_TTY=") && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }

    const initialLog = sup.getLogs(sess.id).rawLog;
    expect(initialLog).toContain(`BUS=${sharedBusDir}`);
    expect(initialLog).toContain("ALLOWED=true");
    expect(initialLog).toContain("BLOCKED=false");
    if (process.platform !== "win32") {
      expect(initialLog).toContain("IS_TTY=true");
      expect(sup.resize(sess.id, 132, 42)).toBe(true);
      const resizeDeadline = Date.now() + 3_000;
      while (
        !sup.getLogs(sess.id).rawLog.includes("RESIZED=132x42") &&
        Date.now() < resizeDeadline
      ) {
        await new Promise((r) => setTimeout(r, 30));
      }
      expect(sup.getLogs(sess.id).rawLog).toContain("RESIZED=132x42");
    }

    await sup.stopSession(sess.id);
  });

  it("buildEnrichedPath appends existing macOS/Linux/Windows CLI directories without duplicating or displacing user PATH", () => {
    const macExisting = new Set([
      "/Users/dev/.local/bin",
      "/Users/dev/.opencode/bin",
      "/opt/homebrew/bin",
      "/Users/dev/.nvm/versions/node",
      "/Users/dev/.nvm/versions/node/v22.14.0/bin",
    ]);
    const macPath = buildEnrichedPath("/usr/bin:/bin", {
      platform: "darwin",
      homeDir: "/Users/dev",
      env: {},
      existsSync: (d) => macExisting.has(d),
      readdirSync: (d) => (d === "/Users/dev/.nvm/versions/node" ? ["v20.11.0", "v22.14.0"] : []),
    });
    expect(macPath.split(":")).toEqual([
      "/usr/bin",
      "/bin",
      "/Users/dev/.local/bin",
      "/Users/dev/.opencode/bin",
      "/Users/dev/.nvm/versions/node/v22.14.0/bin",
      "/opt/homebrew/bin",
    ]);

    const winExisting = new Set([
      "C:\\Users\\dev\\AppData\\Roaming\\npm",
      "C:\\Users\\dev\\.local\\bin",
      "C:\\Users\\dev\\.opencode\\bin",
    ]);
    const winPath = buildEnrichedPath("C:\\Windows\\System32;c:\\users\\dev\\.local\\bin", {
      platform: "win32",
      homeDir: "C:\\Users\\dev",
      env: { APPDATA: "C:\\Users\\dev\\AppData\\Roaming" },
      existsSync: (d) => winExisting.has(d),
      readdirSync: () => [],
    });
    expect(winPath.split(";")).toEqual([
      "C:\\Windows\\System32",
      "c:\\users\\dev\\.local\\bin",
      "C:\\Users\\dev\\AppData\\Roaming\\npm",
      "C:\\Users\\dev\\.opencode\\bin",
    ]);
  });
});
