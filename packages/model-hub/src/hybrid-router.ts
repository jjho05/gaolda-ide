import {
  type ActiveLocalModelStatus,
  type CloudProviderConfig,
  type CloudProviderKind,
  type ExternalProviderDiscovery,
  type ModelRoutingConfig,
  ModelRoutingConfigSchema,
  type TurnTokenEstimate,
  TurnTokenEstimateSchema,
} from "@gaolda/contracts";
import { ModelRouteNotFoundError, OfflineModeError } from "./errors.js";
import type { KeychainSecretStore } from "./keychain-store.js";
import type { LlamaServerController } from "./llama-server-controller.js";
import {
  discoverExternalProviders,
  isLikelyVisionModelName,
  isLoopbackUrl,
  normalizeValidatedBaseUrl,
  validateProviderBaseUrl,
} from "./provider-discovery.js";

const CHAT_LIGHT_SYSTEM_TOKENS = 360;
const AGENT_SYSTEM_TOKENS = 1_850;
const PER_TOOL_SCHEMA_TOKENS = 240;
const CHARS_PER_TOKEN = 4;

/**
 * DSH `@deepseek-ai/dsh-llm-pi-ai` wire protocol identifiers.
 */
export type DshWireApi =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";

/**
 * Model declaration entry emitted under a provider's `models:` list in `gaolda-dsh.patch.yml`.
 */
export interface DshProviderModelEntry {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: Array<"text" | "image">;
}

/**
 * Secret-free provider route entry written into DSH's `llm-pi-ai` YAML configuration.
 * Secrets are never stored here; cloud providers reference `apiKeyEnv` only.
 */
export interface DshProviderRoute {
  id: string;
  displayName?: string;
  api?: DshWireApi;
  baseUrl: string;
  apiKeyEnv?: string;
  cacheRetention?: "none" | "short" | "long";
  defaultContextWindow?: number;
  defaultMaxTokens?: number;
  headers?: Record<string, string>;
  models: DshProviderModelEntry[];
}

export type ModelRoutingRole = "chat" | "agent" | "fim";
export type ModelRouteSource = "llama-server" | "ollama" | "lmstudio" | "cloud";

/**
 * Resolved route metadata for a single inference role (`chat`, `agent`, or `fim`),
 * guaranteed never to contain plaintext API secrets.
 */
export interface ResolvedModelRoute {
  role: ModelRoutingRole;
  source: ModelRouteSource;
  providerId: string;
  providerKind: CloudProviderKind | "llama-server" | "ollama" | "lmstudio";
  displayName: string;
  model: string;
  baseUrl: string;
  api: DshWireApi;
  isLocal: boolean;
  cacheRetention: "none" | "short" | "long";
  contextTokenBudget: number;
  chatLightMode: boolean;
  apiKeyEnv: string | null;
  hasApiKey: boolean;
}

/**
 * Options for estimating per-turn input token footprint and prompt-cache savings.
 */
export interface EstimateTurnTokensOptions {
  mode: "chat" | "agent";
  promptText: string;
  activeToolCount?: number;
  toolCount?: number;
  promptCacheEnabled: boolean;
}

/**
 * Output of `HybridModelRouter.buildDshProviderRoutes()`: secret-free YAML entries
 * plus environment variables to inject strictly into the `dsh` child process env.
 */
export interface BuildDshProviderRoutesResult {
  providersYamlEntries: DshProviderRoute[];
  envSecrets: Record<string, string>;
}

/**
 * Configuration options for `HybridModelRouter`.
 */
