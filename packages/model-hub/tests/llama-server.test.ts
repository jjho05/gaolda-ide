import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type ActiveLocalModelStatus,
  ActiveLocalModelStatusSchema,
  type HardwareSnapshot,
  LlamaRuntimeStatusSchema,
  type LocalModelEntry,
} from "@gaolda/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LlamaRuntimeNotInstalledError,
  LlamaServerController,
  type LlamaServerProcess,
  OversizeModelError,
  buildWindowsTaskkillArgs,
  estimateModelRam,
  importLocalLlamaRuntime,
} from "../src/index.js";

const tempDirs: string[] = [];
const activeControllers: LlamaServerController[] = [];
const pidsToCleanup: number[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 3_000,
  intervalMs = 20,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

async function waitForFileContent(filePath: string, timeoutMs = 3_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf8").trim();
      if (raw.length > 0) {
        return raw;
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for file "${filePath}"`);
}

async function waitForFileJson<T>(filePath: string, timeoutMs = 3_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf8").trim();
      if (raw.length > 0) {
        try {
          return JSON.parse(raw) as T;
        } catch {
          // File write may still be flushing
        }
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for JSON file "${filePath}"`);
}

function makeHardware(overrides: Partial<HardwareSnapshot> = {}): HardwareSnapshot {
  return {
    totalRamMb: 16_384,
    freeRamMb: 8_192,
    cpuCores: 8,
    gpuBackend: "metal",
    recommendedProfile: "eco",
    activeProfile: "eco",
    ramCapsMb: {
      appTarget: 150,
      appHardMax: 200,
      ideTarget: 420,
      ideHardMax: 600,
    },
    ...overrides,
  };
}

function makeModelEntry(dir: string, overrides: Partial<LocalModelEntry> = {}): LocalModelEntry {
  const fileName = overrides.fileName ?? "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf";
  const localPath = overrides.localPath ?? path.join(dir, fileName);
  if (!fs.existsSync(localPath)) {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    fs.writeFileSync(localPath, Buffer.concat([Buffer.from("GGUF", "ascii"), Buffer.alloc(64)]));
  }
  return {
    id: "qwen-1.5b",
    name: "Qwen 2.5 Coder 1.5B",
    repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
    fileName,
    quantization: "Q4_K_M",
    sizeBytes: 1_000_000_000, // ~1.15 GB + 1 GB KV @ 8192 ctx => ~2.15 GB (Green on 8 GiB free)
    sha256: "a".repeat(64),
    localPath,
    source: "catalog",
    createdAt: "2026-11-28T20:00:00.000Z",
    ...overrides,
  };
}

interface FakeServerScriptOptions {
  dir: string;
  name?: string;
  bootMetaPath: string;
  health503Count?: number;
  ignoreSigterm?: boolean;
  leaderExitsOnSigterm?: boolean;
  spawnGrandchild?: boolean;
  grandchildPidPath?: string;
  grandchildIgnoreSigterm?: boolean;
  neverBecomeHealthy?: boolean;
  exitImmediatelyCode?: number;
}

function writeFakeLlamaServerScript(opts: FakeServerScriptOptions): string {
  const scriptPath = path.join(opts.dir, opts.name ?? "fake-llama-server.mjs");
  const health503Count = opts.health503Count ?? 0;
  const ignoreSigterm = opts.ignoreSigterm ?? false;
  const leaderExitsOnSigterm = opts.leaderExitsOnSigterm ?? false;
  const spawnGrandchild = opts.spawnGrandchild ?? false;
  const grandchildIgnoreSigterm = opts.grandchildIgnoreSigterm ?? ignoreSigterm;
  const neverBecomeHealthy = opts.neverBecomeHealthy ?? false;
  const exitImmediatelyCode = opts.exitImmediatelyCode ?? null;

  fs.writeFileSync(
    scriptPath,
    `
import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";

const exitCode = ${JSON.stringify(exitImmediatelyCode)};
if (exitCode !== null) {
  process.stderr.write("fatal: simulated llama-server startup crash\\n");
  process.exit(exitCode);
}

if (${JSON.stringify(leaderExitsOnSigterm)}) {
  process.on("SIGTERM", () => {
    process.exit(0);
  });
} else if (${JSON.stringify(ignoreSigterm)}) {
  process.on("SIGTERM", () => {});
}

const args = process.argv.slice(2);
function getFlagValue(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

const model = getFlagValue("--model");
const host = getFlagValue("--host");
const port = Number(getFlagValue("--port"));
const ctxSize = Number(getFlagValue("--ctx-size"));
const ngl = Number(getFlagValue("-ngl"));

let grandchildPid = null;
if (${JSON.stringify(spawnGrandchild)}) {
  const gcPath = ${JSON.stringify(opts.grandchildPidPath ?? null)};
  const gcCode = [
    ${JSON.stringify(grandchildIgnoreSigterm)} ? "process.on('SIGTERM', () => {});" : "",
    gcPath ? "require('node:fs').writeFileSync(" + JSON.stringify(gcPath) + ", String(process.pid));" : "",
    "setInterval(() => {}, 1000);",
  ].filter(Boolean).join(" ");
  const gc = spawn(
    process.execPath,
    ["-e", gcCode],
    { stdio: "ignore" },
  );
  grandchildPid = gc.pid ?? null;
}

let healthCalls = 0;
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    healthCalls += 1;
    if (${JSON.stringify(neverBecomeHealthy)} || healthCalls <= ${health503Count}) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 503, message: "Loading model" } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      ok: true,
      model,
      timings: { predicted_per_second: 52.34 },
    }),
  );
});

server.listen(port, host || "127.0.0.1", () => {
  fs.writeFileSync(
    ${JSON.stringify(opts.bootMetaPath)},
    JSON.stringify({
      pid: process.pid,
      grandchildPid,
      argv: args,
      model,
      host,
      port,
      ctxSize,
      ngl,
    }),
  );
});
`,
    "utf8",
  );
  return scriptPath;
}

function createController(
  opts: ConstructorParameters<typeof LlamaServerController>[0],
): LlamaServerController {
  const ctrl = new LlamaServerController(opts);
  activeControllers.push(ctrl);
  return ctrl;
}

afterEach(async () => {
  while (activeControllers.length > 0) {
    const ctrl = activeControllers.pop();
    if (ctrl) {
      await ctrl.dispose().catch(() => undefined);
    }
  }
  while (pidsToCleanup.length > 0) {
    const pid = pidsToCleanup.pop();
    if (pid && isPidAlive(pid)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already exited
      }
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("LlamaServerController (Review Focus #3)", () => {
  it("starts unloaded, reports runtimeStatus, and rejects with LlamaRuntimeNotInstalledError when runtime missing", async () => {
    const dir = makeTempDir("gaolda-llama-unloaded-");
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    const ctrl = createController({
      runtimesDir: path.join(dir, "empty-runtimes"),
      backend: "cpu",
    });

    expect(() => ActiveLocalModelStatusSchema.parse(ctrl.status())).not.toThrow();
    expect(ctrl.status()).toEqual({
      state: "unloaded",
      modelId: null,
      modelName: null,
      port: null,
      baseUrl: null,
      pid: null,
      ctxSize: null,
      estimatedRamMb: null,
      tokensPerSec: null,
      lastUsedAt: null,
    });

    expect(() => LlamaRuntimeStatusSchema.parse(ctrl.runtimeStatus())).not.toThrow();
    expect(ctrl.runtimeStatus()).toEqual({
      installed: false,
      binaryPath: null,
      backend: "cpu",
      version: null,
      sha256: null,
    });

    await expect(ctrl.load(model, { hardware })).rejects.toBeInstanceOf(
      LlamaRuntimeNotInstalledError,
    );
    expect(ctrl.status().state).toBe("unloaded");
  });

  it("spawns real fake llama-server on 127.0.0.1, polls /health across 503->200, sets -ngl per backend, and tracks tokensPerSec & lastUsedAt", async () => {
    const dir = makeTempDir("gaolda-llama-boot-");
    const bootMetaPath = path.join(dir, "boot-meta.json");
    const scriptPath = writeFakeLlamaServerScript({
      dir,
      bootMetaPath,
      health503Count: 3,
    });
    const model = makeModelEntry(dir);
    const hardwareMetal = makeHardware({ gpuBackend: "metal" });

    let clockMs = Date.parse("2026-11-28T20:15:00.000Z");
    const statusTransitions: ActiveLocalModelStatus[] = [];

    const ctrl = createController({
      binaryPath: scriptPath,
      runnerExecutable: process.execPath,
      backend: "metal",
      bootTimeoutMs: 5_000,
      healthPollIntervalMs: 15,
      now: () => clockMs,
      onStatusChange: (s) => statusTransitions.push(s),
    });

    expect(ctrl.runtimeStatus().installed).toBe(true);
    expect(ctrl.runtimeStatus().backend).toBe("metal");

    const status = await ctrl.load(model, { hardware: hardwareMetal, ctxSize: 4096 });
    expect(() => ActiveLocalModelStatusSchema.parse(status)).not.toThrow();
    expect(status.state).toBe("ready");
    expect(status.modelId).toBe(model.id);
    expect(status.modelName).toBe(model.name);
    expect(status.port).toBeGreaterThan(0);
    expect(status.baseUrl).toBe(`http://127.0.0.1:${status.port}`);
    expect(status.pid).toBeGreaterThan(0);
    expect(status.ctxSize).toBe(4096);
    expect(status.estimatedRamMb).toBe(
      estimateModelRam({
        ggufBytes: model.sizeBytes,
        ctxTokens: 4096,
        freeRamBytes: hardwareMetal.freeRamMb * 1024 * 1024,
        profile: hardwareMetal.activeProfile,
      }).estimatedRamMb,
    );
    expect(status.tokensPerSec).toBeNull();
    expect(status.lastUsedAt).toBe("2026-11-28T20:15:00.000Z");
    expect(statusTransitions.map((s) => s.state)).toContain("loading");
    expect(statusTransitions.at(-1)?.state).toBe("ready");

    const meta = await waitForFileJson<{
      pid: number;
      host: string;
      port: number;
      ctxSize: number;
      ngl: number;
      model: string;
      argv: string[];
    }>(bootMetaPath);
    expect(meta.host).toBe("127.0.0.1");
    expect(meta.argv).not.toContain("0.0.0.0");
    expect(meta.argv).toContain("--jinja");
    expect(meta.argv).toContain("--flash-attn");
    expect(meta.argv).toContain("-ctk");
    expect(meta.argv).toContain("q4_0");
    expect(meta.port).toBeGreaterThan(0);
    expect(meta.ctxSize).toBe(4096);
    expect(meta.ngl).toBe(99);
    expect(meta.model).toBe(model.localPath);

    // Real HTTP reachability on loopback through activity proxy
    const healthRes = await fetch(`${status.baseUrl}/health`);
    expect(healthRes.status).toBe(200);

    // Inference request through proxy automatically updates tokensPerSec from timings.predicted_per_second
    const inferRes = await fetch(`${status.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.id, messages: [{ role: "user", content: "hi" }] }),
    });
    expect(inferRes.status).toBe(200);
    await inferRes.json();
    await waitForCondition(() => ctrl.status().tokensPerSec === 52.34, 1_500);

    // Update rolling/latest tokensPerSec & lastUsedAt via touchActivity
    clockMs += 5_000;
    ctrl.touchActivity(47.25);
    expect(ctrl.status().tokensPerSec).toBe(47.25);
    expect(ctrl.status().lastUsedAt).toBe("2026-11-28T20:15:05.000Z");

    // Heartbeat without tps preserves latest tokensPerSec
    clockMs += 2_000;
    ctrl.touchActivity();
    expect(ctrl.status().tokensPerSec).toBe(47.25);
    expect(ctrl.status().lastUsedAt).toBe("2026-11-28T20:15:07.000Z");

    await ctrl.unload();
    expect(isPidAlive(meta.pid)).toBe(false);
    expect(ctrl.status().state).toBe("unloaded");

    // Verify CPU backend passes -ngl 0
    const cpuBootMetaPath = path.join(dir, "boot-meta-cpu.json");
    const cpuScript = writeFakeLlamaServerScript({
      dir,
      name: "fake-llama-cpu.mjs",
      bootMetaPath: cpuBootMetaPath,
    });
    ctrl.setRuntime({
      installed: true,
      binaryPath: cpuScript,
      backend: "cpu",
      version: "b5000",
      sha256: null,
    });
    await ctrl.load(model, {
      hardware: makeHardware({ gpuBackend: "cpu" }),
      ctxSize: 2048,
    });
    const cpuMeta = await waitForFileJson<{ ngl: number; ctxSize: number }>(cpuBootMetaPath);
    expect(cpuMeta.ngl).toBe(0);
    expect(cpuMeta.ctxSize).toBe(2048);
  });

  it("deduplicates concurrent load() calls for the same model (single-flight) without spawning duplicates", async () => {
    const dir = makeTempDir("gaolda-llama-singleflight-");
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    let spawnCount = 0;
    let resolveReady!: () => void;
    const kill = vi.fn();
    const spawnServer = vi.fn((): LlamaServerProcess => {
      spawnCount += 1;
      return {
        pid: 51_000 + spawnCount,
        port: 52_000 + spawnCount,
        ready: new Promise<void>((resolve) => {
          resolveReady = resolve;
        }),
        kill,
      };
    });

    const ctrl = createController({ spawnServer });

    const p1 = ctrl.load(model, { hardware, ctxSize: 8192 });
    const p2 = ctrl.load(model, { hardware, ctxSize: 8192 });
    const p3 = ctrl.load(model, { hardware, ctxSize: 8192 });

    expect(ctrl.status().state).toBe("loading");
    await waitForCondition(() => spawnCount === 1);

    resolveReady();
    const [s1, s2, s3] = await Promise.all([p1, p2, p3]);

    expect(spawnCount).toBe(1);
    expect(spawnServer).toHaveBeenCalledTimes(1);
    expect(s1.state).toBe("ready");
    expect(s2).toEqual(s1);
    expect(s3).toEqual(s1);

    // Subsequent load of already-ready identical model + ctxSize is idempotent
    const s4 = await ctrl.load(model, { hardware, ctxSize: 8192 });
    expect(s4.pid).toBe(s1.pid);
    expect(spawnServer).toHaveBeenCalledTimes(1);
  });

  it("enforces Eco 1-slot rule: unloads previous model completely before booting next, even under concurrent calls", async () => {
    const dir = makeTempDir("gaolda-llama-eco-1slot-");
    const modelA = makeModelEntry(dir, {
      id: "model-a",
      name: "Model A",
      fileName: "model-a-q4_k_m.gguf",
    });
    const modelB = makeModelEntry(dir, {
      id: "model-b",
      name: "Model B",
      fileName: "model-b-q4_k_m.gguf",
    });
    const hardware = makeHardware({ activeProfile: "eco" });

    const events: string[] = [];
    let liveProcesses = 0;
    let maxConcurrentProcesses = 0;
    let seq = 0;

    const spawnServer = vi.fn(
      async (opts: { model: LocalModelEntry }): Promise<LlamaServerProcess> => {
        seq += 1;
        const pid = 61_000 + seq;
        const port = 62_000 + seq;
        expect(liveProcesses).toBe(0);
        liveProcesses += 1;
        maxConcurrentProcesses = Math.max(maxConcurrentProcesses, liveProcesses);
        events.push(`spawn:${opts.model.id}:${pid}`);

        let exited = false;
        return {
          pid,
          port,
          ready: new Promise<void>((resolve) => setTimeout(resolve, 25)),
          kill: async () => {
            if (exited) return;
            events.push(`kill-start:${opts.model.id}:${pid}`);
            await new Promise((r) => setTimeout(r, 20));
            exited = true;
            liveProcesses -= 1;
            events.push(`kill-done:${opts.model.id}:${pid}`);
          },
        };
      },
    );

    const ctrl = createController({ spawnServer });

    // Concurrent load(A) + load(B) must serialize strictly 1-slot
    const pA = ctrl.load(modelA, { hardware });
    const pB = ctrl.load(modelB, { hardware });

    const [stA, stB] = await Promise.all([pA, pB]);
    expect(stA.modelId).toBe("model-a");
    expect(stB.modelId).toBe("model-b");
    expect(stB.state).toBe("ready");
    expect(maxConcurrentProcesses).toBe(1);
    expect(liveProcesses).toBe(1);
    expect(events).toEqual([
      "spawn:model-a:61001",
      "kill-start:model-a:61001",
      "kill-done:model-a:61001",
      "spawn:model-b:61002",
    ]);

    await ctrl.unload();
    expect(liveProcesses).toBe(0);
  });

  it("rejects Red-fit (>75% free RAM) models with OversizeModelError unless confirmOversize: true, without disturbing active model", async () => {
    const dir = makeTempDir("gaolda-llama-redfit-");
    const smallModel = makeModelEntry(dir, {
      id: "small-1.5b",
      name: "Small 1.5B",
      fileName: "small-1.5b-q4_k_m.gguf",
      sizeBytes: 1_000_000_000,
    });
    const redModel = makeModelEntry(dir, {
      id: "huge-7b",
      name: "Huge 7B",
      fileName: "huge-7b-q4_k_m.gguf",
      sizeBytes: 4_500_000_000, // 4.5 GB * 1.15 + 1.07 GB KV ~= 6.25 GB > 75% of 6 GiB
    });
    const hardware = makeHardware({
      freeRamMb: 6_144, // 6 GiB
      activeProfile: "eco",
    });

    const spawnServer = vi.fn(
      (opts: { model: LocalModelEntry }): LlamaServerProcess => ({
        pid: opts.model.id === "small-1.5b" ? 70_001 : 70_002,
        port: opts.model.id === "small-1.5b" ? 55_001 : 55_002,
        ready: Promise.resolve(),
        kill: vi.fn(),
      }),
    );

    const ctrl = createController({ spawnServer });

    // Load Green/Yellow small model first
    const smallStatus = await ctrl.load(smallModel, { hardware, ctxSize: 8192 });
    expect(smallStatus.state).toBe("ready");
    expect(spawnServer).toHaveBeenCalledTimes(1);

    // Attempt Red-fit model without confirmOversize -> rejects with typed OversizeModelError
    let caught: unknown;
    try {
      await ctrl.load(redModel, { hardware, ctxSize: 8192 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(OversizeModelError);
    const oversizeErr = caught as OversizeModelError;
    expect(oversizeErr.code).toBe("OVERSIZE_MODEL");
    expect(oversizeErr.modelId).toBe(redModel.id);
    expect(oversizeErr.estimate.fit).toBe("red");
    expect(oversizeErr.estimate.requiresConfirmation).toBe(true);
    expect(oversizeErr.estimate.ratio).toBeGreaterThan(0.75);

    // Explicit confirmOversize: false also rejects
    await expect(
      ctrl.load(redModel, { hardware, ctxSize: 8192, confirmOversize: false }),
    ).rejects.toBeInstanceOf(OversizeModelError);

    // Active small model must remain completely undisturbed
    expect(spawnServer).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("ready");
    expect(ctrl.status().modelId).toBe("small-1.5b");

    // Explicit confirmOversize: true succeeds
    const overrideStatus = await ctrl.load(redModel, {
      hardware,
      ctxSize: 8192,
      confirmOversize: true,
    });
    expect(overrideStatus.state).toBe("ready");
    expect(overrideStatus.modelId).toBe("huge-7b");
    expect(spawnServer).toHaveBeenCalledTimes(2);
  });

  it("auto-unloads idle process cleanly after idleUnloadMs and resets timer on touchActivity()", async () => {
    const dir = makeTempDir("gaolda-llama-idle-");
    const bootMetaPath = path.join(dir, "idle-boot.json");
    const scriptPath = writeFakeLlamaServerScript({ dir, bootMetaPath });
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    const ctrl = createController({
      binaryPath: scriptPath,
      runnerExecutable: process.execPath,
      idleUnloadMs: 600,
      healthPollIntervalMs: 15,
    });

    const ready = await ctrl.load(model, { hardware });
    expect(ready.state).toBe("ready");
    const pid = ready.pid ?? 0;
    expect(isPidAlive(pid)).toBe(true);

    // Touch activity repeatedly with generous Windows CI timer headroom so total elapsed (>700ms)
    // clearly exceeds the initial 600ms idleUnloadMs while staying well under 600ms since last touch.
    await new Promise((r) => setTimeout(r, 250));
    ctrl.touchActivity(31.5);
    await new Promise((r) => setTimeout(r, 250));
    ctrl.touchActivity(31.5);
    await new Promise((r) => setTimeout(r, 200)); // total ~700ms since boot, only ~200ms since touch
    expect(ctrl.status().state).toBe("ready");
    expect(isPidAlive(pid)).toBe(true);

    // Wait past idleUnloadMs after last touch -> auto-unloads and kills process
    await waitForCondition(() => ctrl.status().state === "unloaded", 4_000);
    await waitForCondition(() => !isPidAlive(pid), 4_000);
    expect(ctrl.status().pid).toBeNull();
  });

  it("terminates parent + grandchild tree on unload() and escalates to SIGKILL for SIGTERM-ignoring trees on dispose()", async () => {
    const dir = makeTempDir("gaolda-llama-teardown-");
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    // 1. Normal unload() kills parent + grandchild
    const meta1Path = path.join(dir, "meta1.json");
    const gc1Path = path.join(dir, "gc1.pid");
    const normalScript = writeFakeLlamaServerScript({
      dir,
      name: "normal-llama.mjs",
      bootMetaPath: meta1Path,
      spawnGrandchild: true,
      grandchildPidPath: gc1Path,
    });

    const ctrl1 = createController({
      binaryPath: normalScript,
      runnerExecutable: process.execPath,
      healthPollIntervalMs: 15,
      stopGraceMs: 1_000,
    });

    const st1 = await ctrl1.load(model, { hardware });
    const meta1 = await waitForFileJson<{ pid: number; grandchildPid: number }>(meta1Path);
    const gc1Pid = Number(await waitForFileContent(gc1Path));
    expect(st1.pid).toBe(meta1.pid);
    expect(gc1Pid).toBeGreaterThan(0);
    expect(isPidAlive(meta1.pid)).toBe(true);
    expect(isPidAlive(gc1Pid)).toBe(true);

    await ctrl1.unload();
    expect(ctrl1.status().state).toBe("unloaded");
    expect(isPidAlive(meta1.pid)).toBe(false);
    expect(isPidAlive(gc1Pid)).toBe(false);

    // 2. Stubborn SIGTERM-ignoring parent + grandchild killed via SIGKILL escalation (or taskkill on Windows) on dispose()
    const meta2Path = path.join(dir, "meta2.json");
    const gc2Path = path.join(dir, "gc2.pid");
    const stubbornScript = writeFakeLlamaServerScript({
      dir,
      name: "stubborn-llama.mjs",
      bootMetaPath: meta2Path,
      ignoreSigterm: true,
      spawnGrandchild: true,
      grandchildPidPath: gc2Path,
    });

    const ctrl2 = createController({
      binaryPath: stubbornScript,
      runnerExecutable: process.execPath,
      healthPollIntervalMs: 15,
      stopGraceMs: 100,
    });

    const st2 = await ctrl2.load(model, { hardware });
    const meta2 = await waitForFileJson<{ pid: number; grandchildPid: number }>(meta2Path);
    const gc2Pid = Number(await waitForFileContent(gc2Path));
    expect(st2.pid).toBe(meta2.pid);
    expect(isPidAlive(meta2.pid)).toBe(true);
    expect(isPidAlive(gc2Pid)).toBe(true);

    await ctrl2.dispose();
    expect(ctrl2.status().state).toBe("unloaded");
    expect(isPidAlive(meta2.pid)).toBe(false);
    expect(isPidAlive(gc2Pid)).toBe(false);

    // Controller rejects new loads after dispose()
    await expect(ctrl2.load(model, { hardware })).rejects.toThrow(/disposed/i);
  });

  it("aborts mid-boot cleanly on unload(), cleans up zombie on boot timeout/crash, and discovers runtime from runtimesDir", async () => {
    const dir = makeTempDir("gaolda-llama-edge-");
    const runtimesDir = path.join(dir, "runtimes");
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    // Verify runtimesDir discovery after importLocalLlamaRuntime
    if (process.platform !== "win32") {
      const usbBin = path.join(dir, "llama-server");
      fs.writeFileSync(
        usbBin,
        `#!${process.execPath}
const http = require("node:http");
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]);
const host = args[args.indexOf("--host") + 1];
http.createServer((req, res) => {
  res.writeHead(req.url === "/health" ? 200 : 404);
  res.end("ok");
}).listen(port, host);
`,
        { mode: 0o644 },
      );
      const imported = await importLocalLlamaRuntime({
        sourcePath: usbBin,
        runtimesDir,
        backend: "metal",
      });
      expect(imported.installed).toBe(true);

      const discoveredCtrl = createController({
        runtimesDir,
        backend: "metal",
        healthPollIntervalMs: 15,
      });
      expect(discoveredCtrl.runtimeStatus().installed).toBe(true);
      expect(discoveredCtrl.runtimeStatus().binaryPath).toBe(
        path.join(runtimesDir, "llama-server"),
      );
      const ready = await discoveredCtrl.load(model, { hardware });
      expect(ready.state).toBe("ready");
      await discoveredCtrl.dispose();
    }

    // Boot timeout kills process with zero zombies and recovers to unloaded
    const hangMetaPath = path.join(dir, "hang-meta.json");
    const hangScript = writeFakeLlamaServerScript({
      dir,
      name: "hang-llama.mjs",
      bootMetaPath: hangMetaPath,
      neverBecomeHealthy: true,
    });
    const ctrl = createController({
      binaryPath: hangScript,
      runnerExecutable: process.execPath,
      bootTimeoutMs: 120,
      healthPollIntervalMs: 15,
      stopGraceMs: 100,
    });

    await expect(ctrl.load(model, { hardware })).rejects.toThrow(/timed out/i);
    expect(ctrl.status().state).toBe("unloaded");
    if (fs.existsSync(hangMetaPath)) {
      const hangMeta = JSON.parse(fs.readFileSync(hangMetaPath, "utf8")) as { pid: number };
      expect(isPidAlive(hangMeta.pid)).toBe(false);
    }

    // Immediate exit failure recovers fast without stalling for stopGraceMs
    const crashScript = writeFakeLlamaServerScript({
      dir,
      name: "crash-llama.mjs",
      bootMetaPath: path.join(dir, "unused.json"),
      exitImmediatelyCode: 2,
    });
    const ctrlCrash = createController({
      binaryPath: crashScript,
      runnerExecutable: process.execPath,
      bootTimeoutMs: 5_000,
      healthPollIntervalMs: 15,
      stopGraceMs: 5_000,
    });
    const t0 = Date.now();
    await expect(ctrlCrash.load(model, { hardware })).rejects.toThrow(
      /exited before becoming ready/i,
    );
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(ctrlCrash.status().state).toBe("unloaded");

    // Mid-boot unload aborts cleanly and kills child
    const midMetaPath = path.join(dir, "mid-meta.json");
    const midScript = writeFakeLlamaServerScript({
      dir,
      name: "mid-abort-llama.mjs",
      bootMetaPath: midMetaPath,
      neverBecomeHealthy: true,
    });
    const ctrlMid = createController({
      binaryPath: midScript,
      runnerExecutable: process.execPath,
      bootTimeoutMs: 5_000,
      healthPollIntervalMs: 15,
      stopGraceMs: 100,
    });
    const loadPromise = ctrlMid.load(model, { hardware });
    const midMeta = await waitForFileJson<{ pid: number }>(midMetaPath);
    expect(isPidAlive(midMeta.pid)).toBe(true);

    await ctrlMid.unload();
    await expect(loadPromise).rejects.toThrow(/abort/i);
    expect(ctrlMid.status().state).toBe("unloaded");
    expect(isPidAlive(midMeta.pid)).toBe(false);
  });

  it("transitions back to unloaded on unexpected child exit and allows clean reload", async () => {
    const dir = makeTempDir("gaolda-llama-crash-ready-");
    const bootMetaPath = path.join(dir, "ready-crash.json");
    const scriptPath = writeFakeLlamaServerScript({ dir, bootMetaPath });
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    const ctrl = createController({
      binaryPath: scriptPath,
      runnerExecutable: process.execPath,
      idleUnloadMs: 0,
      healthPollIntervalMs: 15,
    });

    const st1 = await ctrl.load(model, { hardware });
    const pid1 = st1.pid ?? 0;
    expect(pid1).toBeGreaterThan(0);
    expect(isPidAlive(pid1)).toBe(true);

    // Simulate unexpected external kill / crash while ready
    process.kill(pid1, "SIGKILL");
    await waitForCondition(() => ctrl.status().state === "unloaded", 2_000);
    expect(ctrl.status().pid).toBeNull();
    expect(ctrl.status().baseUrl).toBeNull();

    // Clean reload succeeds with new PID
    const st2 = await ctrl.load(model, { hardware });
    expect(st2.state).toBe("ready");
    expect(st2.pid).toBeGreaterThan(0);
    expect(st2.pid).not.toBe(pid1);
  });

  it("allows Yellow-fit models without confirmOversize, supports autoUnloadMinutes: 0 + dynamic setIdleUnloadMs, and formats Windows taskkill args", async () => {
    expect(buildWindowsTaskkillArgs(4242)).toEqual(["/PID", "4242", "/T", "/F"]);

    const dir = makeTempDir("gaolda-llama-yellow-");
    // ~2.85 GB * 1.15 + 1.07 GB KV ~= 4.35 GB => ~67% of 6.5 GiB (Yellow)
    const yellowModel = makeModelEntry(dir, {
      id: "yellow-3b",
      name: "Yellow 3B",
      fileName: "yellow-3b-q4_k_m.gguf",
      sizeBytes: 2_850_000_000,
    });
    const hardware = makeHardware({ freeRamMb: 6_500, activeProfile: "eco" });
    const est = estimateModelRam({
      ggufBytes: yellowModel.sizeBytes,
      ctxTokens: 8192,
      freeRamBytes: hardware.freeRamMb * 1024 * 1024,
      profile: hardware.activeProfile,
    });
    expect(est.fit).toBe("yellow");

    const kill = vi.fn();
    const ctrl = createController({
      autoUnloadMinutes: 0,
      spawnServer: () => ({
        pid: 88_001,
        port: 58_001,
        ready: Promise.resolve(),
        kill,
      }),
    });

    const ready = await ctrl.load(yellowModel, { hardware, ctxSize: 8192 });
    expect(ready.state).toBe("ready");
    await new Promise((r) => setTimeout(r, 60));
    expect(ctrl.status().state).toBe("ready");

    // Dynamically enable short idle auto-unload
    ctrl.setIdleUnloadMs(50);
    await waitForCondition(() => ctrl.status().state === "unloaded", 4_000);
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it("isolates throwing onStatusChange callbacks across loading, ready, unloading, unexpected exit, and idle without leaking child processes", async () => {
    const dir = makeTempDir("gaolda-llama-throw-listener-");
    const model = makeModelEntry(dir);
    const hardware = makeHardware();
    const seenStates: string[] = [];
    const capturedErrors: unknown[] = [];

    const bootMeta1 = path.join(dir, "boot-1.json");
    const script1 = writeFakeLlamaServerScript({ dir, name: "s1.mjs", bootMetaPath: bootMeta1 });

    const ctrl = createController({
      binaryPath: script1,
      runnerExecutable: process.execPath,
      healthPollIntervalMs: 15,
      stopGraceMs: 100,
      onStatusChange: (s) => {
        seenStates.push(s.state);
        throw new Error(`listener failed on ${s.state}`);
      },
      onError: (err) => {
        capturedErrors.push(err);
      },
    });

    // Throwing during loading & ready must not break load() or leave process orphaned
    const ready = await ctrl.load(model, { hardware });
    expect(ready.state).toBe("ready");
    const pid1 = ready.pid ?? 0;
    pidsToCleanup.push(pid1);
    expect(isPidAlive(pid1)).toBe(true);
    expect(seenStates).toEqual(["loading", "ready"]);
    expect(capturedErrors).toHaveLength(2);

    ctrl.touchActivity(44.1);
    expect(ctrl.status().tokensPerSec).toBe(44.1);

    // Throwing during unloading & unloaded must still kill child and leave state unloaded
    await ctrl.unload();
    expect(ctrl.status().state).toBe("unloaded");
    expect(isPidAlive(pid1)).toBe(false);
    expect(seenStates).toEqual(["loading", "ready", "ready", "unloading", "unloaded"]);

    // Throwing during idle auto-unload must still kill child cleanly without unhandled rejections
    const bootMeta2 = path.join(dir, "boot-2.json");
    const script2 = writeFakeLlamaServerScript({ dir, name: "s2.mjs", bootMetaPath: bootMeta2 });
    ctrl.setRuntime({
      installed: true,
      binaryPath: script2,
      backend: "metal",
      version: null,
      sha256: null,
    });
    ctrl.setIdleUnloadMs(60);

    const ready2 = await ctrl.load(model, { hardware });
    const pid2 = ready2.pid ?? 0;
    pidsToCleanup.push(pid2);
    expect(isPidAlive(pid2)).toBe(true);

    await waitForCondition(() => ctrl.status().state === "unloaded", 2_000);
    await waitForCondition(() => !isPidAlive(pid2), 2_000);
    expect(ctrl.status().pid).toBeNull();

    // Throwing during unexpected exit transition must not throw uncaught exceptions
    ctrl.setIdleUnloadMs(0);
    const ready3 = await ctrl.load(model, { hardware });
    const pid3 = ready3.pid ?? 0;
    pidsToCleanup.push(pid3);
    process.kill(pid3, "SIGKILL");
    await waitForCondition(() => ctrl.status().state === "unloaded", 2_000);
  });

  it("escalates to SIGKILL when POSIX leader exits cleanly on SIGTERM while grandchild ignores SIGTERM", async () => {
    const dir = makeTempDir("gaolda-llama-leader-exits-gc-stubborn-");
    const model = makeModelEntry(dir);
    const hardware = makeHardware();

    const meta1Path = path.join(dir, "meta-leader-exit-1.json");
    const gc1Path = path.join(dir, "gc-leader-exit-1.pid");
    const script1 = writeFakeLlamaServerScript({
      dir,
      name: "leader-exit-1.mjs",
      bootMetaPath: meta1Path,
      leaderExitsOnSigterm: true,
      spawnGrandchild: true,
      grandchildPidPath: gc1Path,
      grandchildIgnoreSigterm: true,
    });

    const ctrl1 = createController({
      binaryPath: script1,
      runnerExecutable: process.execPath,
      healthPollIntervalMs: 15,
      stopGraceMs: 100,
    });

    await ctrl1.load(model, { hardware });
    const meta1 = await waitForFileJson<{ pid: number; grandchildPid: number }>(meta1Path);
    const gc1Pid = Number(await waitForFileContent(gc1Path));
    pidsToCleanup.push(meta1.pid, gc1Pid);
    expect(isPidAlive(meta1.pid)).toBe(true);
    expect(isPidAlive(gc1Pid)).toBe(true);

    await ctrl1.unload();
    expect(ctrl1.status().state).toBe("unloaded");
    expect(isPidAlive(meta1.pid)).toBe(false);
    expect(isPidAlive(gc1Pid)).toBe(false);

    const meta2Path = path.join(dir, "meta-leader-exit-2.json");
    const gc2Path = path.join(dir, "gc-leader-exit-2.pid");
    const script2 = writeFakeLlamaServerScript({
      dir,
      name: "leader-exit-2.mjs",
      bootMetaPath: meta2Path,
      leaderExitsOnSigterm: true,
      spawnGrandchild: true,
      grandchildPidPath: gc2Path,
      grandchildIgnoreSigterm: true,
    });

    const ctrl2 = createController({
      binaryPath: script2,
      runnerExecutable: process.execPath,
      healthPollIntervalMs: 15,
      stopGraceMs: 100,
    });

    await ctrl2.load(model, { hardware });
    const meta2 = await waitForFileJson<{ pid: number; grandchildPid: number }>(meta2Path);
    const gc2Pid = Number(await waitForFileContent(gc2Path));
    pidsToCleanup.push(meta2.pid, gc2Pid);
    expect(isPidAlive(meta2.pid)).toBe(true);
    expect(isPidAlive(gc2Pid)).toBe(true);

    await ctrl2.dispose();
    expect(ctrl2.status().state).toBe("unloaded");
    expect(isPidAlive(meta2.pid)).toBe(false);
    expect(isPidAlive(gc2Pid)).toBe(false);
  });

  it("triggers idle auto-unload via monotonic performance.now() even when injected now() returns a static timestamp", async () => {
    const dir = makeTempDir("gaolda-llama-static-now-");
    const bootMetaPath = path.join(dir, "static-now-boot.json");
    const scriptPath = writeFakeLlamaServerScript({ dir, bootMetaPath });
    const model = makeModelEntry(dir);
    const hardware = makeHardware();
    const fixedIso = "2026-11-28T20:15:00.000Z";
    const fixedEpochMs = Date.parse(fixedIso);

    const ctrl = createController({
      binaryPath: scriptPath,
      runnerExecutable: process.execPath,
      idleUnloadMs: 80,
      healthPollIntervalMs: 15,
      now: () => fixedEpochMs,
    });

    const ready = await ctrl.load(model, { hardware });
    expect(ready.state).toBe("ready");
    expect(ready.lastUsedAt).toBe(fixedIso);
    const pid = ready.pid ?? 0;
    expect(isPidAlive(pid)).toBe(true);

    await waitForCondition(() => ctrl.status().state === "unloaded", 2_000);
    await waitForCondition(() => !isPidAlive(pid), 2_000);
    expect(ctrl.status().pid).toBeNull();
  });
});
