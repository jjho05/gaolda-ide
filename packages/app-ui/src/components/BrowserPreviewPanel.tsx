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

export function BrowserPreviewPanel({ client, offlineMode, messages }: BrowserPreviewPanelProps) {
  const [candidates, setCandidates] = useState<BrowserCandidate[]>([]);
  const [status, setStatus] = useState<BrowserPreviewStatus | null>(null);
  const [ports, setPorts] = useState<number[]>([]);
  const [urlInput, setUrlInput] = useState("http://127.0.0.1:5173/");
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [liveReloadKey, setLiveReloadKey] = useState(0);
  const [viewportMode, setViewportMode] = useState<ViewportMode>("desktop");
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
      const detected = portsRes.value as number[];
      setPorts(detected);
      if (detected.length > 0) {
        const firstPort = detected[0];
        setUrlInput((curr) =>
          curr === "http://127.0.0.1:5173/" && firstPort !== undefined
            ? `http://127.0.0.1:${firstPort}/`
            : curr,
        );
      }
    }
  }, [client]);

  function openLiveIframe(targetUrl: string): void {
    const trimmed = targetUrl.trim();
    if (!trimmed) return;
    if (!isLoopbackHttpUrl(trimmed)) {
      setError(
        "Live embedded preview only supports http://127.0.0.1:* or http://localhost:* URLs.",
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

  async function handleSubmitUrl(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    await handleLaunchOrNavigate(trimmed);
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

  return (
    <section className="gaolda-settings-section" aria-label={t.heading}>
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

      <div className="gaolda-m4-meta-bar">
        <span>{t.detectedBrowsersLabel}:</span>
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

      <div className="gaolda-m4-meta-bar">
        <span>{t.localPortsLabel}:</span>
        {ports.length > 0 ? (
          ports.map((port) => (
            <button
              key={port}
              type="button"
              className="gaolda-btn gaolda-btn--compact"
              onClick={() => openLiveIframe(`http://127.0.0.1:${port}/`)}
              disabled={busy}
            >
              localhost:{port}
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
      </div>

      <form className="gaolda-m4-url-bar" onSubmit={(e) => void handleSubmitUrl(e)}>
        <input
          type="text"
          className="gaolda-input"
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
        <button type="submit" className="gaolda-btn gaolda-btn--compact" disabled={busy}>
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
      </form>

      {error && (
        <div className="gaolda-banner-error" role="alert">
          {error}
        </div>
      )}

      {liveUrl && (
        <div className="gaolda-live-preview-shell" data-testid="live-preview-shell">
          <div className="gaolda-live-preview-bar">
            <span className="gaolda-mono-inline">{liveUrl}</span>
            <div className="gaolda-actions">
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                onClick={() => setLiveReloadKey((k) => k + 1)}
              >
                ↻
              </button>
              <button
                type="button"
                className={`gaolda-btn gaolda-btn--compact ${viewportMode === "desktop" ? "gaolda-btn--primary" : ""}`}
                onClick={() => setViewportMode("desktop")}
              >
                Desktop
              </button>
              <button
                type="button"
                className={`gaolda-btn gaolda-btn--compact ${viewportMode === "mobile" ? "gaolda-btn--primary" : ""}`}
                onClick={() => setViewportMode("mobile")}
              >
                390px
              </button>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                onClick={() => setLiveUrl(null)}
              >
                ×
              </button>
            </div>
          </div>
          <div
            className={`gaolda-live-preview-stage ${viewportMode === "mobile" ? "gaolda-live-preview-stage--mobile" : ""}`}
          >
            <iframe
              key={`${liveUrl}-${liveReloadKey}`}
              src={liveUrl}
              title={`Live Preview: ${liveUrl}`}
              className="gaolda-live-preview-frame"
            />
          </div>
        </div>
      )}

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
              <strong>{domSnapshot.title || domSnapshot.url}</strong> ({domSnapshot.elementCount}{" "}
              elements)
              <p className="gaolda-setting-desc">{domSnapshot.textExcerpt}</p>
            </div>
          ) : (
            <p className="gaolda-setting-desc">{t.emptyDom}</p>
          ))}
      </div>
    </section>
  );
}