export interface HybridModelRouterOptions {
  llamaController?: Pick<LlamaServerController, "status">;
  getLocalModelStatus?: () => ActiveLocalModelStatus;
  secretStore?: Pick<KeychainSecretStore, "getSecret">;
  cloudProviders?:
    | readonly CloudProviderConfig[]
    | (() => readonly CloudProviderConfig[] | Promise<readonly CloudProviderConfig[]>);
  routingConfig?: ModelRoutingConfig | (() => ModelRoutingConfig | Promise<ModelRoutingConfig>);
  externalProviders?:
    | readonly ExternalProviderDiscovery[]
    | ((opts: {
        offlineMode: boolean;
        lanHosts: readonly string[];
      }) => Promise<readonly ExternalProviderDiscovery[]>);
  autoDiscoverExternal?: boolean;
  discoveryTimeoutMs?: number;
  discoveryFetchImpl?: typeof fetch;
}

/**
 * Converts an arbitrary provider ID into a valid POSIX env var name (`GAOLDA_KEY_<SAFE_ID>`)
 * matching `@deepseek-ai/dsh-credentials` `REF_PATTERN`.
 */
export function toSafeApiKeyEnvName(providerId: string): string {
  const sanitized = providerId
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `GAOLDA_KEY_${sanitized || "PROVIDER"}`;
}

function mapCloudKindToWireApi(kind: CloudProviderKind): DshWireApi {
  switch (kind) {
    case "anthropic":
      return "anthropic-messages";
    case "gemini":
      return "google-generative-ai";
    case "openai":
    case "deepseek":
    case "openrouter":
    case "custom":
      return "openai-completions";
  }
}

function defaultLocalStatus(): ActiveLocalModelStatus {
  return {
    state: "unloaded",
    modelId: null,
    modelName: null,
    port: null,
    baseUrl: null,
    pid: null,
    ctxSize: null,
    estimatedRamMb: null,
    tokensPerSec: null,
    lastUsedAt: null,
  };
}

function toOpenAiCompatibleBaseUrl(rawBaseUrl: string): string {
  const parsed = validateProviderBaseUrl(rawBaseUrl);
  const clean = normalizeValidatedBaseUrl(parsed);
  return clean.endsWith("/v1") ? clean : `${clean}/v1`;
}

/**
 * Curated popular model IDs exposed alongside `defaultModel` per cloud provider in DSH.
 */
export const CURATED_CLOUD_MODELS: Readonly<Record<CloudProviderKind, readonly string[]>> = {
  anthropic: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
  openai: ["gpt-4.1", "gpt-4.1-mini", "o4-mini", "gpt-4o-mini"],
  deepseek: ["deepseek-chat", "deepseek-reasoner"],
  gemini: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"],
  openrouter: [
    "anthropic/claude-sonnet-4",
    "openai/gpt-4.1-mini",
    "deepseek/deepseek-chat-v3-0324",
    "google/gemini-2.5-flash",
  ],
  custom: [],
};

/**
 * Computes a safe proportional `maxTokens` output limit for local models so DSH never
 * defaults to 128K output tokens on 4K-32K local contexts.
 */
export function computeLocalDefaultMaxTokens(contextWindow: number): number {
  const safeCtx = Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : 8192;
  return Math.min(4096, Math.max(1024, Math.floor(safeCtx * 0.25)));
}

/**
 * Normalizes a cloud provider base URL to match `@earendil-works/pi-ai` wire expectations
 * without ever duplicating version segments (e.g. `/v1beta/v1beta` or `/v1/v1`).
 */
export function normalizeProviderBaseUrl(kind: CloudProviderKind, rawBaseUrl: string): string {
  const parsed = validateProviderBaseUrl(rawBaseUrl);
  const clean = normalizeValidatedBaseUrl(parsed);
  switch (kind) {
    case "gemini": {
      if (/\/v1(?:beta|alpha)?$/i.test(clean)) {
        return clean;
      }
      return `${clean}/v1beta`;
    }
    case "anthropic": {
      return clean.replace(/\/v1$/i, "");
    }
    case "openai":
    case "deepseek":
    case "openrouter":
    case "custom":
      return clean;
  }
}

