import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

const THEIA_TOKEN_COOKIE_NAME = "theia-connection-token";

const FRAME_ANCESTORS_CSP =
  "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* tauri://localhost http://tauri.localhost https://tauri.localhost";

/**
 * Extracts `theia-connection-token` value from one or more `Set-Cookie` headers.
 */
export function extractTheiaConnectionToken(
  setCookieHeaders: readonly string[] | string | undefined,
): string | null {
  if (!setCookieHeaders) {
    return null;
  }
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const raw of list) {
    const firstPart = raw.split(";", 1)[0]?.trim() ?? "";
    const prefix = `${THEIA_TOKEN_COOKIE_NAME}=`;
    if (firstPart.startsWith(prefix)) {
      const value = firstPart.slice(prefix.length).trim();
      if (value.length > 0) {
        return value;
      }
    }
  }
  return null;
}

function isAllowedBridgeOrigin(originHeader: string | undefined, bridgePort: number): boolean {
  if (!originHeader) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") {
    return false;
  }
  return parsed.host === `127.0.0.1:${bridgePort}` || parsed.host === `localhost:${bridgePort}`;
}

function mergeCookieHeader(
  existingCookie: string | undefined,
  tokenValue: string | null,
): string | undefined {
  if (!tokenValue) {
    return existingCookie;
  }
  const tokenPair = `${THEIA_TOKEN_COOKIE_NAME}=${tokenValue}`;
  if (!existingCookie || existingCookie.trim().length === 0) {
    return tokenPair;
  }
  const filtered = existingCookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !part.startsWith(`${THEIA_TOKEN_COOKIE_NAME}=`));
  filtered.push(tokenPair);
  return filtered.join("; ");
}

function stripTheiaTokenSetCookies(
  setCookies: string | string[] | undefined,
): string[] | undefined {
  if (!setCookies) {
    return undefined;
  }
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  const kept = list.filter((raw) => !raw.trim().startsWith(`${THEIA_TOKEN_COOKIE_NAME}=`));
  return kept.length > 0 ? kept : undefined;
}

function rewriteUpstreamHeaders(
  incoming: http.IncomingHttpHeaders,
  bridgePort: number,
  targetPort: number,
  tokenValue: string | null,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === "host" || lower === "origin" || lower === "referer" || lower === "cookie") {
      continue;
    }
    headers[key] = value;
  }

  headers.host = `127.0.0.1:${targetPort}`;
  if (incoming.origin) {
    headers.origin = `http://127.0.0.1:${targetPort}`;
  }
  if (typeof incoming.referer === "string") {
    const bridgePrefixIp = `http://127.0.0.1:${bridgePort}`;
    const bridgePrefixLocal = `http://localhost:${bridgePort}`;
    if (incoming.referer.startsWith(bridgePrefixIp)) {
      headers.referer = `http://127.0.0.1:${targetPort}${incoming.referer.slice(bridgePrefixIp.length)}`;
    } else if (incoming.referer.startsWith(bridgePrefixLocal)) {
      headers.referer = `http://127.0.0.1:${targetPort}${incoming.referer.slice(bridgePrefixLocal.length)}`;
    }
  }
  const mergedCookie = mergeCookieHeader(incoming.cookie, tokenValue);
  if (mergedCookie) {
    headers.cookie = mergedCookie;
  }
  return headers;
}

export interface LoopbackAuthBridgeOptions {
  targetPort: number;
  initialToken?: string | null;
}

export interface LoopbackAuthBridge {
  port: number;
  setToken(token: string | null): void;
  close(): Promise<void>;
}

/**
 * Loopback reverse proxy that bridges Eclipse Theia's `SameSite=Strict` `theia-connection-token`
 * cookie server-side on `127.0.0.1` so cross-scheme/cross-site WebView iframes
 * (`tauri://localhost`, `http://tauri.localhost`, `http://localhost:5173`) can connect to
 * Socket.IO and WebSockets even when WKWebView/Safari drops third-party iframe cookies.
 */
