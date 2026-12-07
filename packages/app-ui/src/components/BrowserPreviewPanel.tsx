import type {
  BrowserCandidate,
  BrowserConsoleEntry,
  BrowserDomSnapshot,
  BrowserNetworkEntry,
  BrowserPreviewStatus,
  BrowserScreenshot,
} from "@gaolda/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type { DaemonClient } from "../services/daemonClient.js";

export interface BrowserPreviewPanelProps {
  client: DaemonClient;
  offlineMode: boolean;
  compact?: boolean;
  messages: Messages;
}

type InspectorTab = "console" | "network" | "dom";
type ViewportMode = "desktop" | "mobile";

function isLoopbackHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

function isSelfOriginUrl(raw: string): boolean {
  if (typeof window === "undefined" || !window.location?.origin) return false;
  try {
    const parsed = new URL(raw.trim());
    const current = new URL(window.location.origin);
    const samePort =
      (parsed.port || (parsed.protocol === "https:" ? "443" : "80")) ===
      (current.port || (current.protocol === "https:" ? "443" : "80"));
    const loopbacks = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
    const bothLoopback =
      loopbacks.has(parsed.hostname.toLowerCase()) && loopbacks.has(current.hostname.toLowerCase());
    return samePort && (parsed.hostname === current.hostname || bothLoopback);
  } catch {
    return false;
  }
}

function getOwnUiPort(): number | null {
  if (typeof window === "undefined" || !window.location?.port) return null;
  const port = Number.parseInt(window.location.port, 10);
  return Number.isInteger(port) && port > 0 ? port : null;
}

