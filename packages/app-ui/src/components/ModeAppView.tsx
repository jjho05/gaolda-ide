import { type FormEvent, useState } from "react";
import type { HardwareSnapshot, IdeHostStatus, Project } from "../services/daemonClient.js";

export interface ModeAppViewProps {
  projects: Project[];
  activeProjectId: string | null;
  ideStatus: IdeHostStatus;
  hardware: HardwareSnapshot | null;
  busy: boolean;
  errorMessage: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenInIde: (projectId: string) => void;
  onRegisterProject: (path: string, name?: string) => Promise<boolean>;
  onRemoveProject: (projectId: string) => Promise<void>;
  onHibernateIde: () => Promise<void>;
  onOpenModelHub: () => void;
  pickFolder?: () => Promise<string | null>;
}

function formatIdeStateLabel(state: IdeHostStatus["state"]): string {
  switch (state) {
    case "ready":
      return "Ready";
    case "booting":
      return "Booting";
    case "stopping":
      return "Stopping";
    default:
      return "Hibernated";
  }
}

export function ModeAppView({
  projects,
  activeProjectId,
  ideStatus,
  hardware,
  busy,
  errorMessage,
  onSelectProject,
  onOpenInIde,
  onRegisterProject,
  onRemoveProject,
  onHibernateIde,
  onOpenModelHub,
  pickFolder,
}: ModeAppViewProps) {
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [manualName, setManualName] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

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
      setLocalError("Enter a valid repository directory path.");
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

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;
  const ideRunning = ideStatus.state === "ready" || ideStatus.state === "booting";

  return (
    <section className="gaolda-view" aria-label="Modo App Workspace Registry">
      <div className="gaolda-header-row">
        <div>
          <h1 className="gaolda-title">Multi-Repo Workspace Registry</h1>
          <p className="gaolda-subtitle">
            Modo App keeps Eclipse Theia hibernated until you explicitly open a repository in Modo
            IDE.
          </p>
        </div>
        <div className="gaolda-actions">
          {pickFolder && (
            <button
              type="button"
              className="gaolda-btn"
              onClick={() => setShowManualForm((prev) => !prev)}
              disabled={busy}
            >
              Enter Path
            </button>
          )}
          <button
            type="button"
            className="gaolda-btn gaolda-btn--primary"
            onClick={() => void handleAddClick()}
            disabled={busy}
          >
            + Add Repository
          </button>
        </div>
      </div>

      {(errorMessage || localError) && (
        <div className="gaolda-banner-error" role="alert">
          {localError ?? errorMessage}
        </div>
      )}

      {showManualForm && (
        <form className="gaolda-form" onSubmit={(e) => void handleManualSubmit(e)}>
          <div className="gaolda-field">
            <label htmlFor="gaolda-repo-path">Repository path</label>
            <input
              id="gaolda-repo-path"
              className="gaolda-input"
              type="text"
              placeholder="/path/to/repository"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
            />
          </div>
          <div className="gaolda-field">
            <label htmlFor="gaolda-repo-name">Display name (optional)</label>
            <input
              id="gaolda-repo-name"
              className="gaolda-input"
              type="text"
              placeholder="my-project"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
            />
          </div>
          <div className="gaolda-actions" style={{ alignSelf: "flex-end" }}>
            <button type="submit" className="gaolda-btn gaolda-btn--primary" disabled={busy}>
              Register
            </button>
            <button
              type="button"
              className="gaolda-btn"
              onClick={() => {
                setShowManualForm(false);
                setLocalError(null);
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="gaolda-grid-two">
        <div className="gaolda-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="gaolda-card-title">Registered Repositories ({projects.length})</h2>
          </div>

          {projects.length === 0 ? (
            <div className="gaolda-empty">
              No repositories registered yet. Click <strong>+ Add Repository</strong> to register a
              local workspace.
            </div>
          ) : (
            <ul className="gaolda-repo-list">
              {projects.map((project) => {
                const isSelected = project.id === activeProject?.id;
                return (
                  <li
                    key={project.id}
                    className={`gaolda-repo-item ${isSelected ? "gaolda-repo-item--selected" : ""}`}
                  >
                    <div className="gaolda-repo-meta">
                      <span className="gaolda-repo-name">{project.name}</span>
                      <span className="gaolda-mono">{project.path}</span>
                    </div>
                    <div className="gaolda-actions">
                      {!isSelected && (
                        <button
                          type="button"
                          className="gaolda-btn"
                          onClick={() => onSelectProject(project.id)}
                          disabled={busy}
                        >
                          Select
                        </button>
                      )}
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--primary"
                        onClick={() => onOpenInIde(project.id)}
                        disabled={busy}
                      >
                        Open in IDE
                      </button>
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--danger"
                        onClick={() => void onRemoveProject(project.id)}
                        disabled={busy}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <aside className="gaolda-card" aria-label="Daemon and IDE host status">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span
              className={`gaolda-dot ${
                ideStatus.state === "ready"
                  ? "gaolda-dot--ready"
                  : ideStatus.state === "booting"
                    ? "gaolda-dot--booting"
                    : "gaolda-dot--hibernated"
              }`}
              aria-hidden="true"
            />
            <h2 className="gaolda-card-title">Daemon &amp; IDE Host</h2>
          </div>

          <dl className="gaolda-kv-list">
            <dt>IDE Host</dt>
            <dd>{formatIdeStateLabel(ideStatus.state)}</dd>
            <dt>Active Profile</dt>
            <dd>{hardware ? hardware.activeProfile : "probing"}</dd>
            <dt>App Budget</dt>
            <dd>{hardware ? `${hardware.ramCapsMb.appTarget} MiB` : "—"}</dd>
            <dt>IDE Budget</dt>
            <dd>{hardware ? `${hardware.ramCapsMb.ideTarget} MiB` : "—"}</dd>
            <dt>Workspace</dt>
            <dd>{ideStatus.workspacePath ?? "None"}</dd>
          </dl>

          <div className="gaolda-actions" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="gaolda-btn" onClick={onOpenModelHub} disabled={busy}>
              Configure Profile
            </button>
            {ideRunning ? (
              <button
                type="button"
                className="gaolda-btn gaolda-btn--danger"
                onClick={() => {
                  void onHibernateIde().catch(() => {
                    // App.tsx surfaces errorMessage banner on hibernate failure
                  });
                }}
                disabled={busy}
              >
                Hibernate IDE
              </button>
            ) : (
              activeProject && (
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--primary"
                  onClick={() => onOpenInIde(activeProject.id)}
                  disabled={busy}
                >
                  Launch IDE
                </button>
              )
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
