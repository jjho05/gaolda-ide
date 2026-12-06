import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  type ActiveLocalModelStatus,
  ActiveLocalModelStatusSchema,
  type GpuBackend,
  GpuBackendSchema,
  type HardwareSnapshot,
  HardwareSnapshotSchema,
  type LlamaRuntimeStatus,
  LlamaRuntimeStatusSchema,
  type LocalModelEntry,
  LocalModelEntrySchema,
} from "@gaolda/contracts";
import {
  LlamaRuntimeNotInstalledError,
  LlamaServerLoadAbortedError,
  OversizeModelError,
} from "./errors.js";
import { estimateModelRam } from "./ram-budget.js";
import { isSupportedRuntimeArchiveName, locateExtractedRuntimeBinary } from "./runtime-archive.js";

const BYTES_PER_MIB = 1024 * 1024;
const DEFAULT_CTX_SIZE = 8192;
const DEFAULT_AUTO_UNLOAD_MINUTES = 10;
const DEFAULT_BOOT_TIMEOUT_MS = 30_000;
const DEFAULT_HEALTH_POLL_INTERVAL_MS = 50;
const DEFAULT_STOP_GRACE_MS = 1_500;
const HEALTH_REQUEST_TIMEOUT_MS = 500;
const POST_SIGKILL_FAILSAFE_MS = 1_000;
const POSIX_GROUP_POLL_INTERVAL_MS = 15;
const GPU_OFFLOAD_LAYERS = 99;
const GPU_CONSERVATIVE_OFFLOAD_LAYERS = 24;
const MAX_PORT_BIND_ATTEMPTS = 3;
const MAX_TIMINGS_TAIL_CHARS = 8_192;
const LOOPBACK_HOST = "127.0.0.1";

/**
 * Handle to a running or booting `llama-server` child process.
 */
export interface LlamaServerProcess {
  pid: number;
  port: number;
  ready: Promise<void>;
  kill: (signal?: NodeJS.Signals | number) => void | Promise<void>;
  onExit?: (
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ) => (() => void) | undefined;
}

/**
 * Resolved launch parameters passed to the `llama-server` process spawner.
 */
export interface SpawnLlamaServerOptions {
  model: LocalModelEntry;
  runtime: LlamaRuntimeStatus;
  hardware: HardwareSnapshot;
  ctxSize: number;
  gpuLayers: number;
  host: "127.0.0.1";
  bootTimeoutMs: number;
  healthPollIntervalMs: number;
  stopGraceMs: number;
  runnerExecutable?: string;
}

/**
 * Per-call options for `LlamaServerController.load()`.
 */
export interface LoadLlamaModelOptions {
  hardware: HardwareSnapshot;
  ctxSize?: number;
  confirmOversize?: boolean;
}

/**
 * Configuration options for `LlamaServerController`.
 */
export interface LlamaServerControllerOptions {
  runtime?: LlamaRuntimeStatus;
  binaryPath?: string;
  backend?: GpuBackend;
  runtimesDir?: string;
  runnerExecutable?: string;
  defaultCtxSize?: number;
  idleUnloadMs?: number;
  autoUnloadMinutes?: number;
  bootTimeoutMs?: number;
  healthPollIntervalMs?: number;
  stopGraceMs?: number;
  spawnServer?: (opts: SpawnLlamaServerOptions) => LlamaServerProcess | Promise<LlamaServerProcess>;
  /**
   * When true, fronts real `llama-server` processes with a lightweight loopback HTTP proxy
   * that automatically calls `touchActivity()` on every inference request and extracts live
   * `timings.predicted_per_second` into `tokensPerSec`. Defaults to `true` for real spawns
   * and `false` when a custom mock `spawnServer` is supplied.
   */
  enableActivityProxy?: boolean;
  onStatusChange?: (status: ActiveLocalModelStatus) => void;
  onError?: (err: unknown) => void;
  now?: () => number;
}

interface ActivityProxyHandle {
  port: number;
  close: () => Promise<void>;
}

interface ManagedProcess {
  epoch: number;
  proc: LlamaServerProcess | null;
  spawnPromise: Promise<LlamaServerProcess> | null;
  activityProxy: ActivityProxyHandle | null;
  killed: boolean;
  killPromise: Promise<void> | null;
  unsubscribeExit?: (() => void) | undefined;
}

interface ActiveBoot {
  epoch: number;
  aborted: boolean;
  resolveAborted: () => void;
}

interface PendingLoadRequest {
  modelId: string;
  ctxSize: number;
  cancelled: boolean;
  promise: Promise<ActiveLocalModelStatus>;
}

interface SpawnProcState {
  exited: boolean;
  exitCode: number | null;
  exitSignal: NodeJS.Signals | null;
  spawnError: Error | null;
}

function makeUnloadedStatus(): ActiveLocalModelStatus {
  return {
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
  };
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof (value as PromiseLike<T>).then === "function"
  );
}

/**
 * Returns the `-ngl` GPU offload layer count for a given hardware/runtime backend.
 * Uses full offload on Apple Silicon unified memory (`metal`) and conservatively scales
 * discrete GPU offload (`cuda`/`vulkan`/`rocm`) when host memory is tight relative to GGUF size.
 */
export function resolveGpuLayers(
  backend: GpuBackend,
  opts?: { modelSizeBytes?: number; freeRamMb?: number },
): number {
  if (backend === "cpu") {
    return 0;
  }
  if (
    backend !== "metal" &&
    opts?.modelSizeBytes !== undefined &&
    opts?.freeRamMb !== undefined &&
    opts.freeRamMb > 0
  ) {
    const modelMb = (opts.modelSizeBytes / BYTES_PER_MIB) * 1.15;
    if (modelMb > opts.freeRamMb * 0.75) {
      return GPU_CONSERVATIVE_OFFLOAD_LAYERS;
    }
  }
  return GPU_OFFLOAD_LAYERS;
}

