import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type { AgentHostStatus, Project } from "../services/daemonClient.js";

export interface ModeAppViewProps {
  projects: Project[];
  activeProjectId: string | null;
  agentStatus: AgentHostStatus;
  showAddRepoForm: boolean;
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
 * Full-bleed Agents workspace powered by DeepSeek Harness (`@gaolda/agent-harness`).
 * Zero duplicate sidebars and zero developer debug bars — repository switching,
 * IDE handoff, and collapsible rail live cleanly in the 36px Titlebar & Settings.
 */
export function ModeAppView({
  projects,
  activeProjectId,
  agentStatus,
  showAddRepoForm,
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

  const agentRunning = agentStatus.state === "ready" || agentStatus.state === "booting";
  const agentReady =
    !hibernatedManually &&
    !agentBootError &&
    !ensuring &&
    agentStatus.state === "ready" &&
    agentStatus.url !== null;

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

      {agentReady && agentStatus.url ? (
        <iframe src={agentStatus.url} title={t.iframeTitle} className="gaolda-agent-frame" />
      ) : hibernatedManually ||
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
    </section>
  );
}
