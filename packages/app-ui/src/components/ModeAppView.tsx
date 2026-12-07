import type { DockTabId, ThemeId } from "@gaolda/contracts";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type {
  AgentHostStatus,
  DaemonClient,
  IdeHostStatus,
  Project,
} from "../services/daemonClient.js";
import { formatShortcut } from "../utils/shortcuts.js";
import { BrowserPreviewPanel } from "./BrowserPreviewPanel.js";
import { MultiTerminalDeck } from "./MultiTerminalDeck.js";
import { SpecGraphView } from "./SpecGraphView.js";
import { WorktreeFleetPanel } from "./WorktreeFleetPanel.js";

export interface ModeAppViewProps {
  client?: DaemonClient;
  theme?: ThemeId;
  offlineMode?: boolean;
  activeModelCtxSize?: number | null;
  isActive?: boolean;
  renderAgentIframe?: boolean;
  agentHibernatedByUser?: boolean;
  projects: Project[];
  activeProjectId: string | null;
  agentStatus: AgentHostStatus;
  showAddRepoForm: boolean;
  dockOpen?: boolean;
  onToggleDock?: () => void;
  onOpenDock?: () => void;
  dockTab?: DockTabId;
  onSelectDockTab?: (tab: DockTabId) => void;
  dockWidth?: number;
  onPromotedWorktreeToIde?: (ideStatus: IdeHostStatus) => void;
  busy: boolean;
  errorMessage: string | null;
  onCloseAddRepoForm: () => void;
  onOpenInIde: (projectId: string) => void;
  onRegisterProject: (path: string, name?: string) => Promise<boolean>;
  onEnsureAgent: (projectId?: string) => Promise<void>;
  onHibernateAgent: () => Promise<void>;
  messages: Messages;
}

/**
 * Full-bleed Agents workspace powered by DeepSeek Harness (`@gaolda/agent-harness`)
 * with an optional toggleable right Tool Dock (Terminals/CLIs, Browser Preview, Spec Graph, Worktrees).
 */