export async function startLoopbackAuthBridge(
  opts: LoopbackAuthBridgeOptions,
): Promise<LoopbackAuthBridge> {
  const { targetPort } = opts;
  let capturedToken: string | null = opts.initialToken ?? null;
  let bridgePort = 0;
  let closing = false;
  const activeSockets = new Set<Duplex>();

  const trackSocket = (socket: Duplex) => {
    activeSockets.add(socket);
    socket.once("close", () => {
      activeSockets.delete(socket);
    });
  };

  const server = http.createServer((req, res) => {
    if (closing) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("IDE bridge closing");
      return;
    }

    if (!isAllowedBridgeOrigin(req.headers.origin, bridgePort)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden origin");
      return;
    }

    const upstreamHeaders = rewriteUpstreamHeaders(
      req.headers,
      bridgePort,
      targetPort,
      capturedToken,
    );

    const upstreamReq = http.request(
      {
        host: "127.0.0.1",
        port: targetPort,
        method: req.method,
        path: req.url ?? "/",
        headers: upstreamHeaders,
      },
      (upstreamRes) => {
        const freshToken = extractTheiaConnectionToken(upstreamRes.headers["set-cookie"]);
        if (freshToken) {
          capturedToken = freshToken;
        }

        const outHeaders: http.OutgoingHttpHeaders = {};
        for (const [key, value] of Object.entries(upstreamRes.headers)) {
          if (value === undefined) continue;
          const lower = key.toLowerCase();
          if (lower === "set-cookie") {
            const kept = stripTheiaTokenSetCookies(value);
            if (kept) {
              outHeaders["set-cookie"] = kept;
            }
            continue;
          }
          if (lower === "x-frame-options") {
            continue;
          }
          outHeaders[key] = value;
        }

        const contentType = String(upstreamRes.headers["content-type"] ?? "").toLowerCase();
        if (contentType.includes("text/html")) {
          const existingCsp = outHeaders["content-security-policy"];
          if (typeof existingCsp === "string" && existingCsp.trim().length > 0) {
            outHeaders["content-security-policy"] = existingCsp.includes("frame-ancestors")
              ? existingCsp
              : `${existingCsp}; ${FRAME_ANCESTORS_CSP}`;
          } else {
            outHeaders["content-security-policy"] = FRAME_ANCESTORS_CSP;
          }
        }

        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.statusMessage, outHeaders);
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain" });
      }
      res.end("IDE host unavailable");
    });

    req.on("aborted", () => {
      upstreamReq.destroy();
    });

    req.pipe(upstreamReq);
  });

  server.on("connection", (socket) => {
    trackSocket(socket);
  });

  server.on("upgrade", (req, clientSocket, head) => {
    trackSocket(clientSocket);

    if (closing || !isAllowedBridgeOrigin(req.headers.origin, bridgePort)) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const upstreamSocket = net.connect(targetPort, "127.0.0.1");
    trackSocket(upstreamSocket);

    const teardown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };

    upstreamSocket.on("error", teardown);
    clientSocket.on("error", teardown);

    upstreamSocket.once("connect", () => {
      const upstreamHeaders = rewriteUpstreamHeaders(
        req.headers,
        bridgePort,
        targetPort,
        capturedToken,
      );
      const headerLines: string[] = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/1.1`];
      for (const [key, value] of Object.entries(upstreamHeaders)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) {
            headerLines.push(`${key}: ${item}`);
          }
        } else {
          headerLines.push(`${key}: ${String(value)}`);
        }
      }
      upstreamSocket.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) {
        upstreamSocket.write(head);
      }
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string" || address.port <= 0) {
        reject(new Error("Failed to bind loopback auth bridge port"));
        return;
      }
      bridgePort = address.port;
      resolve();
    });
  });

  server.unref();

  let closePromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }
    closing = true;
    closePromise = new Promise<void>((resolve) => {
      for (const sock of activeSockets) {
        sock.destroy();
      }
      activeSockets.clear();
      server.close(() => resolve());
    });
    return closePromise;
  };

  return {
    port: bridgePort,
    setToken(token: string | null) {
      capturedToken = token;
    },
    close,
  };
}
