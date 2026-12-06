import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStoredZipBuffer } from "@gaolda/cursor-layer";
import { defaultGitRunner } from "@gaolda/orchestrator";
import type { IdeHostController } from "@gaolda/theia-ide";
import { afterEach, describe, expect, it } from "vitest";
import { type DaemonServer, createDaemonServer } from "../src/server.js";

const tempDirs: string[] = [];
let activeServer: DaemonServer | null = null;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakeIdeController(): IdeHostController {
  let state: "hibernated" | "ready" = "hibernated";
  let workspacePath: string | null = null;
  return {
    status: () => ({
      state,
      url: state === "ready" ? "http://127.0.0.1:41999" : null,
      workspacePath,
      pid: state === "ready" ? 9999 : null,
    }),
    ensureRunning: async (wp: string) => {
      state = "ready";
      workspacePath = wp;
      return {
        state: "ready",
        url: "http://127.0.0.1:41999",
        workspacePath: wp,
        pid: 9999,
      };
    },
    retargetWorkspace: async (wp: string) => {
      state = "ready";
      workspacePath = wp;
      return {
        state: "ready",
        url: "http://127.0.0.1:41999",
        workspacePath: wp,
        pid: 9999,
      };
    },
    hibernate: async () => {
      state = "hibernated";
      workspacePath = null;
      return { state: "hibernated", url: null, workspacePath: null, pid: null };
    },
    onStatusChange: () => () => undefined,
  };
}

