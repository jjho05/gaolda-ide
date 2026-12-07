import type {
  BusMessage,
  CliAvailability,
  CliSession,
  IdeHostStatus,
  Project,
  ThemeId,
  WorktreeDiffSummary,
  WorktreeEntry,
} from "@gaolda/contracts";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import { type DaemonClient, callTypedRpc, isTauriRuntime } from "../services/daemonClient.js";

const NATIVE_PTY_PREFIX = "tauri-pty-";

function isWindowsDesktopTauri(): boolean {
  if (!isTauriRuntime() || typeof navigator === "undefined") {
    return false;
  }
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  return /\b(?:windows|win32|win64)\b/i.test(raw);
}

function isNativePtySession(sessionId: string): boolean {
  return sessionId.startsWith(NATIVE_PTY_PREFIX);
}

async function invokeTauriPty<T = unknown>(
  command: "pty_spawn" | "pty_write" | "pty_resize" | "pty_buffer" | "pty_kill",
  args: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export type DeckLayout = "1x1" | "2x1" | "2x2";

export interface MultiTerminalDeckProps {
  client: DaemonClient;
  activeProject: Project | null;
  theme: ThemeId;
  offlineMode: boolean;
  onPromotedToIde?: (ideStatus: IdeHostStatus) => void;
  messages: Messages;
}

interface XtermViewportProps {
  sessionId: string;
  initialLog: string;
  theme: ThemeId;
  client: DaemonClient;
}

function buildXtermTheme(theme: ThemeId) {
  if (theme === "gaolda-light") {
    return {
      background: "#ffffff",
      foreground: "#111616",
      cursor: "#0284c7",
      selectionBackground: "rgba(2, 132, 199, 0.22)",
      black: "#111616",
      red: "#dc2626",
      green: "#059669",
      yellow: "#b45309",
      blue: "#0284c7",
      magenta: "#7c3aed",
      cyan: "#0891b2",
      white: "#f4f3ef",
    };
  }
  return {
    background: "#0e1014",
    foreground: "#eceef2",
    cursor: "#38bdf8",
    selectionBackground: "rgba(56, 189, 248, 0.25)",
    black: "#14171d",
    red: "#f87171",
    green: "#34d399",
    yellow: "#fbbf24",
    blue: "#38bdf8",
    magenta: "#c084fc",
    cyan: "#22d3ee",
    white: "#eceef2",
  };
}

function XtermViewport({ sessionId, initialLog, theme, client }: XtermViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const initialLogRef = useRef<string>(initialLog);
  const hydratedRef = useRef<boolean>(false);
  const themeRef = useRef<ThemeId>(theme);
  const [fallbackText, setFallbackText] = useState(initialLog);
  const [xtermMounted, setXtermMounted] = useState(false);

  themeRef.current = theme;

  useEffect(() => {
    initialLogRef.current = initialLog;
    setFallbackText(initialLog);
    if (termRef.current && initialLog && !hydratedRef.current) {
      hydratedRef.current = true;
      termRef.current.write(initialLog);
    }
  }, [initialLog]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let term: Terminal | null = null;
    let fitAddon: FitAddon | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let fitRaf: number | null = null;
    let disposed = false;
    hydratedRef.current = false;

    try {
      term = new Terminal({
        cursorBlink: true,
        fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace",
        fontSize: 12,
        lineHeight: 1.35,
        scrollback: 5000,
        convertEol: false,
        theme: buildXtermTheme(themeRef.current),
      });
      fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(new WebLinksAddon());
      term.open(container);
      fitAddon.fit();
      if (typeof requestAnimationFrame === "function") {
        fitRaf = requestAnimationFrame(() => {
          if (!disposed && fitRef.current) {
            try {
              fitRef.current.fit();
            } catch {
              // ignore transient layout collapse
            }
          }
        });
      }
      if (initialLogRef.current) {
        hydratedRef.current = true;
        term.write(initialLogRef.current);
      }

      term.onData((data) => {
        if (isNativePtySession(sessionId)) {
          void invokeTauriPty("pty_write", { sessionId, data }).catch(() => undefined);
        } else {
          void client.call("clis.sendInput", { sessionId, data }).catch(() => undefined);
        }
      });

      term.onResize(({ cols, rows }) => {
        if (isNativePtySession(sessionId)) {
          void invokeTauriPty("pty_resize", { sessionId, cols, rows }).catch(() => undefined);
        } else {
          void client.call("clis.resize", { sessionId, cols, rows }).catch(() => undefined);
        }
      });

      termRef.current = term;
      fitRef.current = fitAddon;
      setXtermMounted(true);

      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          if (disposed || !fitRef.current) return;
          try {
            fitRef.current.fit();
          } catch {
            // ignore transient layout collapse
          }
        });
        resizeObserver.observe(container);
      }
    } catch {
      // jsdom / non-canvas environments gracefully render readable terminal output
      setXtermMounted(false);
    }

    const unsub = client.onEvent((event) => {
      if (event.method !== "cli.ptyData" || !event.params || typeof event.params !== "object") {
        return;
      }
      const payload = event.params as { sessionId?: string; chunk?: string };
      if (payload.sessionId !== sessionId || typeof payload.chunk !== "string") {
        return;
      }
      if (termRef.current) {
        hydratedRef.current = true;
        termRef.current.write(payload.chunk);
      } else {
        setFallbackText((prev) => (prev + payload.chunk).slice(-65_536));
      }
    });

    let unlistenNativePty: (() => void) | null = null;
    if (isNativePtySession(sessionId) && isTauriRuntime()) {
      void import("@tauri-apps/api/event")
        .then(({ listen }) =>
          listen<{ sessionId?: string; chunk?: string }>("pty:data", (ev) => {
            const payload = ev.payload;
            if (!payload || payload.sessionId !== sessionId || typeof payload.chunk !== "string") {
              return;
            }
            if (termRef.current) {
              hydratedRef.current = true;
              termRef.current.write(payload.chunk);
            } else {
              setFallbackText((prev) => (prev + payload.chunk).slice(-65_536));
            }
          }),
        )
        .then((fn) => {
          if (disposed) {
            void Promise.resolve()
              .then(() => fn())
              .catch(() => undefined);
          } else {
            unlistenNativePty = fn;
          }
        })
        .catch(() => undefined);
    }

    return () => {
      disposed = true;
      if (fitRaf !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(fitRaf);
      }
      unsub();
      if (unlistenNativePty) {
        const stop = unlistenNativePty;
        unlistenNativePty = null;
        void Promise.resolve()
          .then(() => stop())
          .catch(() => undefined);
      }
      resizeObserver?.disconnect();
      term?.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [client, sessionId]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = buildXtermTheme(theme);
    }
  }, [theme]);

  return (
    <div className="gaolda-xterm-viewport" data-testid={`xterm-viewport-${sessionId}`}>
      <div ref={hostRef} className="gaolda-xterm-canvas" />
      {!xtermMounted && <pre className="gaolda-xterm-fallback">{fallbackText || "…"}</pre>}
    </div>
  );
}

