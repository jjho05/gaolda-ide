import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_CLI_PROFILES,
  ExternalCliSupervisor,
  RepositoryUntrustedError,
  buildMcpServerConfig,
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
});

describe("Declarative 2-Layer Adapter for All 5 CLIs & .gaolda/bus/ (Review Focus #5)", () => {
  it("exposes all 5 builtin CLIs, loads trusted .gaolda/harnesses/*.json overrides, and parses structured NDJSON safely", () => {
    expect(BUILTIN_CLI_PROFILES.map((p) => p.kind)).toEqual([
      "claude",
      "opencode",
      "codex",
      "pi",
      "gemini",
    ]);

    const repo = makeTempDir("gaolda-cli-profiles-");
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

    // Untrusted repo ignores custom harness
    const untrusted = discoverAvailableClis({ repoPath: repo, repoTrusted: false });
    expect(untrusted.some((c) => c.id === "my-custom-cli")).toBe(false);

    // Trusted repo loads custom harness and resolves process.execPath as installed
    const trusted = discoverAvailableClis({ repoPath: repo, repoTrusted: true });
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
});
