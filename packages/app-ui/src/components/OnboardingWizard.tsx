import type {
  DetectedExternalEditor,
  ExternalEditorId,
  Locale,
  OnboardingImportResult,
  ResourceProfile,
  StartupMode,
  ThemeId,
} from "@gaolda/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import type { DaemonClient, HardwareSnapshot } from "../services/daemonClient.js";
import { CamaraAbiertaMark } from "./CamaraAbiertaMark.js";

export interface OnboardingWizardProps {
  open: boolean;
  client: DaemonClient;
  locale: Locale;
  theme: ThemeId;
  startupMode: StartupMode;
  offlineMode: boolean;
  hardware: HardwareSnapshot | null;
  onChangeLocale: (locale: Locale) => Promise<void>;
  onChangeTheme: (theme: ThemeId) => Promise<void>;
  onChangeStartupMode: (mode: StartupMode) => Promise<void>;
  onChangeOfflineMode: (offline: boolean) => Promise<void>;
  onSelectProfile: (profile: ResourceProfile) => Promise<void>;
  onRegisterProject: (path: string) => Promise<boolean>;
  onComplete: () => Promise<void>;
  pickFolder?: () => Promise<string | null>;
  messages: Messages;
}

type StepIndex = 0 | 1 | 2 | 3;

interface DetectedEngineChip {
  id: string;
  label: string;
  detail: string;
}

