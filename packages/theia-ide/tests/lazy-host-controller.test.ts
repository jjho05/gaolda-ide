import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { IdeHostStatusSchema } from "@gaolda/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type IdeHostProcess, LazyIdeHostController } from "../src/lazy-host-controller.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

async function waitForFileContent(filePath: string, timeoutMs = 3000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, "utf8").trim();
      if (content.length > 0) {
        return content;
      }
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for file "${filePath}"`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("LazyIdeHostController (Review Focus #4)", () => {
  it("deduplicates concurrent ensureRunning calls and cleans up child if hibernated mid-boot", async () => {
    let resolveBoot!: () => void;
    const kill = vi.fn();
    const spawnFn = vi.fn(
      (): IdeHostProcess => ({
        pid: 5555,
        port: 49200,
        ready: new Promise<void>((r) => {
          resolveBoot = r;
        }),
        kill,
      }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const p1 = ctrl.ensureRunning("/tmp/repo-a");
    const p2 = ctrl.ensureRunning("/tmp/repo-a");
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("booting");
    expect(ctrl.status().workspacePath).toBe("/tmp/repo-a");

    // User switches back to Modo App mid-boot
    const hib = ctrl.hibernate();
    resolveBoot();
    await hib;
    await Promise.allSettled([p1, p2]);

    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status()).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
  });

  it("invalidates async spawnHost mid-boot on hibernate() without leaking zombies", async () => {
    let resolveSpawn!: (proc: IdeHostProcess) => void;
    const kill = vi.fn();
    const spawnFn = vi.fn(
      () =>
        new Promise<IdeHostProcess>((r) => {
          resolveSpawn = r;
        }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const bootPromise = ctrl.ensureRunning("/tmp/repo-async");
    expect(ctrl.status().state).toBe("booting");

    const hibPromise = ctrl.hibernate();
    resolveSpawn({
      pid: 6666,
      port: 49201,
      ready: Promise.resolve(),
      kill,
    });

    await hibPromise;
    const settledStatus = await bootPromise;
    expect(settledStatus).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("hibernated");
  });

  it("returns ready status idempotently for the same workspace and validates IdeHostStatusSchema", async () => {
    const kill = vi.fn();
    const spawnFn = vi.fn(
      (): IdeHostProcess => ({
        pid: 7777,
        port: 49202,
        ready: Promise.resolve(),
        kill,
      }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const status1 = await ctrl.ensureRunning("/tmp/repo-a");
    const status2 = await ctrl.ensureRunning("/tmp/repo-a");

    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(status1).toEqual({
      state: "ready",
      url: "http://127.0.0.1:49202",
      workspacePath: "/tmp/repo-a",
      pid: 7777,
    });
    expect(status2).toEqual(status1);
    expect(() => IdeHostStatusSchema.parse(ctrl.status())).not.toThrow();
  });

  it("retargets workspace cleanly via retargetWorkspace and ensureRunning(otherWorkspace)", async () => {
    const kills: number[] = [];
    let nextPort = 49300;
    let nextPid = 8000;
    const spawnFn = vi.fn((_ws: string): IdeHostProcess => {
      const pid = ++nextPid;
      const port = ++nextPort;
      return {
        pid,
        port,
        ready: Promise.resolve(),
        kill: () => {
          kills.push(pid);
        },
      };
    });

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const s1 = await ctrl.ensureRunning("/tmp/repo-a");
    expect(s1.workspacePath).toBe("/tmp/repo-a");
    expect(s1.pid).toBe(8001);

    const s2 = await ctrl.retargetWorkspace("/tmp/repo-b");
    expect(kills).toEqual([8001]);
    expect(s2).toEqual({
      state: "ready",
      url: "http://127.0.0.1:49302",
      workspacePath: "/tmp/repo-b",
      pid: 8002,
    });

    const s3 = await ctrl.ensureRunning("/tmp/repo-c");
    expect(kills).toEqual([8001, 8002]);
    expect(s3.workspacePath).toBe("/tmp/repo-c");
    expect(s3.pid).toBe(8003);

    await ctrl.hibernate();
    expect(kills).toEqual([8001, 8002, 8003]);
    expect(ctrl.status().state).toBe("hibernated");
  });

  it("recovers cleanly to hibernated when spawnHost or ready fails, allowing retries", async () => {
    const kill = vi.fn();
    let attempt = 0;
    const spawnFn = vi.fn((): IdeHostProcess => {
      attempt++;
      if (attempt === 1) {
        throw new Error("spawn EACCES");
      }
      if (attempt === 2) {
        return {
          pid: 9002,
          port: 49402,
          ready: Promise.reject(new Error("readiness probe timed out")),
          kill,
        };
      }
      return {
        pid: 9003,
        port: 49403,
        ready: Promise.resolve(),
        kill,
      };
    });

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });

    await expect(ctrl.ensureRunning("/tmp/repo-err")).rejects.toThrow(/spawn EACCES/);
    expect(ctrl.status().state).toBe("hibernated");

    await expect(ctrl.ensureRunning("/tmp/repo-err")).rejects.toThrow(/readiness probe timed out/);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("hibernated");

    const ok = await ctrl.ensureRunning("/tmp/repo-err");
    expect(ok.state).toBe("ready");
    expect(ok.pid).toBe(9003);
  });

  it("transitions back to hibernated on unexpected child exit and rejects blank workspacePath", async () => {
    let exitListener: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
    const ctrl = new LazyIdeHostController({
      spawnHost: () => ({
        pid: 9100,
        port: 49500,
        ready: Promise.resolve(),
        kill: vi.fn(),
        onExit: (cb) => {
          exitListener = cb;
        },
      }),
    });

    await expect(ctrl.ensureRunning("   ")).rejects.toThrow();

    const ready = await ctrl.ensureRunning("/tmp/repo-watch");
    expect(ready.state).toBe("ready");

    exitListener?.(1, null);
    expect(ctrl.status()).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
  });

  it("handles retarget -> hibernate -> ensureRunning(sameWorkspace) mid-stop without attaching to cancelled retarget", async () => {
    let resolveKillA!: () => void;
    let count = 0;
    const spawnFn = vi.fn((_ws: string): IdeHostProcess => {
      const idx = ++count;
      return {
        pid: 9200 + idx,
        port: 49600 + idx,
        ready: Promise.resolve(),
        kill:
          idx === 1
            ? () =>
                new Promise<void>((r) => {
                  resolveKillA = r;
                })
            : vi.fn(),
      };
    });

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    await ctrl.ensureRunning("/tmp/repo-a");

    const pB1 = ctrl.ensureRunning("/tmp/repo-b");
    const hib = ctrl.hibernate();
    const pB2 = ctrl.ensureRunning("/tmp/repo-b");

    resolveKillA();
    await hib;
    const [res1, res2] = await Promise.all([pB1, pB2]);

    expect(res1.state).toBe("hibernated");
    expect(res2.state).toBe("ready");
    expect(res2.workspacePath).toBe("/tmp/repo-b");
    expect(spawnFn).toHaveBeenCalledTimes(2);
  });

  it("normalizes equivalent POSIX, Windows, and relative workspacePath inputs without duplicate spawns", async () => {
    const spawnFn = vi.fn(
      (): IdeHostProcess => ({
        pid: 9300,
        port: 49700,
        ready: Promise.resolve(),
        kill: vi.fn(),
      }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const s1 = await ctrl.ensureRunning("/tmp/repo-norm/");
    const s2 = await ctrl.ensureRunning("/tmp/repo-norm");
    expect(s1.workspacePath).toBe("/tmp/repo-norm");
    expect(s2).toEqual(s1);
    expect(spawnFn).toHaveBeenCalledTimes(1);

    const w1 = await ctrl.ensureRunning("C:\\Users\\José\\Repo\\");
    const w2 = await ctrl.ensureRunning("C:/Users/José/Repo");
    expect(w1.workspacePath).toBe("C:/Users/José/Repo");
    expect(w2).toEqual(w1);
    expect(spawnFn).toHaveBeenCalledTimes(2);

    const rel = await ctrl.ensureRunning("./relative-ws/");
    expect(rel.workspacePath).toBe(path.resolve("./relative-ws").replaceAll("\\", "/"));
    expect(spawnFn).toHaveBeenCalledTimes(3);

    const dotDot = await ctrl.ensureRunning("/tmp/a/../repo-norm/");
    expect(dotDot.workspacePath).toBe("/tmp/repo-norm");
    const directNorm = await ctrl.ensureRunning("/tmp/repo-norm");
    expect(directNorm).toEqual(dotDot);
    expect(spawnFn).toHaveBeenCalledTimes(4);
  });
});

describe("LazyIdeHostController default spawnHost integration", () => {
  it("allocates ephemeral port, probes HTTP readiness, and terminates parent + grandchild tree on hibernate()", async () => {
    const dir = makeTempDir("gaolda-spawn-ok-");
    const workspaceDir = makeTempDir("gaolda-ws-ok-");
    const grandchildPidFile = path.join(dir, "grandchild.pid");
    const backendScript = path.join(dir, "mock-theia.mjs");

    fs.writeFileSync(
      backendScript,
      `
