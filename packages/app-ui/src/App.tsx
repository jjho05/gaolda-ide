import type {
  AgentHostStatus,
  EditorSettings,
  EditorSettingsPatch,
  Locale,
  StartupMode,
  ThemeId,
  UiPreferencesPatch,
} from "@gaolda/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityBar } from "./components/ActivityBar.js";
import { CursorOverlay, type CursorOverlayTab } from "./components/CursorOverlay.js";
import { type IdeDockTab, LazyIdeFrame } from "./components/LazyIdeFrame.js";
import { ModeAppView } from "./components/ModeAppView.js";
import { OnboardingWizard } from "./components/OnboardingWizard.js";
import { type SettingsSection, SettingsView } from "./components/SettingsView.js";
import { StatusBar } from "./components/StatusBar.js";
import { TopBar, type WorkbenchMode } from "./components/TopBar.js";
import { getMessages } from "./i18n/messages.js";
import {
  type DaemonClient,
  type HardwareSnapshot,
  type IdeHostStatus,
  type PickNativeFileOptions,
  type Project,
  type ResourceProfile,
  createDaemonClient,
  isTauriRuntime,
  pickNativeFile,
  pickNativeFolder,
} from "./services/daemonClient.js";

export interface AppProps {
  client?: DaemonClient;
  pickFolder?: () => Promise<string | null>;
  pickFile?: (opts?: PickNativeFileOptions) => Promise<string | null>;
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

const HIBERNATED_AGENT_STATUS: AgentHostStatus = {
  state: "hibernated",
  url: null,
  workspacePath: null,
  pid: null,
  engine: "deepseek-harness",
};

const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  "files.autoSave": "afterDelay",
  "files.autoSaveDelay": 1000,
  "editor.fontFamily": "'JetBrains Mono', monospace",
  "editor.fontSize": 13,
  "editor.fontLigatures": true,
  "editor.tabSize": 2,
  "editor.insertSpaces": true,
  "editor.wordWrap": "on",
  "editor.formatOnSave": true,
  "editor.minimap.enabled": true,
  "editor.lineNumbers": "on",
  "editor.cursorStyle": "line",
  "workbench.colorTheme": "Gaolda Dark",
  "terminal.integrated.fontSize": 12,
  "terminal.integrated.cursorBlinking": true,
  "git.autofetch": false,
  "git.confirmSync": true,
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
  const activeWorktreeId =
    typeof obj.activeWorktreeId === "string" ? obj.activeWorktreeId : undefined;
  const activeWorktreeBranch =
    typeof obj.activeWorktreeBranch === "string" ? obj.activeWorktreeBranch : undefined;
  return {
    state,
    url,
    workspacePath,
    pid,
    ...(activeWorktreeId !== undefined ? { activeWorktreeId } : {}),
    ...(activeWorktreeBranch !== undefined ? { activeWorktreeBranch } : {}),
  };
}

