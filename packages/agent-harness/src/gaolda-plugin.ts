import type { Context } from "@deepseek-ai/cordis";
import { EMBED_HEADER_NAME, EMBED_QUERY_PARAM } from "./loopback-gateway.js";

export const name = "gaolda-bridge";
export const inject = ["webServer"] as const;

interface IndexInjection {
  kind: "style" | "html";
  text?: string;
  placement?: "head" | "body";
  html?: string;
}

interface DshContextLike {
  on(
    event: "webserver/index-inject",
    listener: (table: IndexInjection[], peer: unknown) => void,
  ): () => boolean;
}

function buildP2ThemeCss(themeId: string): string {
  const darkOverride = `
body[data-ds-dark-theme],
body[data-gaolda-theme="gaolda-dark"] {
  --dsw-alias-bg-base: #0E1014 !important;
  --dsw-alias-bg-document-preview: #0E1014 !important;
  --dsw-alias-bg-layer-1: #14171D !important;
  --dsw-alias-bg-layer-2: #1B2029 !important;
  --dsw-alias-bg-layer-3: #222834 !important;
  --dsw-alias-bg-module-platform: #14171D !important;
  --dsw-alias-bg-multi-select: #1E2530 !important;
  --dsw-alias-bg-overlay: #1B2029 !important;
  --dsw-alias-card-fill: #14171D !important;
  --dsw-alias-card-fill-hover: #1B2029 !important;
  --dsw-alias-hovercard-bg: #1B2029 !important;
  --dsw-alias-border-l1: rgba(255, 255, 255, 0.08) !important;
  --dsw-alias-border-l2: rgba(255, 255, 255, 0.14) !important;
  --dsw-alias-border-l3: rgba(255, 255, 255, 0.18) !important;
  --dsw-alias-border-selected: #38BDF8 !important;
  --dsw-alias-brand-primary-new-colorprimary-new-color: #38BDF8 !important;
  --dsw-static-deepseek-400: #7DD3FC !important;
  --dsw-static-deepseek-450: #38BDF8 !important;
  --dsw-static-deepseek-500: #0284C7 !important;
  --dsw-static-deepseek-600: #0369A1 !important;
  --dsw-alias-label-primary: #ECEEF2 !important;
  --dsw-alias-label-secondary: #939AA8 !important;
  --dsw-alias-label-tertiary: #636B7A !important;
  --dsw-specific-sidebar-fill: #14171D !important;
  --dsw-specific-sidebar-nav-item-active: #1E2530 !important;
  --dsw-specific-sidebar-nav-item-active-accent: #1B2029 !important;
  --dsw-specific-input-major: #14171D !important;
  --dsw-specific-bubble: #1B2029 !important;
  --dsw-specific-bubble-highlight: #222834 !important;
  --dsw-specific-selector: #1B2029 !important;
  --dsw-specific-tip: #1B2029 !important;
  --dsw-menu-surface-fill: rgba(20, 23, 29, 0.96) !important;
  --dsw-alias-menu-group-header-fill: rgba(20, 23, 29, 0.98) !important;
  --dsw-specific-menu: rgba(20, 23, 29, 0.96) !important;
  background-color: #0E1014 !important;
  color: #ECEEF2 !important;
}
body:not([data-ds-dark-theme])[data-gaolda-theme="gaolda-light"] {
  --dsw-alias-bg-base: #FFFFFF !important;
  --dsw-alias-bg-layer-1: #F4F3EF !important;
  --dsw-alias-bg-layer-2: #ECEAE3 !important;
  --dsw-alias-card-fill: #F8F7F4 !important;
  --dsw-alias-border-selected: #0284C7 !important;
  --dsw-alias-brand-primary-new-colorprimary-new-color: #0284C7 !important;
  --dsw-static-deepseek-450: #0284C7 !important;
  --dsw-static-deepseek-500: #0369A1 !important;
  --dsw-specific-sidebar-fill: #F4F3EF !important;
  --dsw-specific-input-major: #FFFFFF !important;
  --dsw-specific-selector: #ECEAE3 !important;
  background-color: #FFFFFF !important;
}
`;

  const initialBg = themeId === "gaolda-light" ? "#FFFFFF" : "#0E1014";
  return `html, body { background-color: ${initialBg}; }${darkOverride}`;
}

