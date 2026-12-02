import type {
  SpecDispatchResult,
  SpecGraphMode,
  SpecGraphSnapshot,
  SpecNodeStatus,
} from "@gaolda/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type { DaemonClient, Project } from "../services/daemonClient.js";

export interface SpecGraphViewProps {
  client: DaemonClient;
  activeProject: Project | null;
  messages: Messages;
}

const ALL_STATUSES: readonly SpecNodeStatus[] = [
  "pending",
  "ready",
  "running",
  "review",
  "done",
  "failed",
  "blocked",
];

export function SpecGraphView({ client, activeProject, messages }: SpecGraphViewProps) {
  const [snapshot, setSnapshot] = useState<SpecGraphSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newId, setNewId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDeps, setNewDeps] = useState("");

  const t = messages.m4.specGraph;

  const refresh = useCallback(async () => {
    if (!activeProject) {
      setSnapshot(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = (await client.call("specs.load", {
        projectId: activeProject.id,
      })) as SpecGraphSnapshot;
      setSnapshot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeProject, client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!activeProject) return;
    return client.onEvent((evt) => {
      if (evt.method === "specs.updated" && evt.params && typeof evt.params === "object") {
        const next = evt.params as SpecGraphSnapshot;
        if (next.projectId === activeProject.id) {
          setSnapshot(next);
        }
      }
    });
  }, [activeProject, client]);

  async function handleModeChange(mode: SpecGraphMode): Promise<void> {
    if (!activeProject) return;
    setError(null);
    setNotice(null);
    try {
      const res = (await client.call("specs.setMode", {
        projectId: activeProject.id,
        mode,
      })) as SpecGraphSnapshot;
      setSnapshot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCreateSpec(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!activeProject) return;
    const id = newId.trim();
    const title = newTitle.trim();
    if (!id || !title) return;
    const dependsOn = newDeps
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    setError(null);
    setNotice(null);
    try {
      const res = (await client.call("specs.create", {
        projectId: activeProject.id,
        id,
        title,
        dependsOn,
      })) as SpecGraphSnapshot;
      setSnapshot(res);
      setNewId("");
      setNewTitle("");
      setNewDeps("");
      setNotice(`${t.createdPrefix} ${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleUpdateStatus(nodeId: string, status: SpecNodeStatus): Promise<void> {
    if (!activeProject) return;
    setError(null);
    try {
      const res = (await client.call("specs.updateNode", {
        projectId: activeProject.id,
        nodeId,
        status,
      })) as SpecGraphSnapshot;
      setSnapshot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDispatchReady(): Promise<void> {
    if (!activeProject) return;
    setError(null);
    setNotice(null);
    try {
      const res = (await client.call("specs.dispatchReady", {
        projectId: activeProject.id,
      })) as SpecDispatchResult;
      setSnapshot(res.snapshot);
      setNotice(
        res.dispatchedNodeIds.length > 0
          ? `${t.dispatchedPrefix} ${res.dispatchedNodeIds.join(", ")}`
          : (res.skippedReason ?? t.nothingToDispatch),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (!activeProject) {
    return (
      <section className="gaolda-settings-section">
        <h2 className="gaolda-section-heading">{t.heading}</h2>
        <p className="gaolda-setting-desc">{t.noProjectHint}</p>
      </section>
    );
  }

  const mode = snapshot?.mode ?? "navigator";
  const hasCycles = (snapshot?.cyclePaths.length ?? 0) > 0;

  return (
    <section className="gaolda-settings-section" aria-label={t.heading}>
      <div className="gaolda-m4-header-row">
        <div>
          <h2 className="gaolda-section-heading">{t.heading}</h2>
          <p className="gaolda-setting-desc">{t.desc}</p>
        </div>
        <div className="gaolda-segmented-row">
          <button
            type="button"
            className={`gaolda-btn gaolda-btn--compact ${mode === "navigator" ? "gaolda-btn--primary" : ""}`}
            onClick={() => void handleModeChange("navigator")}
          >
            {t.navigatorModeBtn}
          </button>
          <button
            type="button"
            className={`gaolda-btn gaolda-btn--compact ${mode === "dag" ? "gaolda-btn--primary" : ""}`}
            onClick={() => void handleModeChange("dag")}
          >
            {t.dagModeBtn}
          </button>
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
            disabled={mode !== "dag" || hasCycles || loading}
            onClick={() => void handleDispatchReady()}
          >
            {t.dispatchReadyBtn}
          </button>
        </div>
      </div>

      {snapshot && (
        <div className="gaolda-m4-meta-bar">
          <span className="gaolda-badge">
            {t.workersLabel}: {snapshot.activeWorkers}/{snapshot.maxParallelWorkers}
          </span>
          <span className="gaolda-badge">
            {snapshot.nodes.length} {t.nodesLabel} · {snapshot.edges.length} {t.edgesLabel}
          </span>
          {snapshot.topologicalOrder.length > 0 && (
            <span className="gaolda-mono-inline">{snapshot.topologicalOrder.join(" → ")}</span>
          )}
        </div>
      )}

      {hasCycles && snapshot && (
        <div className="gaolda-banner-error" role="alert">
          {t.cycleDetectedPrefix} {snapshot.cyclePaths.map((c) => c.join(" → ")).join(" | ")}
        </div>
      )}

      {error && (
        <div className="gaolda-banner-error" role="alert">
          {error}
        </div>
      )}
      {notice && <output className="gaolda-onboarding-result">{notice}</output>}

      <form className="gaolda-m4-create-form" onSubmit={(e) => void handleCreateSpec(e)}>
        <input
          type="text"
          className="gaolda-input"
          aria-label={t.nodeIdLabel}
          placeholder={t.nodeIdPlaceholder}
          value={newId}
          onChange={(e) => setNewId(e.target.value)}
        />
        <input
          type="text"
          className="gaolda-input"
          aria-label={t.nodeTitleLabel}
          placeholder={t.nodeTitlePlaceholder}
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
        />
        <input
          type="text"
          className="gaolda-input"
          aria-label={t.dependsOnLabel}
          placeholder={t.dependsOnPlaceholder}
          value={newDeps}
          onChange={(e) => setNewDeps(e.target.value)}
        />
        <button type="submit" className="gaolda-btn gaolda-btn--compact gaolda-btn--primary">
          {t.createNodeBtn}
        </button>
      </form>

      {snapshot && snapshot.nodes.length === 0 ? (
        <p className="gaolda-setting-desc">{t.emptySpecs}</p>
      ) : (
        <div className="gaolda-m4-node-grid">
          {(snapshot?.nodes ?? []).map((node) => (
            <article
              key={node.id}
              className={`gaolda-m4-node-card ${node.inCycle ? "gaolda-m4-node-card--cycle" : ""}`}
            >
              <div className="gaolda-m4-node-top">
                <div>
                  <strong>{node.title}</strong>
                  <div className="gaolda-mono-inline">{node.id}</div>
                </div>
                <select
                  aria-label={`${t.statusLabel} ${node.id}`}
                  className="gaolda-select"
                  value={node.status}
                  onChange={(e) =>
                    void handleUpdateStatus(node.id, e.target.value as SpecNodeStatus)
                  }
                >
                  {ALL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div className="gaolda-m4-node-meta">
                <span>
                  {t.dependsPrefix}: {node.dependsOn.length > 0 ? node.dependsOn.join(", ") : "—"}
                </span>
                {node.worktree && <span className="gaolda-mono-inline">{node.worktree}</span>}
                <span className={`gaolda-badge ${node.unblocked ? "gaolda-badge--ready" : ""}`}>
                  {node.inCycle ? t.cycleBadge : node.unblocked ? t.unblockedBadge : t.blockedBadge}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
