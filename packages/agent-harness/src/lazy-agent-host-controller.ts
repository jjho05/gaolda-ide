import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AgentHostStatus,
  AgentHostStatusSchema,
  type Locale,
  type ThemeId,
  normalizeRepoPath,
} from "@gaolda/contracts";
import {
  type DshDefaultAgentModel,
  type DshProviderRoute,
  filterDshProviderRoutes,
  writeGaoldaDshPatchFile,
} from "./gaolda-dsh-patch.js";
import {
  type LocalToolProxyHandle,
  isLocalOllamaRoute,
  startLocalToolProxy,
} from "./local-tool-proxy.js";
import {
  type LoopbackGatewayHandle,
  exchangeDshLaunchToken,
  startDshLoopbackGateway,
} from "./loopback-gateway.js";

const DEFAULT_BOOT_TIMEOUT_MS = 30_000;
const DEFAULT_STOP_GRACE_MS = 1_500;
const POST_SIGKILL_FAILSAFE_MS = 1_000;
const DSH_URL_REGEX = /http:\/\/127\.0\.0\.1:(\d+)(?:\/[^\s]*)?/;
const POSIX_ENV_VAR_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type AgentHostState = AgentHostStatus["state"];

export interface AgentHostProcess {
  pid: number;
  port: number;
  url: string;
  ready: Promise<string>;
  kill: (signal?: NodeJS.Signals | number) => void | Promise<void>;
  onExit?: (
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ) => (() => void) | undefined;
}

const CLOUD_PROVIDER_ENV_SCRUB_LIST = new Set<string>([
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_ORG_ID",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "DEEPSEEK_API_KEY",
  "OPENROUTER_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "XAI_API_KEY",
  "COHERE_API_KEY",
  "TOGETHER_API_KEY",
  "FIREWORKS_API_KEY",
  "HF_TOKEN",
  "HUGGING_FACE_HUB_TOKEN",
]);

export interface EnsureAgentHostOptions {
  projectId?: string;
  locale?: Locale;
  theme?: ThemeId;
  offlineMode?: boolean;
  providerRoutes?: readonly DshProviderRoute[];
  providerEnvSecrets?: Readonly<Record<string, string>>;
  providerEnv?: Readonly<Record<string, string>>;
  defaultAgentModel?: DshDefaultAgentModel | null;
  maxOldSpaceMb?: number;
  customSkillDirs?: readonly string[];
}

export interface ReconfigureAgentProvidersOptions {
  projectId?: string;
  locale?: Locale;
  theme?: ThemeId;
  offlineMode?: boolean;
  providerRoutes?: readonly DshProviderRoute[];
  providerEnvSecrets?: Readonly<Record<string, string>>;
  providerEnv?: Readonly<Record<string, string>>;
  defaultAgentModel?: DshDefaultAgentModel | null;
  maxOldSpaceMb?: number;
  customSkillDirs?: readonly string[];
}

export interface AgentHostController {
  ensureRunning(workspacePath: string, opts?: EnsureAgentHostOptions): Promise<AgentHostStatus>;
  hibernate(): Promise<void>;
  retargetWorkspace(workspacePath: string, opts?: EnsureAgentHostOptions): Promise<AgentHostStatus>;
  status(): AgentHostStatus;
}

export interface LazyAgentHostControllerOptions {
  spawnHost?: (
    workspacePath: string,
    opts?: EnsureAgentHostOptions,
  ) => AgentHostProcess | Promise<AgentHostProcess>;
  dshBinPath?: string;
  dshHomeDir?: string;
  gaoldaPluginPath?: string;
  nodeExecutable?: string;
  bootTimeoutMs?: number;
  stopGraceMs?: number;
  theme?: ThemeId;
  locale?: Locale;
  offlineMode?: boolean;
  maxOldSpaceMb?: number;
  customSkillDirs?: readonly string[];
  providerRoutes?: readonly DshProviderRoute[];
  providerEnvSecrets?: Readonly<Record<string, string>>;
  providerEnv?: Readonly<Record<string, string>>;
  defaultAgentModel?: DshDefaultAgentModel;
}

interface ManagedProcess {
  epoch: number;
  proc: AgentHostProcess | null;
  spawnPromise: Promise<AgentHostProcess> | null;
  killed: boolean;
  killPromise: Promise<void> | null;
  unsubscribeExit?: (() => void) | undefined;
}

interface ActiveBoot {
  epoch: number;
  workspacePath: string;
  configFingerprint: string;
  promise: Promise<AgentHostStatus>;
  aborted: boolean;
  resolveAborted: () => void;
}