/**
 * Builds the provider connectivity-probe `/models` URL cleanly without doubling
 * `/v1` or `/v1beta` path segments regardless of whether the user included them.
 */
export function buildProviderTestModelsUrl(kind: CloudProviderKind, rawBaseUrl: string): string {
  const parsed = validateProviderBaseUrl(rawBaseUrl);
  const clean = normalizeValidatedBaseUrl(parsed);
  switch (kind) {
    case "anthropic": {
      const root = clean.replace(/\/v1$/i, "");
      return `${root}/v1/models`;
    }
    case "gemini": {
      if (/\/v1(?:beta|alpha)?$/i.test(clean)) {
        return `${clean}/models`;
      }
      return `${clean}/v1beta/models`;
    }
    case "openai":
    case "deepseek":
    case "openrouter":
    case "custom": {
      const v1Base = clean.endsWith("/v1") ? clean : `${clean}/v1`;
      return `${v1Base}/models`;
    }
  }
}

function buildCloudProviderModelsList(provider: CloudProviderConfig): DshProviderModelEntry[] {
  const ids: string[] = [provider.defaultModel];
  const seen = new Set<string>([provider.defaultModel]);
  for (const curated of CURATED_CLOUD_MODELS[provider.provider] ?? []) {
    if (!seen.has(curated)) {
      seen.add(curated);
      ids.push(curated);
    }
  }
  return ids.map((id) => ({ id, name: id }));
}

const KNOWN_CLOUD_PROVIDER_KINDS = new Set<string>([
  "anthropic",
  "openai",
  "deepseek",
  "gemini",
  "openrouter",
  "custom",
]);

function splitFirstColon(spec: string): [string, string] | null {
  const idx = spec.indexOf(":");
  if (idx <= 0 || idx >= spec.length - 1) {
    return null;
  }
  return [spec.slice(0, idx), spec.slice(idx + 1)];
}

/**
 * Role-based hybrid model router bridging local `llama-server`, local/LAN Ollama & LM Studio,
 * and OS-Keychain-backed cloud API providers with strict Modo Feria (`offlineMode`) enforcement.
 */
export class HybridModelRouter {
  private readonly opts: HybridModelRouterOptions;

  constructor(opts: HybridModelRouterOptions = {}) {
    this.opts = opts;
  }

  /**
   * Resolves the effective model route for `chat`, `agent`, or `fim`, failing closed with
   * `OfflineModeError` whenever `offlineMode: true` and a cloud or non-loopback route is requested.
   */
  async resolveRoute(
    role: ModelRoutingRole,
    opts: { offlineMode: boolean },
  ): Promise<ResolvedModelRoute> {
    const routingConfig = await this.readRoutingConfig();
    const cloudProviders = await this.readCloudProviders();
    const localStatus = this.readLocalStatus();
    const offlineMode = opts.offlineMode === true;
    const configuredSpec = this.getRoleSpec(routingConfig, role);

    if (configuredSpec !== null) {
      return this.resolveExplicitRoute({
        role,
        configuredSpec,
        offlineMode,
        routingConfig,
        cloudProviders,
        localStatus,
      });
    }

    // Auto-select priority: local llama-server -> loopback/local Ollama -> loopback/local LM Studio -> LAN -> cloud
    if (localStatus.state === "ready" && localStatus.baseUrl && localStatus.modelId) {
      return this.makeLlamaRoute(role, localStatus, routingConfig);
    }

    const external = await this.readExternalProviders(offlineMode, routingConfig.lanHosts);
    const localExternal = external.filter(
      (p) => p.reachable && p.models.length > 0 && isLoopbackUrl(p.baseUrl),
    );
    const lanExternal = offlineMode
      ? []
      : external.filter((p) => p.reachable && p.models.length > 0 && !isLoopbackUrl(p.baseUrl));

    const preferredOllama =
      localExternal.find((p) => p.kind === "ollama") ??
      lanExternal.find((p) => p.kind === "ollama");
    if (preferredOllama?.models[0]) {
      return this.makeExternalRoute(
        role,
        preferredOllama,
        preferredOllama.models[0],
        routingConfig,
      );
    }

    const preferredLms =
      localExternal.find((p) => p.kind === "lmstudio") ??
      lanExternal.find((p) => p.kind === "lmstudio");
    if (preferredLms?.models[0]) {
      return this.makeExternalRoute(role, preferredLms, preferredLms.models[0], routingConfig);
    }

    const enabledCloud = cloudProviders.filter((p) => p.enabled);
    if (enabledCloud.length > 0) {
      if (offlineMode) {
        throw new OfflineModeError(
          `route "${role}" via cloud provider`,
          `Cannot resolve "${role}" route in Offline Mode: no local llama-server or loopback Ollama/LM Studio model is available, and cloud providers are disabled offline.`,
        );
      }
      const preferredCloud = enabledCloud.find((p) => p.hasApiKey) ?? enabledCloud[0];
      if (preferredCloud) {
        return this.makeCloudRoute(
          role,
          preferredCloud,
          preferredCloud.defaultModel,
          routingConfig,
          cloudProviders,
        );
      }
    }

    throw new ModelRouteNotFoundError(
      `No available local, external, or cloud model route configured for role "${role}"`,
    );
  }

