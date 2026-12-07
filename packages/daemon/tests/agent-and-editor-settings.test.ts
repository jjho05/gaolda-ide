import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentHostController, EnsureAgentHostOptions } from "@gaolda/agent-harness";
import type { AgentHostStatus } from "@gaolda/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { syncEmbeddedWorkbenchDefaults } from "../src/editor-settings.js";
import { createDaemonServer } from "../src/server.js";

function createFakeAgentController() {
  let state: AgentHostStatus = {
    state: "hibernated",
    url: null,
    workspacePath: null,
    pid: null,
    engine: "deepseek-harness",
  };
  const calls: Array<{ method: string; workspacePath?: string; opts?: EnsureAgentHostOptions }> =
    [];

  const controller: AgentHostController = {
    status: () => ({ ...state }),
    async ensureRunning(workspacePath, opts) {
      calls.push({ method: "ensureRunning", workspacePath, ...(opts ? { opts } : {}) });
      state = {
        state: "ready",
        url: "http://127.0.0.1:44999/?gaolda_embed=testsecret",
        workspacePath,
        pid: 99123,
        engine: "deepseek-harness",
      };
      return { ...state };
    },
    async retargetWorkspace(workspacePath, opts) {
      return this.ensureRunning(workspacePath, opts);
    },
    async hibernate() {
      calls.push({ method: "hibernate" });
      state = {
        state: "hibernated",
        url: null,
        workspacePath: null,
        pid: null,
        engine: "deepseek-harness",
      };
    },
  };

  return { controller, calls };
}

async function rpc(
  discovery: { host: string; port: number; token: string },
  method: string,
  params: Record<string, unknown> = {},
) {
  const res = await fetch(`http://${discovery.host}:${discovery.port}/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${discovery.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await res.json()) as { result?: unknown; error?: { code: number; message: string } };
}

describe("daemon agent.* and editorSettings.* RPCs", () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("manages lazy DeepSeek Harness lifecycle and hibernates on daemon.stop", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-daemon-agent-"));
    tmpDirs.push(tmpDir);
    const fakeAgent = createFakeAgentController();
    const server = createDaemonServer({
      runDir: path.join(tmpDir, "run"),
      theiaSettingsPath: path.join(tmpDir, ".theia", "settings.json"),
      agentController: fakeAgent.controller,
    });
    const discovery = await server.start();

    try {
      const reg = await rpc(discovery, "projects.register", {
        path: path.join(tmpDir, "demo-repo"),
        name: "demo-repo",
      });
      const project = reg.result as { id: string; path: string };

      const initial = await rpc(discovery, "agent.status");
      expect((initial.result as AgentHostStatus).state).toBe("hibernated");

      const ensured = await rpc(discovery, "agent.ensure", { projectId: project.id });
      const status = ensured.result as AgentHostStatus;
      expect(status.state).toBe("ready");
      expect(status.engine).toBe("deepseek-harness");
      expect(status.workspacePath).toBe(project.path);

      const daemonSt = await rpc(discovery, "daemon.status");
      expect((daemonSt.result as { agentHost: AgentHostStatus }).agentHost.state).toBe("ready");

      const hib = await rpc(discovery, "agent.hibernate");
      expect((hib.result as AgentHostStatus).state).toBe("hibernated");
    } finally {
      await server.stop();
    }
    expect(fakeAgent.calls.some((c) => c.method === "hibernate")).toBe(true);
  });

  it("reads and atomically writes real Theia settings.json while preserving unrelated keys", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-daemon-edset-"));
    tmpDirs.push(tmpDir);
    const settingsPath = path.join(tmpDir, ".theia", "settings.json");
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ "prettier.semi": false, "editor.fontSize": 15 }, null, 2),
      "utf8",
    );

    const server = createDaemonServer({
      runDir: path.join(tmpDir, "run"),
      theiaSettingsPath: settingsPath,
      agentController: createFakeAgentController().controller,
    });
    const discovery = await server.start();

    try {
      const initial = await rpc(discovery, "editorSettings.get");
      expect((initial.result as Record<string, unknown>)["editor.fontSize"]).toBe(15);
      expect((initial.result as Record<string, unknown>)["files.autoSave"]).toBe("afterDelay");

      const updated = await rpc(discovery, "editorSettings.set", {
        "files.autoSave": "onFocusChange",
        "editor.tabSize": 4,
        "editor.minimap.enabled": false,
      });
      expect((updated.result as Record<string, unknown>)["files.autoSave"]).toBe("onFocusChange");
      expect((updated.result as Record<string, unknown>)["editor.tabSize"]).toBe(4);
      expect((updated.result as Record<string, unknown>)["editor.minimap.enabled"]).toBe(false);

      // Sync theme via settings.set also updates workbench.colorTheme in settings.json
      await rpc(discovery, "settings.set", { theme: "gaolda-light" });
      const disk = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
      expect(disk["prettier.semi"]).toBe(false);
      expect(disk["editor.tabSize"]).toBe(4);
      expect(disk["workbench.colorTheme"]).toBe("Gaolda Light");

      const freshSettingsPath = path.join(tmpDir, ".theia", "fresh-settings.json");
      syncEmbeddedWorkbenchDefaults(freshSettingsPath, "Gaolda Dark", "win32");
      const freshDisk = JSON.parse(fs.readFileSync(freshSettingsPath, "utf8")) as Record<
        string,
        unknown
      >;
      expect(freshDisk["files.autoSave"]).toBe("off");
      expect(freshDisk["terminal.integrated.defaultProfile.windows"]).toBe("PowerShell");

      const macSettingsPath = path.join(tmpDir, ".theia", "mac-settings.json");
      syncEmbeddedWorkbenchDefaults(macSettingsPath, "Gaolda Dark", "darwin");
      const macDisk = JSON.parse(fs.readFileSync(macSettingsPath, "utf8")) as Record<
        string,
        unknown
      >;
      expect(macDisk["files.autoSave"]).toBe("off");
      expect(macDisk["terminal.integrated.defaultProfile.windows"]).toBeUndefined();
    } finally {
      await server.stop();
    }
  });
});
