import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { normalizeRepoPath } from "@gaolda/contracts";
import { createDaemonServer, readValidDiscovery, stopDaemon } from "@gaolda/daemon";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GaoldaRpcClient, GaoldaRpcError } from "../src/client.js";
import { runCli } from "../src/commands.js";
import {
  GaoldaRpcClient as IndexClient,
  GaoldaRpcError as IndexError,
  runCli as indexRunCli,
} from "../src/index.js";

describe("gaolda CLI headless commands", () => {
  let srv: ReturnType<typeof createDaemonServer> | null = null;
  const tempDirs: string[] = [];
  const spawnedRunDirs: string[] = [];

  function makeTempRunDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-cli-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const dir of spawnedRunDirs.splice(0)) {
      await stopDaemon(dir).catch(() => undefined);
    }
    if (srv) {
      await srv.stop();
      srv = null;
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("queries status, registers/lists/removes projects, and switches hardware profile via --json", async () => {
    const runDir = makeTempRunDir();
    srv = createDaemonServer({ runDir, dbPath: path.join(runDir, "gaolda.sqlite") });
    await srv.start();

    const st = await runCli(["status", "--json"], { runDir });
    expect(st.exitCode).toBe(0);
    expect(st.stderr).toBe("");
    const parsedStatus = JSON.parse(st.stdout) as { pid: number; protocolVersion: string };
    expect(parsedStatus.pid).toBe(process.pid);
    expect(parsedStatus.protocolVersion).toBeTruthy();

    const hwInitial = await runCli(["hardware", "--json"], { runDir });
    expect(hwInitial.exitCode).toBe(0);
    const initialSnap = JSON.parse(hwInitial.stdout) as {
      totalRamMb: number;
      activeProfile: string;
    };
    expect(initialSnap.totalRamMb).toBeGreaterThan(0);

    const hwEco = await runCli(["hardware", "--profile", "eco", "--json"], { runDir });
    expect(hwEco.exitCode).toBe(0);
    const ecoSnap = JSON.parse(hwEco.stdout) as { activeProfile: string };
    expect(ecoSnap.activeProfile).toBe("eco");

    const hwPerf = await runCli(["hardware", "--profile=performance", "--json"], { runDir });
    expect(hwPerf.exitCode).toBe(0);
    const perfSnap = JSON.parse(hwPerf.stdout) as { activeProfile: string };
    expect(perfSnap.activeProfile).toBe("performance");

    const add = await runCli(["projects", "add", "/tmp/demo-app", "--name", "Demo App", "--json"], {
      runDir,
    });
    expect(add.exitCode).toBe(0);
    const added = JSON.parse(add.stdout) as { id: string; name: string; path: string };
    expect(added.name).toBe("Demo App");
    expect(added.path).toBe("/tmp/demo-app");

    const list = await runCli(["projects", "list", "--json"], { runDir });
    expect(list.exitCode).toBe(0);
    const projects = JSON.parse(list.stdout) as Array<{ id: string; name: string }>;
    expect(projects).toHaveLength(1);
    expect(projects[0]?.id).toBe(added.id);

    const remove = await runCli(["projects", "remove", added.id, "--json"], { runDir });
    expect(remove.exitCode).toBe(0);
    expect(JSON.parse(remove.stdout)).toEqual({ removed: true });

    const listAfter = await runCli(["projects", "list", "--json"], { runDir });
    expect(listAfter.exitCode).toBe(0);
    expect(JSON.parse(listAfter.stdout)).toEqual([]);
  });

  it("renders human-readable aligned tables and summaries when --json is omitted", async () => {
    const runDir = makeTempRunDir();
    srv = createDaemonServer({ runDir, dbPath: path.join(runDir, "gaolda.sqlite") });
    await srv.start();

    const st = await runCli(["status"], { runDir });
    expect(st.exitCode).toBe(0);
    expect(st.stdout).toContain(String(process.pid));
    expect(st.stdout).toContain("PID");

    const hw = await runCli(["hardware"], { runDir });
    expect(hw.exitCode).toBe(0);
    expect(hw.stdout).toContain("GPU");
    expect(hw.stdout).toContain("Active Profile");

    const emptyList = await runCli(["projects", "list"], { runDir });
    expect(emptyList.exitCode).toBe(0);
    expect(emptyList.stdout).toContain("No projects registered");

    const add = await runCli(["projects", "add", "/tmp/human-proj"], { runDir });
    expect(add.exitCode).toBe(0);
    expect(add.stdout).toContain("human-proj");

    const list = await runCli(["projects", "list"], { runDir });
    expect(list.exitCode).toBe(0);
    expect(list.stdout).toContain("ID");
    expect(list.stdout).toContain("NAME");
    expect(list.stdout).toContain("PATH");
    expect(list.stdout).toContain("/tmp/human-proj");
  });

  it("returns exit code 0 with usage for --help and -h", async () => {
    const h1 = await runCli(["--help"]);
    expect(h1.exitCode).toBe(0);
    expect(h1.stderr).toBe("");
    expect(h1.stdout).toContain("Usage:");
    expect(h1.stdout).toContain("status");
    expect(h1.stdout).toContain("hardware");
    expect(h1.stdout).toContain("projects");
    expect(h1.stdout).toContain("daemon");

    const h2 = await runCli(["-h"]);
    expect(h2.exitCode).toBe(0);
    expect(h2.stdout).toContain("Usage:");
  });

  it("returns exit code 2 with clear usage in stderr for invalid commands, missing args, or invalid --profile", async () => {
    const cases: string[][] = [
      [],
      ["unknown"],
      ["status", "--bogus"],
      ["hardware", "--profile", "turbo"],
      ["hardware", "--profile"],
      ["projects"],
      ["projects", "unknown"],
      ["projects", "add"],
      ["projects", "add", "/tmp/a", "--name"],
      ["projects", "remove"],
      ["daemon"],
      ["daemon", "restart"],
    ];

    for (const argv of cases) {
      const res = await runCli(argv);
      expect(res.exitCode, `Expected exit 2 for argv=${JSON.stringify(argv)}`).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("Usage:");
    }
  });

  it("returns exit code 1 cleanly when daemon is not running and never spawns an orphan daemon", async () => {
    const runDir = makeTempRunDir();
    const readCommands: string[][] = [
      ["status"],
      ["status", "--json"],
      ["hardware"],
      ["projects", "list"],
      ["projects", "add", "/tmp/should-not-start"],
      ["projects", "remove", "0123456789abcdef"],
    ];

    for (const argv of readCommands) {
      const res = await runCli(argv, { runDir });
      expect(res.exitCode, `Expected exit 1 for argv=${JSON.stringify(argv)}`).toBe(1);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain(
        "gaolda-daemon is not running. Start it with: gaolda daemon start",
      );
      const discovery = await readValidDiscovery(runDir);
      expect(discovery).toBeNull();
    }
  });

  it("starts and stops the daemon via daemon start and daemon stop", async () => {
    const runDir = makeTempRunDir();
    const dbPath = path.join(runDir, "gaolda.sqlite");
    spawnedRunDirs.push(runDir);

    const startRes = await runCli(["daemon", "start", "--json"], { runDir, dbPath });
    expect(startRes.exitCode).toBe(0);
    const started = JSON.parse(startRes.stdout) as { pid: number; host: string; port: number };
    expect(started.pid).toBeGreaterThan(0);
    expect(started.host).toBe("127.0.0.1");
    expect(started.port).toBeGreaterThan(0);

    const statusRes = await runCli(["status", "--json"], { runDir });
    expect(statusRes.exitCode).toBe(0);
    expect((JSON.parse(statusRes.stdout) as { pid: number }).pid).toBe(started.pid);

    const stopRes = await runCli(["daemon", "stop", "--json"], { runDir });
    expect(stopRes.exitCode).toBe(0);
    expect(JSON.parse(stopRes.stdout)).toEqual({ stopped: true });

    const stopAgain = await runCli(["daemon", "stop"], { runDir });
    expect(stopAgain.exitCode).toBe(0);
    expect(stopAgain.stdout).toContain("not running");
  });

  it("GaoldaRpcClient enforces bearer auth, validates JSON-RPC errors, and supports close()", async () => {
    const runDir = makeTempRunDir();
    srv = createDaemonServer({ runDir, dbPath: path.join(runDir, "gaolda.sqlite") });
    const discovery = await srv.start();

    const badClient = new GaoldaRpcClient({
      ...discovery,
      token: "0".repeat(64),
    });
    await expect(badClient.call("daemon.status", {})).rejects.toMatchObject({
      name: "GaoldaRpcError",
      httpStatus: 401,
    });
    badClient.close();

    const client = new GaoldaRpcClient(discovery);
    await expect(
      client.call("hardware.setProfile", { profile: "invalid-profile" }),
    ).rejects.toMatchObject({
      name: "GaoldaRpcError",
      code: -32602,
    });

    client.close();
    await expect(client.call("daemon.status", {})).rejects.toBeInstanceOf(GaoldaRpcError);
  });

  it("re-exports GaoldaRpcClient, GaoldaRpcError, and runCli from src/index.ts without side effects", () => {
    expect(IndexClient).toBe(GaoldaRpcClient);
    expect(IndexError).toBe(GaoldaRpcError);
    expect(indexRunCli).toBe(runCli);
  });

  it("resolves relative paths like '.' against cwd for projects add while preserving Windows drive and UNC paths", async () => {
    const runDir = makeTempRunDir();
    srv = createDaemonServer({ runDir, dbPath: path.join(runDir, "gaolda.sqlite") });
    await srv.start();

    const expectedCwd = normalizeRepoPath(process.cwd());
    const expectedName = path.posix.basename(expectedCwd) || expectedCwd;
    const dotRes = await runCli(["projects", "add", ".", "--json"], { runDir });
    expect(dotRes.exitCode).toBe(0);
    const dotProject = JSON.parse(dotRes.stdout) as { id: string; name: string; path: string };
    expect(dotProject.path).toBe(expectedCwd);
    expect(dotProject.path).not.toBe(".");
    expect(dotProject.name).toBe(expectedName);

    const relTarget = path.join("nested", "..", "cli-rel-demo");
    const relRes = await runCli(["projects", "add", relTarget, "--json"], { runDir });
    expect(relRes.exitCode).toBe(0);
    const relProject = JSON.parse(relRes.stdout) as { path: string };
    expect(relProject.path).toBe(normalizeRepoPath(path.resolve(relTarget)));

    const winRes = await runCli(["projects", "add", "C:\\Users\\José\\..\\Proyecto\\", "--json"], {
      runDir,
    });
    expect(winRes.exitCode).toBe(0);
    const winProject = JSON.parse(winRes.stdout) as { path: string };
    expect(winProject.path).toBe("C:/Users/Proyecto");
  });
});

