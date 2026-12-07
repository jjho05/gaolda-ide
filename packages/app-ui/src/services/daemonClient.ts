import type {
  ActiveLocalModelState,
  ActiveLocalModelStatus,
  AgentHostStatus,
  BrowserCandidate,
  BrowserConsoleEntry,
  BrowserDomSnapshot,
  BrowserNetworkEntry,
  BrowserPreviewStatus,
  BrowserScreenshot,
  BusMessage,
  CatalogModelEntry,
  CliAvailability,
  CliSession,
  CliTurnCard,
  CloudProviderConfig,
  CloudProviderKind,
  CloudProviderSaveParams,
  ComposerPlan,
  DownloadProgressEvent,
  DownloadState,
  DownloadTarget,
  EditorSettings,
  EditorSettingsPatch,
  ExternalProviderDiscovery,
  ExternalProviderKind,
  ExternalProviderScope,
  FimResponse,
  GpuBackend,
  HardwareSnapshot,
  HfModelResult,
  IdeHostStatus,
  IdeMode,
  InlineEditProposal,
  InstalledVsix,
  LlamaRuntimeStatus,
  LocalModelEntry,
  LocalModelSource,
  Locale,
  McpImportResult,
  McpServerConfig,
  McpToolInfo,
  ModelRoutingConfig,
  ModelRoutingConfigPatch,
  OnboardingDiscoverResult,
  OnboardingImportResult,
  Project,
  ProjectFilesResult,
  RamEstimate,
  RamFitStatus,
  ResolvedContextItem,
  ResourceProfile,
  RpcMethod,
  RuntimeCatalogEntry,
  SkillEntry,
  SpecDispatchResult,
  SpecGraphSnapshot,
  SpecReadNodeResult,
  StartupMode,
  ThemeId,
  TrustGrantState,
  TurnTokenEstimate,
  UiPreferences,
  UiPreferencesPatch,
  WorktreeDiffSummary,
  WorktreeEntry,
  WorktreeTestResult,
} from "@gaolda/contracts";

export type {
  ActiveLocalModelState,
  ActiveLocalModelStatus,
  AgentHostStatus,
  CatalogModelEntry,
  CloudProviderConfig,
  CloudProviderKind,
  CloudProviderSaveParams,
  DownloadProgressEvent,
  DownloadState,
  DownloadTarget,
  EditorSettings,
  EditorSettingsPatch,
  ExternalProviderDiscovery,
  ExternalProviderKind,
  ExternalProviderScope,
  GpuBackend,
  HardwareSnapshot,
  HfModelResult,
  IdeHostStatus,
  IdeMode,
  LlamaRuntimeStatus,
  LocalModelEntry,
  LocalModelSource,
  Locale,
  ModelRoutingConfig,
  ModelRoutingConfigPatch,
  OnboardingDiscoverResult,
  OnboardingImportResult,
  Project,
  RamEstimate,
  RamFitStatus,
  ResourceProfile,
  RpcMethod,
  StartupMode,
  ThemeId,
  TurnTokenEstimate,
  UiPreferences,
  UiPreferencesPatch,
};

export interface DaemonConnection {
  pid: number;
  host: string;
  port: number;
  token: string;
  started_at?: string;
  protocol_version?: string;
  startedAt?: string;
  protocolVersion?: string;
}

export interface DaemonEvent {
  method: string;
  params?: unknown;
}

export interface DaemonClient {
  call(method: RpcMethod | string, params?: Record<string, unknown>): Promise<unknown>;
  onEvent(listener: (event: DaemonEvent) => void): () => void;
  /**
   * Stops background polling and WebSocket auto-reconnect so the desktop updater can
   * shut down `gaolda-daemon` cleanly without the UI spawning a replacement mid-update.
   */
  suspendForUpdate?: () => void;
}