  /**
   * Computes pre-flight input token and prompt-cache savings estimates for `"chat"` (Chat Ligero)
   * vs `"agent"` turns, validated against `TurnTokenEstimateSchema`.
   */
  estimateTurnTokens(opts: EstimateTurnTokensOptions): TurnTokenEstimate {
    if (typeof opts.promptText !== "string") {
      throw new TypeError("promptText must be a string");
    }
    const rawToolCount = opts.activeToolCount ?? opts.toolCount ?? 0;
    if (!Number.isInteger(rawToolCount) || rawToolCount < 0) {
      throw new RangeError(
        `activeToolCount must be a non-negative integer, received ${String(rawToolCount)}`,
      );
    }

    const systemTokens = opts.mode === "chat" ? CHAT_LIGHT_SYSTEM_TOKENS : AGENT_SYSTEM_TOKENS;
    const toolSchemaTokens = opts.mode === "chat" ? 0 : rawToolCount * PER_TOOL_SCHEMA_TOKENS;
    const trimmedPrompt = opts.promptText.trim();
    const promptTokens =
      trimmedPrompt.length === 0
        ? 0
        : Math.max(1, Math.ceil(trimmedPrompt.length / CHARS_PER_TOKEN));
    const estimatedInputTokens = systemTokens + toolSchemaTokens + promptTokens;

    const cacheablePrefixTokens = systemTokens + toolSchemaTokens;
    const cacheableRatio =
      estimatedInputTokens > 0 ? cacheablePrefixTokens / estimatedInputTokens : 0;
    const estimatedCacheSavingsPct = opts.promptCacheEnabled
      ? Math.min(90, Math.max(0, Math.round(cacheableRatio * 800) / 10))
      : 0;

    return TurnTokenEstimateSchema.parse({
      mode: opts.mode,
      systemTokens,
      toolSchemaTokens,
      promptTokens,
      estimatedInputTokens,
      promptCacheEnabled: opts.promptCacheEnabled,
      estimatedCacheSavingsPct,
    });
  }

