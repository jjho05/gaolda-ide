import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { type DaemonDiscovery, DaemonDiscoverySchema } from "@gaolda/contracts";

/**
 * Default Origin allowlist for browser/WebView connections to `gaolda-daemon`.
 * Missing `Origin` headers (CLI / native clients) are permitted separately.
 */
export const DEFAULT_ALLOWED_ORIGINS = [
  "tauri://localhost",
  "https://tauri.localhost",
  "http://tauri.localhost",
  "http://localhost",
  "http://127.0.0.1",
] as const;

export const WS_RPC_SUBPROTOCOL = "gaolda-rpc.v1";
export const WS_BEARER_SUBPROTOCOL_PREFIX = "gaolda-bearer.";

const DISCOVERY_FILENAME = "daemon.json";
const LOCK_FILENAME = "daemon.lock";
const CHILDREN_FILENAME = "children.json";
const DEFAULT_TCP_PROBE_TIMEOUT_MS = 200;

/**
 * Probes whether a loopback TCP endpoint is actively listening, defeating stale
 * `daemon.json` files whose recorded PID was recycled by an unrelated OS process.
 */
export function probeTcpListening(
  host: string,
  port: number,
  timeoutMs = DEFAULT_TCP_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const socket = new net.Socket();
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    try {
      socket.connect(port, host);
    } catch {
      done(false);
    }
  });
}

export function getLockFilePath(runDir: string): string {
  return path.join(runDir, LOCK_FILENAME);
}

export function getChildrenFilePath(runDir: string): string {
  return path.join(runDir, CHILDREN_FILENAME);
}

/**
 * Acquires a cross-process startup lockfile (`O_CREAT | O_EXCL`), automatically clearing
 * locks left behind by dead PIDs. Returns `true` if lock acquired, `false` if another live
 * process currently holds it.
 */
export async function tryAcquireStartupLock(
  runDir: string,
  checkPidAlive: (pid: number) => boolean = (pid) => isPidAlive(pid),
): Promise<boolean> {
  await ensureSecureRunDir(runDir);
  const lockPath = getLockFilePath(runDir);
  const payload = JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() });

  for (let attempt = 0; attempt < 2; attempt++) {
    let handle: fs.promises.FileHandle | null = null;
    try {
      handle = await fs.promises.open(
        lockPath,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
        0o600,
      );
      await handle.writeFile(payload, "utf8");
      await handle.close();
      return true;
    } catch (err) {
      if (handle !== null) {
        await handle.close().catch(() => {});
      }
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        return false;
      }
      // Check whether the existing lock holder is still alive.
      try {
        const raw = await fs.promises.readFile(lockPath, "utf8");
        const parsed = JSON.parse(raw) as { pid?: unknown };
        const holderPid = typeof parsed.pid === "number" ? parsed.pid : -1;
        if (holderPid > 0 && checkPidAlive(holderPid)) {
          return false;
        }
      } catch {
        // Corrupt or unreadable lock file -> treat as stale.
      }
      await fs.promises.rm(lockPath, { force: true }).catch(() => {});
    }
  }
  return false;
}

export async function releaseStartupLock(runDir: string): Promise<void> {
  const lockPath = getLockFilePath(runDir);
  try {
    const raw = await fs.promises.readFile(lockPath, "utf8");
    const parsed = JSON.parse(raw) as { pid?: unknown };
    if (parsed.pid === process.pid) {
      await fs.promises.rm(lockPath, { force: true });
    }
  } catch {
    // Already removed or replaced
  }
}

/**
 * Persists active managed child PIDs so a future daemon startup after a hard crash
 * (`kill -9`) can reap orphaned child processes cleanly.
 */
export async function writeTrackedChildPids(
  runDir: string,
  entries: ReadonlyArray<{ pid: number; role: string }>,
): Promise<void> {
  const filePath = getChildrenFilePath(runDir);
  try {
    await ensureSecureRunDir(runDir);
    const clean = entries.filter((e) => Number.isInteger(e.pid) && e.pid > 0);
    if (clean.length === 0) {
      await fs.promises.rm(filePath, { force: true }).catch(() => {});
      return;
    }
    const tmp = `${filePath}.${process.pid}.tmp`;
    await fs.promises.writeFile(
      tmp,
      JSON.stringify({ daemonPid: process.pid, children: clean }, null, 2),
      { mode: 0o600 },
    );
    await fs.promises.rename(tmp, filePath);
  } catch {
    // Best-effort tracking; never fail primary daemon flow
  }
}