function normalizeAgentStatus(raw: unknown): AgentHostStatus {
  if (typeof raw !== "object" || raw === null) {
    return HIBERNATED_AGENT_STATUS;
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
  return { state, url, workspacePath, pid, engine: "deepseek-harness" };
}

function mergeEditorSettings(base: EditorSettings, raw: unknown): EditorSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  const next: EditorSettings = { ...base };
  if (
    obj["files.autoSave"] === "off" ||
    obj["files.autoSave"] === "afterDelay" ||
    obj["files.autoSave"] === "onFocusChange" ||
    obj["files.autoSave"] === "onWindowChange"
  ) {
    next["files.autoSave"] = obj["files.autoSave"];
  }
  if (typeof obj["files.autoSaveDelay"] === "number") {
    next["files.autoSaveDelay"] = obj["files.autoSaveDelay"];
  }
  if (typeof obj["editor.fontFamily"] === "string" && obj["editor.fontFamily"].length > 0) {
    next["editor.fontFamily"] = obj["editor.fontFamily"];
  }
  if (typeof obj["editor.fontSize"] === "number") {
    next["editor.fontSize"] = obj["editor.fontSize"];
  }
  if (typeof obj["editor.fontLigatures"] === "boolean") {
    next["editor.fontLigatures"] = obj["editor.fontLigatures"];
  }
  if (typeof obj["editor.tabSize"] === "number") {
    next["editor.tabSize"] = obj["editor.tabSize"];
  }
  if (typeof obj["editor.insertSpaces"] === "boolean") {
    next["editor.insertSpaces"] = obj["editor.insertSpaces"];
  }
  if (
    obj["editor.wordWrap"] === "off" ||
    obj["editor.wordWrap"] === "on" ||
    obj["editor.wordWrap"] === "wordWrapColumn" ||
    obj["editor.wordWrap"] === "bounded"
  ) {
    next["editor.wordWrap"] = obj["editor.wordWrap"];
  }
  if (typeof obj["editor.formatOnSave"] === "boolean") {
    next["editor.formatOnSave"] = obj["editor.formatOnSave"];
  }
  if (typeof obj["editor.minimap.enabled"] === "boolean") {
    next["editor.minimap.enabled"] = obj["editor.minimap.enabled"];
  }
  if (
    obj["editor.lineNumbers"] === "on" ||
    obj["editor.lineNumbers"] === "off" ||
    obj["editor.lineNumbers"] === "relative"
  ) {
    next["editor.lineNumbers"] = obj["editor.lineNumbers"];
  }
  if (
    obj["editor.cursorStyle"] === "line" ||
    obj["editor.cursorStyle"] === "block" ||
    obj["editor.cursorStyle"] === "underline"
  ) {
    next["editor.cursorStyle"] = obj["editor.cursorStyle"];
  }
  if (typeof obj["workbench.colorTheme"] === "string" && obj["workbench.colorTheme"].length > 0) {
    next["workbench.colorTheme"] = obj["workbench.colorTheme"];
  }
  if (typeof obj["terminal.integrated.fontSize"] === "number") {
    next["terminal.integrated.fontSize"] = obj["terminal.integrated.fontSize"];
  }
  if (typeof obj["terminal.integrated.cursorBlinking"] === "boolean") {
    next["terminal.integrated.cursorBlinking"] = obj["terminal.integrated.cursorBlinking"];
  }
  if (typeof obj["git.autofetch"] === "boolean") {
    next["git.autofetch"] = obj["git.autofetch"];
  }
  if (typeof obj["git.confirmSync"] === "boolean") {
    next["git.confirmSync"] = obj["git.confirmSync"];
  }
  return next;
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
  if (typeof obj.onboardingCompleted === "boolean") {
    patch.onboardingCompleted = obj.onboardingCompleted;
  }
  if (typeof obj.lastActiveProjectId === "string" || obj.lastActiveProjectId === null) {
    patch.lastActiveProjectId = obj.lastActiveProjectId;
  }
  if (typeof obj.workspaceClosed === "boolean") {
    patch.workspaceClosed = obj.workspaceClosed;
  }
  return patch;
}

