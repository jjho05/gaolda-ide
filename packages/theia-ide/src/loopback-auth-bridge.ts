import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

const THEIA_TOKEN_COOKIE_NAME = "theia-connection-token";
export const THEIA_EMBED_QUERY_PARAM = "gaolda_embed";
export const THEIA_EMBED_HEADER_NAME = "x-gaolda-embed";
const THEIA_EMBED_COOKIE_NAME = "gaolda-theia-embed";

const FRAME_ANCESTORS_CSP =
  "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* tauri://localhost http://tauri.localhost https://tauri.localhost";

const SAFE_PUBLIC_ASSET_PATH_RE =
  /^\/(?:[A-Za-z0-9._@-]+\/)*[A-Za-z0-9._@-]+\.(?:js|mjs|cjs|css|woff2?|ttf|otf|eot|svg|png|jpe?g|gif|ico|wasm)$/i;
const PROTECTED_PATH_PREFIXES = [
  "/services",
  "/socket.io",
  "/file",
  "/webview",
  "/mini-browser",
  "/hostedPlugin",
  "/endpoints",
  "/api",
] as const;

/**
 * Constant-time verification for Gaolda's per-launch 256-bit Theia embed secret.
 */
export function verifyTheiaEmbedSecret(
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

function getHeaderString(req: http.IncomingMessage, name: string): string | undefined {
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

function extractPresentedEmbedSecret(req: http.IncomingMessage, parsedUrl: URL): string | null {
  const fromHeader = getHeaderString(req, THEIA_EMBED_HEADER_NAME);
  if (fromHeader) return fromHeader;
  const fromQuery = parsedUrl.searchParams.get(THEIA_EMBED_QUERY_PARAM);
  if (fromQuery) return fromQuery;
  return extractCookieValue(getHeaderString(req, "cookie"), THEIA_EMBED_COOKIE_NAME);
}

function stripEmbedParamRaw(rawUrl: string): string {
  const qIndex = rawUrl.indexOf("?");
  if (qIndex === -1 || !rawUrl.includes(`${THEIA_EMBED_QUERY_PARAM}=`)) {
    return rawUrl;
  }
  const pathname = rawUrl.slice(0, qIndex);
  const query = rawUrl.slice(qIndex + 1);
  const kept = query
    .split("&")
    .filter((part) => part.length > 0 && !part.startsWith(`${THEIA_EMBED_QUERY_PARAM}=`));
  return kept.length > 0 ? `${pathname}?${kept.join("&")}` : pathname;
}

function isReadOnlyStaticAssetRequest(req: http.IncomingMessage, pathname: string): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return false;
  }
  if (pathname.includes("..")) {
    return false;
  }
  for (const prefix of PROTECTED_PATH_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return false;
    }
  }
  return SAFE_PUBLIC_ASSET_PATH_RE.test(pathname);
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
  const filtered = (existingCookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.length > 0 &&
        !part.startsWith(`${THEIA_TOKEN_COOKIE_NAME}=`) &&
        !part.startsWith(`${THEIA_EMBED_COOKIE_NAME}=`),
    );
  if (tokenValue) {
    filtered.push(`${THEIA_TOKEN_COOKIE_NAME}=${tokenValue}`);
  }
  return filtered.length > 0 ? filtered.join("; ") : undefined;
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