export function BrowserPreviewPanel({
  client,
  offlineMode,
  compact = false,
  messages,
}: BrowserPreviewPanelProps) {
  const [candidates, setCandidates] = useState<BrowserCandidate[]>([]);
  const [status, setStatus] = useState<BrowserPreviewStatus | null>(null);
  const [ports, setPorts] = useState<number[]>([]);
  const [urlInput, setUrlInput] = useState("http://127.0.0.1:3000/");
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [liveReloadKey, setLiveReloadKey] = useState(0);
  const [viewportMode, setViewportMode] = useState<ViewportMode>("desktop");
  const [devtoolsOpen, setDevtoolsOpen] = useState(!compact);
  const [screenshot, setScreenshot] = useState<BrowserScreenshot | null>(null);
  const [domSnapshot, setDomSnapshot] = useState<BrowserDomSnapshot | null>(null);
  const [consoleLogs, setConsoleLogs] = useState<BrowserConsoleEntry[]>([]);
  const [networkLogs, setNetworkLogs] = useState<BrowserNetworkEntry[]>([]);
  const [activeTab, setActiveTab] = useState<InspectorTab>("console");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const t = messages.m4.browser;

  const refresh = useCallback(async () => {
    const [candRes, statusRes, portsRes] = await Promise.allSettled([
      client.call("browser.discover", {}),
      client.call("browser.status", {}),
      client.call("browser.detectPorts", {}),
    ]);
    if (candRes.status === "fulfilled" && Array.isArray(candRes.value)) {
      setCandidates(candRes.value as BrowserCandidate[]);
    }
    if (
      statusRes.status === "fulfilled" &&
      statusRes.value &&
      typeof statusRes.value === "object"
    ) {
      const st = statusRes.value as BrowserPreviewStatus;
      setStatus(st);
      if (st.activeUrl) setUrlInput(st.activeUrl);
    }
    if (portsRes.status === "fulfilled" && Array.isArray(portsRes.value)) {
      const ownPort = getOwnUiPort();
      const detected = (portsRes.value as number[]).filter((p) => p !== ownPort);
      setPorts(detected);
      if (detected.length > 0) {
        const firstPort = detected[0];
        if (firstPort !== undefined) {
          const autoUrl = `http://127.0.0.1:${firstPort}/`;
          setUrlInput((curr) =>
            curr === "http://127.0.0.1:3000/" || curr === "http://127.0.0.1:5173/" ? autoUrl : curr,
          );
          if (compact) {
            setLiveUrl((curr) => curr ?? autoUrl);
          }
        }
      }
    }
  }, [client, compact]);

  function openLiveIframe(targetUrl: string): void {
    const trimmed = targetUrl.trim();
    if (!trimmed) return;
    if (!isLoopbackHttpUrl(trimmed)) {
      setError(
        "Live embedded preview only supports http://127.0.0.1:* or http://localhost:* URLs.",
      );
      return;
    }
    if (isSelfOriginUrl(trimmed)) {
      setError(
        "Cannot preview Gaolda IDE inside itself. Start your app's dev server on another local port (e.g. :3000, :4000, :8080).",
      );
      return;
    }
    setError(null);
    setUrlInput(trimmed);
    setLiveUrl(trimmed);
    setLiveReloadKey((k) => k + 1);
  }

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    return client.onEvent((evt) => {
      if (evt.method === "browser.status" && evt.params && typeof evt.params === "object") {
        setStatus(evt.params as BrowserPreviewStatus);
      } else if (evt.method === "browser.console" && evt.params && typeof evt.params === "object") {
        setConsoleLogs((prev) => [...prev.slice(-199), evt.params as BrowserConsoleEntry]);
      } else if (evt.method === "browser.network" && evt.params && typeof evt.params === "object") {
        const entry = evt.params as BrowserNetworkEntry;
        setNetworkLogs((prev) => {
          const idx = prev.findIndex((item) => item.requestId === entry.requestId);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = entry;
            return copy;
          }
          return [...prev.slice(-199), entry];
        });
      }
    });
  }, [client]);

  async function syncLogs(): Promise<void> {
    const [cRes, nRes] = await Promise.allSettled([
      client.call("browser.console", {}),
      client.call("browser.network", {}),
    ]);
    if (cRes.status === "fulfilled" && Array.isArray(cRes.value)) {
      setConsoleLogs(cRes.value as BrowserConsoleEntry[]);
    }
    if (nRes.status === "fulfilled" && Array.isArray(nRes.value)) {
      setNetworkLogs(nRes.value as BrowserNetworkEntry[]);
    }
  }

  async function handleLaunchOrNavigate(targetUrl: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const next =
        status?.state === "running"
          ? ((await client.call("browser.navigate", { url: targetUrl })) as BrowserPreviewStatus)
          : ((await client.call("browser.launch", { url: targetUrl })) as BrowserPreviewStatus);
      setStatus(next);
      setUrlInput(targetUrl);
      if (isLoopbackHttpUrl(targetUrl)) {
        setLiveUrl(targetUrl);
        setLiveReloadKey((k) => k + 1);
      }
      await syncLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCaptureScreenshot(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const shot = (await client.call("browser.screenshot", {})) as BrowserScreenshot;
      setScreenshot(shot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCaptureDom(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const dom = (await client.call("browser.domSnapshot", {})) as BrowserDomSnapshot;
      setDomSnapshot(dom);
      setActiveTab("dom");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleStop(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const stopped = (await client.call("browser.stop", {})) as BrowserPreviewStatus;
      setStatus(stopped);
      setScreenshot(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const isRunning = status?.state === "running";
  const availableBrowsers = candidates.filter((c) => c.available);

  function handleAddressSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (compact && !isRunning) {
      openLiveIframe(trimmed);
      return;
    }
    void handleLaunchOrNavigate(trimmed);
  }

  return (
    <section
      className={compact ? "gaolda-browser-dock" : "gaolda-settings-section"}
      aria-label={t.heading}
    >
      {!compact && (
        <div className="gaolda-m4-header-row">
          <div>
            <h2 className="gaolda-section-heading">{t.heading}</h2>
            <p className="gaolda-setting-desc">{t.desc}</p>
          </div>
          <div className="gaolda-segmented-row">
            <span className={`gaolda-badge ${isRunning ? "gaolda-badge--ready" : ""}`}>
              {isRunning ? `${status.browserName ?? "Browser"} · CDP` : t.stoppedBadge}
            </span>
            {offlineMode && <span className="gaolda-badge">{t.offlineLoopbackNote}</span>}
          </div>
        </div>
      )}

      <form className="gaolda-browser-addressbar" onSubmit={handleAddressSubmit}>
        <button
          type="button"
          className="gaolda-icon-btn"
          aria-label="Reload preview"
          title="Reload"
          disabled={!liveUrl}
          onClick={() => setLiveReloadKey((k) => k + 1)}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M13 8a5 5 0 1 1-1.3-3.35M13 3.25v2.5h-2.5"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <input
          type="text"
          className="gaolda-browser-url-input"
          aria-label={t.urlInputLabel}
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="http://127.0.0.1:5173/"
        />

        <button
          type="button"
          className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
          disabled={busy || !urlInput.trim()}
          onClick={() => openLiveIframe(urlInput)}
        >
          Live
        </button>

        <div className="gaolda-browser-viewport-toggle">
          <button
            type="button"
            className={`gaolda-icon-btn ${viewportMode === "desktop" ? "gaolda-icon-btn--active" : ""}`}
            aria-label="Desktop"
            title="Desktop"
            onClick={() => setViewportMode("desktop")}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="2"
                y="3"
                width="12"
                height="8"
                rx="1.2"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <path
                d="M5.5 13.25h5M8 11v2.25"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={`gaolda-icon-btn ${viewportMode === "mobile" ? "gaolda-icon-btn--active" : ""}`}
            aria-label="390px"
            title="Mobile 390px"
            onClick={() => setViewportMode("mobile")}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="4.5"
                y="2"
                width="7"
                height="12"
                rx="1.4"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <circle cx="8" cy="11.75" r="0.65" fill="currentColor" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          className={`gaolda-btn gaolda-btn--compact ${devtoolsOpen ? "gaolda-btn--primary" : ""}`}
          onClick={() => setDevtoolsOpen((prev) => !prev)}
        >
          {isRunning ? "● CDP" : "DevTools"}
        </button>
      </form>

      <div className="gaolda-browser-ports-bar">
        <span className="gaolda-browser-ports-label">{t.localPortsLabel}:</span>
        {ports.length > 0 ? (
          ports.map((port) => (
            <button
              key={port}
              type="button"
              className="gaolda-port-chip"
              onClick={() => openLiveIframe(`http://127.0.0.1:${port}/`)}
              disabled={busy}
            >
              <span className="gaolda-dot gaolda-dot--ready" aria-hidden="true" />:{port}
            </button>
          ))
        ) : (
          <span className="gaolda-setting-desc">{t.noLocalPorts}</span>
        )}
        <button
          type="button"
          className="gaolda-btn-ghost"
          onClick={() => void refresh()}
          disabled={busy}
        >
          {t.scanPortsBtn}
        </button>
        {offlineMode && <span className="gaolda-badge">{t.offlineLoopbackNote}</span>}
      </div>

      {error && (
        <div className="gaolda-banner-error" role="alert">
          {error}
        </div>
      )}

      {liveUrl ? (
        <div
          className={`gaolda-live-preview-shell ${compact ? "gaolda-live-preview-shell--dock" : ""}`}
          data-testid="live-preview-shell"
        >
          <div
            className={`gaolda-live-preview-stage ${viewportMode === "mobile" ? "gaolda-live-preview-stage--mobile" : ""} ${compact ? "gaolda-live-preview-stage--dock" : ""}`}
          >
            <iframe
              key={`${liveUrl}-${liveReloadKey}`}
              src={liveUrl}
              title={`Live Preview: ${liveUrl}`}
              className="gaolda-live-preview-frame"
            />
          </div>
        </div>
      ) : (
        compact && (
          <div className="gaolda-browser-empty">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeWidth="1.35"
                opacity="0.55"
              />
              <ellipse
                cx="12"
                cy="12"
                rx="4"
                ry="9"
                stroke="currentColor"
                strokeWidth="1.25"
                opacity="0.55"
              />
              <path
                d="M3.5 9h17M3.5 15h17"
                stroke="currentColor"
                strokeWidth="1.25"
                opacity="0.55"
              />
            </svg>
            <p className="gaolda-setting-desc">{t.desc}</p>
            <div className="gaolda-actions">
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                onClick={() => openLiveIframe(urlInput)}
                disabled={busy || !urlInput.trim()}
              >
                Live · {urlInput.replace(/^https?:\/\//, "")}
              </button>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                onClick={() => {
                  setDevtoolsOpen(true);
                  void handleLaunchOrNavigate(urlInput);
                }}
                disabled={busy}
              >
                {t.launchBtn}
              </button>
            </div>
          </div>
        )
      )}

      {devtoolsOpen && (
        <div className="gaolda-browser-devtools">
          <div className="gaolda-browser-devtools-bar">
            <div className="gaolda-actions">
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                disabled={busy}
                onClick={() => void handleLaunchOrNavigate(urlInput)}
              >
                {isRunning ? t.navigateBtn : t.launchBtn}
              </button>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                disabled={!isRunning || busy}
                onClick={() => void handleCaptureScreenshot()}
              >
                {t.screenshotBtn}
              </button>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                disabled={!isRunning || busy}
                onClick={() => void handleCaptureDom()}
              >
                {t.domBtn}
              </button>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                disabled={!isRunning || busy}
                onClick={() => void handleStop()}
              >
                {t.stopBtn}
              </button>
            </div>

            <div className="gaolda-m4-meta-bar">
              {availableBrowsers.length > 0 ? (
                availableBrowsers.map((b) => (
                  <span key={b.id} className="gaolda-badge gaolda-badge--ready">
                    {b.name}
                  </span>
                ))
              ) : (
                <span className="gaolda-setting-desc">{t.noBrowsersFound}</span>
              )}
            </div>
          </div>

          {screenshot && (
            <div className="gaolda-m4-screenshot-box">
              <img
                src={`data:${screenshot.mimeType};base64,${screenshot.base64Data}`}
                alt={screenshot.url}
                className="gaolda-m4-screenshot-img"
              />
            </div>
          )}

          <div className="gaolda-segmented-row" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "console"}
              className={`gaolda-btn gaolda-btn--compact ${activeTab === "console" ? "gaolda-btn--primary" : ""}`}
              onClick={() => setActiveTab("console")}
            >
              {t.consoleTab} ({consoleLogs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "network"}
              className={`gaolda-btn gaolda-btn--compact ${activeTab === "network" ? "gaolda-btn--primary" : ""}`}
              onClick={() => setActiveTab("network")}
            >
              {t.networkTab} ({networkLogs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "dom"}
              className={`gaolda-btn gaolda-btn--compact ${activeTab === "dom" ? "gaolda-btn--primary" : ""}`}
              onClick={() => setActiveTab("dom")}
            >
              {t.domTab}
            </button>
          </div>

          <div className="gaolda-m4-inspector-box">
            {activeTab === "console" &&
              (consoleLogs.length === 0 ? (
                <p className="gaolda-setting-desc">{t.emptyConsole}</p>
              ) : (
                consoleLogs.map((entry, idx) => (
                  <div key={`${entry.timestamp}-${idx}`} className="gaolda-mono-inline">
                    [{entry.level}] {entry.text}
                  </div>
                ))
              ))}
            {activeTab === "network" &&
              (networkLogs.length === 0 ? (
                <p className="gaolda-setting-desc">{t.emptyNetwork}</p>
              ) : (
                networkLogs.map((entry) => (
                  <div key={entry.requestId} className="gaolda-mono-inline">
                    {entry.method} {entry.status ?? "…"} {entry.url}
                  </div>
                ))
              ))}
            {activeTab === "dom" &&
              (domSnapshot ? (
                <div>
                  <strong>{domSnapshot.title || domSnapshot.url}</strong> (
                  {domSnapshot.elementCount} elements)
                  <p className="gaolda-setting-desc">{domSnapshot.textExcerpt}</p>
                </div>
              ) : (
                <p className="gaolda-setting-desc">{t.emptyDom}</p>
              ))}
          </div>
        </div>
      )}
    </section>
  );
}
