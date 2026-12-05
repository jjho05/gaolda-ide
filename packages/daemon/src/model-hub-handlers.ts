import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type {
  AgentHostController,
  DshDefaultAgentModel,
  ReconfigureAgentProvidersOptions,
} from "@gaolda/agent-harness";
import {
  type ActiveLocalModelStatus,
  ActiveLocalModelStatusSchema,
  type AgentHostStatus,
  AgentHostStatusSchema,
  type CatalogModelEntry,
  type CloudProviderConfig,
  CloudProviderConfigSchema,
  type CloudProviderKind,
  CloudProviderKindSchema,
  type DownloadProgressEvent,
  type ExternalProviderDiscovery,
  GpuBackendSchema,
  type HardwareSnapshot,
  type HfModelResult,
  JSON_RPC_ERROR_CODES,
  type LlamaRuntimeStatus,
  LlamaRuntimeStatusSchema,
  type LocalModelEntry,
  LocalModelEntrySchema,
  type ModelRoutingConfig,
  ModelRoutingConfigPatchSchema,
  type RamEstimate,
  type RpcMethod,
  type RuntimeCatalogEntry,
  type TurnTokenEstimate,
  type UiPreferences,
} from "@gaolda/contracts";
import {
  CURATED_GGUF_CATALOG,
  ChecksumMismatchError,
  DownloadCancelledError,
  type DownloadVerifiedFileResult,
  HybridModelRouter,
  InvalidGgufError,
  InvalidProviderUrlError,
  KeychainSecretStore,
  KeychainUnavailableError,
  LlamaRuntimeNotInstalledError,
  LlamaServerController,
  type LlamaServerControllerOptions,
  LlamaServerLoadAbortedError,
  ModelRouteNotFoundError,
  OfflineModeError,
  OversizeModelError,
  detectRuntimeArchiveKind,
  discoverExternalProviders,
  downloadVerifiedFile,
  estimateModelRam,
  extractRuntimeArchive,
  importLocalGguf,
  importLocalLlamaRuntime,
  inferQuantizationFromFilename,
  isLoopbackUrl,
  isSupportedRuntimeArchiveName,
  maskApiKey,
  normalizeValidatedBaseUrl,
  searchHuggingFaceGguf,
  validateProviderBaseUrl,
  verifyGgufMagicHeader,
} from "@gaolda/model-hub";
import { z } from "zod";
import type { GaoldaDb } from "./db.js";
import { ModelStore } from "./model-store.js";

const BYTES_PER_MIB = 1024 * 1024;
const DEFAULT_CTX_TOKENS = 8192;
const DEFAULT_PROVIDER_TEST_TIMEOUT_MS = 5_000;
const SETTING_LLAMA_RUNTIME_METADATA = "llama_runtime_metadata";
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

const SearchHfParamsSchema = z.object({
  query: z.string().default(""),
  limit: z.number().int().min(1).max(100).optional(),
});

const EstimateRamParamsSchema = z
  .object({
    ggufBytes: z.number().finite().nonnegative().optional(),
    sizeBytes: z.number().finite().nonnegative().optional(),
    modelId: z.string().trim().min(1).optional(),
    ctxTokens: z.number().int().positive().optional(),
    ctxSize: z.number().int().positive().optional(),
  })
  .refine(
    (v) => v.ggufBytes !== undefined || v.sizeBytes !== undefined || v.modelId !== undefined,
    { message: "models.estimateRam requires ggufBytes, sizeBytes, or modelId" },
  );

const DownloadModelParamsSchema = z
  .object({
    catalogId: z.string().trim().min(1).optional(),
    id: z.string().trim().min(1).optional(),
    url: z.string().trim().min(1).optional(),
    expectedSha256: z
      .string()
      .trim()
      .regex(SHA256_HEX_RE, "expectedSha256 must be a 64-character hex SHA-256 digest")
      .optional(),
    sha256: z
      .string()
      .trim()
      .regex(SHA256_HEX_RE, "sha256 must be a 64-character hex SHA-256 digest")
      .optional(),
    fileName: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
    repoId: z.string().trim().min(1).nullable().optional(),
    quantization: z.string().trim().min(1).optional(),
    source: z.enum(["catalog", "huggingface"]).optional(),
    downloadId: z.string().trim().min(1).optional(),
  })
  .refine((v) => v.catalogId !== undefined || v.id !== undefined || v.url !== undefined, {
    message: "models.download requires catalogId or url",
  });

const CancelDownloadParamsSchema = z.object({
  downloadId: z.string().trim().min(1, "downloadId must not be blank"),
});

const ImportLocalModelParamsSchema = z.object({
  sourcePath: z.string().trim().min(1, "sourcePath must not be blank"),
  copyIntoManagedDir: z.boolean().optional(),
  displayName: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).optional(),
});

const RemoveModelParamsSchema = z.object({
  id: z.string().trim().min(1, "Model id must not be blank"),
  deleteFile: z.boolean().optional().default(true),
});

const InstallRuntimeParamsSchema = z.object({
  url: z.string().trim().min(1, "url must not be blank"),
  expectedSha256: z.string().trim().min(1).optional(),
  sha256: z.string().trim().min(1).optional(),
  backend: GpuBackendSchema.optional(),
  version: z.string().trim().min(1).optional(),
  fileName: z.string().trim().min(1).optional(),
  downloadId: z.string().trim().min(1).optional(),
});

const ImportRuntimeParamsSchema = z.object({
  sourcePath: z.string().trim().min(1, "sourcePath must not be blank"),
  backend: GpuBackendSchema.optional(),
});

const LoadModelParamsSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    modelId: z.string().trim().min(1).optional(),
    ctxSize: z.number().int().positive().optional(),
    ctxTokens: z.number().int().positive().optional(),
    confirmOversize: z.boolean().optional(),
  })
  .refine((v) => v.id !== undefined || v.modelId !== undefined, {
    message: "models.load requires id or modelId",
  });

const DiscoverProvidersParamsSchema = z.object({
  lanHosts: z.array(z.string().trim().min(1)).optional(),
  timeoutMs: z.number().int().positive().max(30_000).optional(),
});

const SaveProviderParamsSchema = z.object({
  id: z.string().trim().min(1, "Provider id must not be blank"),
  provider: CloudProviderKindSchema,
  displayName: z.string().trim().min(1, "Provider displayName must not be blank"),
  baseUrl: z.string().trim().min(1, "Provider baseUrl must not be blank"),
  defaultModel: z.string().trim().min(1, "Provider defaultModel must not be blank"),
  apiKey: z.string().optional(),
  promptCacheEnabled: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

const DeleteProviderKeyParamsSchema = z.object({
  id: z.string().trim().min(1, "Provider id must not be blank"),
  removeConfig: z.boolean().optional().default(true),
});

const TestProviderParamsSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    provider: CloudProviderKindSchema.optional(),
    baseUrl: z.string().trim().min(1).optional(),
    defaultModel: z.string().trim().min(1).optional(),
    apiKey: z.string().optional(),
    timeoutMs: z.number().int().positive().max(30_000).optional(),
  })
  .refine((v) => v.id !== undefined || (v.provider !== undefined && v.baseUrl !== undefined), {
    message: "providers.test requires id or both provider and baseUrl",
  });

