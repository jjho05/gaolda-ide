import { useEffect, useRef, useState } from "react";
import type { IdeHostStatus, Project } from "../services/daemonClient.js";

export interface LazyIdeFrameProps {
  activeProject: Project | null;
  ideStatus: IdeHostStatus;
  onEnsureIde: (projectId: string) => Promise<void>;
  onHibernateIde: () => Promise<void>;
  onGoToAgents: () => void;
}

export function LazyIdeFrame({
  activeProject,
  ideStatus,
  onEnsureIde,
  onHibernateIde,
  onGoToAgents,
}: LazyIdeFrameProps) {
  const [hibernatedForProjectId, setHibernatedForProjectId] = useState<string | null>(null);
  const [bootErrorState, setBootErrorState] = useState<{
    projectId: string;
    message: string;
  } | null>(null);
  const lastRequestedProjectIdRef = useRef<string | null>(null);
  const lastProjectIdRef = useRef<string | null>(activeProject?.id ?? null);

  const activeProjectId = activeProject?.id ?? null;
  const hibernatedManually = activeProjectId !== null && hibernatedForProjectId === activeProjectId;
  const bootError =
    activeProjectId !== null && bootErrorState?.projectId === activeProjectId
      ? bootErrorState.message
      : null;

  if (lastProjectIdRef.current !== activeProjectId) {
    lastProjectIdRef.current = activeProjectId;
    lastRequestedProjectIdRef.current = null;
  }

  useEffect(() => {
    if (!activeProject || hibernatedManually) {
      return;
    }

    const alreadyMatchedByPath =
      ideStatus.state === "ready" &&
      ideStatus.url !== null &&
      ideStatus.workspacePath !== null &&
      ideStatus.workspacePath === activeProject.path;

    const alreadyRequestedThisProject = lastRequestedProjectIdRef.current === activeProject.id;

    if (alreadyMatchedByPath || alreadyRequestedThisProject) {
      return;
    }

    lastRequestedProjectIdRef.current = activeProject.id;
    setBootErrorState(null);
    void onEnsureIde(activeProject.id).catch((err) => {
      setBootErrorState({
        projectId: activeProject.id,
        message: err instanceof Error ? err.message : String(err),
      });
    });
  }, [
    activeProject,
    hibernatedManually,
    ideStatus.state,
    ideStatus.url,
    ideStatus.workspacePath,
    onEnsureIde,
  ]);

  async function handleHibernateClick(): Promise<void> {
    setHibernatedForProjectId(activeProjectId);
    lastRequestedProjectIdRef.current = null;
    setBootErrorState(null);
    await onHibernateIde();
  }

  function handleWakeClick(): void {
    if (!activeProject) return;
    setHibernatedForProjectId(null);
    lastRequestedProjectIdRef.current = activeProject.id;
    setBootErrorState(null);
    void onEnsureIde(activeProject.id).catch((err) => {
      setBootErrorState({
        projectId: activeProject.id,
        message: err instanceof Error ? err.message : String(err),
      });
    });
  }

  if (!activeProject) {
    return (
      <section className="gaolda-ide-placeholder" aria-label="IDE empty state">
        <div className="gaolda-ide-placeholder-card">
          <h2 className="gaolda-card-title">No Repository Selected</h2>
          <p className="gaolda-subtitle" style={{ margin: 0 }}>
            Register or select a repository in Modo App before launching Eclipse Theia.
          </p>
          <div className="gaolda-actions">
            <button type="button" className="gaolda-btn gaolda-btn--primary" onClick={onGoToAgents}>
              Go to Agents
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (
    hibernatedManually ||
    (ideStatus.state === "hibernated" &&
      bootError === null &&
      lastRequestedProjectIdRef.current === null)
  ) {
    return (
      <section className="gaolda-ide-placeholder" aria-label="IDE hibernated state">
        <div className="gaolda-ide-placeholder-card">
          <h2 className="gaolda-card-title">Eclipse Theia Hibernated</h2>
          <p className="gaolda-subtitle" style={{ margin: 0 }}>
            The Extension Host is stopped (0 MiB IDE RAM) for{" "}
            <span className="gaolda-mono">{activeProject.path}</span>.
          </p>
          <div className="gaolda-actions">
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              onClick={handleWakeClick}
            >
              Wake IDE
            </button>
            <button type="button" className="gaolda-btn" onClick={onGoToAgents}>
              Back to Agents
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (ideStatus.state === "ready" && ideStatus.url) {
    return (
      <section className="gaolda-ide-shell" aria-label="Modo IDE Workspace">
        <div className="gaolda-ide-toolbar">
          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
            <span className="gaolda-dot gaolda-dot--ready" aria-hidden="true" />
            <strong style={{ fontSize: "13px" }}>{activeProject.name}</strong>
            <span className="gaolda-mono">{ideStatus.workspacePath ?? activeProject.path}</span>
            {ideStatus.pid && <span className="gaolda-mono">PID {ideStatus.pid}</span>}
          </div>
          <div className="gaolda-actions">
            <button
              type="button"
              className="gaolda-btn gaolda-btn--danger"
              onClick={() => void handleHibernateClick()}
            >
              Hibernate IDE
            </button>
          </div>
        </div>
        <iframe src={ideStatus.url} title="Gaolda IDE Workspace" className="gaolda-ide-frame" />
      </section>
    );
  }

  return (
    <section className="gaolda-ide-placeholder" aria-label="IDE hydration status">
      <div className="gaolda-ide-placeholder-card">
        <h2 className="gaolda-card-title">
          {bootError
            ? "IDE Host Failed to Start"
            : `Hydrating Eclipse Theia for ${activeProject.name}…`}
        </h2>
        <span className="gaolda-mono">{activeProject.path}</span>
        {bootError ? (
          <div className="gaolda-banner-error" role="alert">
            {bootError}
          </div>
        ) : (
          <p className="gaolda-subtitle" style={{ margin: 0 }}>
            Starting lazy Ring 3 Theia backend and Open VSX host on localhost…
          </p>
        )}
        <div className="gaolda-actions">
          {bootError && (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              onClick={handleWakeClick}
            >
              Retry Boot
            </button>
          )}
          <button
            type="button"
            className="gaolda-btn gaolda-btn--danger"
            onClick={() => void handleHibernateClick()}
          >
            Hibernate IDE
          </button>
        </div>
      </div>
    </section>
  );
}