export interface RpcMethodResultMap {
  "daemon.status": unknown;
  "daemon.shutdown": { ok: boolean };
  "hardware.snapshot": HardwareSnapshot;
  "hardware.setProfile": HardwareSnapshot;
  "projects.list": Project[];
  "projects.register": Project;
  "projects.remove": { removed: boolean };
  "projects.listFiles": ProjectFilesResult;
  "ide.status": IdeHostStatus;
  "ide.ensure": IdeHostStatus;
  "ide.hibernate": IdeHostStatus;
  "agent.status": AgentHostStatus;
  "agent.ensure": AgentHostStatus;
  "agent.hibernate": AgentHostStatus;
  "agent.clearSessions": { cleared: boolean; agentStatus: AgentHostStatus };
  "settings.get": UiPreferences;
  "settings.set": UiPreferences;
  "editorSettings.get": EditorSettings;
  "editorSettings.set": EditorSettings;
  "models.catalog": CatalogModelEntry[];
  "models.searchHf": HfModelResult[];
  "models.list": LocalModelEntry[];
  "models.estimateRam": RamEstimate;
  "models.download": LocalModelEntry;
  "models.cancelDownload": { cancelled: boolean };
  "models.importLocal": LocalModelEntry;
  "models.remove": { removed: boolean };
  "models.runtimeStatus": LlamaRuntimeStatus;
  "models.runtimeCatalog": RuntimeCatalogEntry[];
  "models.installRuntime": LlamaRuntimeStatus;
  "models.importRuntime": LlamaRuntimeStatus;
  "models.load": ActiveLocalModelStatus;
  "models.unload": ActiveLocalModelStatus;
  "models.activeStatus": ActiveLocalModelStatus;
  "providers.discover": ExternalProviderDiscovery[];
  "providers.list": CloudProviderConfig[];
  "providers.save": CloudProviderConfig;
  "providers.deleteKey": { deleted: boolean };
  "providers.test": { ok: boolean; latencyMs: number | null; error: string | null };
  "router.getConfig": ModelRoutingConfig;
  "router.setConfig": ModelRoutingConfig;
  "router.estimateTurnTokens": TurnTokenEstimate;
  "trust.status": TrustGrantState;
  "trust.grant": TrustGrantState;
  "trust.revoke": TrustGrantState;
  "worktrees.list": WorktreeEntry[];
  "worktrees.create": WorktreeEntry;
  "worktrees.diff": WorktreeDiffSummary;
  "worktrees.runTests": WorktreeTestResult;
  "worktrees.merge": {
    merged: boolean;
    strategy: string;
    commitSha: string;
    worktree: WorktreeEntry | null;
  };
  "worktrees.discard": { discarded: boolean; worktree: WorktreeEntry | null };
  "worktrees.promoteToIde": { worktree: WorktreeEntry | null; ideStatus: IdeHostStatus };
  "mcp.list": McpServerConfig[];
  "mcp.save": McpServerConfig;
  "mcp.remove": { removed: boolean };
  "mcp.importConfigs": McpImportResult;
  "mcp.listTools": { serverId: string; tools: McpToolInfo[] };
  "mcp.callTool": { serverId: string; toolName: string; content: unknown[]; isError: boolean };
  "skills.list": SkillEntry[];
  "clis.discover": CliAvailability[];
  "clis.sessions": CliSession[];
  "clis.start": CliSession;
  "clis.sendInput": { ok: boolean };
  "clis.resize": { ok: boolean };
  "clis.stop": { stopped: boolean; session: CliSession | null };
  "clis.logs": { session: CliSession | null; turns: CliTurnCard[]; rawLog: string };
  "bus.publish": BusMessage;
  "bus.list": BusMessage[];
  "cursor.fim": FimResponse;
  "cursor.resolveContext": ResolvedContextItem[];
  "cursor.inlineEdit": InlineEditProposal;
  "cursor.applyInlineEdit": { appliedCount: number; newHash: string; updatedContent: string };
  "cursor.composer": ComposerPlan;
  "cursor.applyComposerChange": { applied: boolean; newHash: string | null };
  "cursor.setEditorContext": {
    filePath: string | null;
    startLine: number | null;
    endLine: number | null;
    selectedText: string | null;
    updatedAt: string;
  };
  "cursor.getEditorContext": {
    filePath: string | null;
    startLine: number | null;
    endLine: number | null;
    selectedText: string | null;
    updatedAt: string | null;
  };
  "extensions.listVsix": InstalledVsix[];
  "extensions.installVsix": InstalledVsix;
  "extensions.removeVsix": { removed: boolean };
  "onboarding.discover": OnboardingDiscoverResult;
  "onboarding.import": OnboardingImportResult;
  "specs.load": SpecGraphSnapshot;
  "specs.readNode": SpecReadNodeResult;
  "specs.create": SpecGraphSnapshot;
  "specs.updateNode": SpecGraphSnapshot;
  "specs.setMode": SpecGraphSnapshot;
  "specs.dispatchReady": SpecDispatchResult;
  "browser.discover": BrowserCandidate[];
  "browser.status": BrowserPreviewStatus;
  "browser.launch": BrowserPreviewStatus;
  "browser.navigate": BrowserPreviewStatus;
  "browser.screenshot": BrowserScreenshot;
  "browser.console": BrowserConsoleEntry[];
  "browser.network": BrowserNetworkEntry[];
  "browser.domSnapshot": BrowserDomSnapshot;
  "browser.detectPorts": number[];
  "browser.stop": BrowserPreviewStatus;
}

