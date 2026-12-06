import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  DaemonStatusSchema,
  HardwareSnapshotSchema,
  JSON_RPC_ERROR_CODES,
  ProjectSchema,
  UiPreferencesSchema,
} from "@gaolda/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { DaemonSecurityError, generateBearerToken, writeDiscoveryFile } from "../src/auth.js";
import { openGaoldaDb } from "../src/db.js";
import * as daemonEntrypoint from "../src/index.js";
import { ensureDaemonRunning, resolveSpawnInvocation, stopDaemon } from "../src/lifecycle.js";
import { ProjectRegistry } from "../src/project-registry.js";
import { createDaemonServer } from "../src/server.js";

const tempDirs: string[] = [];
let activeServer: ReturnType<typeof createDaemonServer> | null = null;
const spawnedRunDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function connectWsWithError(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.on("open", () => {
      ws.close();
      reject(new Error("Expected WebSocket upgrade to be rejected, but it opened"));
    });
    ws.on("error", () => {
      // ignore expected socket close after unexpected-response
    });
  });
}

afterEach(async () => {
  await activeServer?.stop();
  activeServer = null;

  while (spawnedRunDirs.length > 0) {
    const dir = spawnedRunDirs.pop();
    if (dir) {
      await stopDaemon(dir);
    }
  }

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // ignore
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("daemon server auth & origin guard (Review Focus #2 & #5)", () => {
  it("rejects HTTP/WS connections missing or wrong Bearer token (401) or with untrusted/spoofed Origin (403)", async () => {
    const runDir = makeTempDir("gaolda-srv-");
    activeServer = createDaemonServer({
      runDir,
      allowedOrigins: ["tauri://localhost", "http://localhost"],
    });
    const info = await activeServer.start();
    expect(info.host).toBe("127.0.0.1");
    expect(info.port).toBeGreaterThan(0);

    const noAuth = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      body: "{}",
    });
    expect(noAuth.status).toBe(401);

    const badAuth = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: "Bearer wrong-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }),
    });
    expect(badAuth.status).toBe(401);

    const badOrigin = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, Origin: "https://evil.example" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }),
    });
    expect(badOrigin.status).toBe(403);

    const spoofedOrigin = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, Origin: "http://localhost.evil.com" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }),
    });
    expect(spoofedOrigin.status).toBe(403);

    const wsNoAuth = await connectWsWithError(`ws://${info.host}:${info.port}/ws`, {});
    expect(wsNoAuth).toBe(401);

    const wsBadAuth = await connectWsWithError(`ws://${info.host}:${info.port}/ws`, {
      Authorization: "Bearer wrong-token",
    });
    expect(wsBadAuth).toBe(401);

    const wsBadOrigin = await connectWsWithError(`ws://${info.host}:${info.port}/ws`, {
      Authorization: `Bearer ${info.token}`,
      Origin: "https://evil.example",
    });
    expect(wsBadOrigin).toBe(403);

    const wsSpoofedOrigin = await connectWsWithError(`ws://${info.host}:${info.port}/ws`, {
      Authorization: `Bearer ${info.token}`,
      Origin: "http://localhost.evil.com",
    });
    expect(wsSpoofedOrigin).toBe(403);
  });

  it("answers daemon.status over authenticated HTTP and WebSocket JSON-RPC with allowed Origins", async () => {
    const runDir = makeTempDir("gaolda-srv-ok-");
    activeServer = createDaemonServer({
      runDir,
      dbPath: path.join(runDir, "gaolda.sqlite"),
      allowedOrigins: ["tauri://localhost", "http://localhost", "http://127.0.0.1"],
    });
    const info = await activeServer.start();

    // HTTP POST /rpc without Origin (CLI style)
    const httpRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }),
    });
    expect(httpRes.status).toBe(200);
    const httpBody = (await httpRes.json()) as {
      jsonrpc: string;
      id: string;
      result: Record<string, unknown>;
    };
    expect(httpBody.jsonrpc).toBe("2.0");
    expect(httpBody.id).toBe("1");
    expect(httpBody.result.pid).toBe(process.pid);
    expect(httpBody.result.port).toBe(info.port);
    expect(httpBody.result.host).toBe("127.0.0.1");
    expect(httpBody.result.protocolVersion).toBe("1.0");
    expect(httpBody.result.mode).toBe("app");
    expect(() => DaemonStatusSchema.parse(httpBody.result)).not.toThrow();

    // WS /ws with allowed port-qualified localhost Origin
    const reply = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          Origin: "http://localhost:5173",
        },
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: "42", method: "daemon.status", params: {} })),
      );
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      ws.on("error", reject);
    });
    expect(reply.id).toBe("42");
    expect((reply.result as Record<string, unknown>).pid).toBe(process.pid);
  });

  it("supports registerMethod, broadcastEvent, and standard JSON-RPC error codes", async () => {
    const runDir = makeTempDir("gaolda-srv-rpc-");
    activeServer = createDaemonServer({ runDir });
    activeServer.registerMethod("projects.list", async () => [
      { id: "0123456789abcdef", name: "demo" },
    ]);
    const info = await activeServer.start();

    const customRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "projects.list", params: {} }),
    });
    const customJson = (await customRes.json()) as { id: number; result: unknown };
    expect(customJson.id).toBe(7);
    expect(customJson.result).toEqual([{ id: "0123456789abcdef", name: "demo" }]);

    // Unregistered method -> METHOD_NOT_FOUND (-32601)
    const missingRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "nonexistent.method", params: {} }),
    });
    const missingJson = (await missingRes.json()) as { error: { code: number } };
    expect(missingJson.error.code).toBe(JSON_RPC_ERROR_CODES.METHOD_NOT_FOUND);

    // Malformed JSON -> PARSE_ERROR (-32700)
    const parseErrRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: "{bad json",
    });
    const parseErrJson = (await parseErrRes.json()) as { error: { code: number } };
    expect(parseErrJson.error.code).toBe(JSON_RPC_ERROR_CODES.PARSE_ERROR);

    // Invalid JSON-RPC envelope -> INVALID_REQUEST (-32600)
    const invalidReqRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "1.0", id: 9, method: "daemon.status" }),
    });
    const invalidReqJson = (await invalidReqRes.json()) as { error: { code: number } };
    expect(invalidReqJson.error.code).toBe(JSON_RPC_ERROR_CODES.INVALID_REQUEST);

    // Non-object params -> INVALID_PARAMS (-32602)
    const invalidParamsRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "daemon.status", params: "bad" }),
    });
    const invalidParamsJson = (await invalidParamsRes.json()) as { error: { code: number } };
    expect(invalidParamsJson.error.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    // broadcastEvent pushes to connected WS clients
    const eventPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      ws.on("open", () => {
        activeServer?.broadcastEvent({ method: "ide.status", params: { state: "hibernated" } });
      });
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      ws.on("error", reject);
    });
    const received = await eventPromise;
    expect(received).toEqual({ method: "ide.status", params: { state: "hibernated" } });
  });

  it("handles daemon.shutdown RPC by replying { ok: true } and stopping cleanly", async () => {
    const runDir = makeTempDir("gaolda-srv-shutdown-");
    activeServer = createDaemonServer({ runDir });
    const info = await activeServer.start();

    const res = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "bye", method: "daemon.shutdown", params: {} }),
    });
    const body = (await res.json()) as { id: string; result: { ok: boolean } };
    expect(body.id).toBe("bye");
    expect(body.result).toEqual({ ok: true });

    // Wait for graceful shutdown timer + stop() to remove daemon.json
    const discoveryPath = path.join(runDir, "daemon.json");
    const deadline = Date.now() + 2_000;
    while (fs.existsSync(discoveryPath) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(fs.existsSync(discoveryPath)).toBe(false);
    // Ensure in-flight stop() has finished closing SQLite handles before tempDir cleanup (Windows EPERM)
    await activeServer.stop();
    activeServer = null;
  });

  it("rejects start() with DaemonSecurityError when runDir cannot be secured", async () => {
    const base = makeTempDir("gaolda-srv-secerr-");
    const blockerFile = path.join(base, "file");
    fs.writeFileSync(blockerFile, "x");
    const srv = createDaemonServer({ runDir: path.join(blockerFile, "run") });
    await expect(srv.start()).rejects.toBeInstanceOf(DaemonSecurityError);
  });

  it("allows restart after stop() and retry after failed start() with working WebSocket /ws", async () => {
    const base = makeTempDir("gaolda-srv-restart-");
    const blockerPath = path.join(base, "slot");
    fs.writeFileSync(blockerPath, "not-a-dir");

    const srv = createDaemonServer({ runDir: path.join(blockerPath, "run") });
    activeServer = srv;

    // 1. Failed start() followed by retry on the same server instance
    await expect(srv.start()).rejects.toBeInstanceOf(DaemonSecurityError);
    fs.rmSync(blockerPath, { force: true });

    const info1 = await srv.start();
    const wsReply1 = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info1.host}:${info1.port}/ws`, {
        headers: { Authorization: `Bearer ${info1.token}` },
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: "r1", method: "daemon.status", params: {} })),
      );
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      ws.on("error", reject);
    });
    expect(wsReply1.id).toBe("r1");

    // 2. stop() followed by start() again
    await srv.stop();
    const info2 = await srv.start();
    const wsReply2 = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info2.host}:${info2.port}/ws`, {
        headers: { Authorization: `Bearer ${info2.token}` },
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: "r2", method: "daemon.status", params: {} })),
      );
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      ws.on("error", reject);
    });
    expect(wsReply2.id).toBe("r2");
  });

  it("handles unserializable RPC results (BigInt / circular) and aborted upgrade sockets safely", async () => {
    const runDir = makeTempDir("gaolda-srv-serialize-");
    activeServer = createDaemonServer({ runDir });
    activeServer.registerMethod("test.bigint", () => ({ value: 42n }));
    activeServer.registerMethod("test.circular", () => {
      const obj: Record<string, unknown> = {};
      obj.self = obj;
      return obj;
    });
    const info = await activeServer.start();

    // HTTP BigInt -> clean -32603 JSON-RPC error instead of hanging/crashing
    const bigRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "b1", method: "test.bigint", params: {} }),
      signal: AbortSignal.timeout(1500),
    });
    expect(bigRes.status).toBe(200);
    const bigJson = (await bigRes.json()) as { id: string; error: { code: number } };
    expect(bigJson.id).toBe("b1");
    expect(bigJson.error.code).toBe(JSON_RPC_ERROR_CODES.INTERNAL_ERROR);

    // WS circular -> clean -32603 JSON-RPC error
    const wsCirc = await new Promise<{ id: string; error: { code: number } }>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: "c1", method: "test.circular", params: {} })),
      );
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as { id: string; error: { code: number } });
      });
      ws.on("error", reject);
    });
    expect(wsCirc.id).toBe("c1");
    expect(wsCirc.error.code).toBe(JSON_RPC_ERROR_CODES.INTERNAL_ERROR);

    // Aborted raw upgrade socket after sending disallowed Origin must not crash server
    await new Promise<void>((resolve) => {
      const sock = net.createConnection({ host: info.host, port: info.port }, () => {
        sock.write(
          [
            "GET /ws HTTP/1.1",
            `Host: ${info.host}:${info.port}`,
            "Upgrade: websocket",
            "Connection: Upgrade",
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
            "Sec-WebSocket-Version: 13",
            "Origin: https://evil.example",
            "",
            "",
          ].join("\r\n"),
        );
        sock.resetAndDestroy?.();
        if (!sock.resetAndDestroy) {
          sock.destroy();
        }
        setTimeout(resolve, 30);
      });
      sock.on("error", () => resolve());
    });

    // Server remains healthy after aborted upgrade
    const ping = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "ok", method: "daemon.status", params: {} }),
    });
    expect(ping.status).toBe(200);
  });

  it("cleans up discovery file and transports when stop() races with in-flight start()", async () => {
    const runDir = makeTempDir("gaolda-srv-start-stop-race-");
    for (const delayMs of [0, 1, 3]) {
      const srv = createDaemonServer({ runDir });
      const startP = srv.start();
      const stopP = new Promise<void>((resolve) => {
        setTimeout(() => {
          void srv.stop().then(resolve);
        }, delayMs);
      });

      await stopP;
      await Promise.allSettled([startP]);

      expect(srv.getDiscovery()).toBeNull();
      expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(false);
    }
  });

  it("does not delete another daemon's discovery file when stop() runs unstarted or after a start()/stop() race", async () => {
    const runDir = makeTempDir("gaolda-srv-token-guard-");
    const foreignDiscovery = {
      pid: process.pid,
      host: "127.0.0.1",
      port: 41234,
      token: generateBearerToken(),
      startedAt: new Date().toISOString(),
      protocolVersion: "1.0",
    };

    // 1. Unstarted server stop() must not remove an existing foreign daemon.json
    await writeDiscoveryFile(runDir, foreignDiscovery);
    const unstarted = createDaemonServer({ runDir });
    await unstarted.stop();
    expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(true);
    const afterUnstarted = JSON.parse(
      fs.readFileSync(path.join(runDir, "daemon.json"), "utf8"),
    ) as { token: string };
    expect(afterUnstarted.token).toBe(foreignDiscovery.token);

    // 2. start()/stop() race must preserve a foreign daemon.json written once start() unwinds
    const racing = createDaemonServer({ runDir });
    const startP = racing.start();
    const stopP = racing.stop();
    await startP.catch(async () => {
      await writeDiscoveryFile(runDir, foreignDiscovery);
    });
    await stopP;

    expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(true);
    const afterRace = JSON.parse(fs.readFileSync(path.join(runDir, "daemon.json"), "utf8")) as {
      token: string;
    };
    expect(afterRace.token).toBe(foreignDiscovery.token);
  });

  it("serializes start() behind an in-flight stop() so old teardown never breaks the new server", async () => {
    const runDir = makeTempDir("gaolda-srv-stop-then-start-");
    const srv = createDaemonServer({ runDir });
    activeServer = srv;

    // 1. Live server -> concurrent stop() + immediate start()
    const initial = await srv.start();
    const stopP = srv.stop();
    const restartP = srv.start();
    const [, restarted] = await Promise.all([stopP, restartP]);

    expect(restarted.token).not.toBe(initial.token);
    expect(srv.getDiscovery()).toEqual(restarted);
    expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(true);

    const httpPing = await fetch(`http://${restarted.host}:${restarted.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${restarted.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "s1", method: "daemon.status", params: {} }),
    });
    expect(httpPing.status).toBe(200);

    const wsPing = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://${restarted.host}:${restarted.port}/ws`, {
        headers: { Authorization: `Bearer ${restarted.token}` },
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: "w1", method: "daemon.status", params: {} })),
      );
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      ws.on("error", reject);
    });
    expect(wsPing.id).toBe("w1");

    // 2. Three-way concurrent start() -> stop() -> start()
    await srv.stop();
    const s1 = srv.start();
    const t1 = srv.stop();
    const s2 = srv.start();

    const [r1, r2] = await Promise.allSettled([s1, s2]);
    await t1;

    expect(r1.status).toBe("rejected");
    expect(r2.status).toBe("fulfilled");
    if (r2.status === "fulfilled") {
      expect(srv.getDiscovery()).toEqual(r2.value);
      expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(true);
      const ping2 = await fetch(`http://${r2.value.host}:${r2.value.port}/rpc`, {
        method: "POST",
        headers: { Authorization: `Bearer ${r2.value.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "s2", method: "daemon.status", params: {} }),
      });
      expect(ping2.status).toBe(200);
    }
  });
});

describe("daemon lifecycle & entrypoint isolation (Review Focus #1)", () => {
  it("does not auto-start a daemon when importing @gaolda/daemon", () => {
    expect(typeof daemonEntrypoint.createDaemonServer).toBe("function");
    expect(typeof daemonEntrypoint.ensureDaemonRunning).toBe("function");
    expect(typeof daemonEntrypoint.stopDaemon).toBe("function");
  });

  it("returns existing discovery from ensureDaemonRunning without spawning a duplicate", async () => {
    const runDir = makeTempDir("gaolda-ensure-live-");
    activeServer = createDaemonServer({ runDir });
    const started = await activeServer.start();

    const ensured = await ensureDaemonRunning(runDir);
    expect(ensured).toEqual(started);
  });

  it("recovers from stale daemon.json, spawns detached daemon via ensureDaemonRunning, and stops via stopDaemon", async () => {
    const runDir = makeTempDir("gaolda-ensure-spawn-");
    spawnedRunDirs.push(runDir);

    // Seed a stale lockfile pointing to a guaranteed-dead PID
    await writeDiscoveryFile(runDir, {
      pid: 999999,
      host: "127.0.0.1",
      port: 41999,
      token: generateBearerToken(),
      startedAt: new Date().toISOString(),
      protocolVersion: "1.0",
    });

    const discovery = await ensureDaemonRunning(runDir, { timeoutMs: 10_000 });
    expect(discovery.pid).not.toBe(999999);
    expect(discovery.pid).not.toBe(process.pid);
    expect(discovery.port).toBeGreaterThan(0);

    const statusRes = await fetch(`http://${discovery.host}:${discovery.port}/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${discovery.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }),
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { result: { pid: number } };
    expect(statusJson.result.pid).toBe(discovery.pid);

    const hwSnapRes = await callDaemonRpc(discovery, "hardware.snapshot");
    expect(hwSnapRes.status).toBe(200);
    expect(() => HardwareSnapshotSchema.parse(hwSnapRes.body.result)).not.toThrow();

    const stopped = await stopDaemon(runDir);
    expect(stopped).toBe(true);
    expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(false);
  }, 15_000);

  it("fails fast in ensureDaemonRunning when spawned daemon cannot secure runDir", async () => {
    const base = makeTempDir("gaolda-ensure-fail-");
    const blockerFile = path.join(base, "blocker");
    fs.writeFileSync(blockerFile, "x");
    const blockedRunDir = path.join(blockerFile, "run");

    const startedAt = Date.now();
    await expect(ensureDaemonRunning(blockedRunDir, { timeoutMs: 10_000 })).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(8000);
  }, 15_000);

  it("prioritizes sibling src/index.ts over stale ../dist/index.js when running from src/", () => {
    const root = makeTempDir("gaolda-spawn-order-");
    const srcDir = path.join(root, "src");
    const distDir = path.join(root, "dist");
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, "index.ts"), "// src");
    fs.writeFileSync(path.join(distDir, "index.js"), "// dist");

    // 1. Running from src/ (sibling index.ts exists alongside ../dist/index.js) -> prefers src/index.ts
    const fromSrc = resolveSpawnInvocation(["--run-dir", "/tmp/x"], { moduleDir: srcDir });
    expect(fromSrc.args).toContain(path.join(srcDir, "index.ts"));
    expect(fromSrc.args).not.toContain(path.join(distDir, "index.js"));

    // 2. Running from dist/ (sibling index.js exists) -> uses dist/index.js
    const fromDist = resolveSpawnInvocation(["--run-dir", "/tmp/x"], { moduleDir: distDir });
    expect(fromDist.args).toContain(path.join(distDir, "index.js"));

    // 3. Fallback to ../dist/index.js only when sibling index.ts is absent
    fs.rmSync(path.join(srcDir, "index.ts"));
    const fallbackDist = resolveSpawnInvocation(["--run-dir", "/tmp/x"], { moduleDir: srcDir });
    expect(fallbackDist.args).toContain(path.join(distDir, "index.js"));

    // 4. Actual packages/daemon/src/lifecycle.ts invocation resolves src/index.ts even when dist exists
    const realInv = resolveSpawnInvocation(["--run-dir", "/tmp/x"]);
    expect(realInv.args.some((a) => a.endsWith(path.join("src", "index.ts")))).toBe(true);
  });
});

