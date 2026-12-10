import { z } from "zod";
import { GpuBackendSchema, ResourceProfileSchema } from "./hardware.js";

/**
 * Traffic-light RAM budget fit classification for local GGUF inference.
 */
export const RamFitStatusSchema = z.enum(["green", "yellow", "red"]);
export type RamFitStatus = z.infer<typeof RamFitStatusSchema>;

/**
 * Detailed memory footprint and fit assessment for a GGUF model at a target context length.
 */
export const RamEstimateSchema = z.object({
  ggufBytes: z.number().int().nonnegative(),
  ctxTokens: z.number().int().positive(),
  kvCacheBytes: z.number().int().nonnegative(),
  estimatedRamBytes: z.number().int().nonnegative(),
  estimatedRamMb: z.number().nonnegative(),
  freeRamBytes: z.number().int().nonnegative(),
  freeRamMb: z.number().nonnegative(),
  ratio: z.number().nonnegative(),
  fit: RamFitStatusSchema,
  suggestedCtx: z.number().int().positive().nullable(),
  requiresConfirmation: z.boolean(),
});
export type RamEstimate = z.infer<typeof RamEstimateSchema>;

/**
 * Provenance source for a locally registered GGUF model file.
 */
export const LocalModelSourceSchema = z.enum(["catalog", "huggingface", "usb"]);
export type LocalModelSource = z.infer<typeof LocalModelSourceSchema>;

/**
 * Persisted metadata for an installed local GGUF model.
 */
export const LocalModelEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  repoId: z.string().min(1).nullable(),
  fileName: z.string().min(1),
  quantization: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().min(1),
  localPath: z.string().min(1),
  source: LocalModelSourceSchema,
  createdAt: z.string().datetime({ offset: true }),
});
export type LocalModelEntry = z.infer<typeof LocalModelEntrySchema>;

/**
 * Curated offline-friendly GGUF catalog entry with hardware profile guidance.
 */
export const CatalogModelEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  repoId: z.string().min(1),
  fileName: z.string().min(1),
  quantization: z.string().min(1),
  parameterLabel: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().min(1),
  downloadUrl: z.string().url(),
  minProfile: ResourceProfileSchema,
  defaultCtx: z.number().int().positive(),
  supportsFim: z.boolean(),
  description: z.string().min(1),
});
export type CatalogModelEntry = z.infer<typeof CatalogModelEntrySchema>;

/**
 * Hugging Face GGUF search result normalized for Gaolda Model Hub.
 */
export const HfModelResultSchema = z.object({
  repoId: z.string().min(1),
  modelName: z.string().min(1),
  fileName: z.string().min(1),
  quantization: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  downloadUrl: z.string().url(),
  downloads: z.number().int().nonnegative(),
  likes: z.number().int().nonnegative(),
});
export type HfModelResult = z.infer<typeof HfModelResultSchema>;

/**
 * Installation and acceleration status of the local `llama-server` binary.
 */
export const LlamaRuntimeStatusSchema = z.object({
  installed: z.boolean(),
  binaryPath: z.string().nullable(),
  backend: GpuBackendSchema,
  version: z.string().nullable(),
  sha256: z.string().nullable(),
});
export type LlamaRuntimeStatus = z.infer<typeof LlamaRuntimeStatusSchema>;

/**
 * Curated official `llama.cpp` runtime release entry for 1-click runtime installation.
 */
export const RuntimeCatalogEntrySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  platform: z.enum(["darwin", "linux", "win32"]),
  arch: z.enum(["arm64", "x64"]),
  backend: GpuBackendSchema,
  version: z.string().min(1),
  fileName: z.string().min(1),
  downloadUrl: z.string().url(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i, "sha256 must be a 64-character hex digest"),
  recommended: z.boolean(),
  notes: z.string().min(1),
});
export type RuntimeCatalogEntry = z.infer<typeof RuntimeCatalogEntrySchema>;

/**
 * Result payload returned by `projects.listFiles` for quick-edit file autocomplete.
 */
export const ProjectFilesResultSchema = z.object({
  projectId: z.string().min(1),
  files: z.array(z.string()),
  truncated: z.boolean(),
});
export type ProjectFilesResult = z.infer<typeof ProjectFilesResultSchema>;

/**
 * Lifecycle state of the on-demand `llama-server` local inference process.
 */
export const ActiveLocalModelStateSchema = z.enum(["unloaded", "loading", "ready", "unloading"]);
export type ActiveLocalModelState = z.infer<typeof ActiveLocalModelStateSchema>;

/**
 * Live runtime status of the active `llama-server` process and loaded GGUF weights.
 */
export const ActiveLocalModelStatusSchema = z.object({
  state: ActiveLocalModelStateSchema,
  modelId: z.string().nullable(),
  modelName: z.string().nullable(),
  port: z.number().int().positive().max(65535).nullable(),
  baseUrl: z.string().nullable(),
  pid: z.number().int().positive().nullable(),
  ctxSize: z.number().int().positive().nullable(),
  estimatedRamMb: z.number().nonnegative().nullable(),
  tokensPerSec: z.number().nonnegative().nullable(),
  lastUsedAt: z.string().nullable(),
});
export type ActiveLocalModelStatus = z.infer<typeof ActiveLocalModelStatusSchema>;