export function ModeAppView({
  client,
  theme = "gaolda-dark",
  offlineMode = false,
  activeModelCtxSize = null,
  isActive = true,
  renderAgentIframe = true,
  agentHibernatedByUser = false,
  projects,
  activeProjectId,
  agentStatus,
  showAddRepoForm,
  dockOpen = false,
  onToggleDock,
  onOpenDock,
  dockTab = "terminals",
  onSelectDockTab,
  dockWidth = 380,
  onPromotedWorktreeToIde,
  busy,
  errorMessage,
  onCloseAddRepoForm,
  onOpenInIde,
  onRegisterProject,
  onEnsureAgent,
  onHibernateAgent,
  messages,
}: ModeAppViewProps) {
  const [manualPath, setManualPath] = useState("");
  const [manualName, setManualName] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [hibernatedManually, setHibernatedManually] = useState(false);
  const [ensuring, setEnsuring] = useState(false);
  const [hibernatingAgent, setHibernatingAgent] = useState(false);
  const [agentBootError, setAgentBootError] = useState<string | null>(null);

  const lastRequestedKeyRef = useRef<string | null>(null);
  const ensureSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const t = messages.agents;
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;
  const targetKey = activeProject?.id ?? "__default__";

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (agentStatus.state !== "hibernated") {
      setHibernatedManually(false);
    }
  }, [agentStatus.state]);

  const startAgentEnsure = useCallback(
    (projectId: string | undefined, key: string) => {
      const seq = ++ensureSeqRef.current;
      lastRequestedKeyRef.current = key;
      setEnsuring(true);
      setAgentBootError(null);
      void onEnsureAgent(projectId)
        .catch((err) => {
          if (mountedRef.current && ensureSeqRef.current === seq) {
            setAgentBootError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (mountedRef.current && ensureSeqRef.current === seq) {
            setEnsuring(false);
          }
        });
    },
    [onEnsureAgent],
  );

  useEffect(() => {
    if (!isActive || hibernatedManually || agentHibernatedByUser || hibernatingAgent) {
      return;
    }

    const matchesReady =
      agentStatus.state === "ready" &&
      agentStatus.url !== null &&
      (activeProject === null || agentStatus.workspacePath === activeProject.path);

    if (matchesReady || lastRequestedKeyRef.current === targetKey) {
      return;
    }

    startAgentEnsure(activeProject?.id, targetKey);
  }, [
    isActive,
    activeProject,
    agentHibernatedByUser,
    agentStatus.state,
    agentStatus.url,
    agentStatus.workspacePath,
    hibernatedManually,
    hibernatingAgent,
    startAgentEnsure,
    targetKey,
  ]);

  async function handleManualSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedPath = manualPath.trim();
    if (!trimmedPath) {
      setLocalError(t.invalidPathError);
      return;
    }
    setLocalError(null);
    const trimmedName = manualName.trim();
    try {
      const ok = await onRegisterProject(
        trimmedPath,
        trimmedName.length > 0 ? trimmedName : undefined,
      );
      if (ok) {
        setManualPath("");
        setManualName("");
        onCloseAddRepoForm();
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleHibernateAgentClick(): Promise<void> {
    if (hibernatingAgent || ensuring) return;
    setHibernatingAgent(true);
    setAgentBootError(null);
    try {
      await onHibernateAgent();
      if (mountedRef.current) {
        setHibernatedManually(true);
        lastRequestedKeyRef.current = null;
      }
    } catch (err) {
      if (mountedRef.current) {
        setAgentBootError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setHibernatingAgent(false);
      }
    }
  }

  function handleWakeAgentClick(): void {
    if (ensuring || hibernatingAgent) return;
    setHibernatedManually(false);
    startAgentEnsure(activeProject?.id, targetKey);
  }

  const effectiveHibernated = hibernatedManually || agentHibernatedByUser;
  const agentRunning = agentStatus.state === "ready" || agentStatus.state === "booting";
  const agentReady =
    !effectiveHibernated &&
    !agentBootError &&
    !ensuring &&
    agentStatus.state === "ready" &&
    agentStatus.url !== null;

  const activeToolTab: Exclude<DockTabId, "agents"> = dockTab === "agents" ? "terminals" : dockTab;
  const showToolRail = Boolean(client && activeProject);
  const showToolDock = showToolRail && dockOpen;

  const toolTabMeta: Record<Exclude<DockTabId, "agents">, string> = {
    terminals: messages.ide.terminalsDockTitle,
    preview: messages.settings.categories.browserPreview,
    specs: messages.settings.categories.specGraph,
    worktrees: messages.agents.worktreeLabel,
  };

  function handleToolRailClick(tabId: Exclude<DockTabId, "agents">): void {
    if (dockOpen && activeToolTab === tabId) {
      onToggleDock?.();
      return;
    }
    onSelectDockTab?.(tabId);
    if (!dockOpen) {
      onOpenDock?.();
    }
  }

  return (
    <section className="gaolda-agents-stage" aria-label={t.regionLabel}>
      {showAddRepoForm && (
        <form className="gaolda-quick-add-bar" onSubmit={(e) => void handleManualSubmit(e)}>
          <label htmlFor="gaolda-repo-path" className="gaolda-sr-only">
            {t.repoPathLabel}
          </label>
          <input
            id="gaolda-repo-path"
            className="gaolda-input gaolda-quick-add-input"
            type="text"
            placeholder={t.repoPathPlaceholder}
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
          />
          <label htmlFor="gaolda-repo-name" className="gaolda-sr-only">
            {t.displayNameLabel}
          </label>
          <input
            id="gaolda-repo-name"
            className="gaolda-input gaolda-quick-add-name"
            type="text"
            placeholder={t.displayNamePlaceholder}
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
          />
          <button
            type="submit"
            className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
            disabled={busy}
          >
            {t.registerButton}
          </button>
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact"
            onClick={() => {
              setLocalError(null);
              onCloseAddRepoForm();
            }}
            disabled={busy}
          >
            {t.cancelButton}
          </button>
        </form>
      )}

      {(errorMessage || localError) && (
        <div className="gaolda-banner-error gaolda-banner-error--inset" role="alert">
          {localError ?? errorMessage}
        </div>
      )}

      <div className="gaolda-ide-split">
        <div className="gaolda-ide-primary">
          {renderAgentIframe && agentReady && agentStatus.url ? (
            <iframe
              key={agentStatus.url}
              src={agentStatus.url}
              title={t.iframeTitle}
              className="gaolda-agent-frame"
              allow="clipboard-read; clipboard-write"
            />
          ) : effectiveHibernated ||
            (!ensuring && !agentBootError && agentStatus.state === "hibernated") ? (
            <div className="gaolda-ide-state-surface">
              <div className="gaolda-ide-state-panel">
                <h2 className="gaolda-section-heading">{t.hibernatedTitle}</h2>
                <p className="gaolda-setting-desc">{t.hibernatedDesc}</p>
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary"
                    onClick={handleWakeAgentClick}
                    disabled={ensuring || hibernatingAgent}
                  >
                    {t.wakeAgents}
                  </button>
                  {activeProject && (
                    <button
                      type="button"
                      className="gaolda-btn"
                      onClick={() => onOpenInIde(activeProject.id)}
                    >
                      {t.openInIde}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="gaolda-ide-state-surface">
              <div className="gaolda-ide-state-panel">
                <h2 className="gaolda-section-heading">
                  {agentBootError && !ensuring ? t.bootFailedTitle : t.bootingTitle}
                </h2>
                {agentBootError && !ensuring ? (
                  <div className="gaolda-banner-error" role="alert">
                    {agentBootError}
                  </div>
                ) : (
                  <p className="gaolda-setting-desc">{t.bootingDesc}</p>
                )}
                <div className="gaolda-actions">
                  {agentBootError && !ensuring && (
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--primary"
                      onClick={handleWakeAgentClick}
                    >
                      {t.retryBoot}
                    </button>
                  )}
                  {agentRunning && (
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--danger"
                      onClick={() => void handleHibernateAgentClick()}
                      disabled={ensuring || hibernatingAgent}
                    >
                      {t.hibernateAgents}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {showToolDock && client && activeProject && (
          <aside
            className="gaolda-ide-agent-dock"
            aria-label={toolTabMeta[activeToolTab]}
            style={{ flexBasis: `${dockWidth}px`, width: `${dockWidth}px` }}
          >
            <div className="gaolda-ide-dock-header">
              <div className="gaolda-ide-dock-title-group">
                <span className="gaolda-ide-dock-title">{toolTabMeta[activeToolTab]}</span>
                <span
                  className="gaolda-context-meter-pill"
                  title={messages.ide.contextAutoCompactTooltip}
                >
                  {activeModelCtxSize
                    ? `Ctx ${activeModelCtxSize >= 1024 ? `${Math.round(activeModelCtxSize / 1024)}K` : activeModelCtxSize} · ${messages.ide.contextAutoCompactLabel}`
                    : messages.ide.contextAutoCompactLabel}
                </span>
              </div>
              <div className="gaolda-ide-dock-quick-actions">
                {onToggleDock && (
                  <button
                    type="button"
                    className="gaolda-icon-btn"
                    aria-label={messages.topbar.toggleAgentPanel}
                    title={`${messages.topbar.toggleAgentPanel} (${formatShortcut("mod+alt+l")})`}
                    onClick={onToggleDock}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
            <div className="gaolda-ide-agent-dock-body">
              {activeToolTab === "terminals" ? (
                <div className="gaolda-ide-dock-scroll gaolda-ide-dock-scroll--flush">
                  <MultiTerminalDeck
                    client={client}
                    activeProject={activeProject}
                    theme={theme}
                    offlineMode={offlineMode}
                    {...(onPromotedWorktreeToIde
                      ? { onPromotedToIde: onPromotedWorktreeToIde }
                      : {})}
                    messages={messages}
                  />
                </div>
              ) : activeToolTab === "preview" ? (
                <div className="gaolda-ide-dock-scroll gaolda-ide-dock-scroll--flush">
                  <BrowserPreviewPanel
                    client={client}
                    offlineMode={offlineMode}
                    compact
                    messages={messages}
                  />
                </div>
              ) : activeToolTab === "specs" ? (
                <div className="gaolda-ide-dock-scroll">
                  <SpecGraphView
                    client={client}
                    activeProject={activeProject}
                    compact
                    onOpenWorktrees={() => onSelectDockTab?.("worktrees")}
                    messages={messages}
                  />
                </div>
              ) : (
                <div className="gaolda-ide-dock-scroll">
                  <WorktreeFleetPanel
                    client={client}
                    projects={projects}
                    activeProjectId={activeProject.id}
                    offlineMode={offlineMode}
                    {...(onPromotedWorktreeToIde
                      ? { onPromotedToIde: onPromotedWorktreeToIde }
                      : {})}
                    messages={messages}
                  />
                </div>
              )}
            </div>
          </aside>
        )}

        {showToolRail && (
          <nav
            className="gaolda-right-rail"
            role="tablist"
            aria-orientation="vertical"
            aria-label="Agents dock views"
          >
            {(["terminals", "preview", "specs", "worktrees"] as const).map((tabId) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={dockOpen && activeToolTab === tabId}
                aria-label={toolTabMeta[tabId]}
                title={toolTabMeta[tabId]}
                className={`gaolda-right-rail-btn ${dockOpen && activeToolTab === tabId ? "gaolda-right-rail-btn--active" : ""}`}
                onClick={() => handleToolRailClick(tabId)}
              >
                {tabId === "terminals" ? (
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <rect
                      x="2.75"
                      y="3.75"
                      width="14.5"
                      height="12.5"
                      rx="1.75"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                    <path
                      d="m6.25 8 2.5 2-2.5 2M10.25 12h3.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : tabId === "preview" ? (
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <circle cx="10" cy="10" r="6.75" stroke="currentColor" strokeWidth="1.4" />
                    <ellipse
                      cx="10"
                      cy="10"
                      rx="3"
                      ry="6.75"
                      stroke="currentColor"
                      strokeWidth="1.3"
                    />
                    <path
                      d="M3.6 7.75h12.8M3.6 12.25h12.8"
                      stroke="currentColor"
                      strokeWidth="1.3"
                    />
                  </svg>
                ) : tabId === "specs" ? (
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <rect
                      x="2.75"
                      y="7.5"
                      width="4.5"
                      height="5"
                      rx="1.1"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                    <rect
                      x="12.75"
                      y="3.25"
                      width="4.5"
                      height="4.5"
                      rx="1.1"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                    <rect
                      x="12.75"
                      y="12.25"
                      width="4.5"
                      height="4.5"
                      rx="1.1"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                    <path
                      d="M7.25 10h2.5m0 0v-4.5h3m-3 4.5v4.5h3"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <circle cx="6" cy="5" r="2" stroke="currentColor" strokeWidth="1.4" />
                    <circle cx="6" cy="15" r="2" stroke="currentColor" strokeWidth="1.4" />
                    <circle cx="14" cy="8.5" r="2" stroke="currentColor" strokeWidth="1.4" />
                    <path
                      d="M6 7v6M6 12c0-2 2-3.5 6-3.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </button>
            ))}
          </nav>
        )}
      </div>
    </section>
  );
}