function buildTheiaEmbedBootstrapScript(): string {
  const paramJson = JSON.stringify(THEIA_EMBED_QUERY_PARAM);
  const headerJson = JSON.stringify(THEIA_EMBED_HEADER_NAME);
  return `<script>(function(){try{var cur=new URL(window.location.href);var secret=cur.searchParams.get(${paramJson})||window.sessionStorage.getItem("__gaolda_theia_embed")||"";if(!secret)return;try{window.sessionStorage.setItem("__gaolda_theia_embed",secret);}catch(_){}if(cur.searchParams.has(${paramJson})){cur.searchParams.delete(${paramJson});window.history.replaceState(null,"",cur.pathname+cur.search+cur.hash);}var origFetch=window.fetch&&window.fetch.bind(window);if(origFetch){window.fetch=function(input,init){try{var u=typeof input==="string"?new URL(input,window.location.origin):(input instanceof URL?input:new URL(input.url,window.location.origin));if(u.origin===window.location.origin){var nextInit=Object.assign({},init||{});var hdrs=new Headers(nextInit.headers||(typeof input!=="string"&&!(input instanceof URL)?input.headers:undefined));hdrs.set(${headerJson},secret);nextInit.headers=hdrs;return origFetch(input,nextInit);}}catch(_){}return origFetch(input,init);};}var XHR=window.XMLHttpRequest;if(XHR&&XHR.prototype){var origOpen=XHR.prototype.open;var origSend=XHR.prototype.send;XHR.prototype.open=function(m,url){this.__gaoldaSameOrigin=false;try{var u=new URL(String(url),window.location.origin);if(u.origin===window.location.origin){this.__gaoldaSameOrigin=true;}}catch(_){}return origOpen.apply(this,arguments);};XHR.prototype.send=function(){if(this.__gaoldaSameOrigin){try{this.setRequestHeader(${headerJson},secret);}catch(_){}}return origSend.apply(this,arguments);};}var OrigWS=window.WebSocket;if(OrigWS){var PatchedWS=function(url,protocols){var finalUrl=url;try{var wu=new URL(String(url),window.location.origin.replace(/^http/,"ws"));if(wu.host===window.location.host&&!wu.searchParams.has(${paramJson})){wu.searchParams.set(${paramJson},secret);finalUrl=wu.toString();}}catch(_){}return protocols!==undefined?new OrigWS(finalUrl,protocols):new OrigWS(finalUrl);};PatchedWS.prototype=OrigWS.prototype;PatchedWS.CONNECTING=OrigWS.CONNECTING;PatchedWS.OPEN=OrigWS.OPEN;PatchedWS.CLOSING=OrigWS.CLOSING;PatchedWS.CLOSED=OrigWS.CLOSED;window.WebSocket=PatchedWS;}var parentOrigin=null;try{if(document.referrer){var ru=new URL(document.referrer);var h=ru.hostname.toLowerCase();if((ru.protocol==="tauri:"&&h==="localhost")||((ru.protocol==="http:"||ru.protocol==="https:")&&(h==="localhost"||h==="127.0.0.1"||h==="tauri.localhost"||h==="[::1]"||h==="::1"))){parentOrigin=ru.origin;}}}catch(_){}if(parentOrigin&&window.parent&&window.parent!==window){window.addEventListener("keydown",function(e){if(!(e.metaKey||e.ctrlKey))return;var k=String(e.key||"").toLowerCase();var c=String(e.code||"");var action=null;if(!e.altKey&&e.shiftKey&&(k==="p"||c==="KeyP")){action="command-palette";}else if(!e.altKey&&!e.shiftKey&&(k===","||c==="Comma")){action="toggle-settings";}else if(!e.altKey&&!e.shiftKey&&(k==="o"||c==="KeyO")){action="open-folder";}else if(e.altKey&&!e.shiftKey){if(k==="1"||c==="Digit1")action="mode-ide";else if(k==="2"||c==="Digit2")action="mode-ide-only";else if(k==="3"||c==="Digit3")action="mode-agents";else if(k==="l"||c==="KeyL")action="toggle-agent-panel";else if(k==="k"||c==="KeyK")action="cursor-inline";else if(k==="i"||c==="KeyI")action="cursor-composer";else if(k==="j"||c==="KeyJ")action="terminal-deck";else if(k==="b"||c==="KeyB")action="toggle-sidebar";else if(k==="p"||c==="KeyP")action="browser-preview";else if(k==="g"||c==="KeyG")action="spec-graph";else if(k==="w"||c==="KeyW")action="worktrees";else if(k==="m"||c==="KeyM")action="model-hub";}if(action){e.preventDefault();e.stopPropagation();window.parent.postMessage({type:"gaolda:shortcut",action:action},parentOrigin);}},true);}}catch(_){}})();</script>`;
}

