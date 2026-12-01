import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
const STOP_GRACE_MS = 600;
const MAX_RAW_LOG_CHARS = 256 * 1024;
const MAX_TURN_CARDS = 400;

/**
 * Built-in declarative 2-layer profiles for all 5 external CLIs:
 * Claude Code, OpenCode, Codex CLI, Pi, and Gemini CLI.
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
    envAllowlist: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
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
];

/**
 * Pure Node.js cross-OS executable resolver over `$PATH` (+ `$PATHEXT` on Windows).
 * Zero subprocess spawns.
 */
export function resolveExecutableOnPath(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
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

  const pathVar = env.PATH ?? env.Path ?? "";
  const dirs = pathVar.split(path.delimiter).filter((d) => d.length > 0);
  const exts =
    platform === "win32"
      ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((e) => e.length > 0)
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
 * Loads built-in profiles merged with optional repo-level `.gaolda/harnesses/*.json` overrides.
 */
export function loadCliProfiles(opts: {
  repoPath?: string | null;
  repoTrusted?: boolean;
}): Array<{ profile: CliHarnessProfile; source: "builtin" | "repo" }> {
  const byId = new Map<string, { profile: CliHarnessProfile; source: "builtin" | "repo" }>();
  for (const builtin of BUILTIN_CLI_PROFILES) {
    byId.set(builtin.id, { profile: builtin, source: "builtin" });
  }

  // Only load custom repo harnesses when the repository is explicitly trusted
  if (opts.repoPath && opts.repoTrusted) {
    const harnessDir = path.join(path.resolve(opts.repoPath), ".gaolda", "harnesses");
    if (fs.existsSync(harnessDir)) {
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(harnessDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(harnessDir, entry.name), "utf8"));
          const parsed = CliHarnessProfileSchema.parse(raw);
          byId.set(parsed.id, { profile: parsed, source: "repo" });
        } catch {
          // Ignore invalid custom profile files
        }
      }
    }
  }

  return Array.from(byId.values());
}

/**
 * Auto-detects availability of all 5 CLIs (and trusted custom repo harnesses) on `$PATH`.
 */
export function discoverAvailableClis(opts: {
  repoPath?: string | null;
  repoTrusted?: boolean;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): CliAvailability[] {
  const profiles = loadCliProfiles({
    repoPath: opts.repoPath,
    repoTrusted: opts.repoTrusted,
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
    if (exitedRef.exited) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, POST_SIGKILL_FAILSAFE_MS);
      timer.unref?.();
      try {
        const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
        killer.once("exit", done);
        killer.once("error", done);
      } catch {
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
      if (pollTimer) clearInterval(pollTimer);
      if (graceTimer) clearTimeout(graceTimer);
      if (failsafeTimer) clearTimeout(failsafeTimer);
      resolve();
    };

    const isDone = () => exitedRef.exited && !isPosixGroupAlive(pid);

    pollTimer = setInterval(() => {
      if (isDone()) finish();
    }, POSIX_GROUP_POLL_MS);
    pollTimer.unref?.();

    graceTimer = setTimeout(() => {
      if (isDone()) {
        finish();
        return;
      }
      signalGroup("SIGKILL");
      failsafeTimer = setTimeout(finish, POST_SIGKILL_FAILSAFE_MS);
      failsafeTimer.unref?.();
    }, STOP_GRACE_MS);
    graceTimer.unref?.();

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
  profile: CliHarnessProfile;
  mode: CliSessionMode;
  prompt?: string;
  resumeToken?: string | null;
  offlineMode?: boolean;
  extraEnv?: Record<string, string>;
  resolvedExecutable?: string;
}

interface LiveSessionRecord {
  session: CliSession;
  child: ChildProcess;
  exitedRef: { exited: boolean };
  turns: CliTurnCard[];
  rawLog: string;
  cols: number;
  rows: number;
}

const CLOUD_KEY_ENV_NAMES = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "OPENROUTER_API_KEY",
  "DEEPSEEK_API_KEY",
];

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

    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...(opts.extraEnv ?? {}) };
    if (opts.offlineMode) {
      for (const k of CLOUD_KEY_ENV_NAMES) {
        delete childEnv[k];
      }
      childEnv.GAOLDA_OFFLINE_MODE = "1";
    }
    childEnv.GAOLDA_BUS_DIR = path.join(cwd, ".gaolda", "bus");

    const executable = opts.resolvedExecutable ?? opts.profile.command;
    const isWindows = process.platform === "win32";
    const child = spawn(executable, args, {
      cwd,
      shell: false,
      detached: !isWindows,
      windowsHide: true,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });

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
      exitedRef: { exited: false },
      turns: [],
      rawLog: "",
      cols: 120,
      rows: 32,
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
        status: code === 0 ? "exited" : "error",
        exitCode: code ?? 1,
        endedAt: new Date().toISOString(),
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
    await terminateChildTree(rec.child, rec.exitedRef);
    return rec.session;
  }

  async dispose(): Promise<void> {
    const ids = Array.from(this.live.keys());
    await Promise.all(ids.map((id) => this.stopSession(id)));
    this.live.clear();
  }
}