export class DaemonRpcClientError extends Error {
  readonly code: number | undefined;
  readonly httpStatus: number | undefined;
  readonly data: unknown;

  constructor(
    message: string,
    opts: { code?: number; httpStatus?: number; data?: unknown; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "DaemonRpcClientError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.data = opts.data;
  }
}

export interface WebSocketLike {
  readyState: number;
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  removeEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructorLike = new (
  url: string,
  protocols?: string | string[],
) => WebSocketLike;

export interface CreateDaemonClientOptions {
  invokeImpl?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  fetchImpl?: typeof fetch;
  webSocketImpl?: WebSocketConstructorLike;
  enableWebSocket?: boolean;
  pollIntervalMs?: number;
  enablePolling?: boolean;
  wsReconnectBaseDelayMs?: number;
  wsReconnectMaxDelayMs?: number;
}

export interface NativeFileFilter {
  name: string;
  extensions: string[];
}

export interface PickNativeFileOptions {
  title?: string;
  filters?: NativeFileFilter[];
}

const WS_RPC_SUBPROTOCOL = "gaolda-rpc.v1";
const WS_BEARER_SUBPROTOCOL_PREFIX = "gaolda-bearer.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const win = window as unknown as Record<string, unknown>;
  return (
    (typeof win.__TAURI_INTERNALS__ === "object" && win.__TAURI_INTERNALS__ !== null) ||
    (typeof win.__TAURI__ === "object" && win.__TAURI__ !== null)
  );
}

async function defaultTauriInvoke<T = unknown>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export async function pickNativeFolder(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await defaultTauriInvoke<string | null>("pick_folder_dialog");
  return typeof selected === "string" && selected.trim().length > 0 ? selected : null;
}

export async function pickNativeFile(opts: PickNativeFileOptions = {}): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await defaultTauriInvoke<string | null>("pick_file_dialog", {
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    ...(opts.filters !== undefined ? { filters: opts.filters } : {}),
  });
  return typeof selected === "string" && selected.trim().length > 0 ? selected : null;
}

export async function openExternalUrl(rawUrl: string): Promise<boolean> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" &&
    parsed.protocol !== "http:" &&
    parsed.protocol !== "mailto:"
  ) {
    return false;
  }
  const normalized = parsed.toString();
  if (isTauriRuntime()) {
    try {
      await defaultTauriInvoke<void>("open_external_url", { url: normalized });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof window !== "undefined") {
    window.open(normalized, "_blank", "noopener,noreferrer");
    return true;
  }
  return false;
}