function injectHtmlBootstrapScript(html: string): string {
  const script = buildTheiaEmbedBootstrapScript();
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch && headMatch.index !== undefined) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertAt)}${script}${html.slice(insertAt)}`;
  }
  return `${script}${html}`;
}

function rewriteUpstreamHeaders(
  incoming: http.IncomingHttpHeaders,
  bridgePort: number,
  targetPort: number,
  tokenValue: string | null,
  forceIdentityEncoding = false,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (
      lower === "host" ||
      lower === "origin" ||
      lower === "referer" ||
      lower === "cookie" ||
      lower === THEIA_EMBED_HEADER_NAME
    ) {
      continue;
    }
    if (forceIdentityEncoding && lower === "accept-encoding") {
      continue;
    }
    headers[key] = value;
  }

  if (forceIdentityEncoding) {
    headers["accept-encoding"] = "identity";
  }

  headers.host = `127.0.0.1:${targetPort}`;
  if (incoming.origin) {
    headers.origin = `http://127.0.0.1:${targetPort}`;
  }
  if (typeof incoming.referer === "string") {
    const bridgePrefixIp = `http://127.0.0.1:${bridgePort}`;
    const bridgePrefixLocal = `http://localhost:${bridgePort}`;
    if (incoming.referer.startsWith(bridgePrefixIp)) {
      headers.referer = stripEmbedParamRaw(
        `http://127.0.0.1:${targetPort}${incoming.referer.slice(bridgePrefixIp.length)}`,
      );
    } else if (incoming.referer.startsWith(bridgePrefixLocal)) {
      headers.referer = stripEmbedParamRaw(
        `http://127.0.0.1:${targetPort}${incoming.referer.slice(bridgePrefixLocal.length)}`,
      );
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
  embedSecret?: string;
}

export interface LoopbackAuthBridge {
  port: number;
  embedSecret: string;
  url: string;
  setToken(token: string | null): void;
  close(): Promise<void>;
}

/**
 * Loopback reverse proxy that enforces a per-launch 256-bit `embedSecret` (closing local RCE
 * without an `Origin` header) and bridges Eclipse Theia's `SameSite=Strict` `theia-connection-token`
 * cookie server-side on `127.0.0.1` so cross-scheme/cross-site WebView iframes
 * (`tauri://localhost`, `http://tauri.localhost`, `http://localhost:5173`) can connect to
 * Socket.IO and WebSockets even when WKWebView/Safari drops third-party iframe cookies.
 */
export async function startLoopbackAuthBridge(
  opts: LoopbackAuthBridgeOptions,
): Promise<LoopbackAuthBridge> {
  const { targetPort } = opts;
  const embedSecret = opts.embedSecret ?? randomBytes(32).toString("hex");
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

    const rawUrl = req.url ?? "/";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad request");
      return;
    }

    const isStaticAsset = isReadOnlyStaticAssetRequest(req, parsedUrl.pathname);
    if (!isStaticAsset) {
      const presented = extractPresentedEmbedSecret(req, parsedUrl);
      if (!verifyTheiaEmbedSecret(presented, embedSecret)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden: missing or invalid embed secret");
        return;
      }
    }

    const acceptHeader = String(req.headers.accept ?? "").toLowerCase();
    const mayBeHtml =
      !isStaticAsset &&
      (parsedUrl.pathname === "/" ||
        parsedUrl.pathname.endsWith(".html") ||
        acceptHeader.includes("text/html"));

    const upstreamPath = stripEmbedParamRaw(rawUrl);
    const upstreamHeaders = rewriteUpstreamHeaders(
      req.headers,
      bridgePort,
      targetPort,
      capturedToken,
      mayBeHtml,
    );

    const upstreamReq = http.request(
      {
        host: "127.0.0.1",
        port: targetPort,
        method: req.method,
        path: upstreamPath,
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
        const contentEncoding = String(upstreamRes.headers["content-encoding"] ?? "").toLowerCase();
        const isUncompressedHtml =
          contentType.includes("text/html") &&
          (contentEncoding === "" || contentEncoding === "identity");

        if (contentType.includes("text/html")) {
          const existingCsp = outHeaders["content-security-policy"];
          if (typeof existingCsp === "string" && existingCsp.trim().length > 0) {
            outHeaders["content-security-policy"] = existingCsp.includes("frame-ancestors")
              ? existingCsp
              : `${existingCsp}; ${FRAME_ANCESTORS_CSP}`;
          } else {
            outHeaders["content-security-policy"] = FRAME_ANCESTORS_CSP;
          }

          if (parsedUrl.searchParams.has(THEIA_EMBED_QUERY_PARAM)) {
            const embedCookie = `${THEIA_EMBED_COOKIE_NAME}=${embedSecret}; Path=/; HttpOnly; SameSite=Lax`;
            const existingCookies = outHeaders["set-cookie"];
            if (Array.isArray(existingCookies)) {
              outHeaders["set-cookie"] = [...existingCookies, embedCookie];
            } else if (typeof existingCookies === "string") {
              outHeaders["set-cookie"] = [existingCookies, embedCookie];
            } else {
              outHeaders["set-cookie"] = [embedCookie];
            }
          }
        }

        if (isUncompressedHtml) {
          const chunks: Buffer[] = [];
          upstreamRes.on("data", (chunk: Buffer | string) => {
            chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
          });
          upstreamRes.on("end", () => {
            const html = Buffer.concat(chunks).toString("utf8");
            const injected = injectHtmlBootstrapScript(html);
            const buf = Buffer.from(injected, "utf8");
            const { "transfer-encoding": _te, ...cleanOutHeaders } = outHeaders;
            cleanOutHeaders["content-length"] = String(buf.byteLength);
            res.writeHead(
              upstreamRes.statusCode ?? 502,
              upstreamRes.statusMessage,
              cleanOutHeaders,
            );
            res.end(buf);
          });
          upstreamRes.on("error", () => {
            if (!res.headersSent) {
              res.writeHead(502, { "Content-Type": "text/plain" });
            }
            res.end("IDE host unavailable");
          });
          return;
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

    const rawUpgradeUrl = req.url ?? "/";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUpgradeUrl, "http://127.0.0.1");
    } catch {
      clientSocket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const presented = extractPresentedEmbedSecret(req, parsedUrl);
    if (!verifyTheiaEmbedSecret(presented, embedSecret)) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const upstreamPath = stripEmbedParamRaw(rawUpgradeUrl);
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
      const headerLines: string[] = [`${req.method ?? "GET"} ${upstreamPath} HTTP/1.1`];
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
    embedSecret,
    url: `http://127.0.0.1:${bridgePort}/?${THEIA_EMBED_QUERY_PARAM}=${encodeURIComponent(embedSecret)}`,
    setToken(token: string | null) {
      capturedToken = token;
    },
    close,
  };
}