  /**
   * Builds secret-free DeepSeek Harness (`llm-pi-ai`) provider route entries and a separate
   * `envSecrets` map (`GAOLDA_KEY_<SAFE_ID> -> secret`) for child-process env injection only.
   * When `offlineMode: true`, all cloud routes, non-loopback LAN routes, and cloud secrets are omitted.
   */
  async buildDshProviderRoutes(opts: {
    offlineMode: boolean;
  }): Promise<BuildDshProviderRoutesResult> {
    const offlineMode = opts.offlineMode === true;
    const routingConfig = await this.readRoutingConfig();
    const localStatus = this.readLocalStatus();
    const cloudProviders = await this.readCloudProviders();
    const externalProviders = await this.readExternalProviders(offlineMode, routingConfig.lanHosts);

    const providersYamlEntries: DshProviderRoute[] = [];
    const envSecrets: Record<string, string> = {};
    const usedRouteIds = new Set<string>();
    const usedEnvNames = new Set<string>();

    if (localStatus.state === "ready" && localStatus.baseUrl && localStatus.modelId) {
      const baseUrl = toOpenAiCompatibleBaseUrl(localStatus.baseUrl);
      const ctx = localStatus.ctxSize ?? routingConfig.contextTokenBudget;
      const maxTokens = computeLocalDefaultMaxTokens(ctx);
      usedRouteIds.add("gaolda-local");
      providersYamlEntries.push({
        id: "gaolda-local",
        displayName: "Gaolda Local (llama-server)",
        api: "openai-completions",
        baseUrl,
        cacheRetention: "long",
        defaultContextWindow: ctx,
        defaultMaxTokens: maxTokens,
        headers: { Authorization: "Bearer gaolda-local" },
        models: [
          {
            id: localStatus.modelId,
            name: localStatus.modelName ?? localStatus.modelId,
            contextWindow: ctx,
            maxTokens,
            ...(isLikelyVisionModelName(localStatus.modelId)
              ? { input: ["text", "image"] as Array<"text" | "image"> }
              : {}),
          },
        ],
      });
    }

    for (const ext of externalProviders) {
      if (!ext.reachable || ext.models.length === 0) continue;
      if (usedRouteIds.has(ext.id)) continue;

      const parsedUrl = validateProviderBaseUrl(ext.baseUrl);
      if (offlineMode && !isLoopbackUrl(parsedUrl)) {
        continue;
      }

      const extCtx = routingConfig.contextTokenBudget;
      const extMaxTokens = computeLocalDefaultMaxTokens(extCtx);
      const visionModels = new Set(ext.visionModels ?? []);
      usedRouteIds.add(ext.id);
      providersYamlEntries.push({
        id: ext.id,
        displayName: `${ext.kind === "ollama" ? "Ollama" : "LM Studio"} (${ext.scope === "local" ? "Local" : "LAN"})`,
        api: "openai-completions",
        baseUrl: toOpenAiCompatibleBaseUrl(ext.baseUrl),
        cacheRetention: "short",
        defaultContextWindow: extCtx,
        defaultMaxTokens: extMaxTokens,
        headers: { Authorization: "Bearer gaolda-local" },
        models: ext.models.map((modelId) => ({
          id: modelId,
          name: modelId,
          contextWindow: extCtx,
          maxTokens: extMaxTokens,
          ...(visionModels.has(modelId) || isLikelyVisionModelName(modelId)
            ? { input: ["text", "image"] as Array<"text" | "image"> }
            : {}),
        })),
      });
    }

    if (!offlineMode) {
      for (const provider of cloudProviders) {
        if (!provider.enabled) continue;
        if (usedRouteIds.has(provider.id)) continue;

        const normalizedBase = normalizeProviderBaseUrl(provider.provider, provider.baseUrl);
        const secret = this.opts.secretStore
          ? await this.opts.secretStore.getSecret(provider.id)
          : null;

        if (!provider.hasApiKey && (!secret || secret.length === 0)) {
          continue;
        }

        const apiKeyEnv = this.allocateEnvName(provider.id, usedEnvNames);
        if (secret && secret.length > 0) {
          envSecrets[apiKeyEnv] = secret;
        }

        usedRouteIds.add(provider.id);
        providersYamlEntries.push({
          id: provider.id,
          displayName: provider.displayName,
          api: mapCloudKindToWireApi(provider.provider),
          baseUrl: normalizedBase,
          apiKeyEnv,
          cacheRetention: provider.promptCacheEnabled ? "long" : "none",
          models: buildCloudProviderModelsList(provider),
        });
      }
    }

    return {
      providersYamlEntries,
      envSecrets,
    };
  }

