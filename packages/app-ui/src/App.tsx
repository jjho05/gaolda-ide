import type { Locale, StartupMode, ThemeId, UiPreferencesPatch } from "@gaolda/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityBar } from "./components/ActivityBar.js";
import { LazyIdeFrame } from "./components/LazyIdeFrame.js";
import { ModeAppView } from "./components/ModeAppView.js";
import { type SettingsSection, SettingsView } from "./components/SettingsView.js";
import { StatusBar } from "./components/StatusBar.js";
import { TopBar, type WorkbenchMode } from "./components/TopBar.js";
import { getMessages } from "./i18n/messages.js";
import {
  type DaemonClient,
  type HardwareSnapshot,
  type IdeHostStatus,
  type Project,
  type ResourceProfile,
  createDaemonClient,
  isTauriRuntime,
  pickNativeFolder,
} from "./services/daemonClient.js";

export interface AppProps {
  client?: DaemonClient;
  pickFolder?: () => Promise<string | null>;
  initialTheme?: ThemeId;
  initialMode?: WorkbenchMode;
  initialLocale?: Locale;
}

const HIBERNATED_STATUS: IdeHostStatus = {
  state: "hibernated",
  url: null,
  workspacePath: null,
  pid: null,
};

function normalizeIdeStatus(raw: unknown): IdeHostStatus {
  if (typeof raw !== "object" || raw === null) {
    return HIBERNATED_STATUS;
  }
  const obj = raw as Record<string, unknown>;
  const state =
    obj.state === "booting" ||
    obj.state === "ready" ||
    obj.state === "stopping" ||
    obj.state === "hibernated"
      ? obj.state
      : "hibernated";
  const url = typeof obj.url === "string" ? obj.url : null;
  const workspacePath = typeof obj.workspacePath === "string" ? obj.workspacePath : null;
  const pid = typeof obj.pid === "number" ? obj.pid : null;
  return { state, url, workspacePath, pid };
}

function isHardwareSnapshot(raw: unknown): raw is HardwareSnapshot {
  return (
    typeof raw === "object" &&
    raw !== null &&
    "totalRamMb" in raw &&
    "activeProfile" in raw &&
    "ramCapsMb" in raw
  );
}

function isProject(raw: unknown): raw is Project {
  return typeof raw === "object" && raw !== null && "id" in raw && "path" in raw;
}

function isProjectList(raw: unknown): raw is Project[] {
  return Array.isArray(raw) && raw.every(isProject);
}

function parsePartialUiPreferences(raw: unknown): UiPreferencesPatch {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const patch: UiPreferencesPatch = {};
  if (obj.locale === "es" || obj.locale === "en") {
    patch.locale = obj.locale;
  }
  if (obj.theme === "gaolda-dark" || obj.theme === "gaolda-light") {
    patch.theme = obj.theme;
  }
  if (obj.startupMode === "ide" || obj.startupMode === "app") {
    patch.startupMode = obj.startupMode;
  }
  if (typeof obj.offlineMode === "boolean") {
    patch.offlineMode = obj.offlineMode;
  }
  return patch;
}

