import fs from "node:fs";
import path from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { EMBED_HEADER_NAME, EMBED_QUERY_PARAM } from "./loopback-gateway.js";

export const name = "gaolda-bridge";
// Cordis v4 expects an array of required service names (or a serviceName -> config map).
// Optional services like `workspaceRegistry` are attached inside `apply()` via `ctx.inject(...)`.
export const inject = ["webServer"] as const;

export interface WorkspaceEntityLike {
  id: string;
  path: string;
  title: string;
  sessionIds: readonly string[];
}

export interface WorkspaceRegistryLike {
  create(dirPath: string, title?: string): Promise<WorkspaceEntityLike>;
  list(): readonly WorkspaceEntityLike[];
  delete(id: string): Promise<unknown>;
  insertBefore(id: string, beforeId?: string): Promise<unknown>;
}

interface IndexInjection {
  kind: "style" | "html";
  text?: string;
  placement?: "head" | "body";
  html?: string;
}

export interface ToolCallBlockLike {
  id?: string;
  name?: string;
  arguments?: unknown;
  [key: string]: unknown;
}

export interface ToolBatchInputLike {
  calls?: readonly ToolCallBlockLike[];
  [key: string]: unknown;
}

interface ToolsServiceLike {
  execute(input: ToolBatchInputLike): Promise<unknown>;
  [key: symbol]: unknown;
}

interface DshContextLike {
  on(
    event: "webserver/index-inject",
    listener: (table: IndexInjection[], peer: unknown) => void,
  ): () => boolean;
  inject?(
    deps: readonly string[],
    callback: (scoped: {
      workspaceRegistry?: WorkspaceRegistryLike;
      tools?: ToolsServiceLike;
    }) => void,
  ): void;
  workspaceRegistry?: WorkspaceRegistryLike;
  tools?: ToolsServiceLike;
  logger?: {
    warn?: (message: string, ...args: unknown[]) => void;
  };
}

const GAOLDA_TOOLS_SANITIZED = Symbol.for("gaolda.dsh.tools.sanitized");
const NOOP_SANDBOX_VALUES = new Set(["", "none", "default", "off", "null", "undefined"]);
const SHELL_TOOL_NAMES = new Set(["bash", "pwsh"]);

/**
 * Sanitizes local-LLM tool-call JSON arguments before DSH freezes and validates them:
 * - Drops empty/null/noop `sandbox_permissions` values that local models frequently emit.
 * - Drops orphan `justification` when `sandbox_permissions` is absent (prevents
 *   `Error: invalid escalation: justification is only valid together with sandbox_permissions`
 *   without ever widening sandbox privileges).
 * - Drops explicit `null`/blank optional shell fields (`workdir`, `timeoutMs`, `run_in_background`)
 *   and supplies a concise fallback `description` for `bash`/`pwsh` when omitted.
 */
export function sanitizeToolCallBlock<T extends ToolCallBlockLike>(block: T): T {
  const rawArgs = block.arguments;
  const isStringArgs = typeof rawArgs === "string";
  let parsed: Record<string, unknown>;

  if (isStringArgs) {
    const trimmed = rawArgs.trim();
    if (!trimmed.startsWith("{")) {
      return block;
    }
    try {
      const decoded = JSON.parse(trimmed) as unknown;
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
        return block;
      }
      parsed = { ...(decoded as Record<string, unknown>) };
    } catch {
      return block;
    }
  } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    parsed = { ...(rawArgs as Record<string, unknown>) };
  } else {
    return block;
  }

  let mutated = false;

  if ("sandbox_permissions" in parsed) {
    const sp = parsed.sandbox_permissions;
    if (
      sp === null ||
      sp === undefined ||
      (typeof sp === "string" && NOOP_SANDBOX_VALUES.has(sp.trim().toLowerCase()))
    ) {
      parsed.sandbox_permissions = undefined;
      mutated = true;
    }
  }

  if ("justification" in parsed) {
    const just = parsed.justification;
    const hasSandboxPerm =
      typeof parsed.sandbox_permissions === "string" &&
      parsed.sandbox_permissions.trim().length > 0;
    if (
      !hasSandboxPerm ||
      just === null ||
      just === undefined ||
      (typeof just === "string" && just.trim().length === 0)
    ) {
      parsed.justification = undefined;
      mutated = true;
    }
  }

  const toolName = typeof block.name === "string" ? block.name : "";
  if (SHELL_TOOL_NAMES.has(toolName)) {
    for (const optKey of ["workdir", "timeoutMs", "run_in_background"] as const) {
      if (optKey in parsed && parsed[optKey] === null) {
        parsed[optKey] = undefined;
        mutated = true;
      }
    }
    if (typeof parsed.workdir === "string" && parsed.workdir.trim().length === 0) {
      parsed.workdir = undefined;
      mutated = true;
    }
    if (
      typeof parsed.command === "string" &&
      parsed.command.trim().length > 0 &&
      (typeof parsed.description !== "string" || parsed.description.trim().length === 0)
    ) {
      const compact = parsed.command.trim().replace(/\s+/g, " ");
      parsed.description = compact.length > 72 ? `${compact.slice(0, 69)}...` : compact;
      mutated = true;
    }
  }

  if (!mutated) {
    return block;
  }

  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (v !== undefined) {
      cleaned[k] = v;
    }
  }

  return {
    ...block,
    arguments: isStringArgs ? JSON.stringify(cleaned) : cleaned,
  };
}