/**
 * Builds deterministic loopback-only CLI flags for `llama-server`, supporting auto-tuned
 * Jinja tool-calling templates, Flash Attention, quantized KV cache, and single-slot Eco concurrency.
 */
export function buildLlamaServerArgs(opts: {
  modelPath: string;
  port: number;
  ctxSize: number;
  gpuLayers: number;
  jinja?: boolean;
  flashAttn?: boolean;
  kvCacheQuant?: "q4_0" | "q8_0" | "f16" | null;
  parallelSlots?: number;
}): string[] {
  const args = [
    "--model",
    opts.modelPath,
    "--host",
    LOOPBACK_HOST,
    "--port",
    String(opts.port),
    "--ctx-size",
    String(opts.ctxSize),
    "-ngl",
    String(opts.gpuLayers),
  ];
  if (opts.jinja) {
    args.push("--jinja");
  }
  if (opts.flashAttn) {
    args.push("--flash-attn", "on");
  }
  if (opts.kvCacheQuant === "q4_0" || opts.kvCacheQuant === "q8_0") {
    args.push("-ctk", opts.kvCacheQuant, "-ctv", opts.kvCacheQuant);
  }
  if (
    opts.parallelSlots !== undefined &&
    Number.isInteger(opts.parallelSlots) &&
    opts.parallelSlots > 0
  ) {
    args.push("--parallel", String(opts.parallelSlots));
  }
  return args;
}

function isAddressInUseError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /EADDRINUSE|address already in use|failed to bind/i.test(msg);
}

function extractPredictedTokensPerSec(text: string): number | null {
  const match = /"predicted_per_second"\s*:\s*([0-9]+(?:\.[0-9]+)?)/g;
  let lastVal: number | null = null;
  for (const m of text.matchAll(match)) {
    const num = Number(m[1]);
    if (Number.isFinite(num) && num >= 0) {
      lastVal = Number(num.toFixed(2));
    }
  }
  return lastVal;
}

function startLlamaActivityProxy(
  upstreamPort: number,
  onActivity: (tokensPerSec?: number) => void,
): Promise<ActivityProxyHandle> {
  return new Promise((resolve, reject) => {
    const activeSockets = new Set<net.Socket>();
    const server = http.createServer((clientReq, clientRes) => {
      const reqPath = (clientReq.url ?? "/").split("?")[0] ?? "/";
      const isInferenceRequest = reqPath !== "/health" && reqPath !== "/props";
      if (isInferenceRequest) {
        onActivity();
      }

      const headers: http.OutgoingHttpHeaders = { ...clientReq.headers };
      headers.host = `${LOOPBACK_HOST}:${upstreamPort}`;

      const upstreamReq = http.request(
        {
          hostname: LOOPBACK_HOST,
          port: upstreamPort,
          path: clientReq.url ?? "/",
          method: clientReq.method ?? "GET",
          headers,
        },
        (upstreamRes) => {
          let tailBuffer = "";
          clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.on("data", (chunk: Buffer | string) => {
            if (isInferenceRequest) {
              const str = typeof chunk === "string" ? chunk : chunk.toString("utf8");
              tailBuffer += str;
              if (tailBuffer.length > MAX_TIMINGS_TAIL_CHARS) {
                tailBuffer = tailBuffer.slice(-MAX_TIMINGS_TAIL_CHARS);
              }
            }
          });
          upstreamRes.on("end", () => {
            if (isInferenceRequest) {
              const tps = extractPredictedTokensPerSec(tailBuffer);
              onActivity(tps ?? undefined);
            }
          });
          upstreamRes.pipe(clientRes);
        },
      );

      upstreamReq.on("error", () => {
        if (!clientRes.headersSent) {
          clientRes.writeHead(502, { "Content-Type": "application/json" });
          clientRes.end(JSON.stringify({ error: "Upstream llama-server unreachable" }));
        } else if (!clientRes.writableEnded) {
          clientRes.end();
        }
      });

      clientReq.on("aborted", () => {
        upstreamReq.destroy();
      });
      clientReq.pipe(upstreamReq);
    });

    server.on("connection", (socket) => {
      activeSockets.add(socket);
      socket.on("close", () => {
        activeSockets.delete(socket);
      });
    });

    server.once("error", reject);
    server.listen(0, LOOPBACK_HOST, () => {
      const addr = server.address();
      if (!addr || typeof addr === "string" || addr.port <= 0) {
        server.close(() => reject(new Error("Failed to bind llama-server activity proxy")));
        return;
      }
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((done) => {
            for (const socket of activeSockets) {
              socket.destroy();
            }
            activeSockets.clear();
            server.close(() => done());
          }),
      });
    });
  });
}

