import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type CliSession,
  ComposerFileChangeSchema,
  FimRequestSchema,
  type IdeHostStatus,
  InlineEditProposalSchema,
  McpServerInputSchema,
  type RpcMethod,
  SafeTaskIdSchema,
  type UiPreferences,
  type WorktreeEntry,
  WorktreeMergeStrategySchema,
} from "@gaolda/contracts";
import {
  type ChatWireApi,
  type ComposerLlmGenerator,
  FimEngine,
  type FimRouteTarget,
  type InlineEditLlmGenerator,
  applyComposerFileChange,
  applyInlineEditHunks,
  callChatCompletionEndpoint,
  generateInlineEditProposal,
  installLocalVsix,
  parseContextMentions,
  removeInstalledVsix,
  resolveContextMentions,
  runComposerPlan,
} from "@gaolda/cursor-layer";
import {
  ExternalCliSupervisor,
  buildMcpServerConfig,
  callMcpServerTool,
  createGitWorktree,
  discardGitWorktree,
  discoverAvailableClis,
  discoverSkills,
  evaluateTrustGrant,
  getWorktreeDiff,
  importExternalMcpConfigs,
  listBusMessages,
  listMcpServerTools,
  loadCliProfiles,
  mergeGitWorktree,
  publishBusMessage,
  resolveExecutableOnPath,
  runWorktreeTests,
} from "@gaolda/orchestrator";
import { z } from "zod";
import type { GaoldaDb } from "./db.js";
import { type Milestone3Store, createMilestone3Store } from "./milestone3-store.js";
import type { ProjectRegistry } from "./project-registry.js";

const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });

const WorktreeCreateParamsSchema = z.object({
  projectId: z.string().min(1),
  taskId: SafeTaskIdSchema,
  baseBranch: z.string().trim().min(1).optional(),
});

const WorktreeIdParamsSchema = z.object({ worktreeId: z.string().min(1) });

const WorktreeRunTestsParamsSchema = z.object({
  worktreeId: z.string().min(1),
  command: z.array(z.string().min(1)).min(1),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
});

const WorktreeMergeParamsSchema = z.object({
  worktreeId: z.string().min(1),
  strategy: WorktreeMergeStrategySchema.default("squash"),
  commitMessage: z.string().trim().min(1).optional(),
});

const CliStartParamsSchema = z.object({
  projectId: z.string().min(1),
  worktreeId: z.string().min(1).nullable().optional(),
  cliId: z.string().min(1),
  mode: z.enum(["structured", "pty"]).default("structured"),
  prompt: z.string().optional(),
  resumeToken: z.string().nullable().optional(),
  cols: z.number().int().min(20).max(400).optional(),
  rows: z.number().int().min(5).max(200).optional(),
});

