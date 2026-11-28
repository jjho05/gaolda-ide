import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type {
  AgentHostStatus,
  HardwareSnapshot,
  IdeHostStatus,
  Project,
} from "../services/daemonClient.js";
import type { SettingsSection } from "./SettingsView.js";

export interface ModeAppViewProps {
  projects: Project[];
  activeProjectId: string | null;
  ideStatus: IdeHostStatus;
  agentStatus: AgentHostStatus;
  hardware: HardwareSnapshot | null;
  offlineMode: boolean;
  sidebarVisible: boolean;
  busy: boolean;
  errorMessage: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenInIde: (projectId: string) => void;
  onRegisterProject: (path: string, name?: string) => Promise<boolean>;
  onRemoveProject: (projectId: string) => Promise<void>;
  onHibernateIde: () => Promise<void>;
  onEnsureAgent: (projectId?: string) => Promise<void>;
  onHibernateAgent: () => Promise<void>;
  onOpenSettings: (section: SettingsSection) => void;
  pickFolder?: () => Promise<string | null>;
  messages: Messages;
}

export function ModeAppView({
  projects,
  activeProjectId,
  ideStatus,
  agentStatus,
  sidebarVisible,
  busy,
  errorMessage,
  onSelectProject,
  onOpenInIde,
  onRegisterProject,
  onRemoveProject,
  onHibernateIde,
  onEnsureAgent,
  onHibernateAgent,
  onOpenSettings,
  pickFolder,
  messages,
}: ModeAppViewProps) {
  const [showManualForm, setShowManualForm] = useState(false);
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
    if (hibernatedManually || hibernatingAgent) {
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
    activeProject,
    agentStatus.state,
    agentStatus.url,
    agentStatus.workspacePath,
    hibernatedManually,
    hibernatingAgent,
    startAgentEnsure,
    targetKey,
  ]);

  async function handleAddClick(): Promise<void> {
    setLocalError(null);
    if (pickFolder) {
      try {
        const selected = await pickFolder();
        if (selected && selected.trim().length > 0) {
          await onRegisterProject(selected.trim());
        }
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    setShowManualForm((prev) => !prev);
  }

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
        setShowManualForm(false);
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

  const ideRunning = ideStatus.state === "ready" || ideStatus.state === "booting";
  const agentRunning = agentStatus.state === "ready" || agentStatus.state === "booting";
  const agentReady =
    !hibernatedManually &&
    !agentBootError &&
    !ensuring &&
    agentStatus.state === "ready" &&
    agentStatus.url !== null;

  return (
    <section
      className={`gaolda-agents-layout ${sidebarVisible ? "" : "gaolda-agents-layout--collapsed"}`}
      aria-label={t.regionLabel}
    >
      {sidebarVisible && (
        <aside className="gaolda-agents-sidebar" aria-label={t.sidebarLabel}>
          <div className="gaolda-sidebar-head">
            <span className="gaolda-pane-heading">
              {t.repositoriesHeading} ({projects.length})
            </span>
            <div className="gaolda-sidebar-head-actions">
              {pickFolder && (
                <button
                  type="button"
                  className="gaolda-btn-ghost"
                  onClick={() => setShowManualForm((prev) => !prev)}
                  disabled={busy}
                >
                  {t.enterPath}
                </button>
              )}
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                onClick={() => void handleAddClick()}
                disabled={busy}
              >
                {t.addRepository}
              </button>
            </div>
          </div>

          {showManualForm && (
            <form className="gaolda-inline-form" onSubmit={(e) => void handleManualSubmit(e)}>
              <div className="gaolda-field">
                <label htmlFor="gaolda-repo-path">{t.repoPathLabel}</label>
                <input
                  id="gaolda-repo-path"
                  className="gaolda-input"
                  type="text"
                  placeholder={t.repoPathPlaceholder}
                  value={manualPath}
                  onChange={(e) => setManualPath(e.target.value)}
                />
              </div>
              <div className="gaolda-field">
                <label htmlFor="gaolda-repo-name">{t.displayNameLabel}</label>
                <input
                  id="gaolda-repo-name"
                  className="gaolda-input"
                  type="text"
                  placeholder={t.displayNamePlaceholder}
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                />
              </div>
              <div className="gaolda-actions">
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
                    setShowManualForm(false);
                    setLocalError(null);
                  }}
                  disabled={busy}
                >
                  {t.cancelButton}
                </button>
              </div>
            </form>
          )}

          {projects.length === 0 ? (
            <div className="gaolda-sidebar-empty">{t.emptyRepositories}</div>
          ) : (
            <ul className="gaolda-dense-repo-list">
              {projects.map((project) => {
                const isSelected = project.id === activeProject?.id;
                return (
                  <li
                    key={project.id}
                    className={`gaolda-dense-repo-row ${isSelected ? "gaolda-dense-repo-row--active" : ""}`}
                  >
                    <button
                      type="button"
                      className="gaolda-dense-repo-select"
                      title={project.path}
                      aria-pressed={isSelected}
                      onClick={() => onSelectProject(project.id)}
                      disabled={busy}
                    >
                      <span className="gaolda-dense-repo-name">{project.name}</span>
                      <span className="gaolda-dense-repo-path">{project.path}</span>
                    </button>
                    <div className="gaolda-dense-repo-actions">
                      <button
                        type="button"
                        className="gaolda-btn-ghost"
                        onClick={() => onOpenInIde(project.id)}
                        disabled={busy}
                      >
                        {t.openInIde}
                      </button>
                      <button
                        type="button"
                        className="gaolda-btn-ghost gaolda-btn-ghost--danger"
                        onClick={() => void onRemoveProject(project.id)}
                        disabled={busy}
                      >
                        {t.removeRepo}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      )}

      <div className="gaolda-agents-main">
        <header className="gaolda-agents-subheader">
          <div className="gaolda-agents-subheader-meta">
            <span
              className={`gaolda-dot ${
                agentStatus.state === "ready"
                  ? "gaolda-dot--ready"
                  : agentStatus.state === "booting"
                    ? "gaolda-dot--booting"
                    : "gaolda-dot--hibernated"
              }`}
              aria-hidden="true"
            />
            <span className="gaolda-agents-active-name">
              {activeProject ? activeProject.name : t.noActiveWorkspace}
            </span>
            {activeProject && (
              <span className="gaolda-mono-inline gaolda-agents-path" title={activeProject.path}>
                {activeProject.path}
              </span>
            )}
            <span className="gaolda-badge">{t.engineBadge}</span>
            {agentStatus.pid && (
              <span className="gaolda-mono-inline gaolda-agents-pid">PID {agentStatus.pid}</span>
            )}
          </div>

          <div className="gaolda-actions">
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact"
              onClick={() => onOpenSettings("modelos")}
              disabled={busy}
            >
              {t.manageModelsBtn}
            </button>
            {activeProject && (
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                onClick={() => onOpenInIde(activeProject.id)}
                disabled={busy}
              >
                {t.openInIde}
              </button>
            )}
            {agentRunning && (
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                onClick={() => void handleHibernateAgentClick()}
                disabled={busy || ensuring || hibernatingAgent}
              >
                {t.hibernateAgents}
              </button>
            )}
            {ideRunning && (
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                onClick={() => {
                  void onHibernateIde().catch(() => {
                    // App.tsx surfaces errorMessage banner on hibernate failure
                  });
                }}
                disabled={busy}
              >
                {t.hibernateIde}
              </button>
            )}
          </div>
        </header>

        {(errorMessage || localError) && (
          <div className="gaolda-banner-error gaolda-banner-error--inset" role="alert">
            {localError ?? errorMessage}
          </div>
        )}

        {agentReady && agentStatus.url ? (
          <iframe src={agentStatus.url} title={t.iframeTitle} className="gaolda-agent-frame" />
        ) : hibernatedManually ? (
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
    </section>
  );
}
