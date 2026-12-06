import { z } from "zod";
import { SafeTaskIdSchema } from "./milestone3.js";

// ---------------------------------------------------------------------------
// 1. Dual Spec Graph (Visual Navigator + Executable DAG State Machine)
// ---------------------------------------------------------------------------

export const SpecGraphModeSchema = z.enum(["navigator", "dag"]);
export type SpecGraphMode = z.infer<typeof SpecGraphModeSchema>;

export const SpecNodeStatusSchema = z.enum([
  "pending",
  "ready",
  "running",
  "review",
  "done",
  "failed",
  "blocked",
]);
export type SpecNodeStatus = z.infer<typeof SpecNodeStatusSchema>;

export const SpecNodeSchema = z.object({
  id: SafeTaskIdSchema,
  title: z.string().min(1).max(200),
  filePath: z.string().min(1),
  dependsOn: z.array(SafeTaskIdSchema).default([]),
  status: SpecNodeStatusSchema.default("pending"),
  mode: SpecGraphModeSchema.default("navigator"),
  agentProfile: z.string().min(1).max(120).default("default"),
  worktree: z.string().nullable().default(null),
  bodyPreview: z.string().default(""),
  unblocked: z.boolean().default(false),
  inCycle: z.boolean().default(false),
  updatedAt: z.string().datetime({ offset: true }),
});
export type SpecNode = z.infer<typeof SpecNodeSchema>;

export const SpecGraphEdgeSchema = z.object({
  from: SafeTaskIdSchema,
  to: SafeTaskIdSchema,
  satisfied: z.boolean(),
});
export type SpecGraphEdge = z.infer<typeof SpecGraphEdgeSchema>;

export const SpecGraphSnapshotSchema = z.object({
  projectId: z.string().min(1),
  repoPath: z.string().min(1),
  mode: SpecGraphModeSchema,
  nodes: z.array(SpecNodeSchema),
  edges: z.array(SpecGraphEdgeSchema),
  topologicalOrder: z.array(SafeTaskIdSchema),
  cyclePaths: z.array(z.array(SafeTaskIdSchema)),
  maxParallelWorkers: z.number().int().positive(),
  activeWorkers: z.number().int().nonnegative(),
});
export type SpecGraphSnapshot = z.infer<typeof SpecGraphSnapshotSchema>;

export const SpecCreateParamsSchema = z.object({
  projectId: z.string().min(1),
  id: SafeTaskIdSchema,
  title: z.string().min(1).max(200),
  dependsOn: z.array(SafeTaskIdSchema).default([]),
  status: SpecNodeStatusSchema.default("pending"),
  agentProfile: z.string().min(1).max(120).default("default"),
  body: z.string().default(""),
});
export type SpecCreateParams = z.infer<typeof SpecCreateParamsSchema>;

export const SpecUpdateNodeParamsSchema = z.object({
  projectId: z.string().min(1),
  nodeId: SafeTaskIdSchema,
  title: z.string().min(1).max(200).optional(),
  dependsOn: z.array(SafeTaskIdSchema).optional(),
  status: SpecNodeStatusSchema.optional(),
  agentProfile: z.string().min(1).max(120).optional(),
  worktree: z.string().nullable().optional(),
  body: z.string().optional(),
});
export type SpecUpdateNodeParams = z.infer<typeof SpecUpdateNodeParamsSchema>;

export const SpecSetModeParamsSchema = z.object({
  projectId: z.string().min(1),
  mode: SpecGraphModeSchema,
});
export type SpecSetModeParams = z.infer<typeof SpecSetModeParamsSchema>;

export const SpecReadNodeParamsSchema = z.object({
  projectId: z.string().min(1),
  nodeId: SafeTaskIdSchema,
});
export type SpecReadNodeParams = z.infer<typeof SpecReadNodeParamsSchema>;