export function MultiTerminalDeck({
  client,
  activeProject,
  theme,
  offlineMode,
  onPromotedToIde,
  messages,
}: MultiTerminalDeckProps) {
  const t = messages.m3.terminalDeck;
  const projectId = activeProject?.id ?? null;

  const [clis, setClis] = useState<CliAvailability[]>([]);
  const [sessions, setSessions] = useState<CliSession[]>([]);
  const [nativeSessions, setNativeSessions] = useState<CliSession[]>([]);
  const [worktrees, setWorktrees] = useState<WorktreeEntry[]>([]);
  const [openPaneIds, setOpenPaneIds] = useState<string[]>([]);
  const [logsById, setLogsById] = useState<Record<string, string>>({});
  const [quickInputById, setQuickInputById] = useState<Record<string, string>>({});
  const [layout, setLayout] = useState<DeckLayout>("1x1");
  const [isolateWorktree, setIsolateWorktree] = useState<boolean>(false);
  const [busMessages, setBusMessages] = useState<BusMessage[]>([]);
  const [busOpen, setBusOpen] = useState<boolean>(false);
  const [busDraft, setBusDraft] = useState<string>("");
  const [activeDiff, setActiveDiff] = useState<WorktreeDiffSummary | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const refreshDeck = useCallback(async () => {
    if (!projectId) {
      setClis([]);
      setSessions([]);
      setWorktrees([]);
      setBusMessages([]);
      return;
    }
    try {
      const [cliRes, sessRes, wtRes, busRes] = await Promise.all([
        callTypedRpc(client, "clis.discover", { projectId }),
        callTypedRpc(client, "clis.sessions", { projectId }),
        callTypedRpc(client, "worktrees.list", { projectId }),
        callTypedRpc(client, "bus.list", { projectId, limit: 40 }),
      ]);
      const nextClis = Array.isArray(cliRes) ? cliRes : [];
      const nextSessions = Array.isArray(sessRes) ? sessRes : [];
      setClis(nextClis);
      setSessions(nextSessions);
      setWorktrees(Array.isArray(wtRes) ? wtRes : []);
      setBusMessages(Array.isArray(busRes) ? busRes : []);

      // Auto-attach running sessions if no panes are open yet
      setOpenPaneIds((prev) => {
        if (prev.length > 0) return prev;
        const running = nextSessions.filter((s) => s.status === "running").slice(0, 4);
        return running.map((s) => s.id);
      });
    } catch {
      // Optional hydrate in minimal test mocks
    }
  }, [client, projectId]);

  useEffect(() => {
    void refreshDeck();
  }, [refreshDeck]);

  useEffect(() => {
    return client.onEvent((event) => {
      if (event.method === "cli.status" || event.method === "worktree.updated") {
        void refreshDeck();
      } else if (
        event.method === "bus.message" &&
        event.params &&
        typeof event.params === "object"
      ) {
        const msg = event.params as BusMessage;
        if (!projectId || msg.projectId === projectId) {
          setBusMessages((prev) => [...prev.slice(-39), msg]);
        }
      }
    });
  }, [client, projectId, refreshDeck]);

  const worktreeById = useMemo(() => {
    const map = new Map<string, WorktreeEntry>();
    for (const wt of worktrees) {
      map.set(wt.id, wt);
    }
    return map;
  }, [worktrees]);

  const installedClis = useMemo(() => clis.filter((c) => c.installed), [clis]);
  const missingClis = useMemo(() => clis.filter((c) => !c.installed), [clis]);

  async function hydrateSessionLog(sessionId: string): Promise<void> {
    try {
      const res = await callTypedRpc(client, "clis.logs", { sessionId });
      if (typeof res?.rawLog === "string") {
        setLogsById((prev) => ({ ...prev, [sessionId]: res.rawLog }));
      }
    } catch {
      // ignore
    }
  }

  async function handleLaunchCli(cliId: string, resumeToken?: string | null): Promise<void> {
    if (!projectId || busy) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      let worktreeId: string | null = null;
      let worktreePath: string | null = null;
      if (isolateWorktree) {
        const shortSlug = `${cliId}-${Date.now().toString(36).slice(-4)}`.replace(
          /[^a-zA-Z0-9._-]/g,
          "-",
        );
        const createdWt = await callTypedRpc(client, "worktrees.create", {
          projectId,
          taskId: shortSlug,
        });
        worktreeId = createdWt.id;
        worktreePath = createdWt.path;
      }

      if (isWindowsDesktopTauri() && !resumeToken) {
        const matchedCli = clis.find((c) => c.id === cliId);
        const command = matchedCli?.resolvedPath || matchedCli?.command || "powershell.exe";
        const nativeId = `${NATIVE_PTY_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const cwd = worktreePath ?? activeProject?.path ?? undefined;
        await invokeTauriPty("pty_spawn", {
          request: {
            sessionId: nativeId,
            command,
            args: [],
            cwd,
            env: offlineMode ? { GAOLDA_OFFLINE_MODE: "1" } : {},
            cols: 120,
            rows: 32,
          },
        });
        const now = new Date().toISOString();
        const localSession: CliSession = {
          id: nativeId,
          projectId,
          worktreeId,
          cliId,
          kind: matchedCli?.kind ?? "shell",
          mode: "pty",
          status: "running",
          resumeToken: null,
          cwd: cwd ?? activeProject?.path ?? ".",
          pid: null,
          exitCode: null,
          startedAt: now,
          endedAt: null,
        };
        setNativeSessions((prev) => [...prev, localSession]);
        setOpenPaneIds((prev) => {
          const next = prev.includes(nativeId) ? prev : [...prev, nativeId];
          if (next.length === 2 && layout === "1x1") {
            setLayout("2x1");
          } else if (next.length >= 3 && layout !== "2x2") {
            setLayout("2x2");
          }
          return next.slice(-4);
        });
        await refreshDeck();
        return;
      }

      const session = await callTypedRpc(client, "clis.start", {
        projectId,
        worktreeId,
        cliId,
        mode: "pty",
        ...(resumeToken ? { resumeToken } : {}),
      });

      setOpenPaneIds((prev) => {
        const next = prev.includes(session.id) ? prev : [...prev, session.id];
        if (next.length === 2 && layout === "1x1") {
          setLayout("2x1");
        } else if (next.length >= 3 && layout !== "2x2") {
          setLayout("2x2");
        }
        return next.slice(-4);
      });
      await hydrateSessionLog(session.id);
      await refreshDeck();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendQuickInput(sessionId: string): Promise<void> {
    const text = quickInputById[sessionId] ?? "";
    if (!text) return;
    try {
      if (isNativePtySession(sessionId)) {
        await invokeTauriPty("pty_write", { sessionId, data: `${text}\r\n` });
      } else {
        await client.call("clis.sendInput", { sessionId, data: `${text}\n` });
      }
      setQuickInputById((prev) => ({ ...prev, [sessionId]: "" }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleStopSession(sessionId: string): Promise<void> {
    try {
      if (isNativePtySession(sessionId)) {
        await invokeTauriPty("pty_kill", { sessionId });
        setNativeSessions((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, status: "interrupted" } : s)),
        );
      } else {
        await client.call("clis.stop", { sessionId });
        await refreshDeck();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleViewWorktreeDiff(worktreeId: string): Promise<void> {
    try {
      const diff = await callTypedRpc(client, "worktrees.diff", { worktreeId });
      setActiveDiff(diff);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleMergeWorktree(worktreeId: string): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      await client.call("worktrees.merge", { worktreeId, strategy: "squash" });
      setActiveDiff(null);
      await refreshDeck();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePromoteWorktree(worktreeId: string): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await callTypedRpc(client, "worktrees.promoteToIde", { worktreeId });
      if (res?.ideStatus) {
        onPromotedToIde?.(res.ideStatus);
      }
      await refreshDeck();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishBus(): Promise<void> {
    if (!projectId || !busDraft.trim()) return;
    try {
      await client.call("bus.publish", {
        projectId,
        sender: "user",
        topic: "coordination.note",
        payload: { message: busDraft.trim() },
      });
      setBusDraft("");
      await refreshDeck();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  const allSessions = useMemo(() => {
    const merged = [...nativeSessions.filter((s) => s.projectId === projectId), ...sessions];
    return merged;
  }, [nativeSessions, projectId, sessions]);

  const maxVisiblePanes = layout === "1x1" ? 1 : layout === "2x1" ? 2 : 4;
  const visibleSessions = useMemo(() => {
    const byId = new Map(allSessions.map((s) => [s.id, s]));
    const resolved: CliSession[] = [];
    for (const id of openPaneIds) {
      const s = byId.get(id);
      if (s) resolved.push(s);
    }
    return resolved.slice(-maxVisiblePanes);
  }, [allSessions, maxVisiblePanes, openPaneIds]);

  if (!activeProject) {
    return (
      <div className="gaolda-terminal-deck-empty">
        <p className="gaolda-setting-desc">{t.noProjectHint}</p>
      </div>
    );
  }

  return (
    <div className="gaolda-terminal-deck" data-testid="multi-terminal-deck">
      {/* 1-Click Auto-Detected Launcher Toolbar */}
      <div className="gaolda-terminal-deck-bar">
        <div className="gaolda-terminal-launcher-chips">
          {installedClis.length > 0 ? (
            installedClis.map((cli) => (
              <button
                key={cli.id}
                type="button"
                className={`gaolda-btn gaolda-btn--compact ${cli.id === "shell" ? "gaolda-btn--primary" : ""}`}
                disabled={busy}
                onClick={() => void handleLaunchCli(cli.id)}
                title={`${cli.displayName} (${cli.resolvedPath ?? cli.command})`}
              >
                + {cli.displayName}
              </button>
            ))
          ) : (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
              disabled={busy}
              onClick={() => void handleLaunchCli("shell")}
            >
              + {t.newShellBtn}
            </button>
          )}
          {missingClis.slice(0, 4).map((cli) => (
            <span
              key={cli.id}
              className="gaolda-badge gaolda-badge--muted"
              title={`${cli.command} — ${t.notInstalledHint}`}
            >
              {cli.displayName}
            </span>
          ))}
        </div>

        <div className="gaolda-terminal-deck-controls">
          <label className="gaolda-checkbox-row gaolda-terminal-worktree-toggle">
            <input
              type="checkbox"
              checked={isolateWorktree}
              onChange={(e) => setIsolateWorktree(e.target.checked)}
            />
            <span>{t.isolateBranchToggle}</span>
          </label>

          <fieldset className="gaolda-layout-switch" aria-label={t.layoutLabel}>
            {(["1x1", "2x1", "2x2"] as const).map((modeOpt) => (
              <button
                key={modeOpt}
                type="button"
                className={`gaolda-btn gaolda-btn--compact ${layout === modeOpt ? "gaolda-btn--primary" : ""}`}
                aria-pressed={layout === modeOpt}
                onClick={() => setLayout(modeOpt)}
              >
                {modeOpt}
              </button>
            ))}
          </fieldset>

          <button
            type="button"
            className={`gaolda-btn gaolda-btn--compact ${busOpen ? "gaolda-btn--primary" : ""}`}
            onClick={() => setBusOpen((prev) => !prev)}
          >
            {t.sharedBusBtn} ({busMessages.length})
          </button>
        </div>
      </div>

      {offlineMode && <div className="gaolda-terminal-offline-note">{t.offlineNote}</div>}

      {errorMessage && (
        <div className="gaolda-banner-error" role="alert">
          {errorMessage}
        </div>
      )}

      {activeDiff && (
        <div className="gaolda-diff-box">
          <div className="gaolda-section-header-row">
            <strong>
              {activeDiff.branch} (+{activeDiff.totalAdditions} / -{activeDiff.totalDeletions})
            </strong>
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact"
              onClick={() => setActiveDiff(null)}
            >
              ✕
            </button>
          </div>
          <pre className="gaolda-diff-pre">{activeDiff.rawDiff || t.cleanDiff}</pre>
        </div>
      )}

      {/* Multi-Pane xterm Grid */}
      {visibleSessions.length === 0 ? (
        <div className="gaolda-terminal-deck-empty">
          <p className="gaolda-setting-desc">{t.emptyState}</p>
        </div>
      ) : (
        <div className={`gaolda-terminal-grid gaolda-terminal-grid--${layout}`}>
          {visibleSessions.map((sess) => {
            const wt = sess.worktreeId ? worktreeById.get(sess.worktreeId) : null;
            return (
              <section
                key={sess.id}
                className="gaolda-terminal-pane"
                aria-label={`${sess.cliId} terminal`}
              >
                <header className="gaolda-terminal-pane-head">
                  <div className="gaolda-terminal-pane-meta">
                    <span
                      className={`gaolda-dot ${sess.status === "running" ? "gaolda-dot--ready" : ""}`}
                      aria-hidden="true"
                    />
                    <strong>{sess.cliId}</strong>
                    <span className="gaolda-badge">{sess.status}</span>
                    {wt && (
                      <span className="gaolda-badge gaolda-badge--ok" title={wt.path}>
                        {wt.branch}
                      </span>
                    )}
                  </div>
                  <div className="gaolda-actions">
                    {wt && wt.status === "active" && (
                      <>
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact"
                          onClick={() => void handleViewWorktreeDiff(wt.id)}
                        >
                          {t.diffBtn}
                        </button>
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact"
                          onClick={() => void handlePromoteWorktree(wt.id)}
                        >
                          IDE
                        </button>
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--compact"
                          onClick={() => void handleMergeWorktree(wt.id)}
                        >
                          {t.mergeBtn}
                        </button>
                      </>
                    )}
                    {sess.status !== "running" && sess.resumeToken && (
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                        onClick={() => void handleLaunchCli(sess.cliId, sess.resumeToken)}
                      >
                        {t.resumeBtn}
                      </button>
                    )}
                    {sess.status === "running" && (
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                        onClick={() => void handleStopSession(sess.id)}
                      >
                        {t.stopBtn}
                      </button>
                    )}
                    <button
                      type="button"
                      className="gaolda-icon-btn"
                      aria-label={t.closePaneBtn}
                      title={t.closePaneBtn}
                      onClick={() => setOpenPaneIds((prev) => prev.filter((id) => id !== sess.id))}
                    >
                      ✕
                    </button>
                  </div>
                </header>

                <XtermViewport
                  sessionId={sess.id}
                  initialLog={logsById[sess.id] ?? ""}
                  theme={theme}
                  client={client}
                />

                {sess.status === "running" && (
                  <form
                    className="gaolda-terminal-quick-input"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSendQuickInput(sess.id);
                    }}
                  >
                    <input
                      type="text"
                      className="gaolda-input"
                      aria-label={t.sendInputPlaceholder}
                      placeholder={t.sendInputPlaceholder}
                      value={quickInputById[sess.id] ?? ""}
                      onChange={(e) =>
                        setQuickInputById((prev) => ({ ...prev, [sess.id]: e.target.value }))
                      }
                    />
                    <button type="submit" className="gaolda-btn gaolda-btn--compact">
                      ↵
                    </button>
                  </form>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Session Tabs Strip for Switching Archived/Background Sessions */}
      {sessions.length > visibleSessions.length && (
        <div className="gaolda-terminal-session-strip">
          {sessions.slice(0, 8).map((sess) => {
            const opened = openPaneIds.includes(sess.id);
            return (
              <button
                key={sess.id}
                type="button"
                className={`gaolda-port-chip ${opened ? "gaolda-port-chip--active" : ""}`}
                onClick={() => {
                  setOpenPaneIds((prev) =>
                    prev.includes(sess.id) ? prev : [...prev.slice(-3), sess.id],
                  );
                  void hydrateSessionLog(sess.id);
                }}
              >
                {sess.cliId} · {sess.status}
              </button>
            );
          })}
        </div>
      )}

      {/* Live Shared Coordination Bus Drawer */}
      {busOpen && (
        <div className="gaolda-bus-drawer" data-testid="shared-bus-drawer">
          <div className="gaolda-bus-messages">
            {busMessages.length === 0 ? (
              <p className="gaolda-setting-desc">{t.emptyBus}</p>
            ) : (
              busMessages.slice(-12).map((msg) => (
                <div key={msg.id} className="gaolda-bus-entry">
                  <span className="gaolda-badge">{msg.sender}</span>
                  <strong>{msg.topic}</strong>
                  <span className="gaolda-mono-inline">{JSON.stringify(msg.payload)}</span>
                </div>
              ))
            )}
          </div>
          <form
            className="gaolda-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handlePublishBus();
            }}
          >
            <input
              type="text"
              className="gaolda-input"
              aria-label={t.busInputPlaceholder}
              placeholder={t.busInputPlaceholder}
              value={busDraft}
              onChange={(e) => setBusDraft(e.target.value)}
            />
            <button type="submit" className="gaolda-btn gaolda-btn--compact gaolda-btn--primary">
              {t.busSendBtn}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
