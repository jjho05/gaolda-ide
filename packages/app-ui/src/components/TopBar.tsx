import type { ThemeId, WorkbenchModeId } from "@gaolda/contracts";
import { useEffect, useRef, useState } from "react";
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
  bottomPanelOpen?: boolean;
  onToggleBottomPanel?: () => void;
  agentPanelOpen?: boolean;
  onToggleAgentPanel?: () => void;
  onOpenExtensions?: () => void;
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
  onToggleSidebar,
  bottomPanelOpen = false,
  onToggleBottomPanel,
  agentPanelOpen = true,
  onToggleAgentPanel,
  onOpenExtensions,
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
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const layoutMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!layoutMenuOpen) return;
    function handleOutsideClick(event: MouseEvent): void {
      if (layoutMenuRef.current && !layoutMenuRef.current.contains(event.target as Node)) {
        setLayoutMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setLayoutMenuOpen(false);
      }
    }
    window.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [layoutMenuOpen]);

  const modeTabs: ReadonlyArray<{ mode: WorkbenchMode; label: string; shortcut: string }> = [
    { mode: "ide", label: messages.topbar.ideTab, shortcut: formatShortcut("mod+alt+1") },
    { mode: "ide-only", label: messages.topbar.ideOnlyTab, shortcut: formatShortcut("mod+alt+2") },
    { mode: "app", label: messages.topbar.agentsTab, shortcut: formatShortcut("mod+alt+3") },
  ];
  const activeProject =
    activeProjectId !== null ? (projects.find((p) => p.id === activeProjectId) ?? null) : null;

  const leftActive = !settingsOpen && sidebarVisible;
  const bottomActive = !settingsOpen && bottomPanelOpen;
  const rightActive = !settingsOpen && agentPanelOpen;

  return (
    <header className="gaolda-topbar">
      <div className="gaolda-topbar-left">
        <span className="gaolda-topbar-brand" aria-hidden="true">
          <CamaraAbiertaMark theme={theme} size={16} />
        </span>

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

        <div className="gaolda-layout-toggles" ref={layoutMenuRef}>
          <button
            type="button"
            className={`gaolda-icon-btn gaolda-layout-btn ${layoutMenuOpen ? "gaolda-icon-btn--layout-active" : ""}`}
            aria-label={messages.topbar.customizeLayout}
            aria-expanded={layoutMenuOpen}
            aria-haspopup="menu"
            title={messages.topbar.customizeLayout}
            onClick={() => setLayoutMenuOpen((prev) => !prev)}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="2"
                y="2.5"
                width="4.5"
                height="11"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <rect
                x="9"
                y="2.5"
                width="5"
                height="4.5"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <rect
                x="9"
                y="9"
                width="5"
                height="4.5"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.25"
              />
            </svg>
          </button>

          <button
            type="button"
            className={`gaolda-icon-btn gaolda-layout-btn ${leftActive ? "gaolda-icon-btn--layout-active" : ""}`}
            aria-label={messages.topbar.toggleSidebar}
            aria-pressed={leftActive}
            title={`${messages.topbar.toggleSidebar} (${formatShortcut("mod+alt+b")})`}
            onClick={onToggleSidebar}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="1.75"
                y="2.5"
                width="12.5"
                height="11"
                rx="1.5"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              {leftActive ? (
                <rect x="2.25" y="3" width="4.25" height="10" rx="0.75" fill="currentColor" />
              ) : (
                <line x1="6" y1="2.5" x2="6" y2="13.5" stroke="currentColor" strokeWidth="1.25" />
              )}
            </svg>
          </button>

          {onToggleBottomPanel && (
            <button
              type="button"
              className={`gaolda-icon-btn gaolda-layout-btn ${bottomActive ? "gaolda-icon-btn--layout-active" : ""}`}
              aria-label={messages.topbar.toggleBottomPanel}
              aria-pressed={bottomActive}
              title={`${messages.topbar.toggleBottomPanel} (${formatShortcut("mod+j")})`}
              onClick={onToggleBottomPanel}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect
                  x="1.75"
                  y="2.5"
                  width="12.5"
                  height="11"
                  rx="1.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                {bottomActive ? (
                  <rect x="2.25" y="9.5" width="11.5" height="3.5" rx="0.75" fill="currentColor" />
                ) : (
                  <line
                    x1="1.75"
                    y1="9.75"
                    x2="14.25"
                    y2="9.75"
                    stroke="currentColor"
                    strokeWidth="1.25"
                  />
                )}
              </svg>
            </button>
          )}

          {onToggleAgentPanel && (
            <button
              type="button"
              className={`gaolda-icon-btn gaolda-layout-btn ${rightActive ? "gaolda-icon-btn--layout-active" : ""}`}
              aria-label={messages.topbar.toggleAgentPanel}
              aria-pressed={rightActive}
              title={`${messages.topbar.toggleAgentPanel} (${formatShortcut("mod+alt+l")})`}
              onClick={onToggleAgentPanel}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect
                  x="1.75"
                  y="2.5"
                  width="12.5"
                  height="11"
                  rx="1.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                {rightActive ? (
                  <rect x="9.5" y="3" width="4.25" height="10" rx="0.75" fill="currentColor" />
                ) : (
                  <line
                    x1="10"
                    y1="2.5"
                    x2="10"
                    y2="13.5"
                    stroke="currentColor"
                    strokeWidth="1.25"
                  />
                )}
              </svg>
            </button>
          )}

          {layoutMenuOpen && (
            <div
              className="gaolda-layout-popover"
              role="menu"
              aria-label={messages.topbar.layoutMenuHeading}
            >
              <div className="gaolda-layout-popover-title">{messages.topbar.layoutMenuHeading}</div>

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={leftActive}
                className="gaolda-layout-popover-item"
                onClick={() => {
                  onToggleSidebar();
                  setLayoutMenuOpen(false);
                }}
              >
                <span className="gaolda-layout-popover-check">{leftActive ? "✓" : ""}</span>
                <span>{messages.topbar.primarySideBar}</span>
                <kbd>{formatShortcut("mod+alt+b")}</kbd>
              </button>

              {onToggleBottomPanel && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={bottomActive}
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onToggleBottomPanel();
                    setLayoutMenuOpen(false);
                  }}
                >
                  <span className="gaolda-layout-popover-check">{bottomActive ? "✓" : ""}</span>
                  <span>{messages.topbar.bottomPanel}</span>
                  <kbd>{formatShortcut("mod+j")}</kbd>
                </button>
              )}

              {onToggleAgentPanel && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={rightActive}
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onToggleAgentPanel();
                    setLayoutMenuOpen(false);
                  }}
                >
                  <span className="gaolda-layout-popover-check">{rightActive ? "✓" : ""}</span>
                  <span>{messages.topbar.secondarySideBar}</span>
                  <kbd>{formatShortcut("mod+alt+l")}</kbd>
                </button>
              )}

              <div className="gaolda-layout-popover-sep" />

              {onOpenExtensions && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onOpenExtensions();
                    setLayoutMenuOpen(false);
                  }}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{messages.topbar.extensionsQuick}</span>
                </button>
              )}

              {onOpenCursorOverlay && activeProject && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onOpenCursorOverlay();
                    setLayoutMenuOpen(false);
                  }}
                  disabled={busy}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{localizeShortcutText(messages.m3.topbarQuickEditBtn)}</span>
                  <kbd>{formatShortcut("mod+alt+k")}</kbd>
                </button>
              )}

              {onOpenModels && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onOpenModels();
                    setLayoutMenuOpen(false);
                  }}
                  disabled={busy}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{messages.topbar.apiKeysTooltip}</span>
                  <kbd>{formatShortcut("mod+alt+m")}</kbd>
                </button>
              )}

              {activeMode === "app" && activeProject && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onOpenInIde(activeProject.id);
                    setLayoutMenuOpen(false);
                  }}
                  disabled={busy}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{messages.agents.openInIde}</span>
                </button>
              )}

              {(canHibernateIde ||
                canHibernateAgents ||
                (activeMode === "app" && onClearAgentSessions)) && (
                <div className="gaolda-layout-popover-sep" />
              )}

              {canHibernateIde && onHibernateIde && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onHibernateIde();
                    setLayoutMenuOpen(false);
                  }}
                  disabled={busy}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{messages.ide.hibernateIde}</span>
                </button>
              )}

              {canHibernateAgents && onHibernateAgents && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onHibernateAgents();
                    setLayoutMenuOpen(false);
                  }}
                  disabled={busy}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{messages.agents.hibernateAgents}</span>
                </button>
              )}

              {activeMode === "app" && onClearAgentSessions && (
                <button
                  type="button"
                  role="menuitem"
                  className="gaolda-layout-popover-item"
                  onClick={() => {
                    onClearAgentSessions();
                    setLayoutMenuOpen(false);
                  }}
                  disabled={busy}
                >
                  <span className="gaolda-layout-popover-check" />
                  <span>{messages.topbar.clearSavedChats}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {onOpenCommandPalette && (
          <button
            type="button"
            className="gaolda-icon-btn gaolda-layout-btn"
            aria-label={messages.topbar.commandPalette}
            title={`${messages.topbar.commandPalette} (${formatShortcut("mod+shift+p")})`}
            onClick={onOpenCommandPalette}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.35" />
              <path
                d="M10.5 10.5 14 14"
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
          className={`gaolda-icon-btn gaolda-layout-btn ${settingsOpen ? "gaolda-icon-btn--layout-active" : ""}`}
          aria-label={messages.topbar.openSettings}
          aria-pressed={settingsOpen}
          title={localizeShortcutText(messages.topbar.openSettingsTooltip)}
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