import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";

const portArg = process.argv.find((a) => a.startsWith("--port="));
const port = Number(portArg.slice("--port=".length));
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
fs.writeFileSync(${JSON.stringify(grandchildPidFile)}, String(child.pid));

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("ok");
});
server.listen(port, "127.0.0.1");
`,
    );

    const ctrl = new LazyIdeHostController({
      backendEntrypoint: backendScript,
      bootTimeoutMs: 5_000,
    });

    try {
      const status = await ctrl.ensureRunning(workspaceDir);
      expect(status.state).toBe("ready");
      expect(status.pid).toBeGreaterThan(0);
      expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?gaolda_embed=[0-9a-f]{64}$/);

      const res = await fetch(status.url ?? "");
      expect(res.status).toBe(200);

      const grandchildPid = Number(await waitForFileContent(grandchildPidFile));
      expect(grandchildPid).toBeGreaterThan(0);
      expect(isPidAlive(status.pid ?? 0)).toBe(true);
      expect(isPidAlive(grandchildPid)).toBe(true);

      await ctrl.hibernate();
      expect(ctrl.status().state).toBe("hibernated");
      expect(isPidAlive(status.pid ?? 0)).toBe(false);
      expect(isPidAlive(grandchildPid)).toBe(false);
    } finally {
      await ctrl.hibernate();
    }
  });

  it("escalates to SIGKILL and kills SIGTERM-ignoring parent + grandchild process tree cleanly", async () => {
    const dir = makeTempDir("gaolda-spawn-sigkill-");
    const workspaceDir = makeTempDir("gaolda-ws-sigkill-");
    const grandchildPidFile = path.join(dir, "grandchild.pid");
    const backendScript = path.join(dir, "stubborn-theia.mjs");

    fs.writeFileSync(
      backendScript,
      `
import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";

process.on("SIGTERM", () => {});
const portArg = process.argv.find((a) => a.startsWith("--port="));
const port = Number(portArg.slice("--port=".length));
const child = spawn(
  process.execPath,
  ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
  { stdio: "ignore" },
);
fs.writeFileSync(${JSON.stringify(grandchildPidFile)}, String(child.pid));