function resolveIdleUnloadMs(opts: LlamaServerControllerOptions): number {
  if (opts.idleUnloadMs !== undefined) {
    if (!Number.isFinite(opts.idleUnloadMs) || opts.idleUnloadMs < 0) {
      throw new RangeError(
        `idleUnloadMs must be a non-negative finite number, received ${String(opts.idleUnloadMs)}`,
      );
    }
    return Math.round(opts.idleUnloadMs);
  }
  if (opts.autoUnloadMinutes !== undefined) {
    if (!Number.isFinite(opts.autoUnloadMinutes) || opts.autoUnloadMinutes < 0) {
      throw new RangeError(
        `autoUnloadMinutes must be a non-negative finite number, received ${String(opts.autoUnloadMinutes)}`,
      );
    }
    return Math.round(opts.autoUnloadMinutes * 60_000);
  }
  return DEFAULT_AUTO_UNLOAD_MINUTES * 60_000;
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function findRuntimeBinaryInDir(runtimesDir: string): string | null {
  const activeSubdir = path.join(runtimesDir, "active");
  if (fs.existsSync(activeSubdir)) {
    const activeBinary = locateExtractedRuntimeBinary(activeSubdir, 4);
    if (activeBinary) {
      return activeBinary;
    }
  }

  const nestedExact = locateExtractedRuntimeBinary(runtimesDir, 4);
  if (nestedExact) {
    return nestedExact;
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(runtimesDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const sortedNames = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.endsWith(".part") &&
        !isSupportedRuntimeArchiveName(entry.name),
    )
    .map((entry) => entry.name)
    .sort();

  const matchingName = sortedNames.find((name) => name.startsWith("llama-server"));
  return matchingName ? path.join(runtimesDir, matchingName) : null;
}

function allocateEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, LOOPBACK_HOST, () => {
      const address = server.address();
      if (!address || typeof address === "string" || address.port <= 0) {
        server.close(() => reject(new Error("Failed to allocate ephemeral loopback port")));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
  });
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Builds `taskkill` arguments to forcefully terminate a Windows process tree (`/T /F`).
 */
export function buildWindowsTaskkillArgs(pid: number): string[] {
  return ["/PID", String(pid), "/T", "/F"];
}

function terminateWindowsProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
    timer.unref?.();

    try {
      const killer = spawn("taskkill", buildWindowsTaskkillArgs(pid), {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("exit", finish);
      killer.once("error", finish);
    } catch {
      finish();
    }
  });
}

function isPosixProcessGroupAlive(pgid: number): boolean {
  if (!Number.isInteger(pgid) || pgid <= 0) {
    return false;
  }
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

function signalPosixProcessTree(child: ChildProcess, signal: NodeJS.Signals | number): void {
  const pid = child.pid;
  if (!pid || pid <= 0) {
    return;
  }
  try {
    // Negative PID signals the detached process group so grandchildren cannot survive teardown.
    process.kill(-pid, signal);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") {
      try {
        child.kill(signal);
      } catch {
        // Process already exited
      }
    }
  }
}

async function waitForChildTermination(
  child: ChildProcess,
  procState: SpawnProcState,
  stopGraceMs: number,
  signal: NodeJS.Signals | number,
): Promise<void> {
  const pid = child.pid;
  if (!pid || pid <= 0 || procState.spawnError !== null) {
    return;
  }

  if (process.platform === "win32") {
    if (procState.exited) {
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(failsafeTimer);
        child.off("exit", finish);
        child.off("error", finish);
        resolve();
      };
      const failsafeTimer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
      failsafeTimer.unref?.();
      child.once("exit", finish);
      child.once("error", finish);
      void terminateWindowsProcessTree(pid).then(() => {
        if (procState.exited) {
          finish();
        }
      });
    });
    return;
  }

  if (procState.exited && !isPosixProcessGroupAlive(pid)) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let failsafeTimer: ReturnType<typeof setTimeout> | null = null;
    let groupPollTimer: ReturnType<typeof setInterval> | null = null;

    const isGroupDone = (): boolean => procState.exited && !isPosixProcessGroupAlive(pid);

    const finish = () => {
      if (settled) return;
      settled = true;
      if (graceTimer !== null) clearTimeout(graceTimer);
      if (failsafeTimer !== null) clearTimeout(failsafeTimer);
      if (groupPollTimer !== null) clearInterval(groupPollTimer);
      child.off("exit", onLeaderExit);
      child.off("error", onLeaderError);
      resolve();
    };

    const ensureGroupPolling = () => {
      if (groupPollTimer !== null) return;
      groupPollTimer = setInterval(() => {
        if (isGroupDone()) {
          finish();
        }
      }, POSIX_GROUP_POLL_INTERVAL_MS);
      groupPollTimer.unref?.();
    };

    const armFailsafe = () => {
      if (failsafeTimer !== null) return;
      failsafeTimer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
      failsafeTimer.unref?.();
    };

    const onLeaderExit = () => {
      if (isGroupDone()) {
        finish();
        return;
      }
      // Leader exited, but grandchild member(s) in the detached group remain alive;
      // keep grace/failsafe timers armed and poll until ESRCH instead of resolving early.
      ensureGroupPolling();
    };

    const onLeaderError = () => {
      if (isGroupDone()) {
        finish();
      } else {
        ensureGroupPolling();
      }
    };

    child.once("exit", onLeaderExit);
    child.once("error", onLeaderError);

    if (signal === "SIGKILL") {
      armFailsafe();
      signalPosixProcessTree(child, "SIGKILL");
      if (isGroupDone()) {
        finish();
      } else {
        ensureGroupPolling();
      }
      return;
    }

    graceTimer = setTimeout(() => {
      graceTimer = null;
      if (isGroupDone()) {
        finish();
        return;
      }
      armFailsafe();
      signalPosixProcessTree(child, "SIGKILL");
      if (isGroupDone()) {
        finish();
      } else {
        ensureGroupPolling();
      }
    }, stopGraceMs);
    graceTimer.unref?.();

    signalPosixProcessTree(child, signal);
    if (isGroupDone()) {
      finish();
    } else if (procState.exited) {
      ensureGroupPolling();
    }
  });
}