export const SpecReadNodeResultSchema = z.object({
  node: SpecNodeSchema,
  body: z.string(),
});
export type SpecReadNodeResult = z.infer<typeof SpecReadNodeResultSchema>;

export const SpecDispatchResultSchema = z.object({
  projectId: z.string().min(1),
  dispatchedNodeIds: z.array(SafeTaskIdSchema),
  skippedReason: z.string().nullable().default(null),
  snapshot: SpecGraphSnapshotSchema,
});
export type SpecDispatchResult = z.infer<typeof SpecDispatchResultSchema>;

// ---------------------------------------------------------------------------
// 2. Browser Preview On-Demand (CDP over System Chrome / Edge / Brave / Chromium)
// ---------------------------------------------------------------------------

export const BrowserIdSchema = z.enum(["chrome", "edge", "brave", "chromium"]);
export type BrowserId = z.infer<typeof BrowserIdSchema>;

export const BrowserCandidateSchema = z.object({
  id: BrowserIdSchema,
  name: z.string().min(1),
  executablePath: z.string().nullable(),
  available: z.boolean(),
});
export type BrowserCandidate = z.infer<typeof BrowserCandidateSchema>;

export const BrowserPreviewStateSchema = z.enum(["stopped", "starting", "running"]);
export type BrowserPreviewState = z.infer<typeof BrowserPreviewStateSchema>;

export const BrowserPreviewStatusSchema = z.object({
  state: BrowserPreviewStateSchema,
  browserId: BrowserIdSchema.nullable().default(null),
  browserName: z.string().nullable().default(null),
  executablePath: z.string().nullable().default(null),
  pid: z.number().int().positive().nullable().default(null),
  cdpPort: z.number().int().min(1).max(65535).nullable().default(null),
  activeUrl: z.string().nullable().default(null),
  pageTitle: z.string().nullable().default(null),
  detectedLocalPorts: z.array(z.number().int().min(1).max(65535)).default([]),
});
export type BrowserPreviewStatus = z.infer<typeof BrowserPreviewStatusSchema>;

export const BrowserLaunchParamsSchema = z.object({
  browserId: BrowserIdSchema.optional(),
  url: z.string().min(1).optional(),
  headless: z.boolean().default(true),
});
export type BrowserLaunchParams = z.infer<typeof BrowserLaunchParamsSchema>;

export const BrowserNavigateParamsSchema = z.object({
  url: z.string().min(1),
});
export type BrowserNavigateParams = z.infer<typeof BrowserNavigateParamsSchema>;

export const BrowserConsoleEntrySchema = z.object({
  timestamp: z.string().datetime({ offset: true }),
  level: z.enum(["log", "info", "warn", "error", "debug"]),
  text: z.string(),
});
export type BrowserConsoleEntry = z.infer<typeof BrowserConsoleEntrySchema>;

export const BrowserNetworkEntrySchema = z.object({
  timestamp: z.string().datetime({ offset: true }),
  requestId: z.string().min(1),
  method: z.string().min(1),
  url: z.string().min(1),
  status: z.number().int().nullable().default(null),
  resourceType: z.string().default("other"),
  failed: z.boolean().default(false),
});
export type BrowserNetworkEntry = z.infer<typeof BrowserNetworkEntrySchema>;

export const BrowserDomSnapshotSchema = z.object({
  url: z.string(),
  title: z.string(),
  elementCount: z.number().int().nonnegative(),
  headings: z.array(z.string()),
  textExcerpt: z.string(),
  capturedAt: z.string().datetime({ offset: true }),
});
export type BrowserDomSnapshot = z.infer<typeof BrowserDomSnapshotSchema>;

export const BrowserScreenshotSchema = z.object({
  mimeType: z.literal("image/png"),
  base64Data: z.string().min(1),
  url: z.string(),
  capturedAt: z.string().datetime({ offset: true }),
});
export type BrowserScreenshot = z.infer<typeof BrowserScreenshotSchema>;