export function OnboardingWizard({
  open,
  client,
  locale,
  theme,
  startupMode,
  offlineMode,
  hardware,
  onChangeLocale,
  onChangeTheme,
  onChangeStartupMode,
  onChangeOfflineMode,
  onSelectProfile,
  onRegisterProject,
  onComplete,
  pickFolder,
  messages,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<StepIndex>(0);
  const [scanningEditors, setScanningEditors] = useState(false);
  const [editors, setEditors] = useState<DetectedExternalEditor[]>([]);
  const [selectedEditorId, setSelectedEditorId] = useState<ExternalEditorId | null>(null);
  const [importSettings, setImportSettings] = useState(true);
  const [importKeybindings, setImportKeybindings] = useState(true);
  const [importExtensions, setImportExtensions] = useState(true);
  const [importMcpServers, setImportMcpServers] = useState(true);
  const [importSkills, setImportSkills] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<OnboardingImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [engineChips, setEngineChips] = useState<DetectedEngineChip[]>([]);
  const [finishing, setFinishing] = useState(false);

  const t = messages.onboarding;

  const scanEditors = useCallback(async () => {
    setScanningEditors(true);
    setImportError(null);
    try {
      const res = (await client.call("onboarding.discover", {})) as {
        editors?: DetectedExternalEditor[];
      };
      const found = Array.isArray(res?.editors) ? res.editors : [];
      setEditors(found);
      const firstDetected = found.find((e) => e.detected);
      setSelectedEditorId((curr) => curr ?? firstDetected?.id ?? null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanningEditors(false);
    }
  }, [client]);

  const scanEngines = useCallback(async () => {
    const chips: DetectedEngineChip[] = [];
    const [provRes, cliRes] = await Promise.allSettled([
      client.call("providers.discover", {}),
      client.call("clis.discover", {}),
    ]);
    if (provRes.status === "fulfilled" && Array.isArray(provRes.value)) {
      for (const item of provRes.value as Array<{
        provider?: string;
        reachable?: boolean;
        models?: unknown[];
      }>) {
        if (item.reachable && item.provider) {
          const count = Array.isArray(item.models) ? item.models.length : 0;
          chips.push({
            id: `prov-${item.provider}`,
            label: item.provider === "ollama" ? "Ollama" : "LM Studio",
            detail: `${count} models`,
          });
        }
      }
    }
    if (cliRes.status === "fulfilled" && Array.isArray(cliRes.value)) {
      for (const item of cliRes.value as Array<{
        id?: string;
        displayName?: string;
        installed?: boolean;
      }>) {
        if (item.installed && item.id) {
          chips.push({
            id: `cli-${item.id}`,
            label: item.displayName ?? item.id,
            detail: "CLI",
          });
        }
      }
    }
    setEngineChips(chips);
  }, [client]);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        setStep(0);
        setImportResult(null);
        setImportError(null);
      }
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      void scanEditors();
      void scanEngines();
    }
  }, [open, scanEditors, scanEngines]);

  if (!open) {
    return null;
  }

  const selectedEditor = editors.find((e) => e.id === selectedEditorId) ?? null;

  async function handleRunImport(): Promise<void> {
    if (!selectedEditor || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const res = (await client.call("onboarding.import", {
        editorId: selectedEditor.id,
        importSettings,
        importKeybindings,
        importExtensions,
        importMcpServers,
        importSkills,
      })) as OnboardingImportResult;
      setImportResult(res);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  }

  async function handleOpenFirstFolder(): Promise<void> {
    if (finishing) return;
    setFinishing(true);
    try {
      if (pickFolder) {
        const picked = await pickFolder();
        if (picked && picked.trim().length > 0) {
          await onRegisterProject(picked.trim());
        }
      }
      await onComplete();
    } finally {
      setFinishing(false);
    }
  }

  async function handleFinish(): Promise<void> {
    if (finishing) return;
    setFinishing(true);
    try {
      await onComplete();
    } finally {
      setFinishing(false);
    }
  }

  const stepLabels = [t.steps.welcome, t.steps.import, t.steps.hardware, t.steps.ready];
  const ramGb = hardware ? Math.max(1, Math.round(hardware.totalRamMb / 1024)) : null;

  return (
    <dialog
      open
      className="gaolda-onboarding-backdrop"
      aria-modal="true"
      aria-label={t.dialogLabel}
    >
      <div className="gaolda-onboarding-card">
        <header className="gaolda-onboarding-header">
          <div className="gaolda-onboarding-brand">
            <CamaraAbiertaMark theme={theme} size={22} />
            <strong>Gaolda IDE</strong>
          </div>
          <ol className="gaolda-onboarding-stepper" aria-label={t.dialogLabel}>
            {stepLabels.map((label, idx) => (
              <li
                key={label}
                className={`gaolda-onboarding-step ${idx === step ? "gaolda-onboarding-step--active" : idx < step ? "gaolda-onboarding-step--done" : ""}`}
              >
                <button
                  type="button"
                  className="gaolda-onboarding-step-btn"
                  onClick={() => setStep(idx as StepIndex)}
                >
                  <span className="gaolda-onboarding-step-num">{idx + 1}</span>
                  <span>{label}</span>
                </button>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="gaolda-btn-ghost"
            onClick={() => void handleFinish()}
            disabled={finishing}
          >
            {t.skipAll}
          </button>
        </header>

        <div className="gaolda-onboarding-body">
          {step === 0 && (
            <div className="gaolda-onboarding-pane">
              <div className="gaolda-onboarding-hero">
                <CamaraAbiertaMark theme={theme} size={44} />
                <h1 className="gaolda-onboarding-title">{t.welcomeTitle}</h1>
                <p className="gaolda-setting-desc">{t.welcomeSubtitle}</p>
              </div>

              <div className="gaolda-onboarding-grid">
                <div className="gaolda-onboarding-group">
                  <span className="gaolda-pane-heading">{t.languageLabel}</span>
                  <div className="gaolda-segmented-row">
                    <button
                      type="button"
                      className={`gaolda-btn ${locale === "es" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeLocale("es")}
                    >
                      Español
                    </button>
                    <button
                      type="button"
                      className={`gaolda-btn ${locale === "en" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeLocale("en")}
                    >
                      English
                    </button>
                  </div>
                </div>

                <div className="gaolda-onboarding-group">
                  <span className="gaolda-pane-heading">{t.themeLabel}</span>
                  <div className="gaolda-segmented-row">
                    <button
                      type="button"
                      className={`gaolda-btn ${theme === "gaolda-dark" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeTheme("gaolda-dark")}
                    >
                      {t.darkTheme}
                    </button>
                    <button
                      type="button"
                      className={`gaolda-btn ${theme === "gaolda-light" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeTheme("gaolda-light")}
                    >
                      {t.lightTheme}
                    </button>
                  </div>
                </div>

                <div className="gaolda-onboarding-group">
                  <span className="gaolda-pane-heading">{t.startupModeLabel}</span>
                  <div className="gaolda-segmented-row">
                    <button
                      type="button"
                      className={`gaolda-btn ${startupMode === "ide" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeStartupMode("ide")}
                    >
                      {t.startupIde}
                    </button>
                    <button
                      type="button"
                      className={`gaolda-btn ${startupMode === "app" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeStartupMode("app")}
                    >
                      {t.startupAgents}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="gaolda-onboarding-pane">
              <h2 className="gaolda-section-heading">{t.importTitle}</h2>
              <p className="gaolda-setting-desc">{t.importSubtitle}</p>

              {scanningEditors ? (
                <p className="gaolda-setting-desc">{t.scanningEditors}</p>
              ) : editors.some((e) => e.detected) ? (
                <>
                  <div className="gaolda-onboarding-editors">
                    {editors.map((editor) => {
                      const active = selectedEditorId === editor.id;
                      return (
                        <button
                          key={editor.id}
                          type="button"
                          className={`gaolda-onboarding-editor-card ${active ? "gaolda-onboarding-editor-card--active" : ""}`}
                          disabled={!editor.detected}
                          onClick={() => {
                            setSelectedEditorId(editor.id);
                            setImportResult(null);
                          }}
                        >
                          <div className="gaolda-onboarding-editor-top">
                            <strong>{editor.label}</strong>
                            <span
                              className={`gaolda-badge ${editor.detected ? "gaolda-badge--ready" : ""}`}
                            >
                              {editor.detected ? t.detectedBadge : t.notInstalledBadge}
                            </span>
                          </div>
                          {editor.detected && (
                            <span className="gaolda-onboarding-editor-meta">
                              {editor.settingsCount} cfg · {editor.keybindingsCount} keys ·{" "}
                              {editor.extensionsCount} ext · {editor.mcpServersCount} MCP ·{" "}
                              {editor.skillsCount} skills
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {selectedEditor && (
                    <div className="gaolda-onboarding-checklist">
                      <label className="gaolda-checkbox-row">
                        <input
                          type="checkbox"
                          checked={importSettings}
                          onChange={(e) => setImportSettings(e.target.checked)}
                        />
                        <span>
                          {t.optionSettings} ({selectedEditor.settingsCount})
                        </span>
                      </label>
                      <label className="gaolda-checkbox-row">
                        <input
                          type="checkbox"
                          checked={importKeybindings}
                          onChange={(e) => setImportKeybindings(e.target.checked)}
                        />
                        <span>
                          {t.optionKeybindings} ({selectedEditor.keybindingsCount})
                        </span>
                      </label>
                      <label className="gaolda-checkbox-row">
                        <input
                          type="checkbox"
                          checked={importExtensions}
                          onChange={(e) => setImportExtensions(e.target.checked)}
                        />
                        <span>
                          {t.optionExtensions} ({selectedEditor.extensionsCount})
                        </span>
                      </label>
                      <label className="gaolda-checkbox-row">
                        <input
                          type="checkbox"
                          checked={importMcpServers}
                          onChange={(e) => setImportMcpServers(e.target.checked)}
                        />
                        <span>
                          {t.optionMcp} ({selectedEditor.mcpServersCount})
                        </span>
                      </label>
                      <label className="gaolda-checkbox-row">
                        <input
                          type="checkbox"
                          checked={importSkills}
                          onChange={(e) => setImportSkills(e.target.checked)}
                        />
                        <span>
                          {t.optionSkills} ({selectedEditor.skillsCount})
                        </span>
                      </label>

                      <div className="gaolda-actions">
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--primary"
                          onClick={() => void handleRunImport()}
                          disabled={importing}
                        >
                          {importing ? t.importingBtn : t.importSelectedBtn}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="gaolda-setting-desc">{t.noEditorsDetected}</p>
              )}

              {importError && (
                <div className="gaolda-banner-error" role="alert">
                  {importError}
                </div>
              )}

              {importResult && (
                <output className="gaolda-onboarding-result">
                  <strong>{t.importSuccessPrefix}</strong> {importResult.settingsImported} cfg ·{" "}
                  {importResult.keybindingsImported} keys · {importResult.extensionsImported} ext ·{" "}
                  {importResult.mcpServersImported} MCP · {importResult.skillsImported} skills
                </output>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="gaolda-onboarding-pane">
              <h2 className="gaolda-section-heading">{t.hardwareTitle}</h2>
              <p className="gaolda-setting-desc">{t.hardwareSubtitle}</p>

              {hardware && (
                <div className="gaolda-onboarding-group">
                  <span className="gaolda-pane-heading">
                    {ramGb} GB RAM · {hardware.gpuBackend} · {hardware.cpuCores} CPU
                  </span>
                  <div className="gaolda-segmented-row">
                    {(["eco", "balanced", "performance"] as const).map((profile) => (
                      <button
                        key={profile}
                        type="button"
                        className={`gaolda-btn ${hardware.activeProfile === profile ? "gaolda-btn--primary" : ""}`}
                        onClick={() => void onSelectProfile(profile)}
                      >
                        {messages.agents.profiles[profile]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="gaolda-onboarding-group">
                <label className="gaolda-checkbox-row">
                  <input
                    type="checkbox"
                    checked={offlineMode}
                    onChange={(e) => void onChangeOfflineMode(e.target.checked)}
                  />
                  <span>
                    <strong>{t.offlineTitle}</strong> — {t.offlineDesc}
                  </span>
                </label>
              </div>

              <div className="gaolda-onboarding-group">
                <span className="gaolda-pane-heading">{t.detectedEnginesHeading}</span>
                {engineChips.length > 0 ? (
                  <div className="gaolda-onboarding-chips">
                    {engineChips.map((chip) => (
                      <span key={chip.id} className="gaolda-badge gaolda-badge--ready">
                        {chip.label} ({chip.detail})
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="gaolda-setting-desc">{t.noEnginesDetected}</p>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="gaolda-onboarding-pane gaolda-onboarding-pane--center">
              <CamaraAbiertaMark theme={theme} size={48} />
              <h2 className="gaolda-onboarding-title">{t.readyTitle}</h2>
              <p className="gaolda-setting-desc">{t.readySubtitle}</p>

              <div className="gaolda-actions">
                {pickFolder && (
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary"
                    onClick={() => void handleOpenFirstFolder()}
                    disabled={finishing}
                  >
                    {t.openFirstFolderBtn}
                  </button>
                )}
                <button
                  type="button"
                  className={`gaolda-btn ${pickFolder ? "" : "gaolda-btn--primary"}`}
                  onClick={() => void handleFinish()}
                  disabled={finishing}
                >
                  {t.enterWorkbenchBtn}
                </button>
              </div>
            </div>
          )}
        </div>

        <footer className="gaolda-onboarding-footer">
          <button
            type="button"
            className="gaolda-btn"
            onClick={() => setStep((prev) => (prev > 0 ? ((prev - 1) as StepIndex) : prev))}
            disabled={step === 0 || finishing}
          >
            {t.backBtn}
          </button>
          {step < 3 ? (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              onClick={() => setStep((prev) => (prev + 1) as StepIndex)}
              disabled={finishing}
            >
              {t.nextBtn}
            </button>
          ) : (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              onClick={() => void handleFinish()}
              disabled={finishing}
            >
              {t.enterWorkbenchBtn}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
}
