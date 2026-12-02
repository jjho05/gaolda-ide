import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BrowserNotInstalledError,
  BrowserOfflineBlockedError,
  BrowserPreviewController,
  type CdpClientTransport,
  detectListeningLocalPorts,
  extractLocalPortsFromText,
  isLoopbackPreviewUrl,
} from "../src/browser-preview.js";
import {
  SpecGraphCycleError,
  SpecGraphNotExecutableError,
  createSpecNode,
  loadSpecGraph,
  selectReadyNodesForDispatch,
  updateSpecNode,
} from "../src/spec-graph.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("Dual Spec Graph (Navigator + Executable DAG + Bidirectional Markdown Sync)", () => {
  it("loads .gaolda/specs/*.md, preserves Markdown body on bidirectional updates, enforces DAG mode & profile concurrency, and detects cycles", () => {
    const repo = makeTempDir("gaolda-spec-graph-");

    createSpecNode(repo, {
      id: "task-api",
      title: "Build API Layer",
      dependsOn: [],
      status: "done",
      agentProfile: "architect",
      body: "## Details\n\nKeep this Markdown body verbatim.",
    });

    createSpecNode(repo, {
      id: "task-ui",
      title: "Build UI",
      dependsOn: ["task-api"],
      status: "pending",
      agentProfile: "frontend",
      body: "Depends on task-api.",
    });

    createSpecNode(repo, {
      id: "task-e2e",
      title: "Run E2E",
      dependsOn: ["task-ui"],
      status: "pending",
      agentProfile: "qa",
      body: "Depends on task-ui.",
    });

    // Navigator mode computes graph but blocks DAG dispatch
    const navSnap = loadSpecGraph({
      projectId: "proj-1",
      repoPath: repo,
      mode: "navigator",
      profile: "eco",
    });
    expect(navSnap.topologicalOrder).toEqual(["task-api", "task-ui", "task-e2e"]);
    expect(navSnap.cyclePaths).toEqual([]);
    expect(navSnap.nodes.find((n) => n.id === "task-ui")?.unblocked).toBe(true);
    expect(navSnap.nodes.find((n) => n.id === "task-e2e")?.unblocked).toBe(false);
    expect(() => selectReadyNodesForDispatch(navSnap)).toThrow(SpecGraphNotExecutableError);

    // Executable DAG mode selects ready unblocked nodes respecting Eco=1 vs Balanced=3 concurrency
    createSpecNode(repo, {
      id: "task-docs",
      title: "Write Docs",
      dependsOn: ["task-api"],
      status: "ready",
      agentProfile: "writer",
      body: "Independent of UI.",
    });

    const dagEco = loadSpecGraph({
      projectId: "proj-1",
      repoPath: repo,
      mode: "dag",
      profile: "eco",
    });
    expect(selectReadyNodesForDispatch(dagEco)).toEqual(["task-docs"]);

    const dagBalanced = loadSpecGraph({
      projectId: "proj-1",
      repoPath: repo,
      mode: "dag",
      profile: "balanced",
    });
    expect(selectReadyNodesForDispatch(dagBalanced)).toEqual(["task-docs", "task-ui"]);

    // Bidirectional Markdown writeback preserves body verbatim
    updateSpecNode(repo, {
      nodeId: "task-api",
      status: "done",
      worktree: "gaolda/task-api",
    });
    const rawApiMd = fs.readFileSync(path.join(repo, ".gaolda", "specs", "task-api.md"), "utf8");
    expect(rawApiMd).toContain("worktree: gaolda/task-api");
    expect(rawApiMd).toContain("Keep this Markdown body verbatim.");

    // Introduce a cycle (task-api -> task-e2e -> task-ui -> task-api) -> detected & dispatch blocked
    updateSpecNode(repo, {
      nodeId: "task-api",
      dependsOn: ["task-e2e"],
    });
    const cyclicSnap = loadSpecGraph({
      projectId: "proj-1",
      repoPath: repo,
      mode: "dag",
      profile: "balanced",
    });
    expect(cyclicSnap.cyclePaths.length).toBeGreaterThan(0);
    expect(() => selectReadyNodesForDispatch(cyclicSnap)).toThrow(SpecGraphCycleError);
  });
});

