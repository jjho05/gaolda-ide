import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BrowserCandidate,
  BrowserDomSnapshot,
  BrowserPreviewStatus,
  BrowserScreenshot,
  DaemonDiscovery,
  SpecDispatchResult,
  SpecGraphSnapshot,
  WorktreeEntry,
} from "@gaolda/contracts";
import { type CdpClientTransport, defaultGitRunner } from "@gaolda/orchestrator";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type DaemonServer, createDaemonServer } from "../src/server.js";

const tempDirs: string[] = [];
let activeServer: DaemonServer | null = null;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (activeServer) {
    await activeServer.stop();
    activeServer = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

async function callRpc<T>(
  info: DaemonDiscovery,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(`http://${info.host}:${info.port}/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error) {
    throw new Error(body.error.message);
  }
  return body.result as T;
}

describe("daemon Milestone 4 end-to-end RPC integration (Dual Spec Graph + Browser Preview)", () => {
  it("wires specs.* bidirectional Markdown DAG + browser.* CDP preview + offline guard + stop() cleanup", async () => {
    const runDir = makeTempDir("gaolda-m4-run-");
    const repoDir = makeTempDir("gaolda-m4-repo-");
    const killBrowser = vi.fn(async () => {});

    const fakeCdp: CdpClientTransport = {
      async send(method) {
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
                title: "Gaolda Preview",
                elementCount: 18,
                headings: ["Preview OK"],
                textExcerpt: "Preview OK",
              }),
            },
          };
        }
        return {};
      },
      onEvent() {
        return () => {};
      },
      async close() {},
    };

    activeServer = createDaemonServer({
      runDir,
      dbPath: path.join(runDir, "gaolda.sqlite"),
      theiaSettingsPath: path.join(runDir, ".theia", "settings.json"),
      homeDir: runDir,
      browserOptions: {
        discoverBrowsers: () => [
          {
            id: "chrome",
            name: "Google Chrome",
            executablePath: "/mock/chrome",
            available: true,
          },
        ],
        launchAdapter: async () => ({
          pid: 55111,
          cdp: fakeCdp,
          kill: killBrowser,
        }),
      },
    });
    const info = await activeServer.start();

    // Initialize real Git repo with an initial commit so specs.dispatchReady creates real worktrees
    await defaultGitRunner(repoDir, ["init", "-b", "main"]);
    await defaultGitRunner(repoDir, ["config", "user.email", "test@gaolda.local"]);
    await defaultGitRunner(repoDir, ["config", "user.name", "Gaolda Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Demo Repo\n", "utf8");
    await defaultGitRunner(repoDir, ["add", "README.md"]);
    await defaultGitRunner(repoDir, ["commit", "-m", "init"]);

    const project = await callRpc<{ id: string }>(info, "projects.register", {
      path: repoDir,
      name: "demo-m4",
    });

    // 1. Dual Spec Graph: create nodes, switch to DAG mode, dispatch ready node
    await callRpc<SpecGraphSnapshot>(info, "specs.create", {
      projectId: project.id,
      id: "spec-schema",
      title: "Define Schema",
      status: "done",
      body: "Schema spec body.",
    });
    await callRpc<SpecGraphSnapshot>(info, "specs.create", {
      projectId: project.id,
      id: "spec-api",
      title: "Implement API",
      dependsOn: ["spec-schema"],
      status: "ready",
      body: "API spec body.",
    });

    const dagSnap = await callRpc<SpecGraphSnapshot>(info, "specs.setMode", {
      projectId: project.id,
      mode: "dag",
    });
    expect(dagSnap.mode).toBe("dag");
    expect(dagSnap.topologicalOrder).toEqual(["spec-schema", "spec-api"]);

    const dispatched = await callRpc<SpecDispatchResult>(info, "specs.dispatchReady", {
      projectId: project.id,
      dryRun: true,
    });
    expect(dispatched.dispatchedNodeIds).toEqual(["spec-api"]);
    expect(dispatched.snapshot.nodes.find((n) => n.id === "spec-api")?.status).toBe("running");

    // Dispatched spec node must register an isolated worktree in Milestone 3 worktrees store
    const registeredWorktrees = await callRpc<WorktreeEntry[]>(info, "worktrees.list", {
      projectId: project.id,
    });
    expect(
      registeredWorktrees.some((wt) => wt.taskId === "spec-api" && wt.branch === "gaolda/spec-api"),
    ).toBe(true);

    // Marking the node done unblocks downstream nodes and finalizes spec_graph_runs
    const doneSnap = await callRpc<SpecGraphSnapshot>(info, "specs.updateNode", {
      projectId: project.id,
      nodeId: "spec-api",
      status: "done",
    });
    expect(doneSnap.nodes.find((n) => n.id === "spec-api")?.status).toBe("done");

    // 2. Browser Preview On-Demand: discover, launch, screenshot, DOM snapshot, offline guard
    const candidates = await callRpc<BrowserCandidate[]>(info, "browser.discover", {});
    expect(candidates[0]?.available).toBe(true);

    const launched = await callRpc<BrowserPreviewStatus>(info, "browser.launch", {
      url: "http://127.0.0.1:5173/",
    });
    expect(launched.state).toBe("running");

    const shot = await callRpc<BrowserScreenshot>(info, "browser.screenshot", {});
    expect(shot.mimeType).toBe("image/png");

    const dom = await callRpc<BrowserDomSnapshot>(info, "browser.domSnapshot", {});
    expect(dom.title).toBe("Gaolda Preview");

    // Offline Mode blocks external URLs via daemon browser.navigate
    await callRpc(info, "settings.set", { offlineMode: true });
    await expect(callRpc(info, "browser.navigate", { url: "https://example.org" })).rejects.toThrow(
      /Offline Mode/i,
    );

    // Milestone 5: projects.listFiles + models.runtimeCatalog
    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, "node_modules", "ignored-pkg"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "src", "app.ts"), "export const ok = true;\n", "utf8");
    fs.writeFileSync(
      path.join(repoDir, "node_modules", "ignored-pkg", "index.js"),
      "module.exports = {};\n",
      "utf8",
    );

    const fileList = await callRpc<{ projectId: string; files: string[]; truncated: boolean }>(
      info,
      "projects.listFiles",
      { projectId: project.id, query: "app" },
    );
    expect(fileList.projectId).toBe(project.id);
    expect(fileList.files).toContain("src/app.ts");
    expect(fileList.files.some((f) => f.includes("node_modules"))).toBe(false);

    const runtimeCatalog = await callRpc<
      Array<{ id: string; recommended: boolean; downloadUrl: string }>
    >(info, "models.runtimeCatalog", {});
    expect(runtimeCatalog.length).toBeGreaterThanOrEqual(4);
    expect(runtimeCatalog.some((r) => r.recommended)).toBe(true);

    // Daemon stop cleanly stops running browser preview
    await activeServer.stop();
    activeServer = null;
    expect(killBrowser).toHaveBeenCalledTimes(1);
  });

  it("Sprint 3: specs.dispatchReady spawns real worker CLI inside isolated worktree, auto-transitions to review/failed, and publishes .gaolda/bus/ events", async () => {
    const runDir = makeTempDir("gaolda-m4-worker-run-");
    const repoDir = makeTempDir("gaolda-m4-worker-repo-");

    activeServer = createDaemonServer({
      runDir,
      dbPath: path.join(runDir, "gaolda.sqlite"),
      theiaSettingsPath: path.join(runDir, ".theia", "settings.json"),
      homeDir: runDir,
    });
    const info = await activeServer.start();

    await defaultGitRunner(repoDir, ["init", "-b", "main"]);
    await defaultGitRunner(repoDir, ["config", "user.email", "test@gaolda.local"]);
    await defaultGitRunner(repoDir, ["config", "user.name", "Gaolda Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Worker Repo\n", "utf8");

    // Deterministic worker harness scripts (exit 0 vs exit 1)
    const workerOkScript = path.join(runDir, "worker-ok.mjs");
    fs.writeFileSync(
      workerOkScript,
      `console.log(JSON.stringify({ type: "assistant", text: "Completed in " + process.cwd() }));\nprocess.exit(0);\n`,
      "utf8",
    );
    const workerFailScript = path.join(runDir, "worker-fail.mjs");
    fs.writeFileSync(
      workerFailScript,
      `console.error("simulated worker failure");\nprocess.exit(1);\n`,
      "utf8",
    );

    const harnessesDir = path.join(repoDir, ".gaolda", "harnesses");
    fs.mkdirSync(harnessesDir, { recursive: true });
    fs.writeFileSync(
      path.join(harnessesDir, "mock-ok.json"),
      JSON.stringify({
        id: "mock-ok",
        kind: "custom",
        displayName: "Mock OK Worker",
        command: process.execPath,
        structuredArgs: [workerOkScript],
        promptArgFlag: null,
        resumeArgFlag: null,
        ptyArgs: [],
        protocol: "ndjson",
        envAllowlist: [],
      }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(harnessesDir, "mock-fail.json"),
      JSON.stringify({
        id: "mock-fail",
        kind: "custom",
        displayName: "Mock Fail Worker",
        command: process.execPath,
        structuredArgs: [workerFailScript],
        promptArgFlag: null,
        resumeArgFlag: null,
        ptyArgs: [],
        protocol: "ndjson",
        envAllowlist: [],
      }),
      "utf8",
    );

    await defaultGitRunner(repoDir, ["add", "."]);
    await defaultGitRunner(repoDir, ["commit", "-m", "init with harnesses"]);

    const project = await callRpc<{ id: string }>(info, "projects.register", {
      path: repoDir,
      name: "worker-m4",
    });
    await callRpc(info, "trust.grant", { projectId: project.id });

    await callRpc<SpecGraphSnapshot>(info, "specs.create", {
      projectId: project.id,
      id: "spec-ok",
      title: "Succeeding Spec",
      status: "ready",
      body: "Verify auto-transition to review.",
    });
    await callRpc<SpecGraphSnapshot>(info, "specs.setMode", {
      projectId: project.id,
      mode: "dag",
    });

    const dispatchedOk = await callRpc<SpecDispatchResult>(info, "specs.dispatchReady", {
      projectId: project.id,
      cliId: "mock-ok",
    });
    expect(dispatchedOk.dispatchedNodeIds).toEqual(["spec-ok"]);

    // Wait for worker exit -> automatic transition to "review" + bus event
    const deadlineOk = Date.now() + 5_000;
    let statusOk = "running";
    while (statusOk === "running" && Date.now() < deadlineOk) {
      const snap = await callRpc<SpecGraphSnapshot>(info, "specs.load", { projectId: project.id });
      statusOk = snap.nodes.find((n) => n.id === "spec-ok")?.status ?? "running";
      if (statusOk === "running") {
        await new Promise((r) => setTimeout(r, 40));
      }
    }
    expect(statusOk).toBe("review");

    // Failing worker auto-transitions to "failed" + publishes spec.failed
    await callRpc<SpecGraphSnapshot>(info, "specs.create", {
      projectId: project.id,
      id: "spec-fail",
      title: "Failing Spec",
      status: "ready",
      body: "Verify auto-transition to failed.",
    });
    await callRpc<SpecDispatchResult>(info, "specs.dispatchReady", {
      projectId: project.id,
      cliId: "mock-fail",
    });
    const deadlineFail = Date.now() + 5_000;
    let statusFail = "running";
    while (statusFail === "running" && Date.now() < deadlineFail) {
      const snap = await callRpc<SpecGraphSnapshot>(info, "specs.load", { projectId: project.id });
      statusFail = snap.nodes.find((n) => n.id === "spec-fail")?.status ?? "running";
      if (statusFail === "running") {
        await new Promise((r) => setTimeout(r, 40));
      }
    }
    expect(statusFail).toBe("failed");

    const bus = await callRpc<Array<{ topic: string; payload: Record<string, unknown> }>>(
      info,
      "bus.list",
      { projectId: project.id },
    );
    expect(bus.some((m) => m.topic === "spec.completed" && m.payload.nodeId === "spec-ok")).toBe(
      true,
    );
    expect(bus.some((m) => m.topic === "spec.failed" && m.payload.nodeId === "spec-fail")).toBe(
      true,
    );
  });
});
