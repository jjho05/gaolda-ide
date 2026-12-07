import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  type AgentHostController,
  LazyAgentHostController,
  normalizeAgentWorkspacePath,
} from "@gaolda/agent-harness";
import {
  AgentHostStatusSchema,
  type DaemonDiscovery,
  DaemonStatusSchema,
  EditorSettingsPatchSchema,
  type HardwareSnapshot,
  IdeHostStatusSchema,
  JSON_RPC_ERROR_CODES,
  type JsonRpcError,
  JsonRpcErrorSchema,
  type JsonRpcId,
  JsonRpcIdSchema,
  JsonRpcRequestSchema,
  type JsonRpcResponse,
  JsonRpcSuccessSchema,
  OnboardingImportParamsSchema,
  type ResourceProfile,
  ResourceProfileSchema,
  type RpcMethod,
  type UiPreferences,
  UiPreferencesPatchSchema,
  UiPreferencesSchema,
  deriveProjectId,
} from "@gaolda/contracts";
import type {
  ComposerLlmGenerator,
  FimRouteTarget,
  InlineEditLlmGenerator,
} from "@gaolda/cursor-layer";
import {
  type LlamaServerController,
  type LlamaServerControllerOptions,
  isLoopbackUrl,
} from "@gaolda/model-hub";
import type { BrowserPreviewControllerOptions } from "@gaolda/orchestrator";
import {
  type IdeHostController,
  LazyIdeHostController,
  normalizeWorkspacePath,
} from "@gaolda/theia-ide";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
  DEFAULT_ALLOWED_ORIGINS,
  WS_RPC_SUBPROTOCOL,
  ensureSecureRunDir,
  extractBearerToken,
  extractWsSubprotocolBearer,
  generateBearerToken,
  isOriginAllowed,
  reapOrphanedChildren,
  removeDiscoveryFile,
  verifyBearerToken,
  writeDiscoveryFile,
  writeTrackedChildPids,
} from "./auth.js";
import { type GaoldaDb, openGaoldaDb, reconcileInterruptedSessions } from "./db.js";
import {
  readEditorSettings,
  resolveDefaultTheiaSettingsPath,
  syncEmbeddedWorkbenchDefaults,
  writeEditorSettingsPatch,
} from "./editor-settings.js";
import { type HardwareProbeIO, probeHardware } from "./hardware-profiler.js";
import { createMilestone3Context } from "./milestone3-handlers.js";
import { createMilestone3Store } from "./milestone3-store.js";
import { createMilestone4Context } from "./milestone4-handlers.js";
import {
  type DaemonSecretStore,
  createModelHubContext,
  mapModelHubRpcError,
} from "./model-hub-handlers.js";
import { discoverExternalEditors, importExternalEditor } from "./onboarding-importer.js";
import { ProjectRegistry } from "./project-registry.js";

const MAX_PAYLOAD_BYTES = 1024 * 1024;
const PROTOCOL_VERSION = "1.0";
const DAEMON_HOST = "127.0.0.1";
const SETTING_ACTIVE_PROFILE = "activeProfile";
const SETTING_UI_PREFERENCES = "ui_preferences";
const DEFAULT_SERVER_ALLOWED_ORIGINS = [
  ...DEFAULT_ALLOWED_ORIGINS,
  "http://tauri.localhost",
  "https://tauri.localhost",
] as const;

function resolveProfileHeapMb(profile: ResourceProfile): number {
  switch (profile) {
    case "eco":
      return 768;
    case "balanced":
      return 1536;
    case "performance":
      return 3072;
  }
}

const SetProfileParamsSchema = z.object({
  profile: ResourceProfileSchema,
});

const RegisterProjectParamsSchema = z.object({
  path: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, {
      message: "Project path must not be blank",
    }),
  name: z.string().trim().min(1).optional(),
});

const RemoveProjectParamsSchema = z.object({
  id: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, {
      message: "Project id must not be blank",
    }),
});

const IdeEnsureParamsSchema = z
  .object({
    projectId: z.string().trim().min(1).optional(),
    workspacePath: z.string().trim().min(1).optional(),
  })
  .refine((value) => value.projectId !== undefined || value.workspacePath !== undefined, {
    message: "ide.ensure requires either projectId or workspacePath",
  });

const AgentEnsureParamsSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  workspacePath: z.string().trim().min(1).optional(),
});

/**
 * Error raised when `start()` is aborted because `stop()` was called concurrently.
 */
export class DaemonStartupAbortedError extends Error {
  constructor() {
    super("Daemon startup aborted by concurrent stop()");
    this.name = "DaemonStartupAbortedError";
  }
}

/**
 * Typed RPC error mapped to JSON-RPC 2.0 `INVALID_PARAMS` (`-32602`).
 */
export class RpcParamsError extends Error {
  readonly code = JSON_RPC_ERROR_CODES.INVALID_PARAMS;
  readonly data?: unknown;

  constructor(message: string, data?: unknown) {
    super(message);
    this.name = "RpcParamsError";
    this.data = data;
  }
}

/**
 * Configuration options accepted by `createDaemonServer`.
 */
export interface DaemonServerOptions {
  runDir?: string;
  dbPath?: string;
  theiaSettingsPath?: string;
  allowedOrigins?: string[];
  hardwareProbe?: Partial<HardwareProbeIO>;
  hardwareProvider?: () => HardwareSnapshot | Promise<HardwareSnapshot>;
  ideController?: IdeHostController;
  agentController?: AgentHostController;
  modelsDir?: string;
  runtimesDir?: string;
  secretStore?: DaemonSecretStore;
  fetchImpl?: typeof fetch;
  llamaController?: LlamaServerController;
  llamaControllerOptions?: LlamaServerControllerOptions;
  discoveryTimeoutMs?: number;
  ollamaBaseUrl?: string;
  lmStudioBaseUrl?: string;
  pluginsDir?: string;
  userSkillsDir?: string;
  homeDir?: string;
  inlineEditGenerator?: InlineEditLlmGenerator;
  composerGenerator?: ComposerLlmGenerator;
  fimRouteResolver?: () => Promise<FimRouteTarget | null> | FimRouteTarget | null;
  browserOptions?: BrowserPreviewControllerOptions;
}

/**
 * JSON-RPC 2.0 method handler signature.
 */
export type RpcMethodHandler = (params: Record<string, unknown>) => unknown | Promise<unknown>;

/**
 * Persistent authenticated HTTP + WebSocket JSON-RPC 2.0 daemon server.
 */
export interface DaemonServer {
  start(): Promise<DaemonDiscovery>;
  stop(): Promise<void>;
  registerMethod(method: RpcMethod | (string & {}), handler: RpcMethodHandler): void;
  broadcastEvent(event: Record<string, unknown>): void;
  getDiscovery(): DaemonDiscovery | null;
}

