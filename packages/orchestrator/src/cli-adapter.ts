import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Writable } from "node:stream";
import {
  type BusMessage,
  BusMessageSchema,
  type CliAvailability,
  CliAvailabilitySchema,
  type CliHarnessProfile,
  CliHarnessProfileSchema,
  type CliSession,
  type CliSessionMode,
  CliSessionSchema,
  type CliTurnCard,
  CliTurnCardSchema,
} from "@gaolda/contracts";

const POSIX_GROUP_POLL_MS = 20;
const POST_SIGKILL_FAILSAFE_MS = 1_000;
const WIN32_STOP_FAILSAFE_MS = 3_000;
const STOP_GRACE_MS = 600;
const MAX_RAW_LOG_CHARS = 256 * 1024;
const MAX_TURN_CARDS = 400;

const DEFAULT_SHELL_COMMAND =
  process.platform === "win32" ? process.env.COMSPEC || "pwsh" : process.env.SHELL || "/bin/zsh";

const PYTHON_POSIX_PTY_BRIDGE = `
import fcntl, os, pty, select, signal, struct, subprocess, sys, termios
cols, rows = int(sys.argv[1]), int(sys.argv[2])
cmd = sys.argv[3:]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True, start_new_session=True)
os.close(slave)
def _fwd(signum, frame):
    try: os.killpg(proc.pid, signum)
    except OSError: pass
    try:
        proc.wait(timeout=0.3)
    except subprocess.TimeoutExpired:
        try: os.killpg(proc.pid, signal.SIGKILL)
        except OSError: pass
signal.signal(signal.SIGTERM, _fwd)
signal.signal(signal.SIGINT, _fwd)
signal.signal(signal.SIGHUP, _fwd)
ctrl_fd = 3
try: os.fstat(ctrl_fd)
except OSError: ctrl_fd = -1
fds = [master, 0] + ([ctrl_fd] if ctrl_fd >= 0 else [])
ctrl_buf = b""
while True:
    if proc.poll() is not None:
        try:
            r, _, _ = select.select([master], [], [], 0.05)
            if r:
                chunk = os.read(master, 8192)
                if chunk:
                    os.write(1, chunk)
                    continue
        except OSError: pass
        break
    try: r, _, _ = select.select(fds, [], [], 0.1)
    except InterruptedError: continue
    except OSError: break
    if master in r:
        try:
            chunk = os.read(master, 8192)
            if not chunk: break
            os.write(1, chunk)
        except OSError: break
    if 0 in r:
        try:
            data = os.read(0, 4096)
            if not data:
                if 0 in fds: fds.remove(0)
            else:
                os.write(master, data)
        except OSError:
            if 0 in fds: fds.remove(0)
    if ctrl_fd >= 0 and ctrl_fd in r:
        try:
            cdata = os.read(ctrl_fd, 256)
            if not cdata:
                if ctrl_fd in fds: fds.remove(ctrl_fd)
            else:
                ctrl_buf += cdata
                while b"\\n" in ctrl_buf:
                    line, ctrl_buf = ctrl_buf.split(b"\\n", 1)
                    parts = line.decode("utf-8", "ignore").strip().split()
                    if len(parts) == 3 and parts[0] == "R":
                        nc, nr = int(parts[1]), int(parts[2])
                        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", nr, nc, 0, 0))
                        try: os.killpg(proc.pid, signal.SIGWINCH)
                        except OSError: pass
        except OSError:
            if ctrl_fd in fds: fds.remove(ctrl_fd)
try: os.close(master)
except OSError: pass
sys.exit(proc.wait() if proc.poll() is None else proc.returncode)
`.trim();

/**
 * Built-in declarative 2-layer profiles for all external CLIs + interactive shell:
 * Claude Code, OpenCode, Codex CLI, Pi, Gemini CLI, Antigravity CLI (`agy`), and Interactive Shell.
 */
