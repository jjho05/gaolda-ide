import type { ThemeId, WorkbenchModeId } from "@gaolda/contracts";
import type { Messages } from "../i18n/messages.js";
import type { Project } from "../services/daemonClient.js";
import { formatShortcut, localizeShortcutText } from "../utils/shortcuts.js";
import { CamaraAbiertaMark } from "./CamaraAbiertaMark.js";

export type WorkbenchMode = WorkbenchModeId;

export interface TopBarProps {
  activeMode: WorkbenchMode;
  settingsOpen: boolean;
  onSelectMode: (mode: WorkbenchMode) => void;
  projects: Project[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  onCloseFolder?: () => void;
  onAddProject: () => void;
  onOpenInIde: (projectId: string) => void;
  sidebarVisible: boolean;
  hideSidebarToggle?: boolean;
  onToggleSidebar: () => void;
  agentPanelOpen?: boolean;
  onToggleAgentPanel?: () => void;
  canHibernateIde?: boolean;
  onHibernateIde?: () => void;
  canHibernateAgents?: boolean;
  onHibernateAgents?: () => void;
  onOpenCommandPalette?: () => void;
  onToggleSettings: () => void;
  activeWorktreeBranch?: string | null;
  onReturnToMainRepo?: () => void;
  onOpenCursorOverlay?: () => void;
  onOpenModels?: () => void;
  onClearAgentSessions?: () => void;
  busy: boolean;
  theme: ThemeId;
  messages: Messages;
}

export function TopBar({
  activeMode,
  settingsOpen,
  onSelectMode,
  projects,
  activeProjectId,
  onSelectProject,
  onCloseFolder,
  onAddProject,
  onOpenInIde,
  sidebarVisible,
  hideSidebarToggle = false,
  onToggleSidebar,
  agentPanelOpen = true,
  onToggleAgentPanel,
  canHibernateIde = false,
  onHibernateIde,
  canHibernateAgents = false,
  onHibernateAgents,
  onOpenCommandPalette,
  onToggleSettings,
  activeWorktreeBranch,
  onReturnToMainRepo,
  onOpenCursorOverlay,
  onOpenModels,
  onClearAgentSessions,
  busy,
  theme,
  messages,
}: TopBarProps) {
  const modeTabs: ReadonlyArray<{ mode: WorkbenchMode; label: string; shortcut: string }> = [
    { mode: "ide", label: messages.topbar.ideTab, shortcut: formatShortcut("mod+alt+1") },
    { mode: "ide-only", label: messages.topbar.ideOnlyTab, shortcut: formatShortcut("mod+alt+2") },
    { mode: "app", label: messages.topbar.agentsTab, shortcut: formatShortcut("mod+alt+3") },
  ];
  const activeProject =
    activeProjectId !== null ? (projects.find((p) => p.id === activeProjectId) ?? null) : null;

  return (
    <header className="gaolda-topbar">
      <div className="gaolda-topbar-left">
        <span className="gaolda-topbar-brand" aria-hidden="true">
          <CamaraAbiertaMark theme={theme} size={16} />
        </span>

        {!hideSidebarToggle && (
          <button
            type="button"
            className={`gaolda-icon-btn ${sidebarVisible && !settingsOpen ? "gaolda-icon-btn--active" : ""}`}
            aria-label={messages.topbar.toggleSidebar}
            aria-pressed={sidebarVisible}
            title={`${messages.topbar.toggleSidebar} (${formatShortcut("mod+alt+b")})`}
            onClick={onToggleSidebar}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="1.5"
                y="2.5"
                width="13"
                height="11"
                rx="1.5"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <line
                x1="5.75"
                y1="2.5"
                x2="5.75"
                y2="13.5"
                stroke="currentColor"
                strokeWidth="1.25"
              />
            </svg>
          </button>
        )}

        <div
          className="gaolda-tablist"
          role="tablist"
          aria-label={messages.topbar.modeTablistLabel}
        >
          {modeTabs.map(({ mode, label, shortcut }) => {
            const selected = !settingsOpen && activeMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={selected}
                title={`${label} (${shortcut})`}
                className="gaolda-tab"
                onClick={() => onSelectMode(mode)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="gaolda-topbar-center">
        <div className="gaolda-workspace-picker">
          <select
            aria-label={messages.topbar.activeRepositoryLabel}
            className="gaolda-workspace-select"
            value={activeProjectId ?? ""}
            onChange={(e) => {
              if (e.target.value === "__close__") {
                onCloseFolder?.();
                return;
              }
              if (e.target.value) {
                onSelectProject(e.target.value);
              }
            }}
            disabled={projects.length === 0}
          >
            {projects.length === 0 || activeProjectId === null ? (
              <option value="">{messages.topbar.noRepositoryOption}</option>
            ) : null}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
            {activeProject !== null && onCloseFolder && (
              <option value="__close__">{messages.topbar.closeFolderOption}</option>
            )}
          </select>
          {activeProject !== null && onCloseFolder && (
            <button
              type="button"
              className="gaolda-icon-btn gaolda-icon-btn--quiet"
              aria-label={messages.topbar.closeFolder}
              title={messages.topbar.closeFolder}
              onClick={onCloseFolder}
              disabled={busy}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="gaolda-icon-btn"
            aria-label={messages.agents.addRepository}
            title={messages.agents.addRepository}
            onClick={onAddProject}
            disabled={busy}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 3.25v9.5M3.25 8h9.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>

      <div className="gaolda-topbar-right">
        {activeWorktreeBranch && (
          <div className="gaolda-worktree-pill" data-testid="active-worktree-pill">
            <span>
              {messages.m3.topbarWorktreePrefix}: {activeWorktreeBranch}
            </span>
            {onReturnToMainRepo && (
              <button
                type="button"
                className="gaolda-btn gaolda-btn--compact"
                onClick={onReturnToMainRepo}
                disabled={busy}
              >
                {messages.m3.topbarReturnMainRepo}
              </button>
            )}
          </div>
        )}

        {onOpenCommandPalette && (
          <button
            type="button"
            className="gaolda-topbar-kbd-btn"
            aria-label={messages.topbar.commandPalette}
            title={`${messages.topbar.commandPalette} (${formatShortcut("mod+shift+p")})`}
            onClick={onOpenCommandPalette}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.35" />
              <path
                d="M10.5 10.5 14 14"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
            <kbd>{formatShortcut("mod+shift+p")}</kbd>
          </button>
        )}

        {onOpenCursorOverlay && activeProject && (
          <button
            type="button"
            className="gaolda-topbar-kbd-btn"
            aria-label={localizeShortcutText(messages.m3.topbarQuickEditBtn)}
            title={localizeShortcutText(messages.m3.topbarQuickEditBtn)}
            onClick={onOpenCursorOverlay}
            disabled={busy}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M9 1.75 3.75 9h4.25L7 14.25 12.25 7H8l1-5.25Z"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinejoin="round"
              />
            </svg>
            <kbd>{formatShortcut("mod+alt+k")}</kbd>
          </button>
        )}

        {!settingsOpen && activeMode === "app" && activeProject && (
          <button
            type="button"
            className="gaolda-topbar-ghost-btn"
            onClick={() => onOpenInIde(activeProject.id)}
            disabled={busy}
          >
            <svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path
                d="M10.5 3.5h4v4M14.5 3.5 8.5 9.5M13 10.5v3.2a1.3 1.3 0 0 1-1.3 1.3H4.8a1.3 1.3 0 0 1-1.3-1.3V6.8A1.3 1.3 0 0 1 4.8 5.5H8"
                stroke="currentColor"
                strokeWidth="1.45"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{messages.agents.openInIde}</span>
          </button>
        )}

        {!settingsOpen && activeMode === "app" && onOpenModels && (
          <button
            type="button"
            className="gaolda-icon-btn"
            aria-label={messages.topbar.apiKeysTooltip}
            title={messages.settings.categories.modelos}
            onClick={onOpenModels}
            disabled={busy}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="5.5" cy="8" r="2.75" stroke="currentColor" strokeWidth="1.3" />
              <path
                d="M8.25 8h6M12 8v2.25M14 8v1.75"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        {!settingsOpen && activeMode === "app" && onClearAgentSessions && (
          <button
            type="button"
            className="gaolda-icon-btn"
            aria-label={messages.topbar.clearSavedChats}
            title={messages.topbar.clearSavedChats}
            onClick={onClearAgentSessions}
            disabled={busy}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M3 4.5h10M6 4.5V3.25A.75.75 0 0 1 6.75 2.5h2.5a.75.75 0 0 1 .75.75V4.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .93h3.8a1 1 0 0 0 1-.93l.6-8.2"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}

        {!settingsOpen && activeMode === "app" && canHibernateAgents && onHibernateAgents && (
          <button
            type="button"
            className="gaolda-icon-btn"
            aria-label={messages.agents.hibernateAgents}
            title={messages.agents.hibernateAgents}
            onClick={onHibernateAgents}
            disabled={busy}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 2.25v4.5M5.2 4.15a4.75 4.75 0 1 0 5.6 0"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        {!settingsOpen &&
          (activeMode === "ide" || activeMode === "app") &&
          activeProject &&
          onToggleAgentPanel && (
            <button
              type="button"
              className={`gaolda-icon-btn ${agentPanelOpen ? "gaolda-icon-btn--active" : ""}`}
              aria-label={messages.topbar.toggleAgentPanel}
              aria-pressed={agentPanelOpen}
              title={`${messages.topbar.toggleAgentPanel} (${formatShortcut("mod+alt+l")})`}
              onClick={onToggleAgentPanel}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect
                  x="1.5"
                  y="2.5"
                  width="13"
                  height="11"
                  rx="1.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                <line
                  x1="10.25"
                  y1="2.5"
                  x2="10.25"
                  y2="13.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
              </svg>
            </button>
          )}

        {!settingsOpen &&
          (activeMode === "ide" || activeMode === "ide-only") &&
          activeProject &&
          canHibernateIde &&
          onHibernateIde && (
            <button
              type="button"
              className="gaolda-icon-btn"
              aria-label={messages.ide.hibernateIde}
              title={messages.ide.hibernateIde}
              onClick={onHibernateIde}
              disabled={busy}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 2.25v4.5M5.2 4.15a4.75 4.75 0 1 0 5.6 0"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}

        <span className="gaolda-topbar-divider" aria-hidden="true" />

        <button
          type="button"
          className={`gaolda-icon-btn ${settingsOpen ? "gaolda-icon-btn--active" : ""}`}
          aria-label={messages.topbar.openSettings}
          aria-pressed={settingsOpen}
          title={messages.topbar.openSettingsTooltip}
          onClick={onToggleSettings}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.25" />
            <path
              d="M8 1.75v1.35M8 12.9v1.35M3.58 3.58l.95.95M11.47 11.47l.95.95M1.75 8h1.35M12.9 8h1.35M3.58 12.42l.95-.95M11.47 4.53l.95-.95"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </header>
  );
}