async function callDaemonRpc<T = unknown>(
  info: { host: string; port: number; token: string },
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ status: number; body: { result?: T; error?: { code: number; message: string } } }> {
  const res = await fetch(`http://${info.host}:${info.port}/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "rpc-1", method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { code: number; message: string } };
  return { status: res.status, body };
}

describe("daemon hardware & project registry RPC wiring (Task 4)", () => {
  it("re-exports Task 4 public APIs from @gaolda/daemon entrypoint", () => {
    expect(typeof daemonEntrypoint.classifyProfile).toBe("function");
    expect(typeof daemonEntrypoint.probeHardware).toBe("function");
    expect(typeof daemonEntrypoint.openGaoldaDb).toBe("function");
    expect(typeof daemonEntrypoint.ProjectRegistry).toBe("function");
  });

  it("persists hardware.setProfile and projects across daemon stop/start restarts and reflects activeProfile in daemon.status", async () => {
    const runDir = makeTempDir("gaolda-srv-t4-");
    const dbPath = path.join(runDir, "custom.sqlite");

    const srv1 = createDaemonServer({
      runDir,
      dbPath,
      hardwareProbe: {
        totalRamMb: 8192,
        freeRamMb: 4000,
        cpuCores: 8,
        gpuBackend: "cpu",
      },
    });
    activeServer = srv1;
    const info1 = await srv1.start();
    expect(fs.existsSync(dbPath)).toBe(true);

    // Initial snapshot and daemon.status should reflect eco tier
    const snap1 = await callDaemonRpc(info1, "hardware.snapshot");
    expect(snap1.status).toBe(200);
    const parsedSnap1 = HardwareSnapshotSchema.parse(snap1.body.result);
    expect(parsedSnap1.recommendedProfile).toBe("eco");
    expect(parsedSnap1.activeProfile).toBe("eco");

    const status1 = await callDaemonRpc(info1, "daemon.status");
    expect(DaemonStatusSchema.parse(status1.body.result).activeProfile).toBe("eco");

    // Override activeProfile via hardware.setProfile
    const setRes = await callDaemonRpc(info1, "hardware.setProfile", { profile: "balanced" });
    expect(setRes.status).toBe(200);
    const parsedSet = HardwareSnapshotSchema.parse(setRes.body.result);
    expect(parsedSet.recommendedProfile).toBe("eco");
    expect(parsedSet.activeProfile).toBe("balanced");
    expect(parsedSet.ramCapsMb).toEqual({
      appTarget: 220,
      appHardMax: 320,
      ideTarget: 650,
      ideHardMax: 900,
    });

    const statusAfterSet = await callDaemonRpc(info1, "daemon.status");
    expect(DaemonStatusSchema.parse(statusAfterSet.body.result).activeProfile).toBe("balanced");

    // Register multi-repo projects (including Windows/POSIX variants)
    const regA = await callDaemonRpc(info1, "projects.register", {
      path: "C:\\Users\\José\\Mi Proyecto\\",
    });
    expect(regA.status).toBe(200);
    const projA = ProjectSchema.parse(regA.body.result);
    expect(projA.path).toBe("C:/Users/José/Mi Proyecto");
    expect(projA.name).toBe("Mi Proyecto");

    const regADup = await callDaemonRpc(info1, "projects.register", {
      path: "C:/Users/José/Mi Proyecto",
    });
    const projADup = ProjectSchema.parse(regADup.body.result);
    expect(projADup.id).toBe(projA.id);

    const regB = await callDaemonRpc(info1, "projects.register", {
      path: "/tmp/repo-beta",
      name: "Repo Beta",
    });
    const projB = ProjectSchema.parse(regB.body.result);
    expect(projB.name).toBe("Repo Beta");

    const list1 = await callDaemonRpc<unknown[]>(info1, "projects.list");
    expect(list1.body.result).toHaveLength(2);

    // Stop daemon cleanly (closes SQLite DB) and restart a fresh server pointing to same dbPath
    await srv1.stop();
    activeServer = null;

    const srv2 = createDaemonServer({
      runDir,
      dbPath,
      hardwareProbe: {
        totalRamMb: 8192,
        freeRamMb: 3500,
        cpuCores: 8,
        gpuBackend: "cpu",
      },
    });
    activeServer = srv2;
    const info2 = await srv2.start();

    const snap2 = await callDaemonRpc(info2, "hardware.snapshot");
    expect(HardwareSnapshotSchema.parse(snap2.body.result).activeProfile).toBe("balanced");
    const status2 = await callDaemonRpc(info2, "daemon.status");
    expect(DaemonStatusSchema.parse(status2.body.result).activeProfile).toBe("balanced");

    const list2 = await callDaemonRpc<unknown[]>(info2, "projects.list");
    expect(list2.body.result).toHaveLength(2);

    // Also verify WebSocket /ws answers projects.list
    const wsProjects = await new Promise<{ result?: unknown[] }>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info2.host}:${info2.port}/ws`, {
        headers: { Authorization: `Bearer ${info2.token}` },
      });
      ws.on("open", () =>
        ws.send(
          JSON.stringify({ jsonrpc: "2.0", id: "ws-list", method: "projects.list", params: {} }),
        ),
      );
      ws.on("message", (buf) => {
        ws.close();
        resolve(JSON.parse(buf.toString()) as { result?: unknown[] });
      });
      ws.on("error", reject);
    });
    expect(wsProjects.result).toHaveLength(2);

    // Remove project A and verify across projects.list
    const rmA = await callDaemonRpc<{ removed: boolean }>(info2, "projects.remove", {
      id: projA.id,
    });
    expect(rmA.body.result).toEqual({ removed: true });
    const rmAAgain = await callDaemonRpc<{ removed: boolean }>(info2, "projects.remove", {
      id: projA.id,
    });
    expect(rmAAgain.body.result).toEqual({ removed: false });

    const listAfterRm = await callDaemonRpc<unknown[]>(info2, "projects.list");
    expect(listAfterRm.body.result).toHaveLength(1);
    expect(ProjectSchema.parse(listAfterRm.body.result?.[0]).id).toBe(projB.id);
  });

  it("returns JSON-RPC INVALID_PARAMS (-32602) on malformed hardware/project RPC parameters", async () => {
    const runDir = makeTempDir("gaolda-srv-badparams-");
    activeServer = createDaemonServer({ runDir });
    const info = await activeServer.start();

    // Verify default dbPath created inside runDir
    expect(fs.existsSync(path.join(runDir, "gaolda.sqlite"))).toBe(true);

    const badProfile = await callDaemonRpc(info, "hardware.setProfile", { profile: "turbo" });
    expect(badProfile.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const badRegEmpty = await callDaemonRpc(info, "projects.register", { path: "" });
    expect(badRegEmpty.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const badRegBlank = await callDaemonRpc(info, "projects.register", { path: "   " });
    expect(badRegBlank.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const badRegName = await callDaemonRpc(info, "projects.register", {
      path: "/tmp/ok",
      name: "",
    });
    expect(badRegName.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const badRemove = await callDaemonRpc(info, "projects.remove", { id: "" });
    expect(badRemove.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
  });

  it("initializes SQLite and ProjectRegistry before publishing daemon.json or accepting RPCs", async () => {
    const runDir = makeTempDir("gaolda-srv-ready-race-");
    const dbPath = path.join(runDir, "gaolda.sqlite");

    // Pre-seed SQLite with a registered project and a persisted activeProfile
    const seedDb = openGaoldaDb(dbPath);
    seedDb.setSetting("activeProfile", "performance");
    const seedReg = new ProjectRegistry(seedDb);
    const seeded = seedReg.register("/tmp/preseeded-repo", "Preseeded");
    seedDb.close();

    const srv = createDaemonServer({
      runDir,
      dbPath,
      hardwareProbe: {
        totalRamMb: 8192,
        freeRamMb: 4000,
        cpuCores: 8,
        gpuBackend: "cpu",
      },
    });
    activeServer = srv;

    let raceListResult: unknown[] | undefined;
    let raceListError: { code: number; message: string } | undefined;
    let raceActiveProfile: unknown;

    const origRename = fs.promises.rename.bind(fs.promises);
    const renameSpy = vi
      .spyOn(fs.promises, "rename")
      .mockImplementation(async (oldPath, newPath) => {
        await origRename(oldPath, newPath);
        if (String(newPath).endsWith("daemon.json")) {
          const published = JSON.parse(fs.readFileSync(String(newPath), "utf8")) as {
            host: string;
            port: number;
            token: string;
          };
          const [listRes, statusRes] = await Promise.all([
            callDaemonRpc<unknown[]>(published, "projects.list"),
            callDaemonRpc<{ activeProfile: string }>(published, "daemon.status"),
          ]);
          raceListResult = listRes.body.result;
          raceListError = listRes.body.error;
          raceActiveProfile = statusRes.body.result?.activeProfile;
        }
      });

    try {
      await srv.start();
    } finally {
      renameSpy.mockRestore();
    }

    expect(raceListError).toBeUndefined();
    expect(raceListResult).toHaveLength(1);
    expect(ProjectSchema.parse(raceListResult?.[0]).id).toBe(seeded.id);
    expect(raceActiveProfile).toBe("performance");
    await srv.stop();
    activeServer = null;

    // Failing DB open must abort start() before any daemon.json discovery file is published
    const failRunDir = makeTempDir("gaolda-srv-dbfail-");
    const blockerFile = path.join(makeTempDir("gaolda-srv-dbblock-"), "not-a-dir");
    fs.writeFileSync(blockerFile, "x");
    const badDbSrv = createDaemonServer({
      runDir: failRunDir,
      dbPath: path.join(blockerFile, "gaolda.sqlite"),
    });

    const publishSpy = vi.spyOn(fs.promises, "rename");
    try {
      await expect(badDbSrv.start()).rejects.toThrow();
      const publishedCalls = publishSpy.mock.calls.filter(([, dest]) =>
        String(dest).endsWith("daemon.json"),
      );
      expect(publishedCalls).toHaveLength(0);
      expect(fs.existsSync(path.join(failRunDir, "daemon.json"))).toBe(false);
    } finally {
      publishSpy.mockRestore();
    }

    // Blocked runDir still raises DaemonSecurityError without touching custom dbPath
    const blockedBase = makeTempDir("gaolda-srv-secfirst-");
    const runBlocker = path.join(blockedBase, "blocker");
    fs.writeFileSync(runBlocker, "x");
    const customDbDir = makeTempDir("gaolda-srv-unused-db-");
    const unusedDbPath = path.join(customDbDir, "never-created.sqlite");
    const secSrv = createDaemonServer({
      runDir: path.join(runBlocker, "run"),
      dbPath: unusedDbPath,
    });
    await expect(secSrv.start()).rejects.toBeInstanceOf(DaemonSecurityError);
    expect(fs.existsSync(unusedDbPath)).toBe(false);
  });
});

describe("daemon IDE host RPC wiring (Task 6)", () => {
  it("wires ide.status, ide.ensure (by projectId and workspacePath), ide.hibernate, daemon.status.mode, and stop() cleanup", async () => {
    const runDir = makeTempDir("gaolda-srv-ide-");
    let currentState = {
      state: "hibernated" as "hibernated" | "booting" | "ready" | "stopping",
      url: null as string | null,
      workspacePath: null as string | null,
      pid: null as number | null,
    };

    const ensureRunning = vi.fn(async (workspacePath: string) => {
      currentState = {
        state: "ready",
        url: "http://127.0.0.1:49888",
        workspacePath,
        pid: 42424,
      };
      return { ...currentState };
    });
    const hibernate = vi.fn(async () => {
      currentState = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };
    });
    const retargetWorkspace = vi.fn(async (workspacePath: string) => ensureRunning(workspacePath));
    const status = vi.fn(() => ({ ...currentState }));

    const srv = createDaemonServer({
      runDir,
      ideController: {
        ensureRunning,
        hibernate,
        retargetWorkspace,
        status,
      },
    });
    activeServer = srv;
    const info = await srv.start();

    // 1. Initial ide.status is hibernated and daemon.status reports mode = "app"
    const initialIde = await callDaemonRpc(info, "ide.status");
    expect(initialIde.status).toBe(200);
    expect(initialIde.body.result).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
    const statusBefore = await callDaemonRpc<{ mode: string }>(info, "daemon.status");
    expect(statusBefore.body.result?.mode).toBe("app");

    // 2. Register a project and ensure IDE by projectId
    const reg = await callDaemonRpc<{ id: string; path: string }>(info, "projects.register", {
      path: "/tmp/gaolda-ide-proj",
      name: "IDE Proj",
    });
    const project = ProjectSchema.parse(reg.body.result);

    const ensuredByProject = await callDaemonRpc(info, "ide.ensure", { projectId: project.id });
    expect(ensuredByProject.status).toBe(200);
    expect(ensureRunning).toHaveBeenCalledWith(
      project.path,
      expect.objectContaining({ locale: "es", offlineMode: false }),
    );
    expect(ensuredByProject.body.result).toEqual({
      state: "ready",
      url: "http://127.0.0.1:49888",
      workspacePath: project.path,
      pid: 42424,
    });

    const statusWhileReady = await callDaemonRpc<{
      mode: string;
      ideHost?: { state: string; workspacePath: string | null };
    }>(info, "daemon.status");
    expect(statusWhileReady.body.result?.mode).toBe("ide");
    expect(statusWhileReady.body.result?.ideHost?.state).toBe("ready");

    // 3. Invalid params / unknown projectId -> -32602 INVALID_PARAMS
    const missingParams = await callDaemonRpc(info, "ide.ensure", {});
    expect(missingParams.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const unknownProject = await callDaemonRpc(info, "ide.ensure", {
      projectId: "deadbeefdeadbeef",
    });
    expect(unknownProject.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    // 4. ide.hibernate resets state and flips daemon.status mode back to "app"
    const hibernated = await callDaemonRpc(info, "ide.hibernate", {});
    expect(hibernated.status).toBe(200);
    expect(hibernate).toHaveBeenCalledTimes(1);
    expect(hibernated.body.result).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });

    const statusAfterHibernate = await callDaemonRpc<{ mode: string }>(info, "daemon.status");
    expect(statusAfterHibernate.body.result?.mode).toBe("app");

    // 5. ide.ensure with direct workspacePath works, and server.stop() hibernates IDE
    await callDaemonRpc(info, "ide.ensure", { workspacePath: "/tmp/direct-ws" });
    expect(ensureRunning).toHaveBeenCalledWith(
      "/tmp/direct-ws",
      expect.objectContaining({ locale: "es", offlineMode: false }),
    );

    await srv.stop();
    activeServer = null;
    expect(hibernate).toHaveBeenCalledTimes(2);
  });

  it("broadcasts WS ide.status events and normalizes projectId/workspacePath comparisons without false conflicts", async () => {
    const runDir = makeTempDir("gaolda-srv-ide-norm-");
    let currentState = {
      state: "hibernated" as "hibernated" | "booting" | "ready" | "stopping",
      url: null as string | null,
      workspacePath: null as string | null,
      pid: null as number | null,
    };

    const ensureRunning = vi.fn(async (workspacePath: string) => {
      currentState = {
        state: "ready",
        url: "http://127.0.0.1:49889",
        workspacePath,
        pid: 42425,
      };
      return { ...currentState };
    });
    const hibernate = vi.fn(async () => {
      currentState = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };
    });

    const srv = createDaemonServer({
      runDir,
      ideController: {
        ensureRunning,
        hibernate,
        retargetWorkspace: ensureRunning,
        status: () => ({ ...currentState }),
      },
    });
    activeServer = srv;
    const info = await srv.start();

    const events: Array<{ method?: string; params?: Record<string, unknown> }> = [];
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      socket.on("open", () => resolve(socket));
      socket.on("error", reject);
    });
    ws.on("message", (buf) => {
      events.push(
        JSON.parse(buf.toString()) as { method?: string; params?: Record<string, unknown> },
      );
    });

    try {
      const winReg = await callDaemonRpc<{ id: string; path: string }>(info, "projects.register", {
        path: "C:\\Users\\José\\Mi Proyecto\\",
        name: "Win Proj",
      });
      const winProject = ProjectSchema.parse(winReg.body.result);
      expect(winProject.path).toBe("C:/Users/José/Mi Proyecto");

      const ensureWin = await callDaemonRpc(info, "ide.ensure", {
        projectId: winProject.id,
        workspacePath: "C:\\Users\\José\\Mi Proyecto\\",
      });
      expect(ensureWin.status).toBe(200);
      expect(ensureWin.body.error).toBeUndefined();
      expect(ensureRunning).toHaveBeenLastCalledWith(
        "C:/Users/José/Mi Proyecto",
        expect.objectContaining({ locale: "es", offlineMode: false }),
      );

      const posixReg = await callDaemonRpc<{ id: string; path: string }>(
        info,
        "projects.register",
        { path: "/tmp/repo-norm" },
      );
      const posixProject = ProjectSchema.parse(posixReg.body.result);

      const ensurePosixTrailing = await callDaemonRpc(info, "ide.ensure", {
        projectId: posixProject.id,
        workspacePath: "/tmp/repo-norm/",
      });
      expect(ensurePosixTrailing.body.error).toBeUndefined();
      expect(ensureRunning).toHaveBeenLastCalledWith(
        "/tmp/repo-norm",
        expect.objectContaining({ locale: "es", offlineMode: false }),
      );

      const conflict = await callDaemonRpc(info, "ide.ensure", {
        projectId: posixProject.id,
        workspacePath: "/tmp/other-repo",
      });
      expect(conflict.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

      const directTrailing = await callDaemonRpc(info, "ide.ensure", {
        workspacePath: "/tmp/direct-norm/",
      });
      expect(directTrailing.body.error).toBeUndefined();
      expect(ensureRunning).toHaveBeenLastCalledWith(
        "/tmp/direct-norm",
        expect.objectContaining({ locale: "es", offlineMode: false }),
      );

      await callDaemonRpc(info, "ide.hibernate", {});

      await new Promise((r) => setTimeout(r, 40));
      const ideEvents = events.filter((e) => e.method === "ide.status");
      expect(ideEvents.length).toBeGreaterThanOrEqual(2);
      expect(ideEvents.some((e) => e.params?.state === "ready")).toBe(true);
      expect(ideEvents.at(-1)?.params?.state).toBe("hibernated");
    } finally {
      ws.close();
    }
  });

  it("rejects ide.ensure racing with server.stop() and closes transports before hibernate() so no orphan IDE host survives", async () => {
    const runDir = makeTempDir("gaolda-srv-ide-stop-race-");
    const timeline: string[] = [];
    let currentState = {
      state: "hibernated" as "hibernated" | "booting" | "ready" | "stopping",
      url: null as string | null,
      workspacePath: null as string | null,
      pid: null as number | null,
    };

    const ensureRunning = vi.fn(async (workspacePath: string) => {
      timeline.push(`ensure:${workspacePath}`);
      currentState = {
        state: "ready",
        url: "http://127.0.0.1:49890",
        workspacePath,
        pid: 42426,
      };
      return { ...currentState };
    });

    const hibernate = vi.fn(async () => {
      timeline.push("hibernate:start");
      await new Promise((r) => setTimeout(r, 60));
      currentState = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };
      timeline.push("hibernate:end");
    });

    const srv = createDaemonServer({
      runDir,
      ideController: {
        ensureRunning,
        hibernate,
        retargetWorkspace: ensureRunning,
        status: () => ({ ...currentState }),
      },
    });
    activeServer = srv;
    const info = await srv.start();

    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      socket.on("open", () => resolve(socket));
      socket.on("error", reject);
    });

    const stopP = srv.stop();

    const wsRace = new Promise<{
      error?: { code: number; message: string };
      result?: unknown;
    } | null>((resolve) => {
      ws.on("message", (buf) => {
        resolve(
          JSON.parse(buf.toString()) as {
            error?: { code: number; message: string };
            result?: unknown;
          },
        );
      });
      ws.on("close", () => resolve(null));
      ws.on("error", () => resolve(null));
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "race-1",
            method: "ide.ensure",
            params: { workspacePath: "/tmp/orphan-ws" },
          }),
        );
      }
    });

    const httpRace = fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "race-2",
        method: "ide.ensure",
        params: { workspacePath: "/tmp/orphan-http" },
      }),
    }).catch(() => null);

    const [wsOutcome, httpOutcome] = await Promise.all([wsRace, httpRace, stopP]);
    activeServer = null;

    expect(ensureRunning).not.toHaveBeenCalled();
    expect(currentState.state).toBe("hibernated");
    if (wsOutcome !== null) {
      expect(wsOutcome.result).toBeUndefined();
      expect(wsOutcome.error?.code).toBe(JSON_RPC_ERROR_CODES.INTERNAL_ERROR);
    }
    if (httpOutcome !== null) {
      expect([200, 503]).toContain(httpOutcome.status);
      if (httpOutcome.status === 200) {
        const body = (await httpOutcome.json()) as {
          error?: { code: number };
          result?: unknown;
        };
        expect(body.result).toBeUndefined();
        expect(body.error?.code).toBe(JSON_RPC_ERROR_CODES.INTERNAL_ERROR);
      }
    }
    expect(timeline).toEqual(["hibernate:start", "hibernate:end"]);
  });

  it("broadcasts booting ide.status immediately when ide.ensure starts and never broadcasts stale superseded results", async () => {
    const runDir = makeTempDir("gaolda-srv-ide-seq-");
    let currentState = {
      state: "hibernated" as "hibernated" | "booting" | "ready" | "stopping",
      url: null as string | null,
      workspacePath: null as string | null,
      pid: null as number | null,
    };

    let resolveEnsureA!: (val: typeof currentState) => void;
    const ensureRunning = vi.fn((workspacePath: string) => {
      if (workspacePath === "/tmp/ws-a") {
        currentState = {
          state: "booting",
          url: null,
          workspacePath: "/tmp/ws-a",
          pid: null,
        };
        return new Promise<typeof currentState>((resolve) => {
          resolveEnsureA = resolve;
        });
      }
      currentState = {
        state: "ready",
        url: "http://127.0.0.1:49902",
        workspacePath,
        pid: 52525,
      };
      return Promise.resolve({ ...currentState });
    });

    const hibernate = vi.fn(async () => {
      currentState = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };
    });

    const srv = createDaemonServer({
      runDir,
      ideController: {
        ensureRunning,
        hibernate,
        retargetWorkspace: ensureRunning,
        status: () => ({ ...currentState }),
      },
    });
    activeServer = srv;
    const info = await srv.start();

    const events: Array<{ method?: string; params?: Record<string, unknown> }> = [];
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      socket.on("open", () => resolve(socket));
      socket.on("error", reject);
    });
    ws.on("message", (buf) => {
      events.push(
        JSON.parse(buf.toString()) as { method?: string; params?: Record<string, unknown> },
      );
    });

    try {
      const ensureAPromise = callDaemonRpc(info, "ide.ensure", { workspacePath: "/tmp/ws-a" });

      await vi.waitFor(() => {
        expect(
          events.some(
            (e) =>
              e.method === "ide.status" &&
              e.params?.state === "booting" &&
              e.params?.workspacePath === "/tmp/ws-a",
          ),
        ).toBe(true);
      });

      await callDaemonRpc(info, "ide.hibernate", {});

      resolveEnsureA({
        state: "ready",
        url: "http://127.0.0.1:49901",
        workspacePath: "/tmp/ws-a",
        pid: 51515,
      });
      await ensureAPromise;
      await new Promise((r) => setTimeout(r, 30));

      const ideEvents = events.filter((e) => e.method === "ide.status");
      expect(ideEvents.at(-1)?.params).toEqual({
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      });
    } finally {
      ws.close();
    }
  });
});

