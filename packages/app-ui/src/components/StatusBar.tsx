import type { Messages } from "../i18n/messages.js";
import type { AgentHostStatus, HardwareSnapshot, IdeHostStatus } from "../services/daemonClient.js";
import type { SettingsSection } from "./SettingsView.js";

export interface StatusBarProps {
  ideStatus: IdeHostStatus;
  agentStatus: AgentHostStatus;
  hardware: HardwareSnapshot | null;
  offlineMode: boolean;
  busy: boolean;
  onHibernateIde: () => Promise<void>;
  onOpenSettings: (section: SettingsSection) => void;
  messages: Messages;
}

function formatProfileName(profile: HardwareSnapshot["activeProfile"], messages: Messages): string {
  return messages.agents.profiles[profile];
}

function formatHardwarePill(hardware: HardwareSnapshot | null, messages: Messages): string {
  if (!hardware) {
    return messages.statusBar.probingHardware;
  }
  const gb = Math.max(1, Math.round(hardware.totalRamMb / 1024));
  return `${formatProfileName(hardware.activeProfile, messages)} · ${gb} GB`;
}

function dotClassFor(state: IdeHostStatus["state"]): string {
  if (state === "ready") return "gaolda-dot--ready";
  if (state === "booting") return "gaolda-dot--booting";
  if (state === "stopping") return "gaolda-dot--stopping";
  return "gaolda-dot--hibernated";
}

export function StatusBar({
  ideStatus,
  agentStatus,
  hardware,
  offlineMode,
  busy,
  onHibernateIde,
  onOpenSettings,
  messages,
}: StatusBarProps) {
  const ideRunning = ideStatus.state === "ready" || ideStatus.state === "booting";
  const ideLabel = `${messages.statusBar.idePrefix}: ${messages.statusBar.states[ideStatus.state]}`;
  const agentLabel = `${messages.statusBar.agentsPrefix}: ${messages.statusBar.states[agentStatus.state]}`;

  return (
    <footer className="gaolda-statusbar" aria-label={messages.statusBar.regionLabel}>
      <div className="gaolda-statusbar-group">
        <span className="gaolda-statusbar-item">
          <span className={`gaolda-dot ${dotClassFor(ideStatus.state)}`} aria-hidden="true" />
          <span>{ideLabel}</span>
        </span>
        {ideStatus.pid && (
          <span className="gaolda-statusbar-muted gaolda-mono-inline">PID {ideStatus.pid}</span>
        )}
        {ideRunning && (
          <button
            type="button"
            className="gaolda-statusbar-btn"
            disabled={busy}
            onClick={() => {
              void onHibernateIde().catch(() => {
                // App.tsx surfaces errorMessage banner on hibernate failure
              });
            }}
          >
            {messages.statusBar.hibernateQuick}
          </button>
        )}

        <span className="gaolda-statusbar-sep" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          className="gaolda-statusbar-btn gaolda-statusbar-item"
          onClick={() => onOpenSettings("agentes")}
        >
          <span className={`gaolda-dot ${dotClassFor(agentStatus.state)}`} aria-hidden="true" />
          <span>{agentLabel}</span>
        </button>
      </div>

      <div className="gaolda-statusbar-group">
        <button
          type="button"
          className="gaolda-statusbar-btn"
          title={messages.statusBar.hardwareTooltip}
          onClick={() => onOpenSettings("rendimiento")}
        >
          {formatHardwarePill(hardware, messages)}
        </button>

        {offlineMode && (
          <button
            type="button"
            className="gaolda-statusbar-btn gaolda-statusbar-btn--warn"
            title={messages.statusBar.offlineTooltip}
            onClick={() => onOpenSettings("privacidad")}
          >
            {messages.statusBar.offlineBadge}
          </button>
        )}

        <button
          type="button"
          className="gaolda-statusbar-btn"
          title={messages.statusBar.localeTooltip}
          onClick={() => onOpenSettings("general")}
        >
          {messages.statusBar.localeBadge}
        </button>
      </div>
    </footer>
  );
}