export function App({
  client: injectedClient,
  pickFolder,
  initialTheme,
  initialMode,
  initialLocale,
}: AppProps) {
  const client = useMemo(() => injectedClient ?? createDaemonClient(), [injectedClient]);
  const effectivePickFolder = useMemo(() => {
    if (pickFolder) {
      return pickFolder;
    }
    return isTauriRuntime() ? pickNativeFolder : undefined;
  }, [pickFolder]);

  const [locale, setLocale] = useState<Locale>(initialLocale ?? "es");
  const [theme, setTheme] = useState<ThemeId>(initialTheme ?? "gaolda-dark");
  const [startupMode, setStartupMode] = useState<StartupMode>(initialMode ?? "ide");
  const [offlineMode, setOfflineMode] = useState<boolean>(false);

  const [mode, setMode] = useState<WorkbenchMode>(initialMode ?? "ide");
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(true);

  const [hardware, setHardware] = useState<HardwareSnapshot | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [ideStatus, setIdeStatus] = useState<IdeHostStatus>(HIBERNATED_STATUS);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const ideMutationSeqRef = useRef(0);
  const settingsSeqRef = useRef(0);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const userModifiedPrefsRef = useRef({
    locale: false,
    theme: false,
    startupMode: false,
    offlineMode: false,
    mode: false,
  });

  const pinnedPropsRef = useRef({
    hasInitialLocale: initialLocale !== undefined,
    hasInitialTheme: initialTheme !== undefined,
    hasInitialMode: initialMode !== undefined,
  });

  const messages = useMemo(() => getMessages(locale), [locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    let active = true;

    async function hydrate(): Promise<void> {
      const hydrateSeq = ideMutationSeqRef.current;
      const [hwRes, projRes, ideRes, settingsRes] = await Promise.allSettled([
        client.call("hardware.snapshot", {}),
        client.call("projects.list", {}),
        client.call("ide.status", {}),
        client.call("settings.get", {}),
      ]);

      if (!active) return;

      if (settingsRes.status === "fulfilled") {
        const prefs = parsePartialUiPreferences(settingsRes.value);
        if (
          prefs.locale !== undefined &&
          !pinnedPropsRef.current.hasInitialLocale &&
          !userModifiedPrefsRef.current.locale
        ) {
          setLocale(prefs.locale);
        }
        if (
          prefs.theme !== undefined &&
          !pinnedPropsRef.current.hasInitialTheme &&
          !userModifiedPrefsRef.current.theme
        ) {
          setTheme(prefs.theme);
        }
        if (prefs.startupMode !== undefined && !userModifiedPrefsRef.current.startupMode) {
          if (!pinnedPropsRef.current.hasInitialMode) {
            setStartupMode(prefs.startupMode);
            if (!userModifiedPrefsRef.current.mode) {
              setMode(prefs.startupMode);
            }
          }
        }
        if (prefs.offlineMode !== undefined && !userModifiedPrefsRef.current.offlineMode) {
          setOfflineMode(prefs.offlineMode);
        }
      }

      if (hwRes.status === "fulfilled" && isHardwareSnapshot(hwRes.value)) {
        setHardware(hwRes.value);
      } else if (hwRes.status === "rejected") {
        setErrorMessage(
          hwRes.reason instanceof Error ? hwRes.reason.message : String(hwRes.reason),
        );
      }

      if (projRes.status === "fulfilled" && isProjectList(projRes.value)) {
        const projectList = projRes.value;
        setProjects(projectList);
        const firstProject = projectList[0];
        setActiveProjectId((prev) => {
          if (prev && projectList.some((p) => p.id === prev)) {
            return prev;
          }
          return firstProject?.id ?? null;
        });
      } else if (projRes.status === "rejected") {
        setErrorMessage(
          projRes.reason instanceof Error ? projRes.reason.message : String(projRes.reason),
        );
      }

      if (ideRes.status === "fulfilled" && ideMutationSeqRef.current === hydrateSeq) {
        setIdeStatus(normalizeIdeStatus(ideRes.value));
      }
    }

    void hydrate();

    const unsubscribe = client.onEvent((event) => {
      if (event.method === "ide.status") {
        setIdeStatus(normalizeIdeStatus(event.params));
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [client]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;

      const key = event.key.toLowerCase();
      if (!event.shiftKey && key === "e") {
        event.preventDefault();
        userModifiedPrefsRef.current.mode = true;
        setSettingsOpen(false);
        setMode((prev) => (prev === "ide" ? "app" : "ide"));
        return;
      }

      if (event.shiftKey && key === "j") {
        event.preventDefault();
        setSettingsOpen((prev) => !prev);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId],
  );

  const persistPreferences = useCallback(
    async (patch: UiPreferencesPatch): Promise<void> => {
      const seq = ++settingsSeqRef.current;
      if (patch.locale !== undefined) {
        userModifiedPrefsRef.current.locale = true;
        setLocale(patch.locale);
      }
      if (patch.theme !== undefined) {
        userModifiedPrefsRef.current.theme = true;
        setTheme(patch.theme);
      }
      if (patch.startupMode !== undefined) {
        userModifiedPrefsRef.current.startupMode = true;
        setStartupMode(patch.startupMode);
      }
      if (patch.offlineMode !== undefined) {
        userModifiedPrefsRef.current.offlineMode = true;
        setOfflineMode(patch.offlineMode);
      }

      setErrorMessage(null);
      try {
        const result = await client.call("settings.set", patch);
        if (seq === settingsSeqRef.current) {
          const parsed = parsePartialUiPreferences(result);
          if (parsed.locale !== undefined) setLocale(parsed.locale);
          if (parsed.theme !== undefined) setTheme(parsed.theme);
          if (parsed.startupMode !== undefined) setStartupMode(parsed.startupMode);
          if (parsed.offlineMode !== undefined) setOfflineMode(parsed.offlineMode);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [client],
  );

  const handleRegisterProject = useCallback(
    async (path: string, name?: string): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        const params: Record<string, unknown> = { path };
        if (name !== undefined) {
          params.name = name;
        }
        const registered = await client.call("projects.register", params);
        if (!isProject(registered)) {
          setErrorMessage(getMessages(locale).errors.invalidProjectPayload);
          return false;
        }
        setProjects((prev) => {
          const existingIdx = prev.findIndex((p) => p.id === registered.id);
          if (existingIdx >= 0) {
            const next = [...prev];
            next[existingIdx] = registered;
            return next;
          }
          return [...prev, registered];
        });
        setActiveProjectId(registered.id);
        return true;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, locale],
  );

  const handleRemoveProject = useCallback(
    async (projectId: string) => {
      setBusy(true);
      setErrorMessage(null);
      try {
        await client.call("projects.remove", { id: projectId });
        setProjects((prev) => {
          const next = prev.filter((p) => p.id !== projectId);
          setActiveProjectId((current) => {
            if (current && current !== projectId) {
              return current;
            }
            return next[0]?.id ?? null;
          });
          return next;
        });
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [client],
  );

  const handleSetProfile = useCallback(
    async (profile: ResourceProfile) => {
      setBusy(true);
      setErrorMessage(null);
      try {
        const updated = await client.call("hardware.setProfile", { profile });
        if (isHardwareSnapshot(updated)) {
          setHardware(updated);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [client],
  );

  const handleRefreshHardware = useCallback(async () => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const snap = await client.call("hardware.snapshot", {});
      if (isHardwareSnapshot(snap)) {
        setHardware(snap);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [client]);

  const handleEnsureIde = useCallback(
    async (projectId: string) => {
      const seq = ++ideMutationSeqRef.current;
      setErrorMessage(null);
      const targetProject = projectsRef.current.find((p) => p.id === projectId);
      setIdeStatus({
        state: "booting",
        url: null,
        workspacePath: targetProject?.path ?? null,
        pid: null,
      });
      try {
        const nextStatus = await client.call("ide.ensure", { projectId });
        if (ideMutationSeqRef.current === seq) {
          setIdeStatus(normalizeIdeStatus(nextStatus));
        }
      } catch (err) {
        if (ideMutationSeqRef.current === seq) {
          try {
            const refreshed = await client.call("ide.status", {});
            if (ideMutationSeqRef.current === seq) {
              setIdeStatus(normalizeIdeStatus(refreshed));
            }
          } catch {
            if (ideMutationSeqRef.current === seq) {
              setIdeStatus(HIBERNATED_STATUS);
            }
          }
        }
        throw err;
      }
    },
    [client],
  );

  const handleHibernateIde = useCallback(async () => {
    const seq = ++ideMutationSeqRef.current;
    setBusy(true);
    setErrorMessage(null);
    try {
      const nextStatus = await client.call("ide.hibernate", {});
      if (ideMutationSeqRef.current === seq) {
        setIdeStatus(normalizeIdeStatus(nextStatus));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [client]);

  const handleSelectMode = useCallback((nextMode: WorkbenchMode) => {
    userModifiedPrefsRef.current.mode = true;
    setSettingsOpen(false);
    setMode(nextMode);
  }, []);

  const handleOpenInIde = useCallback((projectId: string) => {
    userModifiedPrefsRef.current.mode = true;
    setActiveProjectId(projectId);
    setSettingsOpen(false);
    setMode("ide");
  }, []);

  const handleOpenSettings = useCallback((section?: SettingsSection) => {
    if (section !== undefined) {
      setSettingsSection(section);
    }
    setSettingsOpen(true);
  }, []);

  const handleToggleSettings = useCallback(() => {
    setSettingsOpen((prev) => !prev);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setSidebarVisible((prev) => !prev);
  }, []);

  return (
    <div className="gaolda-shell">
      <TopBar
        activeMode={mode}
        settingsOpen={settingsOpen}
        onSelectMode={handleSelectMode}
        projects={projects}
        activeProjectId={activeProject?.id ?? null}
        onSelectProject={setActiveProjectId}
        sidebarVisible={sidebarVisible}
        onToggleSidebar={handleToggleSidebar}
        onToggleSettings={handleToggleSettings}
        theme={theme}
        messages={messages}
      />

      <div className="gaolda-workbench">
        <ActivityBar
          activeMode={mode}
          settingsOpen={settingsOpen}
          settingsSection={settingsSection}
          onSelectMode={handleSelectMode}
          onOpenSettings={handleOpenSettings}
          messages={messages}
        />

        <main className="gaolda-main">
          {settingsOpen ? (
            <SettingsView
              activeSection={settingsSection}
              onSelectSection={setSettingsSection}
              onClose={() => setSettingsOpen(false)}
              locale={locale}
              theme={theme}
              startupMode={startupMode}
              offlineMode={offlineMode}
              onChangeLocale={(nextLocale) => persistPreferences({ locale: nextLocale })}
              onChangeTheme={(nextTheme) => persistPreferences({ theme: nextTheme })}
              onChangeStartupMode={(nextStartup) =>
                persistPreferences({ startupMode: nextStartup })
              }
              onChangeOfflineMode={(nextOffline) =>
                persistPreferences({ offlineMode: nextOffline })
              }
              hardware={hardware}
              busy={busy}
              errorMessage={errorMessage}
              onSelectProfile={handleSetProfile}
              onRefreshHardware={handleRefreshHardware}
              messages={messages}
            />
          ) : mode === "app" ? (
            <ModeAppView
              projects={projects}
              activeProjectId={activeProject?.id ?? null}
              ideStatus={ideStatus}
              hardware={hardware}
              offlineMode={offlineMode}
              sidebarVisible={sidebarVisible}
              busy={busy}
              errorMessage={errorMessage}
              onSelectProject={setActiveProjectId}
              onOpenInIde={handleOpenInIde}
              onRegisterProject={handleRegisterProject}
              onRemoveProject={handleRemoveProject}
              onHibernateIde={handleHibernateIde}
              onOpenSettings={handleOpenSettings}
              pickFolder={effectivePickFolder}
              messages={messages}
            />
          ) : (
            <LazyIdeFrame
              activeProject={activeProject}
              ideStatus={ideStatus}
              theme={theme}
              sidebarVisible={sidebarVisible}
              busy={busy}
              errorMessage={errorMessage}
              onEnsureIde={handleEnsureIde}
              onHibernateIde={handleHibernateIde}
              onRegisterProject={handleRegisterProject}
              onGoToAgents={() => handleSelectMode("app")}
              onOpenSettings={handleOpenSettings}
              pickFolder={effectivePickFolder}
              messages={messages}
            />
          )}
        </main>
      </div>

      <StatusBar
        ideStatus={ideStatus}
        hardware={hardware}
        offlineMode={offlineMode}
        busy={busy}
        onHibernateIde={handleHibernateIde}
        onOpenSettings={handleOpenSettings}
        messages={messages}
      />
    </div>
  );
}
