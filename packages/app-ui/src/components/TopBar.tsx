import type { IdeMode } from "@gaolda/contracts";
import type { HardwareSnapshot, Project } from "../services/daemonClient.js";

export type GaoldaTheme = "gaolda-dark" | "gaolda-light";

export interface TopBarProps {
  activeMode: IdeMode;
  onSelectMode: (mode: IdeMode) => void;
  projects: Project[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  hardware: HardwareSnapshot | null;
  theme: GaoldaTheme;
  onToggleTheme: () => void;
}

const MODE_TABS: ReadonlyArray<{ mode: IdeMode; label: string }> = [
  { mode: "ide", label: "IDE" },
  { mode: "app", label: "Agents" },
  { mode: "model-hub", label: "Model Hub" },
];

function formatProfileLabel(profile: HardwareSnapshot["activeProfile"]): string {
  if (profile === "eco") return "Eco";
  if (profile === "balanced") return "Balanced";
  return "Performance";
}

function formatHardwarePill(hardware: HardwareSnapshot | null): string {
  if (!hardware) {
    return "Probing…";
  }
  const gb = Math.max(1, Math.round(hardware.totalRamMb / 1024));
  return `${formatProfileLabel(hardware.activeProfile)} · ${gb} GB`;
}

function CamaraAbiertaMark({ theme }: { theme: GaoldaTheme }) {
  const isLight = theme === "gaolda-light";
  const portalGradId = isLight ? "gaolda_gp_light" : "gaolda_gp_dark";
  const coreGradId = isLight ? "gaolda_gc_light" : "gaolda_gc_dark";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={portalGradId}
          x1="3"
          y1="3"
          x2="21"
          y2="21"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={isLight ? "#059669" : "#6EE7B7"} />
          <stop offset={isLight ? "60%" : "50%"} stopColor={isLight ? "#0F766E" : "#10B981"} />
          <stop offset="100%" stopColor={isLight ? "#115E59" : "#0F766E"} />
        </linearGradient>
        <linearGradient
          id={coreGradId}
          x1="9"
          y1="9"
          x2="15"
          y2="15"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={isLight ? "#0284C7" : "#7DD3FC"} />
          {!isLight && <stop offset="55%" stopColor="#06B6D4" />}
          <stop offset="100%" stopColor="#0369A1" />
        </linearGradient>
      </defs>
      <path
        d="M 14.2 3.2 L 8.2 3.2 A 5.0 5.0 0 0 0 3.2 8.2 L 3.2 15.8 A 5.0 5.0 0 0 0 8.2 20.8 L 15.8 20.8 A 5.0 5.0 0 0 0 20.8 15.8 L 20.8 9.8 L 17.6 9.8 L 17.6 15.8 A 1.8 1.8 0 0 1 15.8 17.6 L 8.2 17.6 A 1.8 1.8 0 0 1 6.4 15.8 L 6.4 8.2 A 1.8 1.8 0 0 1 8.2 6.4 L 14.2 6.4 Z"
        fill={`url(#${portalGradId})`}
      />
      <path
        d="M 10.8500 9.5000 L 13.1500 9.5000 A 1.3500 1.3500 0 0 1 14.5000 10.8500 L 14.5000 13.1500 A 1.3500 1.3500 0 0 1 13.1500 14.5000 L 10.8500 14.5000 A 1.3500 1.3500 0 0 1 9.5000 13.1500 L 9.5000 10.8500 A 1.3500 1.3500 0 0 1 10.8500 9.5000 Z"
        fill={`url(#${coreGradId})`}
      />
    </svg>
  );
}

export function TopBar({
  activeMode,
  onSelectMode,
  projects,
  activeProjectId,
  onSelectProject,
  hardware,
  theme,
  onToggleTheme,
}: TopBarProps) {
  return (
    <header className="gaolda-topbar">
      <div className="gaolda-brand">
        <CamaraAbiertaMark theme={theme} />
        <div className="gaolda-wordmark">
          <strong>Gaolda</strong>
          <span>IDE</span>
        </div>
      </div>

      <div className="gaolda-tablist-wrap">
        <div className="gaolda-tablist" role="tablist" aria-label="Workspace mode">
          {MODE_TABS.map(({ mode, label }) => {
            const selected = activeMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={selected}
                className="gaolda-tab"
                onClick={() => onSelectMode(mode)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="gaolda-topbar-controls">
        <select
          aria-label="Active repository"
          className="gaolda-select"
          value={activeProjectId ?? ""}
          onChange={(e) => {
            if (e.target.value) {
              onSelectProject(e.target.value);
            }
          }}
          disabled={projects.length === 0}
        >
          {projects.length === 0 ? (
            <option value="">No repositories</option>
          ) : (
            projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          className="gaolda-pill-btn"
          onClick={() => onSelectMode("model-hub")}
          title="Open Model Hub & Hardware Profiler"
        >
          <span className="gaolda-dot gaolda-dot--ready" aria-hidden="true" />
          <span>{formatHardwarePill(hardware)}</span>
        </button>

        <button
          type="button"
          className="gaolda-btn"
          aria-label="Switch theme"
          aria-pressed={theme === "gaolda-light"}
          onClick={onToggleTheme}
        >
          {theme === "gaolda-dark" ? "Dark" : "Light"}
        </button>
      </div>
    </header>
  );
}