async function pollLlamaHealth(opts: {
  port: number;
  bootTimeoutMs: number;
  pollIntervalMs: number;
  abortSignal: AbortSignal;
  procState: SpawnProcState;
  stderrChunks: string[];
}): Promise<void> {
  const { port, bootTimeoutMs, pollIntervalMs, abortSignal, procState, stderrChunks } = opts;
  const deadline = Date.now() + bootTimeoutMs;
  const healthUrl = `http://${LOOPBACK_HOST}:${port}/health`;

  const formatExitError = (): Error => {
    const tail = stderrChunks.join("").trim();
    return new Error(
      `llama-server exited before becoming ready (code=${procState.exitCode ?? "null"}, signal=${procState.exitSignal ?? "null"})${tail ? `: ${tail}` : ""}`,
    );
  };

  while (!abortSignal.aborted && Date.now() <= deadline) {
    if (procState.spawnError) {
      throw new Error(`Failed to start llama-server: ${procState.spawnError.message}`, {
        cause: procState.spawnError,
      });
    }
    if (procState.exited) {
      throw formatExitError();
    }

    try {
      const res = await fetch(healthUrl, {
        method: "GET",
        signal: AbortSignal.any([abortSignal, AbortSignal.timeout(HEALTH_REQUEST_TIMEOUT_MS)]),
      });
      const status = res.status;
      // Ignore stream-cancel errors after HTTP status has already been read.
      await res.body?.cancel().catch(() => undefined);
      if (status === 200) {
        return;
      }
    } catch {
      // Server may still be loading weights or not yet listening; continue polling until timeout/abort
    }

    await abortableDelay(pollIntervalMs, abortSignal);
    // Re-check exit after the delay so an immediate crash is detected before
    // the deadline check fires, avoiding a "Timed out" error on slow CI runners.
    if (procState.exited && !abortSignal.aborted) {
      throw formatExitError();
    }
  }

  if (abortSignal.aborted) {
    if (procState.spawnError) {
      throw new Error(`Failed to start llama-server: ${procState.spawnError.message}`, {
        cause: procState.spawnError,
      });
    }
    if (procState.exited) {
      throw formatExitError();
    }
    throw new LlamaServerLoadAbortedError("llama-server boot aborted");
  }

  const tail = stderrChunks.join("").trim();
  throw new Error(
    `Timed out waiting for llama-server /health on ${LOOPBACK_HOST}:${port} after ${bootTimeoutMs}ms${tail ? `: ${tail}` : ""}`,
  );
}

async function defaultSpawnLlamaServer(opts: SpawnLlamaServerOptions): Promise<LlamaServerProcess> {
  const binaryPath = opts.runtime.binaryPath;
  if (!opts.runtime.installed || !binaryPath || !isRegularFile(binaryPath)) {
    throw new LlamaRuntimeNotInstalledError(
      binaryPath ? `Local "llama-server" binary not found at "${binaryPath}"` : undefined,
    );
  }

  const port = await allocateEphemeralPort();
  const kvCacheQuant = opts.hardware.activeProfile === "eco" ? "q4_0" : "q8_0";
  const llamaArgs = buildLlamaServerArgs({
    modelPath: opts.model.localPath,
    port,
    ctxSize: opts.ctxSize,
    gpuLayers: opts.gpuLayers,
    jinja: true,
    flashAttn: opts.gpuLayers > 0,
    kvCacheQuant,
    parallelSlots: 1,
  });

  const isJsFile = /\.(?:mjs|cjs|js)$/i.test(binaryPath);
  const command = opts.runnerExecutable ?? (isJsFile ? process.execPath : binaryPath);
  const spawnArgs =
    opts.runnerExecutable !== undefined || isJsFile ? [binaryPath, ...llamaArgs] : llamaArgs;

  const isWindows = process.platform === "win32";
  const child = spawn(command, spawnArgs, {
    cwd: path.dirname(binaryPath),
    detached: !isWindows,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
    env: { ...process.env },
  });

  const stderrChunks: string[] = [];
  child.stderr?.on("data", (chunk: Buffer | string) => {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    stderrChunks.push(text);
    if (stderrChunks.length > 30) {
      stderrChunks.shift();
    }
  });

  const probeAbort = new AbortController();
  const procState: SpawnProcState = {
    exited: false,
    exitCode: null,
    exitSignal: null,
    spawnError: null,
  };
  const exitListeners = new Set<(code: number | null, signal: NodeJS.Signals | null) => void>();

  let resolveSpawnError!: () => void;
  const spawnErrorSeen = new Promise<void>((resolve) => {
    resolveSpawnError = resolve;
  });

  child.once("error", (err) => {
    procState.spawnError = err;
    probeAbort.abort();
    resolveSpawnError();
  });

  child.once("exit", (code, signal) => {
    procState.exited = true;
    procState.exitCode = code;
    procState.exitSignal = signal;
    probeAbort.abort();
    for (const listener of exitListeners) {
      listener(code, signal);
    }
  });

  const kill = async (signal: NodeJS.Signals | number = "SIGTERM"): Promise<void> => {
    probeAbort.abort();
    await waitForChildTermination(child, procState, opts.stopGraceMs, signal);
  };

  const pid = child.pid ?? 0;
  if (pid <= 0) {
    probeAbort.abort();
    await Promise.race([spawnErrorSeen, abortableDelay(50)]);
    await kill("SIGKILL");
    if (procState.spawnError) {
      throw new Error(`Failed to start llama-server: ${procState.spawnError.message}`, {
        cause: procState.spawnError,
      });
    }
    throw new Error("Failed to obtain child PID for spawned llama-server");
  }

  const ready = pollLlamaHealth({
    port,
    bootTimeoutMs: opts.bootTimeoutMs,
    pollIntervalMs: opts.healthPollIntervalMs,
    abortSignal: probeAbort.signal,
    procState,
    stderrChunks,
  });
  ready.catch(() => undefined);

  return {
    pid,
    port,
    ready,
    kill,
    onExit: (listener) => {
      exitListeners.add(listener);
      return () => {
        exitListeners.delete(listener);
      };
    },
  };
}

/**
 * Single-flight on-demand lifecycle controller for local `llama-server` GGUF inference.
 * Enforces strict `127.0.0.1` loopback binding, Eco 1-slot replacement, Red-fit confirmation,
 * concurrent load serialization, and automatic idle unloading.
 */