export interface BuildDshChildProcessEnvOptions {
  baseEnv?: Readonly<Record<string, string | undefined>>;
  dshHomeDir: string;
  embedSecret: string;
  theme: ThemeId;
  locale: Locale;
  offlineMode: boolean;
  workspacePath?: string;
  providerRoutes?: readonly DshProviderRoute[];
  providerEnvSecrets?: Readonly<Record<string, string>>;
  providerEnv?: Readonly<Record<string, string>>;
}

/**
 * Builds the isolated child process environment for `dsh`, injecting secret-referenced
 * `GAOLDA_KEY_*` variables strictly into process `env` (never YAML) and scrubbing cloud
 * API keys whenever `offlineMode` is active.
 */
export function buildDshChildProcessEnv(
  opts: BuildDshChildProcessEnvOptions,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...(opts.baseEnv ?? process.env) };
  const activeRoutes = filterDshProviderRoutes(opts.providerRoutes, opts.offlineMode);
  const activeApiKeyEnvs = new Set<string>(
    activeRoutes
      .map((route) => route.apiKeyEnv)
      .filter((name): name is string => typeof name === "string" && POSIX_ENV_VAR_REGEX.test(name)),
  );

  // Never leave stale or cloud API secrets (either GAOLDA_KEY_* or OS-inherited OPENAI_API_KEY etc.)
  // in DSH child env when offline or when provider routes are replaced.
  if (opts.offlineMode) {
    for (const key of Object.keys(env)) {
      if (
        (key.startsWith("GAOLDA_KEY_") && !activeApiKeyEnvs.has(key)) ||
        CLOUD_PROVIDER_ENV_SCRUB_LIST.has(key)
      ) {
        delete env[key];
      }
    }
  } else if (opts.providerRoutes !== undefined) {
    for (const key of Object.keys(env)) {
      if (key.startsWith("GAOLDA_KEY_") && !activeApiKeyEnvs.has(key)) {
        delete env[key];
      }
    }
  }

  const combinedSecrets: Record<string, string> = {
    ...(opts.providerEnv ?? {}),
    ...(opts.providerEnvSecrets ?? {}),
  };

  for (const [key, value] of Object.entries(combinedSecrets)) {
    if (!POSIX_ENV_VAR_REGEX.test(key) || typeof value !== "string" || value.length === 0) {
      continue;
    }
    if (opts.offlineMode && !activeApiKeyEnvs.has(key)) {
      continue;
    }
    if (
      opts.providerRoutes !== undefined &&
      key.startsWith("GAOLDA_KEY_") &&
      !activeApiKeyEnvs.has(key)
    ) {
      continue;
    }
    env[key] = value;
  }

  env.DSH_HOME = opts.dshHomeDir;
  // Isolate preset-scoped skill-filesystem instances from host `~/.agents/skills` or
  // inherited `$DSH_BUNDLED_SKILL_DIR`, avoiding multi-hundred-skill first-turn bloat.
  env.DSH_AGENTS_HOME = path.join(opts.dshHomeDir, "agents-isolated");
  Reflect.deleteProperty(env, "DSH_BUNDLED_SKILL_DIR");
  env.GAOLDA_EMBED_SECRET = opts.embedSecret;
  env.GAOLDA_THEME = opts.theme;
  env.GAOLDA_LOCALE = opts.locale;
  env.GAOLDA_OFFLINE_MODE = opts.offlineMode ? "1" : "0";
  if (opts.workspacePath) {
    env.GAOLDA_WORKSPACE_PATH = opts.workspacePath;
  }
  return env;
}

function computeHostConfigFingerprint(opts: EnsureAgentHostOptions): string {
  const mergedSecrets = {
    ...(opts.providerEnv ?? {}),
    ...(opts.providerEnvSecrets ?? {}),
  };
  const sortedSecrets = Object.keys(mergedSecrets)
    .sort()
    .map((key) => [key, mergedSecrets[key]]);
  const normalized = {
    projectId: opts.projectId ?? null,
    locale: opts.locale ?? null,
    theme: opts.theme ?? null,
    offlineMode: opts.offlineMode ?? false,
    maxOldSpaceMb: opts.maxOldSpaceMb ?? null,
    customSkillDirs: opts.customSkillDirs ?? [],
    providerRoutes: opts.providerRoutes ?? [],
    defaultAgentModel: opts.defaultAgentModel ?? null,
    secrets: sortedSecrets,
  };
  return createHash("sha256").update(JSON.stringify(normalized), "utf8").digest("hex");
}

