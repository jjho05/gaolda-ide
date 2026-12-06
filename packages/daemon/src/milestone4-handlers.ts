import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BrowserLaunchParamsSchema,
  BrowserNavigateParamsSchema,
  type CliSession,
  type ResourceProfile,
  type RpcMethod,
  SpecCreateParamsSchema,
  SpecDispatchResultSchema,
  type SpecGraphMode,
  SpecReadNodeParamsSchema,
  SpecReadNodeResultSchema,
  SpecSetModeParamsSchema,
  SpecUpdateNodeParamsSchema,
  type UiPreferences,
  type WorktreeEntry,
} from "@gaolda/contracts";
import {
  BrowserPreviewController,
  type BrowserPreviewControllerOptions,
  createGitWorktree,
  createSpecNode,
  loadSpecGraph,
  publishBusMessage,
  readSpecNode,
  selectReadyNodesForDispatch,
  updateSpecNode,
} from "@gaolda/orchestrator";
import type { GaoldaDb } from "./db.js";
import type { ProjectRegistry } from "./project-registry.js";

export interface Milestone4ContextOptions {
  getDb: () => GaoldaDb;
  getRegistry: () => ProjectRegistry;
  getUiPreferences: () => UiPreferences;
  getActiveProfile: () => ResourceProfile;
  broadcastEvent: (event: { method: string; params: unknown }) => void;
  ensureTaskWorktree?: (opts: { projectId: string; taskId: string }) => Promise<WorktreeEntry>;
  spawnSpecWorker?: (opts: {
    projectId: string;
    worktreeId: string | null;
    cwd: string;
    prompt: string;
    cliId?: string;
    onFinished?: (session: CliSession) => void;
  }) => Promise<CliSession | null>;
  browserOptions?: BrowserPreviewControllerOptions;
}

export interface Milestone4Context {
  registerHandlers(
    register: (
      method: RpcMethod,
      handler: (params: Record<string, unknown>) => Promise<unknown> | unknown,
    ) => void,
  ): void;
  revokeRemoteBrowserIfOffline(): Promise<void>;
  stop(): Promise<void>;
}

function getPlanMode(db: GaoldaDb, projectId: string): SpecGraphMode {
  const row = db.queryOne<{ mode: string }>(
    "SELECT mode FROM spec_graph_plans WHERE project_id = ?",
    projectId,
  );
  return row?.mode === "dag" ? "dag" : "navigator";
}

function setPlanMode(db: GaoldaDb, projectId: string, mode: SpecGraphMode): void {
  db.execute(
    `INSERT INTO spec_graph_plans (project_id, mode, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`,
    projectId,
    mode,
    new Date().toISOString(),
  );
}

/**
 * Wires Milestone 4 JSON-RPC handlers (`specs.*` Dual Spec Graph + `browser.*` On-Demand CDP Preview).
 */
