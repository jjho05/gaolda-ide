import type {
  CliAvailability,
  CliSession,
  CliTurnCard,
  IdeHostStatus,
  Project,
  WorktreeDiffSummary,
  WorktreeEntry,
} from "@gaolda/contracts";
import { useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import { type DaemonClient, callTypedRpc } from "../services/daemonClient.js";

export interface WorktreeFleetPanelProps {
  client: DaemonClient;
  projects: Project[];
  activeProjectId: string | null;
  offlineMode: boolean;
  onPromotedToIde?: (ideStatus: IdeHostStatus) => void;
  messages: Messages;
}

export function WorktreeFleetPanel({
  client,
  projects,
  activeProjectId,
  offlineMode,
  onPromotedToIde,
  messages,
}: WorktreeFleetPanelProps) {
  const t = messages.m3.fleet;
  const targetProjectId = activeProjectId ?? projects[0]?.id ?? null;

  const [worktrees, setWorktrees] = useState<WorktreeEntry[]>([]);
  const [clis, setClis] = useState<CliAvailability[]>([]);
  const [sessions, setSessions] = useState<CliSession[]>([]);
  const [taskIdInput, setTaskIdInput] = useState("");
  const [selectedDiff, setSelectedDiff] = useState<WorktreeDiffSummary | null>(null);
  const [selectedCliId, setSelectedCliId] = useState<string>("claude");
  const [cliMode, setCliMode] = useState<"structured" | "pty">("structured");
  const [cliPrompt, setCliPrompt] = useState("");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionTurns, setSessionTurns] = useState<CliTurnCard[]>([]);
  const [sessionRawLog, setSessionRawLog] = useState("");
  const [logView, setLogView] = useState<"cards" | "raw">("cards");
  const [ptyInput, setPtyInput] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const refreshAll = useCallback(async () => {
    try {
      const [wtRes, cliRes, sessRes] = await Promise.all([
        callTypedRpc(
          client,
          "worktrees.list",
          targetProjectId ? { projectId: targetProjectId } : {},
        ),
        callTypedRpc(
          client,
          "clis.discover",
          targetProjectId ? { projectId: targetProjectId } : {},
        ),
        callTypedRpc(
          client,
          "clis.sessions",
          targetProjectId ? { projectId: targetProjectId } : {},
        ),
      ]);
      setWorktrees(Array.isArray(wtRes) ? wtRes : []);
      setClis(Array.isArray(cliRes) ? cliRes : []);
      setSessions(Array.isArray(sessRes) ? sessRes : []);
    } catch {
      // Initial optional hydrate may fail when mock client does not stub M3 methods
    }
  }, [client, targetProjectId]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    return client.onEvent((event) => {
      if (event.method === "worktree.updated" || event.method === "cli.status") {
        void refreshAll();
      } else if (event.method === "cli.turn" && event.params && typeof event.params === "object") {
        const card = event.params as CliTurnCard;
        if (card.sessionId === selectedSessionId) {
          setSessionTurns((prev) => [...prev, card]);
        }
      } else if (
        event.method === "cli.ptyData" &&
        event.params &&
        typeof event.params === "object"
      ) {
        const data = event.params as { sessionId?: string; chunk?: string };
        if (data.sessionId === selectedSessionId && typeof data.chunk === "string") {
          setSessionRawLog((prev) => prev + data.chunk);
        }
      }
    });
  }, [client, refreshAll, selectedSessionId]);

  async function handleCreateWorktree() {
    if (!targetProjectId || !taskIdInput.trim()) return;
    setWorking(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await callTypedRpc(client, "worktrees.create", {
        projectId: targetProjectId,
        taskId: taskIdInput.trim(),
      });
      setTaskIdInput("");
      setStatusMessage(`${t.createdNotice} ${created.branch}`);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  }

  async function handleViewDiff(worktreeId: string) {
    setWorking(true);
    setErrorMessage(null);
    try {
      const diff = await callTypedRpc(client, "worktrees.diff", { worktreeId });
      setSelectedDiff(diff);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  }

  async function handlePromote(worktreeId: string) {
    setWorking(true);
    setErrorMessage(null);
    try {
      const res = await callTypedRpc(client, "worktrees.promoteToIde", {
        worktreeId,
      });
      if (res?.ideStatus) {
        onPromotedToIde?.(res.ideStatus);
      }
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  }

  async function handleMerge(worktreeId: string) {
    setWorking(true);
    setErrorMessage(null);
    try {
      await client.call("worktrees.merge", { worktreeId, strategy: "squash" });
      setSelectedDiff(null);
      setStatusMessage(t.mergedNotice);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  }

  async function handleDiscard(worktreeId: string) {
    setWorking(true);
    setErrorMessage(null);
    try {
      await client.call("worktrees.discard", { worktreeId });
      setSelectedDiff(null);
      setStatusMessage(t.discardedNotice);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  }

  async function handleStartCli() {
    if (!targetProjectId) return;
    setWorking(true);
    setErrorMessage(null);
    try {
      const activeWt = worktrees.find((w) => w.status === "active");
      const sess = await callTypedRpc(client, "clis.start", {
        projectId: targetProjectId,
        worktreeId: activeWt?.id ?? null,
        cliId: selectedCliId,
        mode: cliMode,
        ...(cliPrompt.trim() ? { prompt: cliPrompt.trim() } : {}),
      });
      setSelectedSessionId(sess.id);
      setCliPrompt("");
      await refreshAll();
      await handleInspectSession(sess.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setWorking(false);
    }
  }

  async function handleInspectSession(sessionId: string) {
    setSelectedSessionId(sessionId);
    try {
      const logs = await callTypedRpc(client, "clis.logs", {
        sessionId,
      });
      setSessionTurns(Array.isArray(logs?.turns) ? logs.turns : []);
      setSessionRawLog(typeof logs?.rawLog === "string" ? logs.rawLog : "");
    } catch {
      // ignore
    }
  }

  async function handleSendPtyInput() {
    if (!selectedSessionId || !ptyInput) return;
    try {
      await client.call("clis.sendInput", {
        sessionId: selectedSessionId,
        data: `${ptyInput}\n`,
      });
      setPtyInput("");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleStopSession(sessionId: string) {
    try {
      await client.call("clis.stop", { sessionId });
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="gaolda-m3-fleet">
      {errorMessage && (
        <div className="gaolda-banner gaolda-banner--error" role="alert">
          {errorMessage}
        </div>
      )}
      {statusMessage && <div className="gaolda-banner gaolda-banner--info">{statusMessage}</div>}

      <div className="gaolda-settings-section">
        <div className="gaolda-section-header-row">
          <div>
            <h2 className="gaolda-section-heading">{t.worktreesHeading}</h2>
            <p className="gaolda-setting-desc">{t.worktreesDesc}</p>
          </div>
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact"
            onClick={() => void refreshAll()}
            disabled={working}
          >
            {t.refreshBtn}
          </button>
        </div>

        <div className="gaolda-inline-form">
          <input
            type="text"
            className="gaolda-input"
            aria-label={t.taskIdLabel}
            placeholder={t.taskIdPlaceholder}
            value={taskIdInput}
            onChange={(e) => setTaskIdInput(e.target.value)}
            disabled={!targetProjectId || working}
          />
          <button
            type="button"
            className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
            onClick={() => void handleCreateWorktree()}
            disabled={!targetProjectId || !taskIdInput.trim() || working}
          >
            {t.createWorktreeBtn}
          </button>
        </div>

        {worktrees.length === 0 ? (
          <p className="gaolda-setting-desc">{t.emptyWorktrees}</p>
        ) : (
          <div className="gaolda-settings-rows">
            {worktrees.map((wt) => (
              <div key={wt.id} className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">
                    {wt.branch}{" "}
                    <span className="gaolda-pill-badge">
                      {wt.promotedToIde ? t.promotedBadge : wt.status}
                    </span>
                  </span>
                  <p className="gaolda-setting-desc gaolda-mono-inline">{wt.path}</p>
                </div>
                {wt.status === "active" && (
                  <div className="gaolda-actions">
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--compact"
                      disabled={working}
                      onClick={() => void handleViewDiff(wt.id)}
                    >
                      {t.diffBtn}
                    </button>
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
                      disabled={working}
                      onClick={() => void handlePromote(wt.id)}
                    >
                      {t.promoteBtn}
                    </button>
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--compact"
                      disabled={working}
                      onClick={() => void handleMerge(wt.id)}
                    >
                      {t.mergeBtn}
                    </button>
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--danger gaolda-btn--compact"
                      disabled={working}
                      onClick={() => void handleDiscard(wt.id)}
                    >
                      {t.discardBtn}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {selectedDiff && (
          <div className="gaolda-diff-box">
            <div className="gaolda-section-header-row">
              <strong>
                {selectedDiff.branch} (+{selectedDiff.totalAdditions} / -
                {selectedDiff.totalDeletions})
              </strong>
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                onClick={() => setSelectedDiff(null)}
              >
                ×
              </button>
            </div>
            {selectedDiff.files.length === 0 ? (
              <p className="gaolda-setting-desc">{t.cleanDiff}</p>
            ) : (
              selectedDiff.files.map((file) => (
                <div key={file.path} className="gaolda-diff-file">
                  <div className="gaolda-mono-inline">
                    {file.path} ({file.status} · +{file.additions} / -{file.deletions})
                  </div>
                  <pre className="gaolda-diff-pre">{file.patch || "(binary / empty)"}</pre>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="gaolda-settings-section">
        <h2 className="gaolda-section-heading">{t.clisHeading}</h2>
        <p className="gaolda-setting-desc">
          {t.clisDesc}
          {offlineMode ? ` · ${t.offlineCliNote}` : ""}
        </p>

        <div className="gaolda-cli-grid">
          {clis.map((cli) => (
            <button
              key={cli.id}
              type="button"
              className={`gaolda-cli-chip ${selectedCliId === cli.id ? "gaolda-cli-chip--active" : ""}`}
              onClick={() => setSelectedCliId(cli.id)}
            >
              <span>{cli.displayName}</span>
              <span className="gaolda-pill-badge">
                {cli.installed ? t.installedBadge : t.missingBadge}
              </span>
            </button>
          ))}
        </div>

        <div className="gaolda-inline-form">
          <select
            aria-label={t.cliModeLabel}
            className="gaolda-select"
            value={cliMode}
            onChange={(e) => setCliMode(e.target.value as "structured" | "pty")}
          >
            <option value="structured">{t.modeStructured}</option>
            <option value="pty">{t.modePty}</option>
          </select>
          <input
            type="text"
            className="gaolda-input"
            aria-label={t.cliPromptLabel}
            placeholder={t.cliPromptPlaceholder}
            value={cliPrompt}
            onChange={(e) => setCliPrompt(e.target.value)}
            disabled={!targetProjectId || working}
          />
          <button
            type="button"
            className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
            onClick={() => void handleStartCli()}
            disabled={!targetProjectId || working}
          >
            {t.launchCliBtn}
          </button>
        </div>

        {sessions.length > 0 && (
          <div className="gaolda-settings-rows">
            {sessions.map((sess) => (
              <div key={sess.id} className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">
                    {sess.cliId} · {sess.mode} ({sess.status})
                  </span>
                  <p className="gaolda-setting-desc gaolda-mono-inline">{sess.cwd}</p>
                </div>
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--compact"
                    onClick={() => void handleInspectSession(sess.id)}
                  >
                    {t.inspectLogsBtn}
                  </button>
                  {sess.status === "running" && (
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--danger gaolda-btn--compact"
                      onClick={() => void handleStopSession(sess.id)}
                    >
                      {t.stopCliBtn}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {selectedSessionId && (
          <div className="gaolda-diff-box">
            <div className="gaolda-section-header-row">
              <div className="gaolda-actions">
                <button
                  type="button"
                  className={`gaolda-btn gaolda-btn--compact ${logView === "cards" ? "gaolda-btn--primary" : ""}`}
                  onClick={() => setLogView("cards")}
                >
                  {t.turnCardsTab} ({sessionTurns.length})
                </button>
                <button
                  type="button"
                  className={`gaolda-btn gaolda-btn--compact ${logView === "raw" ? "gaolda-btn--primary" : ""}`}
                  onClick={() => setLogView("raw")}
                >
                  {t.rawLogTab}
                </button>
              </div>
            </div>
            {logView === "cards" ? (
              <div className="gaolda-turn-list">
                {sessionTurns.map((card) => (
                  <div key={card.id} className="gaolda-turn-card">
                    <strong>{card.title}</strong>
                    <pre className="gaolda-diff-pre">{card.content}</pre>
                  </div>
                ))}
              </div>
            ) : (
              <pre className="gaolda-diff-pre">{sessionRawLog || "(empty)"}</pre>
            )}
            <div className="gaolda-inline-form">
              <input
                type="text"
                className="gaolda-input"
                aria-label={t.sendInputLabel}
                placeholder={t.sendInputPlaceholder}
                value={ptyInput}
                onChange={(e) => setPtyInput(e.target.value)}
              />
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                onClick={() => void handleSendPtyInput()}
              >
                {t.sendInputBtn}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
