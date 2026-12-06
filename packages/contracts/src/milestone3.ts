import { z } from "zod";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SAFE_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

/**
 * Safe slug/identifier schema that rejects path traversal (`..`, `/`, `\`) and shell metacharacters.
 */
export const SafeTaskIdSchema = z
  .string()
  .trim()
  .regex(SAFE_ID_RE, "Identifier must match /^[a-zA-Z0-9._-]{1,80}$/")
  .refine((v) => v !== "." && v !== ".." && !v.includes(".."), {
    message: "Identifier must not contain path traversal segments",
  });

// ---------------------------------------------------------------------------
// 1. Repository Trust Grant
// ---------------------------------------------------------------------------

export const TrustArtifactKindSchema = z.enum(["mcp", "harness", "skill", "hook"]);
export type TrustArtifactKind = z.infer<typeof TrustArtifactKindSchema>;

export const TrustArtifactSchema = z.object({
  path: z.string().min(1),
  kind: TrustArtifactKindSchema,
  sha256: z.string().regex(SHA256_HEX_RE),
});
export type TrustArtifact = z.infer<typeof TrustArtifactSchema>;

export const TrustStatusSchema = z.enum(["untrusted", "trusted", "stale"]);
export type TrustStatus = z.infer<typeof TrustStatusSchema>;

export const TrustGrantStateSchema = z.object({
  projectId: z.string().min(1),
  status: TrustStatusSchema,
  currentHash: z.string().regex(SHA256_HEX_RE),
  approvedHash: z.string().regex(SHA256_HEX_RE).nullable(),
  approvedAt: z.string().datetime({ offset: true }).nullable(),
  artifacts: z.array(TrustArtifactSchema),
});
export type TrustGrantState = z.infer<typeof TrustGrantStateSchema>;

// ---------------------------------------------------------------------------
// 2. Multi-Repo Git Worktrees
// ---------------------------------------------------------------------------

export const WorktreeStatusSchema = z.enum(["active", "merged", "discarded"]);
export type WorktreeStatus = z.infer<typeof WorktreeStatusSchema>;

export const WorktreeEntrySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  taskId: SafeTaskIdSchema,
  branch: z.string().min(1),
  baseBranch: z.string().min(1),
  path: z.string().min(1),
  status: WorktreeStatusSchema,
  promotedToIde: z.boolean().default(false),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
export type WorktreeEntry = z.infer<typeof WorktreeEntrySchema>;

export const WorktreeDiffFileSchema = z.object({
  path: z.string().min(1),
  status: z.enum(["added", "modified", "deleted", "renamed", "untracked"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  patch: z.string(),
});
export type WorktreeDiffFile = z.infer<typeof WorktreeDiffFileSchema>;

export const WorktreeDiffSummarySchema = z.object({
  worktreeId: z.string().min(1),
  branch: z.string().min(1),
  baseBranch: z.string().min(1),
  files: z.array(WorktreeDiffFileSchema),
  totalAdditions: z.number().int().nonnegative(),
  totalDeletions: z.number().int().nonnegative(),
  rawDiff: z.string(),
});
export type WorktreeDiffSummary = z.infer<typeof WorktreeDiffSummarySchema>;

export const WorktreeTestResultSchema = z.object({
  worktreeId: z.string().min(1),
  command: z.array(z.string().min(1)).min(1),
  exitCode: z.number().int(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number().int().nonnegative(),
  passed: z.boolean(),
});
export type WorktreeTestResult = z.infer<typeof WorktreeTestResultSchema>;

export const WorktreeMergeStrategySchema = z.enum(["merge", "squash"]);
export type WorktreeMergeStrategy = z.infer<typeof WorktreeMergeStrategySchema>;

// ---------------------------------------------------------------------------
// 3. MCP Servers & Multi-IDE Config Importer
// ---------------------------------------------------------------------------

export const McpTransportSchema = z.enum(["stdio", "http", "sse"]);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpSourceSchema = z.enum(["gaolda", "claude", "cursor", "vscode", "repo"]);
export type McpSource = z.infer<typeof McpSourceSchema>;

export const McpServerConfigSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1).nullable().default(null),
  name: z.string().min(1),
  transport: McpTransportSchema,
  command: z.string().nullable().default(null),
  args: z.array(z.string()).default([]),
  url: z.string().nullable().default(null),
  /** Environment variable names forwarded to the MCP process (never raw secret values). */
  envKeys: z.array(z.string().min(1)).default([]),
  enabled: z.boolean().default(true),
  source: McpSourceSchema.default("gaolda"),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;

export const McpServerInputSchema = z
  .object({
    id: SafeTaskIdSchema.optional(),
    projectId: z.string().min(1).nullable().optional(),
    name: z.string().trim().min(1).max(120),
    transport: McpTransportSchema,
    command: z.string().trim().min(1).nullable().optional(),
    args: z.array(z.string()).default([]),
    url: z.string().trim().min(1).nullable().optional(),
    envKeys: z.array(z.string().trim().min(1)).default([]),
    enabled: z.boolean().default(true),
    source: McpSourceSchema.default("gaolda"),
  })
  .superRefine((val, ctx) => {
    if (val.transport === "stdio" && !val.command) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["command"],
        message: "stdio MCP servers require a non-empty command",
      });
    }
    if ((val.transport === "http" || val.transport === "sse") && !val.url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["url"],
        message: "http/sse MCP servers require a non-empty url",
      });
    }
  });
