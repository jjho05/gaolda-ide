import type {
  SpecDispatchResult,
  SpecGraphMode,
  SpecGraphSnapshot,
  SpecNodeStatus,
  SpecReadNodeResult,
} from "@gaolda/contracts";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type { DaemonClient, Project } from "../services/daemonClient.js";

const STATUS_COLORS: Record<SpecNodeStatus, string> = {
  done: "#10b981",
  running: "#38bdf8",
  ready: "#22d3ee",
  review: "#a78bfa",
  pending: "#94a3b8",
  blocked: "#f59e0b",
  failed: "#f87171",
};

interface LayoutNode {
  id: string;
  title: string;
  status: SpecNodeStatus;
  inCycle: boolean;
  x: number;
  y: number;
}

function computeDagLayout(snapshot: SpecGraphSnapshot | null): {
  nodes: LayoutNode[];
  width: number;
  height: number;
  byId: Map<string, LayoutNode>;
} {
  if (!snapshot || snapshot.nodes.length === 0) {
    return { nodes: [], width: 420, height: 140, byId: new Map() };
  }

  const nodeMap = new Map(snapshot.nodes.map((n) => [n.id, n]));
  const depthMap = new Map<string, number>();

  const computeDepth = (id: string, visiting: Set<string>): number => {
    const cached = depthMap.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const node = nodeMap.get(id);
    let maxParent = -1;
    for (const dep of node?.dependsOn ?? []) {
      if (nodeMap.has(dep)) {
        maxParent = Math.max(maxParent, computeDepth(dep, visiting));
      }
    }
    visiting.delete(id);
    const depth = maxParent + 1;
    depthMap.set(id, depth);
    return depth;
  };

  for (const n of snapshot.nodes) {
    computeDepth(n.id, new Set());
  }

  const columns = new Map<number, typeof snapshot.nodes>();
  for (const n of snapshot.nodes) {
    const col = depthMap.get(n.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(n);
    columns.set(col, list);
  }

  const NODE_W = 168;
  const NODE_H = 54;
  const COL_GAP = 56;
  const ROW_GAP = 22;
  const PAD_X = 20;
  const PAD_Y = 20;

  const layoutNodes: LayoutNode[] = [];
  const byId = new Map<string, LayoutNode>();
  let maxCols = 1;
  let maxRows = 1;

  for (const [col, items] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    maxCols = Math.max(maxCols, col + 1);
    maxRows = Math.max(maxRows, items.length);
    items.forEach((n, row) => {
      const ln: LayoutNode = {
        id: n.id,
        title: n.title,
        status: n.status,
        inCycle: n.inCycle,
        x: PAD_X + col * (NODE_W + COL_GAP),
        y: PAD_Y + row * (NODE_H + ROW_GAP),
      };
      layoutNodes.push(ln);
      byId.set(n.id, ln);
    });
  }

  return {
    nodes: layoutNodes,
    width: Math.max(420, PAD_X * 2 + maxCols * NODE_W + (maxCols - 1) * COL_GAP),
    height: Math.max(120, PAD_Y * 2 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP),
    byId,
  };
}

export interface SpecGraphViewProps {
  client: DaemonClient;
  activeProject: Project | null;
  compact?: boolean;
  onOpenWorktrees?: () => void;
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

export function SpecGraphView({
  client,
  activeProject,
  compact = false,
  onOpenWorktrees,
  messages,
}: SpecGraphViewProps) {
  const [snapshot, setSnapshot] = useState<SpecGraphSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newId, setNewId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDeps, setNewDeps] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [savingNode, setSavingNode] = useState(false);

  const dagLayout = useMemo(() => computeDagLayout(snapshot), [snapshot]);
  const selectedNode = useMemo(
    () => snapshot?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [snapshot, selectedNodeId],
  );

  useEffect(() => {
    if (!selectedNode || !activeProject) {
      return;
    }
    setEditTitle(selectedNode.title);
    setEditBody(selectedNode.bodyPreview);
    let cancelled = false;
    void client
      .call("specs.readNode", {
        projectId: activeProject.id,
        nodeId: selectedNode.id,
      })
      .then((res) => {
        if (cancelled || !res || typeof res !== "object") return;
        const full = res as SpecReadNodeResult;
        if (typeof full.body === "string") {
          setEditBody(full.body);
        }
        if (full.node && typeof full.node.title === "string") {
          setEditTitle(full.node.title);
        }
      })
      .catch(() => {
        // Keep preview fallback if older daemon/mock does not implement specs.readNode
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject, client, selectedNode]);

  async function handleSeedStarterPlan(): Promise<void> {
    if (!activeProject) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await client.call("specs.create", {
        projectId: activeProject.id,
        id: "spec-architecture",
        title: "Architecture & Contracts",
        dependsOn: [],
        body: "## Goal\nDefine data contracts, schemas, and boundaries.\n\n## Acceptance Criteria\n- Types and API contracts frozen.",
      });
      await client.call("specs.create", {
        projectId: activeProject.id,
        id: "spec-implementation",
        title: "Core Implementation",
        dependsOn: ["spec-architecture"],
        body: "## Goal\nImplement core modules cleanly against contracts.\n\n## Acceptance Criteria\n- Unit and integration tests pass.",
      });
      const finalSnap = (await client.call("specs.create", {
        projectId: activeProject.id,
        id: "spec-verification",
        title: "QA & Release Verification",
        dependsOn: ["spec-implementation"],
        body: "## Goal\nVerify end-to-end flows, lint, typecheck, and offline behavior.",
      })) as SpecGraphSnapshot;
      setSnapshot(finalSnap);
      setSelectedNodeId("spec-architecture");
      setNotice("3 starter specs created in .gaolda/specs/");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveSelectedNode(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!activeProject || !selectedNode) return;
    setSavingNode(true);
    setError(null);
    setNotice(null);
    try {
      const updated = (await client.call("specs.updateNode", {
        projectId: activeProject.id,
        nodeId: selectedNode.id,
        title: editTitle.trim() || selectedNode.title,
        body: editBody,
      })) as SpecGraphSnapshot;
      setSnapshot(updated);
      setNotice(`Saved .gaolda/specs/${selectedNode.id}.md`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingNode(false);
    }
  }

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
      setShowCreateForm(false);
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
    <section
      className={compact ? "gaolda-spec-dock" : "gaolda-settings-section"}
      aria-label={t.heading}
    >
      {!compact && (
        <div className="gaolda-m4-header-row">
          <div>
            <h2 className="gaolda-section-heading">{t.heading}</h2>
            <p className="gaolda-setting-desc">{t.desc}</p>
          </div>
        </div>
      )}

      <div className="gaolda-spec-toolbar">
        <div className="gaolda-tablist">
          <button
            type="button"
            className="gaolda-tab"
            aria-pressed={mode === "navigator"}
            data-active={mode === "navigator" ? "true" : "false"}
            onClick={() => void handleModeChange("navigator")}
          >
            {t.navigatorModeBtn}
          </button>
          <button
            type="button"
            className="gaolda-tab"
            aria-pressed={mode === "dag"}
            data-active={mode === "dag" ? "true" : "false"}
            onClick={() => void handleModeChange("dag")}
          >
            {t.dagModeBtn}
          </button>
        </div>

        <div className="gaolda-actions">
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact"
            onClick={() => setShowCreateForm((prev) => !prev)}
          >
            {showCreateForm ? "×" : `+ ${t.createNodeBtn}`}
          </button>
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
            disabled={mode !== "dag" || hasCycles || loading}
            title={
              mode !== "dag" ? `${t.dagModeBtn}` : hasCycles ? t.cycleBadge : t.dispatchReadyBtn
            }
            onClick={() => void handleDispatchReady()}
          >
            {t.dispatchReadyBtn}
          </button>
        </div>
      </div>

      {snapshot && snapshot.nodes.length > 0 && (
        <div className="gaolda-m4-meta-bar">
          <span className="gaolda-badge">
            {snapshot.nodes.length} {t.nodesLabel} · {snapshot.edges.length} {t.edgesLabel}
          </span>
          <span className="gaolda-badge">
            {t.workersLabel}: {snapshot.activeWorkers}/{snapshot.maxParallelWorkers}
          </span>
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

      {showCreateForm && (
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
      )}

      {snapshot && snapshot.nodes.length === 0 ? (
        <div className="gaolda-spec-empty-box">
          <p className="gaolda-setting-desc">{t.emptySpecs}</p>
          <div className="gaolda-actions">
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
              disabled={loading}
              onClick={() => void handleSeedStarterPlan()}
            >
              + Starter Plan (3 specs)
            </button>
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact"
              onClick={() => setShowCreateForm(true)}
            >
              + {t.createNodeBtn}
            </button>
          </div>
        </div>
      ) : (
        <>
          {dagLayout.nodes.length > 0 && snapshot && (
            <div className="gaolda-spec-dag-canvas" data-testid="spec-dag-canvas">
              <svg
                className="gaolda-spec-dag-svg"
                width={dagLayout.width}
                height={dagLayout.height}
                viewBox={`0 0 ${dagLayout.width} ${dagLayout.height}`}
                role="img"
                aria-label={t.heading}
              >
                <defs>
                  <marker
                    id="gaolda-dag-arrow"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M0,0 L7,3.5 L0,7 Z" fill="var(--gaolda-text-muted)" />
                  </marker>
                  <marker
                    id="gaolda-dag-arrow-ok"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M0,0 L7,3.5 L0,7 Z" fill="#10b981" />
                  </marker>
                </defs>
                {snapshot.edges.map((edge) => {
                  const src = dagLayout.byId.get(edge.from);
                  const dst = dagLayout.byId.get(edge.to);
                  if (!src || !dst) return null;
                  const x1 = src.x + 168;
                  const y1 = src.y + 27;
                  const x2 = dst.x;
                  const y2 = dst.y + 27;
                  const cx = (x1 + x2) / 2;
                  const strokeColor =
                    src.inCycle && dst.inCycle
                      ? "#f87171"
                      : edge.satisfied
                        ? "#10b981"
                        : "var(--gaolda-border-strong)";
                  return (
                    <path
                      key={`${edge.from}->${edge.to}`}
                      d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={edge.satisfied ? 2 : 1.5}
                      strokeDasharray={edge.satisfied ? undefined : "4 3"}
                      markerEnd={
                        edge.satisfied ? "url(#gaolda-dag-arrow-ok)" : "url(#gaolda-dag-arrow)"
                      }
                    />
                  );
                })}
                {dagLayout.nodes.map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  const dotColor = STATUS_COLORS[node.status];
                  const truncatedTitle =
                    node.title.length > 20 ? `${node.title.slice(0, 19)}…` : node.title;
                  return (
                    <a
                      key={node.id}
                      href={`#spec-${node.id}`}
                      className="gaolda-spec-dag-node"
                      onClick={(e) => {
                        e.preventDefault();
                        setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                      }}
                    >
                      <g transform={`translate(${node.x}, ${node.y})`}>
                        <rect
                          width="168"
                          height="54"
                          rx="8"
                          fill="var(--gaolda-bg-chrome)"
                          stroke={
                            node.inCycle
                              ? "#f87171"
                              : isSelected
                                ? "var(--gaolda-accent)"
                                : "var(--gaolda-border-subtle)"
                          }
                          strokeWidth={isSelected || node.inCycle ? 2 : 1}
                        />
                        <circle cx="14" cy="20" r="4.5" fill={dotColor} />
                        <text
                          x="26"
                          y="24"
                          fill="var(--gaolda-text-primary)"
                          fontSize="12"
                          fontWeight="600"
                        >
                          {truncatedTitle}
                        </text>
                        <text
                          x="14"
                          y="42"
                          fill="var(--gaolda-text-muted)"
                          fontSize="10.5"
                          fontFamily="var(--gaolda-font-mono)"
                        >
                          {node.id} · {node.status}
                        </text>
                      </g>
                    </a>
                  );
                })}
              </svg>
            </div>
          )}
          {selectedNode && (
            <form
              className="gaolda-spec-editor-box"
              data-testid="spec-inline-editor"
              onSubmit={(e) => void handleSaveSelectedNode(e)}
            >
              <div className="gaolda-m4-node-top">
                <strong className="gaolda-mono-inline">.gaolda/specs/{selectedNode.id}.md</strong>
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--compact"
                    onClick={() => {
                      const prompt = `Implement spec "${selectedNode.title}" (${selectedNode.filePath}):\n${editBody}`;
                      void navigator.clipboard?.writeText(prompt).catch(() => undefined);
                      setNotice(`Copied prompt for ${selectedNode.id}`);
                    }}
                  >
                    Copy Prompt
                  </button>
                  <button
                    type="submit"
                    className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                    disabled={savingNode}
                  >
                    Save Markdown
                  </button>
                </div>
              </div>
              <input
                type="text"
                className="gaolda-input"
                aria-label="Edit spec title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
              />
              <textarea
                className="gaolda-textarea"
                rows={4}
                aria-label="Edit spec markdown"
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
              />
            </form>
          )}
          <div className="gaolda-m4-node-grid">
            {(snapshot?.nodes ?? []).map((node) => (
              <article
                key={node.id}
                className={`gaolda-m4-node-card ${node.inCycle ? "gaolda-m4-node-card--cycle" : ""} ${selectedNodeId === node.id ? "gaolda-m4-node-card--selected" : ""}`}
              >
                <div className="gaolda-m4-node-top">
                  <button
                    type="button"
                    className="gaolda-spec-card-trigger"
                    onClick={() => setSelectedNodeId((prev) => (prev === node.id ? null : node.id))}
                  >
                    <span
                      className="gaolda-dot"
                      style={{ backgroundColor: STATUS_COLORS[node.status] }}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>{node.title}</strong>
                      <div className="gaolda-mono-inline">{node.id}</div>
                    </div>
                  </button>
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
                  {node.worktree &&
                    (onOpenWorktrees ? (
                      <button
                        type="button"
                        className="gaolda-btn-ghost gaolda-mono-inline"
                        onClick={onOpenWorktrees}
                      >
                        {node.worktree} ↗
                      </button>
                    ) : (
                      <span className="gaolda-mono-inline">{node.worktree}</span>
                    ))}
                  {(node.status === "running" || node.status === "review") && (
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--compact"
                      onClick={() => void handleUpdateStatus(node.id, "done")}
                    >
                      ✓ Done
                    </button>
                  )}
                  <span className={`gaolda-badge ${node.unblocked ? "gaolda-badge--ready" : ""}`}>
                    {node.inCycle
                      ? t.cycleBadge
                      : node.unblocked
                        ? t.unblockedBadge
                        : t.blockedBadge}
                  </span>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
