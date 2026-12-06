import type { RuntimeCatalogEntry } from "@gaolda/contracts";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import {
  type ActiveLocalModelStatus,
  type CatalogModelEntry,
  type CloudProviderConfig,
  type CloudProviderKind,
  type DaemonClient,
  DaemonRpcClientError,
  type DownloadProgressEvent,
  type ExternalProviderDiscovery,
  type GpuBackend,
  type HardwareSnapshot,
  type HfModelResult,
  type LlamaRuntimeStatus,
  type LocalModelEntry,
  type ModelRoutingConfig,
  type PickNativeFileOptions,
  type RamEstimate,
  type TurnTokenEstimate,
  createModelHubRpc,
} from "../services/daemonClient.js";
import { pickRecommendedLocalModel } from "./OnboardingWizard.js";

export type ModelHubTab = "local" | "discover" | "external" | "cloud";

export interface ModelHubViewProps {
  client: DaemonClient;
  hardware: HardwareSnapshot | null;
  offlineMode: boolean;
  busy: boolean;
  initialTab?: ModelHubTab;
  onRefreshHardware: () => Promise<void>;
  onOpenPerformance: () => void;
  pickFile?: (opts?: PickNativeFileOptions) => Promise<string | null>;
  messages: Messages;
}

const BYTES_PER_MIB = 1024 * 1024;
const BYTES_PER_GIB = 1024 * 1024 * 1024;
const DEFAULT_KV_BYTES_PER_TOKEN = 131_072;
const GGUF_OVERHEAD_MULTIPLIER = 1.15;
const SAMPLE_TOKEN_PROMPT =
  "Explain how the hybrid model router switches between light chat mode and full agent tool execution.";

