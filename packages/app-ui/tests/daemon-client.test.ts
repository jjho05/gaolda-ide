import { describe, expect, it, vi } from "vitest";
import { createDaemonClient } from "../src/services/daemonClient.js";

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
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: [{ id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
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
});