export const BUILTIN_CLI_PROFILES: readonly CliHarnessProfile[] = [
  {
    id: "claude",
    kind: "claude",
    displayName: "Claude Code",
    command: "claude",
    structuredArgs: ["--output-format", "stream-json", "--verbose"],
    promptArgFlag: "-p",
    resumeArgFlag: "--resume",
    ptyArgs: [],
    protocol: "ndjson",
    envAllowlist: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
  },
  {
    id: "opencode",
    kind: "opencode",
    displayName: "OpenCode",
    command: "opencode",
    structuredArgs: ["run", "--format", "json"],
    promptArgFlag: null,
    resumeArgFlag: "--session",
    ptyArgs: [],
    protocol: "ndjson",
    envAllowlist: [
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENROUTER_API_KEY",
      "GEMINI_API_KEY",
      "DEEPSEEK_API_KEY",
    ],
  },
  {
    id: "codex",
    kind: "codex",
    displayName: "Codex CLI",
    command: "codex",
    structuredArgs: ["exec", "--json"],
    promptArgFlag: null,
    resumeArgFlag: "--resume",
    ptyArgs: [],
    protocol: "ndjson",
    envAllowlist: ["OPENAI_API_KEY", "OPENAI_BASE_URL"],
  },
  {
    id: "pi",
    kind: "pi",
    displayName: "Pi",
    command: "pi",
    structuredArgs: ["--mode", "json"],
    promptArgFlag: "-p",
    resumeArgFlag: "--resume",
    ptyArgs: [],
    protocol: "ndjson",
    envAllowlist: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "DEEPSEEK_API_KEY"],
  },
  {
    id: "gemini",
    kind: "gemini",
    displayName: "Gemini CLI",
    command: "gemini",
    structuredArgs: ["--output-format", "stream-json"],
    promptArgFlag: "-p",
    resumeArgFlag: "--resume",
    ptyArgs: [],
    protocol: "ndjson",
    envAllowlist: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  },
  {
    id: "agy",
    kind: "agy",
    displayName: "Antigravity CLI",
    command: "agy",
    structuredArgs: [],
    promptArgFlag: null,
    resumeArgFlag: null,
    ptyArgs: [],
    protocol: "pty",
    envAllowlist: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  },
  {
    id: "shell",
    kind: "shell",
    displayName: "Terminal",
    command: DEFAULT_SHELL_COMMAND,
    structuredArgs: [],
    promptArgFlag: null,
    resumeArgFlag: null,
    ptyArgs: process.platform === "win32" ? [] : ["-i"],
    protocol: "pty",
    envAllowlist: [],
  },
];

/**
 * Builds a cross-OS enriched `PATH` string so GUI desktop launches (macOS Finder/Spotlight,
 * Linux desktop entries, Windows shortcuts) still discover user-installed CLIs such as
 * `agy` (`~/.local/bin`), `opencode` (`~/.opencode/bin`), `gemini` (`/opt/homebrew/bin`),
 * `claude`, `codex`, `cargo`, `bun`, `go`, and `nvm` Node toolchains.
 *
 * Existing entries in `basePath` always take precedence; only existing directories are appended.
 */