const server = http.createServer((_req, res) => {
  res.writeHead(200);
  res.end("ok");
});
server.listen(port, "127.0.0.1");
`,
    );

    const ctrl = new LazyIdeHostController({
      backendEntrypoint: backendScript,
      bootTimeoutMs: 5_000,
      stopGraceMs: 120,
    });

    try {
      const status = await ctrl.ensureRunning(workspaceDir);
      const grandchildPid = Number(await waitForFileContent(grandchildPidFile));
      expect(isPidAlive(status.pid ?? 0)).toBe(true);
      expect(isPidAlive(grandchildPid)).toBe(true);

      await ctrl.hibernate();
      expect(ctrl.status().state).toBe("hibernated");
      expect(isPidAlive(status.pid ?? 0)).toBe(false);
      expect(isPidAlive(grandchildPid)).toBe(false);
    } finally {
      await ctrl.hibernate();
    }
  });

  it("fails fast on missing backend bundle and on spawn error without 1500ms stall", async () => {
    const dir = makeTempDir("gaolda-spawn-fail-");
    const workspaceDir = makeTempDir("gaolda-ws-fail-");
    const missingBundle = path.join(dir, "missing-main.js");

    const ctrlMissing = new LazyIdeHostController({ backendEntrypoint: missingBundle });
    await expect(ctrlMissing.ensureRunning(workspaceDir)).rejects.toThrow(/not found/i);
    expect(ctrlMissing.status().state).toBe("hibernated");

    const existingEntrypoint = path.join(dir, "dummy.js");
    fs.writeFileSync(existingEntrypoint, "console.log('hi');\n");
    const ctrlBadExec = new LazyIdeHostController({
      backendEntrypoint: existingEntrypoint,
      nodeExecutable: path.join(dir, "nonexistent-node-bin"),
      stopGraceMs: 1_500,
    });

    const t0 = Date.now();
    await expect(ctrlBadExec.ensureRunning(workspaceDir)).rejects.toThrow();
    const elapsedMs = Date.now() - t0;
    expect(elapsedMs).toBeLessThan(800);
    expect(ctrlBadExec.status().state).toBe("hibernated");
  });

  it("forwards optional locale to spawnHost and sets GAOLDA_LOCALE without passing unsupported --locale CLI flag", async () => {
    const spawnFn = vi.fn(
      (_ws: string, _opts?: { locale?: "es" | "en" }): IdeHostProcess => ({
        pid: 9400,
        port: 49800,
        ready: Promise.resolve(),
        kill: vi.fn(),
      }),
    );

    const customCtrl = new LazyIdeHostController({ spawnHost: spawnFn });
    await customCtrl.ensureRunning("/tmp/repo-en", { locale: "en" });
    expect(spawnFn).toHaveBeenCalledWith("/tmp/repo-en", { locale: "en" });

    await customCtrl.retargetWorkspace("/tmp/repo-es", { locale: "es" });
    expect(spawnFn).toHaveBeenCalledWith("/tmp/repo-es", { locale: "es" });

    const dir = makeTempDir("gaolda-spawn-locale-");
    const workspaceDir = makeTempDir("gaolda-ws-locale-");
    const envDumpPath = path.join(dir, "child-env.json");
    const backendScript = path.join(dir, "locale-theia.mjs");

    fs.writeFileSync(
      backendScript,
      `
import http from "node:http";
import fs from "node:fs";

const portArg = process.argv.find((a) => a.startsWith("--port="));
const port = Number(portArg.slice("--port=".length));
fs.writeFileSync(
  ${JSON.stringify(envDumpPath)},
  JSON.stringify({
    locale: process.env.GAOLDA_LOCALE ?? null,
    theme: process.env.GAOLDA_THEME ?? null,
    argv: process.argv.slice(2),
  }),
);

const server = http.createServer((_req, res) => {
  res.writeHead(200);
  res.end("ok");
});
server.listen(port, "127.0.0.1");
`,
    );

    const ctrl = new LazyIdeHostController({
      backendEntrypoint: backendScript,
      bootTimeoutMs: 5_000,
    });

    try {
      await ctrl.ensureRunning(workspaceDir, { locale: "en" });
      const dumpEn = JSON.parse(await waitForFileContent(envDumpPath)) as {
        locale: string | null;
        theme: string | null;
        argv: string[];
      };
      expect(dumpEn.locale).toBe("en");
      expect(dumpEn.theme).toBe("Gaolda Dark");
      expect(dumpEn.argv.some((a) => a.startsWith("--locale"))).toBe(false);

      await ctrl.hibernate();
      fs.rmSync(envDumpPath, { force: true });

      await ctrl.ensureRunning(workspaceDir);
      const dumpDefault = JSON.parse(await waitForFileContent(envDumpPath)) as {
        locale: string | null;
        argv: string[];
      };
      expect(dumpDefault.locale).toBe("es");
      expect(dumpDefault.argv.some((a) => a.startsWith("--locale"))).toBe(false);
    } finally {
      await ctrl.hibernate();
    }
  });

  it("bridges Theia SameSite=Strict connection-token cookie across HTTP and WebSocket for cross-site WebView iframes while rejecting evil origins", async () => {
    const dir = makeTempDir("gaolda-spawn-cookie-bridge-");
    const workspaceDir = makeTempDir("gaolda-ws-cookie-bridge-");
    const backendScript = path.join(dir, "cookie-theia.mjs");

    fs.writeFileSync(
      backendScript,
      `
import http from "node:http";
import crypto from "node:crypto";

const portArg = process.argv.find((a) => a.startsWith("--port="));
const port = Number(portArg.slice("--port=".length));
const TOKEN = "tok-samesite-strict-secret";

function hasValidCookie(req) {
  return String(req.headers.cookie || "").includes("theia-connection-token=" + TOKEN);
}

const server = http.createServer((req, res) => {
  if (req.url === "/") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": "theia-connection-token=" + TOKEN + "; Path=/; HttpOnly; SameSite=Strict",
    });
    res.end("<html><body>theia</body></html>");
    return;
  }
  if (req.url?.startsWith("/socket.io/")) {
    if (!hasValidCookie(req)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 4, message: "Forbidden" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, origin: req.headers.origin ?? null }));
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