export class LlamaServerController {
  private readonly customSpawnServer:
    | ((opts: SpawnLlamaServerOptions) => LlamaServerProcess | Promise<LlamaServerProcess>)
    | undefined;
  private readonly enableActivityProxy: boolean;
  private readonly configuredBinaryPath: string | null;
  private readonly runtimesDir: string | null;
  private readonly runnerExecutable: string | undefined;
  private readonly defaultCtxSize: number;
  private readonly bootTimeoutMs: number;
  private readonly healthPollIntervalMs: number;
  private readonly stopGraceMs: number;
  private readonly onStatusChange: ((status: ActiveLocalModelStatus) => void) | undefined;
  private readonly onError: ((err: unknown) => void) | undefined;
  private readonly now: () => number;

  private configuredRuntime: LlamaRuntimeStatus | null = null;
  private explicitBackend: GpuBackend | null = null;
  private idleUnloadMs: number;
  private currentStatus: ActiveLocalModelStatus = makeUnloadedStatus();
  private disposed = false;
  private epoch = 0;
  private activeProcess: ManagedProcess | null = null;
  private activeBoot: ActiveBoot | null = null;
  private activeLoad: PendingLoadRequest | null = null;
  private latestQueuedLoad: PendingLoadRequest | null = null;
  private readonly pendingRequests = new Set<PendingLoadRequest>();
  private readonly operationQueue: Array<{ run: () => Promise<void> }> = [];
  private queueRunning = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastUsedMonoMs = 0;

  constructor(opts: LlamaServerControllerOptions = {}) {
    this.customSpawnServer = opts.spawnServer;
    this.enableActivityProxy = opts.enableActivityProxy ?? opts.spawnServer === undefined;
    this.configuredBinaryPath = opts.binaryPath ? path.resolve(opts.binaryPath) : null;
    this.runtimesDir = opts.runtimesDir ? path.resolve(opts.runtimesDir) : null;
    this.runnerExecutable = opts.runnerExecutable;
    this.defaultCtxSize = opts.defaultCtxSize ?? DEFAULT_CTX_SIZE;
    if (!Number.isInteger(this.defaultCtxSize) || this.defaultCtxSize <= 0) {
      throw new RangeError(
        `defaultCtxSize must be a positive integer, received ${String(this.defaultCtxSize)}`,
      );
    }
    this.idleUnloadMs = resolveIdleUnloadMs(opts);
    this.bootTimeoutMs = opts.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS;
    this.healthPollIntervalMs = opts.healthPollIntervalMs ?? DEFAULT_HEALTH_POLL_INTERVAL_MS;
    this.stopGraceMs = opts.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;
    this.onStatusChange = opts.onStatusChange;
    this.onError = opts.onError;
    this.now = opts.now ?? (() => Date.now());

    if (opts.runtime !== undefined) {
      this.configuredRuntime = LlamaRuntimeStatusSchema.parse(opts.runtime);
      this.explicitBackend = this.configuredRuntime.backend;
    } else if (opts.backend !== undefined) {
      this.explicitBackend = GpuBackendSchema.parse(opts.backend);
    }
  }

  /**
   * Returns a validated snapshot of the active local model lifecycle and metrics.
   */
  status(): ActiveLocalModelStatus {
    return ActiveLocalModelStatusSchema.parse({ ...this.currentStatus });
  }

  /**
   * Returns the current installation and backend status of the `llama-server` binary.
   */
  runtimeStatus(): LlamaRuntimeStatus {
    if (this.configuredRuntime !== null) {
      return LlamaRuntimeStatusSchema.parse({ ...this.configuredRuntime });
    }

    const fallbackBackend: GpuBackend = this.explicitBackend ?? "cpu";

    if (this.configuredBinaryPath !== null) {
      return LlamaRuntimeStatusSchema.parse({
        installed: isRegularFile(this.configuredBinaryPath),
        binaryPath: isRegularFile(this.configuredBinaryPath) ? this.configuredBinaryPath : null,
        backend: fallbackBackend,
        version: null,
        sha256: null,
      });
    }

    if (this.runtimesDir !== null) {
      const discoveredPath = findRuntimeBinaryInDir(this.runtimesDir);
      if (discoveredPath !== null) {
        return LlamaRuntimeStatusSchema.parse({
          installed: true,
          binaryPath: discoveredPath,
          backend: fallbackBackend,
          version: null,
          sha256: null,
        });
      }
    }

    return LlamaRuntimeStatusSchema.parse({
      installed: false,
      binaryPath: null,
      backend: fallbackBackend,
      version: null,
      sha256: null,
    });
  }

  /**
   * Updates the controller's active `llama-server` runtime metadata (e.g., after download or USB import).
   */
  setRuntime(runtime: LlamaRuntimeStatus): void {
    const validated = LlamaRuntimeStatusSchema.parse(runtime);
    this.configuredRuntime = validated;
    this.explicitBackend = validated.backend;
  }

  /**
   * Dynamically updates the idle auto-unload threshold in milliseconds.
   */
  setIdleUnloadMs(idleUnloadMs: number): void {
    if (!Number.isFinite(idleUnloadMs) || idleUnloadMs < 0) {
      throw new RangeError(
        `idleUnloadMs must be a non-negative finite number, received ${String(idleUnloadMs)}`,
      );
    }
    this.idleUnloadMs = Math.round(idleUnloadMs);
    if (this.currentStatus.state === "ready" && !this.disposed) {
      this.scheduleIdleTimer(this.epoch);
    }
  }

  /**
   * Records inference activity, resetting the idle auto-unload timer and optionally updating
   * the latest measured `tokensPerSec` throughput.
   */
  touchActivity(tokensPerSec?: number): void {
    if (tokensPerSec !== undefined && (!Number.isFinite(tokensPerSec) || tokensPerSec < 0)) {
      throw new RangeError(
        `tokensPerSec must be a non-negative finite number, received ${String(tokensPerSec)}`,
      );
    }
    if (this.disposed || this.currentStatus.state !== "ready") {
      return;
    }

    const wallNowMs = this.now();
    this.lastUsedMonoMs = performance.now();
    this.currentStatus = {
      ...this.currentStatus,
      lastUsedAt: new Date(wallNowMs).toISOString(),
      ...(tokensPerSec !== undefined ? { tokensPerSec } : {}),
    };
    this.scheduleIdleTimer(this.epoch);
    if (tokensPerSec !== undefined) {
      this.emitStatusChange();
    }
  }

