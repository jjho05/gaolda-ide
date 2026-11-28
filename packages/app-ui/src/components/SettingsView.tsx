import type { Locale, StartupMode, ThemeId } from "@gaolda/contracts";
import type { Messages } from "../i18n/messages.js";
import type { HardwareSnapshot, ResourceProfile } from "../services/daemonClient.js";

export type SettingsSection = "general" | "modelos" | "rendimiento" | "privacidad";

export interface SettingsViewProps {
  activeSection: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  onClose: () => void;
  locale: Locale;
  theme: ThemeId;
  startupMode: StartupMode;
  offlineMode: boolean;
  onChangeLocale: (locale: Locale) => Promise<void>;
  onChangeTheme: (theme: ThemeId) => Promise<void>;
  onChangeStartupMode: (mode: StartupMode) => Promise<void>;
  onChangeOfflineMode: (offline: boolean) => Promise<void>;
  hardware: HardwareSnapshot | null;
  busy: boolean;
  errorMessage: string | null;
  onSelectProfile: (profile: ResourceProfile) => Promise<void>;
  onRefreshHardware: () => Promise<void>;
  messages: Messages;
}

interface ProfileSpec {
  id: ResourceProfile;
  title: string;
  caps: { appTarget: number; appHardMax: number; ideTarget: number; ideHardMax: number };
}

const PROFILE_SPECS: ReadonlyArray<ProfileSpec> = [
  {
    id: "eco",
    title: "Eco",
    caps: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
  },
  {
    id: "balanced",
    title: "Balanced",
    caps: { appTarget: 220, appHardMax: 320, ideTarget: 650, ideHardMax: 900 },
  },
  {
    id: "performance",
    title: "Performance",
    caps: { appTarget: 320, appHardMax: 480, ideTarget: 1024, ideHardMax: 1536 },
  },
];

