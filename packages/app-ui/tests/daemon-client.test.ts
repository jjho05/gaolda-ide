import { describe, expect, it, vi } from "vitest";
import {
  type DaemonEvent,
  DaemonRpcClientError,
  createDaemonClient,
  createModelHubRpc,
  isTauriRuntime,
  pickNativeFile,
} from "../src/services/daemonClient.js";

function makeDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonRpcOkResponse(id: number, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("daemonClient", () => {
  it("resolves connection via IPC invoke and sends Authorization Bearer header on POST /rpc without exposing token in URL", async () => {
    const token = "a".repeat(64);
    const invokeImpl = vi.fn(async () => ({
      pid: 4242,
      host: "127.0.0.1",
      port: 49123,
      token,
      started_at: "2026-11-27T00:00:00Z",
      protocol_version: "1.0",
    }));
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe("http://127.0.0.1:49123/rpc");
      expect(url).not.toContain(token);
      expect(init?.method).toBe("POST");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${token}`);
      expect(headers.get("content-type")).toBe("application/json");
      return jsonRpcOkResponse(1, [
        { id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null },
      ]);
    });

    const client = createDaemonClient({ invokeImpl, fetchImpl });
    const projects = await client.call("projects.list");
    expect(invokeImpl).toHaveBeenCalledWith("get_daemon_connection");
    expect(Array.isArray(projects)).toBe(true);
  });

  it("rejects non-loopback daemon connection hosts before issuing fetch", async () => {
    const invokeImpl = vi.fn(async () => ({
      pid: 4242,
      host: "evil.example.com",
      port: 49123,
      token: "b".repeat(64),
      started_at: "2026-11-27T00:00:00Z",
      protocol_version: "1.0",
    }));
    const fetchImpl = vi.fn();

    const client = createDaemonClient({ invokeImpl, fetchImpl });
    await expect(client.call("daemon.status")).rejects.toThrow(/loopback/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("emits background external ide.status changes from ensurePollLoop even after explicit ide.status calls", async () => {
    vi.useFakeTimers();
    try {
      const token = "c".repeat(64);
      let currentStatus: Record<string, unknown> = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };

      const invokeImpl = vi.fn(async () => ({
        pid: 4242,
        host: "127.0.0.1",
        port: 49123,
        token,
      }));
      const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
        expect(body.method).toBe("ide.status");
        return jsonRpcOkResponse(body.id, currentStatus);
      });

      const client = createDaemonClient({
        invokeImpl,
        fetchImpl,
        pollIntervalMs: 50,
        enablePolling: true,
      });

      // Explicit initial ide.status call must NOT suppress subsequent poll emission
      const initial = await client.call("ide.status", {});
      expect(initial).toEqual(currentStatus);

      const events: DaemonEvent[] = [];
      const unsubscribe = client.onEvent((evt) => {
        events.push(evt);
      });

      // External daemon status change happens before first poll tick
      currentStatus = {
        state: "ready",
        url: "http://127.0.0.1:49222",
        workspacePath: "/tmp/demo",
        pid: 9001,
      };

      await vi.advanceTimersByTimeAsync(50);
      expect(events).toEqual([
        {
          method: "ide.status",
          params: {
            state: "ready",
            url: "http://127.0.0.1:49222",
            workspacePath: "/tmp/demo",
            pid: 9001,
          },
        },
      ]);

      // Identical subsequent poll should not emit duplicates
      await vi.advanceTimersByTimeAsync(50);
      expect(events).toHaveLength(1);

      // External hibernation should emit again
      currentStatus = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
      };
      await vi.advanceTimersByTimeAsync(50);
      expect(events).toHaveLength(2);
      expect(events[1]).toEqual({
        method: "ide.status",
        params: {
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
        },
      });

      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores stale in-flight poll responses that resolve after ide.ensure or ide.hibernate", async () => {
    vi.useFakeTimers();
    try {
      const token = "d".repeat(64);
      const stalePoll1 = makeDeferred<Response>();
      const stalePoll2 = makeDeferred<Response>();
      let statusPollCount = 0;

      const invokeImpl = vi.fn(async () => ({
        pid: 4242,
        host: "127.0.0.1",
        port: 49123,
        token,
      }));
      const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
        if (body.method === "ide.status") {
          statusPollCount++;
          return statusPollCount === 1 ? stalePoll1.promise : stalePoll2.promise;
        }
        if (body.method === "ide.ensure") {
          return Promise.resolve(
            jsonRpcOkResponse(body.id, {
              state: "ready",
              url: "http://127.0.0.1:49333",
              workspacePath: "/tmp/demo",
              pid: 9333,
            }),
          );
        }
        if (body.method === "ide.hibernate") {
          return Promise.resolve(
            jsonRpcOkResponse(body.id, {
              state: "hibernated",
              url: null,
              workspacePath: null,
              pid: null,
            }),
          );
        }
        return Promise.resolve(jsonRpcOkResponse(body.id, {}));
      });

      const client = createDaemonClient({
        invokeImpl,
        fetchImpl,
        pollIntervalMs: 50,
        enablePolling: true,
      });

      const events: DaemonEvent[] = [];
      const unsubscribe = client.onEvent((evt) => {
        events.push(evt);
      });

      // Trigger poll #1 which hangs in-flight
      await vi.advanceTimersByTimeAsync(50);
      expect(statusPollCount).toBe(1);

      // Mutate via ide.ensure before poll #1 settles
      await client.call("ide.ensure", { projectId: "demo" });
      expect(events).toHaveLength(1);
      expect(events[0]?.params).toMatchObject({ state: "ready", pid: 9333 });

      // Now stale poll #1 resolves with old "hibernated" state -> MUST be dropped
      stalePoll1.resolve(
        jsonRpcOkResponse(1, {
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(events).toHaveLength(1);

      // Trigger poll #2 which hangs in-flight while IDE was ready
      await vi.advanceTimersByTimeAsync(50);
      expect(statusPollCount).toBe(2);

      // Mutate via ide.hibernate before poll #2 settles
      await client.call("ide.hibernate", {});
      expect(events).toHaveLength(2);
      expect(events[1]?.params).toMatchObject({ state: "hibernated" });

      // Now stale poll #2 resolves with old "ready" state -> MUST be dropped
      stalePoll2.resolve(
        jsonRpcOkResponse(3, {
          state: "ready",
          url: "http://127.0.0.1:49333",
          workspacePath: "/tmp/demo",
          pid: 9333,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(events).toHaveLength(2);

      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves JSON-RPC error data on DaemonRpcClientError and streams WebSocket models.downloadProgress & models.status events cleanly via Sec-WebSocket-Protocol", async () => {
    const token = "e".repeat(64);
    let createdUrl = "";
    let createdProtocols: string | string[] | undefined;
    const socketListeners: Record<string, Array<(ev: { data?: string }) => void>> = {
      open: [],
      message: [],
      close: [],
      error: [],
    };
    const closedMock = vi.fn();

    class MockWebSocket {
      readyState = 1;
      constructor(url: string, protocols?: string | string[]) {
        createdUrl = url;
        createdProtocols = protocols;
      }
      addEventListener(type: string, cb: (ev: { data?: string }) => void) {
        socketListeners[type]?.push(cb);
      }
      removeEventListener(type: string, cb: (ev: { data?: string }) => void) {
        const list = socketListeners[type];
        if (list) {
          socketListeners[type] = list.filter((fn) => fn !== cb);
        }
      }
      close() {
        this.readyState = 3;
        closedMock();
      }
    }

    const invokeImpl = vi.fn(async () => ({
      pid: 4242,
      host: "127.0.0.1",
      port: 49222,
      token,
    }));

    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
      if (body.method === "models.load") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32603,
              message: "Oversize Red-fit model requires confirmation",
              data: { code: "OVERSIZE_MODEL", modelId: "big-32b" },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return jsonRpcOkResponse(body.id, []);
    });

    const client = createDaemonClient({
      invokeImpl,
      fetchImpl,
      enablePolling: false,
      webSocketImpl: MockWebSocket,
    });

    const received: DaemonEvent[] = [];
    const unsubscribe = client.onEvent((evt) => {
      received.push(evt);
    });

    await vi.waitFor(() => {
      expect(createdUrl).toBe("ws://127.0.0.1:49222/ws");
    });
    expect(createdUrl).not.toContain(token);
    expect(createdProtocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${token}`]);

    for (const cb of socketListeners.message ?? []) {
      cb({
        data: JSON.stringify({
          method: "models.downloadProgress",
          params: {
            downloadId: "dl-1",
            target: "model",
            fileName: "qwen.gguf",
            receivedBytes: 512,
            totalBytes: 1024,
            percent: 50,
            state: "downloading",
            error: null,
          },
        }),
      });
      cb({
        data: JSON.stringify({
          method: "models.status",
          params: {
            state: "ready",
            modelId: "qwen-1.5b",
            modelName: "Qwen 1.5B",
            port: 49900,
            baseUrl: "http://127.0.0.1:49900",
            pid: 7777,
            ctxSize: 8192,
            estimatedRamMb: 1400,
            tokensPerSec: 44.2,
            lastUsedAt: "2026-11-29T00:00:00.000Z",
          },
        }),
      });
    }

    expect(received.map((e) => e.method)).toEqual(["models.downloadProgress", "models.status"]);

    const rpc = createModelHubRpc(client);
    await expect(rpc.loadModel({ id: "big-32b" })).rejects.toMatchObject({
      name: DaemonRpcClientError.name,
      data: { code: "OVERSIZE_MODEL", modelId: "big-32b" },
    });

    unsubscribe();
    expect(closedMock).toHaveBeenCalledTimes(1);
    expect(typeof pickNativeFile).toBe("function");
  });

  it("uses globalThis.WebSocket with Sec-WebSocket-Protocol when enableWebSocket is true", async () => {
    const token = "f".repeat(64);
    let capturedUrl = "";
    let capturedProtocols: string | string[] | undefined;

    class GlobalMockWs {
      readyState = 1;
      constructor(url: string, protocols?: string | string[]) {
        capturedUrl = url;
        capturedProtocols = protocols;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {
        this.readyState = 3;
      }
    }

    vi.stubGlobal("WebSocket", GlobalMockWs);
    try {
      const client = createDaemonClient({
        invokeImpl: async () => ({ pid: 99, host: "127.0.0.1", port: 49225, token }),
        fetchImpl: async () => jsonRpcOkResponse(1, {}),
        enablePolling: false,
        enableWebSocket: true,
      });
      const unsub = client.onEvent(() => {});
      await vi.waitFor(() => {
        expect(capturedUrl).toBe("ws://127.0.0.1:49225/ws");
      });
      expect(capturedUrl).not.toContain(token);
      expect(capturedProtocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${token}`]);
      unsub();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("regression (Fix Round 2): survives StrictMode rapid unsubscribe + immediate resubscribe while resolveConnection is pending", async () => {
    const token = "1".repeat(64);
    const connDeferred = makeDeferred<{ pid: number; host: string; port: number; token: string }>();
    const createdSockets: Array<{
      url: string;
      protocols: string | string[] | undefined;
      listeners: Record<string, Array<(ev: { data?: string }) => void>>;
    }> = [];

    class StrictMockWs {
      readyState = 1;
      listeners: Record<string, Array<(ev: { data?: string }) => void>> = {
        open: [],
        message: [],
        close: [],
        error: [],
      };
      constructor(url: string, protocols?: string | string[]) {
        createdSockets.push({ url, protocols, listeners: this.listeners });
      }
      addEventListener(type: string, cb: (ev: { data?: string }) => void) {
        this.listeners[type]?.push(cb);
      }
      removeEventListener(type: string, cb: (ev: { data?: string }) => void) {
        const list = this.listeners[type];
        if (list) this.listeners[type] = list.filter((fn) => fn !== cb);
      }
      close() {
        this.readyState = 3;
      }
    }

    const client = createDaemonClient({
      invokeImpl: async () => connDeferred.promise,
      fetchImpl: async () => jsonRpcOkResponse(1, {}),
      enablePolling: false,
      webSocketImpl: StrictMockWs,
    });

    const received: DaemonEvent[] = [];
    // Simulate React StrictMode mount -> cleanup -> remount BEFORE resolveConnection settles
    const unsub1 = client.onEvent(() => {});
    unsub1();
    const unsub2 = client.onEvent((evt) => {
      received.push(evt);
    });

    connDeferred.resolve({ pid: 7001, host: "127.0.0.1", port: 49310, token });

    await vi.waitFor(() => {
      expect(createdSockets).toHaveLength(1);
    });
    expect(createdSockets[0]?.url).toBe("ws://127.0.0.1:49310/ws");
    expect(createdSockets[0]?.protocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${token}`]);

    for (const cb of createdSockets[0]?.listeners.message ?? []) {
      cb({
        data: JSON.stringify({
          method: "models.downloadProgress",
          params: {
            downloadId: "dl-strict",
            target: "model",
            fileName: "strict.gguf",
            receivedBytes: 100,
            totalBytes: 200,
            percent: 50,
            state: "downloading",
            error: null,
          },
        }),
      });
    }
    expect(received.map((e) => e.method)).toEqual(["models.downloadProgress"]);

    unsub2();
  });

  it("regression (Fix Round 2): invalidates stale daemon connection on unexpected WS close/error and reconnects with fresh port/token, plus cancels pending timer on unsubscribe", async () => {
    const staleToken = "a".repeat(64);
    const freshToken = "b".repeat(64);
    const thirdToken = "c".repeat(64);
    let discoveryCall = 0;

    const invokeImpl = vi.fn(async () => {
      discoveryCall += 1;
      if (discoveryCall === 1) {
        return { pid: 101, host: "127.0.0.1", port: 49401, token: staleToken };
      }
      if (discoveryCall === 2) {
        return { pid: 202, host: "127.0.0.1", port: 49402, token: freshToken };
      }
      return { pid: 303, host: "127.0.0.1", port: 49403, token: thirdToken };
    });

    const instances: Array<{
      url: string;
      protocols: string | string[] | undefined;
      emit: (type: "open" | "message" | "close" | "error", ev?: { data?: string }) => void;
    }> = [];

    class ReconnectMockWs {
      readyState = 0;
      private listeners: Record<string, Array<(ev: { data?: string }) => void>> = {
        open: [],
        message: [],
        close: [],
        error: [],
      };
      constructor(url: string, protocols?: string | string[]) {
        instances.push({
          url,
          protocols,
          emit: (type, ev = {}) => {
            if (type === "open") this.readyState = 1;
            if (type === "close") this.readyState = 3;
            for (const fn of [...(this.listeners[type] ?? [])]) {
              fn(ev);
            }
          },
        });
      }
      addEventListener(type: string, cb: (ev: { data?: string }) => void) {
        this.listeners[type]?.push(cb);
      }
      removeEventListener(type: string, cb: (ev: { data?: string }) => void) {
        const list = this.listeners[type];
        if (list) this.listeners[type] = list.filter((fn) => fn !== cb);
      }
      close() {
        this.readyState = 3;
      }
    }

    const client = createDaemonClient({
      invokeImpl,
      fetchImpl: async () => jsonRpcOkResponse(1, {}),
      enablePolling: false,
      webSocketImpl: ReconnectMockWs,
      wsReconnectBaseDelayMs: 15,
      wsReconnectMaxDelayMs: 60,
    });

    const events: DaemonEvent[] = [];
    const unsubscribe = client.onEvent((evt) => {
      events.push(evt);
    });

    await vi.waitFor(() => {
      expect(instances).toHaveLength(1);
    });
    expect(instances[0]?.url).toBe("ws://127.0.0.1:49401/ws");
    expect(instances[0]?.protocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${staleToken}`]);

    // 1. Handshake failure before "open" (error + close): must invalidate cache & reconnect with fresh discovery
    instances[0]?.emit("error");
    instances[0]?.emit("close");

    await vi.waitFor(() => {
      expect(instances).toHaveLength(2);
    });
    expect(discoveryCall).toBe(2);
    expect(instances[1]?.url).toBe("ws://127.0.0.1:49402/ws");
    expect(instances[1]?.protocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${freshToken}`]);

    // Open succeeds and delivers live events
    instances[1]?.emit("open");
    instances[1]?.emit("message", {
      data: JSON.stringify({
        method: "models.downloadProgress",
        params: {
          downloadId: "dl-rec",
          target: "model",
          fileName: "recovered.gguf",
          receivedBytes: 500,
          totalBytes: 500,
          percent: 100,
          state: "completed",
          error: null,
        },
      }),
    });
    expect(events.map((e) => e.method)).toEqual(["models.downloadProgress"]);

    // 2. Drop mid-session AFTER "open" (daemon restart) -> reconnects with 3rd port/token
    instances[1]?.emit("close");
    await vi.waitFor(() => {
      expect(instances).toHaveLength(3);
    });
    expect(discoveryCall).toBe(3);
    expect(instances[2]?.url).toBe("ws://127.0.0.1:49403/ws");
    expect(instances[2]?.protocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${thirdToken}`]);

    // 3. Drop again and unsubscribe before backoff timer fires -> timer cancelled cleanly
    instances[2]?.emit("close");
    unsubscribe();

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(instances).toHaveLength(3);
    expect(discoveryCall).toBe(3);
  });

  it("keeps exponential backoff when WS opens and drops immediately below min-uptime threshold", async () => {
    vi.useFakeTimers();
    try {
      const instances: Array<{ emit: (event: string) => void }> = [];

      class ImmediateDropWs {
        private readonly listeners = new Map<string, Set<() => void>>();
        constructor(_url: string, _protocols?: string | string[]) {
          instances.push(this);
        }
        addEventListener(type: string, cb: () => void): void {
          const set = this.listeners.get(type) ?? new Set();
          set.add(cb);
          this.listeners.set(type, set);
        }
        removeEventListener(type: string, cb: () => void): void {
          this.listeners.get(type)?.delete(cb);
        }
        emit(type: string): void {
          for (const cb of this.listeners.get(type) ?? []) {
            cb();
          }
        }
        close(): void {}
      }

      const client = createDaemonClient({
        invokeImpl: async () => ({ host: "127.0.0.1", port: 49500, token: "t".repeat(64) }),
        enablePolling: false,
        webSocketImpl: ImmediateDropWs as never,
        wsReconnectBaseDelayMs: 100,
        wsReconnectMaxDelayMs: 1000,
      });

      const unsub = client.onEvent(() => {});
      await vi.advanceTimersByTimeAsync(1);
      expect(instances).toHaveLength(1);

      // Open and immediately drop (< 2000ms) -> 1st reconnect at 100ms
      instances[0]?.emit("open");
      instances[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(99);
      expect(instances).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(instances).toHaveLength(2);

      // Open and immediately drop again -> backoff MUST double to 200ms (not reset to 100ms)
      instances[1]?.emit("open");
      instances[1]?.emit("close");
      await vi.advanceTimersByTimeAsync(100);
      expect(instances).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(100);
      expect(instances).toHaveLength(3);

      unsub();
    } finally {
      vi.useRealTimers();
    }
  });

  it("coalesces concurrent RPC connection-refresh retries into a single get_daemon_connection invoke", async () => {
    const staleToken = "d".repeat(64);
    const freshToken = "e".repeat(64);
    let invokeCount = 0;

    const invokeImpl = vi.fn(async () => {
      invokeCount += 1;
      await Promise.resolve();
      if (invokeCount === 1) {
        return { pid: 11, host: "127.0.0.1", port: 49701, token: staleToken };
      }
      return { pid: 22, host: "127.0.0.1", port: 49702, token: freshToken };
    });

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(":49701")) {
        throw new Error("ECONNREFUSED stale port");
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
      return jsonRpcOkResponse(body.id, { ok: true, method: body.method });
    });

    const client = createDaemonClient({ invokeImpl, fetchImpl, enablePolling: false });
    await expect(client.call("daemon.status")).resolves.toEqual({
      ok: true,
      method: "daemon.status",
    });
    expect(invokeCount).toBe(2);

    // Next burst fails on stale port? Reset with another stale -> fresh transition under 5 concurrent calls
    invokeCount = 10;
    const stale2 = "f".repeat(64);
    const fresh2 = "0".repeat(64);
    const invokeImpl2 = vi.fn(async () => {
      invokeCount += 1;
      await new Promise((r) => setTimeout(r, 10));
      if (invokeCount === 11) {
        return { pid: 33, host: "127.0.0.1", port: 49703, token: stale2 };
      }
      return { pid: 44, host: "127.0.0.1", port: 49704, token: fresh2 };
    });
    const fetchImpl2 = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes(":49703")) {
        throw new Error("ECONNREFUSED stale2");
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
      return jsonRpcOkResponse(body.id, { ok: true, method: body.method });
    });

    const client2 = createDaemonClient({
      invokeImpl: invokeImpl2,
      fetchImpl: fetchImpl2,
      enablePolling: false,
    });
    const results = await Promise.all([
      client2.call("daemon.status"),
      client2.call("hardware.snapshot"),
      client2.call("projects.list"),
      client2.call("settings.get"),
      client2.call("ide.status"),
    ]);
    expect(results).toHaveLength(5);
    // 1 initial invoke + ONLY 1 coalesced refresh invoke (not 5!)
    expect(invokeImpl2).toHaveBeenCalledTimes(2);
  });

  it("isTauriRuntime returns false when __TAURI_INTERNALS__ or __TAURI__ is undefined/null", () => {
    const win = window as unknown as Record<string, unknown>;
    const prevInternals = win.__TAURI_INTERNALS__;
    const prevTauri = win.__TAURI__;
    try {
      Reflect.deleteProperty(win, "__TAURI_INTERNALS__");
      Reflect.deleteProperty(win, "__TAURI__");
      expect(isTauriRuntime()).toBe(false);

      win.__TAURI_INTERNALS__ = undefined;
      expect(isTauriRuntime()).toBe(false);

      win.__TAURI_INTERNALS__ = null;
      expect(isTauriRuntime()).toBe(false);

      win.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null) };
      expect(isTauriRuntime()).toBe(true);
    } finally {
      if (prevInternals === undefined) {
        Reflect.deleteProperty(win, "__TAURI_INTERNALS__");
      } else {
        win.__TAURI_INTERNALS__ = prevInternals;
      }
      if (prevTauri === undefined) {
        Reflect.deleteProperty(win, "__TAURI__");
      } else {
        win.__TAURI__ = prevTauri;
      }
    }
  });
});