  /**
   * Loads a local GGUF model on `127.0.0.1`, enforcing Red-fit confirmation, single-flight
   * deduplication for concurrent identical loads, and strict 1-slot replacement.
   */
  load(model: LocalModelEntry, opts: LoadLlamaModelOptions): Promise<ActiveLocalModelStatus> {
    if (this.disposed) {
      return Promise.reject(new Error("LlamaServerController has been disposed"));
    }

    let validatedModel: LocalModelEntry;
    let hardware: HardwareSnapshot;
    let ctxSize: number;
    try {
      validatedModel = LocalModelEntrySchema.parse(model);
      hardware = HardwareSnapshotSchema.parse(opts.hardware);
      ctxSize = opts.ctxSize ?? this.defaultCtxSize;
      if (!Number.isInteger(ctxSize) || ctxSize <= 0) {
        throw new RangeError(`ctxSize must be a positive integer, received ${String(ctxSize)}`);
      }
    } catch (err) {
      return Promise.reject(err);
    }

    if (
      this.currentStatus.state === "ready" &&
      this.currentStatus.modelId === validatedModel.id &&
      this.currentStatus.ctxSize === ctxSize &&
      this.pendingRequests.size === 0 &&
      this.activeBoot === null &&
      !this.queueRunning &&
      this.operationQueue.length === 0
    ) {
      this.touchActivity();
      return Promise.resolve(this.status());
    }

    const estimate = estimateModelRam({
      ggufBytes: validatedModel.sizeBytes,
      ctxTokens: ctxSize,
      freeRamBytes: Math.round(hardware.freeRamMb * BYTES_PER_MIB),
      profile: hardware.activeProfile,
    });

    if (estimate.fit === "red" && opts.confirmOversize !== true) {
      return Promise.reject(new OversizeModelError(validatedModel.id, estimate));
    }

    try {
      this.resolveRunnableRuntime(hardware.gpuBackend);
    } catch (err) {
      return Promise.reject(err);
    }

    const coalesceTarget = this.latestQueuedLoad ?? this.activeLoad;
    if (
      coalesceTarget &&
      !coalesceTarget.cancelled &&
      coalesceTarget.modelId === validatedModel.id &&
      coalesceTarget.ctxSize === ctxSize
    ) {
      return coalesceTarget.promise;
    }

    let resolveRequest!: (status: ActiveLocalModelStatus) => void;
    let rejectRequest!: (err: unknown) => void;
    const requestPromise = new Promise<ActiveLocalModelStatus>((resolve, reject) => {
      resolveRequest = resolve;
      rejectRequest = reject;
    });

    const request: PendingLoadRequest = {
      modelId: validatedModel.id,
      ctxSize,
      cancelled: false,
      promise: requestPromise,
    };
    this.pendingRequests.add(request);
    this.latestQueuedLoad = request;

    void this.enqueueOperation(async () => {
      if (this.latestQueuedLoad === request) {
        this.latestQueuedLoad = null;
      }
      this.activeLoad = request;
      try {
        if (request.cancelled || this.disposed) {
          throw new LlamaServerLoadAbortedError("Local model load aborted before startup");
        }
        return await this.executeLoad(
          validatedModel,
          hardware,
          ctxSize,
          estimate.estimatedRamMb,
          request,
        );
      } finally {
        if (this.activeLoad === request) {
          this.activeLoad = null;
        }
        this.pendingRequests.delete(request);
      }
    }).then(resolveRequest, rejectRequest);

    return requestPromise;
  }

  /**
   * Unloads any active or booting `llama-server` process tree and cancels queued loads.
   */
  unload(): Promise<void> {
    this.cancelPendingAndActiveBoot();
    return this.enqueueOperation(async () => {
      await this.stopActiveProcess();
    });
  }

  /**
   * Permanently disposes the controller, cancelling timers and terminating any child process tree.
   */
  dispose(): Promise<void> {
    this.disposed = true;
    this.cancelPendingAndActiveBoot();
    return this.enqueueOperation(async () => {
      await this.stopActiveProcess();
    });
  }

