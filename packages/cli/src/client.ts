import {
  type ActiveLocalModelStatus,
  type AgentHostStatus,
  type BrowserCandidate,
  type BrowserConsoleEntry,
  type BrowserDomSnapshot,
  type BrowserNetworkEntry,
  type BrowserPreviewStatus,
  type BrowserScreenshot,
  type BusMessage,
  type CatalogModelEntry,
  type CliAvailability,
  type CliSession,
  type CliTurnCard,
  type CloudProviderConfig,
  type ComposerPlan,
  type DaemonDiscovery,
  DaemonDiscoverySchema,
  type DaemonStatus,
  type EditorSettings,
  type ExternalProviderDiscovery,
  type FimResponse,
  type HardwareSnapshot,
  type HfModelResult,
  type IdeHostStatus,
  type InlineEditProposal,
  type InstalledVsix,
  JsonRpcErrorSchema,
  JsonRpcResponseSchema,
  type LlamaRuntimeStatus,
  type LocalModelEntry,
  type McpImportResult,
  type McpServerConfig,
  type McpToolInfo,
  type ModelRoutingConfig,
  type OnboardingDiscoverResult,
  type OnboardingImportResult,
  type Project,
  type ProjectFilesResult,
  type RamEstimate,
  type ResolvedContextItem,
  type RpcMethod,
  type RuntimeCatalogEntry,
  type SkillEntry,
  type SpecDispatchResult,
  type SpecGraphSnapshot,
  type SpecReadNodeResult,
  type TrustGrantState,
  type TurnTokenEstimate,
  type UiPreferences,
  type WorktreeDiffSummary,
  type WorktreeEntry,
  type WorktreeTestResult,
} from "@gaolda/contracts";

const DEFAULT_RPC_TIMEOUT_MS = 5000;
const METHOD_DEFAULT_TIMEOUTS_MS: Partial<Record<RpcMethod, number>> = {
  "models.download": 600_000,
  "models.installRuntime": 300_000,
  "models.importLocal": 180_000,
  "models.load": 120_000,
  "ide.ensure": 120_000,
  "agent.ensure": 120_000,
  "worktrees.runTests": 180_000,
  "worktrees.merge": 60_000,
  "cursor.inlineEdit": 90_000,
  "cursor.composer": 120_000,
};

function formatHostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/**
 * Typed return value mapping for Ring 2 JSON-RPC 2.0 methods.
 */
export interface RpcMethodResultMap {
  "daemon.status": DaemonStatus;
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
  "providers.test": { ok: boolean; latencyMs: number | null; error?: string | null };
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

/**
 * Options for constructing a `GaoldaRpcClient`.
 */
export interface GaoldaRpcErrorOptions {
  code?: number;
  httpStatus?: number;
  data?: unknown;
  cause?: unknown;
}

/**
 * Error thrown by `GaoldaRpcClient` on HTTP transport, protocol, or JSON-RPC errors.
 */
export class GaoldaRpcError extends Error {
  readonly code: number | undefined;
  readonly httpStatus: number | undefined;
  readonly data: unknown;

  constructor(message: string, opts: GaoldaRpcErrorOptions = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "GaoldaRpcError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.data = opts.data;
  }
}

/**
 * Options for `GaoldaRpcClient`.
 */
export interface GaoldaRpcClientOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

async function readHttpErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) {
      return res.statusText || "Request failed";
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof (parsed as { error: unknown }).error === "string"
      ) {
        return (parsed as { error: string }).error;
      }
    } catch {
      // Fall back to plain response text
    }
    return text;
  } catch {
    return res.statusText || "Request failed";
  }
}

/**
 * Authenticated HTTP JSON-RPC 2.0 client targeting a live loopback `gaolda-daemon`.
 */
export class GaoldaRpcClient {
  private readonly discovery: DaemonDiscovery;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly activeControllers = new Set<AbortController>();
  private nextId = 1;
  private closed = false;

  constructor(discovery: DaemonDiscovery, opts: GaoldaRpcClientOptions = {}) {
    this.discovery = DaemonDiscoverySchema.parse(discovery);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  }

  /**
   * Invokes a Ring 2 JSON-RPC 2.0 method against the daemon and returns its typed result.
   */
  async call<M extends RpcMethod>(
    method: M,
    params: Record<string, unknown> = {},
    callOpts?: { timeoutMs?: number },
  ): Promise<RpcMethodResultMap[M]> {
    if (this.closed) {
      throw new GaoldaRpcError("RPC client is closed");
    }

    const effectiveTimeoutMs =
      callOpts?.timeoutMs ?? METHOD_DEFAULT_TIMEOUTS_MS[method] ?? this.timeoutMs;
    const controller = new AbortController();
    this.activeControllers.add(controller);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, effectiveTimeoutMs);

    const url = `http://${formatHostForUrl(this.discovery.host)}:${this.discovery.port}/rpc`;
    const requestId = this.nextId++;

    try {
      const response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.discovery.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method,
          params,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await readHttpErrorDetail(response);
        throw new GaoldaRpcError(`RPC HTTP error ${response.status}: ${detail}`, {
          httpStatus: response.status,
        });
      }

      let rawBody: unknown;
      try {
        rawBody = await response.json();
      } catch (err) {
        throw new GaoldaRpcError("Daemon returned invalid JSON response", { cause: err });
      }

      if (typeof rawBody === "object" && rawBody !== null && "error" in rawBody) {
        const errParsed = JsonRpcErrorSchema.safeParse(rawBody);
        if (!errParsed.success) {
          throw new GaoldaRpcError("Daemon returned malformed JSON-RPC 2.0 error response", {
            data: errParsed.error.flatten(),
          });
        }
        throw new GaoldaRpcError(errParsed.data.error.message, {
          code: errParsed.data.error.code,
          data: errParsed.data.error.data,
        });
      }

      const parsed = JsonRpcResponseSchema.safeParse(rawBody);
      if (
        !parsed.success ||
        typeof rawBody !== "object" ||
        rawBody === null ||
        !("result" in rawBody)
      ) {
        throw new GaoldaRpcError("Daemon returned malformed JSON-RPC 2.0 response", {
          data: parsed.success ? undefined : parsed.error.flatten(),
        });
      }

      if ("error" in parsed.data) {
        throw new GaoldaRpcError(parsed.data.error.message, {
          code: parsed.data.error.code,
          data: parsed.data.error.data,
        });
      }

      return parsed.data.result as RpcMethodResultMap[M];
    } catch (err) {
      if (err instanceof GaoldaRpcError) {
        throw err;
      }
      if (timedOut) {
        throw new GaoldaRpcError(
          `RPC request timed out after ${effectiveTimeoutMs}ms (${method})`,
          {
            cause: err,
          },
        );
      }
      if (this.closed || controller.signal.aborted) {
        throw new GaoldaRpcError(`RPC request aborted (${method})`, { cause: err });
      }
      throw new GaoldaRpcError(
        `Failed to communicate with gaolda-daemon: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    } finally {
      clearTimeout(timer);
      this.activeControllers.delete(controller);
    }
  }

  /**
   * Aborts any in-flight RPC requests and marks the client as closed.
   */
  close(): void {
    this.closed = true;
    for (const controller of this.activeControllers) {
      controller.abort();
    }
    this.activeControllers.clear();
  }
}