const EstimateTurnTokensParamsSchema = z.object({
  mode: z.enum(["chat", "agent"]),
  promptText: z.string().default(""),
  activeToolCount: z.number().int().nonnegative().optional(),
  toolCount: z.number().int().nonnegative().optional(),
  promptCacheEnabled: z.boolean().optional(),
});

// biome-ignore lint/suspicious/noControlCharactersInRegex: Guard secrets against control-character header injection.
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;

/**
 * Typed RPC error mapped to JSON-RPC 2.0 `INVALID_PARAMS` (`-32602`).
 */
export class ModelHubParamsError extends Error {
  readonly code = JSON_RPC_ERROR_CODES.INVALID_PARAMS;
  readonly data?: unknown;

  constructor(message: string, data?: unknown) {
    super(message);
    this.name = "ModelHubParamsError";
    this.data = data;
  }
}

/**
 * Minimal Keychain secret store interface accepted by daemon server options and tests.
 */
export type DaemonSecretStore = Pick<
  KeychainSecretStore,
  "setSecret" | "getSecret" | "deleteSecret" | "hasSecret"
>;

type ReconfigurableAgentController = AgentHostController & {
  reconfigureProviders?: (
    config: ReconfigureAgentProvidersOptions,
  ) => Promise<AgentHostStatus | null>;
};

export interface ModelHubContextOptions {
  modelsDir: string;
  runtimesDir: string;
  secretStore?: DaemonSecretStore;
  fetchImpl?: typeof fetch;
  llamaController?: LlamaServerController;
  llamaControllerOptions?: LlamaServerControllerOptions;
  discoveryTimeoutMs?: number;
  ollamaBaseUrl?: string;
  lmStudioBaseUrl?: string;
  agentController: AgentHostController;
  getUiPreferences: () => UiPreferences;
  buildHardwareSnapshot: () => Promise<HardwareSnapshot>;
  broadcastEvent: (event: Record<string, unknown>) => void;
  isStopping: () => boolean;
}

export interface ModelHubContext {
  initOnStart(db: GaoldaDb): void;
  disposeOnStop(): Promise<void>;
  getAgentProviderConfig(): Promise<ReconfigureAgentProvidersOptions>;
  syncAgentProviders(): Promise<void>;
  registerHandlers(
    registerMethod: (
      method: RpcMethod | (string & {}),
      handler: (params: Record<string, unknown>) => unknown | Promise<unknown>,
    ) => void,
  ): void;
}

/**
 * Maps typed `@gaolda/model-hub` domain errors to structured JSON-RPC 2.0 error metadata.
 */
export function mapModelHubRpcError(
  err: unknown,
): { code: number; message: string; data?: unknown } | null {
  if (err instanceof ModelHubParamsError) {
    return { code: err.code, message: err.message, data: err.data };
  }
  if (err instanceof InvalidProviderUrlError) {
    return {
      code: JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      message: err.message,
      data: { code: err.code },
    };
  }
  if (err instanceof OfflineModeError) {
    return {
      code: JSON_RPC_ERROR_CODES.INTERNAL_ERROR,
      message: err.message,
      data: { code: err.code, operation: err.operation },
    };
  }
  if (err instanceof OversizeModelError) {
    return {
      code: JSON_RPC_ERROR_CODES.INTERNAL_ERROR,
      message: err.message,
      data: { code: err.code, modelId: err.modelId, estimate: err.estimate },
    };
  }
  if (err instanceof ChecksumMismatchError) {
    return {
      code: JSON_RPC_ERROR_CODES.INTERNAL_ERROR,
      message: err.message,
      data: {
        code: err.code,
        expectedSha256: err.expectedSha256,
        actualSha256: err.actualSha256,
      },
    };
  }
  if (
    err instanceof DownloadCancelledError ||
    err instanceof InvalidGgufError ||
    err instanceof KeychainUnavailableError ||
    err instanceof LlamaRuntimeNotInstalledError ||
    err instanceof LlamaServerLoadAbortedError ||
    err instanceof ModelRouteNotFoundError
  ) {
    return {
      code: JSON_RPC_ERROR_CODES.INTERNAL_ERROR,
      message: err.message,
      data: { code: err.code },
    };
  }
  return null;
}

function resolveManagedDestPath(targetDir: string, rawFileName: string): string {
  const trimmed = rawFileName.trim();
  if (
    trimmed.length === 0 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
    throw new ModelHubParamsError(`Unsafe destination file name "${rawFileName}"`);
  }
  const resolvedDir = path.resolve(targetDir);
  const resolvedDest = path.resolve(resolvedDir, trimmed);
  if (!resolvedDest.startsWith(resolvedDir + path.sep)) {
    throw new ModelHubParamsError(`Destination path escapes managed directory: "${rawFileName}"`);
  }
  return resolvedDest;
}

function isPathInsideDir(candidatePath: string, parentDir: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedParent = path.resolve(parentDir);
  return resolvedCandidate.startsWith(resolvedParent + path.sep);
}

function parseHttpDownloadUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw new ModelHubParamsError(`Invalid download URL "${rawUrl}"`, {
      cause: err instanceof Error ? err.message : String(err),
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ModelHubParamsError(
      `Unsupported download URL scheme "${parsed.protocol}" (expected http:// or https://)`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new ModelHubParamsError("Download URL must not contain embedded credentials");
  }
  return parsed;
}

function deriveFileNameFromUrl(url: URL, fallbackName: string): string {
  const rawBase = path.posix.basename(url.pathname);
  if (!rawBase || rawBase === "/" || rawBase === ".") {
    return fallbackName;
  }
  try {
    const decoded = decodeURIComponent(rawBase).trim();
    return decoded.length > 0 ? decoded : fallbackName;
  } catch {
    return rawBase;
  }
}

function inferRepoIdFromUrl(url: URL): string | null {
  if (url.hostname.toLowerCase() !== "huggingface.co") {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return `${parts[0]}/${parts[1]}`;
  }
  return null;
}

function sanitizeSecretFromText(text: string, secret?: string | null): string {
  const trimmed = text.trim();
  if (!secret || secret.length === 0) {
    return trimmed;
  }
  return trimmed.replaceAll(secret, "[REDACTED]");
}

function normalizeDestKey(destPath: string): string {
  const resolved = path.resolve(destPath);
  return process.platform === "win32" || process.platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

interface ActiveDownloadEntry {
  controller: AbortController;
  destKey: string;
  promise: Promise<unknown>;
}

function buildProviderProbeRequest(
  kind: CloudProviderKind,
  normalizedBaseUrl: string,
  apiKey: string | null,
): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = { Accept: "application/json" };
  switch (kind) {
    case "anthropic": {
      if (apiKey) {
        headers["x-api-key"] = apiKey;
      }
      headers["anthropic-version"] = "2023-06-01";
      return { url: `${normalizedBaseUrl}/v1/models`, headers };
    }
    case "gemini": {
      if (apiKey) {
        headers["x-goog-api-key"] = apiKey;
      }
      return { url: `${normalizedBaseUrl}/v1beta/models`, headers };
    }
    case "openai":
    case "deepseek":
    case "openrouter":
    case "custom": {
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const v1Base = normalizedBaseUrl.endsWith("/v1")
        ? normalizedBaseUrl
        : `${normalizedBaseUrl}/v1`;
      return { url: `${v1Base}/models`, headers };
    }
  }
}

/**
 * Creates the cohesive Ring 2 Model Hub, External/Cloud Provider, and Hybrid Router context
 * wired into `@gaolda/daemon`.
 */
export function createModelHubContext(opts: ModelHubContextOptions): ModelHubContext {
  const modelsDir = path.resolve(opts.modelsDir);
  const runtimesDir = path.resolve(opts.runtimesDir);
  const secretStore: DaemonSecretStore = opts.secretStore ?? new KeychainSecretStore();
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const externalLlamaController = opts.llamaController;
  const activeDownloads = new Map<string, ActiveDownloadEntry>();
  const activeDestPaths = new Set<string>();

  let dbRef: GaoldaDb | null = null;
  let store: ModelStore | null = null;
  let llamaController: LlamaServerController | null = externalLlamaController ?? null;
  let syncQueue: Promise<void> = Promise.resolve();

  function requireStore(): ModelStore {
    if (!store || !dbRef || !dbRef.isOpen) {
      throw new Error("Daemon ModelStore is not initialized");
    }
    return store;
  }

  function createManagedLlamaController(): LlamaServerController {
    const userOnStatusChange = opts.llamaControllerOptions?.onStatusChange;
    return new LlamaServerController({
      runtimesDir,
      ...opts.llamaControllerOptions,
      onStatusChange: (status: ActiveLocalModelStatus) => {
        userOnStatusChange?.(status);
        opts.broadcastEvent({ method: "models.status", params: status });
        if (
          !opts.isStopping() &&
          status.state === "unloaded" &&
          store !== null &&
          dbRef !== null &&
          dbRef.isOpen
        ) {
          void syncAgentProviders().catch(() => undefined);
        }
      },
    });
  }

  function requireLlamaController(): LlamaServerController {
    if (!llamaController) {
      llamaController = createManagedLlamaController();
    }
    return llamaController;
  }

  function persistRuntimeMetadata(runtime: LlamaRuntimeStatus): void {
    if (!dbRef || !dbRef.isOpen) {
      return;
    }
    dbRef.setSetting(
      SETTING_LLAMA_RUNTIME_METADATA,
      JSON.stringify(LlamaRuntimeStatusSchema.parse(runtime)),
    );
  }

  function restorePersistedRuntime(db: GaoldaDb, ctrl: LlamaServerController): void {
    if (externalLlamaController) {
      return;
    }
    const raw = db.getSetting(SETTING_LLAMA_RUNTIME_METADATA);
    if (!raw) {
      return;
    }
    try {
      const parsed = LlamaRuntimeStatusSchema.safeParse(JSON.parse(raw));
      if (
        parsed.success &&
        parsed.data.installed &&
        parsed.data.binaryPath &&
        fs.existsSync(parsed.data.binaryPath) &&
        !isSupportedRuntimeArchiveName(parsed.data.binaryPath) &&
        detectRuntimeArchiveKind(parsed.data.binaryPath) === null
      ) {
        ctrl.setRuntime(parsed.data);
      }
    } catch {
      // Ignore corrupt persisted runtime metadata; controller falls back to scanning runtimesDir.
    }
  }

  function upsertModelReplacingSamePath(entry: LocalModelEntry): LocalModelEntry {
    const activeStore = requireStore();
    const validated = LocalModelEntrySchema.parse(entry);
    const existingByPath = activeStore
      .listModels()
      .find((m) => m.localPath === validated.localPath && m.id !== validated.id);
    if (existingByPath) {
      activeStore.removeModel(existingByPath.id);
    }
    return activeStore.upsertModel(validated);
  }

  function buildRouter(): HybridModelRouter {
    const activeStore = requireStore();
    return new HybridModelRouter({
      getLocalModelStatus: () => requireLlamaController().status(),
      secretStore,
      cloudProviders: () => activeStore.listProviders(),
      routingConfig: () => activeStore.getRoutingConfig(),
      externalProviders: ({ offlineMode, lanHosts }) =>
        discoverExternalProviders({
          lanHosts,
          offlineMode,
          fetchImpl,
          ...(opts.discoveryTimeoutMs !== undefined ? { timeoutMs: opts.discoveryTimeoutMs } : {}),
          ...(opts.ollamaBaseUrl !== undefined ? { ollamaBaseUrl: opts.ollamaBaseUrl } : {}),
          ...(opts.lmStudioBaseUrl !== undefined ? { lmStudioBaseUrl: opts.lmStudioBaseUrl } : {}),
        }),
    });
  }

  async function computeAgentProviderConfig(): Promise<ReconfigureAgentProvidersOptions> {
    const offlineMode = opts.getUiPreferences().offlineMode === true;
    const router = buildRouter();
    const { providersYamlEntries, envSecrets } = await router.buildDshProviderRoutes({
      offlineMode,
    });

    let defaultAgentModel: DshDefaultAgentModel | null = null;
    try {
      const resolved = await router.resolveRoute("agent", { offlineMode });
      if (resolved.providerId === "gaolda-local") {
        llamaController?.touchActivity();
      }
      const matchingRoute = providersYamlEntries.find((route) => route.id === resolved.providerId);
      if (matchingRoute) {
        if (!matchingRoute.models.some((m) => m.id === resolved.model)) {
          matchingRoute.models.push({ id: resolved.model, name: resolved.model });
        }
        defaultAgentModel = {
          provider: resolved.providerId,
          model: resolved.model,
        };
      }
    } catch (err) {
      if (err instanceof ModelRouteNotFoundError || err instanceof OfflineModeError) {
        defaultAgentModel = null;
      } else {
        throw err;
      }
    }

    return {
      offlineMode,
      providerRoutes: providersYamlEntries,
      providerEnvSecrets: envSecrets,
      defaultAgentModel,
    };
  }

  function syncAgentProviders(): Promise<void> {
    const run = async () => {
      if (opts.isStopping() || !dbRef || !dbRef.isOpen || !store) {
        return;
      }
      const agentCtrl = opts.agentController as ReconfigurableAgentController;
      if (typeof agentCtrl.reconfigureProviders !== "function") {
        return;
      }
      const config = await computeAgentProviderConfig();
      if (opts.isStopping()) {
        return;
      }
      const maybeStatus = await agentCtrl.reconfigureProviders(config);
      if (maybeStatus !== null && !opts.isStopping()) {
        opts.broadcastEvent({
          method: "agent.status",
          params: AgentHostStatusSchema.parse(maybeStatus),
        });
      }
    };

    const next = syncQueue.then(run, run);
    syncQueue = next.catch(() => undefined);
    return next;
  }

  async function runTrackedDownload<T>(params: {
    downloadId: string;
    url: string;
    destPath: string;
    expectedSha256?: string;
    target: "model" | "runtime";
    offlineMode: boolean;
    onDownloaded: (downloaded: DownloadVerifiedFileResult) => Promise<T> | T;
  }): Promise<T> {
    const destKey = normalizeDestKey(params.destPath);
    const safeFileName = path.basename(params.destPath);

    if (activeDownloads.has(params.downloadId)) {
      throw new ModelHubParamsError(`Download "${params.downloadId}" is already active`);
    }
    if (activeDestPaths.has(destKey)) {
      throw new ModelHubParamsError(
        `A download targeting "${safeFileName}" is already in progress`,
      );
    }

    const abortController = new AbortController();
    const entry: ActiveDownloadEntry = {
      controller: abortController,
      destKey,
      promise: Promise.resolve(),
    };
    activeDestPaths.add(destKey);
    activeDownloads.set(params.downloadId, entry);

    const task = (async (): Promise<T> => {
      try {
        const downloaded = await downloadVerifiedFile({
          url: params.url,
          destPath: params.destPath,
          ...(params.expectedSha256 !== undefined ? { expectedSha256: params.expectedSha256 } : {}),
          offlineMode: params.offlineMode,
          signal: abortController.signal,
          downloadId: params.downloadId,
          target: params.target,
          fetchImpl,
          onProgress: (event: DownloadProgressEvent) => {
            opts.broadcastEvent({ method: "models.downloadProgress", params: event });
          },
        });

        if (opts.isStopping() || !dbRef || !dbRef.isOpen) {
          await fs.promises.rm(downloaded.path, { force: true }).catch(() => undefined);
          throw new DownloadCancelledError(safeFileName);
        }

        if (downloaded.sizeBytes <= 0) {
          await fs.promises.rm(downloaded.path, { force: true }).catch(() => undefined);
          throw new Error(`Downloaded ${params.target} "${safeFileName}" is empty (0 bytes)`);
        }

        if (params.target === "model") {
          try {
            await verifyGgufMagicHeader(downloaded.path);
          } catch (err) {
            await fs.promises.rm(downloaded.path, { force: true }).catch(() => undefined);
            throw err;
          }
        }

        return await params.onDownloaded(downloaded);
      } finally {
        if (activeDownloads.get(params.downloadId) === entry) {
          activeDownloads.delete(params.downloadId);
        }
        activeDestPaths.delete(destKey);
      }
    })();

    entry.promise = task;
    return await task;
  }

  return {
    initOnStart(db: GaoldaDb): void {
      dbRef = db;
      store = new ModelStore(db);
      const ctrl = externalLlamaController ?? createManagedLlamaController();
      llamaController = ctrl;
      restorePersistedRuntime(db, ctrl);
      if (
        !externalLlamaController &&
        opts.llamaControllerOptions?.idleUnloadMs === undefined &&
        opts.llamaControllerOptions?.autoUnloadMinutes === undefined
      ) {
        const routing = store.getRoutingConfig();
        ctrl.setIdleUnloadMs(routing.autoUnloadMinutes * 60_000);
      }
    },

    async disposeOnStop(): Promise<void> {
      const pendingDownloads = Array.from(activeDownloads.values());
      for (const entry of pendingDownloads) {
        entry.controller.abort(new Error("Daemon shutting down"));
      }
      if (pendingDownloads.length > 0) {
        await Promise.allSettled(pendingDownloads.map((entry) => entry.promise));
      }

      if (llamaController) {
        await llamaController.dispose().catch(() => {
          // Ensure daemon teardown finishes even if llama-server disposal fails.
        });
        if (!externalLlamaController) {
          llamaController = null;
        }
      }

      await syncQueue.catch(() => undefined);
      store = null;
      dbRef = null;
    },

    getAgentProviderConfig(): Promise<ReconfigureAgentProvidersOptions> {
      return computeAgentProviderConfig();
    },

    syncAgentProviders,

    registerHandlers(registerMethod): void {
      registerMethod("models.catalog", (): CatalogModelEntry[] => [...CURATED_GGUF_CATALOG]);

      registerMethod("models.searchHf", async (params): Promise<HfModelResult[]> => {
        const parsed = SearchHfParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.searchHf",
            parsed.error.flatten(),
          );
        }
        const offlineMode = opts.getUiPreferences().offlineMode === true;
        if (offlineMode) {
          throw new OfflineModeError("models.searchHf");
        }
        return searchHuggingFaceGguf(parsed.data.query, {
          offlineMode,
          ...(parsed.data.limit !== undefined ? { limit: parsed.data.limit } : {}),
          fetchImpl,
        });
      });

      registerMethod("models.list", (): LocalModelEntry[] => requireStore().listModels());

      registerMethod("models.estimateRam", async (params): Promise<RamEstimate> => {
        const parsed = EstimateRamParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.estimateRam",
            parsed.error.flatten(),
          );
        }

        const activeStore = requireStore();
        let ggufBytes = parsed.data.ggufBytes ?? parsed.data.sizeBytes;
        if (ggufBytes === undefined && parsed.data.modelId !== undefined) {
          const localMatch = activeStore.getModel(parsed.data.modelId);
          const catalogMatch = CURATED_GGUF_CATALOG.find((m) => m.id === parsed.data.modelId);
          ggufBytes = localMatch?.sizeBytes ?? catalogMatch?.sizeBytes;
          if (ggufBytes === undefined) {
            throw new ModelHubParamsError(`Unknown modelId "${parsed.data.modelId}"`);
          }
        }
        if (ggufBytes === undefined) {
          throw new ModelHubParamsError("models.estimateRam requires ggufBytes or valid modelId");
        }

        const hardware = await opts.buildHardwareSnapshot();
        const routing = activeStore.getRoutingConfig();
        const ctxTokens =
          parsed.data.ctxTokens ??
          parsed.data.ctxSize ??
          routing.contextTokenBudget ??
          DEFAULT_CTX_TOKENS;

        return estimateModelRam({
          ggufBytes,
          ctxTokens,
          freeRamBytes: Math.round(hardware.freeRamMb * BYTES_PER_MIB),
          profile: hardware.activeProfile,
        });
      });

      registerMethod("models.download", async (params): Promise<LocalModelEntry> => {
        const parsed = DownloadModelParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.download",
            parsed.error.flatten(),
          );
        }

        const offlineMode = opts.getUiPreferences().offlineMode === true;
        if (offlineMode) {
          throw new OfflineModeError("models.download");
        }

        const catalogLookupId =
          parsed.data.catalogId ?? (parsed.data.url === undefined ? parsed.data.id : undefined);
        let catalogEntry: CatalogModelEntry | undefined;
        if (catalogLookupId !== undefined) {
          catalogEntry = CURATED_GGUF_CATALOG.find((entry) => entry.id === catalogLookupId);
          if (!catalogEntry) {
            throw new ModelHubParamsError(`Unknown catalog model "${catalogLookupId}"`);
          }
        }

        const rawUrl = parsed.data.url ?? catalogEntry?.downloadUrl;
        if (!rawUrl) {
          throw new ModelHubParamsError("models.download could not resolve a download URL");
        }
        const parsedUrl = parseHttpDownloadUrl(rawUrl);

        const rawFileName =
          parsed.data.fileName ??
          catalogEntry?.fileName ??
          deriveFileNameFromUrl(parsedUrl, "model.gguf");
        const destPath = resolveManagedDestPath(modelsDir, rawFileName);
        const safeFileName = path.basename(destPath);

        const expectedSha256 =
          parsed.data.expectedSha256 ?? parsed.data.sha256 ?? catalogEntry?.sha256;
        const downloadId = parsed.data.downloadId ?? crypto.randomUUID();

        return runTrackedDownload({
          downloadId,
          url: parsedUrl.toString(),
          destPath,
          ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
          target: "model",
          offlineMode,
          onDownloaded: (downloaded) => {
            const modelEntry = LocalModelEntrySchema.parse({
              id: catalogEntry?.id ?? parsed.data.id ?? `hf-${downloaded.sha256.slice(0, 16)}`,
              name:
                parsed.data.name ??
                catalogEntry?.name ??
                (safeFileName.replace(/\.gguf$/i, "") || safeFileName),
              repoId:
                parsed.data.repoId !== undefined
                  ? parsed.data.repoId
                  : (catalogEntry?.repoId ?? inferRepoIdFromUrl(parsedUrl)),
              fileName: safeFileName,
              quantization:
                parsed.data.quantization ??
                catalogEntry?.quantization ??
                inferQuantizationFromFilename(safeFileName),
              sizeBytes: downloaded.sizeBytes,
              sha256: downloaded.sha256,
              localPath: downloaded.path,
              source: parsed.data.source ?? (catalogEntry ? "catalog" : "huggingface"),
              createdAt: new Date().toISOString(),
            });

            return upsertModelReplacingSamePath(modelEntry);
          },
        });
      });

      registerMethod("models.cancelDownload", (params): { cancelled: boolean } => {
        const parsed = CancelDownloadParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.cancelDownload",
            parsed.error.flatten(),
          );
        }
        const entry = activeDownloads.get(parsed.data.downloadId);
        if (!entry || entry.controller.signal.aborted) {
          return { cancelled: false };
        }
        entry.controller.abort(new Error("Cancelled by user"));
        return { cancelled: true };
      });

      registerMethod("models.importLocal", async (params): Promise<LocalModelEntry> => {
        const parsed = ImportLocalModelParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.importLocal",
            parsed.error.flatten(),
          );
        }
        const displayName = parsed.data.displayName ?? parsed.data.name;
        const imported = await importLocalGguf({
          sourcePath: parsed.data.sourcePath,
          modelsDir,
          ...(parsed.data.copyIntoManagedDir !== undefined
            ? { copyIntoManagedDir: parsed.data.copyIntoManagedDir }
            : {}),
          ...(displayName !== undefined ? { displayName } : {}),
        });
        return upsertModelReplacingSamePath(imported);
      });

      registerMethod("models.remove", async (params): Promise<{ removed: boolean }> => {
        const parsed = RemoveModelParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError("Invalid params for models.remove", parsed.error.flatten());
        }
        const activeStore = requireStore();
        const existing = activeStore.getModel(parsed.data.id);
        if (!existing) {
          return { removed: false };
        }

        const ctrl = requireLlamaController();
        const activeStatus = ctrl.status();
        if (activeStatus.modelId === parsed.data.id && activeStatus.state !== "unloaded") {
          await ctrl.unload();
          if (externalLlamaController) {
            opts.broadcastEvent({ method: "models.status", params: ctrl.status() });
          }
          await syncAgentProviders();
        }

        const removed = activeStore.removeModel(parsed.data.id);
        if (removed && parsed.data.deleteFile && isPathInsideDir(existing.localPath, modelsDir)) {
          await fs.promises.rm(existing.localPath, { force: true }).catch(() => undefined);
        }
        return { removed };
      });

      registerMethod(
        "models.runtimeStatus",
        (): LlamaRuntimeStatus => requireLlamaController().runtimeStatus(),
      );

      registerMethod("models.runtimeCatalog", async (): Promise<RuntimeCatalogEntry[]> => {
        const hw = await opts.buildHardwareSnapshot();
        const hostPlatform: "darwin" | "linux" | "win32" =
          process.platform === "darwin"
            ? "darwin"
            : process.platform === "win32"
              ? "win32"
              : "linux";
        const hostArch: "arm64" | "x64" = process.arch === "arm64" ? "arm64" : "x64";
        const ver = "b13002";
        const base = `https://github.com/ggml-org/llama.cpp/releases/download/${ver}`;

        const entries: RuntimeCatalogEntry[] = [
          {
            id: "llama-darwin-arm64-metal",
            label: "macOS Apple Silicon (Metal GPU)",
            platform: "darwin",
            arch: "arm64",
            backend: "metal",
            version: ver,
            fileName: `llama-${ver}-bin-macos-arm64.tar.gz`,
            downloadUrl: `${base}/llama-${ver}-bin-macos-arm64.tar.gz`,
            recommended: hostPlatform === "darwin" && hostArch === "arm64",
            notes: "Official ggml-org llama.cpp build with Metal acceleration for M1/M2/M3/M4.",
          },
          {
            id: "llama-darwin-x64-cpu",
            label: "macOS Intel (CPU)",
            platform: "darwin",
            arch: "x64",
            backend: "cpu",
            version: ver,
            fileName: `llama-${ver}-bin-macos-x64.tar.gz`,
            downloadUrl: `${base}/llama-${ver}-bin-macos-x64.tar.gz`,
            recommended: hostPlatform === "darwin" && hostArch === "x64",
            notes: "Official ggml-org llama.cpp build for Intel macOS.",
          },
          {
            id: "llama-linux-x64-vulkan",
            label: "Linux x64 (Vulkan GPU)",
            platform: "linux",
            arch: "x64",
            backend: "vulkan",
            version: ver,
            fileName: `llama-${ver}-bin-ubuntu-vulkan-x64.tar.gz`,
            downloadUrl: `${base}/llama-${ver}-bin-ubuntu-vulkan-x64.tar.gz`,
            recommended:
              hostPlatform === "linux" && hostArch === "x64" && hw.gpuBackend === "vulkan",
            notes: "Official ggml-org llama.cpp Linux build with Vulkan GPU support.",
          },
          {
            id: "llama-linux-x64-cpu",
            label: "Linux x64 (CPU)",
            platform: "linux",
            arch: "x64",
            backend: "cpu",
            version: ver,
            fileName: `llama-${ver}-bin-ubuntu-x64.tar.gz`,
            downloadUrl: `${base}/llama-${ver}-bin-ubuntu-x64.tar.gz`,
            recommended:
              hostPlatform === "linux" && hostArch === "x64" && hw.gpuBackend !== "vulkan",
            notes: "Official ggml-org llama.cpp Linux CPU build (zero GPU driver deps).",
          },
          {
            id: "llama-linux-arm64-vulkan",
            label: "Linux ARM64 (Vulkan GPU)",
            platform: "linux",
            arch: "arm64",
            backend: "vulkan",
            version: ver,
            fileName: `llama-${ver}-bin-ubuntu-vulkan-arm64.tar.gz`,
            downloadUrl: `${base}/llama-${ver}-bin-ubuntu-vulkan-arm64.tar.gz`,
            recommended:
              hostPlatform === "linux" && hostArch === "arm64" && hw.gpuBackend === "vulkan",
            notes: "Official ggml-org llama.cpp Linux ARM64 build with Vulkan GPU support.",
          },
          {
            id: "llama-linux-arm64-cpu",
            label: "Linux ARM64 (CPU)",
            platform: "linux",
            arch: "arm64",
            backend: "cpu",
            version: ver,
            fileName: `llama-${ver}-bin-ubuntu-arm64.tar.gz`,
            downloadUrl: `${base}/llama-${ver}-bin-ubuntu-arm64.tar.gz`,
            recommended:
              hostPlatform === "linux" && hostArch === "arm64" && hw.gpuBackend !== "vulkan",
            notes: "Official ggml-org llama.cpp Linux ARM64 CPU build.",
          },
          {
            id: "llama-win32-x64-cuda",
            label: "Windows x64 (NVIDIA CUDA)",
            platform: "win32",
            arch: "x64",
            backend: "cuda",
            version: ver,
            fileName: `llama-${ver}-bin-win-cuda-12.4-x64.zip`,
            downloadUrl: `${base}/llama-${ver}-bin-win-cuda-12.4-x64.zip`,
            recommended: hostPlatform === "win32" && hostArch === "x64" && hw.gpuBackend === "cuda",
            notes: "Official ggml-org llama.cpp Windows build with CUDA 12.4 acceleration.",
          },
          {
            id: "llama-win32-x64-vulkan",
            label: "Windows x64 (Vulkan / AMD / Intel GPU)",
            platform: "win32",
            arch: "x64",
            backend: "vulkan",
            version: ver,
            fileName: `llama-${ver}-bin-win-vulkan-x64.zip`,
            downloadUrl: `${base}/llama-${ver}-bin-win-vulkan-x64.zip`,
            recommended:
              hostPlatform === "win32" && hostArch === "x64" && hw.gpuBackend === "vulkan",
            notes: "Official ggml-org llama.cpp Windows build with Vulkan GPU acceleration.",
          },
          {
            id: "llama-win32-x64-cpu",
            label: "Windows x64 (CPU)",
            platform: "win32",
            arch: "x64",
            backend: "cpu",
            version: ver,
            fileName: `llama-${ver}-bin-win-cpu-x64.zip`,
            downloadUrl: `${base}/llama-${ver}-bin-win-cpu-x64.zip`,
            recommended:
              hostPlatform === "win32" &&
              hostArch === "x64" &&
              hw.gpuBackend !== "cuda" &&
              hw.gpuBackend !== "vulkan",
            notes: "Official ggml-org llama.cpp Windows CPU build.",
          },
          {
            id: "llama-win32-arm64-vulkan",
            label: "Windows ARM64 (Snapdragon / Vulkan GPU)",
            platform: "win32",
            arch: "arm64",
            backend: "vulkan",
            version: ver,
            fileName: `llama-${ver}-bin-win-vulkan-arm64.zip`,
            downloadUrl: `${base}/llama-${ver}-bin-win-vulkan-arm64.zip`,
            recommended:
              hostPlatform === "win32" && hostArch === "arm64" && hw.gpuBackend === "vulkan",
            notes: "Official ggml-org llama.cpp Windows ARM64 build with Vulkan acceleration.",
          },
          {
            id: "llama-win32-arm64-cpu",
            label: "Windows ARM64 (Snapdragon CPU)",
            platform: "win32",
            arch: "arm64",
            backend: "cpu",
            version: ver,
            fileName: `llama-${ver}-bin-win-cpu-arm64.zip`,
            downloadUrl: `${base}/llama-${ver}-bin-win-cpu-arm64.zip`,
            recommended:
              hostPlatform === "win32" &&
              hostArch === "arm64" &&
              hw.gpuBackend !== "cuda" &&
              hw.gpuBackend !== "vulkan",
            notes: "Official ggml-org llama.cpp Windows ARM64 CPU build.",
          },
        ];

        return entries.sort((a, b) => Number(b.recommended) - Number(a.recommended));
      });

      registerMethod("models.installRuntime", async (params): Promise<LlamaRuntimeStatus> => {
        const parsed = InstallRuntimeParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.installRuntime",
            parsed.error.flatten(),
          );
        }

        const offlineMode = opts.getUiPreferences().offlineMode === true;
        if (offlineMode) {
          throw new OfflineModeError("models.installRuntime");
        }

        const parsedUrl = parseHttpDownloadUrl(parsed.data.url);
        const defaultName = process.platform === "win32" ? "llama-server.exe" : "llama-server";
        const rawFileName = parsed.data.fileName ?? deriveFileNameFromUrl(parsedUrl, defaultName);
        const destPath = resolveManagedDestPath(runtimesDir, rawFileName);
        const expectedSha256 = parsed.data.expectedSha256 ?? parsed.data.sha256;
        const downloadId = parsed.data.downloadId ?? crypto.randomUUID();

        return runTrackedDownload({
          downloadId,
          url: parsedUrl.toString(),
          destPath,
          ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
          target: "runtime",
          offlineMode,
          onDownloaded: async (downloaded) => {
            let finalBinaryPath = downloaded.path;
            let finalSha256 = downloaded.sha256;

            const isArchive =
              detectRuntimeArchiveKind(downloaded.path) !== null ||
              isSupportedRuntimeArchiveName(downloaded.path);

            if (isArchive) {
              const extracted = await extractRuntimeArchive({
                archivePath: downloaded.path,
                extractDir: path.join(runtimesDir, "active"),
              });
              finalBinaryPath = extracted.binaryPath;
              finalSha256 = await new Promise<string>((resolve, reject) => {
                const hash = crypto.createHash("sha256");
                const stream = fs.createReadStream(finalBinaryPath);
                stream.on("data", (chunk) => hash.update(chunk));
                stream.on("end", () => resolve(hash.digest("hex")));
                stream.on("error", reject);
              });
              await fs.promises.rm(downloaded.path, { force: true }).catch(() => undefined);
            } else if (process.platform !== "win32") {
              await fs.promises.chmod(downloaded.path, 0o755);
            }

            const backend = parsed.data.backend ?? (await opts.buildHardwareSnapshot()).gpuBackend;
            if (opts.isStopping() || !dbRef || !dbRef.isOpen) {
              throw new DownloadCancelledError(path.basename(downloaded.path));
            }
            const runtimeStatus = LlamaRuntimeStatusSchema.parse({
              installed: true,
              binaryPath: finalBinaryPath,
              backend,
              version: parsed.data.version ?? null,
              sha256: finalSha256,
            });
            requireLlamaController().setRuntime(runtimeStatus);
            persistRuntimeMetadata(runtimeStatus);
            return runtimeStatus;
          },
        });
      });

      registerMethod("models.importRuntime", async (params): Promise<LlamaRuntimeStatus> => {
        const parsed = ImportRuntimeParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for models.importRuntime",
            parsed.error.flatten(),
          );
        }
        const backend = parsed.data.backend ?? (await opts.buildHardwareSnapshot()).gpuBackend;
        const runtimeStatus = await importLocalLlamaRuntime({
          sourcePath: parsed.data.sourcePath,
          runtimesDir,
          backend,
        });
        requireLlamaController().setRuntime(runtimeStatus);
        if (dbRef) {
          persistRuntimeMetadata(runtimeStatus);
        }
        return runtimeStatus;
      });

      registerMethod("models.load", async (params): Promise<ActiveLocalModelStatus> => {
        const parsed = LoadModelParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError("Invalid params for models.load", parsed.error.flatten());
        }
        const targetId = parsed.data.id ?? parsed.data.modelId;
        if (!targetId) {
          throw new ModelHubParamsError("models.load requires id");
        }
        const activeStore = requireStore();
        const model = activeStore.getModel(targetId);
        if (!model) {
          throw new ModelHubParamsError(`Unknown local model "${targetId}"`);
        }

        const hardware = await opts.buildHardwareSnapshot();
        const routing = activeStore.getRoutingConfig();
        const ctxSize =
          parsed.data.ctxSize ??
          parsed.data.ctxTokens ??
          routing.contextTokenBudget ??
          DEFAULT_CTX_TOKENS;

        const ctrl = requireLlamaController();
        const status = await ctrl.load(model, {
          hardware,
          ctxSize,
          ...(parsed.data.confirmOversize !== undefined
            ? { confirmOversize: parsed.data.confirmOversize }
            : {}),
        });
        if (externalLlamaController) {
          opts.broadcastEvent({ method: "models.status", params: status });
        }
        await syncAgentProviders();
        return ActiveLocalModelStatusSchema.parse(status);
      });

      registerMethod("models.unload", async (): Promise<ActiveLocalModelStatus> => {
        const ctrl = requireLlamaController();
        await ctrl.unload();
        const status = ActiveLocalModelStatusSchema.parse(ctrl.status());
        if (externalLlamaController) {
          opts.broadcastEvent({ method: "models.status", params: status });
        }
        await syncAgentProviders();
        return status;
      });

      registerMethod(
        "models.activeStatus",
        (): ActiveLocalModelStatus =>
          ActiveLocalModelStatusSchema.parse(requireLlamaController().status()),
      );

      registerMethod("providers.discover", async (params): Promise<ExternalProviderDiscovery[]> => {
        const parsed = DiscoverProvidersParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for providers.discover",
            parsed.error.flatten(),
          );
        }
        const routing = requireStore().getRoutingConfig();
        const offlineMode = opts.getUiPreferences().offlineMode === true;
        const lanHosts = parsed.data.lanHosts ?? routing.lanHosts;

        return discoverExternalProviders({
          lanHosts,
          offlineMode,
          fetchImpl,
          ...(parsed.data.timeoutMs !== undefined
            ? { timeoutMs: parsed.data.timeoutMs }
            : opts.discoveryTimeoutMs !== undefined
              ? { timeoutMs: opts.discoveryTimeoutMs }
              : {}),
          ...(opts.ollamaBaseUrl !== undefined ? { ollamaBaseUrl: opts.ollamaBaseUrl } : {}),
          ...(opts.lmStudioBaseUrl !== undefined ? { lmStudioBaseUrl: opts.lmStudioBaseUrl } : {}),
        });
      });

      registerMethod("providers.list", (): CloudProviderConfig[] => requireStore().listProviders());

      registerMethod("providers.save", async (params): Promise<CloudProviderConfig> => {
        const parsed = SaveProviderParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for providers.save",
            parsed.error.flatten(),
          );
        }

        const validatedUrl = validateProviderBaseUrl(parsed.data.baseUrl);
        const normalizedBaseUrl = normalizeValidatedBaseUrl(validatedUrl);
        const activeStore = requireStore();

        let hasApiKey: boolean;
        let keyHint: string | null;
        if (parsed.data.apiKey !== undefined) {
          if (CONTROL_CHAR_REGEX.test(parsed.data.apiKey)) {
            throw new ModelHubParamsError("Provider apiKey must not contain control characters");
          }
          const cleanKey = parsed.data.apiKey.trim();
          if (cleanKey.length === 0) {
            throw new ModelHubParamsError("Provider apiKey must not be blank");
          }
          await secretStore.setSecret(parsed.data.id, cleanKey);
          hasApiKey = true;
          keyHint = maskApiKey(cleanKey);
        } else {
          const existing = activeStore.getProvider(parsed.data.id);
          hasApiKey = existing ? existing.hasApiKey : await secretStore.hasSecret(parsed.data.id);
          keyHint = existing ? existing.keyHint : null;
        }

        const saved = activeStore.upsertProvider(
          CloudProviderConfigSchema.parse({
            id: parsed.data.id,
            provider: parsed.data.provider,
            displayName: parsed.data.displayName,
            baseUrl: normalizedBaseUrl,
            defaultModel: parsed.data.defaultModel,
            hasApiKey,
            keyHint,
            promptCacheEnabled: parsed.data.promptCacheEnabled,
            enabled: parsed.data.enabled,
            updatedAt: new Date().toISOString(),
          }),
        );

        await syncAgentProviders();
        return saved;
      });

      registerMethod("providers.deleteKey", async (params): Promise<{ deleted: boolean }> => {
        const parsed = DeleteProviderKeyParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for providers.deleteKey",
            parsed.error.flatten(),
          );
        }

        const activeStore = requireStore();
        const existing = activeStore.getProvider(parsed.data.id);
        const secretDeleted =
          existing && !existing.hasApiKey ? false : await secretStore.deleteSecret(parsed.data.id);

        let configAffected = false;
        if (parsed.data.removeConfig) {
          configAffected = activeStore.removeProvider(parsed.data.id);
        } else if (existing) {
          activeStore.upsertProvider(
            CloudProviderConfigSchema.parse({
              ...existing,
              hasApiKey: false,
              keyHint: null,
              updatedAt: new Date().toISOString(),
            }),
          );
          configAffected = true;
        }

        await syncAgentProviders();
        return { deleted: secretDeleted || configAffected };
      });

      registerMethod(
        "providers.test",
        async (
          params,
        ): Promise<{ ok: boolean; latencyMs: number | null; error: string | null }> => {
          const parsed = TestProviderParamsSchema.safeParse(params);
          if (!parsed.success) {
            throw new ModelHubParamsError(
              "Invalid params for providers.test",
              parsed.error.flatten(),
            );
          }

          const activeStore = requireStore();
          const existing = parsed.data.id ? activeStore.getProvider(parsed.data.id) : null;
          if (
            parsed.data.id &&
            !existing &&
            (parsed.data.provider === undefined || parsed.data.baseUrl === undefined)
          ) {
            throw new ModelHubParamsError(`Unknown provider "${parsed.data.id}"`);
          }

          const provider = parsed.data.provider ?? existing?.provider;
          const rawBaseUrl = parsed.data.baseUrl ?? existing?.baseUrl;
          if (!provider || !rawBaseUrl) {
            throw new ModelHubParamsError("providers.test could not resolve provider and baseUrl");
          }

          const validatedUrl = validateProviderBaseUrl(rawBaseUrl);
          const normalizedBaseUrl = normalizeValidatedBaseUrl(validatedUrl);
          const offlineMode = opts.getUiPreferences().offlineMode === true;

          if (offlineMode && (provider !== "custom" || !isLoopbackUrl(validatedUrl))) {
            throw new OfflineModeError("providers.test");
          }

          let apiKey: string | null = null;
          if (parsed.data.apiKey !== undefined) {
            if (CONTROL_CHAR_REGEX.test(parsed.data.apiKey)) {
              throw new ModelHubParamsError("Provider apiKey must not contain control characters");
            }
            const trimmedKey = parsed.data.apiKey.trim();
            if (trimmedKey.length === 0) {
              throw new ModelHubParamsError("Provider apiKey must not be blank");
            }
            apiKey = trimmedKey;
          } else if (parsed.data.id) {
            apiKey = await secretStore.getSecret(parsed.data.id);
          }

          if (!apiKey && !(provider === "custom" && isLoopbackUrl(validatedUrl))) {
            return {
              ok: false,
              latencyMs: null,
              error: "API key is not configured for this provider",
            };
          }

          const probe = buildProviderProbeRequest(provider, normalizedBaseUrl, apiKey);
          const timeoutMs = parsed.data.timeoutMs ?? DEFAULT_PROVIDER_TEST_TIMEOUT_MS;
          const startedAt = performance.now();

          try {
            const response = await fetchImpl(probe.url, {
              method: "GET",
              headers: probe.headers,
              signal: AbortSignal.timeout(timeoutMs),
            });
            const latencyMs = Math.max(0, Math.round((performance.now() - startedAt) * 100) / 100);
            await response.body?.cancel().catch(() => undefined);
            if (!response.ok) {
              return {
                ok: false,
                latencyMs,
                error: sanitizeSecretFromText(
                  `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
                  apiKey,
                ),
              };
            }
            return { ok: true, latencyMs, error: null };
          } catch (err) {
            const rawMsg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              latencyMs: null,
              error: sanitizeSecretFromText(rawMsg, apiKey),
            };
          }
        },
      );

      registerMethod(
        "router.getConfig",
        (): ModelRoutingConfig => requireStore().getRoutingConfig(),
      );

      registerMethod("router.setConfig", async (params): Promise<ModelRoutingConfig> => {
        const parsed = ModelRoutingConfigPatchSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for router.setConfig",
            parsed.error.flatten(),
          );
        }

        const patch = { ...parsed.data };
        if (patch.lanHosts !== undefined) {
          const normalizedHosts: string[] = [];
          const seen = new Set<string>();
          for (const rawHost of patch.lanHosts) {
            const validated = validateProviderBaseUrl(rawHost);
            const normalized = normalizeValidatedBaseUrl(validated);
            if (!seen.has(normalized)) {
              seen.add(normalized);
              normalizedHosts.push(normalized);
            }
          }
          patch.lanHosts = normalizedHosts;
        }

        const updated = requireStore().setRoutingConfig(patch);
        requireLlamaController().setIdleUnloadMs(updated.autoUnloadMinutes * 60_000);
        await syncAgentProviders();
        return updated;
      });

      registerMethod("router.estimateTurnTokens", (params): TurnTokenEstimate => {
        const parsed = EstimateTurnTokensParamsSchema.safeParse(params);
        if (!parsed.success) {
          throw new ModelHubParamsError(
            "Invalid params for router.estimateTurnTokens",
            parsed.error.flatten(),
          );
        }
        return buildRouter().estimateTurnTokens({
          mode: parsed.data.mode,
          promptText: parsed.data.promptText,
          activeToolCount: parsed.data.activeToolCount ?? parsed.data.toolCount ?? 0,
          promptCacheEnabled: parsed.data.promptCacheEnabled ?? true,
        });
      });
    },
  };
}
