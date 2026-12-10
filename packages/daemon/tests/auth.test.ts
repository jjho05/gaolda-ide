import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ALLOWED_ORIGINS,
  DaemonSecurityError,
  extractBearerToken,
  generateBearerToken,
  getDiscoveryFilePath,
  isOriginAllowed,
  isPidAlive,
  readValidDiscovery,
  verifyBearerToken,
  writeDiscoveryFile,
} from "../src/auth.js";
import { isMatchingEntrypointPath } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // ignore if already removed or inaccessible
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("daemon auth & discovery (Review Focus #1 & #5)", () => {
  it("generates distinct 64-hex-character (256-bit) bearer tokens", () => {
    const tokenA = generateBearerToken();
    const tokenB = generateBearerToken();
    expect(tokenA).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenB).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenA).not.toBe(tokenB);
  });

  it("enforces 0700 dir and 0600 file permissions on POSIX and leaves no temp files", async () => {
    const base = makeTempDir("gaolda-run-");
    const runDir = path.join(base, "run");
    const file = await writeDiscoveryFile(runDir, {
      pid: process.pid,
      host: "127.0.0.1",
      port: 41000,
      token: generateBearerToken(),
      startedAt: new Date().toISOString(),
      protocolVersion: "1.0",
    });

    if (process.platform !== "win32") {
      expect(fs.statSync(runDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }

    expect(fs.readdirSync(runDir)).toEqual(["daemon.json"]);
  });

  it("tightens looser existing runDir permissions to 0700 on POSIX", async () => {
    const base = makeTempDir("gaolda-loose-");
    const runDir = path.join(base, "run");
    fs.mkdirSync(runDir, { mode: 0o755 });
    if (process.platform !== "win32") {
      fs.chmodSync(runDir, 0o755);
    }

    const file = await writeDiscoveryFile(runDir, {
      pid: process.pid,
      host: "127.0.0.1",
      port: 41002,
      token: generateBearerToken(),
      startedAt: new Date().toISOString(),
      protocolVersion: "1.0",
    });

    if (process.platform !== "win32") {
      expect(fs.statSync(runDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it("fails loudly with DaemonSecurityError when runDir cannot be created or secured", async () => {
    const base = makeTempDir("gaolda-unwritable-");
    const blockerFile = path.join(base, "not-a-dir");
    fs.writeFileSync(blockerFile, "blocker");
    const blockedRunDir = path.join(blockerFile, "run");

    await expect(
      writeDiscoveryFile(blockedRunDir, {
        pid: process.pid,
        host: "127.0.0.1",
        port: 41003,
        token: generateBearerToken(),
        startedAt: new Date().toISOString(),
        protocolVersion: "1.0",
      }),
    ).rejects.toBeInstanceOf(DaemonSecurityError);

    if (
      process.platform !== "win32" &&
      typeof process.getuid === "function" &&
      process.getuid() !== 0
    ) {
      const readOnlyParent = makeTempDir("gaolda-ro-");
      fs.chmodSync(readOnlyParent, 0o500);
      await expect(
        writeDiscoveryFile(path.join(readOnlyParent, "run"), {
          pid: process.pid,
          host: "127.0.0.1",
          port: 41004,
          token: generateBearerToken(),
          startedAt: new Date().toISOString(),
          protocolVersion: "1.0",
        }),
      ).rejects.toBeInstanceOf(DaemonSecurityError);
    }
  });

  it("detects dead PID in stale daemon.json, removes it, and returns null", async () => {
    const runDir = makeTempDir("gaolda-stale-");
    const file = await writeDiscoveryFile(runDir, {
      pid: 999999,
      host: "127.0.0.1",
      port: 41001,
      token: generateBearerToken(),
      startedAt: new Date().toISOString(),
      protocolVersion: "1.0",
    });

    const res = await readValidDiscovery(runDir, () => false);
    expect(res).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("does not delete a newly replaced daemon.json during concurrent readValidDiscovery", async () => {
    const runDir = makeTempDir("gaolda-race-");
    const oldToken = generateBearerToken();
    const newToken = generateBearerToken();
    const file = await writeDiscoveryFile(runDir, {
      pid: 999999,
      host: "127.0.0.1",
      port: 41001,
      token: oldToken,
      startedAt: new Date().toISOString(),
      protocolVersion: "1.0",
    });

    const res = await readValidDiscovery(runDir, () => {
      // Simulate concurrent Process B atomically replacing stale daemon.json before unlink
      const tmp = path.join(runDir, ".concurrent-new.tmp");
      fs.writeFileSync(
        tmp,
        JSON.stringify({
          pid: process.pid,
          host: "127.0.0.1",
          port: 41099,
          token: newToken,
          startedAt: new Date().toISOString(),
          protocolVersion: "1.0",
        }),
        { mode: 0o600 },
      );
      fs.renameSync(tmp, file);
      return false;
    });

    expect(res).toBeNull();
    expect(fs.existsSync(file)).toBe(true);
    const preserved = JSON.parse(fs.readFileSync(file, "utf8")) as { token: string; pid: number };
    expect(preserved.token).toBe(newToken);
    expect(preserved.pid).toBe(process.pid);
  });

  it("cleans up corrupt or schema-invalid daemon.json and returns null", async () => {
    const runDir = makeTempDir("gaolda-corrupt-");
    const file = path.join(runDir, "daemon.json");

    fs.writeFileSync(file, "{not-valid-json");
    expect(await readValidDiscovery(runDir)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);

    fs.writeFileSync(
      file,
      JSON.stringify({
        pid: process.pid,
        host: "127.0.0.1",
        port: 41005,
        token: "too-short",
        startedAt: new Date().toISOString(),
        protocolVersion: "1.0",
      }),
    );
    expect(await readValidDiscovery(runDir)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("returns valid discovery when PID is alive and TCP port is listening, rejects PID reuse on dead port, and treats EPERM as alive", async () => {
    const runDir = makeTempDir("gaolda-live-");
    const listener = net.createServer();
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", () => resolve()));
    const addr = listener.address();
    const listeningPort = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const expected = {
        pid: process.pid,
        host: "127.0.0.1",
        port: listeningPort,
        token: generateBearerToken(),
        startedAt: new Date().toISOString(),
        protocolVersion: "1.0",
      };
      await writeDiscoveryFile(runDir, expected);

      const res = await readValidDiscovery(runDir);
      expect(res).toEqual(expected);
    } finally {
      await new Promise<void>((resolve) => listener.close(() => resolve()));
    }

    // PID is still alive (process.pid) but TCP listener is now closed -> PID reuse defeated & stale file removed
    const afterClose = await readValidDiscovery(runDir);
    expect(afterClose).toBeNull();
    expect(fs.existsSync(getDiscoveryFilePath(runDir))).toBe(false);

    expect(isPidAlive(process.pid)).toBe(true);
    expect(
      isPidAlive(42, () => {
        const err = new Error("EPERM") as NodeJS.ErrnoException;
        err.code = "EPERM";
        throw err;
      }),
    ).toBe(true);
    expect(
      isPidAlive(42, () => {
        const err = new Error("ESRCH") as NodeJS.ErrnoException;
        err.code = "ESRCH";
        throw err;
      }),
    ).toBe(false);
  });

  it("validates Origins strictly (Review Focus #2) without matching spoofs", () => {
    expect(DEFAULT_ALLOWED_ORIGINS).toEqual([
      "tauri://localhost",
      "https://tauri.localhost",
      "http://tauri.localhost",
      "http://localhost",
      "http://127.0.0.1",
    ]);

    // Missing Origin allowed for CLI / native clients
    expect(isOriginAllowed(undefined, DEFAULT_ALLOWED_ORIGINS)).toBe(true);

    // Allowed exact and port variants
    expect(isOriginAllowed("http://localhost", DEFAULT_ALLOWED_ORIGINS)).toBe(true);
    expect(isOriginAllowed("http://localhost:5173", DEFAULT_ALLOWED_ORIGINS)).toBe(true);
    expect(isOriginAllowed("http://127.0.0.1", DEFAULT_ALLOWED_ORIGINS)).toBe(true);
    expect(isOriginAllowed("http://127.0.0.1:1420", DEFAULT_ALLOWED_ORIGINS)).toBe(true);
    expect(isOriginAllowed("tauri://localhost", DEFAULT_ALLOWED_ORIGINS)).toBe(true);
    expect(isOriginAllowed("tauri://localhost:1420", DEFAULT_ALLOWED_ORIGINS)).toBe(true);
    expect(isOriginAllowed("https://tauri.localhost", ["https://tauri.localhost"])).toBe(true);
    expect(isOriginAllowed("https://tauri.localhost:8443", ["https://tauri.localhost"])).toBe(true);

    // Spoofs, opaque/null origins, wrong schemes, path/userinfo tricks MUST be rejected
    expect(isOriginAllowed("", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("null", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("http://localhost.evil.com", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("http://localhost.evil.com:5173", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("http://127.0.0.1.evil.com", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("tauri://localhost.evil.com", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("https://tauri.localhost.evil.com", ["https://tauri.localhost"])).toBe(
      false,
    );
    expect(isOriginAllowed("https://evil.example", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("https://localhost", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("http://localhost@evil.com", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("http://localhost/evil", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("tauri:localhost", DEFAULT_ALLOWED_ORIGINS)).toBe(false);
    expect(isOriginAllowed("http://localhost:9999", ["http://localhost:1420"])).toBe(false);
  });

  it("extracts and verifies Bearer tokens in constant time without throwing on length mismatch", () => {
    const token = generateBearerToken();
    expect(extractBearerToken(`Bearer ${token}`)).toBe(token);
    expect(extractBearerToken("Basic abc123")).toBeNull();
    expect(extractBearerToken("Bearer ")).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();

    expect(verifyBearerToken(token, token)).toBe(true);
    expect(verifyBearerToken("short", token)).toBe(false);
    expect(verifyBearerToken("0".repeat(64), token)).toBe(false);
    expect(verifyBearerToken(null, token)).toBe(false);
  });

  it("matches Windows verbatim UNC entrypoint paths (\\\\?\\) returned by Tauri resource_dir()", () => {
    expect(
      isMatchingEntrypointPath(
        "\\\\?\\C:\\Users\\Hp\\AppData\\Local\\Gaolda IDE\\resources\\daemon\\dist\\index.js",
        "c:\\Users\\Hp\\AppData\\Local\\Gaolda IDE\\resources\\daemon\\dist\\index.js",
        "win32",
      ),
    ).toBe(true);
    expect(
      isMatchingEntrypointPath(
        "\\\\?\\UNC\\server\\share\\daemon\\dist\\index.js",
        "\\\\server\\share\\daemon\\dist\\index.js",
        "win32",
      ),
    ).toBe(true);
    expect(isMatchingEntrypointPath("/opt/gaolda/index.js", "/opt/gaolda/other.js", "linux")).toBe(
      false,
    );
  });
});
