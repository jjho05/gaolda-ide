import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeRepoPath } from "@gaolda/contracts";
import { createDaemonServer, readValidDiscovery, stopDaemon } from "@gaolda/daemon";
import { afterEach, describe, expect, it } from "vitest";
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
      fs.rmSync(dir, { recursive: true, force: true });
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
