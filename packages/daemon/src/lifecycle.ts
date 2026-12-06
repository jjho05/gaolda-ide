import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DaemonDiscovery } from "@gaolda/contracts";
import {
  isPidAlive,
  readValidDiscovery,
  releaseStartupLock,
  removeDiscoveryFile,
  tryAcquireStartupLock,
} from "./auth.js";
import {
  type DaemonServer,
  type DaemonServerOptions,
  createDaemonServer,
  getDefaultRunDir,
} from "./server.js";

const DEFAULT_ENSURE_TIMEOUT_MS = 12_000;
const DEFAULT_POLL_INTERVAL_MS = 40;
const DEFAULT_STOP_TIMEOUT_MS = 2500;

const TS_IMPORT_HOOK =
  'import { register } from "node:module";' +
  'const hooks = `export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) { if (s.endsWith(".js") && (s.startsWith("./") || s.startsWith("../"))) { return await n(s.slice(0, -3) + ".ts", c); } throw e; } }`;' +
  'register("data:text/javascript," + encodeURIComponent(hooks));';

const inFlightEnsure = new Map<string, Promise<DaemonDiscovery>>();

/**
 * Options for `ensureDaemonRunning`.
 */
export interface EnsureDaemonOptions {
  dbPath?: string;
  allowedOrigins?: string[];
  timeoutMs?: number;
  pollIntervalMs?: number;
  entrypointPath?: string;
  isPidAlive?: (pid: number) => boolean;
}

/**
 * Options for `stopDaemon`.
 */
