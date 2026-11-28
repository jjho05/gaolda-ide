import { useCallback, useEffect, useRef, useState } from "react";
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
  const [ensuringProjectId, setEnsuringProjectId] = useState<string | null>(null);
  const [ensuredProjectId, setEnsuredProjectId] = useState<string | null>(null);
  const [hibernating, setHibernating] = useState(false);
  const [bootErrorState, setBootErrorState] = useState<{
    projectId: string;
    message: string;
  } | null>(null);

  const lastRequestedProjectIdRef = useRef<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(activeProject?.id ?? null);
  const activeProjectIdRef = useRef<string | null>(activeProject?.id ?? null);
  const ensureSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const activeProjectId = activeProject?.id ?? null;
  activeProjectIdRef.current = activeProjectId;

  if (prevProjectIdRef.current !== activeProjectId) {
    prevProjectIdRef.current = activeProjectId;
    lastRequestedProjectIdRef.current = null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setHibernatedForProjectId((curr) => (curr === activeProjectId ? curr : null));
    setEnsuredProjectId((curr) => (curr === activeProjectId ? curr : null));
    setBootErrorState((curr) => (curr?.projectId === activeProjectId ? curr : null));
    lastRequestedProjectIdRef.current = null;
  }, [activeProjectId]);

  useEffect(() => {
    if (ideStatus.state !== "hibernated") {
      setHibernatedForProjectId(null);
    }
  }, [ideStatus.state]);

  const hibernatedManually = activeProjectId !== null && hibernatedForProjectId === activeProjectId;
  const bootError =
    activeProjectId !== null && bootErrorState?.projectId === activeProjectId
      ? bootErrorState.message
      : null;
  const isBusy = ensuringProjectId !== null || hibernating;

  const workspaceMatchesActive =
    activeProject !== null &&
    (ideStatus.workspacePath === null
      ? ensuredProjectId === activeProject.id
      : ideStatus.workspacePath === activeProject.path);

  const isReadyForActiveProject =
    !hibernatedManually &&
    !bootError &&
    ensuringProjectId === null &&
    ideStatus.state === "ready" &&
    ideStatus.url !== null &&
    workspaceMatchesActive;

  const startEnsure = useCallback(
    (projectId: string) => {
      const seq = ++ensureSeqRef.current;
      lastRequestedProjectIdRef.current = projectId;
      setEnsuringProjectId(projectId);
      setBootErrorState(null);
      void onEnsureIde(projectId)
        .then(() => {
          if (
            mountedRef.current &&
            ensureSeqRef.current === seq &&
            activeProjectIdRef.current === projectId
          ) {
            setEnsuredProjectId(projectId);
          }
        })
        .catch((err) => {
          if (
            mountedRef.current &&
            ensureSeqRef.current === seq &&
            activeProjectIdRef.current === projectId
          ) {
            setBootErrorState({
              projectId,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        })
        .finally(() => {
          if (mountedRef.current && ensureSeqRef.current === seq) {
            setEnsuringProjectId((curr) => (curr === projectId ? null : curr));
          }
        });
    },
    [onEnsureIde],
  );

  useEffect(() => {
    if (!activeProject || hibernatedManually || hibernating) {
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

    startEnsure(activeProject.id);
  }, [
    activeProject,
    hibernatedManually,
    hibernating,
    ideStatus.state,
    ideStatus.url,
    ideStatus.workspacePath,
    startEnsure,
  ]);

  async function handleHibernateClick(): Promise<void> {
    if (isBusy) return;
    setHibernating(true);
    setBootErrorState(null);
    try {
      await onHibernateIde();
      if (mountedRef.current) {
        setHibernatedForProjectId(activeProjectId);
        setEnsuredProjectId(null);
        lastRequestedProjectIdRef.current = null;
      }
    } finally {
      if (mountedRef.current) {
        setHibernating(false);
      }
    }
  }

  function handleWakeClick(): void {
    if (!activeProject || isBusy) return;
    setHibernatedForProjectId(null);
    startEnsure(activeProject.id);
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

  const externallyHibernatedAfterEnsure =
    ensuredProjectId === activeProject.id &&
    ideStatus.state === "hibernated" &&
    !isBusy &&
    bootError === null;

  if (hibernatedManually || externallyHibernatedAfterEnsure) {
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
              disabled={isBusy}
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

  if (isReadyForActiveProject && ideStatus.url) {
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
              disabled={isBusy}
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
          {bootError && ensuringProjectId === null
            ? "IDE Host Failed to Start"
            : `Hydrating Eclipse Theia for ${activeProject.name}…`}
        </h2>
        <span className="gaolda-mono">{activeProject.path}</span>
        {bootError && ensuringProjectId === null ? (
          <div className="gaolda-banner-error" role="alert">
            {bootError}
          </div>
        ) : (
          <p className="gaolda-subtitle" style={{ margin: 0 }}>
            Starting lazy Ring 3 Theia backend and Open VSX host on localhost…
          </p>
        )}
        <div className="gaolda-actions">
          {bootError && ensuringProjectId === null && (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              disabled={isBusy}
              onClick={handleWakeClick}
            >
              Retry Boot
            </button>
          )}
          <button
            type="button"
            className="gaolda-btn gaolda-btn--danger"
            disabled={isBusy}
            onClick={() => void handleHibernateClick()}
          >
            Hibernate IDE
          </button>
        </div>
      </div>
    </section>
  );
}