export function SettingsView({
  activeSection,
  onSelectSection,
  onClose,
  locale,
  theme,
  startupMode,
  offlineMode,
  onChangeLocale,
  onChangeTheme,
  onChangeStartupMode,
  onChangeOfflineMode,
  hardware,
  busy,
  errorMessage,
  onSelectProfile,
  onRefreshHardware,
  messages,
}: SettingsViewProps) {
  const categories: ReadonlyArray<{ id: SettingsSection; label: string }> = [
    { id: "general", label: messages.settings.categories.general },
    { id: "modelos", label: messages.settings.categories.modelos },
    { id: "rendimiento", label: messages.settings.categories.rendimiento },
    { id: "privacidad", label: messages.settings.categories.privacidad },
  ];

  const t = messages.settings;

  function getProfileTarget(profile: ResourceProfile): string {
    if (profile === "eco") return t.rendimiento.ecoTarget;
    if (profile === "balanced") return t.rendimiento.balancedTarget;
    return t.rendimiento.performanceTarget;
  }

  function getProfileGuidance(profile: ResourceProfile): string {
    if (profile === "eco") return t.rendimiento.ecoGuidance;
    if (profile === "balanced") return t.rendimiento.balancedGuidance;
    return t.rendimiento.performanceGuidance;
  }

  function getProfileButtonLabel(profile: ResourceProfile): string {
    if (profile === "eco") return t.rendimiento.useEco;
    if (profile === "balanced") return t.rendimiento.useBalanced;
    return t.rendimiento.usePerformance;
  }

  return (
    <section className="gaolda-settings-layout" aria-label={t.regionLabel}>
      <aside className="gaolda-settings-sidebar">
        <div className="gaolda-settings-sidebar-head">
          <div className="gaolda-settings-brand">
            <span className="gaolda-pane-heading">{t.heading}</span>
            <kbd className="gaolda-kbd">⇧⌘J</kbd>
          </div>
          <button
            type="button"
            className="gaolda-icon-btn"
            aria-label={t.closeSettings}
            title={t.closeSettings}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <nav className="gaolda-settings-nav" aria-label={t.regionLabel}>
          {categories.map((cat) => {
            const active = activeSection === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                className={`gaolda-settings-nav-item ${active ? "gaolda-settings-nav-item--active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectSection(cat.id)}
              >
                {cat.label}
              </button>
            );
          })}
        </nav>
      </aside>

      <div className="gaolda-settings-content">
        {errorMessage && (
          <div className="gaolda-banner-error" role="alert">
            {errorMessage}
          </div>
        )}

        {activeSection === "general" && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.general.title}</h1>
                <p className="gaolda-settings-subtitle">{t.general.subtitle}</p>
              </div>
            </header>

            <div className="gaolda-settings-rows">
              <div className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <label htmlFor="gaolda-setting-locale" className="gaolda-setting-label">
                    {t.general.localeLabel}
                  </label>
                  <p className="gaolda-setting-desc">{t.general.localeDesc}</p>
                </div>
                <select
                  id="gaolda-setting-locale"
                  className="gaolda-select"
                  value={locale}
                  onChange={(e) => {
                    const next = e.target.value === "en" ? "en" : "es";
                    void onChangeLocale(next);
                  }}
                >
                  <option value="es">{t.general.localeEs}</option>
                  <option value="en">{t.general.localeEn}</option>
                </select>
              </div>

              <div className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <label htmlFor="gaolda-setting-theme" className="gaolda-setting-label">
                    {t.general.themeLabel}
                  </label>
                  <p className="gaolda-setting-desc">{t.general.themeDesc}</p>
                </div>
                <select
                  id="gaolda-setting-theme"
                  className="gaolda-select"
                  value={theme}
                  onChange={(e) => {
                    const next = e.target.value === "gaolda-light" ? "gaolda-light" : "gaolda-dark";
                    void onChangeTheme(next);
                  }}
                >
                  <option value="gaolda-dark">{t.general.themeDark}</option>
                  <option value="gaolda-light">{t.general.themeLight}</option>
                </select>
              </div>

              <div className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <label htmlFor="gaolda-setting-startup" className="gaolda-setting-label">
                    {t.general.startupModeLabel}
                  </label>
                  <p className="gaolda-setting-desc">{t.general.startupModeDesc}</p>
                </div>
                <select
                  id="gaolda-setting-startup"
                  className="gaolda-select"
                  value={startupMode}
                  onChange={(e) => {
                    const next = e.target.value === "app" ? "app" : "ide";
                    void onChangeStartupMode(next);
                  }}
                >
                  <option value="ide">{t.general.startupIde}</option>
                  <option value="app">{t.general.startupApp}</option>
                </select>
              </div>

              <div className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">{t.general.editorSettingsTitle}</span>
                  <p className="gaolda-setting-desc">{t.general.editorSettingsDesc}</p>
                </div>
                <div className="gaolda-shortcut-badges">
                  <span className="gaolda-shortcut-chip">
                    <span>{t.general.editorSettingsShortcutLabel}</span>
                    <kbd className="gaolda-kbd">⌘,</kbd>
                  </span>
                  <span className="gaolda-shortcut-chip">
                    <span>{t.general.keybindingsShortcutLabel}</span>
                    <kbd className="gaolda-kbd">⌘K ⌘S</kbd>
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeSection === "modelos" && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.modelos.title}</h1>
                <p className="gaolda-settings-subtitle">{t.modelos.subtitle}</p>
              </div>
              <button
                type="button"
                className="gaolda-btn"
                onClick={() => void onRefreshHardware()}
                disabled={busy}
              >
                {t.modelos.refreshHardware}
              </button>
            </header>

            <div className="gaolda-settings-section">
              <h2 className="gaolda-section-heading">{t.modelos.readinessHeading}</h2>
              {hardware ? (
                <dl className="gaolda-kv-table">
                  <dt>{t.modelos.systemRam}</dt>
                  <dd>
                    {Math.max(1, Math.round(hardware.totalRamMb / 1024))} GB ({hardware.totalRamMb}{" "}
                    MiB)
                  </dd>
                  <dt>{t.modelos.freeRam}</dt>
                  <dd>{hardware.freeRamMb} MiB</dd>
                  <dt>{t.modelos.gpuBackend}</dt>
                  <dd>{hardware.gpuBackend}</dd>
                  <dt>{t.modelos.activeProfile}</dt>
                  <dd>{hardware.activeProfile}</dd>
                  <dt>{t.modelos.ideBudget}</dt>
                  <dd>
                    {hardware.ramCapsMb.appTarget} MiB / {hardware.ramCapsMb.ideTarget} MiB
                  </dd>
                </dl>
              ) : (
                <p className="gaolda-settings-subtitle">{t.rendimiento.probingNotice}</p>
              )}
              <div className="gaolda-actions">
                <button
                  type="button"
                  className="gaolda-btn"
                  onClick={() => onSelectSection("rendimiento")}
                >
                  {t.modelos.openPerformanceBtn}
                </button>
              </div>
            </div>

            <div className="gaolda-settings-section">
              <h2 className="gaolda-section-heading">{t.modelos.mountTitle}</h2>
              <p className="gaolda-settings-subtitle">{t.modelos.mountDesc}</p>
              <ul className="gaolda-mount-list">
                {t.modelos.mountItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {activeSection === "rendimiento" && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.rendimiento.title}</h1>
                <p className="gaolda-settings-subtitle">{t.rendimiento.subtitle}</p>
              </div>
              <button
                type="button"
                className="gaolda-btn"
                onClick={() => void onRefreshHardware()}
                disabled={busy}
              >
                {t.rendimiento.refreshButton}
              </button>
            </header>

            <div className="gaolda-settings-section">
              <h2 className="gaolda-section-heading">{t.rendimiento.snapshotHeading}</h2>
              {hardware ? (
                <dl className="gaolda-kv-table">
                  <dt>{t.rendimiento.totalRam}</dt>
                  <dd>
                    {Math.max(1, Math.round(hardware.totalRamMb / 1024))} GB ({hardware.totalRamMb}{" "}
                    MiB)
                  </dd>
                  <dt>{t.rendimiento.freeRam}</dt>
                  <dd>{hardware.freeRamMb} MiB</dd>
                  <dt>{t.rendimiento.cpuCores}</dt>
                  <dd>{hardware.cpuCores}</dd>
                  <dt>{t.rendimiento.gpuBackend}</dt>
                  <dd>{hardware.gpuBackend}</dd>
                  <dt>{t.rendimiento.recommendedProfile}</dt>
                  <dd>{hardware.recommendedProfile}</dd>
                  <dt>{t.rendimiento.activeProfile}</dt>
                  <dd>{hardware.activeProfile}</dd>
                  <dt>{t.rendimiento.activeCaps}</dt>
                  <dd>
                    {hardware.ramCapsMb.appTarget} MiB (max {hardware.ramCapsMb.appHardMax}) /{" "}
                    {hardware.ramCapsMb.ideTarget} MiB (max {hardware.ramCapsMb.ideHardMax})
                  </dd>
                </dl>
              ) : (
                <p className="gaolda-settings-subtitle">{t.rendimiento.probingNotice}</p>
              )}
            </div>

            <div className="gaolda-settings-section">
              <h2 className="gaolda-section-heading">{t.rendimiento.profilesHeading}</h2>
              <div className="gaolda-profile-list">
                {PROFILE_SPECS.map((spec) => {
                  const isActive = hardware?.activeProfile === spec.id;
                  const isRecommended = hardware?.recommendedProfile === spec.id;
                  return (
                    <div
                      key={spec.id}
                      className={`gaolda-profile-row ${isActive ? "gaolda-profile-row--active" : ""}`}
                    >
                      <div className="gaolda-profile-info">
                        <div className="gaolda-profile-title-row">
                          <strong>{spec.title}</strong>
                          <span className="gaolda-mono-inline">{getProfileTarget(spec.id)}</span>
                          {isRecommended && (
                            <span className="gaolda-badge">{t.rendimiento.recommendedBadge}</span>
                          )}
                        </div>
                        <p className="gaolda-setting-desc">{getProfileGuidance(spec.id)}</p>
                        <span className="gaolda-mono-inline">
                          {t.rendimiento.appBudgetLabel}: {spec.caps.appTarget}/
                          {spec.caps.appHardMax} MiB · {t.rendimiento.ideBudgetLabel}:{" "}
                          {spec.caps.ideTarget}/{spec.caps.ideHardMax} MiB
                        </span>
                      </div>

                      <button
                        type="button"
                        className={`gaolda-btn ${isActive ? "" : "gaolda-btn--primary"}`}
                        disabled={busy || isActive}
                        onClick={() => void onSelectProfile(spec.id)}
                      >
                        {isActive
                          ? `${t.rendimiento.activeButtonPrefix} (${spec.title})`
                          : getProfileButtonLabel(spec.id)}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeSection === "privacidad" && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.privacidad.title}</h1>
                <p className="gaolda-settings-subtitle">{t.privacidad.subtitle}</p>
              </div>
            </header>

            <div className="gaolda-settings-rows">
              <div className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">{t.privacidad.offlineLabel}</span>
                  <p className="gaolda-setting-desc">{t.privacidad.offlineDesc}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label={t.privacidad.offlineLabel}
                  aria-checked={offlineMode}
                  className={`gaolda-switch-btn ${offlineMode ? "gaolda-switch-btn--on" : ""}`}
                  onClick={() => void onChangeOfflineMode(!offlineMode)}
                >
                  {offlineMode ? t.privacidad.offlineOn : t.privacidad.offlineOff}
                </button>
              </div>

              <div className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">{t.privacidad.telemetryLabel}</span>
                  <p className="gaolda-setting-desc">{t.privacidad.telemetryDesc}</p>
                </div>
                <span className="gaolda-status-ok">{t.privacidad.telemetryVerified}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