describe("gaolda CLI models and providers headless commands (Task 5)", () => {
  let srv: ReturnType<typeof createDaemonServer> | null = null;
  const tempDirs: string[] = [];
  const httpServers: http.Server[] = [];

  function makeTempDir(prefix = "gaolda-cli-m2-"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  function createMemorySecretStore() {
    const store = new Map<string, string>();
    return {
      async setSecret(account: string, secret: string) {
        store.set(account, secret);
      },
      async getSecret(account: string) {
        return store.get(account) ?? null;
      },
      async deleteSecret(account: string) {
        return store.delete(account);
      },
      async hasSecret(account: string) {
        const val = store.get(account);
        return typeof val === "string" && val.length > 0;
      },
    };
  }

  async function startHttpServer(
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  ): Promise<string> {
    const server = http.createServer(handler);
    httpServers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind mock HTTP server");
    }
    return `http://127.0.0.1:${addr.port}`;
  }

  afterEach(async () => {
    if (srv) {
      await srv.stop();
      srv = null;
    }
    while (httpServers.length > 0) {
      const s = httpServers.pop();
      if (s) {
        await new Promise<void>((resolve) => s.close(() => resolve()));
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      }
    }
  });

  it("supports models catalog, list, search, pull, import, load, status, unload and providers discover, list with --json and human output", async () => {
    const root = makeTempDir();
    const runDir = path.join(root, "run");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");
    const usbDir = path.join(root, "usb");
    fs.mkdirSync(usbDir, { recursive: true });

    const ggufBytes = Buffer.concat([Buffer.from("GGUF", "ascii"), Buffer.alloc(128, 0x33)]);
    const ggufSha = crypto.createHash("sha256").update(ggufBytes).digest("hex");
    const usbFile = path.join(usbDir, "cli-usb-q4_k_m.gguf");
    fs.writeFileSync(usbFile, ggufBytes);

    const downloadServerUrl = await startHttpServer((req, res) => {
      if (req.url === "/remote-q4_k_m.gguf") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(ggufBytes.byteLength),
        });
        res.end(ggufBytes);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const ollamaUrl = await startHttpServer((req, res) => {
      if (req.url === "/api/tags") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ models: [{ name: "qwen2.5-coder:3b" }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const fetchMock: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("huggingface.co/api/models")) {
        return new Response(
          JSON.stringify([
            {
              id: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
              downloads: 1000,
              likes: 50,
              siblings: [
                {
                  rfilename: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
                  lfs: { size: 1_120_000_000 },
                },
              ],
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("http://127.0.0.1:1234")) {
        throw new Error("unreachable");
      }
      return globalThis.fetch(input, init);
    };

    const killSpy = vi.fn(async () => undefined);
    srv = createDaemonServer({
      runDir,
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir,
      runtimesDir,
      secretStore: createMemorySecretStore(),
      fetchImpl: fetchMock,
      ollamaBaseUrl: ollamaUrl,
      lmStudioBaseUrl: "http://127.0.0.1:1234",
      hardwareProbe: {
        totalRamMb: 8192,
        freeRamMb: 4096,
        cpuCores: 8,
        gpuBackend: "cpu",
      },
      llamaControllerOptions: {
        spawnServer: () => ({
          pid: 65432,
          port: 49777,
          ready: Promise.resolve(),
          kill: killSpy,
          onExit: () => () => undefined,
        }),
      },
    });
    const discovery = await srv.start();

    // models catalog
    const catJson = await runCli(["models", "catalog", "--json"], { runDir });
    expect(catJson.exitCode).toBe(0);
    const catalog = JSON.parse(catJson.stdout) as Array<{ id: string }>;
    expect(catalog.length).toBeGreaterThan(0);

    const catHuman = await runCli(["models", "catalog"], { runDir });
    expect(catHuman.exitCode).toBe(0);
    expect(catHuman.stdout).toContain("qwen2.5-coder-1.5b-instruct-q4_k_m");

    // models list (empty)
    const emptyHuman = await runCli(["models", "list"], { runDir });
    expect(emptyHuman.exitCode).toBe(0);
    expect(emptyHuman.stdout).toContain("No local models");

    // models search
    const searchJson = await runCli(["models", "search", "qwen", "--limit", "5", "--json"], {
      runDir,
    });
    expect(searchJson.exitCode).toBe(0);
    const hf = JSON.parse(searchJson.stdout) as Array<{ repoId: string }>;
    expect(hf[0]?.repoId).toBe("Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF");

    const searchHuman = await runCli(["models", "search", "qwen"], { runDir });
    expect(searchHuman.exitCode).toBe(0);
    expect(searchHuman.stdout).toContain("Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF");

    // models pull <url> --sha256 <hex>
    const pullRes = await runCli(
      ["models", "pull", `${downloadServerUrl}/remote-q4_k_m.gguf`, "--sha256", ggufSha, "--json"],
      { runDir },
    );
    expect(pullRes.exitCode).toBe(0);
    const pulled = JSON.parse(pullRes.stdout) as { id: string; sha256: string };
    expect(pulled.sha256).toBe(ggufSha);

    // models import <path> --name <name> --copy
    const impJson = await runCli(
      ["models", "import", usbFile, "--name", "CLI USB Model", "--copy", "--json"],
      { runDir },
    );
    expect(impJson.exitCode).toBe(0);
    const imported = JSON.parse(impJson.stdout) as { id: string; name: string };
    expect(imported.name).toBe("CLI USB Model");

    const listJson = await runCli(["models", "list", "--json"], { runDir });
    expect(listJson.exitCode).toBe(0);
    expect((JSON.parse(listJson.stdout) as unknown[]).length).toBe(2);

    const listHuman = await runCli(["models", "list"], { runDir });
    expect(listHuman.exitCode).toBe(0);
    expect(listHuman.stdout).toContain("CLI USB Model");

    // models load / status / unload
    const loadJson = await runCli(["models", "load", imported.id, "--ctx", "4096", "--json"], {
      runDir,
    });
    expect(loadJson.exitCode).toBe(0);
    const loaded = JSON.parse(loadJson.stdout) as {
      state: string;
      modelId: string;
      ctxSize: number;
    };
    expect(loaded.state).toBe("ready");
    expect(loaded.modelId).toBe(imported.id);
    expect(loaded.ctxSize).toBe(4096);

    const statusHuman = await runCli(["models", "status"], { runDir });
    expect(statusHuman.exitCode).toBe(0);
    expect(statusHuman.stdout).toContain("ready");
    expect(statusHuman.stdout).toContain("CLI USB Model");

    const unloadJson = await runCli(["models", "unload", "--json"], { runDir });
    expect(unloadJson.exitCode).toBe(0);
    expect((JSON.parse(unloadJson.stdout) as { state: string }).state).toBe("unloaded");
    expect(killSpy).toHaveBeenCalled();

    // providers discover
    const discJson = await runCli(["providers", "discover", "--json"], { runDir });
    expect(discJson.exitCode).toBe(0);
    const discovered = JSON.parse(discJson.stdout) as Array<{ id: string; reachable: boolean }>;
    expect(discovered.find((p) => p.id === "ollama-local")?.reachable).toBe(true);

    const discHuman = await runCli(["providers", "discover"], { runDir });
    expect(discHuman.exitCode).toBe(0);
    expect(discHuman.stdout).toContain("ollama-local");

    // Save a cloud provider via RPC and confirm `gaolda providers list` never echoes raw key
    const rawSecret = "sk-cli-secret-4321";
    const client = new GaoldaRpcClient(discovery);
    await client.call("providers.save", {
      id: "openai-main",
      provider: "openai",
      displayName: "OpenAI",
      baseUrl: "https://api.openai.com",
      defaultModel: "gpt-4o-mini",
      apiKey: rawSecret,
    });
    client.close();

    const provListJson = await runCli(["providers", "list", "--json"], { runDir });
    expect(provListJson.exitCode).toBe(0);
    expect(provListJson.stdout).not.toContain(rawSecret);
    const provs = JSON.parse(provListJson.stdout) as Array<{
      id: string;
      hasApiKey: boolean;
      keyHint: string;
    }>;
    expect(provs[0]?.hasApiKey).toBe(true);
    expect(provs[0]?.keyHint).toBe("...4321");

    const provListHuman = await runCli(["providers", "list"], { runDir });
    expect(provListHuman.exitCode).toBe(0);
    expect(provListHuman.stdout).toContain("openai-main");
    expect(provListHuman.stdout).not.toContain(rawSecret);

    // providers discover --lan <url>
    const lanDisc = await runCli(["providers", "discover", "--lan", ollamaUrl, "--json"], {
      runDir,
    });
    expect(lanDisc.exitCode).toBe(0);
    expect(
      (JSON.parse(lanDisc.stdout) as Array<{ baseUrl: string }>).some(
        (p) => p.baseUrl === ollamaUrl,
      ),
    ).toBe(true);
  });

  it("returns exit code 1 cleanly for models/providers when daemon is not running", async () => {
    const runDir = makeTempDir("gaolda-cli-offline-");
    for (const argv of [
      ["models", "catalog"],
      ["models", "list"],
      ["models", "status"],
      ["providers", "discover"],
      ["providers", "list"],
    ]) {
      const res = await runCli(argv, { runDir });
      expect(res.exitCode).toBe(1);
      expect(res.stderr).toContain("gaolda-daemon is not running");
    }
  });

  it("documents models and providers in --help and returns exit code 2 for invalid models/providers usage", async () => {
    const help = await runCli(["--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("models");
    expect(help.stdout).toContain("providers");

    const badCases: string[][] = [
      ["models"],
      ["models", "unknown"],
      ["models", "search"],
      ["models", "search", "qwen", "--limit", "0"],
      ["models", "pull"],
      ["models", "import"],
      ["models", "load"],
      ["models", "load", "m1", "--ctx", "abc"],
      ["models", "status", "extra"],
      ["providers"],
      ["providers", "unknown"],
      ["providers", "discover", "--lan"],
      ["providers", "list", "--lan", "http://127.0.0.1:11434"],
    ];

    for (const argv of badCases) {
      const res = await runCli(argv);
      expect(res.exitCode, `Expected exit 2 for argv=${JSON.stringify(argv)}`).toBe(2);
      expect(res.stderr).toContain("Usage:");
    }
  });

  it("executes Milestone 3 CLI subcommands (trust, worktrees, agents clis, mcp, skills, extensions)", async () => {
    const root = makeTempDir("gaolda-cli-m3-");
    const runDir = path.join(root, "run");
    const repoDir = path.join(root, "repo");
    fs.mkdirSync(repoDir, { recursive: true });

    const srv = createDaemonServer({
      runDir,
      dbPath: path.join(root, "gaolda.sqlite"),
      pluginsDir: path.join(root, "plugins"),
      userSkillsDir: path.join(root, "user-skills"),
      homeDir: root,
    });
    await srv.start();
    try {
      const reg = await runCli(["projects", "add", repoDir, "--name", "cli-m3", "--json"], {
        runDir,
      });
      expect(reg.exitCode).toBe(0);
      const projectId = (JSON.parse(reg.stdout) as { id: string }).id;

      const trustStatus = await runCli(["trust", "status", projectId, "--json"], { runDir });
      expect(trustStatus.exitCode).toBe(0);
      expect((JSON.parse(trustStatus.stdout) as { status: string }).status).toBe("untrusted");

      const trustGrant = await runCli(["trust", "grant", projectId, "--json"], { runDir });
      expect(trustGrant.exitCode).toBe(0);
      expect((JSON.parse(trustGrant.stdout) as { status: string }).status).toBe("trusted");

      const clis = await runCli(["agents", "clis", "--json"], { runDir });
      expect(clis.exitCode).toBe(0);
      expect((JSON.parse(clis.stdout) as Array<{ kind: string }>).map((c) => c.kind)).toEqual([
        "claude",
        "opencode",
        "codex",
        "pi",
        "gemini",
        "agy",
        "shell",
      ]);

      const wtList = await runCli(["worktrees", "list", projectId, "--json"], { runDir });
      expect(wtList.exitCode).toBe(0);
      expect(JSON.parse(wtList.stdout)).toEqual([]);

      const mcpList = await runCli(["mcp", "list", projectId, "--json"], { runDir });
      expect(mcpList.exitCode).toBe(0);
      expect(JSON.parse(mcpList.stdout)).toEqual([]);

      const skills = await runCli(["skills", "list", projectId, "--json"], { runDir });
      expect(skills.exitCode).toBe(0);
      expect(JSON.parse(skills.stdout)).toEqual([]);

      const exts = await runCli(["extensions", "list", "--json"], { runDir });
      expect(exts.exitCode).toBe(0);
      expect(JSON.parse(exts.stdout)).toEqual([]);
    } finally {
      await srv.stop();
    }
  });

  it("executes Milestone 4 CLI subcommands (specs list/create/mode/dispatch and browser discover/status/ports/stop)", async () => {
    const root = makeTempDir("gaolda-cli-m4-");
    const runDir = path.join(root, "run");
    const repoDir = path.join(root, "repo");
    fs.mkdirSync(repoDir, { recursive: true });

    const srv = createDaemonServer({
      runDir,
      dbPath: path.join(root, "gaolda.sqlite"),
      pluginsDir: path.join(root, "plugins"),
      userSkillsDir: path.join(root, "user-skills"),
      homeDir: root,
      theiaSettingsPath: path.join(root, "theia-settings.json"),
    });
    await srv.start();
    try {
      const reg = await runCli(["projects", "add", repoDir, "--name", "cli-m4", "--json"], {
        runDir,
      });
      expect(reg.exitCode).toBe(0);
      const projectId = (JSON.parse(reg.stdout) as { id: string }).id;

      const created = await runCli(
        ["specs", "create", projectId, "spec-auth", "Auth", "Gateway", "--json"],
        { runDir },
      );
      expect(created.exitCode).toBe(0);
      expect(
        (JSON.parse(created.stdout) as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id),
      ).toContain("spec-auth");

      const listed = await runCli(["specs", "list", projectId, "--json"], { runDir });
      expect(listed.exitCode).toBe(0);
      const snap = JSON.parse(listed.stdout) as {
        mode: string;
        nodes: Array<{ id: string }>;
      };
      expect(snap.mode).toBe("navigator");
      expect(snap.nodes.map((n) => n.id)).toContain("spec-auth");

      const modeRes = await runCli(["specs", "mode", projectId, "dag", "--json"], { runDir });
      expect(modeRes.exitCode).toBe(0);
      expect((JSON.parse(modeRes.stdout) as { mode: string }).mode).toBe("dag");

      const browserDiscover = await runCli(["browser", "discover", "--json"], { runDir });
      expect(browserDiscover.exitCode).toBe(0);
      expect(Array.isArray(JSON.parse(browserDiscover.stdout))).toBe(true);

      const browserStatus = await runCli(["browser", "status", "--json"], { runDir });
      expect(browserStatus.exitCode).toBe(0);
      expect((JSON.parse(browserStatus.stdout) as { state: string }).state).toBe("stopped");

      const browserPorts = await runCli(["browser", "ports", "--json"], { runDir });
      expect(browserPorts.exitCode).toBe(0);
      expect(Array.isArray(JSON.parse(browserPorts.stdout))).toBe(true);

      const browserStop = await runCli(["browser", "stop", "--json"], { runDir });
      expect(browserStop.exitCode).toBe(0);
      expect((JSON.parse(browserStop.stdout) as { state: string }).state).toBe("stopped");
    } finally {
      await srv.stop();
    }
  });
});