const McpCallToolParamsSchema = z.object({
  id: z.string().min(1),
  toolName: z.string().trim().min(1),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

const CliSendInputParamsSchema = z.object({
  sessionId: z.string().min(1),
  data: z.string(),
});

const CliResizeParamsSchema = z.object({
  sessionId: z.string().min(1),
  cols: z.number().int().min(20).max(400),
  rows: z.number().int().min(5).max(200),
});

const CliSessionIdParamsSchema = z.object({ sessionId: z.string().min(1) });

const BusPublishParamsSchema = z.object({
  projectId: z.string().min(1),
  sender: z.string().min(1),
  topic: z.string().min(1),
  worktreeId: z.string().nullable().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});

const ResolveContextParamsSchema = z.object({
  projectId: z.string().min(1),
  prompt: z.string(),
  maxTotalTokens: z.number().int().min(256).max(64_000).optional(),
  terminalOutput: z.string().optional(),
});

const InlineEditParamsSchema = z.object({
  projectId: z.string().min(1),
  filePath: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  instruction: z.string().min(1),
});

const ApplyInlineEditParamsSchema = z.object({
  projectId: z.string().min(1),
  proposal: InlineEditProposalSchema,
  acceptedHunkIds: z.array(z.string().min(1)),
});

const ComposerParamsSchema = z.object({
  projectId: z.string().min(1),
  prompt: z.string().min(1),
  maxContextTokens: z.number().int().min(256).max(64_000).optional(),
  terminalOutput: z.string().optional(),
});

const ApplyComposerChangeParamsSchema = z.object({
  projectId: z.string().min(1),
  change: ComposerFileChangeSchema,
});

const InstallVsixParamsSchema = z.object({
  vsixPath: z.string().min(1),
});

const RemoveVsixParamsSchema = z.object({
  id: z.string().min(1),
});

export interface Milestone3ContextOptions {
  pluginsDir?: string;
  userSkillsDir?: string;
  homeDir?: string;
  getRegistry: () => ProjectRegistry;
  getUiPreferences: () => UiPreferences;
  broadcastEvent: (event: { method: string; params: unknown }) => void;
  promoteWorkspaceToIde: (
    workspacePath: string,
    worktreeId: string,
    worktreeBranch: string,
  ) => Promise<IdeHostStatus>;
  onWorktreeRemoved?: (worktreePath: string) => Promise<void>;
  onExtensionsChanged?: () => Promise<void>;
  resolveCliEnvSecrets?: (allowlist: readonly string[]) => Promise<Record<string, string>>;
  resolveFimRoute: () => Promise<FimRouteTarget | null>;
  resolveChatCompletionEndpoint: () => Promise<{
    baseUrl: string;
    modelId: string;
    wireApi?: ChatWireApi;
    apiKey?: string | null;
    isRemote?: boolean;
  } | null>;
  fetchImpl?: typeof fetch;
  inlineEditGenerator?: InlineEditLlmGenerator;
  composerGenerator?: ComposerLlmGenerator;
}

export interface Milestone3Context {
  initOnStart(db: GaoldaDb): void;
  registerHandlers(
    register: (
      method: RpcMethod,
      handler: (params: Record<string, unknown>) => unknown | Promise<unknown>,
    ) => void,
  ): void;
  ensureTaskWorktree(opts: {
    projectId: string;
    taskId: string;
    baseBranch?: string;
  }): Promise<WorktreeEntry>;
  startSpecWorkerSession(opts: {
    projectId: string;
    worktreeId: string | null;
    cwd: string;
    prompt: string;
    cliId?: string;
    onFinished?: (session: CliSession) => void;
  }): Promise<CliSession | null>;
  getTrustedSkillDirs(projectId?: string): string[];
  listEnabledMcpSummary(projectId?: string): Array<{
    id: string;
    name: string;
    transport: string;
    command: string | null;
    args: string[];
    url: string | null;
    envKeys: string[];
  }>;
  getActivePromotedWorktree(): { id: string; branch: string; path: string } | null;
  clearPromotedWorktree(): void;
  clearFimCache(): void;
  disposeOnStop(): Promise<void>;
}

export function createMilestone3Context(opts: Milestone3ContextOptions): Milestone3Context {
  let store: Milestone3Store | null = null;
  const pluginsDir = opts.pluginsDir ?? path.join(os.homedir(), ".gaolda", "plugins");
  const fetchFn = opts.fetchImpl ?? fetch;

  const requireStore = (): Milestone3Store => {
    if (!store) throw new Error("Milestone 3 store not initialized");
    return store;
  };

  const requireProject = (projectId: string) => {
    const project = opts.getRegistry().getById(projectId);
    if (!project) {
      throw new Error(`Unknown projectId: ${projectId}`);
    }
    return project;
  };

  const cliExitListeners = new Map<string, (session: CliSession) => void>();
  let latestEditorContext: {
    filePath: string | null;
    startLine: number | null;
    endLine: number | null;
    selectedText: string | null;
    updatedAt: string | null;
  } = {
    filePath: null,
    startLine: null,
    endLine: null,
    selectedText: null,
    updatedAt: null,
  };

  function resolveLatestTerminalTail(projectId: string): string | undefined {
    const sessions = cliSupervisor.listSessions(projectId);
    const active = sessions.find((s) => s.status === "running") ?? sessions[0];
    if (!active) return undefined;
    const raw = cliSupervisor.getLogs(active.id).rawLog.trim();
    if (!raw) return undefined;
    return raw.slice(-4_000);
  }

  const cliSupervisor = new ExternalCliSupervisor({
    onTurnCard: (card) => {
      opts.broadcastEvent({ method: "cli.turn", params: card });
    },
    onRawOutput: (sessionId, chunk) => {
      opts.broadcastEvent({ method: "cli.ptyData", params: { sessionId, chunk } });
    },
    onSessionUpdate: (session) => {
      if (store) {
        try {
          store.upsertCliSession(session);
        } catch {
          // ignore late persistence during shutdown
        }
      }
      opts.broadcastEvent({ method: "cli.status", params: session });
      if (session.status === "exited" || session.status === "error") {
        const listener = cliExitListeners.get(session.id);
        if (listener) {
          cliExitListeners.delete(session.id);
          try {
            listener(session);
          } catch {
            // non-fatal listener error
          }
        }
      }
    },
  });

  const fimEngine = new FimEngine({
    resolveRoute: () => opts.resolveFimRoute(),
    isOfflineMode: () => opts.getUiPreferences().offlineMode,
    fetchImpl: fetchFn,
  });

  const defaultInlineGenerator: InlineEditLlmGenerator = async (params) => {
    const target = await opts.resolveChatCompletionEndpoint();
    if (!target) {
      throw new Error(
        "No local or cloud model is currently configured/loaded for Inline Edit. Load a GGUF model or configure a provider in Model Hub.",
      );
    }
    if (target.isRemote && opts.getUiPreferences().offlineMode) {
      throw new Error("Offline Mode active: cloud Inline Edit route is blocked.");
    }
    const replacement = await callChatCompletionEndpoint({
      baseUrl: target.baseUrl,
      modelId: target.modelId,
      wireApi: target.wireApi,
      apiKey: target.apiKey,
      fetchImpl: fetchFn,
      systemPrompt:
        "You edit code precisely. Return ONLY the replacement code for the selected block without explanations.",
      userPrompt: `File: ${params.filePath}\nInstruction: ${params.instruction}\n\nContext before:\n${params.beforeContext}\n\nSelected code to edit:\n${params.selectedCode}\n\nContext after:\n${params.afterContext}`,
    });
    return { replacement, modelUsed: target.modelId };
  };

  const defaultComposerGenerator: ComposerLlmGenerator = async (params) => {
    const target = await opts.resolveChatCompletionEndpoint();
    if (!target) {
      throw new Error(
        "No local or cloud model is currently configured/loaded for Composer. Load a GGUF model or configure a provider in Model Hub.",
      );
    }
    if (target.isRemote && opts.getUiPreferences().offlineMode) {
      throw new Error("Offline Mode active: cloud Composer route is blocked.");
    }
    const ctxText = params.contextItems
      .map((item) => `### ${item.label}\n${item.content}`)
      .join("\n\n");
    const raw = await callChatCompletionEndpoint({
      baseUrl: target.baseUrl,
      modelId: target.modelId,
      wireApi: target.wireApi,
      apiKey: target.apiKey,
      fetchImpl: fetchFn,
      systemPrompt:
        'Respond strictly with JSON: {"summary": string, "edits": [{"filePath": string, "action": "create"|"modify"|"delete", "content": string}]}.',
      userPrompt: `Prompt: ${params.prompt}\n\nResolved Context:\n${ctxText}`,
    });
    try {
      const cleaned = raw
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/\s*```$/, "");
      const parsed = JSON.parse(cleaned) as {
        summary?: string;
        edits?: Array<{
          filePath: string;
          action: "create" | "modify" | "delete";
          content: string;
        }>;
      };
      return {
        summary: parsed.summary ?? "Composer plan generated.",
        edits: Array.isArray(parsed.edits) ? parsed.edits : [],
        modelUsed: target.modelId,
      };
    } catch {
      return { summary: raw.trim() || "No edits proposed.", edits: [], modelUsed: target.modelId };
    }
  };

  async function createAndRegisterWorktree(createOpts: {
    projectId: string;
    taskId: string;
    baseBranch?: string | undefined;
    reuseExisting?: boolean;
  }): Promise<WorktreeEntry> {
    const project = requireProject(createOpts.projectId);
    const activeStore = requireStore();
    if (createOpts.reuseExisting) {
      const existing = activeStore
        .listWorktrees(project.id)
        .find((w) => w.taskId === createOpts.taskId && w.status === "active");
      if (existing) {
        opts.broadcastEvent({ method: "worktree.updated", params: existing });
        return existing;
      }
    }
    const entry = await createGitWorktree({
      projectId: project.id,
      repoPath: project.path,
      taskId: createOpts.taskId,
      ...(createOpts.baseBranch !== undefined ? { baseBranch: createOpts.baseBranch } : {}),
    });
    const saved = activeStore.upsertWorktree(entry);
    opts.broadcastEvent({ method: "worktree.updated", params: saved });
    return saved;
  }

  return {
    initOnStart(db: GaoldaDb): void {
      store = createMilestone3Store(db);
    },

    ensureTaskWorktree(taskOpts): Promise<WorktreeEntry> {
      return createAndRegisterWorktree({
        projectId: taskOpts.projectId,
        taskId: taskOpts.taskId,
        baseBranch: taskOpts.baseBranch,
        reuseExisting: true,
      });
    },

    async startSpecWorkerSession(workerOpts): Promise<CliSession | null> {
      if (!store) return null;
      const project = opts.getRegistry().getById(workerOpts.projectId);
      if (!project) return null;
      const repoTrusted =
        evaluateTrustGrant(project.id, project.path, store.getTrustRecord(project.id)).status ===
        "trusted";
      const profiles = loadCliProfiles({ repoPath: project.path, repoTrusted });
      const preferredOrder = workerOpts.cliId
        ? [workerOpts.cliId]
        : ["claude", "opencode", "codex", "pi", "gemini"];
      let chosenProfile: (typeof profiles)[number]["profile"] | null = null;
      let resolvedExe: string | null = null;
      for (const candidateId of preferredOrder) {
        const match = profiles.find((p) => p.profile.id === candidateId);
        if (!match) continue;
        const exe = resolveExecutableOnPath(match.profile.command);
        if (exe) {
          chosenProfile = match.profile;
          resolvedExe = exe;
          break;
        }
      }
      if (!chosenProfile || !resolvedExe) {
        return null;
      }

      const offlineMode = opts.getUiPreferences().offlineMode;
      const extraEnv =
        !offlineMode && opts.resolveCliEnvSecrets
          ? await opts.resolveCliEnvSecrets(chosenProfile.envAllowlist).catch(() => ({}))
          : {};

      const session = cliSupervisor.startSession({
        projectId: project.id,
        worktreeId: workerOpts.worktreeId,
        cwd: workerOpts.cwd,
        busDir: path.join(project.path, ".gaolda", "bus"),
        profile: chosenProfile,
        mode: chosenProfile.protocol === "pty" ? "pty" : "structured",
        prompt: workerOpts.prompt,
        offlineMode,
        extraEnv,
        resolvedExecutable: resolvedExe,
      });
      if (workerOpts.onFinished) {
        cliExitListeners.set(session.id, workerOpts.onFinished);
      }
      store.upsertCliSession(session);
      return session;
    },

    getTrustedSkillDirs(projectId?: string): string[] {
      const dirs: string[] = [];
      const userDir =
        opts.userSkillsDir ?? path.join(opts.homeDir ?? os.homedir(), ".gaolda", "skills");
      dirs.push(userDir);
      if (projectId && store) {
        const project = opts.getRegistry().getById(projectId);
        if (project) {
          const trust = evaluateTrustGrant(
            project.id,
            project.path,
            store.getTrustRecord(project.id),
          );
          if (trust.status === "trusted") {
            const repoSkills = path.join(project.path, ".gaolda", "skills");
            if (fs.existsSync(repoSkills)) {
              dirs.push(repoSkills);
            }
          }
        }
      }
      return Array.from(new Set(dirs));
    },

    listEnabledMcpSummary(projectId?: string) {
      if (!store) return [];
      const all = store.listMcpServers(projectId);
      const offline = opts.getUiPreferences().offlineMode;
      return all
        .filter((srv) => {
          if (!srv.enabled) return false;
          if (srv.projectId && projectId && srv.projectId === projectId) {
            const project = opts.getRegistry().getById(projectId);
            if (project) {
              const trust = evaluateTrustGrant(
                project.id,
                project.path,
                store?.getTrustRecord(project.id) ?? null,
              );
              if (trust.status !== "trusted") return false;
            }
          }
          if (offline && srv.url) {
            try {
              const u = new URL(srv.url);
              const h = u.hostname.toLowerCase();
              if (h !== "127.0.0.1" && h !== "localhost" && h !== "::1" && h !== "[::1]") {
                return false;
              }
            } catch {
              return false;
            }
          }
          return true;
        })
        .map((srv) => ({
          id: srv.id,
          name: srv.name,
          transport: srv.transport,
          command: srv.command,
          args: srv.args,
          url: srv.url,
          envKeys: srv.envKeys,
        }));
    },

    getActivePromotedWorktree(): { id: string; branch: string; path: string } | null {
      if (!store) return null;
      const promoted = store.listWorktrees().find((w) => w.status === "active" && w.promotedToIde);
      return promoted ? { id: promoted.id, branch: promoted.branch, path: promoted.path } : null;
    },

    clearPromotedWorktree(): void {
      store?.setPromotedWorktree(null);
    },

    clearFimCache(): void {
      fimEngine.clearCache();
    },

    registerHandlers(register): void {
      // --- Trust Grant ---
      register("trust.status", (params) => {
        const { projectId } = ProjectIdParamsSchema.parse(params);
        const project = requireProject(projectId);
        const stored = requireStore().getTrustRecord(projectId);
        return evaluateTrustGrant(projectId, project.path, stored);
      });

      register("trust.grant", (params) => {
        const { projectId } = ProjectIdParamsSchema.parse(params);
        const project = requireProject(projectId);
        const current = evaluateTrustGrant(projectId, project.path, null);
        const saved = requireStore().saveTrustRecord(projectId, current.currentHash);
        const state = evaluateTrustGrant(projectId, project.path, saved);
        opts.broadcastEvent({ method: "trust.changed", params: state });
        return state;
      });

      register("trust.revoke", (params) => {
        const { projectId } = ProjectIdParamsSchema.parse(params);
        const project = requireProject(projectId);
        requireStore().revokeTrustRecord(projectId);
        const state = evaluateTrustGrant(projectId, project.path, null);
        opts.broadcastEvent({ method: "trust.changed", params: state });
        return state;
      });

      // --- Multi-Repo Git Worktrees ---
      register("worktrees.list", (params) => {
        const projectId =
          typeof params.projectId === "string" && params.projectId.trim()
            ? params.projectId.trim()
            : undefined;
        return requireStore().listWorktrees(projectId);
      });

      register("worktrees.create", async (params) => {
        const parsed = WorktreeCreateParamsSchema.parse(params);
        return createAndRegisterWorktree({
          projectId: parsed.projectId,
          taskId: parsed.taskId,
          baseBranch: parsed.baseBranch,
        });
      });

      register("worktrees.diff", async (params) => {
        const { worktreeId } = WorktreeIdParamsSchema.parse(params);
        const wt = requireStore().getWorktree(worktreeId);
        if (!wt) throw new Error(`Unknown worktreeId: ${worktreeId}`);
        return getWorktreeDiff(wt);
      });

      register("worktrees.runTests", async (params) => {
        const parsed = WorktreeRunTestsParamsSchema.parse(params);
        const wt = requireStore().getWorktree(parsed.worktreeId);
        if (!wt) throw new Error(`Unknown worktreeId: ${parsed.worktreeId}`);
        return runWorktreeTests(wt, parsed.command, parsed.timeoutMs);
      });

      register("worktrees.merge", async (params) => {
        const parsed = WorktreeMergeParamsSchema.parse(params);
        const wt = requireStore().getWorktree(parsed.worktreeId);
        if (!wt) throw new Error(`Unknown worktreeId: ${parsed.worktreeId}`);
        const project = requireProject(wt.projectId);
        await opts.onWorktreeRemoved?.(wt.path);
        const result = await mergeGitWorktree({
          repoPath: project.path,
          worktree: wt,
          strategy: parsed.strategy,
          ...(parsed.commitMessage !== undefined ? { commitMessage: parsed.commitMessage } : {}),
        });
        const updated = requireStore().updateWorktreeStatus(wt.id, "merged");
        if (updated) {
          opts.broadcastEvent({ method: "worktree.updated", params: updated });
        }
        return { ...result, worktree: updated };
      });

      register("worktrees.discard", async (params) => {
        const { worktreeId } = WorktreeIdParamsSchema.parse(params);
        const wt = requireStore().getWorktree(worktreeId);
        if (!wt) throw new Error(`Unknown worktreeId: ${worktreeId}`);
        const project = requireProject(wt.projectId);
        await opts.onWorktreeRemoved?.(wt.path);
        await discardGitWorktree({ repoPath: project.path, worktree: wt });
        const updated = requireStore().updateWorktreeStatus(wt.id, "discarded");
        if (updated) {
          opts.broadcastEvent({ method: "worktree.updated", params: updated });
        }
        return { discarded: true, worktree: updated };
      });

      register("worktrees.promoteToIde", async (params) => {
        const { worktreeId } = WorktreeIdParamsSchema.parse(params);
        const wt = requireStore().getWorktree(worktreeId);
        if (!wt || wt.status !== "active") {
          throw new Error(`Worktree "${worktreeId}" is not active`);
        }
        // Boot/retarget Theia FIRST so a failed boot never leaves stale `promoted_to_ide = 1` in SQLite.
        const ideStatus = await opts.promoteWorkspaceToIde(wt.path, wt.id, wt.branch);
        requireStore().setPromotedWorktree(wt.id);
        const updated = requireStore().getWorktree(wt.id);
        if (updated) {
          opts.broadcastEvent({ method: "worktree.updated", params: updated });
        }
        return { worktree: updated, ideStatus };
      });

      // --- MCP Servers & Importer ---
      register("mcp.list", (params) => {
        const projectId =
          typeof params.projectId === "string" && params.projectId.trim()
            ? params.projectId.trim()
            : undefined;
        return requireStore().listMcpServers(projectId);
      });

      register("mcp.save", (params) => {
        const input = McpServerInputSchema.parse(params);
        const config = buildMcpServerConfig(input);
        return requireStore().upsertMcpServer(config);
      });

      register("mcp.remove", (params) => {
        const id = z.object({ id: z.string().min(1) }).parse(params).id;
        return { removed: requireStore().deleteMcpServer(id) };
      });

      register("mcp.importConfigs", (params) => {
        const projectId =
          typeof params.projectId === "string" && params.projectId.trim()
            ? params.projectId.trim()
            : null;
        const repoPath = projectId ? requireProject(projectId).path : null;
        const result = importExternalMcpConfigs({
          projectId,
          repoPath,
          ...(opts.homeDir !== undefined ? { homeDir: opts.homeDir } : {}),
        });
        for (const cfg of result.imported) {
          requireStore().upsertMcpServer(cfg);
        }
        return result;
      });

      register("mcp.listTools", async (params) => {
        const id = z.object({ id: z.string().min(1) }).parse(params).id;
        const server = requireStore().getMcpServer(id);
        if (!server) throw new Error(`Unknown MCP server id: ${id}`);
        const project = server.projectId ? opts.getRegistry().getById(server.projectId) : null;
        const trustApproval = project ? requireStore().getTrustRecord(project.id) : null;
        const tools = await listMcpServerTools({
          server,
          repoPath: project?.path ?? null,
          storedTrustApproval: trustApproval,
          offlineMode: opts.getUiPreferences().offlineMode,
          fetchImpl: fetchFn,
        });
        return { serverId: server.id, tools };
      });

      register("mcp.callTool", async (params) => {
        const parsed = McpCallToolParamsSchema.parse(params);
        const server = requireStore().getMcpServer(parsed.id);
        if (!server) throw new Error(`Unknown MCP server id: ${parsed.id}`);
        const project = server.projectId ? opts.getRegistry().getById(server.projectId) : null;
        const trustApproval = project ? requireStore().getTrustRecord(project.id) : null;
        const result = await callMcpServerTool({
          server,
          toolName: parsed.toolName,
          arguments: parsed.arguments,
          repoPath: project?.path ?? null,
          storedTrustApproval: trustApproval,
          offlineMode: opts.getUiPreferences().offlineMode,
          fetchImpl: fetchFn,
        });
        return {
          serverId: server.id,
          toolName: parsed.toolName,
          content: result.content,
          isError: result.isError,
        };
      });

      // --- Portable SKILL.md ---
      register("skills.list", (params) => {
        const projectId =
          typeof params.projectId === "string" && params.projectId.trim()
            ? params.projectId.trim()
            : null;
        const project = projectId ? requireProject(projectId) : null;
        const approval = project ? requireStore().getTrustRecord(project.id) : null;
        return discoverSkills({
          projectId: project?.id ?? null,
          repoPath: project?.path ?? null,
          storedTrustApproval: approval,
          ...(opts.userSkillsDir !== undefined ? { userSkillsDir: opts.userSkillsDir } : {}),
        });
      });

      // --- External 5 CLIs (Declarative 2-Layer Adapter) ---
      register("clis.discover", (params) => {
        const projectId =
          typeof params.projectId === "string" && params.projectId.trim()
            ? params.projectId.trim()
            : null;
        const project = projectId ? requireProject(projectId) : null;
        const repoTrusted = project
          ? evaluateTrustGrant(project.id, project.path, requireStore().getTrustRecord(project.id))
              .status === "trusted"
          : false;
        return discoverAvailableClis({
          repoPath: project?.path ?? null,
          repoTrusted,
        });
      });

      register("clis.sessions", (params) => {
        const projectId =
          typeof params.projectId === "string" && params.projectId.trim()
            ? params.projectId.trim()
            : undefined;
        const live = cliSupervisor.listSessions(projectId);
        const liveIds = new Set(live.map((s) => s.id));
        const persisted = requireStore()
          .listCliSessions(projectId)
          .filter((s) => !liveIds.has(s.id));
        return [...live, ...persisted];
      });

      register("clis.start", async (params) => {
        const parsed = CliStartParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        const repoTrusted =
          evaluateTrustGrant(project.id, project.path, requireStore().getTrustRecord(project.id))
            .status === "trusted";
        const profiles = loadCliProfiles({ repoPath: project.path, repoTrusted });
        const found = profiles.find((p) => p.profile.id === parsed.cliId);
        if (!found) {
          throw new Error(`Unknown CLI profile "${parsed.cliId}"`);
        }
        const resolvedExe = resolveExecutableOnPath(found.profile.command);
        if (!resolvedExe) {
          throw new Error(
            `CLI executable "${found.profile.command}" is not installed or not on PATH.`,
          );
        }

        let cwd = project.path;
        if (parsed.worktreeId) {
          const wt = requireStore().getWorktree(parsed.worktreeId);
          if (!wt || wt.projectId !== project.id || wt.status !== "active") {
            throw new Error(`Invalid active worktreeId: ${parsed.worktreeId}`);
          }
          cwd = wt.path;
        }

        const offlineMode = opts.getUiPreferences().offlineMode;
        const extraEnv =
          !offlineMode && opts.resolveCliEnvSecrets
            ? await opts.resolveCliEnvSecrets(found.profile.envAllowlist).catch(() => ({}))
            : {};

        const session = cliSupervisor.startSession({
          projectId: project.id,
          worktreeId: parsed.worktreeId ?? null,
          cwd,
          busDir: path.join(project.path, ".gaolda", "bus"),
          profile: found.profile,
          mode: parsed.mode,
          ...(parsed.prompt !== undefined ? { prompt: parsed.prompt } : {}),
          resumeToken: parsed.resumeToken ?? null,
          offlineMode,
          extraEnv,
          resolvedExecutable: resolvedExe,
          ...(parsed.cols !== undefined ? { cols: parsed.cols } : {}),
          ...(parsed.rows !== undefined ? { rows: parsed.rows } : {}),
        });
        requireStore().upsertCliSession(session);
        return session;
      });

      register("clis.sendInput", (params) => {
        const { sessionId, data } = CliSendInputParamsSchema.parse(params);
        return { ok: cliSupervisor.sendInput(sessionId, data) };
      });

      register("clis.resize", (params) => {
        const { sessionId, cols, rows } = CliResizeParamsSchema.parse(params);
        return { ok: cliSupervisor.resize(sessionId, cols, rows) };
      });

      register("clis.stop", async (params) => {
        const { sessionId } = CliSessionIdParamsSchema.parse(params);
        const stopped = await cliSupervisor.stopSession(sessionId);
        return { stopped: stopped !== null, session: stopped };
      });

      register("clis.logs", (params) => {
        const { sessionId } = CliSessionIdParamsSchema.parse(params);
        return cliSupervisor.getLogs(sessionId);
      });

      // --- Shared Bus (.gaolda/bus/) ---
      register("bus.publish", (params) => {
        const parsed = BusPublishParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        const msg = publishBusMessage(project.path, {
          projectId: project.id,
          sender: parsed.sender,
          topic: parsed.topic,
          worktreeId: parsed.worktreeId ?? null,
          payload: parsed.payload,
        });
        opts.broadcastEvent({ method: "bus.message", params: msg });
        return msg;
      });

      register("bus.list", (params) => {
        const { projectId } = ProjectIdParamsSchema.parse(params);
        const limit =
          typeof params.limit === "number" && Number.isFinite(params.limit) ? params.limit : 100;
        const project = requireProject(projectId);
        return listBusMessages(project.path, limit);
      });

      // --- Cursor Editing Layer (Tab FIM, @context, Inline Edit Cmd+K, Composer) ---
      register("cursor.fim", async (params) => {
        const req = FimRequestSchema.parse(params);
        return fimEngine.complete(req);
      });

      register("cursor.resolveContext", async (params) => {
        const parsed = ResolveContextParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        const mentions = parseContextMentions(parsed.prompt);
        const autoTerminal = parsed.terminalOutput ?? resolveLatestTerminalTail(project.id);
        return resolveContextMentions({
          repoPath: project.path,
          mentions,
          ...(parsed.maxTotalTokens !== undefined ? { maxTotalTokens: parsed.maxTotalTokens } : {}),
          offlineMode: opts.getUiPreferences().offlineMode,
          ...(autoTerminal !== undefined ? { terminalOutput: autoTerminal } : {}),
          fetchImpl: fetchFn,
        });
      });

      register("cursor.setEditorContext", (params) => {
        const parsed = z
          .object({
            filePath: z.string().nullable().optional(),
            startLine: z.number().int().positive().nullable().optional(),
            endLine: z.number().int().positive().nullable().optional(),
            selectedText: z.string().max(32_000).nullable().optional(),
          })
          .parse(params);
        const updatedAt = new Date().toISOString();
        latestEditorContext = {
          filePath: parsed.filePath ?? null,
          startLine: parsed.startLine ?? null,
          endLine: parsed.endLine ?? null,
          selectedText: parsed.selectedText ?? null,
          updatedAt,
        };
        return {
          ...latestEditorContext,
          updatedAt,
        };
      });

      register("cursor.getEditorContext", () => ({ ...latestEditorContext }));

      register("cursor.inlineEdit", async (params) => {
        const parsed = InlineEditParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        return generateInlineEditProposal({
          repoPath: project.path,
          filePath: parsed.filePath,
          startLine: parsed.startLine,
          endLine: parsed.endLine,
          instruction: parsed.instruction,
          generator: opts.inlineEditGenerator ?? defaultInlineGenerator,
        });
      });

      register("cursor.applyInlineEdit", (params) => {
        const parsed = ApplyInlineEditParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        return applyInlineEditHunks({
          repoPath: project.path,
          proposal: parsed.proposal,
          acceptedHunkIds: parsed.acceptedHunkIds,
        });
      });

      register("cursor.composer", async (params) => {
        const parsed = ComposerParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        const autoTerminal = parsed.terminalOutput ?? resolveLatestTerminalTail(project.id);
        return runComposerPlan({
          projectId: project.id,
          repoPath: project.path,
          prompt: parsed.prompt,
          ...(parsed.maxContextTokens !== undefined
            ? { maxContextTokens: parsed.maxContextTokens }
            : {}),
          offlineMode: opts.getUiPreferences().offlineMode,
          ...(autoTerminal !== undefined ? { terminalOutput: autoTerminal } : {}),
          fetchImpl: fetchFn,
          generator: opts.composerGenerator ?? defaultComposerGenerator,
        });
      });

      register("cursor.applyComposerChange", (params) => {
        const parsed = ApplyComposerChangeParamsSchema.parse(params);
        const project = requireProject(parsed.projectId);
        return applyComposerFileChange({
          repoPath: project.path,
          change: parsed.change,
        });
      });

      // --- Offline .vsix Extensions ---
      register("extensions.listVsix", () => {
        return requireStore().listInstalledVsix();
      });

      register("extensions.installVsix", async (params) => {
        const { vsixPath } = InstallVsixParamsSchema.parse(params);
        const installed = installLocalVsix({ vsixPath, pluginsDir });
        const saved = requireStore().upsertInstalledVsix(installed);
        if (opts.onExtensionsChanged) {
          await opts.onExtensionsChanged().catch(() => undefined);
        }
        return saved;
      });

      register("extensions.removeVsix", async (params) => {
        const { id } = RemoveVsixParamsSchema.parse(params);
        const existing = requireStore().getInstalledVsix(id);
        if (!existing) return { removed: false };
        removeInstalledVsix(existing.installPath, pluginsDir);
        requireStore().deleteInstalledVsix(id);
        if (opts.onExtensionsChanged) {
          await opts.onExtensionsChanged().catch(() => undefined);
        }
        return { removed: true };
      });
    },

    async disposeOnStop(): Promise<void> {
      await cliSupervisor.dispose();
    },
  };
}
