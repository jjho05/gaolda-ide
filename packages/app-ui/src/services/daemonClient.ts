import type {
  AgentHostStatus,
  EditorSettings,
  EditorSettingsPatch,
  HardwareSnapshot,
  IdeHostStatus,
  IdeMode,
  Locale,
  Project,
  ResourceProfile,
  RpcMethod,
  StartupMode,
  ThemeId,
  UiPreferences,
  UiPreferencesPatch,
} from "@gaolda/contracts";

export type {
  AgentHostStatus,
  EditorSettings,
  EditorSettingsPatch,
  HardwareSnapshot,
  IdeHostStatus,
  IdeMode,
  Locale,
  Project,
  ResourceProfile,
  RpcMethod,
  StartupMode,
  ThemeId,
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
}

export class DaemonRpcClientError extends Error {
  readonly code: number | undefined;
  readonly httpStatus: number | undefined;

  constructor(message: string, opts: { code?: number; httpStatus?: number; cause?: unknown } = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "DaemonRpcClientError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
  }
}

export interface CreateDaemonClientOptions {
  invokeImpl?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  enablePolling?: boolean;
}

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
  return "__TAURI_INTERNALS__" in win || "__TAURI__" in win;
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

  let cachedConnPromise: Promise<DaemonConnection> | null = null;
  let nextId = 1;
  const listeners = new Set<(event: DaemonEvent) => void>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let lastIdeStatusJson = "";
  let lastAgentStatusJson = "";
  let latestIdeMutationSeq = 0;
  let latestAgentMutationSeq = 0;

  async function resolveConnection(forceRefresh = false): Promise<DaemonConnection> {
    if (forceRefresh || !cachedConnPromise) {
      cachedConnPromise = invokeImpl("get_daemon_connection").then(validateDaemonConnection);
    }
    try {
      return await cachedConnPromise;
    } catch (err) {
      cachedConnPromise = null;
      throw err;
    }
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

  function ensurePollLoop(): void {
    if (!enablePolling || pollTimer !== null || listeners.size === 0) {
      return;
    }
    pollTimer = setInterval(() => {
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
    const endpoint = `http://${conn.host}:${conn.port}/rpc`;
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
    const callIdeSeq = isIdeMutation ? ++latestIdeMutationSeq : latestIdeMutationSeq;
    const callAgentSeq = isAgentMutation ? ++latestAgentMutationSeq : latestAgentMutationSeq;
    let conn = await resolveConnection(false);
    let response: Response;

    try {
      response = await postRpc(conn, method, params);
    } catch (err) {
      // Daemon may have restarted on a new ephemeral port; refresh discovery once
      cachedConnPromise = null;
      conn = await resolveConnection(true);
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
      throw new DaemonRpcClientError(msg, { code });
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
    return result;
  }

  function onEvent(listener: (event: DaemonEvent) => void): () => void {
    listeners.add(listener);
    ensurePollLoop();
    return () => {
      listeners.delete(listener);
      stopPollLoopIfIdle();
    };
  }

  return { call, onEvent };
}
