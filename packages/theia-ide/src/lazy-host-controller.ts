import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type IdeHostStatus,
  IdeHostStatusSchema,
  type Locale,
  normalizeRepoPath,
} from "@gaolda/contracts";
import {
  type LoopbackAuthBridge,
  extractTheiaConnectionToken,
  startLoopbackAuthBridge,
} from "./loopback-auth-bridge.js";

const DEFAULT_BOOT_TIMEOUT_MS = 30_000;
const DEFAULT_PROBE_INTERVAL_MS = 75;
const DEFAULT_STOP_GRACE_MS = 1_500;
const POST_SIGKILL_FAILSAFE_MS = 1_000;
const POSIX_GROUP_POLL_INTERVAL_MS = 20;

/**
 * Explicit finite state machine states for the lazy-started Eclipse Theia IDE host.
 */
export type IdeHostState = IdeHostStatus["state"];

/**
 * Handle to a spawned Eclipse Theia backend host process.
 */
export interface IdeHostProcess {
  pid: number;
  port: number;
  url?: string;
  ready: Promise<void>;
  kill: (signal?: NodeJS.Signals | number) => void | Promise<void>;
  onExit?: (
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ) => (() => void) | undefined;
}

/**
 * Optional runtime parameters forwarded when launching or retargeting the IDE host.
 */
export interface EnsureIdeHostOptions {
  locale?: Locale;
  offlineMode?: boolean;
  extraPluginDirs?: readonly string[];
  maxOldSpaceMb?: number;
}

/**
 * Contract consumed by `@gaolda/daemon` to manage the Ring 3 Eclipse Theia host lazily.
 */
export interface IdeHostController {
  ensureRunning(workspacePath: string, opts?: EnsureIdeHostOptions): Promise<IdeHostStatus>;
  hibernate(): Promise<void>;
  retargetWorkspace(workspacePath: string, opts?: EnsureIdeHostOptions): Promise<IdeHostStatus>;
  status(): IdeHostStatus;
}

/**
 * Configuration options for `LazyIdeHostController`.
 */
export interface LazyIdeHostControllerOptions {
  spawnHost?: (
    workspacePath: string,
    opts?: EnsureIdeHostOptions,
  ) => IdeHostProcess | Promise<IdeHostProcess>;
  backendMainPath?: string;
  backendEntrypoint?: string;
  nodeExecutable?: string;
  pluginsDir?: string;
  extraPluginDirs?: readonly string[];
  theiaConfigDir?: string;
  offlineMode?: boolean;
  maxOldSpaceMb?: number;
  bootTimeoutMs?: number;
  stopGraceMs?: number;
  theme?: string;
  locale?: Locale;
}

interface ManagedProcess {
  epoch: number;
  proc: IdeHostProcess | null;
  spawnPromise: Promise<IdeHostProcess> | null;
  killed: boolean;
  killPromise: Promise<void> | null;
  unsubscribeExit?: (() => void) | undefined;
}

interface ActiveBoot {
  epoch: number;
  workspacePath: string;
  promise: Promise<IdeHostStatus>;
  aborted: boolean;
  resolveAborted: () => void;
}

function isWindowsDriveOrUncPath(value: string): boolean {
  return /^[A-Za-z]:/.test(value) || value.startsWith("\\\\") || /^\/\/[^/]/.test(value);
}

/**
 * Normalizes a workspace path across POSIX, Windows drive/UNC, trailing-slash,
 * Unicode NFC, and relative inputs while keeping Windows paths intact on POSIX hosts.
 */
export function normalizeWorkspacePath(rawPath: string): string {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    throw new Error("workspacePath must be a non-empty string");
  }
  const trimmed = rawPath.trim();
  if (isWindowsDriveOrUncPath(trimmed)) {
    return normalizeRepoPath(trimmed);
  }
  const resolved = path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed);
  return normalizeRepoPath(resolved);
}