describe("Browser Preview On-Demand (CDP over System Browsers + Offline Mode Guard)", () => {
  it("validates loopback URLs, extracts ports from terminal logs, and probes live localhost listeners", async () => {
    expect(isLoopbackPreviewUrl("http://127.0.0.1:5173/app")).toBe(true);
    expect(isLoopbackPreviewUrl("http://localhost:3000")).toBe(true);
    expect(isLoopbackPreviewUrl("about:blank")).toBe(true);
    expect(isLoopbackPreviewUrl("https://example.com")).toBe(false);

    expect(
      extractLocalPortsFromText(
        "VITE ready at http://localhost:5173/ and API http://127.0.0.1:8787",
      ),
    ).toEqual([5173, 8787]);

    const srv = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end("ok");
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const addr = srv.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    try {
      const listening = await detectListeningLocalPorts([port]);
      expect(listening).toEqual([port]);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("manages lazy CDP lifecycle, console/network buffers, screenshots, DOM snapshot, and blocks remote URLs in Offline Mode", async () => {
    let offline = false;
    const listeners = new Set<(method: string, params: Record<string, unknown>) => void>();
    const killFn = vi.fn(async () => {});

    const fakeCdp: CdpClientTransport = {
      async send(method, params) {
        if (method === "Page.navigate") {
          for (const l of listeners) {
            l("Network.requestWillBeSent", {
              requestId: "r1",
              request: { method: "GET", url: String(params?.url ?? "") },
              type: "Document",
            });
            l("Network.responseReceived", { requestId: "r1", response: { status: 200 } });
            l("Runtime.consoleAPICalled", {
              type: "info",
              args: [{ value: "App hydrated cleanly" }],
            });
          }
          return {};
        }
        if (method === "Page.captureScreenshot") {
          return {
            data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          };
        }
        if (method === "Runtime.evaluate") {
          return {
            result: {
              value: JSON.stringify({
                url: "http://127.0.0.1:5173/",
                title: "Local App",
                elementCount: 42,
                headings: ["Welcome"],
                textExcerpt: "Welcome to Local App",
              }),
            },
          };
        }
        return {};
      },
      onEvent(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async close() {},
    };

    const ctrl = new BrowserPreviewController({
      isOfflineMode: () => offline,
      discoverBrowsers: () => [
        {
          id: "chrome",
          name: "Google Chrome",
          executablePath: "/mock/chrome",
          available: true,
        },
      ],
      launchAdapter: async () => ({
        pid: 42424,
        cdp: fakeCdp,
        kill: killFn,
      }),
    });

    expect(ctrl.status().state).toBe("stopped");
    const running = await ctrl.launch({ url: "http://127.0.0.1:5173/" });
    expect(running.state).toBe("running");
    expect(running.browserName).toBe("Google Chrome");
    expect(ctrl.consoleEntries().some((c) => c.text.includes("App hydrated"))).toBe(true);
    expect(ctrl.networkEntries()[0]?.status).toBe(200);

    const shot = await ctrl.screenshot();
    expect(shot.mimeType).toBe("image/png");
    expect(shot.base64Data.length).toBeGreaterThan(20);

    const dom = await ctrl.domSnapshot();
    expect(dom.title).toBe("Local App");
    expect(dom.elementCount).toBe(42);

    // Offline Mode blocks remote navigation while allowing loopback
    offline = true;
    await expect(ctrl.navigate("https://example.com")).rejects.toThrow(BrowserOfflineBlockedError);
    const localNav = await ctrl.navigate("http://localhost:3000/");
    expect(localNav.activeUrl).toBe("http://localhost:3000/");

    const stopped = await ctrl.stop();
    expect(stopped.state).toBe("stopped");
    expect(killFn).toHaveBeenCalledTimes(1);

    // Missing system browser fails cleanly with BrowserNotInstalledError
    const noBrowserCtrl = new BrowserPreviewController({
      discoverBrowsers: () => [
        { id: "chrome", name: "Google Chrome", executablePath: null, available: false },
      ],
    });
    await expect(noBrowserCtrl.launch()).rejects.toThrow(BrowserNotInstalledError);
  });
});
