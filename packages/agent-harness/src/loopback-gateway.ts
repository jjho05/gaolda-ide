import { timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

export const EMBED_QUERY_PARAM = "gaolda_embed";
export const EMBED_HEADER_NAME = "x-gaolda-embed";
const EMBED_COOKIE_NAME = "gaolda-embed";

export interface LoopbackGatewayHandle {
  port: number;
  url: string;
  close: () => Promise<void>;
}

/**
 * Constant-time verification for Gaolda's per-launch 256-bit embed secret.
 */
export function verifyEmbedSecret(
  presented: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (!presented || !expected || expected.length < 32) {
    return false;
  }
  const actualBuf = Buffer.from(presented, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.byteLength !== expectedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Extracts the signed `dsh-auth-*=<value>` cookie pair from `Set-Cookie` headers.
 */
export function extractDshAuthCookiePair(setCookie: string | string[] | undefined): string | null {
  if (!setCookie) {
    return null;
  }
  const entries = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const raw of entries) {
    const firstPart = raw.split(";")[0]?.trim() ?? "";
    if (firstPart.startsWith("dsh-auth-") && firstPart.includes("=")) {
      const value = firstPart.slice(firstPart.indexOf("=") + 1);
      if (value.length > 0) {
        return firstPart;
      }
    }
  }
  return null;
}

function getHeaderString(req: IncomingMessage, name: string): string | undefined {
  const val = req.headers[name];
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

function extractCookieValue(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === cookieName) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

function extractPresentedSecret(req: IncomingMessage, parsedUrl: URL): string | null {
  const fromHeader = getHeaderString(req, EMBED_HEADER_NAME);
  if (fromHeader) return fromHeader;
  const fromQuery = parsedUrl.searchParams.get(EMBED_QUERY_PARAM);
  if (fromQuery) return fromQuery;
  return extractCookieValue(getHeaderString(req, "cookie"), EMBED_COOKIE_NAME);
}

/**
 * Exchanges `dsh`'s one-time launch token URL over loopback to obtain its valid
 * signed `dsh-auth-*` cookie pair strictly in daemon memory.
 */
export async function exchangeDshLaunchToken(dshAuthUrl: string): Promise<string> {
  const res = await fetch(dshAuthUrl, {
    method: "GET",
    redirect: "manual",
  });
  await res.body?.cancel().catch(() => undefined);

  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const rawSetCookies =
    typeof getSetCookie === "function"
      ? getSetCookie.call(res.headers)
      : (res.headers.get("set-cookie") ?? undefined);
  const pair = extractDshAuthCookiePair(rawSetCookies);
  if (!pair) {
    throw new Error(`DeepSeek Harness launch token exchange failed (HTTP ${res.status})`);
  }
  return pair;
}

function stripEmbedParamRaw(rawUrl: string): string {
  const qIndex = rawUrl.indexOf("?");
  if (qIndex === -1 || !rawUrl.includes(`${EMBED_QUERY_PARAM}=`)) {
    return rawUrl;
  }
  const pathname = rawUrl.slice(0, qIndex);
  const query = rawUrl.slice(qIndex + 1);
  // Preserve non-standard combo-loader query strings (e.g. `??@scope/pkg/client.js&rev=...`) verbatim
  const cleanedParts = query.split("&").filter((part) => !part.startsWith(`${EMBED_QUERY_PARAM}=`));
  return cleanedParts.length > 0 ? `${pathname}?${cleanedParts.join("&")}` : pathname;
}

function isStaticPublicAssetPath(pathname: string): boolean {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/plugins/") ||
    pathname.startsWith("/resources/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/apple-touch-icon.png" ||
    pathname === "/favicon.svg" ||
    pathname === "/favicon-dark.svg" ||
    pathname === "/favicon.ico"
  );
}

/**
 * Starts an in-process `127.0.0.1` HTTP + WebSocket loopback gateway in front of `dsh`.
 * Enforces `timingSafeEqual` verification of the per-launch 256-bit `embedSecret` on all
 * protected routes (`/` + `/api/*` + WebSocket upgrades) and injects the server-held `dsh`
 * session cookie upstream so cross-origin WebView iframes (`tauri://localhost` / `localhost`)
 * work identically on macOS WKWebView, Linux WebKitGTK, and Windows WebView2 even when
 * third-party `SameSite=Strict` cookies are blocked.
 */
export async function startDshLoopbackGateway(opts: {
  upstreamPort: number;
  dshCookiePair: string;
  embedSecret: string;
}): Promise<LoopbackGatewayHandle> {
  const { upstreamPort, dshCookiePair, embedSecret } = opts;
  const upstreamHost = `127.0.0.1:${upstreamPort}`;
  const upstreamOrigin = `http://${upstreamHost}`;
  const activeSockets = new Set<Duplex>();

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? "/";
    const parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    const isPublicStatic = isStaticPublicAssetPath(parsedUrl.pathname);
    const isProtected = !isPublicStatic;

    if (isProtected) {
      const presented = extractPresentedSecret(req, parsedUrl);
      if (!verifyEmbedSecret(presented, embedSecret)) {
        res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("unauthorized");
        return;
      }
    }

    const upstreamPath = stripEmbedParamRaw(rawUrl);
    const forwardHeaders: Record<string, string | string[] | undefined> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (key.toLowerCase() === EMBED_HEADER_NAME) continue;
      forwardHeaders[key] = value;
    }
    forwardHeaders.host = upstreamHost;
    if (typeof forwardHeaders.referer === "string") {
      forwardHeaders.referer = forwardHeaders.referer.replace(
        /^http:\/\/127\.0\.0\.1:\d+/,
        upstreamOrigin,
      );
    }

    forwardHeaders.cookie = dshCookiePair;
    if (forwardHeaders.origin !== undefined || isProtected) {
      forwardHeaders.origin = upstreamOrigin;
    }
    if (forwardHeaders["sec-fetch-site"]) {
      forwardHeaders["sec-fetch-site"] = "same-origin";
    }

    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: upstreamPort,
        method: req.method,
        path: upstreamPath,
        headers: forwardHeaders,
      },
      (proxyRes) => {
        const responseHeaders: http.OutgoingHttpHeaders = {};
        for (const [key, value] of Object.entries(proxyRes.headers)) {
          if (key.toLowerCase() === "x-frame-options") continue;
          responseHeaders[key] = value;
        }
        if (parsedUrl.pathname === "/" && parsedUrl.searchParams.has(EMBED_QUERY_PARAM)) {
          const existing = responseHeaders["set-cookie"];
          const gaoldaCookie = `${EMBED_COOKIE_NAME}=${embedSecret}; Path=/; HttpOnly; SameSite=Lax`;
          if (Array.isArray(existing)) {
            responseHeaders["set-cookie"] = [...existing, gaoldaCookie];
          } else if (typeof existing === "string") {
            responseHeaders["set-cookie"] = [existing, gaoldaCookie];
          } else {
            responseHeaders["set-cookie"] = [gaoldaCookie];
          }
        }
        res.writeHead(proxyRes.statusCode ?? 502, responseHeaders);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("upstream unavailable");
      } else {
        res.destroy();
      }
    });

    req.pipe(proxyReq);
  });

  server.on("upgrade", (req: IncomingMessage, clientSocket: Duplex, head: Buffer) => {
    clientSocket.on("error", () => {
      // Ignore transient client disconnect errors
    });

    const rawUpgradeUrl = req.url ?? "/";
    const parsedUrl = new URL(rawUpgradeUrl, "http://127.0.0.1");
    const presented = extractPresentedSecret(req, parsedUrl);
    if (!verifyEmbedSecret(presented, embedSecret)) {
      clientSocket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }

    const upstreamPath = stripEmbedParamRaw(rawUpgradeUrl);
    const upstreamSocket = net.connect(upstreamPort, "127.0.0.1", () => {
      const lines: string[] = [`${req.method ?? "GET"} ${upstreamPath} HTTP/1.1`];
      const skip = new Set(["host", "origin", "cookie", "sec-fetch-site", EMBED_HEADER_NAME]);
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i];
        const value = req.rawHeaders[i + 1];
        if (!key || value === undefined) continue;
        if (skip.has(key.toLowerCase())) continue;
        lines.push(`${key}: ${value}`);
      }
      lines.push(`Host: ${upstreamHost}`);
      lines.push(`Origin: ${upstreamOrigin}`);
      lines.push("Sec-Fetch-Site: same-origin");
      lines.push(`Cookie: ${dshCookiePair}`);
      lines.push("", "");
      upstreamSocket.write(lines.join("\r\n"));
      if (head.length > 0) {
        upstreamSocket.write(head);
      }
      clientSocket.pipe(upstreamSocket);
      upstreamSocket.pipe(clientSocket);
    });

    activeSockets.add(clientSocket);
    activeSockets.add(upstreamSocket);

    const cleanup = () => {
      activeSockets.delete(clientSocket);
      activeSockets.delete(upstreamSocket);
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };

    upstreamSocket.on("error", cleanup);
    upstreamSocket.on("close", cleanup);
    clientSocket.on("close", cleanup);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr === "string" || addr.port <= 0) {
    server.close();
    throw new Error("Failed to bind Gaolda DSH loopback gateway");
  }

  const close = async (): Promise<void> => {
    for (const sock of activeSockets) {
      sock.destroy();
    }
    activeSockets.clear();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };

  return {
    port: addr.port,
    url: `http://127.0.0.1:${addr.port}/?${EMBED_QUERY_PARAM}=${encodeURIComponent(embedSecret)}`,
    close,
  };
}