export function buildEnrichedPath(
  basePath?: string,
  opts: {
    platform?: NodeJS.Platform;
    homeDir?: string;
    env?: NodeJS.ProcessEnv;
    existsSync?: (dir: string) => boolean;
    readdirSync?: (dir: string) => string[];
  } = {},
): string {
  const platform = opts.platform ?? process.platform;
  const isWin = platform === "win32";
  const pathMod = isWin ? path.win32 : path.posix;
  const delimiter = isWin ? ";" : ":";
  const env = opts.env ?? process.env;
  const home =
    opts.homeDir ?? (isWin ? (env.USERPROFILE ?? os.homedir()) : (env.HOME ?? os.homedir()));
  const checkExists =
    opts.existsSync ??
    ((dir: string) => {
      try {
        return fs.statSync(dir).isDirectory();
      } catch {
        return false;
      }
    });
  const readDir =
    opts.readdirSync ??
    ((dir: string) => {
      try {
        return fs.readdirSync(dir);
      } catch {
        return [];
      }
    });

  const existing = (basePath ?? env.PATH ?? env.Path ?? "")
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  const candidates: string[] = [];
  if (isWin) {
    const appData = env.APPDATA ?? (home ? pathMod.join(home, "AppData", "Roaming") : "");
    const localAppData = env.LOCALAPPDATA ?? (home ? pathMod.join(home, "AppData", "Local") : "");
    if (appData) candidates.push(pathMod.join(appData, "npm"));
    if (localAppData) {
      candidates.push(
        pathMod.join(localAppData, "pnpm"),
        pathMod.join(localAppData, "Microsoft", "WinGet", "Links"),
      );
    }
    if (home) {
      candidates.push(
        pathMod.join(home, ".local", "bin"),
        pathMod.join(home, ".opencode", "bin"),
        pathMod.join(home, ".cargo", "bin"),
        pathMod.join(home, ".bun", "bin"),
        pathMod.join(home, ".volta", "bin"),
        pathMod.join(home, "scoop", "shims"),
        pathMod.join(home, "go", "bin"),
      );
    }
    candidates.push("C:\\Program Files\\nodejs");
  } else {
    if (home) {
      candidates.push(
        pathMod.join(home, ".local", "bin"),
        pathMod.join(home, ".opencode", "bin"),
        pathMod.join(home, ".claude", "local"),
        pathMod.join(home, ".codex", "bin"),
        pathMod.join(home, ".amp", "bin"),
        pathMod.join(home, ".bun", "bin"),
        pathMod.join(home, ".cargo", "bin"),
        pathMod.join(home, ".deno", "bin"),
        pathMod.join(home, ".volta", "bin"),
        pathMod.join(home, ".npm-global", "bin"),
        pathMod.join(home, ".asdf", "shims"),
        pathMod.join(home, ".mise", "shims"),
        pathMod.join(home, ".pyenv", "shims"),
        pathMod.join(home, "go", "bin"),
      );
      if (platform === "darwin") {
        candidates.push(pathMod.join(home, "Library", "pnpm"));
      } else {
        candidates.push(pathMod.join(home, ".local", "share", "pnpm"));
      }
      const nvmVersionsDir = pathMod.join(home, ".nvm", "versions", "node");
      if (checkExists(nvmVersionsDir)) {
        const versions = readDir(nvmVersionsDir)
          .filter((v) => /^v?\d+/.test(v))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        const latest = versions[0];
        if (latest) {
          candidates.push(pathMod.join(nvmVersionsDir, latest, "bin"));
        }
      }
    }
    if (platform === "darwin") {
      candidates.push(
        "/opt/homebrew/bin",
        "/opt/homebrew/sbin",
        "/usr/local/bin",
        "/usr/local/sbin",
      );
    } else {
      candidates.push("/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/snap/bin");
    }
  }

  const seen = new Set<string>(existing.map((dir) => (isWin ? dir.toLowerCase() : dir)));
  const merged = [...existing];
  for (const dir of candidates) {
    if (!dir) continue;
    const key = isWin ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    if (checkExists(dir)) {
      seen.add(key);
      merged.push(dir);
    }
  }
  return merged.join(delimiter);
}

/**
 * Returns a copy of `baseEnv` with `PATH` enriched for GUI desktop launches.
 */
export function createEnrichedProcessEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const enrichedPath = buildEnrichedPath(baseEnv.PATH ?? baseEnv.Path, {
    platform,
    env: baseEnv,
  });
  return {
    ...baseEnv,
    PATH: enrichedPath,
  };
}

/**
 * Pure Node.js cross-OS executable resolver over `$PATH` (+ `$PATHEXT` on Windows).
 * Zero subprocess spawns. When `env` is omitted, enriches `process.env.PATH` with standard
 * user CLI directories so GUI launches still detect `agy`, `opencode`, `gemini`, etc.
 */
export function resolveExecutableOnPath(
  command: string,
  env?: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!command || command.trim().length === 0) return null;
  if (path.isAbsolute(command) || command.includes(path.sep) || command.includes("/")) {
    try {
      fs.accessSync(command, platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK);
      return path.resolve(command);
    } catch {
      return null;
    }
  }

  const effectiveEnv = env ?? createEnrichedProcessEnv(process.env, platform);
  const pathVar = effectiveEnv.PATH ?? effectiveEnv.Path ?? "";
  const delimiter = platform === "win32" ? ";" : ":";
  const dirs = pathVar.split(delimiter).filter((d) => d.length > 0);
  const exts =
    platform === "win32"
      ? (effectiveEnv.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((e) => e.length > 0)
      : [""];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, command.endsWith(ext) ? command : `${command}${ext}`);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        fs.accessSync(candidate, platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK);
        return candidate;
      } catch {
        // continue scanning
      }
    }
  }
  return null;
}

/**
 * Loads built-in profiles merged with optional user global (`~/.gaolda/harnesses/*.json`)
 * and trusted repo-level (`.gaolda/harnesses/*.json`) overrides.
 */