async function rpc<T>(
  baseUrl: string,
  token: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ result?: T; error?: { code: number; message: string } }> {
  const res = await fetch(`${baseUrl}/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await res.json()) as { result?: T; error?: { code: number; message: string } };
}

afterEach(async () => {
  await activeServer?.stop();
  activeServer = null;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("daemon Milestone 3 end-to-end RPC integration", () => {
  it("wires Trust Grant, Worktrees + Promote-to-IDE, MCP/Skills, 5 CLIs + Bus, Cursor FIM/InlineEdit/Composer, and offline VSIX", async () => {
    const runDir = makeTempDir("gaolda-m3-run-");
    const pluginsDir = makeTempDir("gaolda-m3-plugins-");
    const userSkillsDir = makeTempDir("gaolda-m3-skills-");
    const repoDir = makeTempDir("gaolda-m3-repo-");

    // Initialize real git repo with sample files, .mcp.json & SKILL.md
    await defaultGitRunner(repoDir, ["init", "-b", "main"]);
    await defaultGitRunner(repoDir, ["config", "user.email", "test@gaolda.local"]);
    await defaultGitRunner(repoDir, ["config", "user.name", "Gaolda Test"]);
    fs.writeFileSync(path.join(repoDir, "app.ts"), "export const answer = 41;\n", "utf8");
    fs.writeFileSync(
      path.join(repoDir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          localDemo: { url: "http://127.0.0.1:45123/mcp", type: "http" },
        },
      }),
      "utf8",
    );
    const skillDir = path.join(repoDir, ".gaolda", "skills", "verify");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: verify\ndescription: Verify repo\n---\nRun checks.",
      "utf8",
    );
    await defaultGitRunner(repoDir, ["add", "-A"]);
    await defaultGitRunner(repoDir, ["commit", "-m", "init"]);

    activeServer = createDaemonServer({
      runDir,
      dbPath: path.join(runDir, "gaolda.sqlite"),
      pluginsDir,
      userSkillsDir,
      homeDir: runDir,
      ideController: makeFakeIdeController(),
      fimRouteResolver: () => ({
        kind: "local-infill",
        baseUrl: "http://127.0.0.1:49999",
        modelId: "qwen-fim",
        isRemote: false,
      }),
      fetchImpl: (async (input: RequestInfo | URL) => {
        if (String(input).includes("/infill")) {
          return new Response(JSON.stringify({ content: "42;" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { tools: [{ name: "ping", description: "Ping tool" }] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as unknown as typeof fetch,
      inlineEditGenerator: async () => ({
        replacement: "export const answer = 42;",
        modelUsed: "qwen-3b",
      }),
      composerGenerator: async () => ({
        summary: "Updated app.ts",
        modelUsed: "qwen-3b",
        edits: [{ filePath: "composer-out.txt", action: "create", content: "composer-ok\n" }],
      }),
    });

    const discovery = await activeServer.start();
    const baseUrl = `http://${discovery.host}:${discovery.port}`;

    // Register project
    const reg = await rpc<{ id: string }>(baseUrl, discovery.token, "projects.register", {
      path: repoDir,
      name: "demo-m3",
    });
    const projectId = reg.result?.id ?? "";
    expect(projectId).toBeTruthy();

    // 1. Trust Grant + MCP import + Trust enforcement
    const trustBefore = await rpc<{ status: string }>(baseUrl, discovery.token, "trust.status", {
      projectId,
    });
    expect(trustBefore.result?.status).toBe("untrusted");

    const imported = await rpc<{ imported: Array<{ id: string }> }>(
      baseUrl,
      discovery.token,
      "mcp.importConfigs",
      { projectId },
    );
    expect(imported.result?.imported).toHaveLength(1);
    const mcpId = imported.result?.imported[0]?.id ?? "";

    // Untrusted -> mcp.listTools fails
    const blockedTools = await rpc(baseUrl, discovery.token, "mcp.listTools", { id: mcpId });
    expect(blockedTools.error?.message).toMatch(/Blocked|untrusted/i);

    // Grant trust -> mcp.listTools succeeds & skills show trusted
    const granted = await rpc<{ status: string }>(baseUrl, discovery.token, "trust.grant", {
      projectId,
    });
    expect(granted.result?.status).toBe("trusted");

    const toolsRes = await rpc<{ tools: Array<{ name: string }> }>(
      baseUrl,
      discovery.token,
      "mcp.listTools",
      { id: mcpId },
    );
    expect(toolsRes.result?.tools[0]?.name).toBe("ping");

    const skills = await rpc<Array<{ name: string; trusted: boolean }>>(
      baseUrl,
      discovery.token,
      "skills.list",
      { projectId },
    );
    expect(skills.result?.find((s) => s.name === "verify")?.trusted).toBe(true);

    // 2. Worktrees + Promote-to-IDE + Diff + RunTests + Merge
    const wt = await rpc<{ id: string; branch: string; path: string }>(
      baseUrl,
      discovery.token,
      "worktrees.create",
      { projectId, taskId: "m3-smoke" },
    );
    const worktreeId = wt.result?.id ?? "";
    expect(wt.result?.branch).toBe("gaolda/m3-smoke");

    const promoted = await rpc<{
      ideStatus: { activeWorktreeId: string; activeWorktreeBranch: string };
    }>(baseUrl, discovery.token, "worktrees.promoteToIde", { worktreeId });
    expect(promoted.result?.ideStatus.activeWorktreeBranch).toBe("gaolda/m3-smoke");

    const ideStatus = await rpc<{ activeWorktreeBranch?: string }>(
      baseUrl,
      discovery.token,
      "ide.status",
    );
    expect(ideStatus.result?.activeWorktreeBranch).toBe("gaolda/m3-smoke");

    fs.writeFileSync(path.join(wt.result?.path ?? "", "wt-file.ts"), "export const w = 1;\n");
    const diff = await rpc<{ files: Array<{ path: string }> }>(
      baseUrl,
      discovery.token,
      "worktrees.diff",
      { worktreeId },
    );
    expect(diff.result?.files.some((f) => f.path === "wt-file.ts")).toBe(true);

    const testRun = await rpc<{ passed: boolean }>(baseUrl, discovery.token, "worktrees.runTests", {
      worktreeId,
      command: [process.execPath, "-e", "process.exit(0)"],
    });
    expect(testRun.result?.passed).toBe(true);

    const merged = await rpc<{ merged: boolean }>(baseUrl, discovery.token, "worktrees.merge", {
      worktreeId,
      strategy: "squash",
    });
    expect(merged.result?.merged).toBe(true);

    // 3. All 5 CLIs discovery + Bus messaging
    const clis = await rpc<Array<{ kind: string }>>(baseUrl, discovery.token, "clis.discover", {
      projectId,
    });
    expect(clis.result?.map((c) => c.kind)).toEqual([
      "claude",
      "opencode",
      "codex",
      "pi",
      "gemini",
      "agy",
      "shell",
    ]);

    await rpc(baseUrl, discovery.token, "bus.publish", {
      projectId,
      sender: "codex",
      topic: "ready",
      payload: { ok: true },
    });
    const bus = await rpc<Array<{ topic: string }>>(baseUrl, discovery.token, "bus.list", {
      projectId,
    });
    expect(bus.result?.[0]?.topic).toBe("ready");

    // 4. Cursor Layer: FIM + Inline Edit + Composer
    const fim = await rpc<{ completion: string }>(baseUrl, discovery.token, "cursor.fim", {
      documentId: "d1",
      filePath: "app.ts",
      language: "typescript",
      prefix: "export const answer = ",
      suffix: "",
      debounceMs: 0,
    });
    expect(fim.result?.completion).toBe("42;");

    const inlineProp = await rpc<{
      id: string;
      hunks: Array<{ id: string }>;
    }>(baseUrl, discovery.token, "cursor.inlineEdit", {
      projectId,
      filePath: "app.ts",
      startLine: 1,
      endLine: 1,
      instruction: "Set answer to 42",
    });
    const hunkId = inlineProp.result?.hunks[0]?.id ?? "";
    const appliedInline = await rpc<{ appliedCount: number }>(
      baseUrl,
      discovery.token,
      "cursor.applyInlineEdit",
      {
        projectId,
        proposal: inlineProp.result,
        acceptedHunkIds: [hunkId],
      },
    );
    expect(appliedInline.result?.appliedCount).toBe(1);
    expect(fs.readFileSync(path.join(repoDir, "app.ts"), "utf8")).toContain("42");

    const plan = await rpc<{ changes: Array<Record<string, unknown>> }>(
      baseUrl,
      discovery.token,
      "cursor.composer",
      { projectId, prompt: "Inspect @file:app.ts and create composer-out.txt" },
    );
    expect(plan.result?.changes).toHaveLength(1);
    await rpc(baseUrl, discovery.token, "cursor.applyComposerChange", {
      projectId,
      change: plan.result?.changes[0],
    });
    expect(fs.readFileSync(path.join(repoDir, "composer-out.txt"), "utf8")).toContain(
      "composer-ok",
    );

    // 5. Offline .vsix install/list/remove
    const vsixPath = path.join(runDir, "demo.vsix");
    fs.writeFileSync(
      vsixPath,
      buildStoredZipBuffer([
        {
          name: "extension/package.json",
          data: Buffer.from(
            JSON.stringify({
              publisher: "gaolda",
              name: "offline-ext",
              version: "1.0.0",
              displayName: "Offline Ext",
            }),
          ),
        },
      ]),
    );
    const installedVsix = await rpc<{ id: string }>(
      baseUrl,
      discovery.token,
      "extensions.installVsix",
      { vsixPath },
    );
    expect(installedVsix.result?.id).toBe("gaolda.offline-ext");

    const listedVsix = await rpc<Array<{ id: string }>>(
      baseUrl,
      discovery.token,
      "extensions.listVsix",
    );
    expect(listedVsix.result).toHaveLength(1);

    const removedVsix = await rpc<{ removed: boolean }>(
      baseUrl,
      discovery.token,
      "extensions.removeVsix",
      { id: "gaolda.offline-ext" },
    );
    expect(removedVsix.result?.removed).toBe(true);
  });
});