function makeHibernatedStatus(): IdeHostStatus {
  return {
    state: "hibernated",
    url: null,
    workspacePath: null,
    pid: null,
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

function resolvePackageRoot(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "..");
}

function allocateEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string" || address.port <= 0) {
        server.close(() => reject(new Error("Failed to allocate ephemeral localhost port")));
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function terminateWindowsProcessTree(pid: number, onFallbackKill?: () => void): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let killer: ChildProcess | null = null;
    const finish = (killFallback: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killFallback) {
        try {
          onFallbackKill?.();
        } catch {
          // Process already exited
        }
      }
      resolve();
    };
    const timer = setTimeout(
      () => {
        try {
          killer?.kill("SIGKILL");
        } catch {
          // Ignore
        }
        finish(true);
      },
      Math.max(250, POST_SIGKILL_FAILSAFE_MS - 250),
    );
    timer.unref?.();

    try {
      killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("exit", (code) => finish(code !== 0));
      killer.once("error", () => finish(true));
    } catch {
      finish(true);
    }
  });
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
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
    // Negative PID signals the entire process group created with detached: true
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

function enrichTheiaChildPath(basePath: string | undefined): string {
  const isWin = process.platform === "win32";
  const delimiter = isWin ? ";" : ":";
  const home = isWin
    ? (process.env.USERPROFILE ?? os.homedir())
    : (process.env.HOME ?? os.homedir());
  const existing = (basePath ?? "")
    .split(delimiter)
    .map((s) => s.trim())
    .filter(Boolean);
  const candidates: string[] = isWin
    ? [
        ...(process.env.APPDATA ? [path.join(process.env.APPDATA, "npm")] : []),
        ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, "pnpm")] : []),
        ...(home
          ? [
              path.join(home, ".local", "bin"),
              path.join(home, ".opencode", "bin"),
              path.join(home, ".cargo", "bin"),
              path.join(home, ".bun", "bin"),
              path.join(home, "scoop", "shims"),
            ]
          : []),
      ]
    : [
        ...(home
          ? [
              path.join(home, ".local", "bin"),
              path.join(home, ".opencode", "bin"),
              path.join(home, ".claude", "local"),
              path.join(home, ".bun", "bin"),
              path.join(home, ".cargo", "bin"),
              path.join(home, ".volta", "bin"),
              path.join(home, ".npm-global", "bin"),
              path.join(home, "go", "bin"),
            ]
          : []),
        ...(process.platform === "darwin"
          ? ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/usr/local/sbin"]
          : ["/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/snap/bin"]),
      ];
  const seen = new Set(existing.map((d) => (isWin ? d.toLowerCase() : d)));
  const merged = [...existing];
  for (const dir of candidates) {
    const key = isWin ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    try {
      if (fs.statSync(dir).isDirectory()) {
        seen.add(key);
        merged.push(dir);
      }
    } catch {
      // Directory does not exist
    }
  }
  return merged.join(delimiter);
}