server.on("upgrade", (req, socket) => {
  if (!hasValidCookie(req) || req.headers.origin !== "http://127.0.0.1:" + port) {
    socket.write("HTTP/1.1 403 Forbidden\\r\\nConnection: close\\r\\n\\r\\n");
    socket.destroy();
    return;
  }
  const key = req.headers["sec-websocket-key"] || "";
  const accept = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\\r\\n" +
      "Upgrade: websocket\\r\\n" +
      "Connection: Upgrade\\r\\n" +
      "Sec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n",
  );
});

server.listen(port, "127.0.0.1");
`,
    );

    const ctrl = new LazyIdeHostController({
      backendEntrypoint: backendScript,
      bootTimeoutMs: 5_000,
    });

    try {
      const status = await ctrl.ensureRunning(workspaceDir);
      expect(status.state).toBe("ready");
      expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?gaolda_embed=[0-9a-f]{64}$/);
      const fullBridgeUrl = new URL(status.url ?? "");
      const bridgeOrigin = fullBridgeUrl.origin;
      const embedSecret = fullBridgeUrl.searchParams.get("gaolda_embed") ?? "";
      expect(embedSecret.length).toBe(64);

      // P0-1 / Chaos C15: Unauthenticated request WITHOUT Origin or embedSecret MUST fail with 403
      const unauthHtml = await fetch(`${bridgeOrigin}/`);
      expect(unauthHtml.status).toBe(403);
      const unauthSocketIo = await fetch(`${bridgeOrigin}/socket.io/?EIO=4&transport=polling`);
      expect(unauthSocketIo.status).toBe(403);

      // Authenticated HTML page receives frame-ancestors CSP, bootstrap script, and strips SameSite=Strict token cookie
      const htmlRes = await fetch(fullBridgeUrl.toString());
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get("content-security-policy")).toContain("tauri://localhost");
      expect(htmlRes.headers.get("set-cookie") ?? "").not.toContain("theia-connection-token");
      const htmlBody = await htmlRes.text();
      expect(htmlBody).toContain("__gaolda_theia_embed");

      // Socket.IO polling WITHOUT any client cookie (simulating WKWebView third-party iframe) succeeds with x-gaolda-embed
      const pollRes = await fetch(`${bridgeOrigin}/socket.io/?EIO=4&transport=polling`, {
        headers: { Origin: bridgeOrigin, "x-gaolda-embed": embedSecret },
      });
      expect(pollRes.status).toBe(200);
      const pollBody = (await pollRes.json()) as { ok: boolean };
      expect(pollBody.ok).toBe(true);

      // External evil origin is rejected with 403 even with valid secret
      const evilRes = await fetch(`${bridgeOrigin}/socket.io/?EIO=4&transport=polling`, {
        headers: { Origin: "https://evil.example", "x-gaolda-embed": embedSecret },
      });
      expect(evilRes.status).toBe(403);

      // WebSocket upgrade WITHOUT embedSecret (even with no Origin) is rejected with 403
      const { default: httpMod } = await import("node:http");
      const { default: cryptoMod } = await import("node:crypto");
      const requestWsUpgrade = (wsPath: string, extraHeaders: Record<string, string> = {}) =>
        new Promise<number>((resolve, reject) => {
          const req = httpMod.request({
            host: fullBridgeUrl.hostname,
            port: Number(fullBridgeUrl.port),
            path: wsPath,
            headers: {
              Connection: "Upgrade",
              Upgrade: "websocket",
              "Sec-WebSocket-Version": "13",
              "Sec-WebSocket-Key": cryptoMod.randomBytes(16).toString("base64"),
              ...extraHeaders,
            },
          });
          req.on("upgrade", (_res, sock) => {
            sock.destroy();
            resolve(101);
          });
          req.on("response", (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          });
          req.on("error", reject);
          req.end();
        });

      const unauthUpgradeStatus = await requestWsUpgrade("/socket.io/?EIO=4&transport=websocket");
      expect(unauthUpgradeStatus).toBe(403);

      // WebSocket upgrade WITHOUT any client cookie succeeds when embedSecret + Origin match bridge
      const upgradeStatus = await requestWsUpgrade(
        `/socket.io/?EIO=4&transport=websocket&gaolda_embed=${embedSecret}`,
        { Origin: bridgeOrigin },
      );
      expect(upgradeStatus).toBe(101);
    } finally {
      await ctrl.hibernate();
    }
  });

  it("enforces offlineMode, extraPluginDirs, maxOldSpaceMb, and EADDRINUSE retry in LazyIdeHostController", async () => {
    const dir = makeTempDir("gaolda-spawn-offline-");
    const workspaceDir = makeTempDir("gaolda-ws-offline-");
    const userPluginsDir = makeTempDir("gaolda-user-plugins-");
    const envDumpPath = path.join(dir, "offline-env.json");
    const backendScript = path.join(dir, "offline-theia.mjs");

    fs.writeFileSync(
      backendScript,
      `