  private allocateEnvName(providerId: string, usedEnvNames: Set<string>): string {
    const base = toSafeApiKeyEnvName(providerId);
    let candidate = base;
    let suffix = 2;
    while (usedEnvNames.has(candidate)) {
      candidate = `${base}_${suffix}`;
      suffix++;
    }
    usedEnvNames.add(candidate);
    return candidate;
  }

  private getRoleSpec(config: ModelRoutingConfig, role: ModelRoutingRole): string | null {
    const raw =
      role === "chat" ? config.chatModel : role === "agent" ? config.agentModel : config.fimModel;
    if (!raw) return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private readLocalStatus(): ActiveLocalModelStatus {
    if (this.opts.getLocalModelStatus) {
      return this.opts.getLocalModelStatus();
    }
    if (this.opts.llamaController) {
      return this.opts.llamaController.status();
    }
    return defaultLocalStatus();
  }

  private async readRoutingConfig(): Promise<ModelRoutingConfig> {
    if (!this.opts.routingConfig) {
      return ModelRoutingConfigSchema.parse({});
    }
    const raw =
      typeof this.opts.routingConfig === "function"
        ? await this.opts.routingConfig()
        : this.opts.routingConfig;
    return ModelRoutingConfigSchema.parse(raw);
  }

  private async readCloudProviders(): Promise<readonly CloudProviderConfig[]> {
    if (!this.opts.cloudProviders) {
      return [];
    }
    return typeof this.opts.cloudProviders === "function"
      ? await this.opts.cloudProviders()
      : this.opts.cloudProviders;
  }

  private async readExternalProviders(
    offlineMode: boolean,
    lanHosts: readonly string[],
  ): Promise<readonly ExternalProviderDiscovery[]> {
    if (Array.isArray(this.opts.externalProviders)) {
      return this.opts.externalProviders.filter((entry) => {
        if (!offlineMode) return true;
        try {
          return isLoopbackUrl(entry.baseUrl);
        } catch {
          return false;
        }
      });
    }
    if (typeof this.opts.externalProviders === "function") {
      return this.opts.externalProviders({ offlineMode, lanHosts });
    }
    if (this.opts.autoDiscoverExternal === false) {
      return [];
    }
    return discoverExternalProviders({
      lanHosts,
      offlineMode,
      ...(this.opts.discoveryTimeoutMs !== undefined
        ? { timeoutMs: this.opts.discoveryTimeoutMs }
        : {}),
      ...(this.opts.discoveryFetchImpl !== undefined
        ? { fetchImpl: this.opts.discoveryFetchImpl }
        : {}),
    });
  }

  private makeLlamaRoute(
    role: ModelRoutingRole,
    localStatus: ActiveLocalModelStatus,
    routingConfig: ModelRoutingConfig,
  ): ResolvedModelRoute {
    if (!localStatus.baseUrl || !localStatus.modelId) {
      throw new ModelRouteNotFoundError(`Local llama-server is not ready for role "${role}"`);
    }
    return {
      role,
      source: "llama-server",
      providerId: "gaolda-local",
      providerKind: "llama-server",
      displayName: "Gaolda Local (llama-server)",
      model: localStatus.modelId,
      baseUrl: toOpenAiCompatibleBaseUrl(localStatus.baseUrl),
      api: "openai-completions",
      isLocal: true,
      cacheRetention: "long",
      contextTokenBudget: localStatus.ctxSize ?? routingConfig.contextTokenBudget,
      chatLightMode: routingConfig.chatLightMode,
      apiKeyEnv: null,
      hasApiKey: false,
    };
  }

  private makeExternalRoute(
    role: ModelRoutingRole,
    discovery: ExternalProviderDiscovery,
    model: string,
    routingConfig: ModelRoutingConfig,
  ): ResolvedModelRoute {
    const loopback = isLoopbackUrl(discovery.baseUrl);
    return {
      role,
      source: discovery.kind,
      providerId: discovery.id,
      providerKind: discovery.kind,
      displayName: `${discovery.kind === "ollama" ? "Ollama" : "LM Studio"} (${discovery.scope === "local" ? "Local" : "LAN"})`,
      model,
      baseUrl: toOpenAiCompatibleBaseUrl(discovery.baseUrl),
      api: "openai-completions",
      isLocal: loopback,
      cacheRetention: "short",
      contextTokenBudget: routingConfig.contextTokenBudget,
      chatLightMode: routingConfig.chatLightMode,
      apiKeyEnv: null,
      hasApiKey: false,
    };
  }

  private makeCloudRoute(
    role: ModelRoutingRole,
    provider: CloudProviderConfig,
    model: string,
    routingConfig: ModelRoutingConfig,
    allProviders: readonly CloudProviderConfig[],
  ): ResolvedModelRoute {
    const normalizedBase = normalizeProviderBaseUrl(provider.provider, provider.baseUrl);
    const usedEnvNames = new Set<string>();
    let envName = toSafeApiKeyEnvName(provider.id);
    for (const candidate of allProviders) {
      if (!candidate.enabled) continue;
      const allocated = this.allocateEnvName(candidate.id, usedEnvNames);
      if (candidate.id === provider.id) {
        envName = allocated;
        break;
      }
    }

    return {
      role,
      source: "cloud",
      providerId: provider.id,
      providerKind: provider.provider,
      displayName: provider.displayName,
      model,
      baseUrl: normalizedBase,
      api: mapCloudKindToWireApi(provider.provider),
      isLocal: false,
      cacheRetention: provider.promptCacheEnabled ? "long" : "none",
      contextTokenBudget: routingConfig.contextTokenBudget,
      chatLightMode: routingConfig.chatLightMode,
      apiKeyEnv: envName,
      hasApiKey: provider.hasApiKey,
    };
  }

  private async resolveExplicitRoute(params: {
    role: ModelRoutingRole;
    configuredSpec: string;
    offlineMode: boolean;
    routingConfig: ModelRoutingConfig;
    cloudProviders: readonly CloudProviderConfig[];
    localStatus: ActiveLocalModelStatus;
  }): Promise<ResolvedModelRoute> {
    const { role, configuredSpec, offlineMode, routingConfig, cloudProviders, localStatus } =
      params;

    // 1. Check explicit cloud provider ID/kind prefix early so Offline Mode fails closed before network probing.
    // Bare `p.defaultModel` matches wait until step 4 so local llama-server and Ollama/LM Studio win for shared tags.
    const split = splitFirstColon(configuredSpec);
    const prefix = split ? split[0] : null;
    const modelRest = split ? split[1] : null;

    const matchingCloud = cloudProviders.find(
      (p) =>
        p.id === configuredSpec ||
        p.provider === configuredSpec ||
        (prefix !== null && (p.id === prefix || p.provider === prefix)),
    );
    if (
      matchingCloud ||
      prefix === "cloud" ||
      KNOWN_CLOUD_PROVIDER_KINDS.has(configuredSpec) ||
      (prefix !== null && KNOWN_CLOUD_PROVIDER_KINDS.has(prefix))
    ) {
      if (offlineMode) {
        throw new OfflineModeError(`route "${role}" (${configuredSpec})`);
      }
      if (!matchingCloud || !matchingCloud.enabled) {
        throw new ModelRouteNotFoundError(
          `Cloud provider route "${configuredSpec}" for role "${role}" is missing or disabled`,
        );
      }
      const chosenModel =
        modelRest && (matchingCloud.id === prefix || matchingCloud.provider === prefix)
          ? modelRest
          : matchingCloud.defaultModel;
      return this.makeCloudRoute(role, matchingCloud, chosenModel, routingConfig, cloudProviders);
    }

    // 2. Local llama-server match
    if (prefix === "llama-server" || prefix === "gaolda-local") {
      if (
        localStatus.state === "ready" &&
        localStatus.baseUrl &&
        localStatus.modelId &&
        (localStatus.modelId === modelRest || localStatus.modelName === modelRest)
      ) {
        return this.makeLlamaRoute(role, localStatus, routingConfig);
      }
      throw new ModelRouteNotFoundError(
        `Local llama-server model "${configuredSpec}" is not currently loaded`,
      );
    }
    if (
      localStatus.state === "ready" &&
      localStatus.baseUrl &&
      localStatus.modelId &&
      (configuredSpec === "llama-server" ||
        configuredSpec === "gaolda-local" ||
        localStatus.modelId === configuredSpec ||
        localStatus.modelName === configuredSpec)
    ) {
      return this.makeLlamaRoute(role, localStatus, routingConfig);
    }

    // 3. External Ollama / LM Studio match
    const external = await this.readExternalProviders(offlineMode, routingConfig.lanHosts);
    if (prefix !== null) {
      const byExactId = external.find((p) => p.id === prefix && p.reachable);
      if (byExactId && modelRest) {
        if (offlineMode && !isLoopbackUrl(byExactId.baseUrl)) {
          throw new OfflineModeError(`route "${role}" (${configuredSpec})`);
        }
        return this.makeExternalRoute(role, byExactId, modelRest, routingConfig);
      }
      if ((prefix === "ollama" || prefix === "lmstudio") && modelRest) {
        const matchKind =
          external.find((p) => p.kind === prefix && p.reachable && p.models.includes(modelRest)) ??
          external.find((p) => p.kind === prefix && p.reachable);
        if (matchKind) {
          if (offlineMode && !isLoopbackUrl(matchKind.baseUrl)) {
            throw new OfflineModeError(`route "${role}" (${configuredSpec})`);
          }
          return this.makeExternalRoute(role, matchKind, modelRest, routingConfig);
        }
      }
    }

    const byModelTag = external.find((p) => p.reachable && p.models.includes(configuredSpec));
    if (byModelTag) {
      if (offlineMode && !isLoopbackUrl(byModelTag.baseUrl)) {
        throw new OfflineModeError(`route "${role}" (${configuredSpec})`);
      }
      return this.makeExternalRoute(role, byModelTag, configuredSpec, routingConfig);
    }

    if (offlineMode && Array.isArray(this.opts.externalProviders)) {
      const blockedLan = this.opts.externalProviders.find(
        (p) => (p.id === prefix || p.models.includes(configuredSpec)) && !isLoopbackUrl(p.baseUrl),
      );
      if (blockedLan) {
        throw new OfflineModeError(`LAN provider route "${configuredSpec}"`);
      }
    }

    // 4. Fallback: bare `defaultModel` match against configured cloud providers after local/external checks
    const fallbackCloudByModel =
      cloudProviders.find((p) => p.enabled && p.defaultModel === configuredSpec) ??
      cloudProviders.find((p) => p.defaultModel === configuredSpec);
    if (fallbackCloudByModel) {
      if (offlineMode) {
        throw new OfflineModeError(`route "${role}" (${configuredSpec})`);
      }
      if (!fallbackCloudByModel.enabled) {
        throw new ModelRouteNotFoundError(
          `Cloud provider route "${configuredSpec}" for role "${role}" is disabled`,
        );
      }
      return this.makeCloudRoute(
        role,
        fallbackCloudByModel,
        fallbackCloudByModel.defaultModel,
        routingConfig,
        cloudProviders,
      );
    }

    throw new ModelRouteNotFoundError(
      `Model route "${configuredSpec}" could not be resolved for role "${role}"`,
    );
  }
}