export interface StopDaemonOptions {
  timeoutMs?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface ResolveSpawnOptions {
  entrypointPath?: string;
  moduleDir?: string;
}

/**
 * Resolves the command and arguments used to spawn `gaolda-daemon`.
 * Prefers sibling `index.js` when running compiled `dist/`, sibling `index.ts` when
 * running from source `src/`, and falls back to `../dist/index.js` only if `src/index.ts`
 * is absent.
 */
export function resolveSpawnInvocation(
  daemonArgs: string[],
  opts: ResolveSpawnOptions = {},
): { command: string; args: string[] } {
  if (opts.entrypointPath) {
    return { command: process.execPath, args: [opts.entrypointPath, ...daemonArgs] };
  }

  const currentDir = opts.moduleDir ?? path.dirname(fileURLToPath(import.meta.url));
  const siblingJs = path.join(currentDir, "index.js");
  if (fs.existsSync(siblingJs)) {
    return { command: process.execPath, args: [siblingJs, ...daemonArgs] };
  }

  const siblingTs = path.join(currentDir, "index.ts");
  if (fs.existsSync(siblingTs)) {
    const hookUrl = `data:text/javascript,${encodeURIComponent(TS_IMPORT_HOOK)}`;
    return {
      command: process.execPath,
      args: ["--experimental-strip-types", "--import", hookUrl, siblingTs, ...daemonArgs],
    };
  }

  const distJs = path.resolve(currentDir, "../dist/index.js");
  if (fs.existsSync(distJs)) {
    return { command: process.execPath, args: [distJs, ...daemonArgs] };
  }

  return { command: "gaolda-daemon", args: daemonArgs };
}

function buildDaemonCliArgs(runDir: string, opts?: EnsureDaemonOptions): string[] {
  const args = ["--run-dir", runDir];
  if (opts?.dbPath) {
    args.push("--db-path", opts.dbPath);
  }
  if (opts?.allowedOrigins) {
    for (const origin of opts.allowedOrigins) {
      args.push("--allowed-origin", origin);
    }
  }
  return args;
}

/**
 * Starts a `DaemonServer` in the current process and returns both server handle and discovery info.
 */
export async function startDaemon(
  opts: DaemonServerOptions = {},
): Promise<{ server: DaemonServer; discovery: DaemonDiscovery }> {
  const server = createDaemonServer(opts);
  const discovery = await server.start();
  return { server, discovery };
}

/**
 * Returns live daemon discovery if `gaolda-daemon` is already running in `runDir`,
 * otherwise spawns a detached `gaolda-daemon` process and polls `readValidDiscovery`
 * up to `timeoutMs` (default 3000ms).
 */
export async function ensureDaemonRunning(
  runDir?: string,
  opts: EnsureDaemonOptions = {},
): Promise<DaemonDiscovery> {
  const resolvedRunDir = path.resolve(runDir ?? getDefaultRunDir());
  const existing = await readValidDiscovery(resolvedRunDir, opts.isPidAlive);
  if (existing) {
    return existing;
  }

  const pending = inFlightEnsure.get(resolvedRunDir);
  if (pending) {
    return pending;
  }

  const task = (async () => {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_ENSURE_TIMEOUT_MS;
    const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;

    // Cross-process startup lock prevents CLI + Desktop from double-spawning daemons concurrently.
    let acquiredLock = await tryAcquireStartupLock(resolvedRunDir, opts.isPidAlive);
    while (!acquiredLock && Date.now() <= deadline) {
      const discovered = await readValidDiscovery(resolvedRunDir, opts.isPidAlive);
      if (discovered) {
        return discovered;
      }
      await delay(pollIntervalMs);
      acquiredLock = await tryAcquireStartupLock(resolvedRunDir, opts.isPidAlive);
    }

    // Re-check discovery right after acquiring the startup lock.
    const postLockExisting = await readValidDiscovery(resolvedRunDir, opts.isPidAlive);
    if (postLockExisting) {
      if (acquiredLock) {
        await releaseStartupLock(resolvedRunDir);
      }
      return postLockExisting;
    }

    try {
      const daemonArgs = buildDaemonCliArgs(resolvedRunDir, opts);
      const { command, args } = resolveSpawnInvocation(daemonArgs, {
        entrypointPath: opts.entrypointPath,
      });

      const state: {
        spawnError: Error | null;
        exitedEarly: { code: number | null; signal: NodeJS.Signals | null } | null;
      } = {
        spawnError: null,
        exitedEarly: null,
      };

      const child = spawn(command, args, {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: process.env,
      });

      child.once("error", (err) => {
        state.spawnError = err;
      });
      child.once("exit", (code, signal) => {
        state.exitedEarly = { code, signal };
      });
      child.unref();

      while (Date.now() <= deadline) {
        const discovery = await readValidDiscovery(resolvedRunDir, opts.isPidAlive);
        if (discovery) {
          return discovery;
        }
        if (state.spawnError) {
          throw new Error(`Failed to spawn gaolda-daemon: ${state.spawnError.message}`, {
            cause: state.spawnError,
          });
        }
        if (state.exitedEarly) {
          const finalCheck = await readValidDiscovery(resolvedRunDir, opts.isPidAlive);
          if (finalCheck) {
            return finalCheck;
          }
          throw new Error(
            `gaolda-daemon exited before publishing discovery (code=${state.exitedEarly.code ?? "null"}, signal=${state.exitedEarly.signal ?? "null"})`,
          );
        }
        await delay(pollIntervalMs);
      }

      try {
        child.kill("SIGTERM");
      } catch {
        // ignore if child already exited
      }
      if (child.pid && child.pid > 0) {
        const killWait = Date.now() + 500;
        while (Date.now() < killWait && isPidAlive(child.pid)) {
          await delay(25);
        }
        if (isPidAlive(child.pid)) {
          try {
            process.kill(child.pid, "SIGKILL");
          } catch {
            // already exited
          }
        }
      }

      throw new Error(
        `Timed out waiting for gaolda-daemon discovery in "${resolvedRunDir}" after ${timeoutMs}ms`,
      );
    } finally {
      if (acquiredLock) {
        await releaseStartupLock(resolvedRunDir);
      }
    }
  })();

  inFlightEnsure.set(resolvedRunDir, task);
  try {
    return await task;
  } finally {
    inFlightEnsure.delete(resolvedRunDir);
  }
}

/**
 * Stops a running `gaolda-daemon` cleanly via `daemon.shutdown` RPC, falling back to
 * `SIGTERM` and discovery file cleanup if needed. Returns `true` if a daemon was stopped.
 */
export async function stopDaemon(runDir?: string, opts: StopDaemonOptions = {}): Promise<boolean> {
  const resolvedRunDir = path.resolve(runDir ?? getDefaultRunDir());
  const discovery = await readValidDiscovery(resolvedRunDir);
  if (!discovery) {
    return false;
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;

  try {
    await fetch(`http://${discovery.host}:${discovery.port}/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "lifecycle-shutdown",
        method: "daemon.shutdown",
        params: {},
      }),
      signal: AbortSignal.timeout(1000),
    });
  } catch {
    // Fall back to process signal below if RPC fails
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(discovery.pid)) {
      await removeDiscoveryFile(resolvedRunDir, discovery.token);
      return true;
    }
    await delay(40);
  }

  try {
    process.kill(discovery.pid, "SIGTERM");
  } catch {
    // process may have exited right as timeout elapsed
  }

  const sigDeadline = Date.now() + 1000;
  while (Date.now() < sigDeadline && isPidAlive(discovery.pid)) {
    await delay(40);
  }

  if (isPidAlive(discovery.pid)) {
    try {
      process.kill(discovery.pid, "SIGKILL");
    } catch {
      // process may have exited right before SIGKILL
    }
    const hardDeadline = Date.now() + 500;
    while (Date.now() < hardDeadline && isPidAlive(discovery.pid)) {
      await delay(25);
    }
  }

  await removeDiscoveryFile(resolvedRunDir, discovery.token);
  return true;
}
