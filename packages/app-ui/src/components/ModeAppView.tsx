import { type FormEvent, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type { HardwareSnapshot, IdeHostStatus, Project } from "../services/daemonClient.js";
import type { SettingsSection } from "./SettingsView.js";

export interface ModeAppViewProps {
  projects: Project[];
  activeProjectId: string | null;
  ideStatus: IdeHostStatus;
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
  onOpenSettings: (section: SettingsSection) => void;
  pickFolder?: () => Promise<string | null>;
  messages: Messages;
}

export function ModeAppView({
  projects,
  activeProjectId,
  ideStatus,
  hardware,
  offlineMode,
  sidebarVisible,
  busy,
  errorMessage,
  onSelectProject,
  onOpenInIde,
  onRegisterProject,
  onRemoveProject,
  onHibernateIde,
  onOpenSettings,
  pickFolder,
  messages,
}: ModeAppViewProps) {
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [manualName, setManualName] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [promptText, setPromptText] = useState("");
  const [submittedDrafts, setSubmittedDrafts] = useState<string[]>([]);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  const t = messages.agents;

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

  function handleComposerSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setSubmittedDrafts((prev) => [...prev, trimmed]);
    setPromptText("");
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;
  const ideRunning = ideStatus.state === "ready" || ideStatus.state === "booting";
  const ideStateText = `${messages.statusBar.idePrefix}: ${messages.statusBar.states[ideStatus.state]}`;

  const modelChipLabel = hardware
    ? `${t.modelChipPrefix}: ${t.profiles[hardware.activeProfile]} · ${Math.max(1, Math.round(hardware.totalRamMb / 1024))} GB`
    : `${t.modelChipPrefix}: ${t.probingLabel}`;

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
            <span className="gaolda-agents-active-name">
              {activeProject ? activeProject.name : t.noActiveWorkspace}
            </span>
            {activeProject && (
              <span className="gaolda-mono-inline" title={t.worktreeLabel}>
                {activeProject.path}
              </span>
            )}
            <span className="gaolda-badge">{ideStateText}</span>
          </div>

          <div className="gaolda-actions">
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

        <div className="gaolda-chat-stream">
          <div className="gaolda-stream-block">
            <h2 className="gaolda-section-heading">{t.streamHeading}</h2>
            <p className="gaolda-setting-desc">{t.streamSummary}</p>

            <dl className="gaolda-kv-table">
              <dt>{t.streamWorkspaceLabel}</dt>
              <dd>{activeProject ? activeProject.path : t.noActiveWorkspace}</dd>
              <dt>{t.streamIdeLabel}</dt>
              <dd>{ideStateText}</dd>
              <dt>{t.streamHardwareLabel}</dt>
              <dd>
                {hardware
                  ? `${t.profiles[hardware.activeProfile]} · App ${hardware.ramCapsMb.appTarget} MiB / IDE ${hardware.ramCapsMb.ideTarget} MiB`
                  : t.probingLabel}
              </dd>
            </dl>

            <p className="gaolda-stream-note">{t.streamNote}</p>
          </div>

          {submittedDrafts.map((draft, idx) => (
            <div key={`${draft}-${String(idx)}`} className="gaolda-stream-draft">
              <div className="gaolda-stream-draft-title">
                {t.streamPromptQueuedPrefix} <span className="gaolda-mono-inline">{draft}</span>
              </div>
              <div className="gaolda-stream-note">{t.streamPromptMilestoneNote}</div>
            </div>
          ))}
        </div>

        <form className="gaolda-composer-dock" onSubmit={handleComposerSubmit}>
          <div className="gaolda-composer-box">
            <label htmlFor="gaolda-agent-prompt" className="gaolda-sr-only">
              {t.composerLabel}
            </label>
            <textarea
              id="gaolda-agent-prompt"
              className="gaolda-composer-input"
              rows={2}
              placeholder={t.composerPlaceholder}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
            />

            <div className="gaolda-composer-footer">
              <div className="gaolda-model-chip-wrap">
                <button
                  type="button"
                  className="gaolda-model-chip"
                  aria-expanded={modelMenuOpen}
                  aria-haspopup="dialog"
                  onClick={() => setModelMenuOpen((prev) => !prev)}
                >
                  <span>{modelChipLabel}</span>
                  <span aria-hidden="true">▾</span>
                </button>

                {modelMenuOpen && (
                  <dialog open className="gaolda-model-popover" aria-label={t.modelPopoverLabel}>
                    <div className="gaolda-model-popover-meta">
                      <div>
                        <span className="gaolda-setting-desc">{t.modelPopoverProfileLabel}: </span>
                        <strong>
                          {hardware ? t.profiles[hardware.activeProfile] : t.probingLabel}
                        </strong>
                      </div>
                      {hardware && (
                        <div className="gaolda-mono-inline">
                          {t.modelPopoverMemoryLabel}: {hardware.ramCapsMb.appTarget} /{" "}
                          {hardware.ramCapsMb.ideTarget} MiB ({hardware.gpuBackend})
                        </div>
                      )}
                      {offlineMode && (
                        <div className="gaolda-status-warn">{t.modelPopoverOfflineActive}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                      onClick={() => {
                        setModelMenuOpen(false);
                        onOpenSettings("modelos");
                      }}
                    >
                      {t.manageModelsAction}
                    </button>
                  </dialog>
                )}
              </div>

              <button
                type="submit"
                className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                disabled={busy || promptText.trim().length === 0}
              >
                {t.sendButton}
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
