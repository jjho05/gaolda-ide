export {
  CURATED_GGUF_CATALOG,
  type SearchHuggingFaceGgufOptions,
  inferQuantizationFromFilename,
  searchHuggingFaceGguf,
} from "./catalog.js";
export {
  type DownloadVerifiedFileOptions,
  type DownloadVerifiedFileResult,
  downloadVerifiedFile,
} from "./downloader.js";
export {
  ChecksumMismatchError,
  DownloadCancelledError,
  InsufficientDiskSpaceError,
  InvalidGgufError,
  InvalidProviderUrlError,
  KeychainUnavailableError,
  LlamaRuntimeNotInstalledError,
  LlamaServerLoadAbortedError,
  ModelRouteNotFoundError,
  OfflineModeError,
  OversizeModelError,
} from "./errors.js";
export {
  type BuildDshProviderRoutesResult,
  CURATED_CLOUD_MODELS,
  type DshProviderModelEntry,
  type DshProviderRoute,
  type DshWireApi,
  type EstimateTurnTokensOptions,
  HybridModelRouter,
  type HybridModelRouterOptions,
  type ModelRouteSource,
  type ModelRoutingRole,
  type ResolvedModelRoute,
  buildProviderTestModelsUrl,
  computeLocalDefaultMaxTokens,
  normalizeProviderBaseUrl,
  toSafeApiKeyEnvName,
} from "./hybrid-router.js";
export {
  type KeychainExecFile,
  type KeychainExecFileOptions,
  type KeychainExecFileResult,
  type KeychainFallbackOption,
  KeychainSecretStore,
  type KeychainSecretStoreOptions,
  maskApiKey,
} from "./keychain-store.js";
export {
  LlamaServerController,
  type LlamaServerControllerOptions,
  type LlamaServerProcess,
  type LoadLlamaModelOptions,
  type SpawnLlamaServerOptions,
  buildLlamaServerArgs,
  buildWindowsTaskkillArgs,
  findRuntimeBinaryInDir,
  resolveGpuLayers,
} from "./llama-server-controller.js";
export {
  type ExtractRuntimeArchiveOptions,
  type ExtractRuntimeArchiveResult,
  type RuntimeArchiveKind,
  RuntimeArchiveError,
  detectRuntimeArchiveKind,
  extractRuntimeArchive,
  isSupportedRuntimeArchiveName,
  locateExtractedRuntimeBinary,
} from "./runtime-archive.js";
export {
  DEFAULT_DISCOVERY_TIMEOUT_MS,
  DEFAULT_LM_STUDIO_BASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  type DiscoverExternalProvidersOptions,
  discoverExternalProviders,
  isLikelyVisionModelName,
  isLoopbackUrl,
  normalizeValidatedBaseUrl,
  resolveDefaultOllamaBaseUrl,
  validateProviderBaseUrl,
} from "./provider-discovery.js";
export {
  DEFAULT_KV_BYTES_PER_TOKEN,
  type EstimateModelRamOptions,
  GGUF_OVERHEAD_MULTIPLIER,
  estimateModelRam,
  kvCacheBytes,
  resolveDefaultCtxForProfile,
} from "./ram-budget.js";
export {
  type ImportLocalGgufOptions,
  type ImportLocalLlamaRuntimeOptions,
  importLocalGguf,
  importLocalLlamaRuntime,
  verifyGgufMagicHeader,
} from "./usb-importer.js";