function isWindowsDriveOrUncPath(value: string): boolean {
  return /^[A-Za-z]:/.test(value) || value.startsWith("\\\\") || /^\/\/[^/]/.test(value);
}

export function normalizeAgentWorkspacePath(rawPath: string): string {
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

function makeHibernatedStatus(): AgentHostStatus {
  return {
    state: "hibernated",
    url: null,
    workspacePath: null,
    pid: null,
    engine: "deepseek-harness",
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
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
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

function signalPosixProcessTree(child: ChildProcess, signal: NodeJS.Signals | number): void {
  const pid = child.pid;
  if (!pid || pid <= 0) {
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") {
      try {
        child.kill(signal);
      } catch {
        // Already exited
      }
    }
  }
}

export function resolveDefaultDshEntrypoint(packageRoot: string): string {
  const candidates = [
    path.join(packageRoot, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
    path.resolve(packageRoot, "..", "..", "@deepseek-ai", "dsh", "lib", "bin.js"),
    path.resolve(packageRoot, "..", "..", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const req = createRequire(import.meta.url);
    const pkgPath = req.resolve("@deepseek-ai/dsh/package.json");
    const resolvedBin = path.join(path.dirname(pkgPath), "lib", "bin.js");
    if (fs.existsSync(resolvedBin)) {
      return resolvedBin;
    }
  } catch {
    // Fallback to default candidate path so missing-binary diagnostics stay clear
  }
  return candidates[0] as string;
}

function createDefaultSpawnHost(
  opts: LazyAgentHostControllerOptions,
): (workspacePath: string, runOpts?: EnsureAgentHostOptions) => Promise<AgentHostProcess> {
  const packageRoot = resolvePackageRoot();
  const dshEntrypoint = opts.dshBinPath ?? resolveDefaultDshEntrypoint(packageRoot);
  const gaoldaPluginPath =
    opts.gaoldaPluginPath ?? path.join(packageRoot, "dist", "gaolda-plugin.js");
  const dshHomeDir = opts.dshHomeDir ?? path.join(os.homedir(), ".gaolda", "agent-harness");
  const nodeExecutable = opts.nodeExecutable ?? process.execPath;
  const bootTimeoutMs = opts.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS;
  const stopGraceMs = opts.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;
  const defaultTheme: ThemeId = opts.theme ?? "gaolda-dark";
  const defaultLocale: Locale = opts.locale ?? "es";
  const defaultOffline = opts.offlineMode ?? false;
  const defaultRoutes = opts.providerRoutes;
  const defaultEnvSecrets = opts.providerEnvSecrets;
  const defaultEnv = opts.providerEnv;
  const defaultAgentModel = opts.defaultAgentModel;
  const defaultMaxOldSpaceMb = opts.maxOldSpaceMb;
  const defaultCustomSkillDirs = opts.customSkillDirs;

  return async (
    workspacePath: string,
    runOpts?: EnsureAgentHostOptions,
  ): Promise<AgentHostProcess> => {
    if (!fs.existsSync(dshEntrypoint)) {
      throw new Error(
        `DeepSeek Harness entrypoint not found at "${dshEntrypoint}". Run "pnpm install" first.`,
      );
    }
    if (!fs.existsSync(gaoldaPluginPath)) {
      throw new Error(
        `Gaolda agent-harness bridge plugin not found at "${gaoldaPluginPath}". Run "pnpm --filter @gaolda/agent-harness build" first.`,
      );
    }

    const effectiveTheme = runOpts?.theme ?? defaultTheme;
    const effectiveLocale = runOpts?.locale ?? defaultLocale;
    const effectiveOffline = runOpts?.offlineMode ?? defaultOffline;
    const rawRoutes = runOpts?.providerRoutes ?? defaultRoutes;
    const effectiveDefaultModel =
      runOpts?.defaultAgentModel === null
        ? undefined
        : (runOpts?.defaultAgentModel ?? defaultAgentModel);
    const effectiveSecrets = runOpts?.providerEnvSecrets ?? defaultEnvSecrets;
    const effectiveEnv = runOpts?.providerEnv ?? defaultEnv;
    const effectiveMaxOldSpaceMb = runOpts?.maxOldSpaceMb ?? defaultMaxOldSpaceMb;
    const effectiveCustomSkillDirs = runOpts?.customSkillDirs ?? defaultCustomSkillDirs;

    const localToolProxies: LocalToolProxyHandle[] = [];
    const closeLocalToolProxies = async (): Promise<void> => {
      while (localToolProxies.length > 0) {
        const proxy = localToolProxies.pop();
        if (proxy) {
          await proxy.close().catch(() => undefined);
        }
      }
    };

    let effectiveRoutes: readonly DshProviderRoute[] | undefined = rawRoutes;
    if (rawRoutes && rawRoutes.length > 0) {
      try {
        const resolvedRoutes: DshProviderRoute[] = [];
        for (const route of rawRoutes) {
          if (isLocalOllamaRoute(route)) {
            const proxy = await startLocalToolProxy({
              upstreamBaseUrl: route.baseUrl,
              preferNativeOllamaApi: true,
              ...(route.defaultContextWindow !== undefined
                ? { contextWindow: route.defaultContextWindow }
                : {}),
            });
            localToolProxies.push(proxy);
            resolvedRoutes.push({ ...route, baseUrl: proxy.baseUrl });
          } else {
            resolvedRoutes.push(route);
          }
        }
        effectiveRoutes = resolvedRoutes;
      } catch (err) {
        await closeLocalToolProxies();
        throw err;
      }
    }

    fs.mkdirSync(path.join(dshHomeDir, "skills"), { recursive: true });
    const rawProjectId = runOpts?.projectId?.trim();
    const safeProjectId = rawProjectId
      ? rawProjectId.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 64)
      : null;
    const effectiveDshHomeDir = safeProjectId
      ? path.join(dshHomeDir, "projects", safeProjectId)
      : dshHomeDir;
    fs.mkdirSync(path.join(effectiveDshHomeDir, "agents-isolated", "skills"), { recursive: true });

    let patchPath: string;
    try {
      patchPath = writeGaoldaDshPatchFile(effectiveDshHomeDir, {
        gaoldaPluginPath,
        offlineMode: effectiveOffline,
        theme: effectiveTheme,
        locale: effectiveLocale,
        ...(effectiveRoutes !== undefined ? { providerRoutes: effectiveRoutes } : {}),
        ...(effectiveDefaultModel !== undefined
          ? { defaultAgentModel: effectiveDefaultModel }
          : {}),
        ...(effectiveCustomSkillDirs !== undefined
          ? { customSkillDirs: effectiveCustomSkillDirs }
          : {}),
      });
    } catch (err) {
      await closeLocalToolProxies();
      throw err;
    }

    const port = await allocateEphemeralPort();
    const embedSecret = randomBytes(32).toString("hex");
    const safeCwd = fs.existsSync(workspacePath) ? workspacePath : packageRoot;
    const args = [
      ...(effectiveMaxOldSpaceMb && effectiveMaxOldSpaceMb > 0
        ? [`--max-old-space-size=${Math.trunc(effectiveMaxOldSpaceMb)}`]
        : []),
      dshEntrypoint,
      "--profile",
      "web",
      "--patch",
      patchPath,
      "--no-open",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ];

    const isWindows = process.platform === "win32";
    const child = spawn(nodeExecutable, args, {
      cwd: safeCwd,
      detached: !isWindows,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: buildDshChildProcessEnv({
        baseEnv: process.env,
        dshHomeDir: effectiveDshHomeDir,
        embedSecret,
        theme: effectiveTheme,
        locale: effectiveLocale,
        offlineMode: effectiveOffline,
        workspacePath: safeCwd,
        ...(effectiveRoutes !== undefined ? { providerRoutes: effectiveRoutes } : {}),
        ...(effectiveSecrets !== undefined ? { providerEnvSecrets: effectiveSecrets } : {}),
        ...(effectiveEnv !== undefined ? { providerEnv: effectiveEnv } : {}),
      }),
    });

    const stderrChunks: string[] = [];
    let stdoutBuffer = "";
    let gateway: LoopbackGatewayHandle | null = null;
    let gatewayStartStarted = false;
    let aborted = false;
    const procState: {
      exited: boolean;
      exitCode: number | null;
      exitSignal: NodeJS.Signals | null;
      spawnError: Error | null;
      resolvedUrl: string | null;
    } = {
      exited: false,
      exitCode: null,
      exitSignal: null,
      spawnError: null,
      resolvedUrl: null,
    };

    const exitListeners = new Set<(code: number | null, signal: NodeJS.Signals | null) => void>();

    let resolveSpawnError!: () => void;
    const spawnErrorSeen = new Promise<void>((resolve) => {
      resolveSpawnError = resolve;
    });

    let resolveReadyUrl!: (url: string) => void;
    let rejectReadyUrl!: (err: Error) => void;
    let readySettled = false;

    const ready = new Promise<string>((resolve, reject) => {
      resolveReadyUrl = (url: string) => {
        if (readySettled) return;
        readySettled = true;
        clearTimeout(bootTimer);
        resolve(url);
      };
      rejectReadyUrl = (err: Error) => {
        if (readySettled) return;
        readySettled = true;
        clearTimeout(bootTimer);
        reject(err);
      };
    });
    ready.catch(() => undefined);

    const bootTimer = setTimeout(() => {
      const tail = stderrChunks.join("").trim();
      rejectReadyUrl(
        new Error(
          `Timed out waiting for DeepSeek Harness on port ${port} after ${bootTimeoutMs}ms${tail ? `: ${tail}` : ""}`,
        ),
      );
    }, bootTimeoutMs);
    bootTimer.unref?.();

    child.stdout?.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      stdoutBuffer += text;
      if (stdoutBuffer.length > 16_384) {
        stdoutBuffer = stdoutBuffer.slice(-8_192);
      }
      if (!readySettled && !gatewayStartStarted) {
        const match = DSH_URL_REGEX.exec(stdoutBuffer);
        if (match?.[0]) {
          gatewayStartStarted = true;
          const rawDshUrl = match[0];
          const upstreamPort = Number.parseInt(match[1] ?? String(port), 10) || port;
          void (async () => {
            try {
              const dshCookiePair = await exchangeDshLaunchToken(rawDshUrl);
              if (aborted || procState.exited) {
                rejectReadyUrl(new Error("DeepSeek Harness boot aborted"));
                return;
              }
              const handle = await startDshLoopbackGateway({
                upstreamPort,
                dshCookiePair,
                embedSecret,
              });
              if (aborted || procState.exited) {
                await handle.close().catch(() => undefined);
                rejectReadyUrl(new Error("DeepSeek Harness boot aborted"));
                return;
              }
              gateway = handle;
              procState.resolvedUrl = handle.url;
              resolveReadyUrl(handle.url);
            } catch (err) {
              rejectReadyUrl(
                err instanceof Error
                  ? err
                  : new Error(`Failed to start DSH gateway: ${String(err)}`),
              );
            }
          })();
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      stderrChunks.push(text);
      if (stderrChunks.length > 30) {
        stderrChunks.shift();
      }
    });

    child.once("error", (err) => {
      procState.spawnError = err;
      resolveSpawnError();
      rejectReadyUrl(
        new Error(`Failed to start Gaolda Agents host: ${err.message}`, { cause: err }),
      );
    });

    child.once("exit", (code, signal) => {
      procState.exited = true;
      procState.exitCode = code;
      procState.exitSignal = signal;
      const gw = gateway;
      gateway = null;
      if (gw) {
        void gw.close().catch(() => undefined);
      }
      void closeLocalToolProxies();
      const tail = stderrChunks.join("").trim();
      rejectReadyUrl(
        new Error(
          `Gaolda Agents host exited before becoming ready (code=${code ?? "null"}, signal=${signal ?? "null"})${tail ? `: ${tail}` : ""}`,
        ),
      );
      for (const listener of exitListeners) {
        listener(code, signal);
      }
    });

    const kill = async (signal: NodeJS.Signals | number = "SIGTERM"): Promise<void> => {
      aborted = true;
      clearTimeout(bootTimer);
      rejectReadyUrl(new Error("Gaolda Agents host boot aborted"));
      const gw = gateway;
      gateway = null;
      if (gw) {
        await gw.close().catch(() => undefined);
      }
      await closeLocalToolProxies();
      const pid = child.pid;
      if (procState.exited || !pid || pid <= 0 || procState.spawnError !== null) {
        return;
      }

      if (isWindows) {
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
            if (procState.exited) finish();
          });
        });
        return;
      }

      await new Promise<void>((resolve) => {
        let settled = false;
        let graceTimer: ReturnType<typeof setTimeout> | null = null;
        let failsafeTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = () => {
          if (settled) return;
          settled = true;
          if (graceTimer !== null) clearTimeout(graceTimer);
          if (failsafeTimer !== null) clearTimeout(failsafeTimer);
          child.off("exit", finish);
          child.off("error", finish);
          resolve();
        };

        const armFailsafe = () => {
          if (failsafeTimer !== null) return;
          failsafeTimer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
          failsafeTimer.unref?.();
        };

        child.once("exit", finish);
        child.once("error", finish);

        if (signal === "SIGKILL") {
          armFailsafe();
          signalPosixProcessTree(child, "SIGKILL");
          if (procState.exited) finish();
          return;
        }

        graceTimer = setTimeout(() => {
          graceTimer = null;
          if (procState.exited) {
            finish();
            return;
          }
          armFailsafe();
          signalPosixProcessTree(child, "SIGKILL");
        }, stopGraceMs);
        graceTimer.unref?.();

        signalPosixProcessTree(child, signal);
        if (procState.exited) finish();
      });
    };

    const pid = child.pid ?? 0;
    if (pid <= 0) {
      await Promise.race([spawnErrorSeen, delay(50)]);
      await kill("SIGKILL");
      if (procState.spawnError) {
        throw new Error(`Failed to start Gaolda Agents host: ${procState.spawnError.message}`, {
          cause: procState.spawnError,
        });
      }
      throw new Error("Failed to obtain child PID for spawned Gaolda Agents host");
    }

    return {
      pid,
      port,
      url: `http://127.0.0.1:${port}/`,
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
}

/**
 * Single-flight lazy lifecycle controller for Gaolda's composed DeepSeek Harness (`dsh`) host.
 * Mirrors `LazyIdeHostController` with isolated `DSH_HOME`, zero telemetry, and clean teardown.
 */
export class LazyAgentHostController implements AgentHostController {
  private readonly spawnHost: (
    workspacePath: string,
    opts?: EnsureAgentHostOptions,
  ) => AgentHostProcess | Promise<AgentHostProcess>;
  private defaultOpts: EnsureAgentHostOptions;
  private defaultConfigVersion = 0;
  private activeConfigFingerprint: string | null = null;
  private activeDefaultConfigVersion = 0;
  private state: AgentHostState = "hibernated";
  private currentUrl: string | null = null;
  private currentWorkspacePath: string | null = null;
  private currentPid: number | null = null;
  private epoch = 0;
  private intentSeq = 0;
  private activeProcess: ManagedProcess | null = null;
  private activeBoot: ActiveBoot | null = null;
  private activeStop: Promise<void> | null = null;
  private pendingRetarget: {
    workspacePath: string;
    configFingerprint: string;
    promise: Promise<AgentHostStatus>;
  } | null = null;

  constructor(opts: LazyAgentHostControllerOptions = {}) {
    this.defaultOpts = {
      ...(opts.theme !== undefined ? { theme: opts.theme } : {}),
      ...(opts.locale !== undefined ? { locale: opts.locale } : {}),
      ...(opts.offlineMode !== undefined ? { offlineMode: opts.offlineMode } : {}),
      ...(opts.providerRoutes !== undefined ? { providerRoutes: opts.providerRoutes } : {}),
      ...(opts.providerEnvSecrets !== undefined
        ? { providerEnvSecrets: opts.providerEnvSecrets }
        : {}),
      ...(opts.providerEnv !== undefined ? { providerEnv: opts.providerEnv } : {}),
      ...(opts.defaultAgentModel !== undefined
        ? { defaultAgentModel: opts.defaultAgentModel }
        : {}),
    };
    this.spawnHost =
      opts.spawnHost ??
      createDefaultSpawnHost({
        ...(opts.dshBinPath !== undefined ? { dshBinPath: opts.dshBinPath } : {}),
        ...(opts.dshHomeDir !== undefined ? { dshHomeDir: opts.dshHomeDir } : {}),
        ...(opts.gaoldaPluginPath !== undefined ? { gaoldaPluginPath: opts.gaoldaPluginPath } : {}),
        ...(opts.nodeExecutable !== undefined ? { nodeExecutable: opts.nodeExecutable } : {}),
        ...(opts.bootTimeoutMs !== undefined ? { bootTimeoutMs: opts.bootTimeoutMs } : {}),
        ...(opts.stopGraceMs !== undefined ? { stopGraceMs: opts.stopGraceMs } : {}),
        ...(opts.theme !== undefined ? { theme: opts.theme } : {}),
        ...(opts.locale !== undefined ? { locale: opts.locale } : {}),
      });
  }

  private resolveEffectiveOptions(
    opts?: EnsureAgentHostOptions,
  ): EnsureAgentHostOptions | undefined {
    const merged: EnsureAgentHostOptions = {
      ...this.defaultOpts,
      ...opts,
    };
    if (opts?.providerEnvSecrets !== undefined && opts.providerEnv === undefined) {
      merged.providerEnv = undefined;
    }
    if (opts?.providerEnv !== undefined && opts.providerEnvSecrets === undefined) {
      merged.providerEnvSecrets = undefined;
    }
    if (merged.defaultAgentModel === null) {
      merged.defaultAgentModel = undefined;
    }
    const compacted = Object.fromEntries(
      Object.entries(merged).filter(([, value]) => value !== undefined),
    ) as EnsureAgentHostOptions;
    return Object.keys(compacted).length > 0 ? compacted : undefined;
  }

  status(): AgentHostStatus {
    return AgentHostStatusSchema.parse({
      state: this.state,
      url: this.currentUrl,
      workspacePath: this.currentWorkspacePath,
      pid: this.currentPid,
      engine: "deepseek-harness",
    });
  }

  ensureRunning(workspacePath: string, opts?: EnsureAgentHostOptions): Promise<AgentHostStatus> {
    let targetWorkspace: string;
    try {
      targetWorkspace = normalizeAgentWorkspacePath(workspacePath);
    } catch (err) {
      return Promise.reject(err);
    }

    const effectiveOpts = this.resolveEffectiveOptions(opts);
    const configFingerprint = computeHostConfigFingerprint(effectiveOpts ?? {});
    const isSameConfig =
      opts === undefined
        ? this.activeDefaultConfigVersion === this.defaultConfigVersion
        : this.activeConfigFingerprint === configFingerprint;

    if (this.state === "ready" && this.currentWorkspacePath === targetWorkspace && isSameConfig) {
      return Promise.resolve(this.status());
    }

    if (
      this.state === "booting" &&
      this.activeBoot !== null &&
      this.activeBoot.workspacePath === targetWorkspace &&
      (opts === undefined
        ? this.activeDefaultConfigVersion === this.defaultConfigVersion
        : this.activeBoot.configFingerprint === configFingerprint)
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
      return this.startBoot(targetWorkspace, intent, effectiveOpts, configFingerprint);
    }

    return this.retargetWorkspace(targetWorkspace, opts);
  }

  /**
   * Updates provider routes, offline mode, and secret env vars for subsequent spawns.
   * When DSH is currently booting or ready, restarts cleanly with the new configuration.
   */
  async reconfigureProviders(
    config: ReconfigureAgentProvidersOptions,
  ): Promise<AgentHostStatus | null> {
    const nextDefaults: EnsureAgentHostOptions = {
      ...this.defaultOpts,
      ...(config.locale !== undefined ? { locale: config.locale } : {}),
      ...(config.theme !== undefined ? { theme: config.theme } : {}),
      ...(config.offlineMode !== undefined ? { offlineMode: config.offlineMode } : {}),
      ...(config.maxOldSpaceMb !== undefined ? { maxOldSpaceMb: config.maxOldSpaceMb } : {}),
      ...(config.customSkillDirs !== undefined ? { customSkillDirs: config.customSkillDirs } : {}),
      ...(config.providerRoutes !== undefined ? { providerRoutes: config.providerRoutes } : {}),
      ...(config.providerEnvSecrets !== undefined
        ? { providerEnvSecrets: config.providerEnvSecrets }
        : {}),
      ...(config.providerEnv !== undefined ? { providerEnv: config.providerEnv } : {}),
      ...(config.defaultAgentModel !== undefined && config.defaultAgentModel !== null
        ? { defaultAgentModel: config.defaultAgentModel }
        : {}),
    };
    if (config.defaultAgentModel === null) {
      nextDefaults.defaultAgentModel = undefined;
    }
    if (config.providerEnvSecrets !== undefined && config.providerEnv === undefined) {
      nextDefaults.providerEnv = undefined;
    }
    if (config.providerEnv !== undefined && config.providerEnvSecrets === undefined) {
      nextDefaults.providerEnvSecrets = undefined;
    }
    const compactedDefaults = Object.fromEntries(
      Object.entries(nextDefaults).filter(([, value]) => value !== undefined),
    ) as EnsureAgentHostOptions;
    const nextFingerprint = computeHostConfigFingerprint(compactedDefaults);
    this.defaultOpts = compactedDefaults;

    // Avoid destructive DSH restarts when the effective patch/env fingerprint is unchanged
    if (
      this.state === "ready" &&
      this.activeConfigFingerprint !== null &&
      this.activeConfigFingerprint === nextFingerprint &&
      this.pendingRetarget === null
    ) {
      return this.status();
    }
    this.defaultConfigVersion++;

    const activeWorkspace =
      this.activeBoot?.workspacePath ??
      this.pendingRetarget?.workspacePath ??
      this.currentWorkspacePath;
    if (
      !activeWorkspace ||
      (this.state === "hibernated" &&
        this.activeBoot === null &&
        this.activeProcess === null &&
        this.pendingRetarget === null)
    ) {
      return null;
    }

    return this.retargetWorkspace(activeWorkspace);
  }

  hibernate(): Promise<void> {
    this.intentSeq++;
    this.pendingRetarget = null;
    return this.hibernateInternal();
  }

  retargetWorkspace(
    workspacePath: string,
    opts?: EnsureAgentHostOptions,
  ): Promise<AgentHostStatus> {
    let targetWorkspace: string;
    try {
      targetWorkspace = normalizeAgentWorkspacePath(workspacePath);
    } catch (err) {
      return Promise.reject(err);
    }

    const effectiveOpts = this.resolveEffectiveOptions(opts);
    const configFingerprint = computeHostConfigFingerprint(effectiveOpts ?? {});
    const isSameConfig =
      opts === undefined
        ? this.activeDefaultConfigVersion === this.defaultConfigVersion
        : this.activeConfigFingerprint === configFingerprint;

    if (this.state === "ready" && this.currentWorkspacePath === targetWorkspace && isSameConfig) {
      return Promise.resolve(this.status());
    }

    if (
      this.state === "booting" &&
      this.activeBoot !== null &&
      this.activeBoot.workspacePath === targetWorkspace &&
      (opts === undefined
        ? this.activeDefaultConfigVersion === this.defaultConfigVersion
        : this.activeBoot.configFingerprint === configFingerprint)
    ) {
      return this.activeBoot.promise;
    }

    if (
      this.pendingRetarget?.workspacePath === targetWorkspace &&
      this.pendingRetarget.configFingerprint === configFingerprint
    ) {
      return this.pendingRetarget.promise;
    }

    this.pendingRetarget = null;
    const myIntent = ++this.intentSeq;
    let task: Promise<AgentHostStatus> | null = null;
    task = (async (): Promise<AgentHostStatus> => {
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
        const finalOpts =
          opts === undefined ? this.resolveEffectiveOptions(undefined) : effectiveOpts;
        const finalFingerprint = computeHostConfigFingerprint(finalOpts ?? {});
        return await this.startBoot(targetWorkspace, myIntent, finalOpts, finalFingerprint);
      } finally {
        if (this.pendingRetarget?.promise === task) {
          this.pendingRetarget = null;
        }
      }
    })();

    this.pendingRetarget = { workspacePath: targetWorkspace, configFingerprint, promise: task };
    return task;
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
    this.activeConfigFingerprint = null;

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
    opts?: EnsureAgentHostOptions,
    configFingerprint = computeHostConfigFingerprint(opts ?? {}),
  ): Promise<AgentHostStatus> {
    const bootEpoch = ++this.epoch;
    this.state = "booting";
    this.currentUrl = null;
    this.currentWorkspacePath = workspacePath;
    this.currentPid = null;
    this.activeConfigFingerprint = configFingerprint;
    this.activeDefaultConfigVersion = this.defaultConfigVersion;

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
      configFingerprint,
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
        this.activeConfigFingerprint = null;
      }
    };

    const bootPromise = (async (): Promise<AgentHostStatus> => {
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
          let proc: AgentHostProcess;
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
                this.activeConfigFingerprint = null;
              }
            });
            if (typeof unsub === "function") {
              managed.unsubscribeExit = unsub;
            }
          }

          const guardedReady = proc.ready.then(
            (url) => ({ kind: "ready" as const, url }),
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

          this.activeBoot = null;
          this.state = "ready";
          this.currentUrl = outcome.url || proc.url;
          this.currentWorkspacePath = workspacePath;
          this.currentPid = proc.pid > 0 ? proc.pid : null;
          return this.status();
        }
        clearBootState();
        throw new Error("Gaolda Agents host failed to start after port retries");
      } catch (err) {
        if (bootRecord.aborted || this.epoch !== bootEpoch || this.intentSeq !== expectedIntent) {
          await this.killManagedProcess(managed).catch(() => undefined);
          return makeHibernatedStatus();
        }
        clearBootState();
        await this.killManagedProcess(managed).catch(() => undefined);
        throw err;
      }
    })();

    bootRecord.promise = bootPromise;
    return bootPromise;
  }
}