function validateDaemonConnection(raw: unknown): DaemonConnection {
  if (!isRecord(raw)) {
    throw new DaemonRpcClientError("Invalid daemon connection payload from IPC");
  }
  const host = typeof raw.host === "string" ? raw.host.trim() : "";
  const port = typeof raw.port === "number" ? raw.port : Number.NaN;
  const pid = typeof raw.pid === "number" ? raw.pid : 1;
  const token = typeof raw.token === "string" ? raw.token : "";

  if (!isLoopbackHost(host)) {
    throw new DaemonRpcClientError(`Refusing non-loopback daemon host "${host || "<empty>"}"`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DaemonRpcClientError(`Invalid daemon port "${String(raw.port)}"`);
  }
  if (token.trim().length === 0) {
    throw new DaemonRpcClientError("Missing daemon bearer token from IPC");
  }

  return {
    pid,
    host,
    port,
    token,
    ...(typeof raw.started_at === "string" ? { started_at: raw.started_at } : {}),
    ...(typeof raw.protocol_version === "string" ? { protocol_version: raw.protocol_version } : {}),
    ...(typeof raw.startedAt === "string" ? { startedAt: raw.startedAt } : {}),
    ...(typeof raw.protocolVersion === "string" ? { protocolVersion: raw.protocolVersion } : {}),
  };
}

export function createDaemonClient(opts: CreateDaemonClientOptions = {}): DaemonClient {
  const invokeImpl = opts.invokeImpl ?? defaultTauriInvoke;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const pollIntervalMs = opts.pollIntervalMs ?? 2000;
  const enablePolling = opts.enablePolling ?? true;
  const wsConstructor: WebSocketConstructorLike | null =
    opts.webSocketImpl ??
    (opts.enableWebSocket && typeof globalThis.WebSocket === "function"
      ? (globalThis.WebSocket as unknown as WebSocketConstructorLike)
      : null);
  const wsReconnectBaseDelayMs = Math.max(0, opts.wsReconnectBaseDelayMs ?? 500);
  const wsReconnectMaxDelayMs = Math.max(
    wsReconnectBaseDelayMs,
    opts.wsReconnectMaxDelayMs ?? 10_000,
  );

  let cachedConnPromise: Promise<DaemonConnection> | null = null;
  let activeConn: DaemonConnection | null = null;
  let activeRefreshPromise: Promise<DaemonConnection> | null = null;
  let nextId = 1;
  const listeners = new Set<(event: DaemonEvent) => void>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let activeWs: WebSocketLike | null = null;
  let disposeActiveWs: (() => void) | null = null;
  let wsConnecting = false;
  let wsOpen = false;
  let wsClosedIntentional = false;
  let suspendedForUpdate = false;
  let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let wsReconnectAttempts = 0;
  let wsForceRefreshNext = false;
  let lastIdeStatusJson = "";
  let lastAgentStatusJson = "";
  let lastModelStatusJson = "";
  let latestIdeMutationSeq = 0;
  let latestAgentMutationSeq = 0;
  let latestModelMutationSeq = 0;

  async function resolveConnection(forceRefresh = false): Promise<DaemonConnection> {
    if (forceRefresh) {
      if (activeRefreshPromise) {
        return activeRefreshPromise;
      }
      cachedConnPromise = null;
    }
    if (!cachedConnPromise) {
      const pending = invokeImpl("get_daemon_connection")
        .then(validateDaemonConnection)
        .then((conn) => {
          activeConn = conn;
          return conn;
        });
      cachedConnPromise = pending;
      if (forceRefresh) {
        activeRefreshPromise = pending;
      }
      try {
        return await pending;
      } catch (err) {
        if (cachedConnPromise === pending) {
          cachedConnPromise = null;
        }
        throw err;
      } finally {
        if (activeRefreshPromise === pending) {
          activeRefreshPromise = null;
        }
      }
    }
    return cachedConnPromise;
  }

  async function refreshConnectionAfterFailure(
    failedConn: DaemonConnection,
  ): Promise<DaemonConnection> {
    if (
      activeConn &&
      (activeConn.port !== failedConn.port || activeConn.token !== failedConn.token)
    ) {
      return activeConn;
    }
    return resolveConnection(true);
  }

  function emitEvent(event: DaemonEvent): void {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  function formatWsHost(host: string): string {
    return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  }

  function clearWsReconnectTimer(): void {
    if (wsReconnectTimer !== null) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
  }

  function scheduleWsReconnect(forceRefresh: boolean): void {
    if (!wsConstructor || wsClosedIntentional || suspendedForUpdate || listeners.size === 0) {
      return;
    }
    if (forceRefresh) {
      wsForceRefreshNext = true;
      cachedConnPromise = null;
    }
    if (wsReconnectTimer !== null || activeWs || wsConnecting) {
      return;
    }
    const delayMs = Math.min(
      wsReconnectMaxDelayMs,
      wsReconnectBaseDelayMs * 2 ** Math.min(wsReconnectAttempts, 10),
    );
    wsReconnectAttempts += 1;
    wsReconnectTimer = setTimeout(() => {
      wsReconnectTimer = null;
      if (!wsClosedIntentional && listeners.size > 0) {
        ensureWebSocket();
      }
    }, delayMs);
  }

  async function connectWebSocket(): Promise<void> {
    if (!wsConstructor || listeners.size === 0 || activeWs || wsConnecting) {
      return;
    }
    wsConnecting = true;
    let needsReconnect = false;
    try {
      const forceRefresh = wsForceRefreshNext;
      wsForceRefreshNext = false;
      if (forceRefresh) {
        cachedConnPromise = null;
      }
      const conn = await resolveConnection(forceRefresh);
      if (wsClosedIntentional || listeners.size === 0) {
        return;
      }

      const socket = new wsConstructor(`ws://${formatWsHost(conn.host)}:${conn.port}/ws`, [
        WS_RPC_SUBPROTOCOL,
        `${WS_BEARER_SUBPROTOCOL_PREFIX}${conn.token}`,
      ]);
      activeWs = socket;

      let disposed = false;
      let openedAtMs: number | null = null;
      const WS_MIN_UPTIME_MS = 2_000;

      const onOpen = () => {
        openedAtMs = Date.now();
        wsOpen = true;
        // WebSocket push stream is live — pause redundant HTTP polling until disconnect
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      };

      const onMessage = (ev: { data?: unknown }) => {
        if (disposed || typeof ev.data !== "string") {
          return;
        }
        try {
          const parsed: unknown = JSON.parse(ev.data);
          if (isRecord(parsed) && typeof parsed.method === "string") {
            emitEvent({
              method: parsed.method,
              ...(parsed.params !== undefined ? { params: parsed.params } : {}),
            });
          }
        } catch {
          // Ignore malformed event payloads
        }
      };

      const detachListeners = () => {
        socket.removeEventListener("open", onOpen);
        socket.removeEventListener("message", onMessage);
        socket.removeEventListener("close", onUnexpectedDisconnect);
        socket.removeEventListener("error", onUnexpectedDisconnect);
      };

      const onUnexpectedDisconnect = () => {
        if (disposed) {
          return;
        }
        disposed = true;
        detachListeners();
        if (disposeActiveWs === dispose) {
          disposeActiveWs = null;
        }
        if (activeWs === socket) {
          activeWs = null;
        }
        wsOpen = false;
        if (openedAtMs !== null && Date.now() - openedAtMs >= WS_MIN_UPTIME_MS) {
          wsReconnectAttempts = 0;
        }
        if (!wsClosedIntentional && listeners.size > 0) {
          ensurePollLoop();
          scheduleWsReconnect(true);
        }
      };

      const dispose = () => {
        if (disposed) {
          return;
        }
        disposed = true;
        detachListeners();
        if (disposeActiveWs === dispose) {
          disposeActiveWs = null;
        }
        if (activeWs === socket) {
          activeWs = null;
        }
        wsOpen = false;
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
      };

      disposeActiveWs = dispose;
      wsConnecting = false;

      socket.addEventListener("open", onOpen);
      socket.addEventListener("message", onMessage);
      socket.addEventListener("close", onUnexpectedDisconnect);
      socket.addEventListener("error", onUnexpectedDisconnect);
    } catch {
      if (!wsClosedIntentional && listeners.size > 0) {
        needsReconnect = true;
      }
    } finally {
      wsConnecting = false;
      if (!wsClosedIntentional && listeners.size > 0 && !activeWs) {
        if (needsReconnect) {
          scheduleWsReconnect(true);
        }
      }
    }
  }

  function ensureWebSocket(): void {
    if (!wsConstructor || suspendedForUpdate || listeners.size === 0) {
      return;
    }
    // Reset intentional-close flag and clear queued backoff BEFORE wsConnecting/activeWs guard
    // so rapid React StrictMode unsubscribe -> resubscribe cycles never abort an in-flight handshake.
    wsClosedIntentional = false;
    clearWsReconnectTimer();
    if (activeWs || wsConnecting) {
      return;
    }
    void connectWebSocket();
  }

  function closeWebSocketIfIdle(): void {
    if (listeners.size > 0) {
      return;
    }
    wsClosedIntentional = true;
    wsReconnectAttempts = 0;
    wsForceRefreshNext = false;
    clearWsReconnectTimer();
    if (disposeActiveWs) {
      disposeActiveWs();
      return;
    }
    if (activeWs) {
      try {
        activeWs.close();
      } catch {
        // ignore close errors
      }
      activeWs = null;
    }
  }

  function ensurePollLoop(): void {
    if (
      !enablePolling ||
      suspendedForUpdate ||
      wsOpen ||
      pollTimer !== null ||
      listeners.size === 0
    ) {
      return;
    }
    pollTimer = setInterval(() => {
      if (suspendedForUpdate) {
        return;
      }
      const idePollSeq = latestIdeMutationSeq;
      void call("ide.status", {})
        .then((status) => {
          const serialized = JSON.stringify(status) ?? "";
          if (idePollSeq === latestIdeMutationSeq && serialized !== lastIdeStatusJson) {
            lastIdeStatusJson = serialized;
            emitEvent({ method: "ide.status", params: status });
          }
        })
        .catch(() => {
          // Ignore transient polling failures
        });

      const agentPollSeq = latestAgentMutationSeq;
      void call("agent.status", {})
        .then((status) => {
          if (!isRecord(status) || typeof status.state !== "string") {
            return;
          }
          const serialized = JSON.stringify(status) ?? "";
          if (agentPollSeq === latestAgentMutationSeq && serialized !== lastAgentStatusJson) {
            lastAgentStatusJson = serialized;
            emitEvent({ method: "agent.status", params: status });
          }
        })
        .catch(() => {
          // Ignore transient polling failures
        });

      const modelPollSeq = latestModelMutationSeq;
      void call("models.activeStatus", {})
        .then((status) => {
          if (!isRecord(status) || typeof status.state !== "string" || !("modelId" in status)) {
            return;
          }
          const serialized = JSON.stringify(status) ?? "";
          if (modelPollSeq === latestModelMutationSeq && serialized !== lastModelStatusJson) {
            lastModelStatusJson = serialized;
            emitEvent({ method: "models.status", params: status });
          }
        })
        .catch(() => {
          // Ignore transient polling failures
        });
    }, pollIntervalMs);
  }

  function stopPollLoopIfIdle(): void {
    if (listeners.size === 0 && pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function postRpc(
    conn: DaemonConnection,
    method: string,
    params: Record<string, unknown>,
  ): Promise<Response> {
    const endpoint = `http://${formatWsHost(conn.host)}:${conn.port}/rpc`;
    return fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${conn.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextId++,
        method,
        params,
      }),
    });
  }

  async function call(
    method: RpcMethod | string,
    params: Record<string, unknown> = {},
  ): Promise<unknown> {
    const isIdeMutation = method === "ide.ensure" || method === "ide.hibernate";
    const isAgentMutation = method === "agent.ensure" || method === "agent.hibernate";
    const isModelMutation = method === "models.load" || method === "models.unload";
    const callIdeSeq = isIdeMutation ? ++latestIdeMutationSeq : latestIdeMutationSeq;
    const callAgentSeq = isAgentMutation ? ++latestAgentMutationSeq : latestAgentMutationSeq;
    const callModelSeq = isModelMutation ? ++latestModelMutationSeq : latestModelMutationSeq;
    let conn = await resolveConnection(false);
    let response: Response;

    try {
      response = await postRpc(conn, method, params);
    } catch (err) {
      // Daemon may have restarted on a new ephemeral port; coalesce concurrent refreshes once
      conn = await refreshConnectionAfterFailure(conn);
      try {
        response = await postRpc(conn, method, params);
      } catch (retryErr) {
        throw new DaemonRpcClientError(
          `Failed to reach gaolda-daemon: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
          { cause: retryErr ?? err },
        );
      }
    }

    if (response.status === 401) {
      cachedConnPromise = null;
      conn = await resolveConnection(true);
      response = await postRpc(conn, method, params);
    }

    if (!response.ok) {
      const text = await response.text().catch(() => response.statusText);
      throw new DaemonRpcClientError(`Daemon HTTP ${response.status}: ${text}`, {
        httpStatus: response.status,
      });
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      throw new DaemonRpcClientError("Daemon returned malformed JSON-RPC response");
    }

    if ("error" in payload && isRecord(payload.error)) {
      const msg =
        typeof payload.error.message === "string"
          ? payload.error.message
          : "JSON-RPC error from gaolda-daemon";
      const code = typeof payload.error.code === "number" ? payload.error.code : undefined;
      throw new DaemonRpcClientError(msg, {
        ...(code !== undefined ? { code } : {}),
        ...(payload.error.data !== undefined ? { data: payload.error.data } : {}),
      });
    }

    const result = payload.result;
    if (isIdeMutation && callIdeSeq === latestIdeMutationSeq) {
      lastIdeStatusJson = JSON.stringify(result) ?? "";
      emitEvent({ method: "ide.status", params: result });
    }
    if (isAgentMutation && callAgentSeq === latestAgentMutationSeq) {
      lastAgentStatusJson = JSON.stringify(result) ?? "";
      emitEvent({ method: "agent.status", params: result });
    }
    if (isModelMutation && callModelSeq === latestModelMutationSeq) {
      lastModelStatusJson = JSON.stringify(result) ?? "";
      emitEvent({ method: "models.status", params: result });
    }
    return result;
  }

  function onEvent(listener: (event: DaemonEvent) => void): () => void {
    listeners.add(listener);
    ensureWebSocket();
    ensurePollLoop();
    return () => {
      listeners.delete(listener);
      closeWebSocketIfIdle();
      stopPollLoopIfIdle();
    };
  }

  function suspendForUpdate(): void {
    suspendedForUpdate = true;
    wsClosedIntentional = true;
    clearWsReconnectTimer();
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (disposeActiveWs) {
      disposeActiveWs();
    } else if (activeWs) {
      try {
        activeWs.close();
      } catch {
        // ignore close errors
      }
      activeWs = null;
    }
  }

  return { call, onEvent, suspendForUpdate };
}

export async function callTypedRpc<M extends RpcMethod>(
  client: DaemonClient,
  method: M,
  params: Record<string, unknown> = {},
): Promise<RpcMethodResultMap[M]> {
  return (await client.call(method, params)) as RpcMethodResultMap[M];
}

export interface ModelHubRpcClient {
  catalog: () => Promise<CatalogModelEntry[]>;
  searchHf: (params: { query: string; limit?: number }) => Promise<HfModelResult[]>;
  listModels: () => Promise<LocalModelEntry[]>;
  estimateRam: (params: {
    ggufBytes?: number;
    sizeBytes?: number;
    modelId?: string;
    ctxTokens?: number;
    ctxSize?: number;
  }) => Promise<RamEstimate>;
  downloadModel: (params: {
    catalogId?: string;
    id?: string;
    url?: string;
    expectedSha256?: string;
    sha256?: string;
    fileName?: string;
    name?: string;
    repoId?: string | null;
    quantization?: string;
    source?: "catalog" | "huggingface";
    downloadId?: string;
  }) => Promise<LocalModelEntry>;
  cancelDownload: (params: { downloadId: string }) => Promise<{ cancelled: boolean }>;
  importLocalModel: (params: {
    sourcePath: string;
    copyIntoManagedDir?: boolean;
    displayName?: string;
  }) => Promise<LocalModelEntry>;
  removeModel: (params: { id: string; deleteFile?: boolean }) => Promise<{ removed: boolean }>;
  runtimeStatus: () => Promise<LlamaRuntimeStatus>;
  runtimeCatalog?: () => Promise<RuntimeCatalogEntry[]>;
  installRuntime: (params: {
    url: string;
    expectedSha256?: string;
    backend?: GpuBackend;
    version?: string;
    fileName?: string;
    downloadId?: string;
  }) => Promise<LlamaRuntimeStatus>;
  importRuntime: (params: {
    sourcePath: string;
    backend?: GpuBackend;
  }) => Promise<LlamaRuntimeStatus>;
  loadModel: (params: {
    id?: string;
    modelId?: string;
    ctxSize?: number;
    ctxTokens?: number;
    confirmOversize?: boolean;
  }) => Promise<ActiveLocalModelStatus>;
  unloadModel: () => Promise<ActiveLocalModelStatus>;
  activeStatus: () => Promise<ActiveLocalModelStatus>;
  discoverProviders: (params?: {
    lanHosts?: string[];
    timeoutMs?: number;
  }) => Promise<ExternalProviderDiscovery[]>;
  listProviders: () => Promise<CloudProviderConfig[]>;
  saveProvider: (params: CloudProviderSaveParams) => Promise<CloudProviderConfig>;
  deleteProviderKey: (params: {
    id: string;
    removeConfig?: boolean;
  }) => Promise<{ deleted: boolean }>;
  testProvider: (params: {
    id?: string;
    provider?: CloudProviderKind;
    baseUrl?: string;
    defaultModel?: string;
    apiKey?: string;
    timeoutMs?: number;
  }) => Promise<{ ok: boolean; latencyMs: number | null; error: string | null }>;
  getRouterConfig: () => Promise<ModelRoutingConfig>;
  setRouterConfig: (patch: ModelRoutingConfigPatch) => Promise<ModelRoutingConfig>;
  estimateTurnTokens: (params: {
    mode: "chat" | "agent";
    promptText: string;
    activeToolCount?: number;
    promptCacheEnabled?: boolean;
  }) => Promise<TurnTokenEstimate>;
  onDownloadProgress: (listener: (event: DownloadProgressEvent) => void) => () => void;
  onModelStatus: (listener: (status: ActiveLocalModelStatus) => void) => () => void;
}

export function createModelHubRpc(client: DaemonClient): ModelHubRpcClient {
  return {
    catalog: () => callTypedRpc(client, "models.catalog", {}),
    searchHf: (params) => callTypedRpc(client, "models.searchHf", params),
    listModels: () => callTypedRpc(client, "models.list", {}),
    estimateRam: (params) => callTypedRpc(client, "models.estimateRam", params),
    downloadModel: (params) => callTypedRpc(client, "models.download", params),
    cancelDownload: (params) => callTypedRpc(client, "models.cancelDownload", params),
    importLocalModel: (params) => callTypedRpc(client, "models.importLocal", params),
    removeModel: (params) => callTypedRpc(client, "models.remove", params),
    runtimeStatus: () => callTypedRpc(client, "models.runtimeStatus", {}),
    runtimeCatalog: () => callTypedRpc(client, "models.runtimeCatalog", {}),
    installRuntime: (params) => callTypedRpc(client, "models.installRuntime", params),
    importRuntime: (params) => callTypedRpc(client, "models.importRuntime", params),
    loadModel: (params) => callTypedRpc(client, "models.load", params),
    unloadModel: () => callTypedRpc(client, "models.unload", {}),
    activeStatus: () => callTypedRpc(client, "models.activeStatus", {}),
    discoverProviders: (params = {}) => callTypedRpc(client, "providers.discover", params),
    listProviders: () => callTypedRpc(client, "providers.list", {}),
    saveProvider: (params) => callTypedRpc(client, "providers.save", params),
    deleteProviderKey: (params) => callTypedRpc(client, "providers.deleteKey", params),
    testProvider: (params) => callTypedRpc(client, "providers.test", params),
    getRouterConfig: () => callTypedRpc(client, "router.getConfig", {}),
    setRouterConfig: (patch) =>
      callTypedRpc(client, "router.setConfig", patch as Record<string, unknown>),
    estimateTurnTokens: (params) => callTypedRpc(client, "router.estimateTurnTokens", params),
    onDownloadProgress: (listener) =>
      client.onEvent((event) => {
        if (event.method === "models.downloadProgress" && isRecord(event.params)) {
          listener(event.params as unknown as DownloadProgressEvent);
        }
      }),
    onModelStatus: (listener) =>
      client.onEvent((event) => {
        if (event.method === "models.status" && isRecord(event.params)) {
          listener(event.params as unknown as ActiveLocalModelStatus);
        }
      }),
  };
}