/**
 * Returns the default per-user runtime directory (`$GAOLDA_RUN_DIR` or `~/.gaolda/run`).
 */
export function getDefaultRunDir(): string {
  const override = process.env.GAOLDA_RUN_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".gaolda", "run");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractValidId(raw: unknown): JsonRpcId | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const parsed = JsonRpcIdSchema.safeParse(raw.id);
  return parsed.success ? parsed.data : null;
}

function makeRpcError(
  id: JsonRpcId | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcError {
  return JsonRpcErrorSchema.parse({
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  });
}

function makeRpcSuccess(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return JsonRpcSuccessSchema.parse({
    jsonrpc: "2.0",
    id,
    result: result === undefined ? null : result,
  });
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return data.toString("utf8");
}

class PayloadTooLargeError extends Error {
  constructor() {
    super("Request payload exceeds maximum allowed size");
    this.name = "PayloadTooLargeError";
  }
}

function readHttpBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.destroy();
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function getRequestPathname(rawUrl: string | undefined): string {
  try {
    return new URL(rawUrl ?? "/", `http://${DAEMON_HOST}`).pathname;
  } catch {
    return "/";
  }
}

function serializeRpcResponse(response: JsonRpcResponse): string {
  try {
    return JSON.stringify(response);
  } catch (err) {
    const message =
      err instanceof Error
        ? `Failed to serialize RPC response: ${err.message}`
        : "Failed to serialize RPC response";
    return JSON.stringify(makeRpcError(response.id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, message));
  }
}

function writeSerializedHttpJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: string,
): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.writeHead(statusCode);
  res.end(payload);
}

function writeHttpJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  try {
    writeSerializedHttpJson(res, statusCode, JSON.stringify(body));
  } catch {
    writeSerializedHttpJson(res, 500, '{"error":"Internal Server Error"}');
  }
}

function writeUpgradeRejection(
  socket: import("node:stream").Duplex,
  statusCode: number,
  reason: string,
  extraHeader?: string,
): void {
  socket.on("error", () => {
    // Ignore EPIPE/ECONNRESET if peer drops mid-handshake rejection
  });
  if (socket.destroyed || !socket.writable) {
    socket.destroy();
    return;
  }
  const headers = [
    `HTTP/1.1 ${statusCode} ${reason}`,
    "Connection: close",
    "Content-Type: text/plain; charset=utf-8",
    ...(extraHeader ? [extraHeader] : []),
    "",
    `${reason}\n`,
  ];
  socket.end(headers.join("\r\n"));
}

/**
 * Creates a persistent loopback HTTP + WebSocket JSON-RPC 2.0 daemon server bound
 * strictly to `127.0.0.1` with Origin + constant-time Bearer token enforcement.
 */
