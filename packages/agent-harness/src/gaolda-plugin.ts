import type { Context } from "@deepseek-ai/cordis";
import { EMBED_HEADER_NAME, EMBED_QUERY_PARAM } from "./loopback-gateway.js";

export const name = "gaolda-bridge";
export const inject = {
  required: ["webServer"],
  optional: ["workspaceRegistry"],
} as const;

interface WorkspaceRegistryLike {
  create(dirPath: string, title?: string): Promise<unknown>;
  list?: () => unknown[];
}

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
  inject?(
    deps: readonly string[],
    callback: (scoped: { workspaceRegistry?: WorkspaceRegistryLike }) => void,
  ): void;
  workspaceRegistry?: WorkspaceRegistryLike;
}

function buildGaoldaMarkDataUri(isLight: boolean): string {
  const frame = isLight ? "%2314171D" : "%23E5E8EE";
  const core = isLight ? "%230284C7" : "%2338BDF8";
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none'%3E%3Cpath d='M14.2 3.2H8.2A5 5 0 0 0 3.2 8.2v7.6a5 5 0 0 0 5 5h7.6a5 5 0 0 0 5-5V9.8h-3.2v6a1.8 1.8 0 0 1-1.8 1.8H8.2a1.8 1.8 0 0 1-1.8-1.8V8.2a1.8 1.8 0 0 1 1.8-1.8h6V3.2Z' fill='${frame}'/%3E%3Crect x='9.6' y='9.6' width='4.8' height='4.8' rx='1.35' fill='${core}'/%3E%3C/svg%3E")`;
}

function buildP2ThemeCss(themeId: string, locale: string): string {
  const isLight = themeId === "gaolda-light";
  const markUri = buildGaoldaMarkDataUri(isLight);
  const heroHeadline = locale === "en" ? "What shall we build?" : "¿Qué construimos?";
  const brandCss = `
/* Replace DeepSeek whale fallback & local-build version badge cleanly via CSS (zero React DOM mutation) */
[class*="brandMark"] > *,
[class*="railMark"] > *,
[class*="fishHitbox"] > * {
  display: none !important;
}
[class*="brandMark"],
[class*="railMark"] {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 20px !important;
  height: 20px !important;
  background: ${markUri} no-repeat center / contain !important;
}
[class*="fishHitbox"] {
  display: inline-flex !important;
  width: 30px !important;
  height: 30px !important;
  background: ${markUri} no-repeat center / contain !important;
}
[class*="brandName"] > * {
  display: none !important;
}
[class*="brandName"]::after {
  content: "Gaolda";
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--dsw-alias-label-primary, #ECEEF2);
}
[class*="titleGroup"] > * {
  display: none !important;
}
[class*="titleGroup"]::after {
  content: ${JSON.stringify(heroHeadline)};
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--dsw-alias-label-primary, #ECEEF2);
}
`;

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

  const initialBg = isLight ? "#FFFFFF" : "#0E1014";
  return `html, body { background-color: ${initialBg}; }${darkOverride}${brandCss}`;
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
    document.title = "Gaolda Agents";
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
      var resolveParentTargetOrigin = function() {
        try {
          if (document.referrer) {
            var ref = new URL(document.referrer);
            var h = ref.hostname.toLowerCase();
            if (
              (ref.protocol === "tauri:" && h === "localhost") ||
              ((ref.protocol === "http:" || ref.protocol === "https:") &&
                (h === "tauri.localhost" || h === "localhost" || h === "127.0.0.1"))
            ) {
              return ref.origin;
            }
          }
        } catch (_) {}
        return null;
      };
      var sendShortcut = function(action) {
        var targetOrigin = resolveParentTargetOrigin();
        if (!targetOrigin) return;
        window.parent.postMessage({ type: "gaolda:shortcut", action: action }, targetOrigin);
      };
      window.addEventListener("keydown", function(ev) {
        var mod = ev.metaKey || ev.ctrlKey;
        if (!mod) return;
        var k = (ev.key || "").toLowerCase();
        var code = ev.code || "";
        if (!ev.altKey && ev.shiftKey && k === "p") {
          ev.preventDefault();
          ev.stopPropagation();
          sendShortcut("command-palette");
        } else if (!ev.altKey && ((!ev.shiftKey && k === ",") || (ev.shiftKey && k === "j"))) {
          ev.preventDefault();
          ev.stopPropagation();
          sendShortcut("toggle-settings");
        } else if (!ev.altKey && !ev.shiftKey && k === "o") {
          ev.preventDefault();
          ev.stopPropagation();
          sendShortcut("open-folder");
        } else if (ev.altKey && !ev.shiftKey) {
          if (k === "1" || code === "Digit1") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("mode-ide");
          } else if (k === "2" || code === "Digit2") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("mode-ide-only");
          } else if (k === "3" || code === "Digit3") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("mode-agents");
          } else if (k === "b" || code === "KeyB") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("toggle-sidebar");
          } else if (k === "l" || code === "KeyL") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("toggle-agent-panel");
          } else if (k === "k" || code === "KeyK") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("cursor-inline");
          } else if (k === "i" || code === "KeyI") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("cursor-composer");
          } else if (k === "j" || code === "KeyJ") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("terminal-deck");
          } else if (k === "p" || code === "KeyP") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("browser-preview");
          } else if (k === "g" || code === "KeyG") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("spec-graph");
          } else if (k === "w" || code === "KeyW") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("worktrees");
          } else if (k === "m" || code === "KeyM") {
            ev.preventDefault();
            ev.stopPropagation();
            sendShortcut("model-hub");
          }
        }
      }, true);
    }
  } catch (_) {}
})();</script>`;
}

/**
 * Official Cordis plugin mounted by `@gaolda/agent-harness`.
 * Uses `webserver/index-inject` exclusively (zero private internals) to apply Gaolda's P2
 * Graphite Dark / Warm Paper Light theme tokens, brand mark, and attach `X-Gaolda-Embed` to
 * same-origin fetch/WebSocket traffic through the authenticated loopback gateway.
 */
export function apply(rawCtx: Context): void {
  const ctx = rawCtx as unknown as DshContextLike;
  const themeId = process.env.GAOLDA_THEME ?? "gaolda-dark";
  const locale = process.env.GAOLDA_LOCALE ?? "es";

  ctx.on("webserver/index-inject", (table) => {
    table.push({
      kind: "style",
      text: buildP2ThemeCss(themeId, locale),
    });
    table.push({
      kind: "html",
      placement: "head",
      html: buildEmbedBootstrapScript(themeId),
    });
  });

  // Automatically register Gaolda's active project folder in DSH's workspaceRegistry
  // so users never hit an empty "Choose workspace" dead end.
  const workspacePath = (process.env.GAOLDA_WORKSPACE_PATH || process.cwd() || "").trim();
  const ensureWorkspaceRegistered = (registry: WorkspaceRegistryLike | undefined) => {
    if (!registry || !workspacePath) return;
    void registry.create(workspacePath).catch(() => {
      // Non-fatal: workspace may already exist or path may not be canonicalizable in test mocks
    });
  };
  if (ctx.workspaceRegistry) {
    ensureWorkspaceRegistered(ctx.workspaceRegistry);
  } else if (typeof ctx.inject === "function") {
    ctx.inject(["workspaceRegistry"], (scoped) => {
      ensureWorkspaceRegistered(scoped.workspaceRegistry);
    });
  }
}