function buildEmbedBootstrapScript(themeId: string): string {
  const isDark = themeId !== "gaolda-light";
  const themeJson = JSON.stringify(themeId);
  const paramJson = JSON.stringify(EMBED_QUERY_PARAM);
  const headerJson = JSON.stringify(EMBED_HEADER_NAME);

  return `<script>(function(){
  var theme = ${themeJson};
  var isDark = ${isDark ? "true" : "false"};
  document.title = "Gaolda Agents";
  var bodyObserverAttached = false;
  function applyTheme() {
    if (!document.body) return;
    if (document.body.getAttribute("data-gaolda-theme") !== theme) {
      document.body.setAttribute("data-gaolda-theme", theme);
    }
    if (isDark) {
      if (!document.body.hasAttribute("data-ds-dark-theme")) {
        document.body.setAttribute("data-ds-dark-theme", "");
      }
      document.documentElement.style.colorScheme = "dark";
    } else {
      if (document.body.hasAttribute("data-ds-dark-theme")) {
        document.body.removeAttribute("data-ds-dark-theme");
      }
      document.documentElement.style.colorScheme = "light";
    }
    if (!bodyObserverAttached) {
      bodyObserverAttached = true;
      var bodyMo = new MutationObserver(function() { applyTheme(); });
      bodyMo.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme", "data-gaolda-theme"] });
    }
  }
  if (document.body) { applyTheme(); } else { document.addEventListener("DOMContentLoaded", applyTheme); }
  var mo = new MutationObserver(function() {
    if (document.body) {
      applyTheme();
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: false });
  try {
    var cur = new URL(window.location.href);
    var secret = cur.searchParams.get(${paramJson}) || window.sessionStorage.getItem("__gaolda_embed_secret") || "";
    if (secret) {
      try { window.sessionStorage.setItem("__gaolda_embed_secret", secret); } catch (_) {}
      if (cur.searchParams.has(${paramJson})) {
        cur.searchParams.delete(${paramJson});
        window.history.replaceState(null, "", cur.pathname + cur.search + cur.hash);
      }
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        try {
          var targetUrl = typeof input === "string"
            ? new URL(input, window.location.origin)
            : (input instanceof URL ? input : new URL(input.url, window.location.origin));
          if (targetUrl.origin === window.location.origin) {
            var nextInit = Object.assign({}, init || {});
            var headers = new Headers(nextInit.headers || (typeof input !== "string" && !(input instanceof URL) ? input.headers : undefined));
            headers.set(${headerJson}, secret);
            nextInit.headers = headers;
            return origFetch(input, nextInit);
          }
        } catch (_) {}
        return origFetch(input, init);
      };
      var OrigWebSocket = window.WebSocket;
      if (OrigWebSocket) {
        var PatchedWebSocket = function(url, protocols) {
          var finalUrl = url;
          try {
            var wsUrl = new URL(String(url), window.location.origin.replace(/^http/, "ws"));
            if (wsUrl.host === window.location.host && !wsUrl.searchParams.has(${paramJson})) {
              wsUrl.searchParams.set(${paramJson}, secret);
              finalUrl = wsUrl.toString();
            }
          } catch (_) {}
          return protocols !== undefined ? new OrigWebSocket(finalUrl, protocols) : new OrigWebSocket(finalUrl);
        };
        PatchedWebSocket.prototype = OrigWebSocket.prototype;
        PatchedWebSocket.CONNECTING = OrigWebSocket.CONNECTING;
        PatchedWebSocket.OPEN = OrigWebSocket.OPEN;
        PatchedWebSocket.CLOSING = OrigWebSocket.CLOSING;
        PatchedWebSocket.CLOSED = OrigWebSocket.CLOSED;
        window.WebSocket = PatchedWebSocket;
      }
    }
    if (window.parent && window.parent !== window) {
      window.addEventListener("keydown", function(ev) {
        var mod = ev.metaKey || ev.ctrlKey;
        if (!mod || ev.altKey) return;
        var k = (ev.key || "").toLowerCase();
        if ((!ev.shiftKey && k === ",") || (ev.shiftKey && k === "j")) {
          ev.preventDefault();
          ev.stopPropagation();
          window.parent.postMessage({ type: "gaolda:shortcut", action: "toggle-settings" }, "*");
        } else if (!ev.shiftKey && k === "e") {
          ev.preventDefault();
          ev.stopPropagation();
          window.parent.postMessage({ type: "gaolda:shortcut", action: "toggle-mode" }, "*");
        }
      }, true);
    }
  } catch (_) {}
})();</script>`;
}

/**
 * Official Cordis plugin mounted by `@gaolda/agent-harness`.
 * Uses `webserver/index-inject` exclusively (zero private internals) to apply Gaolda's P2
 * Graphite Dark / Warm Paper Light theme tokens and attach `X-Gaolda-Embed` to same-origin
 * fetch/WebSocket traffic through the authenticated loopback gateway.
 */
export function apply(rawCtx: Context): void {
  const ctx = rawCtx as unknown as DshContextLike;
  const themeId = process.env.GAOLDA_THEME ?? "gaolda-dark";

  ctx.on("webserver/index-inject", (table) => {
    table.push({
      kind: "style",
      text: buildP2ThemeCss(themeId),
    });
    table.push({
      kind: "html",
      placement: "head",
      html: buildEmbedBootstrapScript(themeId),
    });
  });
}