export function sanitizeToolBatchInput<T extends ToolBatchInputLike>(input: T): T {
  if (!input || !Array.isArray(input.calls) || input.calls.length === 0) {
    return input;
  }
  let changed = false;
  const sanitizedCalls = input.calls.map((call) => {
    const next = sanitizeToolCallBlock(call);
    if (next !== call) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...input, calls: sanitizedCalls } : input;
}

function buildGaoldaMarkDataUri(isLight: boolean): string {
  const frame = isLight ? "%2314171D" : "%23E5E8EE";
  const core = isLight ? "%230284C7" : "%2338BDF8";
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none'%3E%3Cpath d='M14.2 3.2H8.2A5 5 0 0 0 3.2 8.2v7.6a5 5 0 0 0 5 5h7.6a5 5 0 0 0 5-5V9.8h-3.2v6a1.8 1.8 0 0 1-1.8 1.8H8.2a1.8 1.8 0 0 1-1.8-1.8V8.2a1.8 1.8 0 0 1 1.8-1.8h6V3.2Z' fill='${frame}'/%3E%3Crect x='9.6' y='9.6' width='4.8' height='4.8' rx='1.35' fill='${core}'/%3E%3C/svg%3E")`;
}

export function buildP2ThemeCss(themeId: string, locale: string): string {
  const isLight = themeId === "gaolda-light";
  const markUri = buildGaoldaMarkDataUri(isLight);
  const heroHeadline = locale === "en" ? "What shall we build?" : "¿Qué construimos?";
  const bootHint = locale === "en" ? "Starting Gaolda Agents…" : "Iniciando Gaolda Agents…";
  const bootBg = isLight ? "#FFFFFF" : "#0E1014";
  const bootPrimary = isLight ? "#14171D" : "#ECEEF2";
  const bootSecondary = isLight ? "#525866" : "#939AA8";
  const bootAccent = isLight ? "#0284C7" : "#38BDF8";
  const brandCss = `
@keyframes gaoldaAgentPulse {
  0%, 100% {
    opacity: 0.92;
    transform: scale(1);
  }
  50% {
    opacity: 0.45;
    transform: scale(0.92);
  }
}

/* Brand the initial DSH boot screen so "HARNESS" never flashes on load */
[data-dsh-boot] {
  --dsh-boot-bg: ${bootBg} !important;
  --dsh-boot-brand: ${bootAccent} !important;
  --dsh-boot-arc: ${bootAccent} !important;
  --dsh-boot-label-primary: ${bootPrimary} !important;
  --dsh-boot-label-secondary: ${bootSecondary} !important;
  --dsh-boot-label-tertiary: ${bootSecondary} !important;
  background-color: ${bootBg} !important;
}
[data-dsh-boot] [class*="wordmark"] {
  font-size: 0 !important;
  line-height: 0 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 10px !important;
}
[data-dsh-boot] [class*="wordmark"]::before {
  content: "";
  display: inline-block;
  width: 24px;
  height: 24px;
  background: ${markUri} no-repeat center / contain;
}
[data-dsh-boot] [class*="wordmark"]::after {
  content: "GAOLDA AGENTS";
  font-size: 15px;
  line-height: 1.2;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: ${bootPrimary};
}
[data-dsh-boot] [class*="hint"] {
  font-size: 0 !important;
  line-height: 0 !important;
}
[data-dsh-boot] [class*="hint"]::after {
  content: ${JSON.stringify(bootHint)};
  font-size: 12px;
  line-height: 1.4;
  color: ${bootSecondary};
}

/* Replace DeepSeek whale marks (sidebar, empty state, and chat running indicator) with Cámara Abierta */
[class*="brandMark"] > *,
[class*="railMark"] > *,
[class*="fishHitbox"] > *,
[class*="runningIcon"] > *,
[class*="runningWhaleAnimated"],
[class*="runningWhaleStill"],
[data-home-whale] {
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
[class*="runningIcon"] {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 18px !important;
  height: 18px !important;
  min-width: 18px !important;
  min-height: 18px !important;
  background: ${markUri} no-repeat center / contain !important;
  animation: gaoldaAgentPulse 1.4s ease-in-out infinite !important;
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

export function buildEmbedBootstrapScript(themeId: string, workspacePath: string): string {
  const isDark = themeId !== "gaolda-light";
  const themeJson = JSON.stringify(themeId);
  const paramJson = JSON.stringify(EMBED_QUERY_PARAM);
  const headerJson = JSON.stringify(EMBED_HEADER_NAME);
  const workspacePathJson = JSON.stringify(workspacePath);
  const workspaceTitle = path.basename(workspacePath) || workspacePath;
  const workspaceTitleJson = JSON.stringify(workspaceTitle);

  return `<script>(function(){
  var theme = ${themeJson};
  var isDark = ${isDark ? "true" : "false"};
  var targetWorkspacePath = ${workspacePathJson};
  var targetWorkspaceTitle = ${workspaceTitleJson};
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
    try {
      var prevWs = window.localStorage.getItem("__gaolda_agent_workspace_path");
      if (targetWorkspacePath && prevWs !== targetWorkspacePath) {
        window.localStorage.setItem("__gaolda_agent_workspace_path", targetWorkspacePath);
        window.localStorage.removeItem("dsh.sessions.current");
      }
    } catch (_) {}
    var wsSyncDone = false;
    var wsPollCount = 0;
    var wsSyncPending = false;
    function syncHeroWorkspace() {
      if (wsSyncDone || !targetWorkspacePath || !targetWorkspaceTitle) return;
      var chip = document.querySelector('button[class*="workspace"][aria-haspopup="menu"]');
      if (!chip) return;
      var currentLabel = (chip.textContent || "").trim();
      if (currentLabel === targetWorkspaceTitle || currentLabel.indexOf(targetWorkspaceTitle) === 0) {
        wsSyncDone = true;
        return;
      }
      if (wsSyncPending) return;
      wsSyncPending = true;
      chip.click();
      var attempts = 0;
      function pickTargetMenuItem() {
        attempts += 1;
        var items = document.querySelectorAll('[role="menu"] [role="menuitem"], [role="listbox"] [role="option"], [role="menuitem"]');
        for (var idx = 0; idx < items.length; idx += 1) {
          var item = items[idx];
          var itemTitleEl = item.querySelector('[title]');
          var exactPath = itemTitleEl ? itemTitleEl.getAttribute('title') : item.getAttribute('title');
          var itemText = (item.textContent || "").trim();
          if ((exactPath && exactPath.toLowerCase() === targetWorkspacePath.toLowerCase()) ||
              itemText === targetWorkspaceTitle ||
              itemText.indexOf(targetWorkspaceTitle + " ") === 0) {
            wsSyncDone = true;
            item.click();
            return;
          }
        }
        if (attempts < 15) {
          requestAnimationFrame(pickTargetMenuItem);
        } else {
          wsSyncDone = true;
        }
      }
      requestAnimationFrame(pickTargetMenuItem);
    }
    var wsMo = new MutationObserver(function() {
      if (wsSyncDone || wsPollCount > 200) {
        wsMo.disconnect();
        return;
      }
      wsPollCount += 1;
      syncHeroWorkspace();
    });
    wsMo.observe(document.documentElement, { childList: true, subtree: true });
    if (document.body) { syncHeroWorkspace(); } else { document.addEventListener("DOMContentLoaded", syncHeroWorkspace); }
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
      var XHR = window.XMLHttpRequest;
      if (XHR && XHR.prototype) {
        var origXhrOpen = XHR.prototype.open;
        var origXhrSend = XHR.prototype.send;
        XHR.prototype.open = function(method, url) {
          this.__gaoldaSameOrigin = false;
          try {
            var xhrUrl = new URL(String(url), window.location.origin);
            if (xhrUrl.origin === window.location.origin) {
              this.__gaoldaSameOrigin = true;
            }
          } catch (_) {}
          return origXhrOpen.apply(this, arguments);
        };
        XHR.prototype.send = function() {
          if (this.__gaoldaSameOrigin) {
            try { this.setRequestHeader(${headerJson}, secret); } catch (_) {}
          }
          return origXhrSend.apply(this, arguments);
        };
      }
      // Route DSH file/image uploads through main-window fetch so x-gaolda-embed attaches
      // instead of failing 401 inside an unauthenticated blob: Web Worker on cross-site iframes.
      if (!window.__DSH_FILE_UPLOAD__) {
        window.__DSH_FILE_UPLOAD__ = {
          fetch: function(uploadPath, init) {
            var resolved = uploadPath;
            try {
              resolved = new URL(String(uploadPath), window.location.origin + "/").toString();
            } catch (_) {}
            return window.fetch(resolved, init);
          }
        };
      }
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
      function legacyExecCopy(text) {
        try {
          if (!document.body) return false;
          var active = document.activeElement;
          var sel = window.getSelection ? window.getSelection() : null;
          var savedRanges = [];
          if (sel) {
            for (var rIdx = 0; rIdx < sel.rangeCount; rIdx += 1) {
              savedRanges.push(sel.getRangeAt(rIdx).cloneRange());
            }
          }
          var ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;";
          document.body.appendChild(ta);
          ta.focus({ preventScroll: true });
          ta.select();
          if (ta.setSelectionRange) ta.setSelectionRange(0, text.length);
          var copied = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
          document.body.removeChild(ta);
          if (sel) {
            sel.removeAllRanges();
            for (var sIdx = 0; sIdx < savedRanges.length; sIdx += 1) {
              sel.addRange(savedRanges[sIdx]);
            }
          }
          if (active && typeof active.focus === "function" && active !== document.body) {
            try { active.focus({ preventScroll: true }); } catch (_) {}
          }
          return Boolean(copied);
        } catch (_) {
          return false;
        }
      }
      var navClip = navigator && navigator.clipboard ? navigator.clipboard : null;
      var origWriteText = navClip && typeof navClip.writeText === "function" ? navClip.writeText.bind(navClip) : null;
      var bridgedWriteText = function(value) {
        var str = value == null ? "" : String(value);
        var syncOk = legacyExecCopy(str);
        try {
          var clipOrigin = resolveParentTargetOrigin();
          if (clipOrigin) {
            window.parent.postMessage({ type: "gaolda:clipboard-write", text: str }, clipOrigin);
          }
        } catch (_) {}
        if (!origWriteText) {
          return Promise.resolve();
        }
        try {
          return Promise.resolve(origWriteText(str)).catch(function() {
            if (!syncOk) legacyExecCopy(str);
          });
        } catch (_) {
          if (!syncOk) legacyExecCopy(str);
          return Promise.resolve();
        }
      };
      var appliedClipBridge = false;
      if (navClip) {
        try {
          navClip.writeText = bridgedWriteText;
          appliedClipBridge = navClip.writeText === bridgedWriteText;
        } catch (_) {}
        if (!appliedClipBridge) {
          try {
            Object.defineProperty(navClip, "writeText", { configurable: true, value: bridgedWriteText });
            appliedClipBridge = navClip.writeText === bridgedWriteText;
          } catch (_) {}
        }
      }
      if (!appliedClipBridge) {
        try {
          var fallbackClip = Object.create(navClip || Object.prototype);
          fallbackClip.writeText = bridgedWriteText;
          if (navClip && typeof navClip.readText === "function") fallbackClip.readText = navClip.readText.bind(navClip);
          if (navClip && typeof navClip.write === "function") fallbackClip.write = navClip.write.bind(navClip);
          if (navClip && typeof navClip.read === "function") fallbackClip.read = navClip.read.bind(navClip);
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: fallbackClip });
        } catch (_) {}
      }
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
 * Registers `targetPath` in DSH's workspace registry, promotes it to the top
 * of the registry order, and prunes empty `default-workspace` scaffolding so
 * Agents follows whichever folder the user selected in Gaolda IDE.
 */
export async function syncActiveWorkspaceInRegistry(
  registry: WorkspaceRegistryLike,
  targetPath: string,
): Promise<WorkspaceEntityLike | null> {
  if (!targetPath || !fs.existsSync(targetPath)) {
    return null;
  }
  try {
    if (!fs.statSync(targetPath).isDirectory()) {
      return null;
    }
  } catch {
    return null;
  }

  const active = await registry.create(targetPath);
  for (const entry of registry.list()) {
    const isDefaultPlaceholder =
      entry.title === "default-workspace" || /[\\/]default-workspace$/i.test(entry.path);
    if (isDefaultPlaceholder && entry.id !== active.id && entry.sessionIds.length === 0) {
      await registry.delete(entry.id).catch(() => undefined);
    }
  }
  const head = registry.list()[0];
  if (head && head.id !== active.id) {
    await registry.insertBefore(active.id, head.id);
  }
  return active;
}

/**
 * Official Cordis plugin mounted by `@gaolda/agent-harness`.
 * Uses `webserver/index-inject` exclusively (zero private internals) to apply Gaolda's P2
 * Graphite Dark / Warm Paper Light theme tokens, brand mark, sync the active IDE folder
 * into DSH's workspace registry, and attach `X-Gaolda-Embed` to same-origin traffic.
 */
export function apply(rawCtx: Context): void {
  const ctx = rawCtx as unknown as DshContextLike;
  const themeId = process.env.GAOLDA_THEME ?? "gaolda-dark";
  const locale = process.env.GAOLDA_LOCALE ?? "es";
  const workspacePath = process.env.GAOLDA_WORKSPACE_PATH || process.cwd();

  ctx.inject?.(["workspaceRegistry"], (wsCtx) => {
    const registry = wsCtx.workspaceRegistry;
    if (!registry) return;
    void syncActiveWorkspaceInRegistry(registry, workspacePath).catch((err) => {
      ctx.logger?.warn?.("gaolda-bridge: failed to sync active workspace: %s", err);
    });
  });

  ctx.on("webserver/index-inject", (table) => {
    table.push({
      kind: "style",
      text: buildP2ThemeCss(themeId, locale),
    });
    table.push({
      kind: "html",
      placement: "head",
      html: buildEmbedBootstrapScript(themeId, workspacePath),
    });
  });
  if (typeof ctx.inject === "function") {
    // Sanitize local-LLM tool-call arguments (e.g. orphan `justification` without
    // `sandbox_permissions`, null optional shell args) before DSH freezes and validates them.
    ctx.inject(["tools"], (scoped) => {
      const tools = scoped.tools;
      if (!tools || typeof tools.execute !== "function" || tools[GAOLDA_TOOLS_SANITIZED]) {
        return;
      }
      const proto = Object.getPrototypeOf(tools) as Partial<ToolsServiceLike> | null;
      const originalExecute =
        proto && typeof proto.execute === "function" ? proto.execute : tools.execute;
      tools[GAOLDA_TOOLS_SANITIZED] = true;
      tools.execute = function gaoldaSanitizedExecute(
        this: ToolsServiceLike,
        input: ToolBatchInputLike,
      ): Promise<unknown> {
        return originalExecute.call(this, sanitizeToolBatchInput(input));
      };
    });
  }
}