export type McpServerInput = z.infer<typeof McpServerInputSchema>;

export const McpToolInfoSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});
export type McpToolInfo = z.infer<typeof McpToolInfoSchema>;

export const McpImportResultSchema = z.object({
  imported: z.array(McpServerConfigSchema),
  skipped: z.array(
    z.object({
      name: z.string(),
      source: McpSourceSchema,
      reason: z.string(),
    }),
  ),
  sourcesScanned: z.array(z.string()),
});
export type McpImportResult = z.infer<typeof McpImportResultSchema>;

// ---------------------------------------------------------------------------
// 4. Portable SKILL.md Discovery
// ---------------------------------------------------------------------------

export const SkillScopeSchema = z.enum(["repo", "user"]);
export type SkillScope = z.infer<typeof SkillScopeSchema>;

export const SkillEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  path: z.string().min(1),
  scope: SkillScopeSchema,
  triggers: z.array(z.string()).default([]),
  hasScripts: z.boolean(),
  trusted: z.boolean(),
  bodyPreview: z.string(),
});
export type SkillEntry = z.infer<typeof SkillEntrySchema>;

// ---------------------------------------------------------------------------
// 5. Declarative 2-Layer External CLI Adapter (All 5 CLIs) & .gaolda/bus/
// ---------------------------------------------------------------------------

export const ExternalCliKindSchema = z.enum([
  "claude",
  "opencode",
  "codex",
  "pi",
  "gemini",
  "agy",
  "shell",
  "custom",
]);
export type ExternalCliKind = z.infer<typeof ExternalCliKindSchema>;

export const CliOutputProtocolSchema = z.enum(["ndjson", "json", "pty"]);
export type CliOutputProtocol = z.infer<typeof CliOutputProtocolSchema>;

export const CliHarnessProfileSchema = z.object({
  id: SafeTaskIdSchema,
  kind: ExternalCliKindSchema,
  displayName: z.string().min(1),
  command: z.string().min(1),
  structuredArgs: z.array(z.string()).default([]),
  promptArgFlag: z.string().nullable().default(null),
  resumeArgFlag: z.string().nullable().default(null),
  ptyArgs: z.array(z.string()).default([]),
  protocol: CliOutputProtocolSchema.default("ndjson"),
  envAllowlist: z.array(z.string()).default([]),
});
export type CliHarnessProfile = z.infer<typeof CliHarnessProfileSchema>;

export const CliAvailabilitySchema = z.object({
  id: z.string().min(1),
  kind: ExternalCliKindSchema,
  displayName: z.string().min(1),
  command: z.string().min(1),
  installed: z.boolean(),
  resolvedPath: z.string().nullable(),
  supportsStructured: z.boolean(),
  supportsResume: z.boolean(),
  source: z.enum(["builtin", "repo", "user"]),
});
export type CliAvailability = z.infer<typeof CliAvailabilitySchema>;

export const CliSessionModeSchema = z.enum(["structured", "pty"]);
export type CliSessionMode = z.infer<typeof CliSessionModeSchema>;

export const CliSessionStatusSchema = z.enum(["running", "idle", "exited", "error", "interrupted"]);
export type CliSessionStatus = z.infer<typeof CliSessionStatusSchema>;

export const CliTurnCardKindSchema = z.enum([
  "user",
  "assistant",
  "tool_call",
  "tool_result",
  "status",
  "error",
]);
export type CliTurnCardKind = z.infer<typeof CliTurnCardKindSchema>;

export const CliTurnCardSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  index: z.number().int().nonnegative(),
  kind: CliTurnCardKindSchema,
  title: z.string(),
  content: z.string(),
  toolName: z.string().nullable().default(null),
  timestamp: z.string().datetime({ offset: true }),
});
export type CliTurnCard = z.infer<typeof CliTurnCardSchema>;

