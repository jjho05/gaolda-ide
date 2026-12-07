import type {
  CatalogModelEntry,
  DetectedExternalEditor,
  DownloadProgressEvent,
  ExternalEditorId,
  Locale,
  OnboardingImportResult,
  ResourceProfile,
  RuntimeCatalogEntry,
  StartupMode,
  ThemeId,
} from "@gaolda/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  onOpenCloudSetup?: () => Promise<void>;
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

export function pickRecommendedLocalModel(
  catalog: readonly CatalogModelEntry[],
  profile: ResourceProfile,
): CatalogModelEntry | null {
  if (catalog.length === 0) return null;
  const sorted = [...catalog].sort((a, b) => a.sizeBytes - b.sizeBytes);
  const matching = sorted.filter((entry) => entry.minProfile === profile);
  if (matching.length > 0) {
    // Always pick the lightest safe entry for Eco (e.g. 1.5B on 8 GB RAM) and the primary balanced/performance entry otherwise.
    return matching[0] ?? null;
  }
  if (profile === "eco") return sorted[0] ?? null;
  if (profile === "balanced") return sorted[Math.min(2, sorted.length - 1)] ?? sorted[0] ?? null;
  return sorted[sorted.length - 1] ?? null;
}

function formatGigabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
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
  onOpenCloudSetup,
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
  const [hasAiProvider, setHasAiProvider] = useState<boolean>(false);
  const [catalogModels, setCatalogModels] = useState<CatalogModelEntry[]>([]);
  const [oneClickPhase, setOneClickPhase] = useState<
    "idle" | "runtime" | "model" | "loading" | "done"
  >("idle");
  const [oneClickPercent, setOneClickPercent] = useState<number | null>(null);
  const [oneClickDownloadId, setOneClickDownloadId] = useState<string | null>(null);
  const [oneClickError, setOneClickError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const activeDownloadIdRef = useRef<string | null>(null);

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
    let aiDetected = false;
    const [provRes, cliRes, localModelsRes, cloudRes, catalogRes] = await Promise.allSettled([
      client.call("providers.discover", {}),
      client.call("clis.discover", {}),
      client.call("models.list", {}),
      client.call("providers.list", {}),
      client.call("models.catalog", {}),
    ]);
    if (localModelsRes.status === "fulfilled" && Array.isArray(localModelsRes.value)) {
      const locals = localModelsRes.value as Array<{ id?: string; name?: string }>;
      if (locals.length > 0) {
        aiDetected = true;
        chips.push({
          id: "local-gguf",
          label: "Local GGUF",
          detail: `${locals.length} ${locals.length === 1 ? "model" : "models"}`,
        });
      }
    }
    if (provRes.status === "fulfilled" && Array.isArray(provRes.value)) {
      for (const item of provRes.value as Array<{
        id?: string;
        kind?: string;
        provider?: string;
        reachable?: boolean;
        models?: unknown[];
      }>) {
        const providerKind = item.kind ?? item.provider;
        if (item.reachable && providerKind) {
          const count = Array.isArray(item.models) ? item.models.length : 0;
          if (count > 0) {
            aiDetected = true;
          }
          chips.push({
            id: `prov-${item.id ?? providerKind}`,
            label: providerKind === "ollama" ? "Ollama" : "LM Studio",
            detail: `${count} models`,
          });
        }
      }
    }
    if (cloudRes.status === "fulfilled" && Array.isArray(cloudRes.value)) {
      for (const item of cloudRes.value as Array<{
        id?: string;
        displayName?: string;
        enabled?: boolean;
        hasApiKey?: boolean;
      }>) {
        if (item.enabled && item.hasApiKey && item.id) {
          aiDetected = true;
          chips.push({
            id: `cloud-${item.id}`,
            label: item.displayName ?? item.id,
            detail: "Cloud",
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
    if (catalogRes.status === "fulfilled" && Array.isArray(catalogRes.value)) {
      setCatalogModels(catalogRes.value as CatalogModelEntry[]);
    }
    setHasAiProvider(aiDetected);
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
        setOneClickPhase("idle");
        setOneClickPercent(null);
        setOneClickDownloadId(null);
        setOneClickError(null);
        activeDownloadIdRef.current = null;
      }
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      void scanEditors();
      void scanEngines();
    }
  }, [open, scanEditors, scanEngines]);

  useEffect(() => {
    if (!open) return;
    const unsubscribe = client.onEvent((event) => {
      if (event.method !== "models.downloadProgress") return;
      const evt = event.params as Partial<DownloadProgressEvent> | null;
      if (!evt || typeof evt.downloadId !== "string") return;
      if (evt.downloadId !== activeDownloadIdRef.current) return;
      if (typeof evt.percent === "number") {
        setOneClickPercent(Math.max(0, Math.min(100, Math.round(evt.percent))));
      }
    });
    return unsubscribe;
  }, [client, open]);

  const recommendedModel = useMemo(
    () => pickRecommendedLocalModel(catalogModels, hardware?.activeProfile ?? "eco"),
    [catalogModels, hardware?.activeProfile],
  );

  if (!open) {
    return null;
  }

  async function handleOneClickLocalAi(): Promise<void> {
    if (
      offlineMode ||
      oneClickPhase === "runtime" ||
      oneClickPhase === "model" ||
      oneClickPhase === "loading"
    ) {
      return;
    }
    setOneClickError(null);
    setOneClickPercent(null);
    try {
      const rtStatus = (await client.call("models.runtimeStatus", {})) as {
        installed?: boolean;
      };
      if (!rtStatus?.installed) {
        setOneClickPhase("runtime");
        const rtCatalog = (await client.call("models.runtimeCatalog", {})) as RuntimeCatalogEntry[];
        const recRt =
          Array.isArray(rtCatalog) && rtCatalog.length > 0
            ? (rtCatalog.find((e) => e.recommended) ?? rtCatalog[0])
            : undefined;
        if (!recRt) {
          throw new Error("No verified llama-server runtime available for this platform.");
        }
        const rtDownloadId = `onb-rt-${Date.now()}`;
        activeDownloadIdRef.current = rtDownloadId;
        setOneClickDownloadId(rtDownloadId);
        await client.call("models.installRuntime", {
          url: recRt.downloadUrl,
          expectedSha256: recRt.sha256,
          backend: recRt.backend,
          version: recRt.version,
          fileName: recRt.fileName,
          downloadId: rtDownloadId,
        });
      }

      const targetModel =
        recommendedModel ??
        pickRecommendedLocalModel(
          ((await client.call("models.catalog", {})) as CatalogModelEntry[]) ?? [],
          hardware?.activeProfile ?? "eco",
        );
      if (!targetModel) {
        throw new Error("No curated local model found in catalog.");
      }

      setOneClickPhase("model");
      setOneClickPercent(0);
      const modelDownloadId = `onb-model-${Date.now()}`;
      activeDownloadIdRef.current = modelDownloadId;
      setOneClickDownloadId(modelDownloadId);
      const downloaded = (await client.call("models.download", {
        catalogId: targetModel.id,
        fileName: targetModel.fileName,
        source: "catalog",
        downloadId: modelDownloadId,
      })) as { id?: string };

      setOneClickPhase("loading");
      activeDownloadIdRef.current = null;
      setOneClickDownloadId(null);
      setOneClickPercent(100);
      await client.call("models.load", {
        id: downloaded?.id ?? targetModel.id,
      });

      setOneClickPhase("done");
      setHasAiProvider(true);
      await scanEngines();
    } catch (err) {
      activeDownloadIdRef.current = null;
      setOneClickDownloadId(null);
      setOneClickPhase("idle");
      setOneClickPercent(null);
      setOneClickError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCancelOneClick(): Promise<void> {
    const dlId = activeDownloadIdRef.current ?? oneClickDownloadId;
    if (!dlId) return;
    try {
      await client.call("models.cancelDownload", { downloadId: dlId });
    } catch {
      // Ignore cancel race
    } finally {
      activeDownloadIdRef.current = null;
      setOneClickDownloadId(null);
      setOneClickPhase("idle");
      setOneClickPercent(null);
    }
  }

  const selectedEditor = editors.find((e) => e.id === selectedEditorId) ?? null;
  const hasAnyImportSelection =
    importSettings || importKeybindings || importExtensions || importMcpServers || importSkills;
  const hasPendingImport =
    step === 1 && selectedEditor !== null && importResult === null && hasAnyImportSelection;

  async function handleRunImport(): Promise<boolean> {
    if (!selectedEditor || importing) return false;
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
      return true;
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setImporting(false);
    }
  }

  async function handleNextStep(): Promise<void> {
    if (finishing || importing) return;
    if (hasPendingImport) {
      const ok = await handleRunImport();
      if (!ok) return;
    }
    setStep((prev) => (prev < 3 ? ((prev + 1) as StepIndex) : prev));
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
                      className={`gaolda-btn ${startupMode === "ide-only" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeStartupMode("ide-only")}
                    >
                      {t.startupIdeOnly}
                    </button>
                    <button
                      type="button"
                      className={`gaolda-btn ${startupMode === "app" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeStartupMode("app")}
                    >
                      {t.startupAgents}
                    </button>
                    <button
                      type="button"
                      className={`gaolda-btn ${startupMode === "remember" ? "gaolda-btn--primary" : ""}`}
                      onClick={() => void onChangeStartupMode("remember")}
                    >
                      {t.startupRemember}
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
                  {importResult.warnings.length > 0 && (
                    <div className="gaolda-setting-desc" style={{ marginTop: 6 }}>
                      {importResult.warnings.slice(0, 3).join(" ")}
                    </div>
                  )}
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

              {!hasAiProvider && (
                <div
                  className="gaolda-onboarding-group gaolda-zero-config-card"
                  data-testid="onboarding-zero-config-card"
                >
                  <div className="gaolda-zero-config-head">
                    <strong>{t.zeroConfigTitle}</strong>
                    {recommendedModel && (
                      <span className="gaolda-badge gaolda-badge--ok">
                        {t.zeroConfigRecommendedBadge}: {recommendedModel.name} (
                        {formatGigabytes(recommendedModel.sizeBytes)})
                      </span>
                    )}
                  </div>
                  <p className="gaolda-setting-desc">
                    {offlineMode ? t.zeroConfigOfflineHint : t.zeroConfigSubtitle}
                  </p>

                  {oneClickPhase !== "idle" && oneClickPhase !== "done" && (
                    <output className="gaolda-zero-config-progress">
                      <span>
                        {oneClickPhase === "runtime"
                          ? t.zeroConfigInstallingRuntime
                          : oneClickPhase === "model"
                            ? t.zeroConfigDownloadingModel
                            : t.zeroConfigLoadingModel}
                        {oneClickPercent !== null ? ` (${oneClickPercent}%)` : ""}
                      </span>
                      <div className="gaolda-progress-track">
                        <div
                          className="gaolda-progress-fill"
                          style={{ width: `${oneClickPercent ?? 15}%` }}
                        />
                      </div>
                    </output>
                  )}

                  {oneClickError && (
                    <div className="gaolda-banner-error" role="alert">
                      {oneClickError}
                    </div>
                  )}

                  <div className="gaolda-actions">
                    {oneClickPhase === "runtime" ||
                    oneClickPhase === "model" ||
                    oneClickPhase === "loading" ? (
                      oneClickDownloadId && (
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--danger"
                          onClick={() => void handleCancelOneClick()}
                        >
                          {t.zeroConfigCancelBtn}
                        </button>
                      )
                    ) : (
                      <>
                        <button
                          type="button"
                          className="gaolda-btn gaolda-btn--primary"
                          disabled={offlineMode}
                          onClick={() => void handleOneClickLocalAi()}
                        >
                          {t.zeroConfigInstallBtn}
                        </button>
                        {onOpenCloudSetup && (
                          <button
                            type="button"
                            className="gaolda-btn"
                            disabled={finishing}
                            onClick={() => void onOpenCloudSetup()}
                          >
                            {t.zeroConfigCloudBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          className="gaolda-btn-ghost"
                          onClick={() => {
                            void onChangeStartupMode("ide-only");
                            setStep(3);
                          }}
                        >
                          {t.zeroConfigEditorOnlyBtn}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {oneClickPhase === "done" && (
                <output className="gaolda-onboarding-result">{t.zeroConfigReadyNotice}</output>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="gaolda-onboarding-pane gaolda-onboarding-pane--center">
              <CamaraAbiertaMark theme={theme} size={48} />
              <h2 className="gaolda-onboarding-title">{t.readyTitle}</h2>
              <p className="gaolda-setting-desc">{t.readySubtitle}</p>

              {pickFolder && (
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary"
                    onClick={() => void handleOpenFirstFolder()}
                    disabled={finishing}
                  >
                    {t.openFirstFolderBtn}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="gaolda-onboarding-footer">
          <button
            type="button"
            className="gaolda-btn"
            onClick={() => setStep((prev) => (prev > 0 ? ((prev - 1) as StepIndex) : prev))}
            disabled={step === 0 || finishing || importing}
          >
            {t.backBtn}
          </button>
          {step < 3 ? (
            <div className="gaolda-actions">
              {hasPendingImport && (
                <button
                  type="button"
                  className="gaolda-btn-ghost"
                  onClick={() => setStep(2)}
                  disabled={finishing || importing}
                >
                  {t.skipImportBtn}
                </button>
              )}
              <button
                type="button"
                className="gaolda-btn gaolda-btn--primary"
                onClick={() => void handleNextStep()}
                disabled={finishing || importing}
              >
                {importing ? t.importingBtn : hasPendingImport ? t.importAndContinueBtn : t.nextBtn}
              </button>
            </div>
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