/**
 * Download artifact target category.
 */
export const DownloadTargetSchema = z.enum(["model", "runtime"]);
export type DownloadTarget = z.infer<typeof DownloadTargetSchema>;

/**
 * Lifecycle state for a verified streaming download.
 */
export const DownloadStateSchema = z.enum([
  "downloading",
  "verifying",
  "completed",
  "failed",
  "cancelled",
]);
export type DownloadState = z.infer<typeof DownloadStateSchema>;

/**
 * WebSocket progress event emitted during model or runtime downloads.
 */
export const DownloadProgressEventSchema = z.object({
  downloadId: z.string().min(1),
  target: DownloadTargetSchema,
  fileName: z.string().min(1),
  receivedBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative().nullable(),
  percent: z.number().min(0).max(100).nullable(),
  state: DownloadStateSchema,
  error: z.string().nullable(),
});
export type DownloadProgressEvent = z.infer<typeof DownloadProgressEventSchema>;

/**
 * Supported external local/LAN inference server implementations.
 */
export const ExternalProviderKindSchema = z.enum(["ollama", "lmstudio"]);
export type ExternalProviderKind = z.infer<typeof ExternalProviderKindSchema>;

/**
 * Network discovery scope for external Ollama / LM Studio endpoints.
 */
export const ExternalProviderScopeSchema = z.enum(["local", "lan"]);
export type ExternalProviderScope = z.infer<typeof ExternalProviderScopeSchema>;

/**
 * Probe result for an external Ollama or LM Studio inference node.
 */
export const ExternalProviderDiscoverySchema = z.object({
  id: z.string().min(1),
  kind: ExternalProviderKindSchema,
  scope: ExternalProviderScopeSchema,
  baseUrl: z.string().url(),
  reachable: z.boolean(),
  models: z.array(z.string()),
  visionModels: z.array(z.string()).optional(),
  latencyMs: z.number().nonnegative().nullable(),
});
export type ExternalProviderDiscovery = z.infer<typeof ExternalProviderDiscoverySchema>;

/**
 * Supported cloud LLM provider families.
 */
export const CloudProviderKindSchema = z.enum([
  "anthropic",
  "openai",
  "deepseek",
  "gemini",
  "openrouter",
  "custom",
]);
export type CloudProviderKind = z.infer<typeof CloudProviderKindSchema>;

/**
 * Strict secret-free cloud provider configuration returned over RPC and persisted in SQLite.
 * Raw API keys live exclusively in the OS Keychain and are never accepted or returned here.
 */
export const CloudProviderConfigSchema = z
  .object({
    id: z.string().min(1),
    provider: CloudProviderKindSchema,
    displayName: z.string().min(1),
    baseUrl: z.string().url(),
    defaultModel: z.string().min(1),
    hasApiKey: z.boolean(),
    keyHint: z.string().nullable(),
    promptCacheEnabled: z.boolean(),
    enabled: z.boolean(),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type CloudProviderConfig = z.infer<typeof CloudProviderConfigSchema>;

/**
 * Write-only RPC input parameters for saving a cloud provider and optionally storing its API key
 * in the OS Keychain.
 */
export const CloudProviderSaveParamsSchema = z.object({
  id: z.string().min(1),
  provider: CloudProviderKindSchema,
  displayName: z.string().min(1),
  baseUrl: z.string().url(),
  defaultModel: z.string().min(1),
  apiKey: z.string().min(1).optional(),
  promptCacheEnabled: z.boolean().default(true),
  enabled: z.boolean().default(true),
});
export type CloudProviderSaveParams = z.infer<typeof CloudProviderSaveParamsSchema>;

/**
 * Persisted hybrid model routing and token/memory budget configuration.
 */
export const ModelRoutingConfigSchema = z.object({
  chatModel: z.string().nullable().default(null),
  agentModel: z.string().nullable().default(null),
  fimModel: z.string().nullable().default(null),
  contextTokenBudget: z.number().int().min(1024).max(1_000_000).default(8192),
  chatLightMode: z.boolean().default(true),
  autoUnloadMinutes: z.number().int().min(0).max(1440).default(10),
  lanHosts: z.array(z.string()).default([]),
});
export type ModelRoutingConfig = z.infer<typeof ModelRoutingConfigSchema>;

/**
 * Strict partial patch payload accepted by `router.setConfig`.
 */
export const ModelRoutingConfigPatchSchema = ModelRoutingConfigSchema.partial().strict();
export type ModelRoutingConfigPatch = z.infer<typeof ModelRoutingConfigPatchSchema>;

/**
 * Pre-flight turn token and prompt-cache savings estimate.
 */
export const TurnTokenEstimateSchema = z.object({
  mode: z.enum(["chat", "agent"]),
  systemTokens: z.number().int().nonnegative(),
  toolSchemaTokens: z.number().int().nonnegative(),
  promptTokens: z.number().int().nonnegative(),
  estimatedInputTokens: z.number().int().nonnegative(),
  promptCacheEnabled: z.boolean(),
  estimatedCacheSavingsPct: z.number().min(0).max(100),
});
export type TurnTokenEstimate = z.infer<typeof TurnTokenEstimateSchema>;
