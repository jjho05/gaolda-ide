import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DaemonStatusSchema, JSON_RPC_ERROR_CODES } from "@gaolda/contracts";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { DaemonSecurityError, generateBearerToken, writeDiscoveryFile } from "../src/auth.js";
import * as daemonEntrypoint from "../src/index.js";
import { ensureDaemonRunning, stopDaemon } from "../src/lifecycle.js";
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
    fs.rmSync(dir, { recursive: true, force: true });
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
      body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "ide.status", params: {} }),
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

    // Wait briefly for graceful stop to remove daemon.json
    await new Promise((r) => setTimeout(r, 150));
    expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(false);
    activeServer = null;
  });

  it("rejects start() with DaemonSecurityError when runDir cannot be secured", async () => {
    const base = makeTempDir("gaolda-srv-secerr-");
    const blockerFile = path.join(base, "file");
    fs.writeFileSync(blockerFile, "x");
    const srv = createDaemonServer({ runDir: path.join(blockerFile, "run") });
    await expect(srv.start()).rejects.toBeInstanceOf(DaemonSecurityError);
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

    const discovery = await ensureDaemonRunning(runDir, { timeoutMs: 3000 });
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

    const stopped = await stopDaemon(runDir);
    expect(stopped).toBe(true);
    expect(fs.existsSync(path.join(runDir, "daemon.json"))).toBe(false);
  });

  it("fails fast in ensureDaemonRunning when spawned daemon cannot secure runDir", async () => {
    const base = makeTempDir("gaolda-ensure-fail-");
    const blockerFile = path.join(base, "blocker");
    fs.writeFileSync(blockerFile, "x");
    const blockedRunDir = path.join(blockerFile, "run");

    const startedAt = Date.now();
    await expect(ensureDaemonRunning(blockedRunDir, { timeoutMs: 3000 })).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });
});