export function loadCliProfiles(opts: {
  repoPath?: string | null;
  repoTrusted?: boolean;
  userHarnessesDir?: string;
}): Array<{ profile: CliHarnessProfile; source: "builtin" | "repo" | "user" }> {
  const byId = new Map<
    string,
    { profile: CliHarnessProfile; source: "builtin" | "repo" | "user" }
  >();
  for (const builtin of BUILTIN_CLI_PROFILES) {
    byId.set(builtin.id, { profile: builtin, source: "builtin" });
  }

  const readHarnessDir = (dir: string, source: "user" | "repo") => {
    if (!fs.existsSync(dir)) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, entry.name), "utf8"));
        const parsed = CliHarnessProfileSchema.parse(raw);
        byId.set(parsed.id, { profile: parsed, source });
      } catch {
        // Ignore invalid custom profile files
      }
    }
  };

  // Load user global harnesses (~/.gaolda/harnesses/*.json)
  const userDir = opts.userHarnessesDir ?? path.join(os.homedir(), ".gaolda", "harnesses");
  readHarnessDir(userDir, "user");

  // Only load custom repo harnesses when the repository is explicitly trusted
  if (opts.repoPath && opts.repoTrusted) {
    readHarnessDir(path.join(path.resolve(opts.repoPath), ".gaolda", "harnesses"), "repo");
  }

  return Array.from(byId.values());
}

/**
 * Auto-detects availability of all built-in CLIs (plus user global & trusted repo harnesses) on `$PATH`.
 */
export function discoverAvailableClis(opts: {
  repoPath?: string | null;
  repoTrusted?: boolean;
  userHarnessesDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): CliAvailability[] {
  const profiles = loadCliProfiles({
    repoPath: opts.repoPath,
    repoTrusted: opts.repoTrusted,
    ...(opts.userHarnessesDir !== undefined ? { userHarnessesDir: opts.userHarnessesDir } : {}),
  });

  return profiles.map(({ profile, source }) => {
    const resolvedPath = resolveExecutableOnPath(profile.command, opts.env, opts.platform);
    return CliAvailabilitySchema.parse({
      id: profile.id,
      kind: profile.kind,
      displayName: profile.displayName,
      command: profile.command,
      installed: resolvedPath !== null,
      resolvedPath,
      supportsStructured: profile.protocol !== "pty",
      supportsResume: profile.resumeArgFlag !== null,
      source,
    });
  });
}

/**
 * Layer 1 parser: converts a single NDJSON/JSON line emitted by Claude Code, OpenCode,
 * Codex CLI, Pi, or Gemini CLI into a normalized `CliTurnCard` (plus optional `resumeToken`).
 * Malformed or non-JSON lines return `null` so they stay in raw logs without crashing.
 */
export function parseStructuredCliLine(
  sessionId: string,
  index: number,
  rawLine: string,
): { card: CliTurnCard | null; resumeToken: string | null } {
  const trimmed = rawLine.trim();
  if (!trimmed || !trimmed.startsWith("{")) {
    return { card: null, resumeToken: null };
  }

  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(trimmed) as unknown;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { card: null, resumeToken: null };
    }
    parsed = obj as Record<string, unknown>;
  } catch {
    return { card: null, resumeToken: null };
  }

  const resumeToken =
    typeof parsed.session_id === "string"
      ? parsed.session_id
      : typeof parsed.sessionId === "string"
        ? parsed.sessionId
        : typeof parsed.thread_id === "string"
          ? parsed.thread_id
          : null;

  const typeStr = String(parsed.type ?? parsed.event ?? "").toLowerCase();
  const roleStr = String(parsed.role ?? "").toLowerCase();
  const now = new Date().toISOString();

  let kind: CliTurnCard["kind"] = "status";
  let title = "Update";
  let content = "";
  let toolName: string | null = null;

  if (typeStr.includes("error") || typeof parsed.error === "string") {
    kind = "error";
    title = "Error";
    content =
      typeof parsed.error === "string"
        ? parsed.error
        : typeof parsed.message === "string"
          ? parsed.message
          : JSON.stringify(parsed.error ?? parsed);
  } else if (typeStr.includes("tool_result") || typeStr.includes("tool_output")) {
    kind = "tool_result";
    toolName = parsed.tool_name ? String(parsed.tool_name) : null;
    title = toolName ? `Result: ${toolName}` : "Tool Result";
    content =
      typeof parsed.output === "string"
        ? parsed.output
        : typeof parsed.content === "string"
          ? parsed.content
          : JSON.stringify(parsed.result ?? parsed.content ?? "");
  } else if (typeStr.includes("tool_use") || typeStr.includes("tool_call") || parsed.tool_name) {
    kind = "tool_call";
    toolName = String(parsed.tool_name ?? parsed.name ?? parsed.tool ?? "tool");
    title = `Tool: ${toolName}`;
    content =
      typeof parsed.input === "string"
        ? parsed.input
        : JSON.stringify(parsed.input ?? parsed.arguments ?? {});
  } else if (
    typeStr === "assistant" ||
    typeStr === "message" ||
    typeStr === "result" ||
    typeStr === "text" ||
    roleStr === "assistant"
  ) {
    kind = "assistant";
    title = "Assistant";
    if (typeof parsed.text === "string") {
      content = parsed.text;
    } else if (typeof parsed.result === "string") {
      content = parsed.result;
    } else if (typeof parsed.content === "string") {
      content = parsed.content;
    } else if (parsed.message && typeof parsed.message === "object") {
      const msgObj = parsed.message as Record<string, unknown>;
      if (typeof msgObj.content === "string") {
        content = msgObj.content;
      } else if (Array.isArray(msgObj.content)) {
        content = msgObj.content
          .map((block) =>
            block && typeof block === "object" && "text" in block
              ? String((block as { text?: unknown }).text ?? "")
              : "",
          )
          .filter(Boolean)
          .join("\n");
      }
    }
  } else if (roleStr === "user" || typeStr === "user") {
    kind = "user";
    title = "Prompt";
    content = typeof parsed.content === "string" ? parsed.content : String(parsed.text ?? "");
  } else {
    kind = "status";
    title = typeStr || "Event";
    content =
      typeof parsed.message === "string"
        ? parsed.message
        : typeof parsed.status === "string"
          ? parsed.status
          : trimmed.slice(0, 300);
  }

  if (!content && !resumeToken) {
    return { card: null, resumeToken: null };
  }

  const card = CliTurnCardSchema.parse({
    id: `${sessionId}-t${index}`,
    sessionId,
    index,
    kind,
    title,
    content: content || title,
    toolName,
    timestamp: now,
  });

  return { card, resumeToken };
}