export const CliSessionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  worktreeId: z.string().nullable().default(null),
  cliId: z.string().min(1),
  kind: ExternalCliKindSchema,
  mode: CliSessionModeSchema,
  status: CliSessionStatusSchema,
  resumeToken: z.string().nullable().default(null),
  cwd: z.string().min(1),
  pid: z.number().int().positive().nullable().default(null),
  exitCode: z.number().int().nullable().default(null),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }).nullable().default(null),
});
export type CliSession = z.infer<typeof CliSessionSchema>;

export const BusMessageSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  sender: z.string().min(1),
  topic: z.string().min(1),
  worktreeId: z.string().nullable().default(null),
  payload: z.record(z.string(), z.unknown()).default({}),
  timestamp: z.string().datetime({ offset: true }),
});
export type BusMessage = z.infer<typeof BusMessageSchema>;

// ---------------------------------------------------------------------------
// 6. Cursor Editing Layer (Tab FIM, Inline Edit Cmd+K, Composer @context, VSIX)
// ---------------------------------------------------------------------------

export const ContextMentionKindSchema = z.enum([
  "file",
  "folder",
  "symbol",
  "git",
  "terminal",
  "docs",
  "web",
]);
export type ContextMentionKind = z.infer<typeof ContextMentionKindSchema>;

export const ContextMentionSchema = z.object({
  kind: ContextMentionKindSchema,
  target: z.string().default(""),
  raw: z.string().min(1),
});
export type ContextMention = z.infer<typeof ContextMentionSchema>;

export const ResolvedContextItemSchema = z.object({
  kind: ContextMentionKindSchema,
  target: z.string(),
  label: z.string().min(1),
  content: z.string(),
  estimatedTokens: z.number().int().nonnegative(),
  truncated: z.boolean().default(false),
});
export type ResolvedContextItem = z.infer<typeof ResolvedContextItemSchema>;

export const FimRequestSchema = z.object({
  documentId: z.string().min(1),
  filePath: z.string().min(1),
  language: z.string().min(1).default("plaintext"),
  prefix: z.string(),
  suffix: z.string().default(""),
  maxTokens: z.number().int().min(8).max(512).default(128),
  debounceMs: z.number().int().min(0).max(1000).default(180),
});
export type FimRequest = z.infer<typeof FimRequestSchema>;

export const FimResponseSchema = z.object({
  documentId: z.string().min(1),
  completion: z.string(),
  cached: z.boolean(),
  aborted: z.boolean().default(false),
  routeKind: z.enum(["local-infill", "openai-chat", "cache", "none"]),
  modelId: z.string().nullable(),
  latencyMs: z.number().int().nonnegative(),
});
export type FimResponse = z.infer<typeof FimResponseSchema>;

export const InlineEditHunkStatusSchema = z.enum(["pending", "accepted", "rejected"]);
export type InlineEditHunkStatus = z.infer<typeof InlineEditHunkStatusSchema>;

export const InlineEditHunkSchema = z.object({
  id: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  originalLines: z.array(z.string()),
  proposedLines: z.array(z.string()),
  status: InlineEditHunkStatusSchema.default("pending"),
});
export type InlineEditHunk = z.infer<typeof InlineEditHunkSchema>;

export const InlineEditProposalSchema = z.object({
  id: z.string().min(1),
  filePath: z.string().min(1),
  baseHash: z.string().regex(SHA256_HEX_RE),
  instruction: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  hunks: z.array(InlineEditHunkSchema),
  modelUsed: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
});
export type InlineEditProposal = z.infer<typeof InlineEditProposalSchema>;

export const ComposerFileChangeSchema = z.object({
  filePath: z.string().min(1),
  baseHash: z.string().regex(SHA256_HEX_RE).nullable(),
  action: z.enum(["create", "modify", "delete"]),
  proposedContent: z.string(),
  diffPreview: z.string(),
  status: z.enum(["pending", "applied", "discarded"]).default("pending"),
});
export type ComposerFileChange = z.infer<typeof ComposerFileChangeSchema>;

export const ComposerPlanSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  prompt: z.string().min(1),
  summary: z.string(),
  contextItems: z.array(ResolvedContextItemSchema),
  changes: z.array(ComposerFileChangeSchema),
  modelUsed: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
});
export type ComposerPlan = z.infer<typeof ComposerPlanSchema>;

export const InstalledVsixSchema = z.object({
  id: z.string().min(1),
  publisher: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().default(""),
  installPath: z.string().min(1),
  sha256: z.string().regex(SHA256_HEX_RE),
  installedAt: z.string().datetime({ offset: true }),
});
export type InstalledVsix = z.infer<typeof InstalledVsixSchema>;