export function createDaemonServer(opts: DaemonServerOptions = {}): DaemonServer {
  const runDir = opts.runDir ? path.resolve(opts.runDir) : getDefaultRunDir();
  const dbPath = opts.dbPath ? path.resolve(opts.dbPath) : path.join(runDir, "gaolda.sqlite");
  const baseDataDir = path.basename(runDir) === "run" ? path.dirname(runDir) : runDir;
  const modelsDir = opts.modelsDir
    ? path.resolve(opts.modelsDir)
    : path.join(baseDataDir, "models");
  const runtimesDir = opts.runtimesDir
    ? path.resolve(opts.runtimesDir)
    : path.join(baseDataDir, "runtimes");
  const theiaSettingsPath = opts.theiaSettingsPath
    ? path.resolve(opts.theiaSettingsPath)
    : resolveDefaultTheiaSettingsPath();
  const allowedOrigins = [...(opts.allowedOrigins ?? DEFAULT_SERVER_ALLOWED_ORIGINS)];
  const ideController: IdeHostController =
    opts.ideController ??
    new LazyIdeHostController({
      theiaConfigDir: path.dirname(theiaSettingsPath),
    });
  const agentController: AgentHostController =
    opts.agentController ??
    new LazyAgentHostController({
      dshHomeDir: path.join(baseDataDir, "agent-harness"),
    });
  const handlers = new Map<string, RpcMethodHandler>();

  let discovery: DaemonDiscovery | null = null;
  let activeToken: string | null = null;
  let boundPort = 0;
  let startedAtMs = 0;
  let startedAtIso = "";
  let generation = 0;
  let stopping = false;
  let startPromise: Promise<DaemonDiscovery> | null = null;
  let stopPromise: Promise<void> | null = null;
  let shutdownTimer: ReturnType<typeof setTimeout> | null = null;
  let wss: WebSocketServer | null = null;
  let db: GaoldaDb | null = null;
  let registry: ProjectRegistry | null = null;

  function broadcastEvent(event: Record<string, unknown>): void {
    if (!wss) {
      return;
    }
    const payload = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  function requireDb(): GaoldaDb {
    if (!db || !db.isOpen) {
      throw new Error("Daemon database is not initialized");
    }
    return db;
  }

  function requireRegistry(): ProjectRegistry {
    if (!registry) {
      throw new Error("Daemon project registry is not initialized");
    }
    return registry;
  }

  function getPersistedProfile(): ResourceProfile | undefined {
    if (!db || !db.isOpen) {
      return undefined;
    }
    const raw = db.getSetting(SETTING_ACTIVE_PROFILE);
    if (!raw) {
      return undefined;
    }
    const parsed = ResourceProfileSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  }

  function getPersistedUiPreferences(): UiPreferences {
    const defaults = UiPreferencesSchema.parse({});
    if (!db || !db.isOpen) {
      return defaults;
    }
    const raw = db.getSetting(SETTING_UI_PREFERENCES);
    if (!raw) {
      return defaults;
    }
    try {
      const decoded: unknown = JSON.parse(raw);
      const parsed = UiPreferencesSchema.safeParse(decoded);
      if (parsed.success) {
        return parsed.data;
      }
      // Recover field-by-field on partial schema drift/corruption so safety flags like
      // `offlineMode` and `onboardingCompleted` never silently fail open.
      if (isPlainRecord(decoded)) {
        const merged: Record<string, unknown> = { ...defaults };
        for (const [key, fieldSchema] of Object.entries(UiPreferencesSchema.shape)) {
          if (key in decoded) {
            const fieldResult = (fieldSchema as z.ZodTypeAny).safeParse(decoded[key]);
            if (fieldResult.success) {
              merged[key] = fieldResult.data;
            }
          }
        }
        return UiPreferencesSchema.parse(merged);
      }
      return defaults;
    } catch {
      return defaults;
    }
  }

  function syncTrackedChildren(): void {
    const entries: Array<{ pid: number; role: string }> = [];
    const idePid = ideController.status().pid;
    if (idePid && idePid > 0) entries.push({ pid: idePid, role: "theia-ide" });
    const agentPid = agentController.status().pid;
    if (agentPid && agentPid > 0) entries.push({ pid: agentPid, role: "agent-harness" });
    const llamaPid = modelHub.getActiveLlamaPid();
    if (llamaPid && llamaPid > 0) entries.push({ pid: llamaPid, role: "llama-server" });
    void writeTrackedChildPids(runDir, entries);
  }

  const effectivePluginsDir =
    opts.pluginsDir ?? path.join(path.dirname(theiaSettingsPath), "deployedPlugins");
  const effectiveUserSkillsDir =
    opts.userSkillsDir ?? path.join(opts.homeDir ?? os.homedir(), ".gaolda", "skills");

  async function buildHardwareSnapshot(
    overrideProfile?: ResourceProfile,
  ): Promise<HardwareSnapshot> {
    if (opts.hardwareProvider) {
      const provided = await opts.hardwareProvider();
      return overrideProfile !== undefined
        ? { ...provided, activeProfile: overrideProfile }
        : provided;
    }
    const persistedProfile = overrideProfile ?? getPersistedProfile();
    const probeOpts: Partial<HardwareProbeIO> = {
      ...opts.hardwareProbe,
      ...(persistedProfile !== undefined ? { activeProfile: persistedProfile } : {}),
    };
    return probeHardware(probeOpts);
  }

  const modelHub = createModelHubContext({
    modelsDir,
    runtimesDir,
    ...(opts.secretStore !== undefined ? { secretStore: opts.secretStore } : {}),
    ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.llamaController !== undefined ? { llamaController: opts.llamaController } : {}),
    ...(opts.llamaControllerOptions !== undefined
      ? { llamaControllerOptions: opts.llamaControllerOptions }
      : {}),
    ...(opts.discoveryTimeoutMs !== undefined
      ? { discoveryTimeoutMs: opts.discoveryTimeoutMs }
      : {}),
    ...(opts.ollamaBaseUrl !== undefined ? { ollamaBaseUrl: opts.ollamaBaseUrl } : {}),
    ...(opts.lmStudioBaseUrl !== undefined ? { lmStudioBaseUrl: opts.lmStudioBaseUrl } : {}),
    agentController,
    getUiPreferences: getPersistedUiPreferences,
    buildHardwareSnapshot: () => buildHardwareSnapshot(),
    broadcastEvent,
    isStopping: () => stopping,
    onRouteTopologyChanged: () => {
      milestone3.clearFimCache();
    },
    onLlamaPidChanged: () => {
      syncTrackedChildren();
    },
  });

  function enrichIdeStatus(rawStatus: ReturnType<IdeHostController["status"]>) {
    const promoted = milestone3.getActivePromotedWorktree();
    if (
      promoted &&
      rawStatus.workspacePath &&
      normalizeWorkspacePath(rawStatus.workspacePath) === normalizeWorkspacePath(promoted.path)
    ) {
      return IdeHostStatusSchema.parse({
        ...rawStatus,
        activeWorktreeId: promoted.id,
        activeWorktreeBranch: promoted.branch,
      });
    }
    return IdeHostStatusSchema.parse(rawStatus);
  }

  async function reloadIdeForPluginChange(): Promise<void> {
    if (stopping) return;
    const current = ideController.status();
    if (current.state !== "ready" || !current.workspacePath) {
      return;
    }
    const workspacePath = current.workspacePath;
    const { locale, offlineMode } = getPersistedUiPreferences();
    const maxOldSpaceMb = resolveProfileHeapMb(getPersistedProfile() ?? "eco");
    await ideController.hibernate().catch(() => undefined);
    if (stopping) return;
    await ideController.ensureRunning(workspacePath, {
      locale,
      offlineMode,
      extraPluginDirs: [effectivePluginsDir],
      maxOldSpaceMb,
    });
    syncTrackedChildren();
    if (!stopping) {
      broadcastEvent({ method: "ide.status", params: enrichIdeStatus(ideController.status()) });
    }
  }

  const milestone3 = createMilestone3Context({
    pluginsDir: effectivePluginsDir,
    ...(opts.userSkillsDir !== undefined ? { userSkillsDir: opts.userSkillsDir } : {}),
    ...(opts.homeDir !== undefined ? { homeDir: opts.homeDir } : {}),
    ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.inlineEditGenerator !== undefined
      ? { inlineEditGenerator: opts.inlineEditGenerator }
      : {}),
    ...(opts.composerGenerator !== undefined ? { composerGenerator: opts.composerGenerator } : {}),
    getRegistry: () => requireRegistry(),
    getUiPreferences: getPersistedUiPreferences,
    broadcastEvent,
    onExtensionsChanged: () => reloadIdeForPluginChange(),
    promoteWorkspaceToIde: async (wtPath, wtId, wtBranch) => {
      const normalized = normalizeWorkspacePath(wtPath);
      const { locale, offlineMode } = getPersistedUiPreferences();
      const maxOldSpaceMb = resolveProfileHeapMb(getPersistedProfile() ?? "eco");
      await ideController.ensureRunning(normalized, {
        locale,
        offlineMode,
        extraPluginDirs: [effectivePluginsDir],
        maxOldSpaceMb,
      });
      syncTrackedChildren();
      const liveStatus = IdeHostStatusSchema.parse({
        ...ideController.status(),
        activeWorktreeId: wtId,
        activeWorktreeBranch: wtBranch,
      });
      broadcastEvent({ method: "ide.status", params: liveStatus });
      return liveStatus;
    },
    onWorktreeRemoved: async (wtPath) => {
      const ideWs = ideController.status().workspacePath;
      if (ideWs && normalizeWorkspacePath(ideWs) === normalizeWorkspacePath(wtPath)) {
        await ideController.hibernate().catch(() => undefined);
        syncTrackedChildren();
        if (!stopping) {
          broadcastEvent({
            method: "ide.status",
            params: IdeHostStatusSchema.parse(ideController.status()),
          });
        }
      }
    },
    resolveCliEnvSecrets: (allowlist) => modelHub.resolveCliEnvSecrets(allowlist),
    resolveFimRoute: async () => {
      if (opts.fimRouteResolver) {
        return opts.fimRouteResolver();
      }
      const resolved = await modelHub.resolveRouteForRole("fim");
      if (!resolved) return null;
      const { route, apiKey } = resolved;
      if (route.source === "llama-server") {
        return {
          kind: "local-infill",
          wireApi: route.api,
          baseUrl: route.baseUrl.replace(/\/v1\/?$/, ""),
          modelId: route.model,
          isRemote: false,
        };
      }
      return {
        kind: "openai-chat",
        wireApi: route.api,
        baseUrl: route.baseUrl,
        modelId: route.model,
        apiKey,
        isRemote: !isLoopbackUrl(route.baseUrl),
      };
    },
    resolveChatCompletionEndpoint: async () => {
      const resolved = await modelHub.resolveRouteForRole("chat");
      if (!resolved) return null;
      const { route, apiKey } = resolved;
      return {
        baseUrl: route.baseUrl,
        modelId: route.model,
        wireApi: route.api,
        apiKey,
        isRemote: !isLoopbackUrl(route.baseUrl),
      };
    },
  });

  const milestone4 = createMilestone4Context({
    getDb: () => requireDb(),
    getRegistry: () => requireRegistry(),
    getUiPreferences: getPersistedUiPreferences,
    getActiveProfile: () => getPersistedProfile() ?? "eco",
    broadcastEvent,
    ensureTaskWorktree: (taskOpts) => milestone3.ensureTaskWorktree(taskOpts),
    spawnSpecWorker: (workerOpts) => milestone3.startSpecWorkerSession(workerOpts),
    ...(opts.browserOptions !== undefined ? { browserOptions: opts.browserOptions } : {}),
  });

  async function dispatchJsonRpc(rawText: string): Promise<JsonRpcResponse> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return makeRpcError(null, JSON_RPC_ERROR_CODES.PARSE_ERROR, "Parse error");
    }

    const strictReq = JsonRpcRequestSchema.safeParse(parsed);
    let id: JsonRpcId;
    let method: string;
    let params: Record<string, unknown>;

    if (strictReq.success) {
      id = strictReq.data.id;
      method = strictReq.data.method;
      params = strictReq.data.params;
    } else {
      const candidateId = extractValidId(parsed);
      if (
        !isPlainRecord(parsed) ||
        parsed.jsonrpc !== "2.0" ||
        candidateId === null ||
        typeof parsed.method !== "string" ||
        parsed.method.length === 0
      ) {
        return makeRpcError(
          candidateId,
          JSON_RPC_ERROR_CODES.INVALID_REQUEST,
          "Invalid JSON-RPC 2.0 request",
        );
      }
      if (parsed.params !== undefined && !isPlainRecord(parsed.params)) {
        return makeRpcError(
          candidateId,
          JSON_RPC_ERROR_CODES.INVALID_PARAMS,
          "Invalid params: expected JSON object",
        );
      }
      id = candidateId;
      method = parsed.method;
      params = parsed.params ?? {};
    }

    const handler = handlers.get(method);
    if (!handler) {
      return makeRpcError(id, JSON_RPC_ERROR_CODES.METHOD_NOT_FOUND, `Method not found: ${method}`);
    }

    if (stopping) {
      return makeRpcError(id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, "Daemon is shutting down");
    }

    try {
      const result = await handler(params);
      return makeRpcSuccess(id, result);
    } catch (err) {
      if (err instanceof RpcParamsError) {
        return makeRpcError(id, err.code, err.message, err.data);
      }
      if (err instanceof z.ZodError) {
        return makeRpcError(
          id,
          JSON_RPC_ERROR_CODES.INVALID_PARAMS,
          "Invalid RPC parameters",
          err.flatten(),
        );
      }
      const domainErr = mapModelHubRpcError(err);
      if (domainErr) {
        return makeRpcError(id, domainErr.code, domainErr.message, domainErr.data);
      }
      const message = err instanceof Error ? err.message : "Internal error";
      return makeRpcError(id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, message);
    }
  }

  function isAuthorizedRequest(req: http.IncomingMessage): {
    ok: boolean;
    status: number;
    reason: string;
    extraHeader?: string;
  } {
    if (!isOriginAllowed(req.headers.origin, allowedOrigins)) {
      return { ok: false, status: 403, reason: "Forbidden" };
    }
    const presentedToken = extractBearerToken(req.headers.authorization);
    if (!activeToken || !verifyBearerToken(presentedToken, activeToken)) {
      return {
        ok: false,
        status: 401,
        reason: "Unauthorized",
        extraHeader: "WWW-Authenticate: Bearer",
      };
    }
    return { ok: true, status: 200, reason: "OK" };
  }

  function isAuthorizedWsUpgrade(req: http.IncomingMessage): {
    ok: boolean;
    status: number;
    reason: string;
    extraHeader?: string;
  } {
    if (!isOriginAllowed(req.headers.origin, allowedOrigins)) {
      return { ok: false, status: 403, reason: "Forbidden" };
    }

    const authHeaderToken = extractBearerToken(req.headers.authorization);
    if (req.headers.authorization !== undefined) {
      if (!activeToken || !verifyBearerToken(authHeaderToken, activeToken)) {
        return {
          ok: false,
          status: 401,
          reason: "Unauthorized",
          extraHeader: "WWW-Authenticate: Bearer",
        };
      }
      return { ok: true, status: 200, reason: "OK" };
    }

    const subprotocolToken = extractWsSubprotocolBearer(req.headers["sec-websocket-protocol"]);
    if (!activeToken || !verifyBearerToken(subprotocolToken, activeToken)) {
      return {
        ok: false,
        status: 401,
        reason: "Unauthorized",
        extraHeader: "WWW-Authenticate: Bearer",
      };
    }
    return { ok: true, status: 200, reason: "OK" };
  }

  async function handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    if (stopping) {
      writeHttpJson(res, 503, { error: "Service Unavailable" });
      return;
    }

    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, allowedOrigins)) {
      writeHttpJson(res, 403, { error: "Forbidden" });
      return;
    }

    if (typeof origin === "string") {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }

    const pathname = getRequestPathname(req.url);
    if (pathname !== "/rpc") {
      writeHttpJson(res, 404, { error: "Not Found" });
      return;
    }

    if (req.method === "OPTIONS") {
      res.setHeader("Allow", "POST, OPTIONS");
      if (typeof origin === "string") {
        res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.setHeader("Access-Control-Max-Age", "600");
      }
      res.setHeader("Cache-Control", "no-store");
      res.writeHead(204);
      res.end();
      return;
    }

    const authResult = isAuthorizedRequest(req);
    if (!authResult.ok) {
      if (authResult.extraHeader) {
        res.setHeader("WWW-Authenticate", "Bearer");
      }
      writeHttpJson(res, authResult.status, { error: authResult.reason });
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "POST, OPTIONS");
      writeHttpJson(res, 405, { error: "Method Not Allowed" });
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readHttpBody(req, MAX_PAYLOAD_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        writeHttpJson(res, 413, { error: err.message });
        return;
      }
      writeHttpJson(res, 400, { error: "Failed to read request body" });
      return;
    }

    const response = await dispatchJsonRpc(rawBody);
    writeSerializedHttpJson(res, 200, serializeRpcResponse(response));
  }

  const httpServer = http.createServer((req, res) => {
    void handleHttpRequest(req, res).catch(() => {
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        writeHttpJson(res, 500, { error: "Internal Server Error" });
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
  });

  function createBoundWss(): WebSocketServer {
    const wsServer = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
      // Select ONLY the RPC protocol version — NEVER echo `gaolda-bearer.<token>` in handshake response.
      handleProtocols: (protocols) =>
        protocols.has(WS_RPC_SUBPROTOCOL) ? WS_RPC_SUBPROTOCOL : false,
    });

    wsServer.on("connection", (ws) => {
      ws.on("error", () => {
        // ignore transient client socket errors
      });

      ws.on("message", (raw) => {
        void (async () => {
          const response = await dispatchJsonRpc(rawDataToString(raw));
          const serialized = serializeRpcResponse(response);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(serialized);
          }
        })().catch(() => {
          // ensure unexpected async errors never become unhandled rejections
        });
      });
    });

    return wsServer;
  }

  httpServer.on("upgrade", (req, socket, head) => {
    if (stopping) {
      writeUpgradeRejection(socket, 503, "Service Unavailable");
      return;
    }

    const authResult = isAuthorizedWsUpgrade(req);
    if (!authResult.ok) {
      writeUpgradeRejection(socket, authResult.status, authResult.reason, authResult.extraHeader);
      return;
    }

    if (getRequestPathname(req.url) !== "/ws") {
      writeUpgradeRejection(socket, 404, "Not Found");
      return;
    }

    const activeWss = wss;
    if (!activeWss) {
      writeUpgradeRejection(socket, 503, "Service Unavailable");
      return;
    }

    activeWss.handleUpgrade(req, socket, head, (ws) => {
      activeWss.emit("connection", ws, req);
    });
  });

  async function closeTransports(): Promise<void> {
    const activeWss = wss;
    wss = null;

    if (activeWss) {
      for (const client of activeWss.clients) {
        try {
          client.close(1001, "Daemon shutting down");
        } catch {
          client.terminate();
        }
      }

      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          for (const client of activeWss.clients) {
            client.terminate();
          }
          resolve();
        }, 150);
        forceTimer.unref?.();
        activeWss.close(() => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    }

    httpServer.closeIdleConnections?.();
    await new Promise<void>((resolve) => {
      if (!httpServer.listening) {
        resolve();
        return;
      }
      const forceTimer = setTimeout(() => {
        httpServer.closeAllConnections?.();
        resolve();
      }, 150);
      forceTimer.unref?.();
      httpServer.close(() => {
        clearTimeout(forceTimer);
        resolve();
      });
    });
  }

  function stop(): Promise<void> {
    if (stopPromise && !startPromise) {
      return stopPromise;
    }
    stopping = true;
    generation++;
    const inFlightStart = startPromise;
    startPromise = null;
    const priorStop = stopPromise;
    const tokenToMatch = discovery?.token ?? activeToken ?? undefined;
    discovery = null;

    let myStop: Promise<void> | null = null;
    myStop = (async () => {
      try {
        if (shutdownTimer !== null) {
          clearTimeout(shutdownTimer);
          shutdownTimer = null;
        }
        if (priorStop) {
          await priorStop;
        }
        if (inFlightStart) {
          await inFlightStart.catch(() => {
            // startup aborted or failed cleanly; continue ensuring full teardown
          });
        }
        discovery = null;
        activeToken = null;
        boundPort = 0;

        if (tokenToMatch !== undefined) {
          await removeDiscoveryFile(runDir, tokenToMatch);
        }
        await closeTransports();
        await Promise.all([
          ideController.hibernate().catch(() => {
            // Ensure daemon teardown completes even if IDE host teardown throws
          }),
          agentController.hibernate().catch(() => {
            // Ensure daemon teardown completes even if Agent host teardown throws
          }),
          modelHub.disposeOnStop().catch(() => {
            // Ensure daemon teardown completes even if llama-server teardown throws
          }),
          milestone3.disposeOnStop().catch(() => {
            // Ensure daemon teardown completes even if external CLI teardown throws
          }),
          milestone4.stop().catch(() => {
            // Ensure daemon teardown completes even if Browser Preview teardown throws
          }),
        ]);
        await writeTrackedChildPids(runDir, []);
        registry = null;
        if (db !== null) {
          db.close();
          db = null;
        }
      } finally {
        if (stopPromise === myStop) {
          stopPromise = null;
        }
      }
    })();

    stopPromise = myStop;
    return myStop;
  }

  // Register built-in Ring 2 daemon lifecycle, hardware profiler, project registry, and IDE host handlers
  handlers.set("daemon.status", async () => {
    const persistedProfile = getPersistedProfile();
    const activeProfile = persistedProfile ?? (await buildHardwareSnapshot()).activeProfile;
    const ideHost = IdeHostStatusSchema.parse(ideController.status());
    const agentHost = AgentHostStatusSchema.parse(agentController.status());
    const status = {
      pid: process.pid,
      port: discovery?.port ?? boundPort,
      host: DAEMON_HOST,
      startedAt: startedAtIso || new Date().toISOString(),
      uptimeMs: startedAtMs > 0 ? Math.max(0, Date.now() - startedAtMs) : 0,
      protocolVersion: PROTOCOL_VERSION,
      mode: ideHost.state === "ready" ? ("ide" as const) : ("app" as const),
      activeProfile,
      ideHost,
      agentHost,
    };
    DaemonStatusSchema.parse(status);
    return status;
  });

  handlers.set("daemon.shutdown", () => {
    if (shutdownTimer === null) {
      shutdownTimer = setTimeout(() => {
        shutdownTimer = null;
        void stop();
      }, 25);
    }
    return { ok: true };
  });

  handlers.set("hardware.snapshot", async () => buildHardwareSnapshot());

  handlers.set("hardware.setProfile", async (params) => {
    const parsed = SetProfileParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for hardware.setProfile", parsed.error.flatten());
    }
    requireDb().setSetting(SETTING_ACTIVE_PROFILE, parsed.data.profile);
    return buildHardwareSnapshot(parsed.data.profile);
  });

  handlers.set("projects.list", () => requireRegistry().list());

  handlers.set("projects.register", (params) => {
    const parsed = RegisterProjectParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for projects.register", parsed.error.flatten());
    }
    return requireRegistry().register(parsed.data.path, parsed.data.name);
  });

  handlers.set("projects.remove", async (params) => {
    const parsed = RemoveProjectParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for projects.remove", parsed.error.flatten());
    }
    const existing = requireRegistry().getById(parsed.data.id);
    const removed = requireRegistry().remove(parsed.data.id);
    if (removed && existing) {
      const removedNorm = normalizeWorkspacePath(existing.path);
      const ideWs = ideController.status().workspacePath;
      if (
        ideWs &&
        (normalizeWorkspacePath(ideWs) === removedNorm ||
          normalizeWorkspacePath(ideWs).startsWith(`${removedNorm}/`))
      ) {
        await ideController.hibernate().catch(() => undefined);
        if (!stopping) {
          broadcastEvent({
            method: "ide.status",
            params: IdeHostStatusSchema.parse(ideController.status()),
          });
        }
      }
      const agentWs = agentController.status().workspacePath;
      if (
        agentWs &&
        normalizeAgentWorkspacePath(agentWs) === normalizeAgentWorkspacePath(existing.path)
      ) {
        await agentController.hibernate().catch(() => undefined);
        if (!stopping) {
          broadcastEvent({
            method: "agent.status",
            params: AgentHostStatusSchema.parse(agentController.status()),
          });
        }
      }
      syncTrackedChildren();
    }
    return { removed };
  });

  handlers.set("projects.listFiles", async (params) => {
    const projectId =
      typeof params.projectId === "string" && params.projectId.trim().length > 0
        ? params.projectId.trim()
        : "";
    if (!projectId) {
      throw new RpcParamsError("Missing projectId for projects.listFiles");
    }
    const project = requireRegistry().getById(projectId);
    if (!project) {
      throw new RpcParamsError(`Unknown projectId: ${projectId}`);
    }
    const rawQuery = typeof params.query === "string" ? params.query.trim().toLowerCase() : "";
    const rawLimit = typeof params.limit === "number" ? params.limit : 200;
    const limit = Math.max(1, Math.min(500, Math.floor(rawLimit)));
    const MAX_SCANNED_ENTRIES = 20_000;

    const IGNORED_DIRS = new Set([
      ".git",
      "node_modules",
      "dist",
      "lib",
      "target",
      ".turbo",
      ".next",
      "out",
      "build",
      "coverage",
      "__pycache__",
      ".venv",
      "venv",
    ]);

    const files: string[] = [];
    let truncated = false;
    let scanned = 0;
    const repoRoot = path.resolve(project.path);

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (truncated || depth > 8) return;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (truncated) return;
        if (++scanned > MAX_SCANNED_ENTRIES) {
          truncated = true;
          return;
        }
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        const rel = path.relative(repoRoot, full).replaceAll("\\", "/");
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name) || rel === ".gaolda/worktrees") continue;
          await walk(full, depth + 1);
        } else if (entry.isFile()) {
          if (rawQuery.length === 0 || rel.toLowerCase().includes(rawQuery)) {
            if (files.length >= limit) {
              truncated = true;
              return;
            }
            files.push(rel);
          }
        }
      }
    };

    if (fs.existsSync(repoRoot)) {
      await walk(repoRoot, 0);
    }

    return { projectId: project.id, files, truncated };
  });

  handlers.set("settings.get", () => getPersistedUiPreferences());

  handlers.set("settings.set", async (params) => {
    const parsed = UiPreferencesPatchSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for settings.set", parsed.error.flatten());
    }
    const patchEntries = Object.entries(parsed.data).filter(([, value]) => value !== undefined);
    const current = getPersistedUiPreferences();
    const next = UiPreferencesSchema.parse({
      ...current,
      ...Object.fromEntries(patchEntries),
    });
    requireDb().setSetting(SETTING_UI_PREFERENCES, JSON.stringify(next));
    if (parsed.data.theme !== undefined) {
      const targetColorTheme =
        parsed.data.theme === "gaolda-light" ? "Gaolda Light" : "Gaolda Dark";
      try {
        writeEditorSettingsPatch(theiaSettingsPath, {
          "workbench.colorTheme": targetColorTheme,
        });
      } catch {
        // Keep SQLite UI preferences authoritative if Theia config dir is read-only
      }
    }
    if (parsed.data.offlineMode !== undefined && parsed.data.offlineMode !== current.offlineMode) {
      milestone3.clearFimCache();
      await milestone4.revokeRemoteBrowserIfOffline();
      await modelHub.syncAgentProviders();
      const ideSt = ideController.status();
      if (ideSt.state === "ready" && ideSt.workspacePath) {
        const maxOldSpaceMb = resolveProfileHeapMb(getPersistedProfile() ?? "eco");
        await ideController
          .ensureRunning(ideSt.workspacePath, {
            locale: next.locale,
            offlineMode: next.offlineMode,
            extraPluginDirs: [effectivePluginsDir],
            maxOldSpaceMb,
          })
          .catch(() => undefined);
        syncTrackedChildren();
        if (!stopping) {
          broadcastEvent({
            method: "ide.status",
            params: enrichIdeStatus(ideController.status()),
          });
        }
      }
    } else if (parsed.data.offlineMode !== undefined) {
      await modelHub.syncAgentProviders();
    }
    if (parsed.data.theme !== undefined || parsed.data.locale !== undefined) {
      if (agentController.status().state === "ready") {
        await modelHub.syncAgentProviders();
      }
    }
    return next;
  });

  handlers.set("editorSettings.get", () => readEditorSettings(theiaSettingsPath));

  handlers.set("editorSettings.set", (params) => {
    const parsed = EditorSettingsPatchSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for editorSettings.set", parsed.error.flatten());
    }
    return writeEditorSettingsPatch(theiaSettingsPath, parsed.data);
  });

  handlers.set("onboarding.discover", () =>
    discoverExternalEditors({
      ...(opts.homeDir !== undefined ? { homeDir: opts.homeDir } : {}),
    }),
  );

  handlers.set("onboarding.import", async (params) => {
    const parsed = OnboardingImportParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for onboarding.import", parsed.error.flatten());
    }
    const effectiveHome = opts.homeDir ?? os.homedir();
    const vsixPluginsDir = effectivePluginsDir;
    const userSkillsDir = opts.userSkillsDir ?? path.join(effectiveHome, ".gaolda", "skills");
    const result = importExternalEditor(parsed.data, {
      ...(opts.homeDir !== undefined ? { homeDir: opts.homeDir } : {}),
      theiaSettingsPath,
      vsixPluginsDir,
      userSkillsDir,
      store: createMilestone3Store(requireDb()),
    });
    if (result.extensionsImported > 0) {
      await reloadIdeForPluginChange().catch(() => undefined);
    }
    return result;
  });

  handlers.set("ide.status", () => enrichIdeStatus(ideController.status()));

  handlers.set("ide.ensure", async (params) => {
    if (stopping) {
      throw new Error("Daemon is shutting down");
    }

    const parsed = IdeEnsureParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for ide.ensure", parsed.error.flatten());
    }

    let workspacePath: string | undefined;
    if (parsed.data.workspacePath !== undefined) {
      try {
        workspacePath = normalizeWorkspacePath(parsed.data.workspacePath);
      } catch (err) {
        throw new RpcParamsError(
          err instanceof Error ? err.message : "Invalid workspacePath for ide.ensure",
        );
      }
    }

    if (parsed.data.projectId !== undefined) {
      const project = requireRegistry().getById(parsed.data.projectId);
      if (!project) {
        throw new RpcParamsError(`Unknown projectId: ${parsed.data.projectId}`);
      }
      const normalizedProjectPath = normalizeWorkspacePath(project.path);
      if (workspacePath !== undefined && workspacePath !== normalizedProjectPath) {
        throw new RpcParamsError(
          `Conflicting workspacePath for projectId ${parsed.data.projectId}`,
        );
      }
      workspacePath = normalizedProjectPath;
      requireRegistry().touchLastOpened(project.id);
    }

    if (!workspacePath) {
      throw new RpcParamsError("ide.ensure requires either projectId or workspacePath");
    }

    if (stopping) {
      throw new Error("Daemon is shutting down");
    }

    // Chaos QA C11 guard: if real host is launching on a deleted/renamed directory, fail cleanly & hibernate
    if (!opts.ideController) {
      let dirExists = false;
      try {
        dirExists = fs.existsSync(workspacePath) && fs.statSync(workspacePath).isDirectory();
      } catch {
        dirExists = false;
      }
      if (!dirExists) {
        if (ideController.status().state !== "hibernated") {
          await ideController.hibernate().catch(() => undefined);
          broadcastEvent({
            method: "ide.status",
            params: IdeHostStatusSchema.parse(ideController.status()),
          });
        }
        throw new Error(
          `Workspace directory no longer exists on disk: "${workspacePath}". Re-open or remove this repository.`,
        );
      }
    }

    const { locale, theme, offlineMode } = getPersistedUiPreferences();
    const maxOldSpaceMb = resolveProfileHeapMb(getPersistedProfile() ?? "eco");
    const targetColorTheme = theme === "gaolda-light" ? "Gaolda Light" : "Gaolda Dark";
    try {
      syncEmbeddedWorkbenchDefaults(theiaSettingsPath, targetColorTheme);
    } catch {
      // Non-fatal if Theia config directory is read-only
    }
    const promoted = milestone3.getActivePromotedWorktree();
    if (promoted && normalizeWorkspacePath(promoted.path) !== workspacePath) {
      milestone3.clearPromotedWorktree();
    }
    const ensurePromise = ideController.ensureRunning(workspacePath, {
      locale,
      offlineMode,
      extraPluginDirs: [effectivePluginsDir],
      maxOldSpaceMb,
    });
    const initiatedStatus = IdeHostStatusSchema.parse(ideController.status());
    broadcastEvent({
      method: "ide.status",
      params:
        initiatedStatus.state === "hibernated"
          ? IdeHostStatusSchema.parse({
              state: "booting",
              url: null,
              workspacePath,
              pid: null,
            })
          : initiatedStatus,
    });

    try {
      await ensurePromise;
      if (stopping) {
        if (ideController.status().state !== "hibernated") {
          await ideController.hibernate().catch(() => undefined);
        }
        throw new Error("Daemon is shutting down");
      }

      const liveStatus = enrichIdeStatus(ideController.status());
      syncTrackedChildren();
      broadcastEvent({ method: "ide.status", params: liveStatus });
      return liveStatus;
    } catch (err) {
      if (!stopping) {
        const liveStatus = IdeHostStatusSchema.parse(ideController.status());
        broadcastEvent({ method: "ide.status", params: liveStatus });
      }
      throw err;
    }
  });

  handlers.set("ide.hibernate", async () => {
    try {
      await ideController.hibernate();
      syncTrackedChildren();
    } finally {
      if (!stopping) {
        const liveStatus = IdeHostStatusSchema.parse(ideController.status());
        broadcastEvent({ method: "ide.status", params: liveStatus });
      }
    }
    return IdeHostStatusSchema.parse(ideController.status());
  });

  handlers.set("agent.status", () => AgentHostStatusSchema.parse(agentController.status()));

  handlers.set("agent.ensure", async (params) => {
    if (stopping) {
      throw new Error("Daemon is shutting down");
    }

    const parsed = AgentEnsureParamsSchema.safeParse(params);
    if (!parsed.success) {
      throw new RpcParamsError("Invalid params for agent.ensure", parsed.error.flatten());
    }

    let workspacePath: string | undefined;
    if (parsed.data.workspacePath !== undefined) {
      try {
        workspacePath = normalizeAgentWorkspacePath(parsed.data.workspacePath);
      } catch (err) {
        throw new RpcParamsError(
          err instanceof Error ? err.message : "Invalid workspacePath for agent.ensure",
        );
      }
    }

    let resolvedProjectId: string | undefined = parsed.data.projectId;
    if (parsed.data.projectId !== undefined) {
      const project = requireRegistry().getById(parsed.data.projectId);
      if (!project) {
        throw new RpcParamsError(`Unknown projectId: ${parsed.data.projectId}`);
      }
      const normalizedProjectPath = normalizeAgentWorkspacePath(project.path);
      if (workspacePath !== undefined && workspacePath !== normalizedProjectPath) {
        throw new RpcParamsError(
          `Conflicting workspacePath for projectId ${parsed.data.projectId}`,
        );
      }
      workspacePath = normalizedProjectPath;
      requireRegistry().touchLastOpened(project.id);
    }

    if (!workspacePath) {
      const firstProject = requireRegistry().list()[0];
      if (firstProject) {
        workspacePath = normalizeAgentWorkspacePath(firstProject.path);
        resolvedProjectId = firstProject.id;
      } else {
        workspacePath = os.homedir();
      }
    } else if (!resolvedProjectId) {
      resolvedProjectId = deriveProjectId(workspacePath);
    }

    if (stopping) {
      throw new Error("Daemon is shutting down");
    }

    // Chaos QA C11 guard for agent workspace
    if (!opts.agentController && workspacePath) {
      let dirExists = false;
      try {
        dirExists = fs.existsSync(workspacePath) && fs.statSync(workspacePath).isDirectory();
      } catch {
        dirExists = false;
      }
      if (!dirExists) {
        if (agentController.status().state !== "hibernated") {
          await agentController.hibernate().catch(() => undefined);
          broadcastEvent({
            method: "agent.status",
            params: AgentHostStatusSchema.parse(agentController.status()),
          });
        }
        throw new Error(
          `Workspace directory no longer exists on disk: "${workspacePath}". Re-open or remove this repository.`,
        );
      }
    }

    const prefs = getPersistedUiPreferences();
    const maxOldSpaceMb = resolveProfileHeapMb(getPersistedProfile() ?? "eco");
    const dshProviderConfig = await modelHub.getAgentProviderConfig();
    if (stopping) {
      throw new Error("Daemon is shutting down");
    }
    const customSkillDirs = milestone3.getTrustedSkillDirs(resolvedProjectId);
    const enabledMcps = milestone3.listEnabledMcpSummary(resolvedProjectId);
    const mcpEnvOverlay: Record<string, string> =
      enabledMcps.length > 0 ? { GAOLDA_MCP_SERVERS_JSON: JSON.stringify(enabledMcps) } : {};

    const ensurePromise = agentController.ensureRunning(workspacePath, {
      ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
      locale: prefs.locale,
      theme: prefs.theme,
      offlineMode: prefs.offlineMode,
      maxOldSpaceMb,
      customSkillDirs,
      ...dshProviderConfig,
      providerEnv: {
        ...(dshProviderConfig.providerEnv ?? {}),
        ...mcpEnvOverlay,
      },
    });
    const initiatedStatus = AgentHostStatusSchema.parse(agentController.status());
    broadcastEvent({
      method: "agent.status",
      params:
        initiatedStatus.state === "hibernated"
          ? AgentHostStatusSchema.parse({
              state: "booting",
              url: null,
              workspacePath,
              pid: null,
              engine: "deepseek-harness",
            })
          : initiatedStatus,
    });

    try {
      await ensurePromise;
      if (stopping) {
        if (agentController.status().state !== "hibernated") {
          await agentController.hibernate().catch(() => undefined);
        }
        throw new Error("Daemon is shutting down");
      }

      const liveStatus = AgentHostStatusSchema.parse(agentController.status());
      syncTrackedChildren();
      broadcastEvent({ method: "agent.status", params: liveStatus });
      return liveStatus;
    } catch (err) {
      if (!stopping) {
        const liveStatus = AgentHostStatusSchema.parse(agentController.status());
        broadcastEvent({ method: "agent.status", params: liveStatus });
      }
      throw err;
    }
  });

  handlers.set("agent.hibernate", async () => {
    try {
      await agentController.hibernate();
      syncTrackedChildren();
    } finally {
      if (!stopping) {
        const liveStatus = AgentHostStatusSchema.parse(agentController.status());
        broadcastEvent({ method: "agent.status", params: liveStatus });
      }
    }
    return AgentHostStatusSchema.parse(agentController.status());
  });

  handlers.set("agent.clearSessions", async () => {
    await agentController.hibernate();
    const agentHarnessDir = path.join(baseDataDir, "agent-harness");
    for (const sub of ["sessions", "storages", "projects"]) {
      const target = path.join(agentHarnessDir, sub);
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    }
    const liveStatus = AgentHostStatusSchema.parse(agentController.status());
    if (!stopping) {
      broadcastEvent({ method: "agent.status", params: liveStatus });
    }
    return { cleared: true, agentStatus: liveStatus };
  });

  modelHub.registerHandlers((method, handler) => {
    handlers.set(method, handler);
  });

  milestone3.registerHandlers((method, handler) => {
    handlers.set(method, handler);
  });

  milestone4.registerHandlers((method, handler) => {
    handlers.set(method, handler);
  });

  return {
    start(): Promise<DaemonDiscovery> {
      if (discovery && !stopPromise) {
        return Promise.resolve(discovery);
      }
      if (startPromise) {
        return startPromise;
      }

      const priorStop = stopPromise;
      const myGeneration = ++generation;
      let myStart: Promise<DaemonDiscovery> | null = null;
      myStart = (async () => {
        try {
          if (priorStop) {
            await priorStop;
          }
          if (generation !== myGeneration) {
            throw new DaemonStartupAbortedError();
          }

          stopping = false;
          const token = generateBearerToken();
          activeToken = token;
          startedAtMs = Date.now();
          startedAtIso = new Date(startedAtMs).toISOString();
          let wroteDiscovery = false;

          try {
            await ensureSecureRunDir(runDir);
            if (generation !== myGeneration) {
              throw new DaemonStartupAbortedError();
            }

            await reapOrphanedChildren(runDir);
            db = openGaoldaDb(dbPath);
            reconcileInterruptedSessions(db);
            registry = new ProjectRegistry(db);
            modelHub.initOnStart(db);
            milestone3.initOnStart(db);

            wss = createBoundWss();

            await new Promise<void>((resolve, reject) => {
              const onError = (err: Error) => {
                httpServer.off("error", onError);
                reject(err);
              };
              httpServer.once("error", onError);
              httpServer.listen(0, DAEMON_HOST, () => {
                httpServer.off("error", onError);
                resolve();
              });
            });

            if (generation !== myGeneration) {
              throw new DaemonStartupAbortedError();
            }

            const addr = httpServer.address();
            if (!addr || typeof addr === "string" || addr.port <= 0) {
              throw new Error("Failed to determine loopback server port");
            }
            boundPort = addr.port;

            const nextDiscovery: DaemonDiscovery = {
              pid: process.pid,
              port: addr.port,
              host: DAEMON_HOST,
              token,
              startedAt: startedAtIso,
              protocolVersion: PROTOCOL_VERSION,
            };

            await writeDiscoveryFile(runDir, nextDiscovery);
            wroteDiscovery = true;

            if (generation !== myGeneration) {
              throw new DaemonStartupAbortedError();
            }

            discovery = nextDiscovery;
            return nextDiscovery;
          } catch (err) {
            discovery = null;
            activeToken = null;
            boundPort = 0;
            if (wroteDiscovery) {
              await removeDiscoveryFile(runDir, token);
            }
            await closeTransports();
            await modelHub.disposeOnStop().catch(() => undefined);
            await milestone3.disposeOnStop().catch(() => undefined);
            registry = null;
            if (db !== null) {
              db.close();
              db = null;
            }
            throw err;
          }
        } finally {
          if (startPromise === myStart) {
            startPromise = null;
          }
        }
      })();

      startPromise = myStart;
      return myStart;
    },

    stop,

    registerMethod(method: RpcMethod | (string & {}), handler: RpcMethodHandler): void {
      handlers.set(method, handler);
    },

    broadcastEvent,

    getDiscovery(): DaemonDiscovery | null {
      return discovery;
    },
  };
}