  private enqueueOperation<T>(op: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.operationQueue.push({
        run: async () => {
          try {
            resolve(await op());
          } catch (err) {
            reject(err);
          }
        },
      });

      if (!this.queueRunning) {
        this.drainQueue();
      }
    });
  }

  private drainQueue(): void {
    if (this.queueRunning) {
      return;
    }
    const next = this.operationQueue.shift();
    if (!next) {
      return;
    }
    this.queueRunning = true;
    void next.run().finally(() => {
      this.queueRunning = false;
      this.drainQueue();
    });
  }

  private cancelPendingAndActiveBoot(): void {
    this.epoch += 1;
    this.clearIdleTimer();
    this.latestQueuedLoad = null;

    for (const req of this.pendingRequests) {
      req.cancelled = true;
    }

    if (this.activeBoot !== null) {
      this.activeBoot.aborted = true;
      this.activeBoot.resolveAborted();
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleTimer(expectedEpoch: number): void {
    this.clearIdleTimer();
    if (this.disposed || this.idleUnloadMs <= 0 || this.currentStatus.state !== "ready") {
      return;
    }

    const elapsed = Math.max(0, performance.now() - this.lastUsedMonoMs);
    const delayMs = Math.max(1, this.idleUnloadMs - elapsed);

    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.disposed || this.epoch !== expectedEpoch || this.currentStatus.state !== "ready") {
        return;
      }

      const currentElapsed = performance.now() - this.lastUsedMonoMs;
      if (currentElapsed < this.idleUnloadMs) {
        this.scheduleIdleTimer(expectedEpoch);
        return;
      }

      void this.enqueueOperation(async () => {
        if (
          this.disposed ||
          this.epoch !== expectedEpoch ||
          this.currentStatus.state !== "ready" ||
          this.pendingRequests.size > 0
        ) {
          return;
        }
        await this.stopActiveProcess();
      }).catch((err) => {
        // Never allow background idle-unload queue errors to become unhandled rejections.
        this.reportObserverError(err);
      });
    }, delayMs);
    this.idleTimer.unref?.();
  }

  private reportObserverError(err: unknown): void {
    try {
      this.onError?.(err);
    } catch {
      // Ignore secondary observer errors.
    }
  }

  private emitStatusChange(): void {
    if (!this.onStatusChange) {
      return;
    }
    try {
      this.onStatusChange(this.status());
    } catch (err) {
      // Isolate status-listener faults so process lifecycle and teardown never wedge or leak.
      this.reportObserverError(err);
    }
  }

  private resolveRunnableRuntime(hardwareBackend: GpuBackend): {
    runtime: LlamaRuntimeStatus;
    effectiveBackend: GpuBackend;
  } {
    const rt = this.runtimeStatus();
    if (this.customSpawnServer !== undefined) {
      if (this.configuredRuntime !== null && !this.configuredRuntime.installed) {
        throw new LlamaRuntimeNotInstalledError();
      }
      const effectiveBackend: GpuBackend =
        hardwareBackend === "cpu" || this.explicitBackend === "cpu"
          ? "cpu"
          : (this.explicitBackend ?? hardwareBackend);
      const runtime: LlamaRuntimeStatus = rt.installed
        ? rt
        : {
            installed: true,
            binaryPath: "mock-llama-server",
            backend: effectiveBackend,
            version: null,
            sha256: null,
          };
      return { runtime, effectiveBackend };
    }

    if (!rt.installed || !rt.binaryPath || !isRegularFile(rt.binaryPath)) {
      throw new LlamaRuntimeNotInstalledError(
        rt.binaryPath ? `Local "llama-server" binary not found at "${rt.binaryPath}"` : undefined,
      );
    }

    const effectiveBackend: GpuBackend =
      hardwareBackend === "cpu" || this.explicitBackend === "cpu"
        ? "cpu"
        : (this.explicitBackend ?? hardwareBackend);

    return { runtime: rt, effectiveBackend };
  }

  private async killManagedProcess(managed: ManagedProcess): Promise<void> {
    if (managed.killPromise) {
      return managed.killPromise;
    }

    managed.killPromise = (async () => {
      managed.unsubscribeExit?.();
      managed.unsubscribeExit = undefined;

      if (managed.activityProxy) {
        const proxy = managed.activityProxy;
        managed.activityProxy = null;
        await proxy.close().catch(() => undefined);
      }

      if (!managed.proc && managed.spawnPromise) {
        try {
          managed.proc = await managed.spawnPromise;
        } catch {
          return;
        }
      }

      if (managed.proc && !managed.killed) {
        managed.killed = true;
        await Promise.resolve(managed.proc.kill());
      }
    })();

    return managed.killPromise;
  }

  private async stopActiveProcess(): Promise<void> {
    this.clearIdleTimer();

    const procToStop = this.activeProcess;
    if (procToStop === null) {
      if (this.currentStatus.state !== "unloaded") {
        this.currentStatus = makeUnloadedStatus();
        this.emitStatusChange();
      }
      return;
    }

    this.epoch += 1;
    this.activeProcess = null;
    this.currentStatus = {
      ...this.currentStatus,
      state: "unloading",
      baseUrl: null,
      tokensPerSec: null,
    };

    try {
      this.emitStatusChange();
      await this.killManagedProcess(procToStop);
    } finally {
      this.currentStatus = makeUnloadedStatus();
      this.emitStatusChange();
    }
  }

  private async executeLoad(
    model: LocalModelEntry,
    hardware: HardwareSnapshot,
    ctxSize: number,
    estimatedRamMb: number,
    request: PendingLoadRequest,
  ): Promise<ActiveLocalModelStatus> {
    if (
      this.currentStatus.state === "ready" &&
      this.currentStatus.modelId === model.id &&
      this.currentStatus.ctxSize === ctxSize &&
      !request.cancelled &&
      !this.disposed
    ) {
      this.touchActivity();
      return this.status();
    }

    if (this.activeProcess !== null) {
      await this.stopActiveProcess();
    }

    if (request.cancelled || this.disposed) {
      throw new LlamaServerLoadAbortedError("Local model load aborted");
    }

    const { runtime, effectiveBackend } = this.resolveRunnableRuntime(hardware.gpuBackend);
    const gpuLayers = resolveGpuLayers(effectiveBackend, {
      modelSizeBytes: model.sizeBytes,
      freeRamMb: hardware.freeRamMb,
    });

    const bootEpoch = ++this.epoch;
    this.clearIdleTimer();
    this.currentStatus = {
      state: "loading",
      modelId: model.id,
      modelName: model.name,
      port: null,
      baseUrl: null,
      pid: null,
      ctxSize,
      estimatedRamMb,
      tokensPerSec: null,
      lastUsedAt: null,
    };
    this.emitStatusChange();

    const managed: ManagedProcess = {
      epoch: bootEpoch,
      proc: null,
      spawnPromise: null,
      activityProxy: null,
      killed: false,
      killPromise: null,
    };
    this.activeProcess = managed;

    let resolveAborted!: () => void;
    const abortSignalPromise = new Promise<"aborted">((resolve) => {
      resolveAborted = () => resolve("aborted");
    });

    const bootRecord: ActiveBoot = {
      epoch: bootEpoch,
      aborted: false,
      resolveAborted,
    };
    this.activeBoot = bootRecord;

    const resetUnloadedOnFailure = () => {
      if (this.activeBoot === bootRecord) {
        this.activeBoot = null;
      }
      if (this.activeProcess === managed) {
        this.activeProcess = null;
      }
      if (this.epoch === bootEpoch) {
        this.currentStatus = makeUnloadedStatus();
        this.emitStatusChange();
      }
    };

    try {
      const spawnOpts: SpawnLlamaServerOptions = {
        model,
        runtime,
        hardware,
        ctxSize,
        gpuLayers,
        host: LOOPBACK_HOST,
        bootTimeoutMs: this.bootTimeoutMs,
        healthPollIntervalMs: this.healthPollIntervalMs,
        stopGraceMs: this.stopGraceMs,
        ...(this.runnerExecutable !== undefined ? { runnerExecutable: this.runnerExecutable } : {}),
      };

      const spawnFn = this.customSpawnServer ?? defaultSpawnLlamaServer;
      const maxAttempts = this.customSpawnServer === undefined ? MAX_PORT_BIND_ATTEMPTS : 1;
      let proc!: LlamaServerProcess;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        managed.proc = null;
        managed.spawnPromise = null;
        managed.unsubscribeExit?.();
        managed.unsubscribeExit = undefined;

        const spawnResult = spawnFn(spawnOpts);
        if (isPromiseLike(spawnResult)) {
          managed.spawnPromise = spawnResult;
          const spawnOutcome = await Promise.race([
            spawnResult.then(
              (resolved) => ({ kind: "spawned" as const, proc: resolved }),
              (err: unknown) => ({ kind: "error" as const, err }),
            ),
            abortSignalPromise.then(() => ({ kind: "aborted" as const })),
          ]);

          if (
            spawnOutcome.kind === "aborted" ||
            bootRecord.aborted ||
            request.cancelled ||
            this.disposed ||
            this.epoch !== bootEpoch
          ) {
            throw new LlamaServerLoadAbortedError("Local model load aborted");
          }

          if (spawnOutcome.kind === "error") {
            if (attempt < maxAttempts && isAddressInUseError(spawnOutcome.err)) {
              continue;
            }
            throw spawnOutcome.err;
          }
          proc = spawnOutcome.proc;
          managed.proc = proc;
        } else {
          proc = spawnResult;
          managed.proc = proc;
        }

        if (bootRecord.aborted || request.cancelled || this.disposed || this.epoch !== bootEpoch) {
          throw new LlamaServerLoadAbortedError("Local model load aborted");
        }

        this.currentStatus = {
          ...this.currentStatus,
          port: proc.port > 0 ? proc.port : null,
          pid: proc.pid > 0 ? proc.pid : null,
        };

        if (proc.onExit) {
          const unsub = proc.onExit(() => {
            if (
              this.currentStatus.state === "ready" &&
              this.epoch === bootEpoch &&
              this.activeProcess === managed
            ) {
              this.epoch += 1;
              this.clearIdleTimer();
              managed.unsubscribeExit?.();
              managed.unsubscribeExit = undefined;
              const proxyToClose = managed.activityProxy;
              managed.activityProxy = null;
              if (proxyToClose) {
                void proxyToClose.close().catch(() => undefined);
              }
              this.activeProcess = null;
              this.currentStatus = makeUnloadedStatus();
              this.emitStatusChange();
            }
          });
          if (typeof unsub === "function") {
            managed.unsubscribeExit = unsub;
          }
        }

        const guardedReady = proc.ready.then(
          () => ({ kind: "ready" as const }),
          (err: unknown) => ({ kind: "error" as const, err }),
        );

        const outcome = await Promise.race([
          guardedReady,
          abortSignalPromise.then(() => ({ kind: "aborted" as const })),
        ]);

        if (
          outcome.kind === "aborted" ||
          bootRecord.aborted ||
          request.cancelled ||
          this.disposed ||
          this.epoch !== bootEpoch
        ) {
          throw new LlamaServerLoadAbortedError("Local model load aborted");
        }

        if (outcome.kind === "error") {
          if (attempt < maxAttempts && isAddressInUseError(outcome.err)) {
            await Promise.resolve(proc.kill()).catch(() => undefined);
            continue;
          }
          throw outcome.err;
        }

        break;
      }

      let exposedPort = proc.port;
      if (this.enableActivityProxy && proc.port > 0) {
        const proxy = await startLlamaActivityProxy(proc.port, (tps) => {
          if (this.epoch === bootEpoch && this.activeProcess === managed) {
            this.touchActivity(tps);
          }
        });
        if (bootRecord.aborted || request.cancelled || this.disposed || this.epoch !== bootEpoch) {
          await proxy.close().catch(() => undefined);
          throw new LlamaServerLoadAbortedError("Local model load aborted");
        }
        managed.activityProxy = proxy;
        exposedPort = proxy.port;
      }

      this.activeBoot = null;
      const wallNowMs = this.now();
      this.lastUsedMonoMs = performance.now();
      this.currentStatus = ActiveLocalModelStatusSchema.parse({
        state: "ready",
        modelId: model.id,
        modelName: model.name,
        port: exposedPort,
        baseUrl: `http://${LOOPBACK_HOST}:${exposedPort}`,
        pid: proc.pid,
        ctxSize,
        estimatedRamMb,
        tokensPerSec: null,
        lastUsedAt: new Date(wallNowMs).toISOString(),
      });
      this.scheduleIdleTimer(bootEpoch);
      this.emitStatusChange();
      return this.status();
    } catch (err) {
      // Preserve the primary boot failure if teardown also raises.
      await this.killManagedProcess(managed).catch(() => undefined);
      resetUnloadedOnFailure();
      throw err;
    }
  }
}