/**
 * Reaps orphaned child processes recorded by a previous crashed daemon instance.
 */
export async function reapOrphanedChildren(runDir: string): Promise<number> {
  const filePath = getChildrenFilePath(runDir);
  let raw: string;
  try {
    raw = await fs.promises.readFile(filePath, "utf8");
  } catch {
    return 0;
  }

  let reaped = 0;
  try {
    const parsed = JSON.parse(raw) as {
      daemonPid?: unknown;
      children?: Array<{ pid?: unknown; role?: unknown }>;
    };
    const prevDaemonPid = typeof parsed.daemonPid === "number" ? parsed.daemonPid : -1;
    // Only reap if the recording daemon is genuinely dead and not us.
    if (prevDaemonPid > 0 && prevDaemonPid !== process.pid && isPidAlive(prevDaemonPid)) {
      return 0;
    }
    const children = Array.isArray(parsed.children) ? parsed.children : [];
    for (const entry of children) {
      const pid = typeof entry.pid === "number" ? entry.pid : -1;
      if (pid <= 0 || pid === process.pid || !isPidAlive(pid)) {
        continue;
      }
      try {
        if (process.platform !== "win32") {
          try {
            process.kill(-pid, "SIGTERM");
          } catch {
            process.kill(pid, "SIGTERM");
          }
        } else {
          process.kill(pid, "SIGTERM");
        }
        reaped += 1;
      } catch {
        // Already exited or inaccessible
      }
    }
  } catch {
    // Corrupt children file -> just remove below
  }

  await fs.promises.rm(filePath, { force: true }).catch(() => {});
  return reaped;
}

/**
 * Typed error raised when `gaolda-daemon` cannot create or secure its runtime directory
 * or discovery credentials. Callers must fail loudly and never downgrade security.
 */
export class DaemonSecurityError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DaemonSecurityError";
  }
}

/**
 * Returns the canonical `daemon.json` path inside a runtime directory.
 */
export function getDiscoveryFilePath(runDir: string): string {
  return path.join(runDir, DISCOVERY_FILENAME);
}

/**
 * Generates a 256-bit cryptographically random Bearer token encoded as 64 hex chars.
 */
export function generateBearerToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function defaultSignalCheck(pid: number): void {
  process.kill(pid, 0);
}

/**
 * Checks whether a process ID is alive. Treats `EPERM` as alive and `ESRCH` as dead.
 */
export function isPidAlive(
  pid: number,
  signalFn: (pid: number) => void = defaultSignalCheck,
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    signalFn(pid);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EPERM") {
      return true;
    }
    if (code === "ESRCH") {
      return false;
    }
    return false;
  }
}

async function removeFileQuietly(filePath: string): Promise<void> {
  try {
    await fs.promises.rm(filePath, { force: true });
  } catch {
    // ignore cleanup failures on missing/inaccessible stale files
  }
}

/**
 * Ensures `runDir` exists as a real non-symlink directory owned by the current user
 * with `0700` permissions on POSIX. Raises `DaemonSecurityError` on any violation.
 */
export async function ensureSecureRunDir(runDir: string): Promise<void> {
  try {
    await fs.promises.mkdir(runDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    throw new DaemonSecurityError(`Failed to create daemon runtime directory "${runDir}"`, {
      cause: err,
    });
  }

  let dirStat: fs.Stats;
  try {
    dirStat = await fs.promises.lstat(runDir);
  } catch (err) {
    throw new DaemonSecurityError(`Failed to inspect daemon runtime directory "${runDir}"`, {
      cause: err,
    });
  }

  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new DaemonSecurityError(`Daemon runtime path "${runDir}" must be a real directory`);
  }

  if (process.platform !== "win32") {
    try {
      await fs.promises.chmod(runDir, 0o700);
      const verified = await fs.promises.lstat(runDir);
      if ((verified.mode & 0o777) !== 0o700) {
        throw new DaemonSecurityError(
          `Daemon runtime directory "${runDir}" has insecure permissions ${(verified.mode & 0o777).toString(8)}`,
        );
      }
      if (typeof process.getuid === "function" && verified.uid !== process.getuid()) {
        throw new DaemonSecurityError(
          `Daemon runtime directory "${runDir}" is not owned by the current user`,
        );
      }
    } catch (err) {
      if (err instanceof DaemonSecurityError) {
        throw err;
      }
      throw new DaemonSecurityError(`Failed to enforce 0700 permissions on "${runDir}"`, {
        cause: err,
      });
    }
  }
}