export function App({
  client: injectedClient,
  pickFolder,
  pickFile,
  initialTheme,
  initialMode,
  initialLocale,
}: AppProps) {
  const client = useMemo(
    () => injectedClient ?? createDaemonClient({ enableWebSocket: true }),
    [injectedClient],
  );
  const effectivePickFolder = useMemo(() => {
    if (pickFolder) {
      return pickFolder;
    }
    return isTauriRuntime() ? pickNativeFolder : undefined;
  }, [pickFolder]);
  const effectivePickFile = useMemo(() => {
    if (pickFile) {
      return pickFile;
    }
    return isTauriRuntime() ? pickNativeFile : undefined;
  }, [pickFile]);

  const [locale, setLocale] = useState<Locale>(initialLocale ?? "es");
  const [theme, setTheme] = useState<ThemeId>(initialTheme ?? "gaolda-dark");
  const [startupMode, setStartupMode] = useState<StartupMode>(initialMode ?? "ide");
  const [offlineMode, setOfflineMode] = useState<boolean>(false);
  const [editorSettings, setEditorSettings] = useState<EditorSettings>(DEFAULT_EDITOR_SETTINGS);

  const [mode, setMode] = useState<WorkbenchMode>(initialMode ?? "ide");
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const [cursorOverlayOpen, setCursorOverlayOpen] = useState<boolean>(false);
  const [cursorOverlayTab, setCursorOverlayTab] = useState<CursorOverlayTab>("inline");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [autoCheckUpdatesPending, setAutoCheckUpdatesPending] = useState<boolean>(false);
  const handleAutoCheckUpdatesHandled = useCallback(() => {
    setAutoCheckUpdatesPending(false);
  }, []);
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(true);
  const [agentPanelOpen, setAgentPanelOpen] = useState<boolean>(true);
  const [dockTab, setDockTab] = useState<IdeDockTab>("agents");
  const [showAddRepoForm, setShowAddRepoForm] = useState<boolean>(false);

  const [hardware, setHardware] = useState<HardwareSnapshot | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [workspaceClosed, setWorkspaceClosed] = useState<boolean>(false);
  const [ideStatus, setIdeStatus] = useState<IdeHostStatus>(HIBERNATED_STATUS);
  const [agentStatus, setAgentStatus] = useState<AgentHostStatus>(HIBERNATED_AGENT_STATUS);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const ideMutationSeqRef = useRef(0);
  const agentMutationSeqRef = useRef(0);
  const settingsSeqRef = useRef(0);
  const editorSettingsSeqRef = useRef(0);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const openFolderRef = useRef<() => void>(() => undefined);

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
      const hydrateIdeSeq = ideMutationSeqRef.current;
      const hydrateAgentSeq = agentMutationSeqRef.current;
      const hydrateEdSeq = editorSettingsSeqRef.current;
      const [hwRes, projRes, ideRes, agentRes, settingsRes, editorRes] = await Promise.allSettled([
        client.call("hardware.snapshot", {}),
        client.call("projects.list", {}),
        client.call("ide.status", {}),
        client.call("agent.status", {}),
        client.call("settings.get", {}),
        client.call("editorSettings.get", {}),
      ]);

      if (!active) return;

      let persistedLastProjectId: string | null | undefined;
      let persistedWorkspaceClosed: boolean | undefined;

      if (settingsRes.status === "fulfilled") {
        const prefs = parsePartialUiPreferences(settingsRes.value);
        persistedLastProjectId = prefs.lastActiveProjectId;
        persistedWorkspaceClosed = prefs.workspaceClosed;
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
        if (prefs.onboardingCompleted === false) {
          setOnboardingOpen(true);
        }
      }

      if (editorRes.status === "fulfilled" && editorSettingsSeqRef.current === hydrateEdSeq) {
        setEditorSettings((prev) => mergeEditorSettings(prev, editorRes.value));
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
        if (persistedWorkspaceClosed === true) {
          setWorkspaceClosed(true);
          setActiveProjectId(null);
        } else {
          const restored =
            typeof persistedLastProjectId === "string"
              ? projectList.find((p) => p.id === persistedLastProjectId)
              : undefined;
          const firstProject = restored ?? projectList[0];
          setActiveProjectId((prev) => {
            if (prev && projectList.some((p) => p.id === prev)) {
              return prev;
            }
            return firstProject?.id ?? null;
          });
        }
      } else if (projRes.status === "rejected") {
        setErrorMessage(
          projRes.reason instanceof Error ? projRes.reason.message : String(projRes.reason),
        );
      }

      if (ideRes.status === "fulfilled" && ideMutationSeqRef.current === hydrateIdeSeq) {
        setIdeStatus(normalizeIdeStatus(ideRes.value));
      }

      if (agentRes.status === "fulfilled" && agentMutationSeqRef.current === hydrateAgentSeq) {
        setAgentStatus(normalizeAgentStatus(agentRes.value));
      }
    }

    void hydrate();

    const unsubscribe = client.onEvent((event) => {
      if (event.method === "ide.status") {
        setIdeStatus(normalizeIdeStatus(event.params));
      } else if (event.method === "agent.status") {
        setAgentStatus(normalizeAgentStatus(event.params));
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

      if (!event.shiftKey && key === "b") {
        event.preventDefault();
        setSidebarVisible((prev) => !prev);
        return;
      }

      if ((!event.shiftKey && key === ",") || (event.shiftKey && key === "j")) {
        event.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }

      if (!event.shiftKey && key === "k") {
        event.preventDefault();
        setCursorOverlayTab("inline");
        setCursorOverlayOpen(true);
        return;
      }

      if (!event.shiftKey && key === "i") {
        event.preventDefault();
        setCursorOverlayTab("composer");
        setCursorOverlayOpen(true);
        return;
      }

      if (!event.shiftKey && key === "l") {
        event.preventDefault();
        setAgentPanelOpen((prev) => !prev);
        return;
      }

      if (!event.shiftKey && key === "o") {
        event.preventDefault();
        openFolderRef.current();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    const agentUrl = agentStatus.url;
    if (!agentUrl) return;
    let allowedOrigin: string;
    try {
      allowedOrigin = new URL(agentUrl).origin;
    } catch {
      return;
    }

    function handleIframeShortcut(event: MessageEvent): void {
      if (event.origin !== allowedOrigin) return;
      const data = event.data as { type?: unknown; action?: unknown } | null;
      if (!data || typeof data !== "object" || data.type !== "gaolda:shortcut") {
        return;
      }
      if (data.action === "toggle-settings") {
        setSettingsOpen((prev) => !prev);
      } else if (data.action === "toggle-mode") {
        setSettingsOpen(false);
        userModifiedPrefsRef.current.mode = true;
        setMode((prev) => (prev === "ide" ? "app" : "ide"));
      } else if (data.action === "toggle-sidebar") {
        setSidebarVisible((prev) => !prev);
      } else if (data.action === "toggle-agent-panel") {
        handleToggleAgentPanel();
      } else if (data.action === "cursor-inline") {
        setCursorOverlayTab("inline");
        setCursorOverlayOpen(true);
      } else if (data.action === "cursor-composer") {
        setCursorOverlayTab("composer");
        setCursorOverlayOpen(true);
      }
    }

    window.addEventListener("message", handleIframeShortcut);
    return () => {
      window.removeEventListener("message", handleIframeShortcut);
    };
  }, [agentStatus.url]);

  const activeProject = useMemo(
    () =>
      workspaceClosed
        ? null
        : (projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null),
    [projects, activeProjectId, workspaceClosed],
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
        setEditorSettings((prev) => ({
          ...prev,
          "workbench.colorTheme": patch.theme === "gaolda-light" ? "Gaolda Light" : "Gaolda Dark",
        }));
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

  const persistEditorSettings = useCallback(
    async (patch: EditorSettingsPatch): Promise<void> => {
      const seq = ++editorSettingsSeqRef.current;
      setEditorSettings((prev) => mergeEditorSettings(prev, patch));
      setErrorMessage(null);
      try {
        const updated = await client.call("editorSettings.set", patch as Record<string, unknown>);
        if (seq === editorSettingsSeqRef.current) {
          setEditorSettings((prev) => mergeEditorSettings(prev, updated));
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
        setWorkspaceClosed(false);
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

  const handleEnsureAgent = useCallback(
    async (projectId?: string) => {
      const seq = ++agentMutationSeqRef.current;
      setErrorMessage(null);
      const targetProject = projectId
        ? projectsRef.current.find((p) => p.id === projectId)
        : projectsRef.current[0];
      setAgentStatus({
        state: "booting",
        url: null,
        workspacePath: targetProject?.path ?? null,
        pid: null,
        engine: "deepseek-harness",
      });
      try {
        const params: Record<string, unknown> = projectId ? { projectId } : {};
        const nextStatus = await client.call("agent.ensure", params);
        if (agentMutationSeqRef.current === seq) {
          setAgentStatus(normalizeAgentStatus(nextStatus));
        }
      } catch (err) {
        if (agentMutationSeqRef.current === seq) {
          try {
            const refreshed = await client.call("agent.status", {});
            if (agentMutationSeqRef.current === seq) {
              setAgentStatus(normalizeAgentStatus(refreshed));
            }
          } catch {
            if (agentMutationSeqRef.current === seq) {
              setAgentStatus(HIBERNATED_AGENT_STATUS);
            }
          }
        }
        throw err;
      }
    },
    [client],
  );

  const handleHibernateAgent = useCallback(async () => {
    const seq = ++agentMutationSeqRef.current;
    setBusy(true);
    setErrorMessage(null);
    try {
      const nextStatus = await client.call("agent.hibernate", {});
      if (agentMutationSeqRef.current === seq) {
        setAgentStatus(normalizeAgentStatus(nextStatus));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [client]);

  const handleClearAgentSessions = useCallback(async () => {
    const seq = ++agentMutationSeqRef.current;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = (await client.call("agent.clearSessions", {})) as {
        agentStatus?: unknown;
      };
      if (agentMutationSeqRef.current === seq) {
        setAgentStatus(
          res?.agentStatus ? normalizeAgentStatus(res.agentStatus) : HIBERNATED_AGENT_STATUS,
        );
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

  const handleSelectProject = useCallback(
    (projectId: string) => {
      setWorkspaceClosed(false);
      setActiveProjectId(projectId);
      void client
        .call("settings.set", { lastActiveProjectId: projectId, workspaceClosed: false })
        .catch(() => undefined);
    },
    [client],
  );

  const handleCloseFolder = useCallback(() => {
    setWorkspaceClosed(true);
    setActiveProjectId(null);
    void client
      .call("settings.set", { lastActiveProjectId: null, workspaceClosed: true })
      .catch(() => undefined);
    void handleHibernateIde().catch(() => undefined);
  }, [client, handleHibernateIde]);

  const handleOpenInIde = useCallback((projectId: string) => {
    userModifiedPrefsRef.current.mode = true;
    setWorkspaceClosed(false);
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

  const handleToggleAgentPanel = useCallback(() => {
    setAgentPanelOpen((prev) => !prev);
  }, []);

  const handleTopBarAddProject = useCallback(() => {
    setErrorMessage(null);
    if (effectivePickFolder) {
      void effectivePickFolder()
        .then(async (selected) => {
          if (selected && selected.trim().length > 0) {
            await handleRegisterProject(selected.trim());
          }
        })
        .catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        });
      return;
    }
    setSettingsOpen(false);
    setMode("app");
    setShowAddRepoForm((prev) => !prev);
  }, [effectivePickFolder, handleRegisterProject]);
  openFolderRef.current = handleTopBarAddProject;

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("gaolda:menu", (event) => {
          const action = event.payload;
          if (action === "app.settings") {
            setSettingsOpen((prev) => !prev);
          } else if (action === "app.about" || action === "help.about") {
            setSettingsSection("about");
            setSettingsOpen(true);
          } else if (action === "app.check_updates" || action === "help.check_updates") {
            setSettingsSection("about");
            setSettingsOpen(true);
            setAutoCheckUpdatesPending(true);
          } else if (action === "file.open_folder") {
            handleTopBarAddProject();
          } else if (action === "file.close_folder") {
            handleCloseFolder();
          } else if (action === "file.hibernate_ide") {
            void handleHibernateIde().catch(() => undefined);
          } else if (action === "file.onboarding") {
            setSettingsOpen(false);
            setOnboardingOpen(true);
          } else if (action === "view.toggle_mode") {
            userModifiedPrefsRef.current.mode = true;
            setSettingsOpen(false);
            setMode((prev) => (prev === "ide" ? "app" : "ide"));
          } else if (action === "view.toggle_sidebar") {
            handleToggleSidebar();
          } else if (action === "view.toggle_agent_panel") {
            handleToggleAgentPanel();
          } else if (action === "view.cursor_inline") {
            setCursorOverlayTab("inline");
            setCursorOverlayOpen(true);
          } else if (action === "view.cursor_composer") {
            setCursorOverlayTab("composer");
            setCursorOverlayOpen(true);
          } else if (action === "view.browser_preview") {
            if (mode === "ide" && activeProject) {
              setSettingsOpen(false);
              setAgentPanelOpen(true);
              setDockTab("preview");
            } else {
              setSettingsSection("browser-preview");
              setSettingsOpen(true);
            }
          } else if (action === "view.spec_graph") {
            if (mode === "ide" && activeProject) {
              setSettingsOpen(false);
              setAgentPanelOpen(true);
              setDockTab("specs");
            } else {
              setSettingsSection("spec-graph");
              setSettingsOpen(true);
            }
          } else if (action === "view.worktrees") {
            if (mode === "ide" && activeProject) {
              setSettingsOpen(false);
              setAgentPanelOpen(true);
              setDockTab("worktrees");
            } else {
              setSettingsSection("agentes");
              setSettingsOpen(true);
            }
          } else if (action === "view.model_hub") {
            setSettingsSection("modelos");
            setSettingsOpen(true);
          }
        }),
      )
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [
    activeProject,
    handleCloseFolder,
    handleHibernateIde,
    handleToggleAgentPanel,
    handleToggleSidebar,
    handleTopBarAddProject,
    mode,
  ]);

  // Hybrid A+B: collapsing the rail (`⌘B`) in Agents mode enters focus mode;
  // in active IDE mode, the embedded IDE already provides the primary Activity Bar,
  // so hiding the duplicate outer rail keeps a single unified workbench chrome.
  const agentsFocusMode = mode === "app" && !settingsOpen && !sidebarVisible;
  const ideUnifiedChrome =
    mode === "ide" && !settingsOpen && activeProject !== null && ideStatus.state === "ready";
  const hideOuterRail = agentsFocusMode || ideUnifiedChrome;

  return (
    <div className={`gaolda-shell ${agentsFocusMode ? "gaolda-shell--focus" : ""}`}>
      <TopBar
        activeMode={mode}
        settingsOpen={settingsOpen}
        onSelectMode={handleSelectMode}
        projects={projects}
        activeProjectId={activeProject?.id ?? null}
        onSelectProject={handleSelectProject}
        onCloseFolder={handleCloseFolder}
        onAddProject={handleTopBarAddProject}
        onOpenInIde={handleOpenInIde}
        sidebarVisible={sidebarVisible}
        hideSidebarToggle={ideUnifiedChrome}
        onToggleSidebar={handleToggleSidebar}
        agentPanelOpen={agentPanelOpen}
        onToggleAgentPanel={handleToggleAgentPanel}
        canHibernateIde={
          !settingsOpen && mode === "ide" && activeProject !== null && ideStatus.state === "ready"
        }
        onHibernateIde={() => {
          void handleHibernateIde().catch(() => undefined);
        }}
        onToggleSettings={handleToggleSettings}
        onOpenModels={() => handleOpenSettings("modelos")}
        onClearAgentSessions={() => {
          void handleClearAgentSessions()
            .then(() => handleEnsureAgent(activeProject?.id))
            .catch(() => undefined);
        }}
        activeWorktreeBranch={ideStatus.activeWorktreeBranch ?? null}
        {...(activeProject
          ? {
              onReturnToMainRepo: () => {
                void handleEnsureIde(activeProject.id);
              },
              onOpenCursorOverlay: () => {
                setCursorOverlayTab("inline");
                setCursorOverlayOpen(true);
              },
            }
          : {})}
        busy={busy}
        theme={theme}
        messages={messages}
      />

      <div className={`gaolda-workbench ${hideOuterRail ? "gaolda-workbench--rail-hidden" : ""}`}>
        {!hideOuterRail && (
          <ActivityBar
            activeMode={mode}
            settingsOpen={settingsOpen}
            settingsSection={settingsSection}
            onSelectMode={handleSelectMode}
            onOpenSettings={handleOpenSettings}
            messages={messages}
          />
        )}

        <main className="gaolda-main">
          {settingsOpen ? (
            <SettingsView
              client={client}
              pickFile={effectivePickFile}
              activeSection={settingsSection}
              onSelectSection={setSettingsSection}
              onClose={() => setSettingsOpen(false)}
              locale={locale}
              theme={theme}
              startupMode={startupMode}
              offlineMode={offlineMode}
              editorSettings={editorSettings}
              ideStatus={ideStatus}
              agentStatus={agentStatus}
              projects={projects}
              activeProjectId={activeProject?.id ?? null}
              onPromotedWorktreeToIde={(nextIdeStatus) => {
                setWorkspaceClosed(false);
                setIdeStatus(normalizeIdeStatus(nextIdeStatus));
                setSettingsOpen(false);
                setMode("ide");
              }}
              onChangeLocale={(nextLocale) => persistPreferences({ locale: nextLocale })}
              onChangeTheme={(nextTheme) => persistPreferences({ theme: nextTheme })}
              onChangeStartupMode={(nextStartup) =>
                persistPreferences({ startupMode: nextStartup })
              }
              onChangeOfflineMode={(nextOffline) =>
                persistPreferences({ offlineMode: nextOffline })
              }
              onChangeEditorSettings={persistEditorSettings}
              onWakeAgent={() => handleEnsureAgent(activeProject?.id)}
              onHibernateAgent={handleHibernateAgent}
              onHibernateIde={handleHibernateIde}
              onRemoveProject={handleRemoveProject}
              hardware={hardware}
              busy={busy}
              errorMessage={errorMessage}
              onSelectProfile={handleSetProfile}
              onRefreshHardware={handleRefreshHardware}
              onOpenOnboarding={() => {
                setSettingsOpen(false);
                setOnboardingOpen(true);
              }}
              autoCheckUpdates={autoCheckUpdatesPending}
              onAutoCheckUpdatesHandled={handleAutoCheckUpdatesHandled}
              messages={messages}
            />
          ) : mode === "app" ? (
            <ModeAppView
              projects={projects}
              activeProjectId={activeProject?.id ?? null}
              agentStatus={agentStatus}
              showAddRepoForm={showAddRepoForm}
              busy={busy}
              errorMessage={errorMessage}
              onCloseAddRepoForm={() => setShowAddRepoForm(false)}
              onOpenInIde={handleOpenInIde}
              onRegisterProject={handleRegisterProject}
              onEnsureAgent={handleEnsureAgent}
              onHibernateAgent={handleHibernateAgent}
              messages={messages}
            />
          ) : (
            <LazyIdeFrame
              client={client}
              offlineMode={offlineMode}
              activeProject={activeProject}
              projects={projects}
              onSelectProject={handleSelectProject}
              ideStatus={ideStatus}
              agentStatus={agentStatus}
              agentPanelOpen={agentPanelOpen}
              onToggleAgentPanel={handleToggleAgentPanel}
              onOpenAgentPanel={() => setAgentPanelOpen(true)}
              dockTab={dockTab}
              onSelectDockTab={setDockTab}
              onPromotedWorktreeToIde={(nextIdeStatus) => {
                setWorkspaceClosed(false);
                setIdeStatus(normalizeIdeStatus(nextIdeStatus));
                setSettingsOpen(false);
                setMode("ide");
              }}
              onEnsureAgent={handleEnsureAgent}
              onClearAgentSessions={handleClearAgentSessions}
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

      {!agentsFocusMode && (
        <StatusBar
          ideStatus={ideStatus}
          agentStatus={agentStatus}
          hardware={hardware}
          offlineMode={offlineMode}
          onOpenSettings={handleOpenSettings}
          messages={messages}
        />
      )}

      <CursorOverlay
        open={cursorOverlayOpen}
        activeTab={cursorOverlayTab}
        onSelectTab={setCursorOverlayTab}
        onClose={() => setCursorOverlayOpen(false)}
        client={client}
        activeProject={activeProject}
        offlineMode={offlineMode}
        messages={messages}
      />

      <OnboardingWizard
        open={onboardingOpen}
        client={client}
        locale={locale}
        theme={theme}
        startupMode={startupMode}
        offlineMode={offlineMode}
        hardware={hardware}
        onChangeLocale={(nextLocale) => persistPreferences({ locale: nextLocale })}
        onChangeTheme={(nextTheme) => persistPreferences({ theme: nextTheme })}
        onChangeStartupMode={(nextStartup) => persistPreferences({ startupMode: nextStartup })}
        onChangeOfflineMode={(nextOffline) => persistPreferences({ offlineMode: nextOffline })}
        onSelectProfile={handleSetProfile}
        onRegisterProject={handleRegisterProject}
        onComplete={async () => {
          setOnboardingOpen(false);
          await persistPreferences({ onboardingCompleted: true });
        }}
        {...(effectivePickFolder ? { pickFolder: effectivePickFolder } : {})}
        messages={messages}
      />
    </div>
  );
}
