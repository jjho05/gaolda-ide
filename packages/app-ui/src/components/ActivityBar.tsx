import type { Messages } from "../i18n/messages.js";
import { localizeShortcutText } from "../utils/shortcuts.js";
import type { SettingsSection } from "./SettingsView.js";
import type { WorkbenchMode } from "./TopBar.js";

export interface ActivityBarProps {
  activeMode: WorkbenchMode;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  onSelectMode: (mode: WorkbenchMode) => void;
  onOpenSettings: (section?: SettingsSection) => void;
  messages: Messages;
}

export function ActivityBar({
  activeMode,
  settingsOpen,
  settingsSection,
  onSelectMode,
  onOpenSettings,
  messages,
}: ActivityBarProps) {
  const ideActive = !settingsOpen && activeMode === "ide";
  const ideOnlyActive = !settingsOpen && activeMode === "ide-only";
  const agentsActive = !settingsOpen && activeMode === "app";
  const privacyActive = settingsOpen && settingsSection === "privacidad";
  const settingsActive = settingsOpen && settingsSection !== "privacidad";

  return (
    <aside className="gaolda-activitybar" aria-label={messages.activityBar.navLabel}>
      <div className="gaolda-activitybar-group">
        <button
          type="button"
          className={`gaolda-activity-btn ${ideActive ? "gaolda-activity-btn--active" : ""}`}
          aria-label={localizeShortcutText(messages.activityBar.ideExplorer)}
          aria-pressed={ideActive}
          title={localizeShortcutText(messages.activityBar.ideExplorer)}
          onClick={() => onSelectMode("ide")}
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <rect
              x="2.75"
              y="3.5"
              width="14.5"
              height="13"
              rx="1.75"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <line x1="11.5" y1="3.5" x2="11.5" y2="16.5" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>

        <button
          type="button"
          className={`gaolda-activity-btn ${ideOnlyActive ? "gaolda-activity-btn--active" : ""}`}
          aria-label={localizeShortcutText(messages.activityBar.ideOnlyExplorer)}
          aria-pressed={ideOnlyActive}
          title={localizeShortcutText(messages.activityBar.ideOnlyExplorer)}
          onClick={() => onSelectMode("ide-only")}
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M4.5 3.25h6.75L15.5 7.5v9.25a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-12.5a1 1 0 0 1 1-1Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M11.25 3.25V7.5h4.25"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <button
          type="button"
          className={`gaolda-activity-btn ${agentsActive ? "gaolda-activity-btn--active" : ""}`}
          aria-label={localizeShortcutText(messages.activityBar.agentsChat)}
          aria-pressed={agentsActive}
          title={localizeShortcutText(messages.activityBar.agentsChat)}
          onClick={() => onSelectMode("app")}
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M3.5 4.75A1.75 1.75 0 0 1 5.25 3h9.5a1.75 1.75 0 0 1 1.75 1.75v6.5A1.75 1.75 0 0 1 14.75 13H8.5l-3.75 3.25V13H5.25a1.75 1.75 0 0 1-1.75-1.75v-6.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <circle cx="7.5" cy="8" r="0.9" fill="currentColor" />
            <circle cx="10" cy="8" r="0.9" fill="currentColor" />
            <circle cx="12.5" cy="8" r="0.9" fill="currentColor" />
          </svg>
        </button>
      </div>

      <div className="gaolda-activitybar-group">
        <button
          type="button"
          className={`gaolda-activity-btn ${privacyActive ? "gaolda-activity-btn--active" : ""}`}
          aria-label={messages.activityBar.telemetryShield}
          aria-pressed={privacyActive}
          title={messages.activityBar.telemetryShield}
          onClick={() => onOpenSettings("privacidad")}
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M10 2.75 15.75 5v4.5c0 3.7-2.4 6.6-5.75 7.75-3.35-1.15-5.75-4.05-5.75-7.75V5L10 2.75Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="m7.6 10.1 1.6 1.6 3.3-3.3"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <button
          type="button"
          className={`gaolda-activity-btn ${settingsActive ? "gaolda-activity-btn--active" : ""}`}
          aria-label={localizeShortcutText(messages.activityBar.settings)}
          aria-pressed={settingsOpen}
          title={localizeShortcutText(messages.activityBar.settings)}
          onClick={() => onOpenSettings("general")}
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="2.8" stroke="currentColor" strokeWidth="1.4" />
            <path
              d="M10 2.5v1.75M10 15.75v1.75M4.7 4.7l1.24 1.24M14.06 14.06l1.24 1.24M2.5 10h1.75M15.75 10h1.75M4.7 15.3l1.24-1.24M14.06 5.94l1.24-1.24"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </aside>
  );
}