/**
 * Ensures `runDir` exists with `0700` permissions (on POSIX) and atomically writes
 * `daemon.json` with `0600` permissions via temp-file + rename.
 */
export async function writeDiscoveryFile(runDir: string, info: DaemonDiscovery): Promise<string> {
  const validated = DaemonDiscoverySchema.parse(info);
  await ensureSecureRunDir(runDir);

  const targetPath = getDiscoveryFilePath(runDir);
  const tmpPath = path.join(
    runDir,
    `.daemon.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );

  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(
      tmpPath,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
      0o600,
    );
    await handle.writeFile(`${JSON.stringify(validated, null, 2)}\n`, "utf8");
    if (process.platform !== "win32") {
      await handle.chmod(0o600);
    }
    await handle.sync();
    await handle.close();
    handle = null;

    await fs.promises.rename(tmpPath, targetPath);

    if (process.platform !== "win32") {
      const fileStat = await fs.promises.lstat(targetPath);
      if (fileStat.isSymbolicLink() || !fileStat.isFile() || (fileStat.mode & 0o777) !== 0o600) {
        throw new DaemonSecurityError(
          `Discovery file "${targetPath}" failed 0600 security verification`,
        );
      }
    }

    return targetPath;
  } catch (err) {
    if (handle !== null) {
      try {
        await handle.close();
      } catch {
        // ignore close failure during error unwind
      }
    }
    await removeFileQuietly(tmpPath);
    if (err instanceof DaemonSecurityError) {
      throw err;
    }
    throw new DaemonSecurityError(`Failed to write discovery file "${targetPath}"`, {
      cause: err,
    });
  }
}

async function removeFileIfUnchanged(
  filePath: string,
  expectedRaw: string,
  expectedStat: fs.Stats,
): Promise<void> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, "r");
    const currentStat = await handle.stat();
    if (currentStat.dev !== expectedStat.dev || currentStat.ino !== expectedStat.ino) {
      return;
    }
    const currentRaw = await handle.readFile("utf8");
    if (currentRaw !== expectedRaw) {
      return;
    }
    await handle.close();
    handle = null;
    await fs.promises.rm(filePath, { force: true });
  } catch {
    // file was already replaced or removed concurrently
  } finally {
    if (handle !== null) {
      try {
        await handle.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Reads and validates `daemon.json` in `runDir`. Checks BOTH PID liveness AND TCP
 * reachability so PID reuse after a crash never tricks clients into connecting to a dead
 * port. Automatically deletes stale or malformed discovery files (only if unchanged since
 * read) and returns `null` when no live daemon is present.
 */
export async function readValidDiscovery(
  runDir: string,
  checkPidAlive: (pid: number) => boolean = (pid) => isPidAlive(pid),
  checkTcpReachable: (host: string, port: number) => Promise<boolean> = (host, port) =>
    probeTcpListening(host, port),
): Promise<DaemonDiscovery | null> {
  const filePath = getDiscoveryFilePath(runDir);
  let handle: fs.promises.FileHandle | null = null;
  let initialStat: fs.Stats;
  let raw: string;
  try {
    handle = await fs.promises.open(filePath, "r");
    initialStat = await handle.stat();
    raw = await handle.readFile("utf8");
  } catch {
    return null;
  } finally {
    if (handle !== null) {
      try {
        await handle.close();
      } catch {
        // ignore close errors
      }
    }
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    await removeFileIfUnchanged(filePath, raw, initialStat);
    return null;
  }

  const parsed = DaemonDiscoverySchema.safeParse(parsedJson);
  if (!parsed.success) {
    await removeFileIfUnchanged(filePath, raw, initialStat);
    return null;
  }

  if (!checkPidAlive(parsed.data.pid)) {
    await removeFileIfUnchanged(filePath, raw, initialStat);
    return null;
  }

  const tcpAlive = await checkTcpReachable(parsed.data.host, parsed.data.port);
  if (!tcpAlive) {
    await removeFileIfUnchanged(filePath, raw, initialStat);
    return null;
  }

  return parsed.data;
}

/**
 * Removes `daemon.json` if present. When `expectedToken` is given, only removes the
 * file if its token matches so concurrent daemon restarts never erase a newer lock.
 */
export async function removeDiscoveryFile(runDir: string, expectedToken?: string): Promise<void> {
  const filePath = getDiscoveryFilePath(runDir);
  if (expectedToken !== undefined) {
    try {
      const raw = await fs.promises.readFile(filePath, "utf8");
      const parsed = DaemonDiscoverySchema.safeParse(JSON.parse(raw));
      if (parsed.success && !verifyBearerToken(parsed.data.token, expectedToken)) {
        return;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
    }
  }
  await removeFileQuietly(filePath);
}

/**
 * Extracts a Bearer token from an HTTP `Authorization` header.
 */
export function extractBearerToken(header: string | string[] | undefined): string | null {
  if (typeof header !== "string") {
    return null;
  }
  const match = /^Bearer[ \t]+([^\s]+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * Extracts a Bearer token presented via RFC 6455 `Sec-WebSocket-Protocol`
 * when BOTH `gaolda-rpc.v1` and a single unambiguous `gaolda-bearer.<token>`
 * subprotocol entry are offered by the WebSocket handshake request.
 */
export function extractWsSubprotocolBearer(header: string | string[] | undefined): string | null {
  if (header === undefined) {
    return null;
  }
  const raw = Array.isArray(header) ? header.join(",") : header;
  const protocols = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (!protocols.includes(WS_RPC_SUBPROTOCOL)) {
    return null;
  }

  const bearerEntries = protocols.filter((entry) => entry.startsWith(WS_BEARER_SUBPROTOCOL_PREFIX));
  const bearerEntry = bearerEntries[0];
  if (!bearerEntry || bearerEntries.length !== 1) {
    return null;
  }

  const token = bearerEntry.slice(WS_BEARER_SUBPROTOCOL_PREFIX.length);
  if (token.length === 0 || /\s/.test(token)) {
    return null;
  }
  return token;
}

/**
 * Compares a presented Bearer token against the expected token in constant time.
 */
export function verifyBearerToken(presented: string | null, expected: string): boolean {
  if (!presented) {
    return false;
  }
  const presentedBuf = Buffer.from(presented, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (presentedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(presentedBuf, expectedBuf);
}

function parseOriginUrl(raw: string): URL | null {
  if (!raw || raw === "null" || /\s/.test(raw) || !raw.includes("://")) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (
    url.hostname === "" ||
    url.username !== "" ||
    url.password !== "" ||
    (url.pathname !== "" && url.pathname !== "/") ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return null;
  }
  return url;
}

/**
 * Validates the HTTP `Origin` header strictly.
 * - Missing `Origin` (`undefined`) is permitted for CLI / native non-browser clients.
 * - Present `Origin` must match an entry in `allowedOrigins` by scheme + exact hostname
 *   (and port if the allowlist entry specifies one), preventing prefix-spoof attacks.
 */
export function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[],
): boolean {
  if (origin === undefined) {
    return true;
  }
  const originUrl = parseOriginUrl(origin);
  if (!originUrl) {
    return false;
  }

  for (const entry of allowedOrigins) {
    const allowedUrl = parseOriginUrl(entry);
    if (!allowedUrl) {
      continue;
    }
    if (originUrl.protocol !== allowedUrl.protocol) {
      continue;
    }
    if (originUrl.hostname !== allowedUrl.hostname) {
      continue;
    }
    if (allowedUrl.port !== "" && originUrl.port !== allowedUrl.port) {
      continue;
    }
    return true;
  }

  return false;
}