describe("daemon WebView CORS preflight & Tauri origin handling (Task 7)", () => {
  it("handles OPTIONS /rpc preflight and POST /rpc CORS strictly for allowed origins + http://tauri.localhost, never *", async () => {
    const runDir = makeTempDir("gaolda-srv-cors-");
    activeServer = createDaemonServer({ runDir });
    const info = await activeServer.start();

    for (const origin of ["tauri://localhost", "http://tauri.localhost", "http://localhost:5173"]) {
      const preflight = await fetch(`http://${info.host}:${info.port}/rpc`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization, content-type",
        },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
      expect(preflight.headers.get("access-control-allow-origin")).not.toBe("*");
      expect(preflight.headers.get("vary")).toMatch(/Origin/i);
      expect(preflight.headers.get("access-control-allow-methods")).toMatch(/POST/);
      expect(preflight.headers.get("access-control-allow-headers")).toMatch(/Authorization/i);
      expect(preflight.headers.get("access-control-allow-headers")).toMatch(/Content-Type/i);

      const postRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
        method: "POST",
        headers: {
          Origin: origin,
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "cors-1", method: "daemon.status", params: {} }),
      });
      expect(postRes.status).toBe(200);
      expect(postRes.headers.get("access-control-allow-origin")).toBe(origin);
      expect(postRes.headers.get("access-control-allow-origin")).not.toBe("*");
      expect(postRes.headers.get("vary")).toMatch(/Origin/i);
    }

    for (const badOrigin of ["https://evil.example", "http://localhost.evil.com"]) {
      const badPreflight = await fetch(`http://${info.host}:${info.port}/rpc`, {
        method: "OPTIONS",
        headers: {
          Origin: badOrigin,
          "Access-Control-Request-Method": "POST",
        },
      });
      expect(badPreflight.status).toBe(403);
      expect(badPreflight.headers.get("access-control-allow-origin")).toBeNull();

      const badPost = await fetch(`http://${info.host}:${info.port}/rpc`, {
        method: "POST",
        headers: {
          Origin: badOrigin,
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "cors-bad",
          method: "daemon.status",
          params: {},
        }),
      });
      expect(badPost.status).toBe(403);
      expect(badPost.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});

