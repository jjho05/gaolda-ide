import type {
  AgentHostStatus,
  EditorSettings,
  EditorSettingsPatch,
  Locale,
  StartupMode,
  ThemeId,
} from "@gaolda/contracts";
import { useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type {
  DaemonClient,
  HardwareSnapshot,
  IdeHostStatus,
  PickNativeFileOptions,
  Project,
  ResourceProfile,
} from "../services/daemonClient.js";
import {
  type AppUpdateProgress,
  type AvailableAppUpdate,
  type DesktopUpdaterBridge,
  classifyUpdaterError,
  defaultDesktopUpdaterBridge,
} from "../services/updaterClient.js";
import { formatShortcut } from "../utils/shortcuts.js";
import { BrowserPreviewPanel } from "./BrowserPreviewPanel.js";
import { type ModelHubTab, ModelHubView } from "./ModelHubView.js";
import { SpecGraphView } from "./SpecGraphView.js";
import { TrustMcpSkillsView } from "./TrustMcpSkillsView.js";
import { WorktreeFleetPanel } from "./WorktreeFleetPanel.js";

export type SettingsSection =
  | "general"
  | "editor"
  | "files"
  | "modelos"
  | "agentes"
  | "extensiones"
  | "spec-graph"
  | "browser-preview"
  | "rendimiento"
  | "privacidad"
  | "about";

export interface SettingsViewProps {
  client: DaemonClient;
  pickFile?: ((opts?: PickNativeFileOptions) => Promise<string | null>) | undefined;
  activeSection: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  onClose: () => void;
  locale: Locale;
  theme: ThemeId;
  startupMode: StartupMode;
  offlineMode: boolean;
  editorSettings: EditorSettings;
  ideStatus: IdeHostStatus;
  agentStatus: AgentHostStatus;
  projects: Project[];
  activeProjectId?: string | null;
  onPromotedWorktreeToIde?: (ideStatus: IdeHostStatus) => void;
  onChangeLocale: (locale: Locale) => Promise<void>;
  onChangeTheme: (theme: ThemeId) => Promise<void>;
  onChangeStartupMode: (mode: StartupMode) => Promise<void>;
  onChangeOfflineMode: (offline: boolean) => Promise<void>;
  onChangeEditorSettings: (patch: EditorSettingsPatch) => Promise<void>;
  onWakeAgent: () => Promise<void>;
  onHibernateAgent: () => Promise<void>;
  onHibernateIde: () => Promise<void>;
  onRemoveProject: (projectId: string) => Promise<void>;
  hardware: HardwareSnapshot | null;
  busy: boolean;
  errorMessage: string | null;
  onSelectProfile: (profile: ResourceProfile) => Promise<void>;
  onRefreshHardware: () => Promise<void>;
  onOpenOnboarding?: () => void;
  initialModelHubTab?: ModelHubTab;
  updaterBridge?: DesktopUpdaterBridge;
  autoCheckUpdates?: boolean;
  onAutoCheckUpdatesHandled?: () => void;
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

function matchesQuery(query: string, ...fields: string[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((field) => field.toLowerCase().includes(q));
}

function NumericSettingInput({
  id,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      className="gaolda-input gaolda-input--number"
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const val = Number.parseInt(raw, 10);
        if (Number.isInteger(val) && val >= min && val <= max) {
          onCommit(val);
        }
      }}
      onBlur={() => {
        const val = Number.parseInt(draft, 10);
        if (Number.isInteger(val) && val >= min && val <= max) {
          onCommit(val);
        } else {
          setDraft(String(value));
        }
      }}
    />
  );
}

export function SettingsView({
  client,
  pickFile,
  activeSection,
  onSelectSection,
  onClose,
  locale,
  theme,
  startupMode,
  offlineMode,
  editorSettings,
  ideStatus,
  agentStatus,
  projects,
  activeProjectId,
  onPromotedWorktreeToIde,
  onChangeLocale,
  onChangeTheme,
  onChangeStartupMode,
  onChangeOfflineMode,
  onChangeEditorSettings,
  onWakeAgent,
  onHibernateAgent,
  onHibernateIde,
  onRemoveProject,
  hardware,
  busy,
  errorMessage,
  onSelectProfile,
  onRefreshHardware,
  onOpenOnboarding,
  initialModelHubTab,
  updaterBridge = defaultDesktopUpdaterBridge,
  autoCheckUpdates = false,
  onAutoCheckUpdatesHandled,
  messages,
}: SettingsViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<
    | "idle"
    | "checking"
    | "upToDate"
    | "available"
    | "installing"
    | "readyRestart"
    | "noRelease"
    | "error"
  >("idle");
  const [availableUpdate, setAvailableUpdate] = useState<AvailableAppUpdate | null>(null);
  const [updateProgressPercent, setUpdateProgressPercent] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const t = messages.settings;
  const updaterSupported = updaterBridge.isSupported();
  const handleCheckForUpdatesRef = useRef<() => Promise<void>>(async () => {});

  function formatUpdaterError(err: unknown): {
    state: "noRelease" | "error";
    message: string;
  } {
    const kind = classifyUpdaterError(err);
    if (kind === "offline") {
      return { state: "error", message: t.about.updatesOfflineBlocked };
    }
    if (kind === "noReleasePublished") {
      return { state: "noRelease", message: t.about.updatesNoReleaseYet };
    }
    if (kind === "networkError") {
      return { state: "error", message: t.about.updatesNetworkError };
    }
    const detail = err instanceof Error ? err.message : String(err);
    return { state: "error", message: `${t.about.updatesErrorPrefix}: ${detail}` };
  }

  useEffect(() => {
    if (!updaterSupported) {
      setAppVersion(null);
      return;
    }
    let cancelled = false;
    void updaterBridge
      .getVersion()
      .then((version) => {
        if (!cancelled) {
          setAppVersion(version);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAppVersion(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [updaterBridge, updaterSupported]);

  async function handleCheckForUpdates() {
    if (!updaterSupported) return;
    if (offlineMode) {
      setUpdateState("error");
      setUpdateError(t.about.updatesOfflineBlocked);
      return;
    }
    setUpdateState("checking");
    setUpdateError(null);
    setUpdateProgressPercent(null);
    try {
      const next = await updaterBridge.checkForUpdate({ offlineMode });
      if (next) {
        setAvailableUpdate(next);
        setUpdateState("available");
      } else {
        setAvailableUpdate(null);
        setUpdateState("upToDate");
      }
    } catch (err) {
      const formatted = formatUpdaterError(err);
      setUpdateState(formatted.state);
      setUpdateError(formatted.message);
    }
  }
  handleCheckForUpdatesRef.current = handleCheckForUpdates;

  useEffect(() => {
    if (!autoCheckUpdates || !updaterSupported) {
      return;
    }
    onAutoCheckUpdatesHandled?.();
    void handleCheckForUpdatesRef.current();
  }, [autoCheckUpdates, onAutoCheckUpdatesHandled, updaterSupported]);

  async function handleInstallUpdate() {
    if (!updaterSupported || !availableUpdate) return;
    if (offlineMode) {
      setUpdateState("error");
      setUpdateError(t.about.updatesOfflineBlocked);
      return;
    }
    setUpdateState("installing");
    setUpdateError(null);
    setUpdateProgressPercent(0);
    try {
      await updaterBridge.installUpdate({
        update: availableUpdate,
        client,
        offlineMode,
        onProgress: (progress: AppUpdateProgress) => {
          if (progress.event === "progress" && progress.percent !== null) {
            setUpdateProgressPercent(progress.percent);
          } else if (progress.event === "finished") {
            setUpdateProgressPercent(100);
          }
        },
      });
      setAvailableUpdate(null);
      setUpdateProgressPercent(100);
      setUpdateState("readyRestart");
    } catch (err) {
      const formatted = formatUpdaterError(err);
      setUpdateState(formatted.state);
      setUpdateError(formatted.message);
    }
  }

  async function handleRelaunchApp() {
    if (!updaterSupported) return;
    setUpdateError(null);
    try {
      await updaterBridge.relaunch();
    } catch (err) {
      const formatted = formatUpdaterError(err);
      setUpdateState(formatted.state);
      setUpdateError(formatted.message);
    }
  }

  const essentialCategories: ReadonlyArray<{ id: SettingsSection; label: string }> = [
    { id: "general", label: t.categories.general },
    { id: "modelos", label: t.categories.modelos },
    { id: "agentes", label: t.categories.agentes },
    { id: "privacidad", label: t.categories.privacidad },
  ];

  const advancedCategories: ReadonlyArray<{ id: SettingsSection; label: string }> = [
    { id: "editor", label: t.categories.editor },
    { id: "files", label: t.categories.files },
    { id: "extensiones", label: t.categories.extensiones },
    { id: "spec-graph", label: t.categories.specGraph },
    { id: "browser-preview", label: t.categories.browserPreview },
    { id: "rendimiento", label: t.categories.rendimiento },
    { id: "about", label: t.categories.about },
  ];

  const activeIsAdvanced = advancedCategories.some((c) => c.id === activeSection);
  const showAdvancedList = advancedOpen || activeIsAdvanced || searchQuery.trim().length > 0;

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

  const isSearching = searchQuery.trim().length > 0;
  const showModelos =
    (!isSearching && activeSection === "modelos") ||
    (isSearching &&
      matchesQuery(
        searchQuery,
        "modelos",
        "models",
        "model hub",
        "gguf",
        "ollama",
        "lm studio",
        "llama",
        "cloud",
        "api key",
        "router",
        t.categories.modelos,
      ));
  const showAgentes =
    (!isSearching && activeSection === "agentes") ||
    (isSearching &&
      matchesQuery(
        searchQuery,
        "agentes",
        "agents",
        "dsh",
        "deepseek",
        "worktree",
        "worktrees",
        t.categories.agentes,
        t.agentes.title,
      ));
  const showExtensiones =
    (!isSearching && activeSection === "extensiones") ||
    (isSearching &&
      matchesQuery(
        searchQuery,
        "mcp",
        "skills",
        "trust",
        "confianza",
        "vsix",
        "extensions",
        "extensiones",
        t.categories.extensiones,
      ));
  const showSpecGraph =
    (!isSearching && activeSection === "spec-graph") ||
    (isSearching && matchesQuery(searchQuery, "spec", "dag", "graph", t.categories.specGraph));
  const showBrowserPreview =
    (!isSearching && activeSection === "browser-preview") ||
    (isSearching &&
      matchesQuery(searchQuery, "browser", "preview", "cdp", t.categories.browserPreview));
  const showRendimiento =
    (!isSearching && activeSection === "rendimiento") ||
    (isSearching &&
      matchesQuery(
        searchQuery,
        "ram",
        "eco",
        "balanced",
        "performance",
        "rendimiento",
        "hibernate",
        "hibernar",
        t.categories.rendimiento,
        t.rendimiento.title,
      ));

  const showAutoSave = matchesQuery(
    searchQuery,
    "files.autoSave",
    t.files.autoSaveLabel,
    t.files.autoSaveDesc,
  );
  const showFontFamily = matchesQuery(
    searchQuery,
    "editor.fontFamily",
    t.editor.fontFamilyLabel,
    t.editor.fontFamilyDesc,
  );
  const showFontSize = matchesQuery(
    searchQuery,
    "editor.fontSize",
    t.editor.fontSizeLabel,
    t.editor.fontSizeDesc,
  );
  const showFontLigatures = matchesQuery(
    searchQuery,
    "editor.fontLigatures",
    t.editor.fontLigaturesLabel,
  );
  const showTabSize = matchesQuery(
    searchQuery,
    "editor.tabSize",
    t.editor.tabSizeLabel,
    t.editor.tabSizeDesc,
  );
  const showInsertSpaces = matchesQuery(
    searchQuery,
    "editor.insertSpaces",
    t.editor.insertSpacesLabel,
  );
  const showWordWrap = matchesQuery(
    searchQuery,
    "editor.wordWrap",
    t.editor.wordWrapLabel,
    t.editor.wordWrapDesc,
  );
  const showFormatOnSave = matchesQuery(
    searchQuery,
    "editor.formatOnSave",
    t.editor.formatOnSaveLabel,
  );
  const showMinimap = matchesQuery(
    searchQuery,
    "editor.minimap.enabled",
    t.editor.minimapLabel,
    t.editor.minimapDesc,
  );
  const showLineNumbers = matchesQuery(
    searchQuery,
    "editor.lineNumbers",
    t.editor.lineNumbersLabel,
  );
  const showCursorStyle = matchesQuery(
    searchQuery,
    "editor.cursorStyle",
    t.editor.cursorStyleLabel,
  );
  const showLocale = matchesQuery(
    searchQuery,
    "gaolda.locale",
    "idioma",
    "language",
    t.general.localeLabel,
  );
  const showTheme = matchesQuery(
    searchQuery,
    "workbench.colorTheme",
    "tema",
    "theme",
    t.general.themeLabel,
  );
  const showStartup = matchesQuery(searchQuery, "gaolda.startupMode", t.general.startupModeLabel);
  const showUpdates = matchesQuery(
    searchQuery,
    "gaolda.updates",
    "update",
    "updates",
    "actualizacion",
    "actualizaciones",
    "version",
    t.about.updatesHeading,
    t.about.updatesDesc,
  );
  const showAboutInfo = matchesQuery(
    searchQuery,
    "about",
    "acerca",
    "license",
    "licencia",
    "repository",
    "repositorio",
    t.about.title,
    t.about.subtitle,
  );
  const showAbout =
    (!isSearching && activeSection === "about") || (isSearching && (showAboutInfo || showUpdates));
  const showOffline = matchesQuery(
    searchQuery,
    "gaolda.offlineMode",
    "offline",
    "feria",
    t.privacidad.offlineLabel,
  );
  const showGeneral =
    (!isSearching && activeSection === "general") ||
    (isSearching && (showLocale || showTheme || showStartup));
  const showEditor =
    (!isSearching && activeSection === "editor") ||
    (isSearching &&
      (showFontFamily ||
        showFontSize ||
        showFontLigatures ||
        showTabSize ||
        showInsertSpaces ||
        showWordWrap ||
        showFormatOnSave ||
        showMinimap ||
        showLineNumbers ||
        showCursorStyle));
  const showFiles = (!isSearching && activeSection === "files") || (isSearching && showAutoSave);
  const showPrivacidad =
    (!isSearching && activeSection === "privacidad") || (isSearching && showOffline);
  const hasAnySearchMatch =
    !isSearching ||
    showGeneral ||
    showEditor ||
    showFiles ||
    showModelos ||
    showAgentes ||
    showExtensiones ||
    showSpecGraph ||
    showBrowserPreview ||
    showRendimiento ||
    showPrivacidad ||
    showAbout;

  return (
    <section className="gaolda-settings-layout" aria-label={t.regionLabel}>
      <aside className="gaolda-settings-sidebar">
        <div className="gaolda-settings-sidebar-head">
          <div className="gaolda-settings-brand">
            <span className="gaolda-pane-heading">{t.heading}</span>
            <kbd className="gaolda-kbd">{formatShortcut("mod+,")}</kbd>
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
          <div className="gaolda-settings-group-label">{t.groups.essentials}</div>
          {essentialCategories.map((cat) => {
            const active = !isSearching && activeSection === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                className={`gaolda-settings-nav-item ${active ? "gaolda-settings-nav-item--active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  setSearchQuery("");
                  onSelectSection(cat.id);
                }}
              >
                {cat.label}
              </button>
            );
          })}

          <button
            type="button"
            className="gaolda-settings-group-toggle"
            aria-expanded={showAdvancedList}
            aria-label={showAdvancedList ? t.groups.hideAdvanced : t.groups.showAdvanced}
            onClick={() => setAdvancedOpen((prev) => !(prev || activeIsAdvanced))}
          >
            <span>{t.groups.advanced}</span>
            <span aria-hidden="true">{showAdvancedList ? "▾" : "▸"}</span>
          </button>

          {showAdvancedList &&
            advancedCategories.map((cat) => {
              const active = !isSearching && activeSection === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`gaolda-settings-nav-item ${active ? "gaolda-settings-nav-item--active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    setSearchQuery("");
                    onSelectSection(cat.id);
                  }}
                >
                  {cat.label}
                </button>
              );
            })}
        </nav>
      </aside>

      <div className="gaolda-settings-content">
        <div className="gaolda-settings-searchbar">
          <input
            type="search"
            className="gaolda-input gaolda-settings-search-input"
            aria-label={t.searchPlaceholder}
            placeholder={t.searchPlaceholder}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <span className="gaolda-badge">{t.syncedBadge}</span>
        </div>

        {errorMessage && (
          <div className="gaolda-banner-error" role="alert">
            {errorMessage}
          </div>
        )}

        {showGeneral && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.general.title}</h1>
                <p className="gaolda-settings-subtitle">{t.general.subtitle}</p>
              </div>
            </header>

            <div className="gaolda-settings-rows">
              {showLocale && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-setting-locale" className="gaolda-setting-label">
                      {t.general.localeLabel}{" "}
                      <span className="gaolda-setting-key">gaolda.locale</span>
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
              )}

              {showTheme && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-setting-theme" className="gaolda-setting-label">
                      {t.general.themeLabel}{" "}
                      <span className="gaolda-setting-key">workbench.colorTheme</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.general.themeDesc}</p>
                  </div>
                  <select
                    id="gaolda-setting-theme"
                    className="gaolda-select"
                    value={theme}
                    onChange={(e) => {
                      const next =
                        e.target.value === "gaolda-light" ? "gaolda-light" : "gaolda-dark";
                      void onChangeTheme(next);
                    }}
                  >
                    <option value="gaolda-dark">{t.general.themeDark}</option>
                    <option value="gaolda-light">{t.general.themeLight}</option>
                  </select>
                </div>
              )}

              {showStartup && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-setting-startup" className="gaolda-setting-label">
                      {t.general.startupModeLabel}{" "}
                      <span className="gaolda-setting-key">gaolda.startupMode</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.general.startupModeDesc}</p>
                  </div>
                  <select
                    id="gaolda-setting-startup"
                    className="gaolda-select"
                    value={startupMode}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const next: StartupMode =
                        raw === "app" || raw === "ide-only" || raw === "remember" ? raw : "ide";
                      void onChangeStartupMode(next);
                    }}
                  >
                    <option value="ide">{t.general.startupIde}</option>
                    <option value="ide-only">{t.general.startupIdeOnly}</option>
                    <option value="app">{t.general.startupApp}</option>
                    <option value="remember">{t.general.startupRemember}</option>
                  </select>
                </div>
              )}

              {!isSearching && onOpenOnboarding && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {messages.onboarding.relaunchHeading}
                    </span>
                    <p className="gaolda-setting-desc">{messages.onboarding.relaunchDesc}</p>
                  </div>
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary"
                    onClick={onOpenOnboarding}
                  >
                    {messages.onboarding.relaunchBtn}
                  </button>
                </div>
              )}

              {!isSearching && (
                <>
                  <div className="gaolda-settings-subhead">
                    <h2 className="gaolda-section-heading">{t.general.commonEditorHeading}</h2>
                    <p className="gaolda-setting-desc">{t.general.commonEditorSubtitle}</p>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <label htmlFor="gaolda-common-autosave" className="gaolda-setting-label">
                        {t.files.autoSaveLabel}{" "}
                        <span className="gaolda-setting-key">files.autoSave</span>
                      </label>
                      <p className="gaolda-setting-desc">{t.files.autoSaveDesc}</p>
                    </div>
                    <select
                      id="gaolda-common-autosave"
                      className="gaolda-select"
                      value={editorSettings["files.autoSave"]}
                      onChange={(e) =>
                        void onChangeEditorSettings({
                          "files.autoSave": e.target.value as EditorSettings["files.autoSave"],
                        })
                      }
                    >
                      <option value="off">off</option>
                      <option value="afterDelay">afterDelay</option>
                      <option value="onFocusChange">onFocusChange</option>
                      <option value="onWindowChange">onWindowChange</option>
                    </select>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <label htmlFor="gaolda-common-fontsize" className="gaolda-setting-label">
                        {t.editor.fontSizeLabel}{" "}
                        <span className="gaolda-setting-key">editor.fontSize</span>
                      </label>
                      <p className="gaolda-setting-desc">{t.editor.fontSizeDesc}</p>
                    </div>
                    <input
                      id="gaolda-common-fontsize"
                      type="number"
                      min={8}
                      max={36}
                      className="gaolda-input gaolda-input--number"
                      value={editorSettings["editor.fontSize"]}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isInteger(val) && val >= 8 && val <= 36) {
                          void onChangeEditorSettings({ "editor.fontSize": val });
                        }
                      }}
                    />
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <label htmlFor="gaolda-common-tabsize" className="gaolda-setting-label">
                        {t.editor.tabSizeLabel}{" "}
                        <span className="gaolda-setting-key">editor.tabSize</span>
                      </label>
                      <p className="gaolda-setting-desc">{t.editor.tabSizeDesc}</p>
                    </div>
                    <select
                      id="gaolda-common-tabsize"
                      className="gaolda-select"
                      value={editorSettings["editor.tabSize"]}
                      onChange={(e) =>
                        void onChangeEditorSettings({
                          "editor.tabSize": Number.parseInt(e.target.value, 10),
                        })
                      }
                    >
                      <option value={2}>2</option>
                      <option value={4}>4</option>
                      <option value={8}>8</option>
                    </select>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <label htmlFor="gaolda-common-wordwrap" className="gaolda-setting-label">
                        {t.editor.wordWrapLabel}{" "}
                        <span className="gaolda-setting-key">editor.wordWrap</span>
                      </label>
                      <p className="gaolda-setting-desc">{t.editor.wordWrapDesc}</p>
                    </div>
                    <select
                      id="gaolda-common-wordwrap"
                      className="gaolda-select"
                      value={editorSettings["editor.wordWrap"]}
                      onChange={(e) =>
                        void onChangeEditorSettings({
                          "editor.wordWrap": e.target.value as EditorSettings["editor.wordWrap"],
                        })
                      }
                    >
                      <option value="off">off</option>
                      <option value="on">on</option>
                      <option value="wordWrapColumn">wordWrapColumn</option>
                      <option value="bounded">bounded</option>
                    </select>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <span className="gaolda-setting-label">
                        {t.editor.formatOnSaveLabel}{" "}
                        <span className="gaolda-setting-key">editor.formatOnSave</span>
                      </span>
                      <p className="gaolda-setting-desc">{t.editor.formatOnSaveDesc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={t.editor.formatOnSaveLabel}
                      aria-checked={editorSettings["editor.formatOnSave"]}
                      className={`gaolda-switch-btn ${editorSettings["editor.formatOnSave"] ? "gaolda-switch-btn--on" : ""}`}
                      onClick={() =>
                        void onChangeEditorSettings({
                          "editor.formatOnSave": !editorSettings["editor.formatOnSave"],
                        })
                      }
                    >
                      {editorSettings["editor.formatOnSave"]
                        ? t.editor.enabledText
                        : t.editor.disabledText}
                    </button>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <span className="gaolda-setting-label">
                        {t.editor.minimapLabel}{" "}
                        <span className="gaolda-setting-key">editor.minimap.enabled</span>
                      </span>
                      <p className="gaolda-setting-desc">{t.editor.minimapDesc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={t.editor.minimapLabel}
                      aria-checked={editorSettings["editor.minimap.enabled"]}
                      className={`gaolda-switch-btn ${editorSettings["editor.minimap.enabled"] ? "gaolda-switch-btn--on" : ""}`}
                      onClick={() =>
                        void onChangeEditorSettings({
                          "editor.minimap.enabled": !editorSettings["editor.minimap.enabled"],
                        })
                      }
                    >
                      {editorSettings["editor.minimap.enabled"]
                        ? t.editor.enabledText
                        : t.editor.disabledText}
                    </button>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <span className="gaolda-setting-label">
                        {t.general.keybindingsShortcutLabel}
                      </span>
                    </div>
                    <div className="gaolda-shortcut-badges">
                      <span className="gaolda-shortcut-chip">
                        <kbd className="gaolda-kbd">⌘K ⌘S</kbd>
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {showEditor && (
          <div className="gaolda-settings-panel">
            {!isSearching && (
              <header className="gaolda-settings-header">
                <div>
                  <h1 className="gaolda-settings-title">{t.editor.title}</h1>
                  <p className="gaolda-settings-subtitle">{t.editor.subtitle}</p>
                </div>
              </header>
            )}

            <div className="gaolda-settings-rows">
              {showFontFamily && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-ed-fontfamily" className="gaolda-setting-label">
                      {t.editor.fontFamilyLabel}{" "}
                      <span className="gaolda-setting-key">editor.fontFamily</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.editor.fontFamilyDesc}</p>
                  </div>
                  <input
                    id="gaolda-ed-fontfamily"
                    type="text"
                    className="gaolda-input gaolda-input--wide"
                    value={editorSettings["editor.fontFamily"]}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.trim().length > 0) {
                        void onChangeEditorSettings({ "editor.fontFamily": val });
                      }
                    }}
                  />
                </div>
              )}

              {showFontSize && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-ed-fontsize" className="gaolda-setting-label">
                      {t.editor.fontSizeLabel}{" "}
                      <span className="gaolda-setting-key">editor.fontSize</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.editor.fontSizeDesc}</p>
                  </div>
                  <NumericSettingInput
                    id="gaolda-ed-fontsize"
                    min={8}
                    max={36}
                    value={editorSettings["editor.fontSize"]}
                    onCommit={(val) => {
                      void onChangeEditorSettings({ "editor.fontSize": val });
                    }}
                  />
                </div>
              )}

              {showFontLigatures && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {t.editor.fontLigaturesLabel}{" "}
                      <span className="gaolda-setting-key">editor.fontLigatures</span>
                    </span>
                    <p className="gaolda-setting-desc">{t.editor.fontLigaturesDesc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t.editor.fontLigaturesLabel}
                    aria-checked={editorSettings["editor.fontLigatures"]}
                    className={`gaolda-switch-btn ${editorSettings["editor.fontLigatures"] ? "gaolda-switch-btn--on" : ""}`}
                    onClick={() =>
                      void onChangeEditorSettings({
                        "editor.fontLigatures": !editorSettings["editor.fontLigatures"],
                      })
                    }
                  >
                    {editorSettings["editor.fontLigatures"]
                      ? t.editor.enabledText
                      : t.editor.disabledText}
                  </button>
                </div>
              )}

              {showTabSize && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-ed-tabsize" className="gaolda-setting-label">
                      {t.editor.tabSizeLabel}{" "}
                      <span className="gaolda-setting-key">editor.tabSize</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.editor.tabSizeDesc}</p>
                  </div>
                  <select
                    id="gaolda-ed-tabsize"
                    className="gaolda-select"
                    value={editorSettings["editor.tabSize"]}
                    onChange={(e) =>
                      void onChangeEditorSettings({
                        "editor.tabSize": Number.parseInt(e.target.value, 10),
                      })
                    }
                  >
                    <option value={2}>2</option>
                    <option value={4}>4</option>
                    <option value={8}>8</option>
                  </select>
                </div>
              )}

              {showInsertSpaces && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {t.editor.insertSpacesLabel}{" "}
                      <span className="gaolda-setting-key">editor.insertSpaces</span>
                    </span>
                    <p className="gaolda-setting-desc">{t.editor.insertSpacesDesc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t.editor.insertSpacesLabel}
                    aria-checked={editorSettings["editor.insertSpaces"]}
                    className={`gaolda-switch-btn ${editorSettings["editor.insertSpaces"] ? "gaolda-switch-btn--on" : ""}`}
                    onClick={() =>
                      void onChangeEditorSettings({
                        "editor.insertSpaces": !editorSettings["editor.insertSpaces"],
                      })
                    }
                  >
                    {editorSettings["editor.insertSpaces"]
                      ? t.editor.enabledText
                      : t.editor.disabledText}
                  </button>
                </div>
              )}

              {showWordWrap && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-ed-wordwrap" className="gaolda-setting-label">
                      {t.editor.wordWrapLabel}{" "}
                      <span className="gaolda-setting-key">editor.wordWrap</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.editor.wordWrapDesc}</p>
                  </div>
                  <select
                    id="gaolda-ed-wordwrap"
                    className="gaolda-select"
                    value={editorSettings["editor.wordWrap"]}
                    onChange={(e) =>
                      void onChangeEditorSettings({
                        "editor.wordWrap": e.target.value as EditorSettings["editor.wordWrap"],
                      })
                    }
                  >
                    <option value="off">off</option>
                    <option value="on">on</option>
                    <option value="wordWrapColumn">wordWrapColumn</option>
                    <option value="bounded">bounded</option>
                  </select>
                </div>
              )}

              {showFormatOnSave && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {t.editor.formatOnSaveLabel}{" "}
                      <span className="gaolda-setting-key">editor.formatOnSave</span>
                    </span>
                    <p className="gaolda-setting-desc">{t.editor.formatOnSaveDesc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t.editor.formatOnSaveLabel}
                    aria-checked={editorSettings["editor.formatOnSave"]}
                    className={`gaolda-switch-btn ${editorSettings["editor.formatOnSave"] ? "gaolda-switch-btn--on" : ""}`}
                    onClick={() =>
                      void onChangeEditorSettings({
                        "editor.formatOnSave": !editorSettings["editor.formatOnSave"],
                      })
                    }
                  >
                    {editorSettings["editor.formatOnSave"]
                      ? t.editor.enabledText
                      : t.editor.disabledText}
                  </button>
                </div>
              )}

              {showMinimap && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {t.editor.minimapLabel}{" "}
                      <span className="gaolda-setting-key">editor.minimap.enabled</span>
                    </span>
                    <p className="gaolda-setting-desc">{t.editor.minimapDesc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={t.editor.minimapLabel}
                    aria-checked={editorSettings["editor.minimap.enabled"]}
                    className={`gaolda-switch-btn ${editorSettings["editor.minimap.enabled"] ? "gaolda-switch-btn--on" : ""}`}
                    onClick={() =>
                      void onChangeEditorSettings({
                        "editor.minimap.enabled": !editorSettings["editor.minimap.enabled"],
                      })
                    }
                  >
                    {editorSettings["editor.minimap.enabled"]
                      ? t.editor.enabledText
                      : t.editor.disabledText}
                  </button>
                </div>
              )}

              {showLineNumbers && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-ed-linenumbers" className="gaolda-setting-label">
                      {t.editor.lineNumbersLabel}{" "}
                      <span className="gaolda-setting-key">editor.lineNumbers</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.editor.lineNumbersDesc}</p>
                  </div>
                  <select
                    id="gaolda-ed-linenumbers"
                    className="gaolda-select"
                    value={editorSettings["editor.lineNumbers"]}
                    onChange={(e) =>
                      void onChangeEditorSettings({
                        "editor.lineNumbers": e.target
                          .value as EditorSettings["editor.lineNumbers"],
                      })
                    }
                  >
                    <option value="on">on</option>
                    <option value="relative">relative</option>
                    <option value="off">off</option>
                  </select>
                </div>
              )}

              {showCursorStyle && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-ed-cursor" className="gaolda-setting-label">
                      {t.editor.cursorStyleLabel}{" "}
                      <span className="gaolda-setting-key">editor.cursorStyle</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.editor.cursorStyleDesc}</p>
                  </div>
                  <select
                    id="gaolda-ed-cursor"
                    className="gaolda-select"
                    value={editorSettings["editor.cursorStyle"]}
                    onChange={(e) =>
                      void onChangeEditorSettings({
                        "editor.cursorStyle": e.target
                          .value as EditorSettings["editor.cursorStyle"],
                      })
                    }
                  >
                    <option value="line">line</option>
                    <option value="block">block</option>
                    <option value="underline">underline</option>
                  </select>
                </div>
              )}
            </div>
          </div>
        )}

        {showFiles && (
          <div className="gaolda-settings-panel">
            {!isSearching && (
              <header className="gaolda-settings-header">
                <div>
                  <h1 className="gaolda-settings-title">{t.files.title}</h1>
                  <p className="gaolda-settings-subtitle">{t.files.subtitle}</p>
                </div>
              </header>
            )}

            <div className="gaolda-settings-rows">
              {showAutoSave && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <label htmlFor="gaolda-files-autosave" className="gaolda-setting-label">
                      {t.files.autoSaveLabel}{" "}
                      <span className="gaolda-setting-key">files.autoSave</span>
                    </label>
                    <p className="gaolda-setting-desc">{t.files.autoSaveDesc}</p>
                  </div>
                  <select
                    id="gaolda-files-autosave"
                    className="gaolda-select"
                    value={editorSettings["files.autoSave"]}
                    onChange={(e) =>
                      void onChangeEditorSettings({
                        "files.autoSave": e.target.value as EditorSettings["files.autoSave"],
                      })
                    }
                  >
                    <option value="off">off</option>
                    <option value="afterDelay">afterDelay</option>
                    <option value="onFocusChange">onFocusChange</option>
                    <option value="onWindowChange">onWindowChange</option>
                  </select>
                </div>
              )}

              {!isSearching && (
                <>
                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <label htmlFor="gaolda-files-delay" className="gaolda-setting-label">
                        {t.files.autoSaveDelayLabel}{" "}
                        <span className="gaolda-setting-key">files.autoSaveDelay</span>
                      </label>
                      <p className="gaolda-setting-desc">{t.files.autoSaveDelayDesc}</p>
                    </div>
                    <NumericSettingInput
                      id="gaolda-files-delay"
                      min={100}
                      max={60000}
                      step={100}
                      value={editorSettings["files.autoSaveDelay"]}
                      onCommit={(val) => {
                        void onChangeEditorSettings({ "files.autoSaveDelay": val });
                      }}
                    />
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <label htmlFor="gaolda-term-fontsize" className="gaolda-setting-label">
                        {t.files.terminalFontSizeLabel}{" "}
                        <span className="gaolda-setting-key">terminal.integrated.fontSize</span>
                      </label>
                      <p className="gaolda-setting-desc">{t.files.terminalFontSizeDesc}</p>
                    </div>
                    <NumericSettingInput
                      id="gaolda-term-fontsize"
                      min={8}
                      max={32}
                      value={editorSettings["terminal.integrated.fontSize"]}
                      onCommit={(val) => {
                        void onChangeEditorSettings({ "terminal.integrated.fontSize": val });
                      }}
                    />
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <span className="gaolda-setting-label">
                        {t.files.terminalBlinkLabel}{" "}
                        <span className="gaolda-setting-key">
                          terminal.integrated.cursorBlinking
                        </span>
                      </span>
                      <p className="gaolda-setting-desc">{t.files.terminalBlinkDesc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={t.files.terminalBlinkLabel}
                      aria-checked={editorSettings["terminal.integrated.cursorBlinking"]}
                      className={`gaolda-switch-btn ${editorSettings["terminal.integrated.cursorBlinking"] ? "gaolda-switch-btn--on" : ""}`}
                      onClick={() =>
                        void onChangeEditorSettings({
                          "terminal.integrated.cursorBlinking":
                            !editorSettings["terminal.integrated.cursorBlinking"],
                        })
                      }
                    >
                      {editorSettings["terminal.integrated.cursorBlinking"]
                        ? t.editor.enabledText
                        : t.editor.disabledText}
                    </button>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <span className="gaolda-setting-label">
                        {t.files.gitAutoFetchLabel}{" "}
                        <span className="gaolda-setting-key">git.autofetch</span>
                      </span>
                      <p className="gaolda-setting-desc">{t.files.gitAutoFetchDesc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={t.files.gitAutoFetchLabel}
                      aria-checked={editorSettings["git.autofetch"]}
                      className={`gaolda-switch-btn ${editorSettings["git.autofetch"] ? "gaolda-switch-btn--on" : ""}`}
                      onClick={() =>
                        void onChangeEditorSettings({
                          "git.autofetch": !editorSettings["git.autofetch"],
                        })
                      }
                    >
                      {editorSettings["git.autofetch"]
                        ? t.editor.enabledText
                        : t.editor.disabledText}
                    </button>
                  </div>

                  <div className="gaolda-setting-row">
                    <div className="gaolda-setting-meta">
                      <span className="gaolda-setting-label">
                        {t.files.gitConfirmSyncLabel}{" "}
                        <span className="gaolda-setting-key">git.confirmSync</span>
                      </span>
                      <p className="gaolda-setting-desc">{t.files.gitConfirmSyncDesc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={t.files.gitConfirmSyncLabel}
                      aria-checked={editorSettings["git.confirmSync"]}
                      className={`gaolda-switch-btn ${editorSettings["git.confirmSync"] ? "gaolda-switch-btn--on" : ""}`}
                      onClick={() =>
                        void onChangeEditorSettings({
                          "git.confirmSync": !editorSettings["git.confirmSync"],
                        })
                      }
                    >
                      {editorSettings["git.confirmSync"]
                        ? t.editor.enabledText
                        : t.editor.disabledText}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {showModelos && (
          <ModelHubView
            client={client}
            hardware={hardware}
            offlineMode={offlineMode}
            busy={busy}
            {...(initialModelHubTab !== undefined ? { initialTab: initialModelHubTab } : {})}
            onRefreshHardware={onRefreshHardware}
            onOpenPerformance={() => onSelectSection("rendimiento")}
            {...(pickFile !== undefined ? { pickFile } : {})}
            messages={messages}
          />
        )}

        {showAgentes && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.agentes.title}</h1>
                <p className="gaolda-settings-subtitle">{t.agentes.subtitle}</p>
              </div>
              <div className="gaolda-actions">
                {agentStatus.state === "ready" || agentStatus.state === "booting" ? (
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--danger"
                    disabled={busy}
                    onClick={() => void onHibernateAgent()}
                  >
                    {t.agentes.hibernateButton}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary"
                    disabled={busy}
                    onClick={() => void onWakeAgent()}
                  >
                    {t.agentes.wakeButton}
                  </button>
                )}
              </div>
            </header>

            <div className="gaolda-settings-section">
              <h2 className="gaolda-section-heading">{t.agentes.engineHeading}</h2>
              <p className="gaolda-setting-desc">{t.agentes.engineDesc}</p>
              <dl className="gaolda-kv-table">
                <dt>Engine</dt>
                <dd>{t.agentes.engineName}</dd>
                <dt>{t.agentes.statusLabel}</dt>
                <dd>{messages.statusBar.states[agentStatus.state]}</dd>
                <dt>{t.agentes.workspaceLabel}</dt>
                <dd>{agentStatus.workspacePath ?? "—"}</dd>
                <dt>{t.agentes.telemetryLabel}</dt>
                <dd>{t.agentes.telemetryValue}</dd>
              </dl>
            </div>

            <div className="gaolda-settings-section">
              <h2 className="gaolda-section-heading">
                {messages.agents.repositoriesHeading} ({projects.length})
              </h2>
              {projects.length === 0 ? (
                <p className="gaolda-setting-desc">{messages.agents.emptyRepositories}</p>
              ) : (
                <div className="gaolda-settings-rows">
                  {projects.map((project) => (
                    <div key={project.id} className="gaolda-setting-row">
                      <div className="gaolda-setting-meta">
                        <span className="gaolda-setting-label">{project.name}</span>
                        <p className="gaolda-setting-desc gaolda-mono-inline">{project.path}</p>
                      </div>
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--compact gaolda-btn--danger"
                        disabled={busy}
                        onClick={() => void onRemoveProject(project.id)}
                      >
                        {messages.agents.removeRepo}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <WorktreeFleetPanel
              client={client}
              projects={projects}
              activeProjectId={activeProjectId ?? projects[0]?.id ?? null}
              offlineMode={offlineMode}
              {...(onPromotedWorktreeToIde !== undefined
                ? { onPromotedToIde: onPromotedWorktreeToIde }
                : {})}
              messages={messages}
            />
          </div>
        )}

        {showExtensiones && (
          <TrustMcpSkillsView
            client={client}
            projects={projects}
            activeProjectId={activeProjectId ?? projects[0]?.id ?? null}
            pickFile={pickFile}
            messages={messages}
          />
        )}

        {showSpecGraph && (
          <SpecGraphView
            client={client}
            activeProject={projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null}
            onOpenWorktrees={() => onSelectSection("agentes")}
            messages={messages}
          />
        )}

        {showBrowserPreview && (
          <BrowserPreviewPanel client={client} offlineMode={offlineMode} messages={messages} />
        )}

        {showRendimiento && (
          <div className="gaolda-settings-panel">
            <header className="gaolda-settings-header">
              <div>
                <h1 className="gaolda-settings-title">{t.rendimiento.title}</h1>
                <p className="gaolda-settings-subtitle">{t.rendimiento.subtitle}</p>
              </div>
              <div className="gaolda-actions">
                {(ideStatus.state === "ready" || ideStatus.state === "booting") && (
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
                    {messages.ide.hibernateIde}
                  </button>
                )}
                <button
                  type="button"
                  className="gaolda-btn"
                  onClick={() => void onRefreshHardware()}
                  disabled={busy}
                >
                  {t.rendimiento.refreshButton}
                </button>
              </div>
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

        {showPrivacidad && (
          <div className="gaolda-settings-panel">
            {!isSearching && (
              <header className="gaolda-settings-header">
                <div>
                  <h1 className="gaolda-settings-title">{t.privacidad.title}</h1>
                  <p className="gaolda-settings-subtitle">{t.privacidad.subtitle}</p>
                </div>
              </header>
            )}

            <div className="gaolda-settings-rows">
              {showOffline && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {t.privacidad.offlineLabel}{" "}
                      <span className="gaolda-setting-key">gaolda.offlineMode</span>
                    </span>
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
              )}

              {!isSearching && (
                <div className="gaolda-setting-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">{t.privacidad.telemetryLabel}</span>
                    <p className="gaolda-setting-desc">{t.privacidad.telemetryDesc}</p>
                  </div>
                  <span className="gaolda-status-ok">{t.privacidad.telemetryVerified}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {showAbout && (
          <div className="gaolda-settings-panel" data-testid="settings-about-panel">
            {!isSearching && (
              <header className="gaolda-settings-header">
                <div>
                  <h1 className="gaolda-settings-title">{t.about.title}</h1>
                  <p className="gaolda-settings-subtitle">{t.about.subtitle}</p>
                </div>
              </header>
            )}

            {showAboutInfo && !isSearching && (
              <div className="gaolda-settings-section">
                <dl className="gaolda-kv-table">
                  <dt>{t.about.appNameLabel}</dt>
                  <dd>{t.about.appNameValue}</dd>
                  <dt>{t.about.versionLabel}</dt>
                  <dd data-testid="settings-about-version">v{appVersion ?? "0.1.0"}</dd>
                  <dt>{t.about.architectureLabel}</dt>
                  <dd>{t.about.architectureValue}</dd>
                  <dt>{t.about.licenseLabel}</dt>
                  <dd>{t.about.licenseValue}</dd>
                  <dt>{t.about.repositoryLabel}</dt>
                  <dd>github.com/jjho05/gaolda-ide</dd>
                </dl>
              </div>
            )}

            <div className="gaolda-settings-rows">
              {showUpdates && (
                <div className="gaolda-setting-row" data-testid="settings-updates-row">
                  <div className="gaolda-setting-meta">
                    <span className="gaolda-setting-label">
                      {t.about.updatesHeading}{" "}
                      <span className="gaolda-setting-key">gaolda.updates</span>
                    </span>
                    <p className="gaolda-setting-desc">{t.about.updatesDesc}</p>
                    <div className="gaolda-actions">
                      {appVersion && (
                        <span className="gaolda-badge" data-testid="settings-updates-version">
                          {t.about.updatesVersionPrefix}: v{appVersion}
                        </span>
                      )}
                      {!updaterSupported && (
                        <span className="gaolda-badge" data-testid="settings-updates-unsupported">
                          {t.about.updatesDesktopOnly}
                        </span>
                      )}
                      {updaterSupported && offlineMode && (
                        <span className="gaolda-badge" data-testid="settings-updates-offline-badge">
                          {t.about.updatesOfflineBlocked}
                        </span>
                      )}
                      {updateState === "upToDate" && (
                        <span
                          className="gaolda-badge gaolda-badge--ok"
                          data-testid="settings-updates-uptodate"
                        >
                          {t.about.updatesUpToDate}
                        </span>
                      )}
                      {updateState === "available" && availableUpdate && (
                        <span
                          className="gaolda-badge gaolda-badge--ok"
                          data-testid="settings-updates-available"
                        >
                          {t.about.updatesAvailablePrefix}: v{availableUpdate.version}
                        </span>
                      )}
                      {updateState === "readyRestart" && (
                        <span
                          className="gaolda-badge gaolda-badge--ok"
                          data-testid="settings-updates-ready"
                        >
                          {t.about.updatesReadyRestart}
                        </span>
                      )}
                    </div>
                    {updateState === "noRelease" && updateError && (
                      <output
                        className="gaolda-banner-warn"
                        style={{ display: "block" }}
                        data-testid="settings-updates-no-release"
                      >
                        {updateError}
                      </output>
                    )}
                    {updateState === "error" && updateError && (
                      <p
                        className="gaolda-banner-error"
                        role="alert"
                        data-testid="settings-updates-error"
                      >
                        {updateError}
                      </p>
                    )}
                  </div>
                  <div className="gaolda-actions">
                    {updaterSupported && updateState === "readyRestart" ? (
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--primary"
                        data-testid="settings-updates-relaunch-btn"
                        onClick={() => void handleRelaunchApp()}
                      >
                        {t.about.updatesRelaunchBtn}
                      </button>
                    ) : updaterSupported ? (
                      <>
                        {(updateState === "available" || updateState === "installing") &&
                          availableUpdate && (
                            <button
                              type="button"
                              className="gaolda-btn gaolda-btn--primary"
                              data-testid="settings-updates-install-btn"
                              disabled={offlineMode || updateState === "installing"}
                              onClick={() => void handleInstallUpdate()}
                            >
                              {updateState === "installing"
                                ? updateProgressPercent !== null
                                  ? `${t.about.updatesInstallingBtn} (${updateProgressPercent}%)`
                                  : t.about.updatesInstallingBtn
                                : t.about.updatesInstallBtn}
                            </button>
                          )}
                        <button
                          type="button"
                          className={
                            updateState === "available" || updateState === "installing"
                              ? "gaolda-btn"
                              : "gaolda-btn gaolda-btn--primary"
                          }
                          data-testid="settings-updates-check-btn"
                          disabled={
                            offlineMode ||
                            updateState === "checking" ||
                            updateState === "installing"
                          }
                          onClick={() => void handleCheckForUpdates()}
                        >
                          {updateState === "checking"
                            ? t.about.updatesCheckingBtn
                            : t.about.updatesCheckBtn}
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {!hasAnySearchMatch && (
          <div className="gaolda-settings-empty" data-testid="settings-search-empty">
            <p className="gaolda-setting-desc">{t.searchNoResults}</p>
          </div>
        )}
      </div>
    </section>
  );
}
