import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  type DaemonDiscovery,
  DaemonStatusSchema,
  JSON_RPC_ERROR_CODES,
  type JsonRpcError,
  JsonRpcErrorSchema,
  type JsonRpcId,
  JsonRpcIdSchema,
  JsonRpcRequestSchema,
  type JsonRpcResponse,
  JsonRpcSuccessSchema,
  type RpcMethod,
} from "@gaolda/contracts";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import {
  DEFAULT_ALLOWED_ORIGINS,
  extractBearerToken,
  generateBearerToken,
  isOriginAllowed,
  removeDiscoveryFile,
  verifyBearerToken,
  writeDiscoveryFile,
} from "./auth.js";

const MAX_PAYLOAD_BYTES = 1024 * 1024;
const PROTOCOL_VERSION = "1.0";
const DAEMON_HOST = "127.0.0.1";

/**
 * Configuration options accepted by `createDaemonServer`.
 * Includes `dbPath` for Task 4 compatibility without breaking signature changes.
 */
export interface DaemonServerOptions {
  runDir?: string;
  dbPath?: string;
  allowedOrigins?: string[];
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

function writeHttpJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function writeUpgradeRejection(
  socket: import("node:stream").Duplex,
  statusCode: number,
  reason: string,
  extraHeader?: string,
): void {
  const headers = [
    `HTTP/1.1 ${statusCode} ${reason}`,
    "Connection: close",
    "Content-Type: text/plain; charset=utf-8",
    ...(extraHeader ? [extraHeader] : []),
    "",
    `${reason}\n`,
  ];
  socket.write(headers.join("\r\n"));
  socket.destroy();
}

/**
 * Creates a persistent loopback HTTP + WebSocket JSON-RPC 2.0 daemon server bound
 * strictly to `127.0.0.1` with Origin + constant-time Bearer token enforcement.
 */
export function createDaemonServer(opts: DaemonServerOptions = {}): DaemonServer {
  const runDir = opts.runDir ? path.resolve(opts.runDir) : getDefaultRunDir();
  const allowedOrigins = [...(opts.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS)];
  const handlers = new Map<string, RpcMethodHandler>();

  let discovery: DaemonDiscovery | null = null;
  let activeToken: string | null = null;
  let boundPort = 0;
  let startedAtMs = 0;
  let startedAtIso = "";
  let startPromise: Promise<DaemonDiscovery> | null = null;
  let stopPromise: Promise<void> | null = null;
  let shutdownTimer: ReturnType<typeof setTimeout> | null = null;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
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

    try {
      const result = await handler(params);
      return makeRpcSuccess(id, result);
    } catch (err) {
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

  const httpServer = http.createServer(async (req, res) => {
    const authResult = isAuthorizedRequest(req);
    if (!authResult.ok) {
      if (authResult.extraHeader) {
        res.setHeader("WWW-Authenticate", "Bearer");
      }
      writeHttpJson(res, authResult.status, { error: authResult.reason });
      return;
    }

    const pathname = getRequestPathname(req.url);
    if (pathname !== "/rpc") {
      writeHttpJson(res, 404, { error: "Not Found" });
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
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
    writeHttpJson(res, 200, response);
  });

  httpServer.on("upgrade", (req, socket, head) => {
    const authResult = isAuthorizedRequest(req);
    if (!authResult.ok) {
      writeUpgradeRejection(socket, authResult.status, authResult.reason, authResult.extraHeader);
      return;
    }

    if (getRequestPathname(req.url) !== "/ws") {
      writeUpgradeRejection(socket, 404, "Not Found");
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => {
    ws.on("error", () => {
      // ignore transient client socket errors
    });

    ws.on("message", async (raw) => {
      const response = await dispatchJsonRpc(rawDataToString(raw));
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(response));
      }
    });
  });

  async function closeTransports(): Promise<void> {
    for (const client of wss.clients) {
      try {
        client.close(1001, "Daemon shutting down");
      } catch {
        client.terminate();
      }
    }

    await new Promise<void>((resolve) => {
      const forceTimer = setTimeout(() => {
        for (const client of wss.clients) {
          client.terminate();
        }
        resolve();
      }, 150);
      forceTimer.unref?.();
      wss.close(() => {
        clearTimeout(forceTimer);
        resolve();
      });
    });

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

  async function stop(): Promise<void> {
    if (stopPromise) {
      return stopPromise;
    }
    stopPromise = (async () => {
      if (shutdownTimer !== null) {
        clearTimeout(shutdownTimer);
        shutdownTimer = null;
      }
      const tokenToMatch = discovery?.token ?? activeToken ?? undefined;
      discovery = null;
      activeToken = null;
      boundPort = 0;

      await removeDiscoveryFile(runDir, tokenToMatch);
      await closeTransports();
    })();
    return stopPromise;
  }

  // Register built-in Ring 2 daemon lifecycle handlers
  handlers.set("daemon.status", () => {
    const status = {
      pid: process.pid,
      port: discovery?.port ?? boundPort,
      host: DAEMON_HOST,
      startedAt: startedAtIso || new Date().toISOString(),
      uptimeMs: startedAtMs > 0 ? Math.max(0, Date.now() - startedAtMs) : 0,
      protocolVersion: PROTOCOL_VERSION,
      mode: "app" as const,
      activeProfile: "eco" as const,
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

  return {
    async start(): Promise<DaemonDiscovery> {
      if (discovery) {
        return discovery;
      }
      if (startPromise) {
        return startPromise;
      }

      stopPromise = null;
      startPromise = (async () => {
        const token = generateBearerToken();
        activeToken = token;
        startedAtMs = Date.now();
        startedAtIso = new Date(startedAtMs).toISOString();

        try {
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
          discovery = nextDiscovery;
          return nextDiscovery;
        } catch (err) {
          activeToken = null;
          boundPort = 0;
          await closeTransports();
          throw err;
        } finally {
          startPromise = null;
        }
      })();

      return startPromise;
    },

    stop,

    registerMethod(method: RpcMethod | (string & {}), handler: RpcMethodHandler): void {
      handlers.set(method, handler);
    },

    broadcastEvent(event: Record<string, unknown>): void {
      const payload = JSON.stringify(event);
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      }
    },

    getDiscovery(): DaemonDiscovery | null {
      return discovery;
    },
  };
}