function createDefaultSpawnHost(
  opts: LazyIdeHostControllerOptions,
): (workspacePath: string, runOpts?: EnsureIdeHostOptions) => Promise<IdeHostProcess> {
  const packageRoot = resolvePackageRoot();
  const backendMainPath =
    opts.backendEntrypoint ??
    opts.backendMainPath ??
    path.join(packageRoot, "lib", "backend", "main.js");
  const nodeExecutable = opts.nodeExecutable ?? process.execPath;
  const builtPluginsDir = path.join(packageRoot, "lib", "plugins");
  const pluginsDir =
    opts.pluginsDir ??
    (fs.existsSync(builtPluginsDir) ? builtPluginsDir : path.join(packageRoot, "src"));
  const bootTimeoutMs = opts.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS;
  const stopGraceMs = opts.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;
  const defaultTheme = opts.theme ?? process.env.GAOLDA_THEME ?? "Gaolda Dark";
  const defaultLocale = opts.locale ?? process.env.GAOLDA_LOCALE ?? "es";
  const defaultOfflineMode = opts.offlineMode ?? false;
  const defaultExtraPluginDirs = opts.extraPluginDirs ?? [];
  const defaultTheiaConfigDir =
    opts.theiaConfigDir ??
    process.env.THEIA_CONFIG_DIR ??
    path.join(os.homedir(), ".gaolda", "theia-config");
  const defaultMaxOldSpaceMb = opts.maxOldSpaceMb;

  const spawnOnce = async (
    workspacePath: string,
    runOpts?: EnsureIdeHostOptions,
  ): Promise<IdeHostProcess> => {
    if (!fs.existsSync(backendMainPath)) {
      throw new Error(
        `Gaolda IDE host bundle not found at "${backendMainPath}". Run "pnpm --filter @gaolda/theia-ide build" first.`,
      );
    }
    if (!fs.existsSync(workspacePath) || !fs.statSync(workspacePath).isDirectory()) {
      throw new Error(`Workspace directory does not exist on disk: "${workspacePath}"`);
    }
    fs.mkdirSync(defaultTheiaConfigDir, { recursive: true });

    const effectiveOffline = runOpts?.offlineMode ?? defaultOfflineMode;
    const effectiveExtraPluginDirs = runOpts?.extraPluginDirs ?? defaultExtraPluginDirs;
    const effectiveMaxOldSpaceMb = runOpts?.maxOldSpaceMb ?? defaultMaxOldSpaceMb;
    const deployedPluginsDir = path.resolve(defaultTheiaConfigDir, "deployedPlugins");
    try {
      fs.mkdirSync(deployedPluginsDir, { recursive: true });
    } catch {
      // Ignore unwritable config dir
    }
    const allPluginDirs = [pluginsDir];
    for (const extraDir of effectiveExtraPluginDirs) {
      const resolvedExtra = path.resolve(extraDir);
      if (resolvedExtra === deployedPluginsDir) {
        // Theia's PluginVSCodeDeployerParticipant loads <THEIA_CONFIG_DIR>/deployedPlugins
        // as PluginType.User so imported & VSIX extensions show under INSTALLED (not BUILT-IN).
        continue;
      }
      if (!allPluginDirs.includes(resolvedExtra)) {
        try {
          fs.mkdirSync(resolvedExtra, { recursive: true });
        } catch {
          // Ignore unwritable directories and fall back to existsSync below
        }
        if (fs.existsSync(resolvedExtra)) {
          allPluginDirs.push(resolvedExtra);
        }
      }
    }
    const pluginsArgValue = allPluginDirs.map((dir) => `local-dir:${dir}`).join(",");

    const ovsxRouterConfigPath = path.join(packageRoot, "ovsx-router-config.json");
    const backendPort = await allocateEphemeralPort();
    let bridge: LoopbackAuthBridge | null = null;
    const args = [
      ...(effectiveMaxOldSpaceMb && effectiveMaxOldSpaceMb > 0
        ? [`--max-old-space-size=${Math.trunc(effectiveMaxOldSpaceMb)}`]
        : []),
      backendMainPath,
      workspacePath,
      "--hostname=127.0.0.1",
      `--port=${backendPort}`,
      `--plugins=${pluginsArgValue}`,
      ...(!effectiveOffline && fs.existsSync(ovsxRouterConfigPath)
        ? [`--ovsx-router-config=${ovsxRouterConfigPath}`]
        : []),
    ];
    const effectiveLocale = runOpts?.locale ?? defaultLocale;

    const {
      VSX_REGISTRY_URL: _vsxUrl,
      OVSX_REGISTRY_URL: _ovsxUrl,
      ...baseProcessEnv
    } = process.env;
    const childEnv: NodeJS.ProcessEnv = {
      ...baseProcessEnv,
      PATH: enrichTheiaChildPath(baseProcessEnv.PATH ?? baseProcessEnv.Path),
      GAOLDA_THEME: defaultTheme,
      THEIA_DEFAULT_THEME: process.env.THEIA_DEFAULT_THEME ?? defaultTheme,
      THEIA_CONFIG_DIR: defaultTheiaConfigDir,
      GAOLDA_LOCALE: effectiveLocale,
      GAOLDA_OFFLINE_MODE: effectiveOffline ? "1" : "0",
      THEIA_MINI_BROWSER_HOST_PATTERN: "{{hostname}}",
      THEIA_WEBVIEW_EXTERNAL_ENDPOINT:
        process.env.THEIA_WEBVIEW_EXTERNAL_ENDPOINT ?? "{{hostname}}",
      ...(effectiveOffline
        ? {}
        : {
            VSX_REGISTRY_URL: process.env.VSX_REGISTRY_URL ?? "https://open-vsx.org",
          }),
    };

    const isWindows = process.platform === "win32";
    const child = spawn(nodeExecutable, args, {
      cwd: packageRoot,
      detached: !isWindows,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
      env: childEnv,
    });

    const stderrChunks: string[] = [];
    child.stderr?.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      stderrChunks.push(text);
      if (stderrChunks.length > 20) {
        stderrChunks.shift();
      }
    });

    const probeAbort = new AbortController();
    const procState: {
      exited: boolean;
      exitCode: number | null;
      exitSignal: NodeJS.Signals | null;
      spawnError: Error | null;
    } = {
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
      void bridge?.close().catch(() => undefined);
      for (const listener of exitListeners) {
        listener(code, signal);
      }
    });

    const kill = async (signal: NodeJS.Signals | number = "SIGTERM"): Promise<void> => {
      probeAbort.abort();
      if (bridge) {
        await bridge.close().catch(() => undefined);
      }
      const pid = child.pid;
      if (!pid || pid <= 0 || procState.spawnError !== null) {
        return;
      }

      if (isWindows) {
        if (procState.exited && !isPidAlive(pid)) {
          return;
        }
        await new Promise<void>((resolve) => {
          let settled = false;
          let taskkillDone = false;
          let pollTimer: ReturnType<typeof setInterval> | null = null;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(failsafeTimer);
            if (pollTimer !== null) clearInterval(pollTimer);
            child.off("exit", maybeFinish);
            child.off("error", maybeFinish);
            resolve();
          };
          const maybeFinish = () => {
            if (taskkillDone && procState.exited && !isPidAlive(pid)) {
              finish();
            }
          };
          const failsafeTimer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
          failsafeTimer.unref?.();
          child.once("exit", maybeFinish);
          child.once("error", maybeFinish);
          void terminateWindowsProcessTree(pid, () => {
            try {
              child.kill("SIGKILL");
            } catch {
              // Ignore
            }
          }).then(() => {
            taskkillDone = true;
            maybeFinish();
            if (!settled && pollTimer === null) {
              pollTimer = setInterval(maybeFinish, POSIX_GROUP_POLL_INTERVAL_MS);
              pollTimer.unref?.();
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
    };

    const pid = child.pid ?? 0;
    if (pid <= 0) {
      probeAbort.abort();
      await Promise.race([spawnErrorSeen, delay(50)]);
      await kill("SIGKILL");
      if (procState.spawnError) {
        throw new Error(`Failed to start Gaolda IDE host: ${procState.spawnError.message}`, {
          cause: procState.spawnError,
        });
      }
      throw new Error("Failed to obtain child PID for spawned Gaolda IDE host");
    }

    try {
      bridge = await startLoopbackAuthBridge({
        targetPort: backendPort,
        resourceRoots: [
          path.join(defaultTheiaConfigDir, "deployedPlugins"),
          pluginsDir,
          ...effectiveExtraPluginDirs,
        ],
      });
    } catch (err) {
      probeAbort.abort();
      await kill("SIGKILL");
      throw err;
    }

    const ready = (async () => {
      const deadline = Date.now() + bootTimeoutMs;
      const probeUrl = `http://127.0.0.1:${backendPort}/`;

      while (!probeAbort.signal.aborted && Date.now() <= deadline) {
        if (procState.spawnError) {
          throw new Error(`Failed to start Gaolda IDE host: ${procState.spawnError.message}`, {
            cause: procState.spawnError,
          });
        }
        if (procState.exited) {
          const tail = stderrChunks.join("").trim();
          throw new Error(
            `Gaolda IDE host exited before becoming ready (code=${procState.exitCode ?? "null"}, signal=${procState.exitSignal ?? "null"})${tail ? `: ${tail}` : ""}`,
          );
        }

        try {
          const res = await fetch(probeUrl, {
            method: "GET",
            signal: AbortSignal.any([probeAbort.signal, AbortSignal.timeout(500)]),
          });
          if (res.ok || (res.status >= 200 && res.status < 400)) {
            const rawSetCookies =
              typeof res.headers.getSetCookie === "function"
                ? res.headers.getSetCookie()
                : (res.headers.get("set-cookie") ?? undefined);
            const token = extractTheiaConnectionToken(rawSetCookies);
            if (token) {
              bridge?.setToken(token);
            }
            await res.body?.cancel().catch(() => undefined);
            return;
          }
          await res.body?.cancel().catch(() => undefined);
        } catch {
          // Backend listener is not up yet; keep polling until deadline or abort
        }

        await delay(DEFAULT_PROBE_INTERVAL_MS);
      }

      if (probeAbort.signal.aborted) {
        if (procState.spawnError) {
          throw new Error(`Failed to start Gaolda IDE host: ${procState.spawnError.message}`, {
            cause: procState.spawnError,
          });
        }
        if (procState.exited) {
          const tail = stderrChunks.join("").trim();
          throw new Error(
            `Gaolda IDE host exited before becoming ready (code=${procState.exitCode ?? "null"}, signal=${procState.exitSignal ?? "null"})${tail ? `: ${tail}` : ""}`,
          );
        }
        throw new Error("Gaolda IDE host boot aborted");
      }

      throw new Error(
        `Timed out waiting for Gaolda IDE host on port ${backendPort} after ${bootTimeoutMs}ms`,
      );
    })();
    ready.catch(() => undefined);

    return {
      pid,
      port: bridge.port,
      url: bridge.url,
      ready,
      kill,
      onExit: (listener) => {
        exitListeners.add(listener);
        return () => {
          exitListeners.delete(listener);
        };
      },
    };
  };

  return spawnOnce;
}

/**
 * Single-flight lazy lifecycle controller for the Ring 3 Eclipse Theia host process.
 * Guarantees concurrent boot deduplication, clean workspace retargeting, and zero-zombie teardown.
 */
export class LazyIdeHostController implements IdeHostController {
  private readonly spawnHost: (
    workspacePath: string,
    opts?: EnsureIdeHostOptions,
  ) => IdeHostProcess | Promise<IdeHostProcess>;
  private state: IdeHostState = "hibernated";
  private currentUrl: string | null = null;
  private currentWorkspacePath: string | null = null;
  private currentPid: number | null = null;
  private currentOfflineMode: boolean | undefined = undefined;
  private epoch = 0;
  private intentSeq = 0;
  private activeProcess: ManagedProcess | null = null;
  private activeBoot: ActiveBoot | null = null;
  private activeStop: Promise<void> | null = null;
  private pendingRetarget: { workspacePath: string; promise: Promise<IdeHostStatus> } | null = null;

  constructor(opts: LazyIdeHostControllerOptions = {}) {
    this.spawnHost = opts.spawnHost ?? createDefaultSpawnHost(opts);
  }

  /**
   * Returns a validated snapshot of the current IDE host lifecycle state.
   */
  status(): IdeHostStatus {
    return IdeHostStatusSchema.parse({
      state: this.state,
      url: this.currentUrl,
      workspacePath: this.currentWorkspacePath,
      pid: this.currentPid,
    });
  }

  /**
   * Ensures the Eclipse Theia host is running for `workspacePath`, deduplicating concurrent
   * calls for the same workspace and retargeting cleanly if a different workspace is active.
   */
  ensureRunning(workspacePath: string, opts?: EnsureIdeHostOptions): Promise<IdeHostStatus> {
    let targetWorkspace: string;
    try {
      targetWorkspace = this.validateWorkspacePath(workspacePath);
    } catch (err) {
      return Promise.reject(err);
    }

    const offlineChanged =
      opts?.offlineMode !== undefined &&
      this.currentOfflineMode !== undefined &&
      opts.offlineMode !== this.currentOfflineMode;

    if (
      this.state === "ready" &&
      this.currentWorkspacePath === targetWorkspace &&
      !offlineChanged
    ) {
      return Promise.resolve(this.status());
    }

    if (
      this.state === "booting" &&
      this.activeBoot !== null &&
      this.activeBoot.workspacePath === targetWorkspace &&
      !offlineChanged
    ) {
      return this.activeBoot.promise;
    }

    if (
      this.state === "hibernated" &&
      this.activeStop === null &&
      this.activeProcess === null &&
      this.activeBoot === null
    ) {
      const intent = ++this.intentSeq;
      return this.startBoot(targetWorkspace, intent, opts);
    }

    return this.retargetWorkspace(targetWorkspace, opts);
  }

  /**
   * Transitions the IDE host to `hibernated`, invalidating any in-flight boot by `epoch`
   * and immediately killing the spawned child process so no zombie processes survive.
   */
  hibernate(): Promise<void> {
    this.intentSeq++;
    this.pendingRetarget = null;
    return this.hibernateInternal();
  }

  /**
   * Cleanly hibernates any active/booting IDE host and starts a fresh host for `workspacePath`.
   */
  retargetWorkspace(workspacePath: string, opts?: EnsureIdeHostOptions): Promise<IdeHostStatus> {
    let targetWorkspace: string;
    try {
      targetWorkspace = this.validateWorkspacePath(workspacePath);
    } catch (err) {
      return Promise.reject(err);
    }

    const offlineChanged =
      opts?.offlineMode !== undefined &&
      this.currentOfflineMode !== undefined &&
      opts.offlineMode !== this.currentOfflineMode;

    if (
      this.state === "ready" &&
      this.currentWorkspacePath === targetWorkspace &&
      !offlineChanged
    ) {
      return Promise.resolve(this.status());
    }

    if (
      this.state === "booting" &&
      this.activeBoot !== null &&
      this.activeBoot.workspacePath === targetWorkspace &&
      !offlineChanged
    ) {
      return this.activeBoot.promise;
    }

    if (this.pendingRetarget?.workspacePath === targetWorkspace) {
      return this.pendingRetarget.promise;
    }

    this.pendingRetarget = null;
    const myIntent = ++this.intentSeq;
    let task: Promise<IdeHostStatus> | null = null;
    task = (async (): Promise<IdeHostStatus> => {
      try {
        if (
          this.state !== "hibernated" ||
          this.activeStop !== null ||
          this.activeProcess !== null
        ) {
          await this.hibernateInternal();
        }
        if (this.intentSeq !== myIntent) {
          return makeHibernatedStatus();
        }
        return await this.startBoot(targetWorkspace, myIntent, opts);
      } finally {
        if (this.pendingRetarget?.promise === task) {
          this.pendingRetarget = null;
        }
      }
    })();

    this.pendingRetarget = { workspacePath: targetWorkspace, promise: task };
    return task;
  }

  private validateWorkspacePath(workspacePath: string): string {
    return normalizeWorkspacePath(workspacePath);
  }

  private async killManagedProcess(managed: ManagedProcess): Promise<void> {
    if (managed.killPromise) {
      return managed.killPromise;
    }

    managed.killPromise = (async () => {
      managed.unsubscribeExit?.();
      managed.unsubscribeExit = undefined;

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

  private hibernateInternal(): Promise<void> {
    if (
      this.state === "hibernated" &&
      this.activeStop === null &&
      this.activeProcess === null &&
      this.activeBoot === null
    ) {
      return Promise.resolve();
    }

    if (this.state === "stopping" && this.activeStop !== null && this.activeBoot === null) {
      return this.activeStop;
    }

    const stopEpoch = ++this.epoch;
    this.state = "stopping";
    this.currentUrl = null;
    this.currentWorkspacePath = null;
    this.currentPid = null;
    this.currentOfflineMode = undefined;

    const procToStop = this.activeProcess;
    this.activeProcess = null;

    const bootToAbort = this.activeBoot;
    this.activeBoot = null;
    if (bootToAbort) {
      bootToAbort.aborted = true;
      bootToAbort.resolveAborted();
    }

    const priorStop = this.activeStop;

    let myStop: Promise<void> | null = null;
    myStop = (async () => {
      try {
        if (priorStop) {
          await priorStop;
        }
        if (procToStop) {
          await this.killManagedProcess(procToStop);
        }
      } finally {
        if (this.epoch === stopEpoch) {
          this.state = "hibernated";
          this.currentUrl = null;
          this.currentWorkspacePath = null;
          this.currentPid = null;
        }
        if (this.activeStop === myStop) {
          this.activeStop = null;
        }
      }
    })();

    this.activeStop = myStop;
    return myStop;
  }

  private startBoot(
    workspacePath: string,
    expectedIntent: number,
    opts?: EnsureIdeHostOptions,
  ): Promise<IdeHostStatus> {
    const bootEpoch = ++this.epoch;
    this.state = "booting";
    this.currentUrl = null;
    this.currentWorkspacePath = workspacePath;
    this.currentPid = null;
    this.currentOfflineMode = opts?.offlineMode;

    let managed: ManagedProcess = {
      epoch: bootEpoch,
      proc: null,
      spawnPromise: null,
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
      workspacePath,
      promise: Promise.resolve(makeHibernatedStatus()),
      aborted: false,
      resolveAborted,
    };
    this.activeBoot = bootRecord;

    const clearBootState = () => {
      if (this.activeBoot === bootRecord) {
        this.activeBoot = null;
      }
      if (this.activeProcess === managed) {
        this.activeProcess = null;
      }
      if (this.epoch === bootEpoch) {
        this.state = "hibernated";
        this.currentUrl = null;
        this.currentWorkspacePath = null;
        this.currentPid = null;
        this.currentOfflineMode = undefined;
      }
    };

    const bootPromise = (async (): Promise<IdeHostStatus> => {
      try {
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (attempt > 1) {
            managed = {
              epoch: bootEpoch,
              proc: null,
              spawnPromise: null,
              killed: false,
              killPromise: null,
            };
            this.activeProcess = managed;
          }

          const spawnResult =
            opts !== undefined
              ? this.spawnHost(workspacePath, opts)
              : this.spawnHost(workspacePath);
          let proc: IdeHostProcess;
          if (isPromiseLike(spawnResult)) {
            managed.spawnPromise = spawnResult;
            proc = await spawnResult;
            managed.proc = proc;
          } else {
            proc = spawnResult;
            managed.proc = proc;
          }

          if (bootRecord.aborted || this.epoch !== bootEpoch || this.intentSeq !== expectedIntent) {
            await this.killManagedProcess(managed);
            return makeHibernatedStatus();
          }

          this.currentPid = proc.pid > 0 ? proc.pid : null;

          if (proc.onExit) {
            const currentManaged = managed;
            const unsub = proc.onExit(() => {
              if (
                this.state === "ready" &&
                this.epoch === bootEpoch &&
                this.activeProcess === currentManaged
              ) {
                this.epoch++;
                currentManaged.unsubscribeExit?.();
                currentManaged.unsubscribeExit = undefined;
                this.activeProcess = null;
                this.state = "hibernated";
                this.currentUrl = null;
                this.currentWorkspacePath = null;
                this.currentPid = null;
                this.currentOfflineMode = undefined;
              }
            });
            if (typeof unsub === "function") {
              managed.unsubscribeExit = unsub;
            }
          }

          // Prevent unhandled rejections if child errors after hibernate() invalidated this epoch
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
            this.epoch !== bootEpoch ||
            this.intentSeq !== expectedIntent
          ) {
            await this.killManagedProcess(managed);
            return makeHibernatedStatus();
          }

          if (outcome.kind === "error") {
            const msg = outcome.err instanceof Error ? outcome.err.message : String(outcome.err);
            await this.killManagedProcess(managed);
            if (/EADDRINUSE|address already in use/i.test(msg) && attempt < maxAttempts) {
              continue;
            }
            clearBootState();
            throw outcome.err;
          }

          this.state = "ready";
          this.currentUrl = proc.url ?? `http://127.0.0.1:${proc.port}`;
          this.currentWorkspacePath = workspacePath;
          this.currentPid = proc.pid;
          if (this.activeBoot === bootRecord) {
            this.activeBoot = null;
          }

          return this.status();
        }
        clearBootState();
        throw new Error("Gaolda IDE host failed to start after port retries");
      } catch (err) {
        if (bootRecord.aborted || this.epoch !== bootEpoch || this.intentSeq !== expectedIntent) {
          await this.killManagedProcess(managed);
          return makeHibernatedStatus();
        }
        await this.killManagedProcess(managed);
        clearBootState();
        throw err;
      }
    })();

    bootRecord.promise = bootPromise;
    return bootPromise;
  }
}