// ---------------------------------------------------------------------------
// Cross-Session Shared Bus (.gaolda/bus/<projectId>/messages.jsonl)
// ---------------------------------------------------------------------------

function resolveBusFilePath(repoPath: string): string {
  return path.join(path.resolve(repoPath), ".gaolda", "bus", "messages.jsonl");
}

/**
 * Appends a structured coordination message to `<repoPath>/.gaolda/bus/messages.jsonl`
 * so native agents and external CLIs share findings cleanly on disk.
 */
export function publishBusMessage(
  repoPath: string,
  input: Omit<BusMessage, "id" | "timestamp"> & { id?: string; timestamp?: string },
): BusMessage {
  const msg = BusMessageSchema.parse({
    ...input,
    id: input.id ?? crypto.randomBytes(8).toString("hex"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  });
  const filePath = resolveBusFilePath(repoPath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(msg)}\n`, "utf8");
  return msg;
}

/**
 * Reads recent coordination messages from `<repoPath>/.gaolda/bus/messages.jsonl`.
 */
export function listBusMessages(repoPath: string, limit = 100): BusMessage[] {
  const filePath = resolveBusFilePath(repoPath);
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const messages: BusMessage[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      messages.push(BusMessageSchema.parse(JSON.parse(trimmed)));
    } catch {
      // Skip malformed line without corrupting bus history
    }
  }
  return messages.slice(-Math.max(1, limit));
}

// ---------------------------------------------------------------------------
// Active 2-Layer CLI Session Supervisor
// ---------------------------------------------------------------------------

function isPosixGroupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function terminateChildTree(
  child: ChildProcess,
  exitedRef: { exited: boolean },
): Promise<void> {
  const pid = child.pid;
  if (!pid || pid <= 0) return;

  if (process.platform === "win32") {
    if (exitedRef.exited || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const onChildExit = () => {
        done();
      };
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.off("exit", onChildExit);
        child.off("error", onChildExit);
        resolve();
      };
      // Register child exit listeners BEFORE spawning taskkill so we resolve only after
      // Node delivers child's "exit" event (and ExternalCliSupervisor marks status="interrupted").
      child.once("exit", onChildExit);
      child.once("error", onChildExit);
      const timer = setTimeout(done, WIN32_STOP_FAILSAFE_MS);
      timer.unref?.();
      const fallbackKill = () => {
        if (settled || exitedRef.exited || child.exitCode !== null || child.signalCode !== null) {
          done();
          return;
        }
        try {
          child.kill();
        } catch {
          // Process already exited; wait briefly for libuv exit event or failsafe timer
        }
      };
      try {
        const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
        killer.once("exit", fallbackKill);
        killer.once("error", fallbackKill);
      } catch {
        fallbackKill();
      }
      if (exitedRef.exited || child.exitCode !== null || child.signalCode !== null) {
        done();
      }
    });
    return;
  }

  if (exitedRef.exited && !isPosixGroupAlive(pid)) return;

  const signalGroup = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        // already dead
      }
    }
  };

  await new Promise<void>((resolve) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let failsafeTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      child.off("exit", onExit);
      if (pollTimer) clearInterval(pollTimer);
      if (graceTimer) clearTimeout(graceTimer);
      if (failsafeTimer) clearTimeout(failsafeTimer);
      resolve();
    };

    const isDone = () => exitedRef.exited && !isPosixGroupAlive(pid);

    const onExit = () => {
      if (isDone()) finish();
    };
    child.once("exit", onExit);

    pollTimer = setInterval(() => {
      if (isDone()) finish();
    }, POSIX_GROUP_POLL_MS);

    graceTimer = setTimeout(() => {
      if (isDone()) {
        finish();
        return;
      }
      signalGroup("SIGKILL");
      failsafeTimer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
    }, STOP_GRACE_MS);

    signalGroup("SIGTERM");
    if (isDone()) finish();
  });
}

export interface CliSessionEvents {
  onTurnCard?: (card: CliTurnCard) => void;
  onRawOutput?: (sessionId: string, chunk: string) => void;
  onSessionUpdate?: (session: CliSession) => void;
}

export interface StartCliSessionOptions {
  projectId: string;
  worktreeId?: string | null;
  cwd: string;
  /** Shared coordination bus directory (always `<repoRoot>/.gaolda/bus`, even inside a worktree). */
  busDir?: string;
  profile: CliHarnessProfile;
  mode: CliSessionMode;
  prompt?: string;
  resumeToken?: string | null;
  offlineMode?: boolean;
  extraEnv?: Record<string, string>;
  resolvedExecutable?: string;
  cols?: number;
  rows?: number;
}

interface LiveSessionRecord {
  session: CliSession;
  child: ChildProcess;
  ptyCtrlStream: Writable | null;
  exitedRef: { exited: boolean };
  stoppedByUser: boolean;
  turns: CliTurnCard[];
  rawLog: string;
  cols: number;
  rows: number;
}

const CLOUD_KEY_ENV_NAMES = new Set([
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENROUTER_API_KEY",
  "DEEPSEEK_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "XAI_API_KEY",
  "HF_TOKEN",
  "HUGGING_FACE_HUB_TOKEN",
]);

function resolvePython3ForPty(): string | null {
  if (process.platform === "win32") return null;
  return resolveExecutableOnPath("python3");
}

/**
 * Supervises active Layer-1 (structured JSON-stream Turn Cards) and Layer-2 (interactive PTY/pipe)
 * external CLI sessions with strict offline key scrubbing and full process-tree teardown.
 */
export class ExternalCliSupervisor {
  private readonly live = new Map<string, LiveSessionRecord>();
  private readonly events: CliSessionEvents;

  constructor(events: CliSessionEvents = {}) {
    this.events = events;
  }

  startSession(opts: StartCliSessionOptions): CliSession {
    const id = `cli-${crypto.randomBytes(6).toString("hex")}`;
    const now = new Date().toISOString();
    const cwd = path.resolve(opts.cwd);

    const args: string[] = [];
    if (opts.mode === "structured") {
      args.push(...opts.profile.structuredArgs);
      if (opts.resumeToken && opts.profile.resumeArgFlag) {
        args.push(opts.profile.resumeArgFlag, opts.resumeToken);
      }
      if (opts.prompt) {
        if (opts.profile.promptArgFlag) {
          args.push(opts.profile.promptArgFlag, opts.prompt);
        } else {
          args.push(opts.prompt);
        }
      }
    } else {
      args.push(...opts.profile.ptyArgs);
      if (opts.resumeToken && opts.profile.resumeArgFlag) {
        args.push(opts.profile.resumeArgFlag, opts.resumeToken);
      }
    }

    const allowlist = new Set(opts.profile.envAllowlist ?? []);
    const mergedRawEnv: NodeJS.ProcessEnv = {
      ...createEnrichedProcessEnv(process.env),
      ...(opts.extraEnv ?? {}),
    };
    const childEnv: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(mergedRawEnv)) {
      if (v === undefined) continue;
      if (CLOUD_KEY_ENV_NAMES.has(k)) {
        if (opts.offlineMode) continue;
        if (allowlist.size > 0 && !allowlist.has(k)) continue;
      }
      childEnv[k] = v;
    }
    if (opts.offlineMode) {
      childEnv.GAOLDA_OFFLINE_MODE = "1";
    }
    childEnv.GAOLDA_BUS_DIR = opts.busDir
      ? path.resolve(opts.busDir)
      : path.join(cwd, ".gaolda", "bus");
    const isWindows = process.platform === "win32";
    // Clean zsh PROMPT_SP (%) artifact in narrow panes when launching an interactive shell
    if (opts.profile.id === "shell" && !isWindows && !childEnv.PROMPT_EOL_MARK) {
      childEnv.PROMPT_EOL_MARK = "";
    }
    childEnv.TERM = childEnv.TERM || "xterm-256color";
    childEnv.COLORTERM = childEnv.COLORTERM || "truecolor";

    const initialCols = Math.max(20, Math.min(400, Math.floor(opts.cols ?? 120)));
    const initialRows = Math.max(5, Math.min(200, Math.floor(opts.rows ?? 32)));
    const executable = opts.resolvedExecutable ?? opts.profile.command;
    const pythonPty = opts.mode === "pty" ? resolvePython3ForPty() : null;

    let child: ChildProcess;
    let ptyCtrlStream: Writable | null = null;
    if (opts.mode === "pty" && pythonPty) {
      child = spawn(
        pythonPty,
        [
          "-u",
          "-c",
          PYTHON_POSIX_PTY_BRIDGE,
          String(initialCols),
          String(initialRows),
          executable,
          ...args,
        ],
        {
          cwd,
          shell: false,
          detached: true,
          windowsHide: true,
          env: childEnv,
          stdio: ["pipe", "pipe", "pipe", "pipe"],
        },
      );
      const ctrl = child.stdio[3];
      ptyCtrlStream = ctrl && "write" in ctrl ? (ctrl as Writable) : null;
    } else {
      child = spawn(executable, args, {
        cwd,
        shell: false,
        detached: !isWindows,
        windowsHide: true,
        env: childEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });
    }

    const session: CliSession = CliSessionSchema.parse({
      id,
      projectId: opts.projectId,
      worktreeId: opts.worktreeId ?? null,
      cliId: opts.profile.id,
      kind: opts.profile.kind,
      mode: opts.mode,
      status: "running",
      resumeToken: opts.resumeToken ?? null,
      cwd,
      pid: child.pid ?? null,
      exitCode: null,
      startedAt: now,
      endedAt: null,
    });

    const record: LiveSessionRecord = {
      session,
      child,
      ptyCtrlStream,
      exitedRef: { exited: false },
      stoppedByUser: false,
      turns: [],
      rawLog: "",
      cols: initialCols,
      rows: initialRows,
    };

    if (opts.prompt) {
      const userCard = CliTurnCardSchema.parse({
        id: `${id}-t0`,
        sessionId: id,
        index: 0,
        kind: "user",
        title: "Prompt",
        content: opts.prompt,
        toolName: null,
        timestamp: now,
      });
      record.turns.push(userCard);
      this.events.onTurnCard?.(userCard);
    }

    this.live.set(id, record);
    this.events.onSessionUpdate?.(session);

    let lineBuf = "";
    const appendRaw = (text: string) => {
      record.rawLog = (record.rawLog + text).slice(-MAX_RAW_LOG_CHARS);
      this.events.onRawOutput?.(id, text);
    };

    child.stdout?.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      appendRaw(text);
      if (opts.mode === "structured") {
        lineBuf += text;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? "";
        for (const line of lines) {
          this.handleStructuredLine(record, line);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      appendRaw(text);
    });

    child.once("error", (err) => {
      record.exitedRef.exited = true;
      record.session = {
        ...record.session,
        status: "error",
        endedAt: new Date().toISOString(),
      };
      appendRaw(`\n[process error] ${err.message}\n`);
      const errCard = CliTurnCardSchema.parse({
        id: `${id}-t${record.turns.length}`,
        sessionId: id,
        index: record.turns.length,
        kind: "error",
        title: "Spawn Error",
        content: err.message,
        toolName: null,
        timestamp: new Date().toISOString(),
      });
      record.turns.push(errCard);
      this.events.onTurnCard?.(errCard);
      this.events.onSessionUpdate?.(record.session);
    });

    child.once("exit", (code) => {
      record.exitedRef.exited = true;
      if (opts.mode === "structured" && lineBuf.trim().length > 0) {
        this.handleStructuredLine(record, lineBuf);
        lineBuf = "";
      }
      record.session = {
        ...record.session,
        status: record.stoppedByUser ? "interrupted" : code === 0 ? "exited" : "error",
        exitCode: code ?? 1,
        endedAt: record.session.endedAt ?? new Date().toISOString(),
      };
      this.events.onSessionUpdate?.(record.session);
    });

    return session;
  }

  private handleStructuredLine(record: LiveSessionRecord, line: string): void {
    const { card, resumeToken } = parseStructuredCliLine(
      record.session.id,
      record.turns.length,
      line,
    );
    if (resumeToken && resumeToken !== record.session.resumeToken) {
      record.session = { ...record.session, resumeToken };
      this.events.onSessionUpdate?.(record.session);
    }
    if (card) {
      record.turns.push(card);
      if (record.turns.length > MAX_TURN_CARDS) {
        record.turns.shift();
      }
      this.events.onTurnCard?.(card);
    }
  }

  sendInput(sessionId: string, data: string): boolean {
    const rec = this.live.get(sessionId);
    if (!rec || rec.exitedRef.exited || !rec.child.stdin?.writable) {
      return false;
    }
    rec.child.stdin.write(data);
    return true;
  }

  resize(sessionId: string, cols: number, rows: number): boolean {
    const rec = this.live.get(sessionId);
    if (!rec) return false;
    rec.cols = Math.max(20, Math.min(400, Math.floor(cols)));
    rec.rows = Math.max(5, Math.min(200, Math.floor(rows)));
    if (rec.ptyCtrlStream && !rec.exitedRef.exited && rec.ptyCtrlStream.writable) {
      try {
        rec.ptyCtrlStream.write(`R ${rec.cols} ${rec.rows}\n`);
      } catch {
        // Ignore broken pipe on racing exit
      }
    }
    return true;
  }

  getLogs(sessionId: string): { session: CliSession | null; turns: CliTurnCard[]; rawLog: string } {
    const rec = this.live.get(sessionId);
    if (!rec) return { session: null, turns: [], rawLog: "" };
    return {
      session: rec.session,
      turns: [...rec.turns],
      rawLog: rec.rawLog,
    };
  }

  listSessions(projectId?: string): CliSession[] {
    const all = Array.from(this.live.values()).map((r) => r.session);
    return projectId ? all.filter((s) => s.projectId === projectId) : all;
  }

  async stopSession(sessionId: string): Promise<CliSession | null> {
    const rec = this.live.get(sessionId);
    if (!rec) return null;
    rec.stoppedByUser = true;
    await terminateChildTree(rec.child, rec.exitedRef);
    if (rec.session.status === "running") {
      rec.session = {
        ...rec.session,
        status: "interrupted",
        endedAt: rec.session.endedAt ?? new Date().toISOString(),
      };
      this.events.onSessionUpdate?.(rec.session);
    }
    return rec.session;
  }

  async dispose(): Promise<void> {
    const ids = Array.from(this.live.keys());
    await Promise.all(ids.map((id) => this.stopSession(id)));
    this.live.clear();
  }
}