const DEFAULT_ACTIVE_MODEL: ActiveLocalModelStatus = {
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

const DEFAULT_RUNTIME_STATUS: LlamaRuntimeStatus = {
  installed: false,
  binaryPath: null,
  backend: "cpu",
  version: null,
  sha256: null,
};

const DEFAULT_ROUTING_CONFIG: ModelRoutingConfig = {
  chatModel: null,
  agentModel: null,
  fimModel: null,
  contextTokenBudget: 8192,
  chatLightMode: true,
  autoUnloadMinutes: 10,
  lanHosts: [],
};

const CLOUD_PROVIDER_PRESETS: Record<
  CloudProviderKind,
  { id: string; displayName: string; baseUrl: string; defaultModel: string }
> = {
  anthropic: {
    id: "anthropic-main",
    displayName: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
  },
  openai: {
    id: "openai-main",
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
  },
  deepseek: {
    id: "deepseek-main",
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-chat",
  },
  gemini: {
    id: "gemini-main",
    displayName: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash",
  },
  openrouter: {
    id: "openrouter-main",
    displayName: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "deepseek/deepseek-r1",
  },
  custom: {
    id: "custom-main",
    displayName: "Custom OpenAI-Compatible",
    baseUrl: "",
    defaultModel: "",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalModelEntry(value: unknown): value is LocalModelEntry {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.fileName === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isCatalogModelEntry(value: unknown): value is CatalogModelEntry {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.downloadUrl === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isHfModelResult(value: unknown): value is HfModelResult {
  return (
    isRecord(value) &&
    typeof value.repoId === "string" &&
    typeof value.fileName === "string" &&
    typeof value.downloadUrl === "string"
  );
}

function isLlamaRuntimeStatus(value: unknown): value is LlamaRuntimeStatus {
  return (
    isRecord(value) && typeof value.installed === "boolean" && typeof value.backend === "string"
  );
}

function isActiveLocalModelStatus(value: unknown): value is ActiveLocalModelStatus {
  return isRecord(value) && typeof value.state === "string" && "modelId" in value;
}

function isRamEstimate(value: unknown): value is RamEstimate {
  return (
    isRecord(value) &&
    (value.fit === "green" || value.fit === "yellow" || value.fit === "red") &&
    typeof value.estimatedRamMb === "number" &&
    typeof value.requiresConfirmation === "boolean"
  );
}

function isExternalProviderDiscovery(value: unknown): value is ExternalProviderDiscovery {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.kind === "ollama" || value.kind === "lmstudio") &&
    typeof value.baseUrl === "string" &&
    typeof value.reachable === "boolean"
  );
}

function isCloudProviderConfig(value: unknown): value is CloudProviderConfig {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.provider === "string" &&
    typeof value.hasApiKey === "boolean"
  );
}

function isModelRoutingConfig(value: unknown): value is ModelRoutingConfig {
  return (
    isRecord(value) &&
    typeof value.contextTokenBudget === "number" &&
    typeof value.chatLightMode === "boolean" &&
    typeof value.autoUnloadMinutes === "number"
  );
}

function isTurnTokenEstimate(value: unknown): value is TurnTokenEstimate {
  return (
    isRecord(value) &&
    (value.mode === "chat" || value.mode === "agent") &&
    typeof value.estimatedInputTokens === "number"
  );
}

function isDownloadProgressEvent(value: unknown): value is DownloadProgressEvent {
  return (
    isRecord(value) &&
    typeof value.downloadId === "string" &&
    typeof value.fileName === "string" &&
    typeof value.state === "string"
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 MB";
  }
  if (bytes >= BYTES_PER_GIB) {
    return `${(bytes / BYTES_PER_GIB).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / BYTES_PER_MIB))} MB`;
}

function estimateRamFallback(
  ggufBytes: number,
  ctxTokens: number,
  hardware: HardwareSnapshot | null,
): RamEstimate {
  const safeBytes = Math.max(0, Math.round(ggufBytes));
  const safeCtx = Math.max(1024, Math.round(ctxTokens));
  const kvCacheBytes = safeCtx * DEFAULT_KV_BYTES_PER_TOKEN;
  const estimatedRamBytes = Math.ceil(safeBytes * GGUF_OVERHEAD_MULTIPLIER + kvCacheBytes);
  const freeRamMb = hardware?.freeRamMb ?? 4096;
  const freeRamBytes = Math.round(freeRamMb * BYTES_PER_MIB);
  const rawRatio = freeRamBytes > 0 ? estimatedRamBytes / freeRamBytes : 1;
  const fit = rawRatio <= 0.55 ? "green" : rawRatio <= 0.75 ? "yellow" : "red";
  return {
    ggufBytes: safeBytes,
    ctxTokens: safeCtx,
    kvCacheBytes,
    estimatedRamBytes,
    estimatedRamMb: Number((estimatedRamBytes / BYTES_PER_MIB).toFixed(1)),
    freeRamBytes,
    freeRamMb,
    ratio: Number.isFinite(rawRatio) ? rawRatio : 1,
    fit,
    suggestedCtx: fit === "green" ? null : Math.min(safeCtx, 8192),
    requiresConfirmation: fit === "red",
  };
}

function estimateTurnTokensFallback(
  mode: "chat" | "agent",
  promptCacheEnabled: boolean,
): TurnTokenEstimate {
  const systemTokens = mode === "chat" ? 360 : 1850;
  const toolSchemaTokens = mode === "chat" ? 0 : 1920;
  const promptTokens = Math.max(1, Math.ceil(SAMPLE_TOKEN_PROMPT.length / 4));
  const estimatedInputTokens = systemTokens + toolSchemaTokens + promptTokens;
  const cacheableRatio = (systemTokens + toolSchemaTokens) / estimatedInputTokens;
  const estimatedCacheSavingsPct = promptCacheEnabled
    ? Math.min(90, Math.max(0, Math.round(cacheableRatio * 800) / 10))
    : 0;
  return {
    mode,
    systemTokens,
    toolSchemaTokens,
    promptTokens,
    estimatedInputTokens,
    promptCacheEnabled,
    estimatedCacheSavingsPct,
  };
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

function isOversizeRpcError(err: unknown): err is DaemonRpcClientError & {
  data?: { code?: string; estimate?: RamEstimate };
} {
  if (!(err instanceof DaemonRpcClientError)) {
    return false;
  }
  if (isRecord(err.data) && err.data.code === "OVERSIZE_MODEL") {
    return true;
  }
  return /confirmOversize/i.test(err.message);
}

function isDownloadCancelledError(err: unknown): boolean {
  if (err instanceof DaemonRpcClientError && isRecord(err.data)) {
    return err.data.code === "DOWNLOAD_CANCELLED";
  }
  if (isRecord(err) && isRecord(err.data)) {
    return err.data.code === "DOWNLOAD_CANCELLED";
  }
  return false;
}

function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

interface RamFitBadgeProps {
  estimate: RamEstimate;
  t: Messages["settings"]["modelos"];
}

function RamFitBadge({ estimate, t }: RamFitBadgeProps) {
  const pct = Math.round(estimate.ratio * 100);
  const label = t.ramFit[estimate.fit];
  return (
    <span
      className={`gaolda-ram-pill gaolda-ram-pill--${estimate.fit}`}
      title={`${t.ramFit.estimatedRamLabel}: ${Math.round(estimate.estimatedRamMb)} MiB (${pct}%)`}
    >
      <span className={`gaolda-ram-dot gaolda-ram-dot--${estimate.fit}`} aria-hidden="true" />
      <span>
        {label} · {Math.round(estimate.estimatedRamMb)} MiB ({pct}%)
      </span>
      {estimate.fit === "yellow" && estimate.suggestedCtx !== null && (
        <span className="gaolda-ram-hint">{t.ramFit.suggestedCtxHint}</span>
      )}
    </span>
  );
}

export function ModelHubView({
  client,
  hardware,
  offlineMode,
  busy,
  initialTab,
  onRefreshHardware,
  onOpenPerformance,
  pickFile,
  messages,
}: ModelHubViewProps) {
  const t = messages.settings.modelos;
  const rpc = useMemo(() => createModelHubRpc(client), [client]);

  const [activeTab, setActiveTab] = useState<ModelHubTab>(initialTab ?? "local");
  const [quickSetupPhase, setQuickSetupPhase] = useState<
    "idle" | "runtime" | "model" | "loading" | "done"
  >("idle");
  const [quickSetupDownloadId, setQuickSetupDownloadId] = useState<string | null>(null);
  const [hubBusy, setHubBusy] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);
  const [hubNotice, setHubNotice] = useState<string | null>(null);

  const [localModels, setLocalModels] = useState<LocalModelEntry[]>([]);
  const [catalog, setCatalog] = useState<CatalogModelEntry[]>([]);
  const [runtimeStatus, setRuntimeStatus] = useState<LlamaRuntimeStatus>(DEFAULT_RUNTIME_STATUS);
  const [activeModel, setActiveModel] = useState<ActiveLocalModelStatus>(DEFAULT_ACTIVE_MODEL);
  const [ramEstimates, setRamEstimates] = useState<Record<string, RamEstimate>>({});
  const [downloadsById, setDownloadsById] = useState<Record<string, DownloadProgressEvent>>({});

  // Red-fit confirmation state
  const [pendingRedConfirm, setPendingRedConfirm] = useState<{
    model: LocalModelEntry;
    estimate: RamEstimate;
  } | null>(null);

  // Offline USB import state
  const [usbPath, setUsbPath] = useState("");
  const [usbDisplayName, setUsbDisplayName] = useState("");
  const [usbCopyToManaged, setUsbCopyToManaged] = useState(true);

  // Runtime import / install state
  const [runtimePath, setRuntimePath] = useState("");
  const [runtimeBackend, setRuntimeBackend] = useState<GpuBackend>(hardware?.gpuBackend ?? "cpu");
  const [runtimeUrl, setRuntimeUrl] = useState("");
  const [runtimeSha, setRuntimeSha] = useState("");

  // HF search state
  const [hfQuery, setHfQuery] = useState("");
  const [hfResults, setHfResults] = useState<HfModelResult[]>([]);
  const [hfSearched, setHfSearched] = useState(false);
  const [hfEstimates, setHfEstimates] = useState<Record<string, RamEstimate>>({});

  // External Ollama / LM Studio discovery state
  const [discoveredProviders, setDiscoveredProviders] = useState<ExternalProviderDiscovery[]>([]);
  const [discoveringExternal, setDiscoveringExternal] = useState(false);
  const [lanUrlInput, setLanUrlInput] = useState("");

  // Cloud Providers (OS Keychain — secret never stored in CloudProviderConfig)
  const [cloudProviders, setCloudProviders] = useState<CloudProviderConfig[]>([]);
  const [cloudPreset, setCloudPreset] = useState<CloudProviderKind>("anthropic");
  const [cloudId, setCloudId] = useState(CLOUD_PROVIDER_PRESETS.anthropic.id);
  const [cloudKind, setCloudKind] = useState<CloudProviderKind>("anthropic");
  const [cloudDisplayName, setCloudDisplayName] = useState(
    CLOUD_PROVIDER_PRESETS.anthropic.displayName,
  );
  const [cloudBaseUrl, setCloudBaseUrl] = useState(CLOUD_PROVIDER_PRESETS.anthropic.baseUrl);
  const [cloudDefaultModel, setCloudDefaultModel] = useState(
    CLOUD_PROVIDER_PRESETS.anthropic.defaultModel,
  );
  const [cloudApiKey, setCloudApiKey] = useState("");
  const [cloudPromptCache, setCloudPromptCache] = useState(true);
  const [cloudEnabled, setCloudEnabled] = useState(true);
  const [providerTestResults, setProviderTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number | null; error: string | null }>
  >({});

  // Hybrid Router & Token Budget state
  const [routing, setRouting] = useState<ModelRoutingConfig>(DEFAULT_ROUTING_CONFIG);
  const [chatModelInput, setChatModelInput] = useState("");
  const [agentModelInput, setAgentModelInput] = useState("");
  const [fimModelInput, setFimModelInput] = useState("");
  const [ctxBudgetInput, setCtxBudgetInput] = useState(8192);
  const [autoUnloadInput, setAutoUnloadInput] = useState(10);
  const [chatLightInput, setChatLightInput] = useState(true);
  const [chatTokenEstimate, setChatTokenEstimate] = useState<TurnTokenEstimate>(() =>
    estimateTurnTokensFallback("chat", true),
  );
  const [runtimeCatalog, setRuntimeCatalog] = useState<RuntimeCatalogEntry[]>([]);
  const [selectedRuntimeId, setSelectedRuntimeId] = useState<string>("");
  const [agentTokenEstimate, setAgentTokenEstimate] = useState<TurnTokenEstimate>(() =>
    estimateTurnTokensFallback("agent", true),
  );

  const mountedRef = useRef(true);
  const hardwareRef = useRef(hardware);
  hardwareRef.current = hardware;
  const cloudPromptCacheRef = useRef(cloudPromptCache);
  cloudPromptCacheRef.current = cloudPromptCache;
  const localModelsRef = useRef(localModels);
  localModelsRef.current = localModels;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const routingRef = useRef(routing);
  routingRef.current = routing;
  const hasLoadedHubRef = useRef(false);
  const routerDirtyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (hardware?.gpuBackend) {
      setRuntimeBackend(hardware.gpuBackend);
    }
  }, [hardware?.gpuBackend]);

  const computeAndCacheEstimates = useCallback(
    async (
      modelsToEval: readonly LocalModelEntry[],
      catalogToEval: readonly CatalogModelEntry[],
      ctxTokens: number,
      hardwareSnapshot: HardwareSnapshot | null = hardwareRef.current,
    ) => {
      const nextMap: Record<string, RamEstimate> = {};
      const allItems: Array<{ key: string; id: string; sizeBytes: number }> = [
        ...modelsToEval.map((m) => ({ key: m.id, id: m.id, sizeBytes: m.sizeBytes })),
        ...catalogToEval.map((c) => ({
          key: `catalog:${c.id}`,
          id: c.id,
          sizeBytes: c.sizeBytes,
        })),
      ];

      await Promise.allSettled(
        allItems.map(async (item) => {
          try {
            const res = await rpc.estimateRam({
              modelId: item.id,
              ggufBytes: item.sizeBytes,
              ctxTokens,
            });
            nextMap[item.key] = isRamEstimate(res)
              ? res
              : estimateRamFallback(item.sizeBytes, ctxTokens, hardwareSnapshot);
          } catch {
            nextMap[item.key] = estimateRamFallback(item.sizeBytes, ctxTokens, hardwareSnapshot);
          }
        }),
      );

      if (mountedRef.current) {
        setRamEstimates((prev) => ({ ...prev, ...nextMap }));
      }
    },
    [rpc],
  );

  const refreshTokenBudgetPreview = useCallback(
    async (promptCacheEnabled: boolean) => {
      const [chatRes, agentRes] = await Promise.allSettled([
        rpc.estimateTurnTokens({
          mode: "chat",
          promptText: SAMPLE_TOKEN_PROMPT,
          activeToolCount: 8,
          promptCacheEnabled,
        }),
        rpc.estimateTurnTokens({
          mode: "agent",
          promptText: SAMPLE_TOKEN_PROMPT,
          activeToolCount: 8,
          promptCacheEnabled,
        }),
      ]);
      if (!mountedRef.current) return;
      setChatTokenEstimate(
        chatRes.status === "fulfilled" && isTurnTokenEstimate(chatRes.value)
          ? chatRes.value
          : estimateTurnTokensFallback("chat", promptCacheEnabled),
      );
      setAgentTokenEstimate(
        agentRes.status === "fulfilled" && isTurnTokenEstimate(agentRes.value)
          ? agentRes.value
          : estimateTurnTokensFallback("agent", promptCacheEnabled),
      );
    },
    [rpc],
  );

  const refreshHubState = useCallback(async () => {
    const [listRes, catRes, rtRes, activeRes, provRes, routerRes, rtCatRes] =
      await Promise.allSettled([
        rpc.listModels(),
        rpc.catalog(),
        rpc.runtimeStatus(),
        rpc.activeStatus(),
        rpc.listProviders(),
        rpc.getRouterConfig(),
        rpc.runtimeCatalog ? rpc.runtimeCatalog() : Promise.resolve([]),
      ]);

    if (!mountedRef.current) return;

    if (rtCatRes.status === "fulfilled" && Array.isArray(rtCatRes.value)) {
      const validEntries = rtCatRes.value.filter(
        (item): item is RuntimeCatalogEntry =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as RuntimeCatalogEntry).id === "string" &&
          typeof (item as RuntimeCatalogEntry).downloadUrl === "string",
      );
      setRuntimeCatalog(validEntries);
      if (validEntries.length > 0) {
        const rec = validEntries.find((e) => e.recommended) ?? validEntries[0];
        if (rec) {
          setSelectedRuntimeId((prev) => prev || rec.id);
        }
      }
    }

    const nextModels =
      listRes.status === "fulfilled" && Array.isArray(listRes.value)
        ? listRes.value.filter(isLocalModelEntry)
        : [];
    const nextCatalog =
      catRes.status === "fulfilled" && Array.isArray(catRes.value)
        ? catRes.value.filter(isCatalogModelEntry)
        : [];
    const nextRouting =
      routerRes.status === "fulfilled" && isModelRoutingConfig(routerRes.value)
        ? routerRes.value
        : DEFAULT_ROUTING_CONFIG;

    setLocalModels(nextModels);
    setCatalog(nextCatalog);
    if (rtRes.status === "fulfilled" && isLlamaRuntimeStatus(rtRes.value)) {
      setRuntimeStatus(rtRes.value);
    }
    if (activeRes.status === "fulfilled" && isActiveLocalModelStatus(activeRes.value)) {
      setActiveModel(activeRes.value);
    }
    if (provRes.status === "fulfilled" && Array.isArray(provRes.value)) {
      setCloudProviders(provRes.value.filter(isCloudProviderConfig));
    }

    setRouting(nextRouting);
    if (!routerDirtyRef.current) {
      setChatModelInput(nextRouting.chatModel ?? "");
      setAgentModelInput(nextRouting.agentModel ?? "");
      setFimModelInput(nextRouting.fimModel ?? "");
      setCtxBudgetInput(nextRouting.contextTokenBudget);
      setAutoUnloadInput(nextRouting.autoUnloadMinutes);
      setChatLightInput(nextRouting.chatLightMode);
    }

    await Promise.allSettled([
      computeAndCacheEstimates(nextModels, nextCatalog, nextRouting.contextTokenBudget),
      refreshTokenBudgetPreview(cloudPromptCacheRef.current),
    ]);
  }, [computeAndCacheEstimates, refreshTokenBudgetPreview, rpc]);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    hasLoadedHubRef.current = false;
    routerDirtyRef.current = false;
    let cancelled = false;
    void refreshHubState()
      .then(() => {
        if (cancelled) return;
        // Auto-discover local Ollama / LM Studio silently on mount without blocking Local tab
        void rpc
          .discoverProviders({ lanHosts: routingRef.current.lanHosts })
          .then((res) => {
            if (!cancelled && mountedRef.current && Array.isArray(res)) {
              setDiscoveredProviders(res.filter(isExternalProviderDiscovery));
            }
          })
          .catch(() => undefined);
      })
      .finally(() => {
        if (!cancelled) {
          hasLoadedHubRef.current = true;
        }
      });
    return () => {
      cancelled = true;
    };
  }, [refreshHubState, rpc]);

  useEffect(() => {
    if (!hasLoadedHubRef.current) {
      return;
    }
    void computeAndCacheEstimates(
      localModelsRef.current,
      catalogRef.current,
      routingRef.current.contextTokenBudget,
      hardware,
    );
  }, [computeAndCacheEstimates, hardware]);

  useEffect(() => {
    const unsubscribe = client.onEvent((event) => {
      if (event.method === "models.downloadProgress" && isDownloadProgressEvent(event.params)) {
        const evt = event.params;
        setDownloadsById((prev) => {
          if (evt.state === "completed" || evt.state === "cancelled") {
            const next = { ...prev };
            delete next[evt.downloadId];
            return next;
          }
          return { ...prev, [evt.downloadId]: evt };
        });

        if (evt.state === "completed") {
          void refreshHubState();
        } else if (evt.state === "failed" && evt.error) {
          setHubError(evt.error);
        }
      } else if (event.method === "models.status" && isActiveLocalModelStatus(event.params)) {
        setActiveModel(event.params);
      }
    });

    return unsubscribe;
  }, [client, refreshHubState]);

  const installedKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of localModels) {
      set.add(m.id);
      set.add(m.sha256);
    }
    return set;
  }, [localModels]);

  const routeSuggestions = useMemo(() => {
    const options: string[] = [];
    for (const m of localModels) {
      options.push(`llama-server:${m.id}`);
    }
    for (const ext of discoveredProviders) {
      if (!ext.reachable) continue;
      for (const modelTag of ext.models) {
        options.push(`${ext.id}:${modelTag}`);
      }
    }
    for (const cp of cloudProviders) {
      if (cp.enabled) {
        options.push(`${cp.id}:${cp.defaultModel}`);
      }
    }
    return Array.from(new Set(options));
  }, [cloudProviders, discoveredProviders, localModels]);

  async function resolveEstimateForModel(model: LocalModelEntry): Promise<RamEstimate> {
    try {
      const res = await rpc.estimateRam({
        modelId: model.id,
        ggufBytes: model.sizeBytes,
        ctxTokens: routing.contextTokenBudget,
      });
      if (isRamEstimate(res)) {
        setRamEstimates((prev) => ({ ...prev, [model.id]: res }));
        return res;
      }
    } catch {
      // Fallback below
    }
    return (
      ramEstimates[model.id] ??
      estimateRamFallback(model.sizeBytes, routing.contextTokenBudget, hardware)
    );
  }

  async function handleLoadModel(model: LocalModelEntry, confirmOversize = false): Promise<void> {
    setHubError(null);
    setHubNotice(null);

    const estimate = await resolveEstimateForModel(model);
    if (!confirmOversize && (estimate.fit === "red" || estimate.requiresConfirmation)) {
      setPendingRedConfirm({ model, estimate });
      return;
    }

    setHubBusy(true);
    try {
      const nextStatus = await rpc.loadModel({
        id: model.id,
        ...(confirmOversize ? { confirmOversize: true } : {}),
      });
      setPendingRedConfirm(null);
      if (isActiveLocalModelStatus(nextStatus)) {
        setActiveModel(nextStatus);
      }
    } catch (err) {
      if (!confirmOversize && isOversizeRpcError(err)) {
        const errEstimate =
          isRecord(err.data) && isRamEstimate(err.data.estimate) ? err.data.estimate : estimate;
        setPendingRedConfirm({ model, estimate: errEstimate });
        return;
      }
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleUnloadModel(): Promise<void> {
    setHubBusy(true);
    setHubError(null);
    try {
      const nextStatus = await rpc.unloadModel();
      if (isActiveLocalModelStatus(nextStatus)) {
        setActiveModel(nextStatus);
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleRemoveModel(modelId: string): Promise<void> {
    setHubBusy(true);
    setHubError(null);
    try {
      await rpc.removeModel({ id: modelId, deleteFile: true });
      setPendingRedConfirm((curr) => (curr?.model.id === modelId ? null : curr));
      await refreshHubState();
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleBrowseGguf(): Promise<void> {
    if (!pickFile) return;
    setHubError(null);
    try {
      const selected = await pickFile({
        title: t.usbImport.browseBtn,
        filters: [{ name: "GGUF Models", extensions: ["gguf"] }],
      });
      if (selected) {
        setUsbPath(selected);
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    }
  }

  async function handleImportGguf(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedPath = usbPath.trim();
    if (!trimmedPath) {
      setHubError(t.usbImport.invalidPath);
      return;
    }
    setHubBusy(true);
    setHubError(null);
    setHubNotice(null);
    try {
      const trimmedName = usbDisplayName.trim();
      await rpc.importLocalModel({
        sourcePath: trimmedPath,
        copyIntoManagedDir: usbCopyToManaged,
        ...(trimmedName.length > 0 ? { displayName: trimmedName } : {}),
      });
      setUsbPath("");
      setUsbDisplayName("");
      await refreshHubState();
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleBrowseRuntime(): Promise<void> {
    if (!pickFile) return;
    setHubError(null);
    try {
      const selected = await pickFile({ title: t.runtime.browseBinaryBtn });
      if (selected) {
        setRuntimePath(selected);
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    }
  }

  async function handleImportRuntime(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = runtimePath.trim();
    if (!trimmed) {
      setHubError(t.runtime.importPathPlaceholder);
      return;
    }
    setHubBusy(true);
    setHubError(null);
    try {
      const status = await rpc.importRuntime({ sourcePath: trimmed, backend: runtimeBackend });
      if (isLlamaRuntimeStatus(status)) {
        setRuntimeStatus(status);
      }
      setRuntimePath("");
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleInstallRuntime(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (offlineMode) {
      setHubError(t.runtime.offlineInstallHint);
      return;
    }
    const trimmedUrl = runtimeUrl.trim();
    if (!trimmedUrl) return;

    const downloadId =
      globalThis.crypto?.randomUUID?.() ??
      `rt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setDownloadsById((prev) => ({
      ...prev,
      [downloadId]: {
        downloadId,
        target: "runtime",
        fileName: "llama-server",
        receivedBytes: 0,
        totalBytes: null,
        percent: null,
        state: "downloading",
        error: null,
      },
    }));
    setHubBusy(true);
    setHubError(null);
    setHubNotice(null);
    try {
      const status = await rpc.installRuntime({
        url: trimmedUrl,
        ...(runtimeSha.trim().length > 0 ? { expectedSha256: runtimeSha.trim() } : {}),
        backend: runtimeBackend,
        downloadId,
      });
      if (isLlamaRuntimeStatus(status)) {
        setRuntimeStatus(status);
      }
      setRuntimeUrl("");
      setRuntimeSha("");
    } catch (err) {
      if (isDownloadCancelledError(err)) {
        setHubNotice(t.discover.downloadStates.cancelled);
      } else {
        setHubError(extractErrorMessage(err));
      }
    } finally {
      setDownloadsById((prev) => {
        const next = { ...prev };
        delete next[downloadId];
        return next;
      });
      setHubBusy(false);
    }
  }

  async function handleDownloadCatalogOrHf(opts: {
    catalogId?: string;
    url?: string;
    fileName: string;
    sizeBytes: number;
    repoId?: string;
    quantization?: string;
    source: "catalog" | "huggingface";
  }): Promise<void> {
    if (offlineMode) {
      setHubError(t.discover.offlineBlocked);
      return;
    }
    const downloadId =
      globalThis.crypto?.randomUUID?.() ??
      `dl-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    setDownloadsById((prev) => ({
      ...prev,
      [downloadId]: {
        downloadId,
        target: "model",
        fileName: opts.fileName,
        receivedBytes: 0,
        totalBytes: opts.sizeBytes > 0 ? opts.sizeBytes : null,
        percent: 0,
        state: "downloading",
        error: null,
      },
    }));
    setHubError(null);
    setHubNotice(null);

    try {
      await rpc.downloadModel({
        ...(opts.catalogId !== undefined ? { catalogId: opts.catalogId } : {}),
        ...(opts.url !== undefined ? { url: opts.url } : {}),
        fileName: opts.fileName,
        ...(opts.repoId !== undefined ? { repoId: opts.repoId } : {}),
        ...(opts.quantization !== undefined ? { quantization: opts.quantization } : {}),
        source: opts.source,
        downloadId,
      });
      await refreshHubState();
    } catch (err) {
      if (isDownloadCancelledError(err)) {
        setHubNotice(t.discover.downloadStates.cancelled);
      } else {
        setHubError(extractErrorMessage(err));
      }
    } finally {
      setDownloadsById((prev) => {
        const next = { ...prev };
        delete next[downloadId];
        return next;
      });
    }
  }

  async function handleCancelDownload(downloadId: string): Promise<void> {
    setHubError(null);
    try {
      await rpc.cancelDownload({ downloadId });
      setDownloadsById((prev) => {
        const next = { ...prev };
        delete next[downloadId];
        return next;
      });
      setHubNotice(t.discover.downloadStates.cancelled);
    } catch (err) {
      setHubError(extractErrorMessage(err));
    }
  }

  async function handleSearchHf(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (offlineMode) {
      setHubError(t.discover.offlineBlocked);
      return;
    }
    setHubBusy(true);
    setHubError(null);
    try {
      const res = await rpc.searchHf({ query: hfQuery.trim(), limit: 20 });
      const results = Array.isArray(res) ? res.filter(isHfModelResult) : [];
      setHfResults(results);
      setHfSearched(true);

      const estimates: Record<string, RamEstimate> = {};
      await Promise.allSettled(
        results.map(async (item) => {
          const key = `${item.repoId}/${item.fileName}`;
          try {
            const est = await rpc.estimateRam({
              ggufBytes: item.sizeBytes,
              ctxTokens: routing.contextTokenBudget,
            });
            estimates[key] = isRamEstimate(est)
              ? est
              : estimateRamFallback(item.sizeBytes, routing.contextTokenBudget, hardware);
          } catch {
            estimates[key] = estimateRamFallback(
              item.sizeBytes,
              routing.contextTokenBudget,
              hardware,
            );
          }
        }),
      );
      if (mountedRef.current) {
        setHfEstimates(estimates);
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleDiscoverExternal(lanHostsOverride?: string[]): Promise<void> {
    setDiscoveringExternal(true);
    setHubError(null);
    try {
      const hosts = lanHostsOverride ?? routing.lanHosts;
      const res = await rpc.discoverProviders({ lanHosts: hosts });
      if (mountedRef.current && Array.isArray(res)) {
        setDiscoveredProviders(res.filter(isExternalProviderDiscovery));
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      if (mountedRef.current) {
        setDiscoveringExternal(false);
      }
    }
  }

  async function handleAddLanHost(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = lanUrlInput.trim();
    if (!trimmed) return;
    setHubBusy(true);
    setHubError(null);
    try {
      const nextHosts = Array.from(new Set([...routing.lanHosts, trimmed]));
      const updated = await rpc.setRouterConfig({ lanHosts: nextHosts });
      if (isModelRoutingConfig(updated)) {
        setRouting(updated);
        setLanUrlInput("");
        await handleDiscoverExternal(updated.lanHosts);
      } else {
        setLanUrlInput("");
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleRemoveLanHost(hostUrl: string): Promise<void> {
    setHubBusy(true);
    setHubError(null);
    try {
      const nextHosts = routing.lanHosts.filter((h) => h !== hostUrl);
      const updated = await rpc.setRouterConfig({ lanHosts: nextHosts });
      if (isModelRoutingConfig(updated)) {
        setRouting(updated);
        await handleDiscoverExternal(updated.lanHosts);
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  function applyCloudPreset(kind: CloudProviderKind): void {
    const preset = CLOUD_PROVIDER_PRESETS[kind];
    setCloudPreset(kind);
    setCloudKind(kind);
    setCloudId(preset.id);
    setCloudDisplayName(preset.displayName);
    setCloudBaseUrl(preset.baseUrl);
    setCloudDefaultModel(preset.defaultModel);
    setCloudApiKey("");
  }

  function populateCloudFormFromProvider(prov: CloudProviderConfig): void {
    setCloudPreset(prov.provider);
    setCloudKind(prov.provider);
    setCloudId(prov.id);
    setCloudDisplayName(prov.displayName);
    setCloudBaseUrl(prov.baseUrl);
    setCloudDefaultModel(prov.defaultModel);
    setCloudPromptCache(prov.promptCacheEnabled);
    setCloudEnabled(prov.enabled);
    setCloudApiKey("");
  }

  async function handleSaveCloudProvider(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setHubBusy(true);
    setHubError(null);
    setHubNotice(null);
    try {
      const trimmedKey = cloudApiKey.trim();
      const saved = await rpc.saveProvider({
        id: cloudId.trim(),
        provider: cloudKind,
        displayName: cloudDisplayName.trim(),
        baseUrl: cloudBaseUrl.trim(),
        defaultModel: cloudDefaultModel.trim(),
        ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
        promptCacheEnabled: cloudPromptCache,
        enabled: cloudEnabled,
      });
      // Immediately clear raw API key from React component memory
      setCloudApiKey("");
      if (isCloudProviderConfig(saved)) {
        setCloudProviders((prev) => {
          const idx = prev.findIndex((p) => p.id === saved.id);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = saved;
            return copy;
          }
          return [...prev, saved];
        });
      }
      await refreshTokenBudgetPreview(cloudPromptCache);
      setHubNotice(`${saved.displayName} (${saved.defaultModel})`);
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleTestProvider(provider: CloudProviderConfig): Promise<void> {
    if (offlineMode && !isLoopbackHttpUrl(provider.baseUrl)) {
      setHubError(t.offlineBannerDesc);
      return;
    }
    setHubBusy(true);
    setHubError(null);
    try {
      const res = await rpc.testProvider({ id: provider.id });
      setProviderTestResults((prev) => ({
        ...prev,
        [provider.id]: res,
      }));
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleDeleteProviderKey(id: string, removeConfig: boolean): Promise<void> {
    setHubBusy(true);
    setHubError(null);
    try {
      await rpc.deleteProviderKey({ id, removeConfig });
      await refreshHubState();
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  async function handleSaveRouterConfig(patchOverride?: {
    chatModel?: string | null;
    agentModel?: string | null;
    fimModel?: string | null;
  }): Promise<void> {
    setHubBusy(true);
    setHubError(null);
    setHubNotice(null);
    try {
      const nextChat =
        patchOverride?.chatModel !== undefined
          ? patchOverride.chatModel
          : chatModelInput.trim() || null;
      const nextAgent =
        patchOverride?.agentModel !== undefined
          ? patchOverride.agentModel
          : agentModelInput.trim() || null;
      const nextFim =
        patchOverride?.fimModel !== undefined
          ? patchOverride.fimModel
          : fimModelInput.trim() || null;

      const updated = await rpc.setRouterConfig({
        chatModel: nextChat,
        agentModel: nextAgent,
        fimModel: nextFim,
        contextTokenBudget: ctxBudgetInput,
        autoUnloadMinutes: autoUnloadInput,
        chatLightMode: chatLightInput,
      });
      if (isModelRoutingConfig(updated)) {
        routerDirtyRef.current = false;
        setRouting(updated);
        setChatModelInput(updated.chatModel ?? "");
        setAgentModelInput(updated.agentModel ?? "");
        setFimModelInput(updated.fimModel ?? "");
        setCtxBudgetInput(updated.contextTokenBudget);
        setAutoUnloadInput(updated.autoUnloadMinutes);
        setChatLightInput(updated.chatLightMode);
        await computeAndCacheEstimates(localModels, catalog, updated.contextTokenBudget);
        setHubNotice(t.router.saveRouterBtn);
      }
    } catch (err) {
      setHubError(extractErrorMessage(err));
    } finally {
      setHubBusy(false);
    }
  }

  const recommendedLocalModel = useMemo(
    () => pickRecommendedLocalModel(catalog, hardware?.activeProfile ?? "eco"),
    [catalog, hardware?.activeProfile],
  );

  async function handleOneClickQuickSetup(): Promise<void> {
    if (offlineMode || hubBusy) return;
    setHubBusy(true);
    setHubError(null);
    setHubNotice(null);
    try {
      if (!runtimeStatus.installed) {
        setQuickSetupPhase("runtime");
        const recRt = runtimeCatalog.find((e) => e.recommended) ?? runtimeCatalog[0];
        if (!recRt) {
          throw new Error("No verified llama-server runtime available for this platform.");
        }
        const rtDlId = `mh-rt-${Date.now()}`;
        setQuickSetupDownloadId(rtDlId);
        const rtStatus = await rpc.installRuntime({
          url: recRt.downloadUrl,
          expectedSha256: recRt.sha256,
          backend: recRt.backend,
          version: recRt.version,
          fileName: recRt.fileName,
          downloadId: rtDlId,
        });
        if (isLlamaRuntimeStatus(rtStatus)) {
          setRuntimeStatus(rtStatus);
        }
      }

      if (localModels.length === 0) {
        if (!recommendedLocalModel) {
          throw new Error("No curated coding model available in catalog.");
        }
        setQuickSetupPhase("model");
        const modelDlId = `mh-model-${Date.now()}`;
        setQuickSetupDownloadId(modelDlId);
        const downloaded = await rpc.downloadModel({
          catalogId: recommendedLocalModel.id,
          fileName: recommendedLocalModel.fileName,
          source: "catalog",
          downloadId: modelDlId,
        });
        setQuickSetupDownloadId(null);
        setQuickSetupPhase("loading");
        await rpc.loadModel({ id: downloaded.id });
      } else if (activeModel.state === "unloaded" && localModels[0]) {
        setQuickSetupPhase("loading");
        await rpc.loadModel({ id: localModels[0].id });
      }

      setQuickSetupPhase("done");
      setHubNotice(t.quickSetup.readyNotice);
      await refreshHubState();
    } catch (err) {
      if (isDownloadCancelledError(err)) {
        setHubNotice(t.discover.downloadStates.cancelled);
      } else {
        setHubError(extractErrorMessage(err));
      }
      setQuickSetupPhase("idle");
    } finally {
      setQuickSetupDownloadId(null);
      setHubBusy(false);
    }
  }

  const activeDownloads = Object.values(downloadsById);
  const existingEditingProvider = cloudProviders.find((p) => p.id === cloudId.trim());

  return (
    <div className="gaolda-settings-panel gaolda-mh-root">
      <header className="gaolda-settings-header">
        <div>
          <h1 className="gaolda-settings-title">{t.title}</h1>
          <p className="gaolda-settings-subtitle">{t.subtitle}</p>
        </div>
        <div className="gaolda-actions">
          <button
            type="button"
            className="gaolda-btn"
            onClick={() => void onRefreshHardware()}
            disabled={busy || hubBusy}
          >
            {t.refreshHardware}
          </button>
          <button type="button" className="gaolda-btn" onClick={onOpenPerformance}>
            {t.openPerformanceBtn}
          </button>
        </div>
      </header>

      {offlineMode && (
        <output className="gaolda-banner-warn">
          <strong>{t.offlineBannerTitle}</strong>
          <span>{t.offlineBannerDesc}</span>
        </output>
      )}

      {hubError && (
        <div className="gaolda-banner-error" role="alert">
          {hubError}
        </div>
      )}

      {hubNotice && <output className="gaolda-banner-ok">{hubNotice}</output>}

      {/* Hardware Readiness + Active Inference Telemetry Strip */}
      <div className="gaolda-mh-telemetry-grid">
        <div className="gaolda-mh-card">
          <div className="gaolda-mh-card-head">
            <h2 className="gaolda-section-heading">{t.readinessHeading}</h2>
          </div>
          {hardware ? (
            <dl className="gaolda-mh-kv-grid">
              <div className="gaolda-mh-kv-item">
                <dt>{t.systemRam}</dt>
                <dd>
                  {Math.max(1, Math.round(hardware.totalRamMb / 1024))} GB ({hardware.totalRamMb}{" "}
                  MiB)
                </dd>
              </div>
              <div className="gaolda-mh-kv-item">
                <dt>{t.freeRam}</dt>
                <dd>{hardware.freeRamMb} MiB</dd>
              </div>
              <div className="gaolda-mh-kv-item">
                <dt>{t.gpuBackend}</dt>
                <dd>{hardware.gpuBackend}</dd>
              </div>
              <div className="gaolda-mh-kv-item">
                <dt>{t.activeProfile}</dt>
                <dd>{hardware.activeProfile}</dd>
              </div>
              <div className="gaolda-mh-kv-item">
                <dt>{t.ideBudget}</dt>
                <dd>
                  {hardware.ramCapsMb.appTarget} / {hardware.ramCapsMb.ideTarget} MiB
                </dd>
              </div>
            </dl>
          ) : (
            <p className="gaolda-setting-desc">{messages.settings.rendimiento.probingNotice}</p>
          )}
        </div>

        <div className="gaolda-mh-card">
          <div className="gaolda-mh-card-head">
            <h2 className="gaolda-section-heading">{t.activeModel.heading}</h2>
            <span
              className={`gaolda-badge ${activeModel.state === "ready" ? "gaolda-badge--ok" : ""}`}
            >
              {t.activeModel.states[activeModel.state]}
            </span>
          </div>
          {activeModel.state !== "unloaded" && activeModel.modelId ? (
            <div className="gaolda-mh-active-body">
              <dl className="gaolda-mh-kv-grid">
                <div className="gaolda-mh-kv-item">
                  <dt>{t.activeModel.modelLabel}</dt>
                  <dd>{activeModel.modelName ?? activeModel.modelId}</dd>
                </div>
                <div className="gaolda-mh-kv-item">
                  <dt>{t.activeModel.portLabel}</dt>
                  <dd>{activeModel.port ? `127.0.0.1:${activeModel.port}` : "—"}</dd>
                </div>
                <div className="gaolda-mh-kv-item">
                  <dt>{t.activeModel.ctxLabel}</dt>
                  <dd>{activeModel.ctxSize ?? "—"}</dd>
                </div>
                <div className="gaolda-mh-kv-item">
                  <dt>{t.activeModel.ramLabel}</dt>
                  <dd>
                    {activeModel.estimatedRamMb !== null
                      ? `${Math.round(activeModel.estimatedRamMb)} MiB`
                      : "—"}
                  </dd>
                </div>
                <div className="gaolda-mh-kv-item">
                  <dt>{t.activeModel.speedLabel}</dt>
                  <dd>
                    {activeModel.tokensPerSec !== null
                      ? `${activeModel.tokensPerSec.toFixed(1)} tok/s`
                      : "—"}
                  </dd>
                </div>
              </dl>
              <div className="gaolda-actions">
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--danger"
                  disabled={hubBusy}
                  onClick={() => void handleUnloadModel()}
                >
                  {t.activeModel.unloadBtn}
                </button>
              </div>
            </div>
          ) : (
            <p className="gaolda-setting-desc">{t.activeModel.noActiveModel}</p>
          )}
        </div>
      </div>

      {/* 4 Sub-Tabs */}
      <div className="gaolda-mh-subtabs" role="tablist" aria-label={t.tabs.tablistLabel}>
        {(
          [
            { id: "local", label: t.tabs.local },
            { id: "discover", label: t.tabs.discover },
            { id: "external", label: t.tabs.external },
            { id: "cloud", label: t.tabs.cloud },
          ] as const
        ).map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`gaolda-mh-subtab ${selected ? "gaolda-mh-subtab--active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab 1: Local GGUF & Runtime + USB Import */}
      {activeTab === "local" && (
        <div className="gaolda-mh-tab-panel">
          {(!runtimeStatus.installed || localModels.length === 0) && (
            <div
              className="gaolda-mh-card gaolda-zero-config-card"
              data-testid="model-hub-quick-setup"
            >
              <div className="gaolda-mh-card-head">
                <div>
                  <h2 className="gaolda-section-heading">{t.quickSetup.title}</h2>
                  <p className="gaolda-setting-desc">
                    {offlineMode ? t.quickSetup.offlineHint : t.quickSetup.desc}
                  </p>
                </div>
                {recommendedLocalModel && (
                  <span className="gaolda-badge gaolda-badge--ok">
                    {t.quickSetup.recommendedBadge}: {recommendedLocalModel.name} (
                    {formatBytes(recommendedLocalModel.sizeBytes)})
                  </span>
                )}
              </div>
              {quickSetupPhase !== "idle" && quickSetupPhase !== "done" && (
                <output className="gaolda-setting-desc">
                  {quickSetupPhase === "runtime"
                    ? t.quickSetup.installingRuntime
                    : quickSetupPhase === "model"
                      ? t.quickSetup.downloadingModel
                      : t.quickSetup.loadingModel}
                </output>
              )}
              <div className="gaolda-actions">
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--primary"
                  disabled={offlineMode || hubBusy}
                  onClick={() => void handleOneClickQuickSetup()}
                >
                  {t.quickSetup.installBtn}
                </button>
                {quickSetupDownloadId && (
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--danger"
                    onClick={() => void handleCancelDownload(quickSetupDownloadId)}
                  >
                    {t.quickSetup.cancelBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="gaolda-btn"
                  disabled={hubBusy}
                  onClick={() => setActiveTab("cloud")}
                >
                  {t.quickSetup.cloudBtn}
                </button>
              </div>
            </div>
          )}

          {pendingRedConfirm && (
            <div
              className="gaolda-confirm-dialog"
              role="alertdialog"
              aria-labelledby="gaolda-red-confirm-title"
            >
              <h3 id="gaolda-red-confirm-title" className="gaolda-section-heading">
                {t.localModels.redConfirmTitle}
              </h3>
              <p className="gaolda-setting-desc">{t.localModels.redConfirmDesc}</p>
              <p className="gaolda-mono-inline">
                {pendingRedConfirm.model.name} ·{" "}
                {Math.round(pendingRedConfirm.estimate.estimatedRamMb)} MiB /{" "}
                {Math.round(pendingRedConfirm.estimate.freeRamMb)} MiB (
                {Math.round(pendingRedConfirm.estimate.ratio * 100)}%)
              </p>
              <div className="gaolda-actions">
                <button
                  type="button"
                  className="gaolda-btn"
                  disabled={hubBusy}
                  onClick={() => setPendingRedConfirm(null)}
                >
                  {t.localModels.redConfirmCancel}
                </button>
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--danger"
                  disabled={hubBusy}
                  onClick={() => void handleLoadModel(pendingRedConfirm.model, true)}
                >
                  {t.localModels.redConfirmProceed}
                </button>
              </div>
            </div>
          )}

          {/* Local GGUF Models */}
          <div className="gaolda-mh-section">
            <h2 className="gaolda-section-heading">{t.localModels.heading}</h2>
            {localModels.length === 0 ? (
              <p className="gaolda-setting-desc">{t.localModels.empty}</p>
            ) : (
              <div className="gaolda-mh-grid">
                {localModels.map((model) => {
                  const est =
                    ramEstimates[model.id] ??
                    estimateRamFallback(model.sizeBytes, routing.contextTokenBudget, hardware);
                  const isLoaded =
                    activeModel.modelId === model.id && activeModel.state !== "unloaded";

                  return (
                    <article
                      key={model.id}
                      data-testid={`gaolda-local-model-${model.id}`}
                      className={`gaolda-mh-card ${isLoaded ? "gaolda-mh-card--active" : ""}`}
                    >
                      <div className="gaolda-mh-card-head">
                        <strong className="gaolda-mh-card-title">{model.name}</strong>
                        <span className="gaolda-badge">{model.quantization}</span>
                      </div>
                      <p className="gaolda-mono-inline">{model.fileName}</p>
                      <div className="gaolda-mh-meta-row">
                        <span className="gaolda-badge">
                          {t.localModels.sourceLabels[model.source]}
                        </span>
                        <span className="gaolda-badge">{formatBytes(model.sizeBytes)}</span>
                        <span className="gaolda-mono-inline">
                          {t.localModels.shaPrefix} {model.sha256.slice(0, 10)}
                        </span>
                      </div>
                      <RamFitBadge estimate={est} t={t} />
                      <div className="gaolda-actions">
                        {isLoaded ? (
                          <>
                            <span className="gaolda-status-ok">{t.localModels.loadedBadge}</span>
                            <button
                              type="button"
                              className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                              disabled={hubBusy}
                              onClick={() => void handleUnloadModel()}
                            >
                              {t.localModels.unloadBtn}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                            disabled={hubBusy}
                            onClick={() => void handleLoadModel(model, false)}
                          >
                            {t.localModels.loadBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                          disabled={hubBusy}
                          onClick={() => void handleRemoveModel(model.id)}
                        >
                          {t.localModels.deleteBtn}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* 100% Offline USB Import (.gguf) */}
          <form className="gaolda-mh-card" onSubmit={(e) => void handleImportGguf(e)}>
            <div className="gaolda-mh-card-head">
              <div>
                <h2 className="gaolda-section-heading">{t.usbImport.heading}</h2>
                <p className="gaolda-setting-desc">{t.usbImport.desc}</p>
              </div>
              {pickFile && (
                <button
                  type="button"
                  className="gaolda-btn"
                  disabled={hubBusy}
                  onClick={() => void handleBrowseGguf()}
                >
                  {t.usbImport.browseBtn}
                </button>
              )}
            </div>

            <div className="gaolda-mh-form-grid">
              <div className="gaolda-field">
                <label htmlFor="gaolda-usb-gguf-path">{t.usbImport.pathLabel}</label>
                <input
                  id="gaolda-usb-gguf-path"
                  type="text"
                  className="gaolda-input"
                  placeholder={t.usbImport.pathPlaceholder}
                  value={usbPath}
                  onChange={(e) => setUsbPath(e.target.value)}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-usb-gguf-name">{t.usbImport.displayNameLabel}</label>
                <input
                  id="gaolda-usb-gguf-name"
                  type="text"
                  className="gaolda-input"
                  placeholder={t.usbImport.displayNamePlaceholder}
                  value={usbDisplayName}
                  onChange={(e) => setUsbDisplayName(e.target.value)}
                />
              </div>
            </div>

            <div className="gaolda-mh-form-footer">
              <label className="gaolda-check-row">
                <input
                  type="checkbox"
                  checked={usbCopyToManaged}
                  onChange={(e) => setUsbCopyToManaged(e.target.checked)}
                />
                <span>{t.usbImport.copyLabel}</span>
              </label>
              <button type="submit" className="gaolda-btn gaolda-btn--primary" disabled={hubBusy}>
                {t.usbImport.importBtn}
              </button>
            </div>
          </form>

          {/* llama-server Runtime Section */}
          <div className="gaolda-mh-card">
            <div className="gaolda-mh-card-head">
              <h2 className="gaolda-section-heading">{t.runtime.heading}</h2>
              <span className={`gaolda-badge ${runtimeStatus.installed ? "gaolda-badge--ok" : ""}`}>
                {runtimeStatus.installed ? t.runtime.installed : t.runtime.notInstalled}
              </span>
            </div>
            <dl className="gaolda-mh-kv-grid">
              <div className="gaolda-mh-kv-item">
                <dt>{t.runtime.backendLabel}</dt>
                <dd>{runtimeStatus.backend}</dd>
              </div>
              <div className="gaolda-mh-kv-item">
                <dt>{t.runtime.versionLabel}</dt>
                <dd>{runtimeStatus.version ?? "—"}</dd>
              </div>
              <div className="gaolda-mh-kv-item">
                <dt>{t.runtime.binaryPathLabel}</dt>
                <dd>{runtimeStatus.binaryPath ?? "—"}</dd>
              </div>
            </dl>

            <form className="gaolda-mh-subform" onSubmit={(e) => void handleImportRuntime(e)}>
              <div className="gaolda-mh-form-grid">
                <div className="gaolda-field">
                  <label htmlFor="gaolda-runtime-path">{t.runtime.importPathLabel}</label>
                  <input
                    id="gaolda-runtime-path"
                    type="text"
                    className="gaolda-input"
                    placeholder={t.runtime.importPathPlaceholder}
                    value={runtimePath}
                    onChange={(e) => setRuntimePath(e.target.value)}
                  />
                </div>
                <div className="gaolda-field">
                  <label htmlFor="gaolda-runtime-backend">{t.runtime.backendLabel}</label>
                  <select
                    id="gaolda-runtime-backend"
                    className="gaolda-select"
                    value={runtimeBackend}
                    onChange={(e) => setRuntimeBackend(e.target.value as GpuBackend)}
                  >
                    <option value="metal">metal</option>
                    <option value="cuda">cuda</option>
                    <option value="vulkan">vulkan</option>
                    <option value="cpu">cpu</option>
                  </select>
                </div>
              </div>
              <div className="gaolda-actions">
                {pickFile && (
                  <button
                    type="button"
                    className="gaolda-btn"
                    disabled={hubBusy}
                    onClick={() => void handleBrowseRuntime()}
                  >
                    {t.runtime.browseBinaryBtn}
                  </button>
                )}
                <button type="submit" className="gaolda-btn gaolda-btn--primary" disabled={hubBusy}>
                  {t.runtime.importBinaryBtn}
                </button>
              </div>
            </form>

            {runtimeCatalog.length > 0 && (
              <div className="gaolda-mh-subform" data-testid="runtime-one-click-box">
                <div className="gaolda-mh-form-grid">
                  <div className="gaolda-field">
                    <label htmlFor="gaolda-runtime-catalog-select">
                      {t.runtime.heading} (1-Click)
                    </label>
                    <select
                      id="gaolda-runtime-catalog-select"
                      className="gaolda-select"
                      value={selectedRuntimeId}
                      disabled={offlineMode || hubBusy}
                      onChange={(e) => setSelectedRuntimeId(e.target.value)}
                    >
                      {runtimeCatalog.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.recommended ? "★ " : ""}
                          {entry.label} ({entry.version})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary"
                    disabled={hubBusy || offlineMode || !selectedRuntimeId}
                    onClick={() => {
                      const entry = runtimeCatalog.find((e) => e.id === selectedRuntimeId);
                      if (!entry) return;
                      const downloadId =
                        globalThis.crypto?.randomUUID?.() ??
                        `rt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
                      setDownloadsById((prev) => ({
                        ...prev,
                        [downloadId]: {
                          downloadId,
                          target: "runtime",
                          fileName: entry.fileName,
                          receivedBytes: 0,
                          totalBytes: null,
                          percent: null,
                          state: "downloading",
                          error: null,
                        },
                      }));
                      setHubBusy(true);
                      setHubError(null);
                      setHubNotice(null);
                      void rpc
                        .installRuntime({
                          url: entry.downloadUrl,
                          expectedSha256: entry.sha256,
                          backend: entry.backend,
                          version: entry.version,
                          fileName: entry.fileName,
                          downloadId,
                        })
                        .then((installed) => {
                          if (!mountedRef.current) return;
                          if (isLlamaRuntimeStatus(installed)) {
                            setRuntimeStatus(installed);
                          }
                          setHubNotice(`${entry.label} (${entry.version})`);
                        })
                        .catch((err) => {
                          if (!mountedRef.current) return;
                          if (isDownloadCancelledError(err)) {
                            setHubNotice(t.discover.downloadStates.cancelled);
                          } else {
                            setHubError(extractErrorMessage(err));
                          }
                        })
                        .finally(() => {
                          if (!mountedRef.current) return;
                          setDownloadsById((prev) => {
                            const next = { ...prev };
                            delete next[downloadId];
                            return next;
                          });
                          setHubBusy(false);
                        });
                    }}
                  >
                    {t.runtime.installBtn} (1-Click)
                  </button>
                </div>
              </div>
            )}

            <form className="gaolda-mh-subform" onSubmit={(e) => void handleInstallRuntime(e)}>
              <div className="gaolda-mh-form-grid">
                <div className="gaolda-field">
                  <label htmlFor="gaolda-runtime-url">{t.runtime.installUrlLabel}</label>
                  <input
                    id="gaolda-runtime-url"
                    type="url"
                    className="gaolda-input"
                    placeholder={t.runtime.installUrlPlaceholder}
                    value={runtimeUrl}
                    disabled={offlineMode}
                    onChange={(e) => setRuntimeUrl(e.target.value)}
                  />
                </div>
                <div className="gaolda-field">
                  <label htmlFor="gaolda-runtime-sha">{t.runtime.installShaLabel}</label>
                  <input
                    id="gaolda-runtime-sha"
                    type="text"
                    className="gaolda-input"
                    value={runtimeSha}
                    disabled={offlineMode}
                    onChange={(e) => setRuntimeSha(e.target.value)}
                  />
                </div>
              </div>
              <div className="gaolda-actions">
                <button
                  type="submit"
                  className="gaolda-btn"
                  disabled={hubBusy || offlineMode || runtimeUrl.trim().length === 0}
                >
                  {t.runtime.installBtn}
                </button>
                {offlineMode && (
                  <span className="gaolda-status-warn">{t.runtime.offlineInstallHint}</span>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sub-Tab 2: Discover (Catalog & Hugging Face) */}
      {activeTab === "discover" && (
        <div className="gaolda-mh-tab-panel">
          {activeDownloads.length > 0 && (
            <div className="gaolda-mh-section">
              <h2 className="gaolda-section-heading">{t.discover.downloadsHeading}</h2>
              <div className="gaolda-mh-stack">
                {activeDownloads.map((dl) => {
                  const pct =
                    dl.percent !== null
                      ? Math.round(dl.percent)
                      : dl.totalBytes && dl.totalBytes > 0
                        ? Math.round((dl.receivedBytes / dl.totalBytes) * 100)
                        : 0;
                  return (
                    <div key={dl.downloadId} className="gaolda-mh-card">
                      <div className="gaolda-mh-card-head">
                        <strong className="gaolda-mono-inline">{dl.fileName}</strong>
                        <span className="gaolda-badge">
                          {t.discover.downloadStates[dl.state]} · {pct}%
                        </span>
                      </div>
                      <progress
                        className="gaolda-progress-bar"
                        value={pct}
                        max={100}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                      />
                      <div className="gaolda-mh-form-footer">
                        <span className="gaolda-mono-inline">
                          {formatBytes(dl.receivedBytes)}
                          {dl.totalBytes !== null ? ` / ${formatBytes(dl.totalBytes)}` : ""}
                        </span>
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                          onClick={() => void handleCancelDownload(dl.downloadId)}
                        >
                          {t.discover.cancelDownloadBtn}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Hugging Face Search */}
          <div className="gaolda-mh-card">
            <h2 className="gaolda-section-heading">{t.discover.hfHeading}</h2>
            <form className="gaolda-mh-search-row" onSubmit={(e) => void handleSearchHf(e)}>
              <label htmlFor="gaolda-hf-search" className="gaolda-sr-only">
                {t.discover.hfSearchLabel}
              </label>
              <input
                id="gaolda-hf-search"
                type="search"
                className="gaolda-input gaolda-mh-search-input"
                placeholder={t.discover.hfPlaceholder}
                value={hfQuery}
                disabled={offlineMode}
                onChange={(e) => setHfQuery(e.target.value)}
              />
              <button
                type="submit"
                className="gaolda-btn gaolda-btn--primary"
                disabled={hubBusy || offlineMode}
              >
                {t.discover.hfSearchBtn}
              </button>
            </form>

            {offlineMode ? (
              <p className="gaolda-status-warn">{t.discover.offlineBlocked}</p>
            ) : hfSearched && hfResults.length === 0 ? (
              <p className="gaolda-setting-desc">{t.discover.hfNoResults}</p>
            ) : hfResults.length === 0 ? (
              <p className="gaolda-setting-desc">{t.discover.hfEmpty}</p>
            ) : (
              <div className="gaolda-mh-grid">
                {hfResults.map((item) => {
                  const key = `${item.repoId}/${item.fileName}`;
                  const est =
                    hfEstimates[key] ??
                    estimateRamFallback(item.sizeBytes, routing.contextTokenBudget, hardware);
                  return (
                    <article key={key} className="gaolda-mh-card">
                      <div className="gaolda-mh-card-head">
                        <strong className="gaolda-mh-card-title">{item.fileName}</strong>
                        <span className="gaolda-badge">{item.quantization}</span>
                      </div>
                      <p className="gaolda-mono-inline">{item.repoId}</p>
                      <div className="gaolda-mh-meta-row">
                        <span className="gaolda-badge">{formatBytes(item.sizeBytes)}</span>
                        <span className="gaolda-badge">↓ {item.downloads}</span>
                        <span className="gaolda-badge">★ {item.likes}</span>
                      </div>
                      <RamFitBadge estimate={est} t={t} />
                      <div className="gaolda-actions">
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                          disabled={hubBusy || offlineMode}
                          onClick={() =>
                            void handleDownloadCatalogOrHf({
                              url: item.downloadUrl,
                              fileName: item.fileName,
                              sizeBytes: item.sizeBytes,
                              repoId: item.repoId,
                              quantization: item.quantization,
                              source: "huggingface",
                            })
                          }
                        >
                          {t.discover.downloadBtn}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Curated Catalog */}
          <div className="gaolda-mh-section">
            <h2 className="gaolda-section-heading">{t.discover.catalogHeading}</h2>
            {catalog.length === 0 ? (
              <p className="gaolda-setting-desc">{t.discover.catalogEmpty}</p>
            ) : (
              <div className="gaolda-mh-grid">
                {catalog.map((entry) => {
                  const est =
                    ramEstimates[`catalog:${entry.id}`] ??
                    estimateRamFallback(entry.sizeBytes, routing.contextTokenBudget, hardware);
                  const alreadyInstalled =
                    installedKeys.has(entry.id) || installedKeys.has(entry.sha256);

                  return (
                    <article key={entry.id} className="gaolda-mh-card">
                      <div className="gaolda-mh-card-head">
                        <strong className="gaolda-mh-card-title">{entry.name}</strong>
                        <span className="gaolda-badge">{entry.parameterLabel}</span>
                      </div>
                      <p className="gaolda-setting-desc">{entry.description}</p>
                      <div className="gaolda-mh-meta-row">
                        <span className="gaolda-badge">{entry.quantization}</span>
                        <span className="gaolda-badge">{entry.minProfile}</span>
                        <span className="gaolda-badge">{formatBytes(entry.sizeBytes)}</span>
                        {entry.supportsFim && (
                          <span className="gaolda-badge">{t.discover.fimBadge}</span>
                        )}
                      </div>
                      <RamFitBadge estimate={est} t={t} />
                      <div className="gaolda-actions">
                        {alreadyInstalled ? (
                          <span className="gaolda-status-ok">{t.discover.installedBadge}</span>
                        ) : (
                          <button
                            type="button"
                            className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                            disabled={hubBusy || offlineMode}
                            onClick={() =>
                              void handleDownloadCatalogOrHf({
                                catalogId: entry.id,
                                fileName: entry.fileName,
                                sizeBytes: entry.sizeBytes,
                                repoId: entry.repoId,
                                quantization: entry.quantization,
                                source: "catalog",
                              })
                            }
                          >
                            {t.discover.downloadBtn}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Tab 3: External Local & LAN (Ollama & LM Studio) */}
      {activeTab === "external" && (
        <div className="gaolda-mh-tab-panel">
          <div className="gaolda-mh-card">
            <div className="gaolda-mh-card-head">
              <div>
                <h2 className="gaolda-section-heading">{t.external.heading}</h2>
                <p className="gaolda-setting-desc">{t.external.desc}</p>
              </div>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--primary"
                disabled={discoveringExternal}
                onClick={() => void handleDiscoverExternal()}
              >
                {discoveringExternal ? t.external.discovering : t.external.discoverBtn}
              </button>
            </div>

            <form className="gaolda-mh-search-row" onSubmit={(e) => void handleAddLanHost(e)}>
              <label htmlFor="gaolda-lan-url" className="gaolda-sr-only">
                {t.external.lanLabel}
              </label>
              <input
                id="gaolda-lan-url"
                type="url"
                className="gaolda-input gaolda-mh-search-input"
                placeholder={t.external.lanPlaceholder}
                value={lanUrlInput}
                onChange={(e) => setLanUrlInput(e.target.value)}
              />
              <button type="submit" className="gaolda-btn" disabled={hubBusy}>
                {t.external.addLanBtn}
              </button>
            </form>

            <div className="gaolda-mh-section">
              <h3 className="gaolda-pane-heading">{t.external.lanHeading}</h3>
              {routing.lanHosts.length === 0 ? (
                <p className="gaolda-setting-desc">{t.external.lanEmpty}</p>
              ) : (
                <div className="gaolda-mh-chip-list">
                  {routing.lanHosts.map((host) => (
                    <div key={host} className="gaolda-mh-lan-chip">
                      <span className="gaolda-mono-inline">{host}</span>
                      <button
                        type="button"
                        className="gaolda-btn-ghost gaolda-btn-ghost--danger"
                        disabled={hubBusy}
                        onClick={() => void handleRemoveLanHost(host)}
                      >
                        {t.external.removeLanBtn}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {discoveredProviders.length > 0 && (
            <div className="gaolda-mh-grid">
              {discoveredProviders.map((prov) => (
                <article key={prov.id} className="gaolda-mh-card">
                  <div className="gaolda-mh-card-head">
                    <strong>
                      {prov.kind === "ollama" ? "Ollama" : "LM Studio"} ({prov.scope})
                    </strong>
                    <span className={`gaolda-badge ${prov.reachable ? "gaolda-badge--ok" : ""}`}>
                      {prov.reachable
                        ? `${t.external.reachable}${prov.latencyMs !== null ? ` · ${prov.latencyMs} ms` : ""}`
                        : t.external.unreachable}
                    </span>
                  </div>
                  <p className="gaolda-mono-inline">{prov.baseUrl}</p>
                  {prov.models.length === 0 ? (
                    <p className="gaolda-setting-desc">{t.external.noModels}</p>
                  ) : (
                    <div className="gaolda-mh-stack">
                      <span className="gaolda-pane-heading">{t.external.modelsAvailable}</span>
                      {prov.models.map((modelTag) => (
                        <div key={modelTag} className="gaolda-mh-ext-model-row">
                          <span className="gaolda-mono-inline">{modelTag}</span>
                          <div className="gaolda-actions">
                            <button
                              type="button"
                              className="gaolda-btn gaolda-btn--compact"
                              disabled={hubBusy}
                              onClick={() =>
                                void handleSaveRouterConfig({
                                  chatModel: `${prov.id}:${modelTag}`,
                                })
                              }
                            >
                              {t.external.useForChat}
                            </button>
                            <button
                              type="button"
                              className="gaolda-btn gaolda-btn--compact"
                              disabled={hubBusy}
                              onClick={() =>
                                void handleSaveRouterConfig({
                                  agentModel: `${prov.id}:${modelTag}`,
                                })
                              }
                            >
                              {t.external.useForAgent}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 4: Cloud APIs (OS Keychain) + Prompt Cache & Token Budget */}
      {activeTab === "cloud" && (
        <div className="gaolda-mh-tab-panel">
          <form className="gaolda-mh-card" onSubmit={(e) => void handleSaveCloudProvider(e)}>
            <div>
              <h2 className="gaolda-section-heading">{t.cloud.heading}</h2>
              <p className="gaolda-setting-desc">{t.cloud.desc}</p>
            </div>

            <div className="gaolda-mh-form-grid">
              <div className="gaolda-field">
                <label htmlFor="gaolda-cloud-preset">{t.cloud.presetLabel}</label>
                <select
                  id="gaolda-cloud-preset"
                  className="gaolda-select"
                  value={cloudPreset}
                  onChange={(e) => applyCloudPreset(e.target.value as CloudProviderKind)}
                >
                  <option value="anthropic">Anthropic</option>
                  <option value="openai">OpenAI</option>
                  <option value="deepseek">DeepSeek</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-cloud-id">{t.cloud.idLabel}</label>
                <input
                  id="gaolda-cloud-id"
                  type="text"
                  className="gaolda-input"
                  value={cloudId}
                  onChange={(e) => setCloudId(e.target.value)}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-cloud-name">{t.cloud.displayNameLabel}</label>
                <input
                  id="gaolda-cloud-name"
                  type="text"
                  className="gaolda-input"
                  value={cloudDisplayName}
                  onChange={(e) => setCloudDisplayName(e.target.value)}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-cloud-baseurl">{t.cloud.baseUrlLabel}</label>
                <input
                  id="gaolda-cloud-baseurl"
                  type="url"
                  className="gaolda-input"
                  value={cloudBaseUrl}
                  onChange={(e) => setCloudBaseUrl(e.target.value)}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-cloud-model">{t.cloud.defaultModelLabel}</label>
                <input
                  id="gaolda-cloud-model"
                  type="text"
                  className="gaolda-input"
                  value={cloudDefaultModel}
                  onChange={(e) => setCloudDefaultModel(e.target.value)}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-cloud-apikey">{t.cloud.apiKeyLabel}</label>
                <input
                  id="gaolda-cloud-apikey"
                  type="password"
                  autoComplete="off"
                  className="gaolda-input"
                  placeholder={
                    existingEditingProvider?.hasApiKey
                      ? t.cloud.apiKeyStoredPlaceholder
                      : t.cloud.apiKeyPlaceholder
                  }
                  value={cloudApiKey}
                  onChange={(e) => setCloudApiKey(e.target.value)}
                />
              </div>
            </div>

            <div className="gaolda-mh-form-footer">
              <div className="gaolda-actions">
                <label className="gaolda-check-row">
                  <input
                    type="checkbox"
                    checked={cloudPromptCache}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setCloudPromptCache(next);
                      void refreshTokenBudgetPreview(next);
                    }}
                  />
                  <span>{t.cloud.promptCacheLabel}</span>
                </label>
                <label className="gaolda-check-row">
                  <input
                    type="checkbox"
                    checked={cloudEnabled}
                    onChange={(e) => setCloudEnabled(e.target.checked)}
                  />
                  <span>{t.cloud.enabledLabel}</span>
                </label>
              </div>

              <button type="submit" className="gaolda-btn gaolda-btn--primary" disabled={hubBusy}>
                {t.cloud.saveBtn}
              </button>
            </div>
          </form>

          {/* Configured Cloud Providers List */}
          <div className="gaolda-mh-section">
            <h3 className="gaolda-section-heading">{t.cloud.listHeading}</h3>
            {cloudProviders.length === 0 ? (
              <p className="gaolda-setting-desc">{t.cloud.emptyList}</p>
            ) : (
              <div className="gaolda-mh-grid">
                {cloudProviders.map((prov) => {
                  const testRes = providerTestResults[prov.id];
                  const isBlockedOffline = offlineMode && !isLoopbackHttpUrl(prov.baseUrl);
                  return (
                    <article key={prov.id} className="gaolda-mh-card">
                      <div className="gaolda-mh-card-head">
                        <strong className="gaolda-mh-card-title">{prov.displayName}</strong>
                        <span className="gaolda-badge">{prov.provider}</span>
                      </div>
                      <p className="gaolda-mono-inline">{prov.baseUrl}</p>
                      <p className="gaolda-mono-inline">{prov.defaultModel}</p>
                      <div className="gaolda-mh-meta-row">
                        <span
                          className={`gaolda-badge ${prov.hasApiKey ? "gaolda-badge--ok" : ""}`}
                        >
                          {prov.hasApiKey
                            ? `${t.cloud.keyStoredBadge} (${prov.keyHint ?? "••••"})`
                            : t.cloud.noKeyBadge}
                        </span>
                        {prov.promptCacheEnabled && (
                          <span className="gaolda-badge">Prompt Cache</span>
                        )}
                      </div>
                      {testRes && (
                        <p className={testRes.ok ? "gaolda-status-ok" : "gaolda-status-warn"}>
                          {testRes.ok
                            ? `${t.cloud.testSuccess} · ${testRes.latencyMs ?? 0} ms`
                            : `${t.cloud.testFailed}: ${testRes.error ?? ""}`}
                        </p>
                      )}
                      <div className="gaolda-actions">
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact"
                          disabled={hubBusy}
                          onClick={() => populateCloudFormFromProvider(prov)}
                        >
                          {t.cloud.editBtn}
                        </button>
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact"
                          disabled={hubBusy || isBlockedOffline}
                          onClick={() => void handleTestProvider(prov)}
                        >
                          {t.cloud.testBtn}
                        </button>
                        {prov.hasApiKey && (
                          <button
                            type="button"
                            className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                            disabled={hubBusy}
                            onClick={() => void handleDeleteProviderKey(prov.id, false)}
                          >
                            {t.cloud.deleteKeyBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                          disabled={hubBusy}
                          onClick={() => void handleDeleteProviderKey(prov.id, true)}
                        >
                          {t.cloud.removeProviderBtn}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Hybrid Router & Token Budget */}
          <div className="gaolda-mh-card">
            <div>
              <h2 className="gaolda-section-heading">{t.router.heading}</h2>
              <p className="gaolda-setting-desc">{t.router.desc}</p>
            </div>

            <datalist id="gaolda-route-suggestions">
              {routeSuggestions.map((opt) => (
                <option key={opt} value={opt} />
              ))}
            </datalist>

            <div className="gaolda-mh-form-grid">
              <div className="gaolda-field">
                <label htmlFor="gaolda-router-chat">{t.router.chatModelLabel}</label>
                <input
                  id="gaolda-router-chat"
                  type="text"
                  list="gaolda-route-suggestions"
                  className="gaolda-input"
                  placeholder={t.router.autoPlaceholder}
                  value={chatModelInput}
                  onChange={(e) => {
                    routerDirtyRef.current = true;
                    setChatModelInput(e.target.value);
                  }}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-router-agent">{t.router.agentModelLabel}</label>
                <input
                  id="gaolda-router-agent"
                  type="text"
                  list="gaolda-route-suggestions"
                  className="gaolda-input"
                  placeholder={t.router.autoPlaceholder}
                  value={agentModelInput}
                  onChange={(e) => {
                    routerDirtyRef.current = true;
                    setAgentModelInput(e.target.value);
                  }}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-router-fim">{t.router.fimModelLabel}</label>
                <input
                  id="gaolda-router-fim"
                  type="text"
                  list="gaolda-route-suggestions"
                  className="gaolda-input"
                  placeholder={t.router.autoPlaceholder}
                  value={fimModelInput}
                  onChange={(e) => {
                    routerDirtyRef.current = true;
                    setFimModelInput(e.target.value);
                  }}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-router-ctx">{t.router.ctxBudgetLabel}</label>
                <select
                  id="gaolda-router-ctx"
                  className="gaolda-select"
                  value={ctxBudgetInput}
                  onChange={(e) => {
                    routerDirtyRef.current = true;
                    setCtxBudgetInput(Number.parseInt(e.target.value, 10));
                  }}
                >
                  <option value={2048}>2048</option>
                  <option value={4096}>4096</option>
                  <option value={8192}>8192</option>
                  <option value={16384}>16384</option>
                  <option value={32768}>32768</option>
                  <option value={65536}>65536</option>
                </select>
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-router-unload">{t.router.autoUnloadLabel}</label>
                <input
                  id="gaolda-router-unload"
                  type="number"
                  min={0}
                  max={1440}
                  className="gaolda-input"
                  title={t.router.autoUnloadHint}
                  value={autoUnloadInput}
                  onChange={(e) => {
                    const n = Number.parseInt(e.target.value, 10);
                    if (Number.isInteger(n) && n >= 0 && n <= 1440) {
                      routerDirtyRef.current = true;
                      setAutoUnloadInput(n);
                    }
                  }}
                />
              </div>
            </div>

            <div className="gaolda-setting-row">
              <div className="gaolda-setting-meta">
                <span className="gaolda-setting-label">{t.router.chatLightModeLabel}</span>
                <p className="gaolda-setting-desc">{t.router.chatLightModeDesc}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label={t.router.chatLightModeLabel}
                aria-checked={chatLightInput}
                className={`gaolda-switch-btn ${chatLightInput ? "gaolda-switch-btn--on" : ""}`}
                onClick={() => {
                  routerDirtyRef.current = true;
                  setChatLightInput((prev) => !prev);
                }}
              >
                {chatLightInput
                  ? messages.settings.editor.enabledText
                  : messages.settings.editor.disabledText}
              </button>
            </div>

            <div className="gaolda-actions">
              <button
                type="button"
                className="gaolda-btn gaolda-btn--primary"
                disabled={hubBusy}
                onClick={() => void handleSaveRouterConfig()}
              >
                {t.router.saveRouterBtn}
              </button>
            </div>

            {/* Live Chat Ligero vs Agente Token Budget Comparison */}
            <div className="gaolda-mh-section">
              <h3 className="gaolda-pane-heading">{t.router.budgetCompareHeading}</h3>
              <div className="gaolda-mh-grid">
                <div className="gaolda-mh-budget-card">
                  <strong>{t.router.chatLightCardTitle}</strong>
                  <dl className="gaolda-kv-table">
                    <dt>{t.router.systemTokensLabel}</dt>
                    <dd>{chatTokenEstimate.systemTokens}</dd>
                    <dt>{t.router.toolTokensLabel}</dt>
                    <dd>{chatTokenEstimate.toolSchemaTokens}</dd>
                    <dt>{t.router.totalInputLabel}</dt>
                    <dd>{chatTokenEstimate.estimatedInputTokens}</dd>
                    <dt>{t.router.cacheSavingsLabel}</dt>
                    <dd>{chatTokenEstimate.estimatedCacheSavingsPct}%</dd>
                  </dl>
                </div>
                <div className="gaolda-mh-budget-card">
                  <strong>{t.router.agentCardTitle}</strong>
                  <dl className="gaolda-kv-table">
                    <dt>{t.router.systemTokensLabel}</dt>
                    <dd>{agentTokenEstimate.systemTokens}</dd>
                    <dt>{t.router.toolTokensLabel}</dt>
                    <dd>{agentTokenEstimate.toolSchemaTokens}</dd>
                    <dt>{t.router.totalInputLabel}</dt>
                    <dd>{agentTokenEstimate.estimatedInputTokens}</dd>
                    <dt>{t.router.cacheSavingsLabel}</dt>
                    <dd>{agentTokenEstimate.estimatedCacheSavingsPct}%</dd>
                  </dl>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