export function createMilestone4Context(opts: Milestone4ContextOptions): Milestone4Context {
  const browser = new BrowserPreviewController({
    isOfflineMode: () => opts.getUiPreferences().offlineMode,
    onStatusChange: (status) => {
      opts.broadcastEvent({ method: "browser.status", params: status });
    },
    onConsoleEntry: (entry) => {
      opts.broadcastEvent({ method: "browser.console", params: entry });
    },
    onNetworkEntry: (entry) => {
      opts.broadcastEvent({ method: "browser.network", params: entry });
    },
    ...opts.browserOptions,
  });

  function resolveProjectRepo(projectIdRaw: unknown): { projectId: string; repoPath: string } {
    if (typeof projectIdRaw !== "string" || projectIdRaw.trim().length === 0) {
      throw new Error("projectId is required");
    }
    const project = opts.getRegistry().getById(projectIdRaw.trim());
    if (!project) {
      throw new Error(`Unknown projectId: ${projectIdRaw}`);
    }
    return { projectId: project.id, repoPath: project.path };
  }

  return {
    registerHandlers(register) {
      register("specs.load", (params) => {
        const { projectId, repoPath } = resolveProjectRepo(params.projectId);
        const mode = getPlanMode(opts.getDb(), projectId);
        return loadSpecGraph({
          projectId,
          repoPath,
          mode,
          profile: opts.getActiveProfile(),
        });
      });

      register("specs.readNode", (params) => {
        const parsed = SpecReadNodeParamsSchema.parse(params);
        const { projectId, repoPath } = resolveProjectRepo(parsed.projectId);
        const { node, body } = readSpecNode(repoPath, parsed.nodeId);
        return SpecReadNodeResultSchema.parse({
          projectId,
          node,
          body,
        });
      });

      register("specs.create", (params) => {
        const parsed = SpecCreateParamsSchema.parse(params);
        const { projectId, repoPath } = resolveProjectRepo(parsed.projectId);
        createSpecNode(repoPath, parsed);
        const mode = getPlanMode(opts.getDb(), projectId);
        const snapshot = loadSpecGraph({
          projectId,
          repoPath,
          mode,
          profile: opts.getActiveProfile(),
        });
        opts.broadcastEvent({ method: "specs.updated", params: snapshot });
        return snapshot;
      });

      register("specs.updateNode", (params) => {
        const parsed = SpecUpdateNodeParamsSchema.parse(params);
        const { projectId, repoPath } = resolveProjectRepo(parsed.projectId);
        updateSpecNode(repoPath, parsed);
        const db = opts.getDb();
        if (parsed.status && parsed.status !== "running") {
          const runStatus =
            parsed.status === "failed"
              ? "failed"
              : parsed.status === "done"
                ? "done"
                : parsed.status === "review"
                  ? "review"
                  : "cancelled";
          db.execute(
            `UPDATE spec_graph_runs
             SET status = ?, finished_at = ?
             WHERE project_id = ? AND node_id = ? AND status = 'running'`,
            runStatus,
            new Date().toISOString(),
            projectId,
            parsed.nodeId,
          );
        }
        const mode = getPlanMode(db, projectId);
        const snapshot = loadSpecGraph({
          projectId,
          repoPath,
          mode,
          profile: opts.getActiveProfile(),
        });
        opts.broadcastEvent({ method: "specs.updated", params: snapshot });
        return snapshot;
      });

      register("specs.setMode", (params) => {
        const parsed = SpecSetModeParamsSchema.parse(params);
        const { projectId, repoPath } = resolveProjectRepo(parsed.projectId);
        setPlanMode(opts.getDb(), projectId, parsed.mode);
        const snapshot = loadSpecGraph({
          projectId,
          repoPath,
          mode: parsed.mode,
          profile: opts.getActiveProfile(),
        });
        opts.broadcastEvent({ method: "specs.updated", params: snapshot });
        return snapshot;
      });

      register("specs.dispatchReady", async (params) => {
        const { projectId, repoPath } = resolveProjectRepo(params.projectId);
        const db = opts.getDb();
        const mode = getPlanMode(db, projectId);
        const before = loadSpecGraph({
          projectId,
          repoPath,
          mode,
          profile: opts.getActiveProfile(),
        });
        const readyIds = selectReadyNodesForDispatch(before);
        const dispatched: string[] = [];
        const isGitRepo = fs.existsSync(path.join(repoPath, ".git"));

        const requestedCliId =
          typeof params.cliId === "string" && params.cliId.trim().length > 0
            ? params.cliId.trim()
            : undefined;
        const dryRun = params.dryRun === true;

        for (const nodeId of readyIds) {
          let worktreeBranch = `gaolda/${nodeId}`;
          let worktreeId: string | null = null;
          let workerCwd = repoPath;
          if (isGitRepo) {
            try {
              const wt = opts.ensureTaskWorktree
                ? await opts.ensureTaskWorktree({ projectId, taskId: nodeId })
                : await createGitWorktree({
                    projectId,
                    repoPath,
                    taskId: nodeId,
                  });
              worktreeBranch = wt.branch;
              worktreeId = wt.id;
              workerCwd = wt.path;
            } catch {
              // If branch/worktree already exists or repo has unborn HEAD, continue tracking branch ref
            }
          }

          updateSpecNode(repoPath, {
            nodeId,
            status: "running",
            worktree: worktreeBranch,
          });

          const runId = `run-${crypto.randomBytes(6).toString("hex")}`;
          let cliSessionId: string | null = null;
          if (!dryRun && opts.spawnSpecWorker) {
            try {
              const { node: fullNode, body } = readSpecNode(repoPath, nodeId);
              const workerPrompt = `Execute specification "${fullNode.title}" (${fullNode.id}).\n\n${body}`;
              const spawned = await opts.spawnSpecWorker({
                projectId,
                worktreeId,
                cwd: workerCwd,
                prompt: workerPrompt,
                ...(requestedCliId !== undefined ? { cliId: requestedCliId } : {}),
                onFinished: (finishedSession) => {
                  const succeeded = finishedSession.status === "exited";
                  const nextStatus = succeeded ? "review" : "failed";
                  try {
                    updateSpecNode(repoPath, { nodeId, status: nextStatus });
                    const liveDb = opts.getDb();
                    if (liveDb.isOpen) {
                      liveDb.execute(
                        `UPDATE spec_graph_runs
                         SET status = ?, finished_at = ?, error = ?
                         WHERE id = ?`,
                        nextStatus,
                        new Date().toISOString(),
                        succeeded
                          ? null
                          : `Worker exited with code ${finishedSession.exitCode ?? 1}`,
                        runId,
                      );
                    }
                    publishBusMessage(repoPath, {
                      projectId,
                      worktreeId,
                      sender: `spec-worker:${finishedSession.cliId}`,
                      topic: succeeded ? "spec.completed" : "spec.failed",
                      payload: {
                        nodeId,
                        runId,
                        sessionId: finishedSession.id,
                        exitCode: finishedSession.exitCode,
                      },
                    });
                    const updatedSnap = loadSpecGraph({
                      projectId,
                      repoPath,
                      mode: getPlanMode(opts.getDb(), projectId),
                      profile: opts.getActiveProfile(),
                    });
                    opts.broadcastEvent({ method: "specs.updated", params: updatedSnap });
                  } catch {
                    // non-fatal during shutdown or deleted repo
                  }
                },
              });
              cliSessionId = spawned?.id ?? null;
            } catch {
              // Graceful fallback if no CLI worker can be spawned
              cliSessionId = null;
            }
          }

          db.execute(
            `INSERT INTO spec_graph_runs (id, project_id, node_id, status, worktree_id, cli_session_id, started_at, finished_at, error)
             VALUES (?, ?, ?, 'running', ?, ?, ?, NULL, NULL)`,
            runId,
            projectId,
            nodeId,
            worktreeId,
            cliSessionId,
            new Date().toISOString(),
          );

          try {
            publishBusMessage(repoPath, {
              projectId,
              worktreeId,
              sender: "spec-dag",
              topic: "spec.dispatched",
              payload: { nodeId, worktree: worktreeBranch, runId, cliSessionId },
            });
          } catch {
            // non-fatal if bus cannot be written
          }

          dispatched.push(nodeId);
        }

        const after = loadSpecGraph({
          projectId,
          repoPath,
          mode,
          profile: opts.getActiveProfile(),
        });
        opts.broadcastEvent({ method: "specs.updated", params: after });

        return SpecDispatchResultSchema.parse({
          projectId,
          dispatchedNodeIds: dispatched,
          skippedReason:
            dispatched.length === 0
              ? before.activeWorkers >= before.maxParallelWorkers
                ? `Active workers (${before.activeWorkers}) reached profile limit (${before.maxParallelWorkers}).`
                : "No unblocked pending/ready nodes available."
              : null,
          snapshot: after,
        });
      });

      register("browser.discover", () => browser.discover());
      register("browser.status", () => browser.status());
      register("browser.launch", async (params) => {
        const parsed = BrowserLaunchParamsSchema.parse(params);
        return browser.launch(parsed);
      });
      register("browser.navigate", async (params) => {
        const parsed = BrowserNavigateParamsSchema.parse(params);
        return browser.navigate(parsed.url);
      });
      register("browser.screenshot", () => browser.screenshot());
      register("browser.console", () => browser.consoleEntries());
      register("browser.network", () => browser.networkEntries());
      register("browser.domSnapshot", () => browser.domSnapshot());
      register("browser.detectPorts", (params) => {
        const text = typeof params.terminalText === "string" ? params.terminalText : undefined;
        return browser.detectLocalPorts(text);
      });
      register("browser.stop", () => browser.stop());
    },

    async revokeRemoteBrowserIfOffline() {
      await browser.revokeRemoteIfOffline();
    },

    async stop() {
      await browser.stop().catch(() => undefined);
    },
  };
}
