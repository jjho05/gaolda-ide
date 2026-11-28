import type { HardwareSnapshot, ResourceProfile } from "../services/daemonClient.js";

export interface HardwareHubViewProps {
  hardware: HardwareSnapshot | null;
  busy: boolean;
  errorMessage: string | null;
  onSelectProfile: (profile: ResourceProfile) => Promise<void>;
  onRefreshHardware: () => Promise<void>;
}

interface ProfileDescriptor {
  id: ResourceProfile;
  title: string;
  buttonLabel: string;
  target: string;
  caps: { appTarget: number; appHardMax: number; ideTarget: number; ideHardMax: number };
  guidance: string;
}

const PROFILE_CARDS: ReadonlyArray<ProfileDescriptor> = [
  {
    id: "eco",
    title: "Eco",
    buttonLabel: "Use Eco",
    target: "≤ 8 GB RAM or CPU-only",
    caps: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
    guidance: "1 local inference slot · 1.5B–4B Q4_K_M · Lazy IDE hibernation",
  },
  {
    id: "balanced",
    title: "Balanced",
    buttonLabel: "Use Balanced",
    target: "16 GB RAM",
    caps: { appTarget: 220, appHardMax: 320, ideTarget: 650, ideHardMax: 900 },
    guidance: "7B–8B Q4 + FIM 1.5B · 4–6 parallel agents · Single warm LSP",
  },
  {
    id: "performance",
    title: "Performance",
    buttonLabel: "Use Performance",
    target: "≥ 32 GB RAM / ≥ 12 GB VRAM",
    caps: { appTarget: 320, appHardMax: 480, ideTarget: 1024, ideHardMax: 1536 },
    guidance: "14B–32B local + resident FIM · 8+ parallel agents · Resident IDE",
  },
];

export function HardwareHubView({
  hardware,
  busy,
  errorMessage,
  onSelectProfile,
  onRefreshHardware,
}: HardwareHubViewProps) {
  return (
    <section className="gaolda-view" aria-label="Model Hub and Hardware Profiler">
      <div className="gaolda-header-row">
        <div>
          <h1 className="gaolda-title">Model Hub · Hardware Profiler</h1>
          <p className="gaolda-subtitle">
            Live Ring 1 hardware telemetry and Resource-Aware memory caps across App &amp; IDE
            processes.
          </p>
        </div>
        <button
          type="button"
          className="gaolda-btn"
          onClick={() => void onRefreshHardware()}
          disabled={busy}
        >
          Refresh Telemetry
        </button>
      </div>

      {errorMessage && (
        <div className="gaolda-banner-error" role="alert">
          {errorMessage}
        </div>
      )}

      <div className="gaolda-card">
        <h2 className="gaolda-card-title">Host Hardware Snapshot</h2>
        {hardware ? (
          <dl className="gaolda-kv-list">
            <dt>Total System RAM</dt>
            <dd>
              {Math.max(1, Math.round(hardware.totalRamMb / 1024))} GB ({hardware.totalRamMb} MiB)
            </dd>
            <dt>Free System RAM</dt>
            <dd>{hardware.freeRamMb} MiB</dd>
            <dt>CPU Cores</dt>
            <dd>{hardware.cpuCores}</dd>
            <dt>GPU Backend</dt>
            <dd>{hardware.gpuBackend}</dd>
            <dt>Recommended Profile</dt>
            <dd>{hardware.recommendedProfile}</dd>
            <dt>Active Profile</dt>
            <dd>{hardware.activeProfile}</dd>
            <dt>Active Caps (App / IDE)</dt>
            <dd>
              {hardware.ramCapsMb.appTarget} MiB (max {hardware.ramCapsMb.appHardMax}) /{" "}
              {hardware.ramCapsMb.ideTarget} MiB (max {hardware.ramCapsMb.ideHardMax})
            </dd>
          </dl>
        ) : (
          <p className="gaolda-subtitle">Probing host RAM, CPU cores, and GPU backend…</p>
        )}
      </div>

      <div className="gaolda-grid-three">
        {PROFILE_CARDS.map((card) => {
          const isActive = hardware?.activeProfile === card.id;
          const isRecommended = hardware?.recommendedProfile === card.id;
          return (
            <article
              key={card.id}
              className={`gaolda-card ${isActive ? "gaolda-card--active" : ""}`}
            >
              <div
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <h3 className="gaolda-card-title">{card.title}</h3>
                {isRecommended && <span className="gaolda-mono">recommended</span>}
              </div>

              <span className="gaolda-mono">{card.target}</span>
              <p className="gaolda-subtitle" style={{ margin: 0 }}>
                {card.guidance}
              </p>

              <dl className="gaolda-kv-list">
                <dt>App Target / Max</dt>
                <dd>
                  {card.caps.appTarget} / {card.caps.appHardMax} MiB
                </dd>
                <dt>IDE Target / Max</dt>
                <dd>
                  {card.caps.ideTarget} / {card.caps.ideHardMax} MiB
                </dd>
              </dl>

              <button
                type="button"
                className={`gaolda-btn ${isActive ? "" : "gaolda-btn--primary"}`}
                disabled={busy || isActive}
                onClick={() => void onSelectProfile(card.id)}
              >
                {isActive ? `Active (${card.title})` : card.buttonLabel}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