describe("daemon UI settings RPC & IDE locale forwarding (Paso 0.1)", () => {
  it("returns default UiPreferences on settings.get, supports partial merges on settings.set, persists across restarts, and recovers from corrupt JSON", async () => {
    const runDir = makeTempDir("gaolda-srv-settings-");
    const dbPath = path.join(runDir, "gaolda.sqlite");
    const theiaSettingsPath = path.join(runDir, ".theia", "settings.json");

    const srv1 = createDaemonServer({ runDir, dbPath, theiaSettingsPath });
    activeServer = srv1;
    const info1 = await srv1.start();

    const initial = await callDaemonRpc(info1, "settings.get", {});
    expect(initial.status).toBe(200);
    expect(UiPreferencesSchema.parse(initial.body.result)).toEqual({
      locale: "es",
      theme: "gaolda-dark",
      startupMode: "ide",
      offlineMode: false,
      onboardingCompleted: false,
    });

    const patch1 = await callDaemonRpc(info1, "settings.set", { locale: "en" });
    expect(patch1.status).toBe(200);
    expect(patch1.body.result).toEqual({
      locale: "en",
      theme: "gaolda-dark",
      startupMode: "ide",
      offlineMode: false,
      onboardingCompleted: false,
    });

    const patch2 = await callDaemonRpc(info1, "settings.set", {
      theme: "gaolda-light",
      startupMode: "app",
      offlineMode: true,
    });
    expect(patch2.status).toBe(200);
    expect(patch2.body.result).toEqual({
      locale: "en",
      theme: "gaolda-light",
      startupMode: "app",
      offlineMode: true,
      onboardingCompleted: false,
    });

    // Invalid params -> -32602 INVALID_PARAMS and does not overwrite valid settings
    for (const invalidParams of [
      { locale: "fr" },
      { theme: "monokai" },
      { startupMode: "model-hub" },
      { offlineMode: "yes" },
      { unknownSetting: true },
    ]) {
      const badRes = await callDaemonRpc(info1, "settings.set", invalidParams);
      expect(badRes.status).toBe(200);
      expect(badRes.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    }

    const afterInvalid = await callDaemonRpc(info1, "settings.get", {});
    expect(afterInvalid.body.result).toEqual({
      locale: "en",
      theme: "gaolda-light",
      startupMode: "app",
      offlineMode: true,
      onboardingCompleted: false,
    });

    // Restart daemon against same SQLite DB and verify persistence
    await srv1.stop();
    activeServer = null;

    const srv2 = createDaemonServer({ runDir, dbPath, theiaSettingsPath });
    activeServer = srv2;
    const info2 = await srv2.start();

    const persisted = await callDaemonRpc(info2, "settings.get", {});
    expect(persisted.body.result).toEqual({
      locale: "en",
      theme: "gaolda-light",
      startupMode: "app",
      offlineMode: true,
      onboardingCompleted: false,
    });

    // Corrupt JSON stored in SQLite settings table falls back cleanly to defaults
    await srv2.stop();
    activeServer = null;

    const corruptDb = openGaoldaDb(dbPath);
    corruptDb.setSetting("ui_preferences", "{not-valid-json");
    corruptDb.close();

    const srv3 = createDaemonServer({ runDir, dbPath, theiaSettingsPath });
    activeServer = srv3;
    const info3 = await srv3.start();

    const recovered = await callDaemonRpc(info3, "settings.get", {});
    expect(recovered.body.result).toEqual({
      locale: "es",
      theme: "gaolda-dark",
      startupMode: "ide",
      offlineMode: false,
      onboardingCompleted: false,
    });
  });

  it("forwards persisted locale from ui_preferences into ideController.ensureRunning on ide.ensure", async () => {
    const runDir = makeTempDir("gaolda-srv-ide-locale-");
    let currentState = {
      state: "hibernated" as "hibernated" | "booting" | "ready" | "stopping",
      url: null as string | null,
      workspacePath: null as string | null,
      pid: null as number | null,
    };

    const ensureRunning = vi.fn(async (workspacePath: string, _opts?: { locale?: string }) => {
      currentState = {
        state: "ready",
        url: "http://127.0.0.1:49950",
        workspacePath,
        pid: 43434,
      };
      return { ...currentState };
    });
    const hibernate = vi.fn(async () => {
      currentState = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };
    });

    const theiaSettingsPath = path.join(runDir, ".theia", "settings.json");
    const srv = createDaemonServer({
      runDir,
      theiaSettingsPath,
      ideController: {
        ensureRunning,
        hibernate,
        retargetWorkspace: ensureRunning,
        status: () => ({ ...currentState }),
      },
    });
    activeServer = srv;
    const info = await srv.start();

    await callDaemonRpc(info, "ide.ensure", { workspacePath: "/tmp/ws-default-locale" });
    expect(ensureRunning).toHaveBeenLastCalledWith(
      "/tmp/ws-default-locale",
      expect.objectContaining({ locale: "es", offlineMode: false }),
    );
    const syncedSettings = JSON.parse(fs.readFileSync(theiaSettingsPath, "utf8")) as Record<
      string,
      unknown
    >;
    expect(syncedSettings["workbench.colorTheme"]).toBe("Gaolda Dark");
    expect(syncedSettings["window.menuBarVisibility"]).toBe("hidden");
    expect(syncedSettings["workbench.statusBar.visible"]).toBe(false);

    await callDaemonRpc(info, "settings.set", { locale: "en" });
    await callDaemonRpc(info, "ide.ensure", { workspacePath: "/tmp/ws-en-locale" });
    expect(ensureRunning).toHaveBeenLastCalledWith(
      "/tmp/ws-en-locale",
      expect.objectContaining({ locale: "en", offlineMode: false }),
    );
  });
});