import http from "node:http";
import fs from "node:fs";
const portArg = process.argv.find((a) => a.startsWith("--port="));
const port = Number(portArg.slice("--port=".length));
fs.writeFileSync(
  ${JSON.stringify(envDumpPath)},
  JSON.stringify({
    vsx: process.env.VSX_REGISTRY_URL ?? null,
    offline: process.env.GAOLDA_OFFLINE_MODE ?? null,
    argv: process.argv.slice(2),
    execArgv: process.execArgv,
  }),
);
http.createServer((_req, res) => { res.writeHead(200); res.end("ok"); }).listen(port, "127.0.0.1");
`,
    );

    const ctrl = new LazyIdeHostController({
      backendEntrypoint: backendScript,
      extraPluginDirs: [userPluginsDir],
      bootTimeoutMs: 5_000,
    });
    try {
      await ctrl.ensureRunning(workspaceDir, { offlineMode: true, maxOldSpaceMb: 768 });
      const dump = JSON.parse(await waitForFileContent(envDumpPath)) as {
        vsx: string | null;
        offline: string | null;
        argv: string[];
        execArgv: string[];
      };
      expect(dump.vsx).toBeNull();
      expect(dump.offline).toBe("1");
      expect(dump.argv.some((a) => a.includes("--ovsx-router-config"))).toBe(false);
      expect(dump.argv.some((a) => a.startsWith("--plugins=") && a.includes(userPluginsDir))).toBe(
        true,
      );
      expect(dump.execArgv.some((a) => a.includes("--max-old-space-size=768"))).toBe(true);
    } finally {
      await ctrl.hibernate();
    }

    // EADDRINUSE retry succeeds on second attempt
    let attempts = 0;
    const retryCtrl = new LazyIdeHostController({
      spawnHost: () => {
        attempts++;
        if (attempts === 1) {
          return {
            pid: 9901,
            port: 49901,
            ready: Promise.reject(new Error("listen EADDRINUSE: address already in use 127.0.0.1")),
            kill: vi.fn(),
          };
        }
        return {
          pid: 9902,
          port: 49902,
          ready: Promise.resolve(),
          kill: vi.fn(),
        };
      },
    });
    const status = await retryCtrl.ensureRunning("/tmp/retry-repo");
    expect(attempts).toBe(2);
    expect(status.state).toBe("ready");
    expect(status.pid).toBe(9902);
    await retryCtrl.hibernate();
  });
});

describe("Gaolda Theia package config & P2 Neutral Graphite Dark theme (Paso 0.1)", () => {
  it("configures flat Gaolda Dark defaultTheme, @theia/preferences, @theia/keymaps, and disabled telemetry/trust", () => {
    const pkgPath = path.resolve(import.meta.dirname, "..", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      dependencies: Record<string, string>;
      theia: {
        frontend: {
          config: {
            defaultTheme: unknown;
            preferences: Record<string, unknown>;
          };
        };
      };
    };

    expect(pkg.dependencies["@theia/preferences"]).toBe("1.77.0");
    expect(pkg.dependencies["@theia/keymaps"]).toBe("1.77.0");
    expect(pkg.theia.frontend.config.defaultTheme).toBe("Gaolda Dark");
    expect(pkg.theia.frontend.config.preferences["telemetry.telemetryLevel"]).toBe("off");
    expect(pkg.theia.frontend.config.preferences["workbench.colorTheme"]).toBe("Gaolda Dark");
    expect(pkg.theia.frontend.config.preferences["security.workspace.trust.enabled"]).toBe(false);
    expect(pkg.theia.frontend.config.preferences["files.autoSave"]).toBe("off");
  });

  it("uses P2 Grafito Puro + Azul Hielo palette in gaolda-dark-color-theme.json with zero legacy green chrome", () => {
    const themePath = path.resolve(
      import.meta.dirname,
      "..",
      "src",
      "gaolda-theme",
      "gaolda-dark-color-theme.json",
    );
    const raw = fs.readFileSync(themePath, "utf8");
    const theme = JSON.parse(raw) as {
      name: string;
      type: string;
      colors: Record<string, string>;
      tokenColors: Array<{ scope: string[]; settings: { foreground?: string } }>;
    };

    expect(theme.name).toBe("Gaolda Dark");
    expect(theme.type).toBe("dark");
    expect(theme.colors["editor.background"]).toBe("#0E1014");
    expect(theme.colors["titleBar.activeBackground"]).toBe("#14171D");
    expect(theme.colors["activityBar.background"]).toBe("#14171D");
    expect(theme.colors["sideBar.background"]).toBe("#14171D");
    expect(theme.colors["panel.background"]).toBe("#14171D");
    expect(theme.colors["statusBar.background"]).toBe("#14171D");
    expect(theme.colors["tab.inactiveBackground"]).toBe("#14171D");
    expect(theme.colors["input.background"]).toBe("#111318");
    expect(theme.colors["dropdown.background"]).toBe("#111318");
    expect(theme.colors.focusBorder).toBe("#38BDF8");
    expect(theme.colors["tab.activeBorderTop"]).toBe("#38BDF8");
    expect(theme.colors["activityBar.activeBorder"]).toBe("#38BDF8");
    expect(theme.colors["button.background"]).toBe("#0284C7");
    expect(theme.colors["button.foreground"]).toBe("#FFFFFF");
    expect(theme.colors["badge.background"]).toBe("#0284C7");
    expect(theme.colors["badge.foreground"]).toBe("#FFFFFF");
    expect(theme.colors.foreground).toBe("#ECEEF2");
    expect(theme.colors.descriptionForeground).toBe("#939AA8");

    for (const legacyGreen of ["#091212", "#0f1a1a", "#152524", "#1f3332", "#0f766e", "#10b981"]) {
      expect(raw.toLowerCase()).not.toContain(legacyGreen);
    }
  });

  it("supports extension Webviews and hostedPlugin icons safely through loopback auth bridge", async () => {
    const { default: httpMod } = await import("node:http");
    const { startLoopbackAuthBridge } = await import("../src/loopback-auth-bridge.js");

    const fakeTheia = httpMod.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/webview/index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<html><head></head><body><script src='main.js'></script></body></html>");
        return;
      }
      if (url.pathname === "/webview/fake.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<html><head><title>Fake</title></head><body></body></html>");
        return;
      }
      if (
        url.pathname === "/webview/main.js" ||
        url.pathname === "/webview/host.js" ||
        url.pathname === "/webview/service-worker.js"
      ) {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end("// webview static");
        return;
      }
      if (url.pathname === "/hostedPlugin/google_antigravity/img/logo.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        res.end("<svg></svg>");
        return;
      }
      if (url.pathname === "/hostedPlugin/google_antigravity/extension.js") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end("// sensitive");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
    });

    await new Promise<void>((resolve) => fakeTheia.listen(0, "127.0.0.1", () => resolve()));
    const addr = fakeTheia.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Expected numeric port");
    }

    const bridge = await startLoopbackAuthBridge({ targetPort: addr.port });
    try {
      const origin = `http://127.0.0.1:${bridge.port}`;

      // /webview/index.html & /webview/fake.html remain protected without embedSecret
      expect((await fetch(`${origin}/webview/index.html?id=w1`)).status).toBe(403);
      expect((await fetch(`${origin}/webview/fake.html?id=w1`)).status).toBe(403);

      // /webview/index.html WITH embedSecret injects iframe + window.open bootstrap
      const wvIndexRes = await fetch(
        `${origin}/webview/index.html?id=w1&gaolda_embed=${bridge.embedSecret}`,
      );
      expect(wvIndexRes.status).toBe(200);
      const wvIndexHtml = await wvIndexRes.text();
      expect(wvIndexHtml).toContain("HTMLIFrameElement");
      expect(wvIndexHtml).toContain("gaolda:open-external");
      // WKWebView drops third-party cookies, so the relay request must carry the embed
      // secret as a header instead of relying on the bridge cookie.
      expect(wvIndexHtml).toContain('"x-gaolda-embed":secret');
      // Late iframe.src assignments (e.g. Antigravity serverChanged) must stay on the relay,
      // otherwise the hub HTML is embedded directly and its frame-ancestors blocks tauri://.
      expect(wvIndexHtml).toContain("__gaoldaRelayGuard");
      expect(wvIndexHtml).toContain("gaolda:relay-origin");

      // /webview/fake.html WITH embedSecret passes cleanly WITHOUT injecting script into extension sandbox
      const wvFakeRes = await fetch(
        `${origin}/webview/fake.html?id=w1&gaolda_embed=${bridge.embedSecret}`,
      );
      expect(wvFakeRes.status).toBe(200);
      const wvFakeHtml = await wvFakeRes.text();
      expect(wvFakeHtml).not.toContain("__gaolda_theia_embed");

      // Static read-only webview bootstrap JS & extension icons load without cookie (WKWebView)
      expect((await fetch(`${origin}/webview/main.js`)).status).toBe(200);
      expect((await fetch(`${origin}/webview/host.js`)).status).toBe(200);
      expect((await fetch(`${origin}/webview/service-worker.js`)).status).toBe(200);
      expect((await fetch(`${origin}/hostedPlugin/google_antigravity/img/logo.svg`)).status).toBe(
        200,
      );

      // Non-media plugin files & webview resource endpoints remain strictly protected (403)
      expect((await fetch(`${origin}/hostedPlugin/google_antigravity/extension.js`)).status).toBe(
        403,
      );
      expect((await fetch(`${origin}/webview/theia-resource/file/etc/passwd`)).status).toBe(403);
      expect((await fetch(`${origin}/hostedPlugin/..%2f..%2fetc/logo.svg`)).status).toBe(403);
    } finally {
      await bridge.close();
      await new Promise<void>((resolve) => fakeTheia.close(() => resolve()));
    }
  });

  it("relays only authenticated loopback targets and neutralizes frame-blocking headers", async () => {
    const httpMod = await import("node:http");
    const { startLoopbackAuthBridge } = await import("../src/loopback-auth-bridge.js");

    const fakeTheia = httpMod.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>Theia</title></head><body></body></html>");
    });
    await new Promise<void>((resolve) => fakeTheia.listen(0, "127.0.0.1", () => resolve()));
    const theiaAddress = fakeTheia.address();
    const targetPort = typeof theiaAddress === "object" && theiaAddress ? theiaAddress.port : 0;

    const localTarget = httpMod.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/with-fa") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'self'; frame-ancestors 'self'",
          "X-Frame-Options": "DENY",
        });
        res.end("<html><body>relayed</body></html>");
        return;
      }
      if (pathname === "/gzip-if-accepted") {
        const acceptsGzip = /gzip/i.test(String(req.headers["accept-encoding"] ?? ""));
        const body = Buffer.from("<html><body>relayed gzip</body></html>", "utf8");
        res.setHeader("x-seen-accept-encoding", String(req.headers["accept-encoding"] ?? ""));
        if (acceptsGzip) {
          const compressed = gzipSync(body);
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Encoding": "gzip",
            "Content-Length": String(compressed.byteLength),
          });
          res.end(compressed);
        } else {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(body);
        }
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>relayed</body></html>");
    });
    await new Promise<void>((resolve) => localTarget.listen(0, "127.0.0.1", () => resolve()));
    const localAddress = localTarget.address();
    const localPort = typeof localAddress === "object" && localAddress ? localAddress.port : 0;

    const bridge = await startLoopbackAuthBridge({ targetPort });
    try {
      const origin = `http://127.0.0.1:${bridge.port}`;
      const relayPath = `${origin}/__gaolda_local_relay?gaolda_embed=${bridge.embedSecret}`;
      const postRelay = (body: unknown) =>
        fetch(relayPath, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

      // Unauthenticated and non-loopback/SSRF targets are rejected before any relay socket opens.
      expect(
        (
          await fetch(`${origin}/__gaolda_local_relay`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetUrl: `http://127.0.0.1:${localPort}` }),
          })
        ).status,
      ).toBe(403);
      expect((await postRelay({ targetUrl: "https://example.com" })).status).toBe(400);
      expect((await postRelay({ targetUrl: `http://127.0.0.1:${targetPort}` })).status).toBe(400);
      expect((await postRelay({ targetUrl: "http://169.254.169.254:8080" })).status).toBe(400);
      expect((await postRelay({ targetUrl: "http://127.0.0.1:22" })).status).toBe(400);

      const relayRes = await postRelay({ targetUrl: `http://127.0.0.1:${localPort}` });
      expect(relayRes.status).toBe(200);
      const relayJson = (await relayRes.json()) as { relayOrigin?: string };
      expect(relayJson.relayOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      // Header-based authentication also works (WKWebView never sends the embed cookie).
      const relayViaHeader = await fetch(`${origin}/__gaolda_local_relay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gaolda-embed": bridge.embedSecret },
        body: JSON.stringify({ targetUrl: `http://127.0.0.1:${localPort}` }),
      });
      expect(relayViaHeader.status).toBe(200);
      expect(((await relayViaHeader.json()) as { relayOrigin?: string }).relayOrigin).toBe(
        relayJson.relayOrigin,
      );

      // Existing frame-ancestors is extended (not duplicated) and X-Frame-Options is stripped.
      const framed = await fetch(`${relayJson.relayOrigin}/with-fa`);
      expect(framed.status).toBe(200);
      expect(framed.headers.get("x-frame-options")).toBeNull();
      const framedCsp = framed.headers.get("content-security-policy") ?? "";
      expect(framedCsp).toContain("frame-ancestors 'self' tauri://localhost");
      expect(framedCsp).toContain("http://tauri.localhost");
      expect(framedCsp.match(/frame-ancestors/gi)?.length).toBe(1);

      // HTML without any CSP gets the Gaolda frame-ancestors baseline.
      const plain = await fetch(`${relayJson.relayOrigin}/plain`);
      expect(plain.status).toBe(200);
      expect(plain.headers.get("content-security-policy")).toContain(
        "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* tauri://localhost",
      );

      // HTML is buffered for script injection, so the relay must not let the browser
      // decode a compressed body that was already converted to plain UTF-8.
      const gzipProbe = await fetch(`${relayJson.relayOrigin}/gzip-if-accepted`, {
        headers: { Accept: "text/html" },
      });
      expect(gzipProbe.status).toBe(200);
      expect(gzipProbe.headers.get("x-seen-accept-encoding")).toBe("identity");
      expect(gzipProbe.headers.get("content-encoding")).toBeNull();
      expect(await gzipProbe.text()).toContain("relayed gzip");
    } finally {
      await bridge.close();
      await new Promise<void>((resolve) => fakeTheia.close(() => resolve()));
      await new Promise<void>((resolve) => localTarget.close(() => resolve()));
    }
  });

  it("serves allow-listed webview assets when the service worker is unavailable", async () => {
    const httpMod = await import("node:http");
    const { startLoopbackAuthBridge } = await import("../src/loopback-auth-bridge.js");

    const pluginRoot = makeTempDir("gaolda-resource-root-");
    const assetsDir = path.join(pluginRoot, "plugin", "webview", "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const assetPath = path.join(assetsDir, "app.js");
    fs.writeFileSync(assetPath, "export const answer = 42;\n");

    const fakeTheia = httpMod.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname.startsWith("/webview/theia-resource/")) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("theia");
    });
    await new Promise<void>((resolve) => fakeTheia.listen(0, "127.0.0.1", () => resolve()));
    const address = fakeTheia.address();
    const targetPort = typeof address === "object" && address ? address.port : 0;

    const bridge = await startLoopbackAuthBridge({ targetPort, resourceRoots: [pluginRoot] });
    try {
      // The service worker is what normally serves these; the bridge must answer without an
      // embed secret so module scripts and their relative chunks can load inside WKWebView.
      const url = `http://127.0.0.1:${bridge.port}/webview/theia-resource/file${assetPath}`;
      const res = await fetch(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/javascript");
      expect(await res.text()).toContain("answer = 42");

      const head = await fetch(url, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe(String(fs.statSync(assetPath).size));

      // Only files under the configured roots are served; everything else falls through to Theia
      // (and is rejected by the embed-secret check when it is not a static asset).
      const outside = await fetch(
        `http://127.0.0.1:${bridge.port}/webview/theia-resource/file//etc/hosts`,
      );
      expect(outside.status).toBe(403);
    } finally {
      await bridge.close();
      await new Promise<void>((resolve) => fakeTheia.close(() => resolve()));
    }
  });

  it("contributes Run Active File and Open Terminal actions in gaolda-fim", async () => {
    const { resolveRunCommand } = await import("../src/gaolda-fim/extension.js");
    expect(resolveRunCommand("C:\\proj\\hola.py", "win32")).toBe('python "C:\\proj\\hola.py"');
    expect(resolveRunCommand("/proj/hola.py", "linux")).toBe('python3 "/proj/hola.py"');
    expect(resolveRunCommand("/proj/app.mjs", "linux")).toBe('node "/proj/app.mjs"');
    expect(resolveRunCommand("/proj/notes.md", "linux")).toBeNull();

    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(import.meta.dirname, "../src/gaolda-fim/package.json"), "utf8"),
    ) as {
      contributes?: {
        commands?: Array<{ command?: string }>;
        menus?: {
          "editor/title"?: Array<{ command?: string }>;
        };
      };
    };
    const contributedCmds = (pkg.contributes?.commands ?? []).map((item) => item.command);
    const editorTitleCmds = (pkg.contributes?.menus?.["editor/title"] ?? [])
      .map((item) => item.command)
      .filter(Boolean);
    expect(editorTitleCmds).toContain("gaolda.runActiveFile");
    expect(editorTitleCmds).toContain("gaolda.newTerminal");
    expect(contributedCmds).toContain("gaolda.openTerminal");
  });

  it("injects right-sidebar collapse polish CSS/script into HTML responses cleanly", async () => {
    const http = await import("node:http");
    const { startLoopbackAuthBridge } = await import("../src/loopback-auth-bridge.js");

    const upstream = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>Theia</title></head><body></body></html>");
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    const upstreamAddress = upstream.address();
    const targetPort =
      typeof upstreamAddress === "object" && upstreamAddress ? upstreamAddress.port : 0;

    const bridge = await startLoopbackAuthBridge({ targetPort });
    try {
      const response = await fetch(bridge.url);
      expect(response.status).toBe(200);
      expect(response.headers.get("transfer-encoding")).toBeNull();
      const body = await response.text();
      expect(body).toContain('id="gaolda-antigravity-polish"');
      expect(body).toContain(".theia-FileTree .theia-TreeNode {");
      expect(body).not.toMatch(/(^|[\n;}])\.theia-TreeNode\s*\{/);
      expect(body).toContain("#theia-right-content-panel.theia-mod-collapsed");
      expect(body).toContain("max-width: 0.001px !important;");
      expect(body).toContain(
        ".lm-TabBar-tab.lm-mod-closable.theia-mod-dirty > .lm-TabBar-tabCloseIcon",
      );
      expect(body).toContain('content: "\\ea71"');
      expect(body).toContain('content: "\\ea76"');
      expect(body).not.toContain('ev.data.command !== "save"');
      expect(body).toContain('d.type==="gaolda:command"&&d.command==="save"');
      expect(body).toContain('id="gaolda-antigravity-polish-layout"');
      expect(body).toContain('d.type==="gaolda:theia-command"');
      expect(body).toContain("window.__gaoldaCmdReg");
      expect(body).toContain("core.toggle.bottom.panel");
    } finally {
      await bridge.close();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it("configures PowerShell and ANSI color environment in terminal options", async () => {
    const { resolveColoredTerminalOptions } = await import("../src/gaolda-fim/extension.js");
    const winOpts = resolveColoredTerminalOptions("Gaolda Run", "C:\\proj", "win32");
    expect(winOpts.name).toBe("Gaolda Run");
    expect(winOpts.cwd).toBe("C:\\proj");
    expect(winOpts.shellPath).toContain("powershell.exe");
    expect(winOpts.shellArgs).toEqual(["-NoLogo"]);
    expect(winOpts.env).toEqual({
      PYTHON_COLORS: "1",
      FORCE_COLOR: "1",
      CLICOLOR_FORCE: "1",
      TERM: "xterm-256color",
    });

    const linuxOpts = resolveColoredTerminalOptions("Gaolda Terminal", "/proj", "linux");
    expect(linuxOpts.shellPath).toBeUndefined();
    expect(linuxOpts.env.PYTHON_COLORS).toBe("1");
    expect(linuxOpts.env.TERM).toBe("xterm-256color");
  });

  it("produces per-language offline diagnostics for Python, JSON, JS/TS, and C-family code", async () => {
    const { analyzeDocumentText } = await import("../src/gaolda-fim/diagnostics.js");

    const pyErrs = await analyzeDocumentText({
      text: 'System.out.println("Hola Mundo")\n',
      filePath: "C:\\proj\\Hola.py",
      languageId: "python",
    });
    expect(pyErrs).toEqual([
      expect.objectContaining({
        line: 1,
        col: 0,
        endLine: 1,
        endCol: 6,
        severity: "error",
        message: '"System" is not defined',
      }),
    ]);

    const pyOk = await analyzeDocumentText({
      text: 'import math\ndef greet(name):\n    return f"{name}: {math.pi}"\n',
      filePath: "C:\\proj\\ok.py",
      languageId: "python",
    });
    expect(pyOk).toEqual([]);

    const jsonErrs = await analyzeDocumentText({
      text: '{ "a": }',
      filePath: "C:\\proj\\bad.json",
      languageId: "json",
    });
    expect(jsonErrs.length).toBeGreaterThan(0);
    expect(jsonErrs[0]?.line).toBe(1);
    expect(jsonErrs[0]?.severity).toBe("error");

    const tsErrs = await analyzeDocumentText({
      text: "const x: number = ;\n",
      filePath: "C:\\proj\\bad.ts",
      languageId: "typescript",
    });
    expect(tsErrs.length).toBeGreaterThan(0);
    expect(tsErrs[0]?.line).toBe(1);
    expect(tsErrs[0]?.severity).toBe("error");

    const javaErrs = await analyzeDocumentText({
      text: 'public class Main {\n  public static void main(String[] args) {\n    System.out.println("hi");\n',
      filePath: "C:\\proj\\Main.java",
      languageId: "java",
    });
    expect(javaErrs.length).toBeGreaterThan(0);
    expect(javaErrs[0]?.severity).toBe("error");

    // Rust lifetimes ('a, 'static) and char literals ('x', '\n') must not trigger unclosed string errors
    const rustOk = await analyzeDocumentText({
      text: "fn pick<'a>(s: &'a str, _tag: &'static str) -> &'a str {\n    let ch = '\\n';\n    let _ = ch;\n    s\n}\n",
      filePath: "/proj/lib.rs",
      languageId: "rust",
    });
    expect(rustOk).toEqual([]);
  });

  it("evaluates external disk changes to reload stale or dirty editor buffers cleanly", async () => {
    const { evaluateDiskReloadAction } = await import("../src/gaolda-fim/extension.js");

    // Local typing only (disk hasn't changed): preserve user's unsaved edits & dirty dot
    expect(
      evaluateDiskReloadAction({
        diskText: 'System.out.println("Hola G4bZ")\n',
        lastDiskText: 'System.out.println("Hola G4bZ")\n',
        bufferText: 'System.out.println("Hola Mundo")\n',
      }),
    ).toEqual({
      action: "none",
      nextLastDiskText: 'System.out.println("Hola G4bZ")\n',
    });

    // External agent updated disk while editor still showed stale/dirty content: sync buffer
    expect(
      evaluateDiskReloadAction({
        diskText: 'print("Hola G4bZ")\n',
        lastDiskText: 'System.out.println("Hola G4bZ")\n\n}\n',
        bufferText: 'System.out.println("Hola G4bZ")\n',
      }),
    ).toEqual({
      action: "sync",
      nextLastDiskText: 'print("Hola G4bZ")\n',
    });

    // CRLF vs LF equivalence with identical text does not trigger redundant reload
    expect(
      evaluateDiskReloadAction({
        diskText: 'print("Hola G4bZ")\n',
        lastDiskText: 'System.out.println("Hola G4bZ")\n',
        bufferText: 'print("Hola G4bZ")\r\n',
      }),
    ).toEqual({
      action: "none",
      nextLastDiskText: 'print("Hola G4bZ")\n',
    });
  });
});
