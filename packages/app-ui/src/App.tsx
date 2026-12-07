import type {
  AgentHostStatus,
  DockTabId,
  EditorSettings,
  EditorSettingsPatch,
  Locale,
  StartupMode,
  ThemeId,
  UiPreferencesPatch,
  WorkbenchModeId,
} from "@gaolda/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityBar } from "./components/ActivityBar.js";
import { CommandPalette, type CommandPaletteAction } from "./components/CommandPalette.js";
import { CursorOverlay, type CursorOverlayTab } from "./components/CursorOverlay.js";
import { type IdeDockTab, LazyIdeFrame } from "./components/LazyIdeFrame.js";
import { ModeAppView } from "./components/ModeAppView.js";
import type { ModelHubTab } from "./components/ModelHubView.js";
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
  openExternalUrl,
  pickNativeFile,
  pickNativeFolder,
} from "./services/daemonClient.js";
import { THEIA_MENU_COMMAND_MAP } from "./services/menuCommandMap.js";
import { formatShortcut } from "./utils/shortcuts.js";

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

function isWorkbenchMode(value: unknown): value is WorkbenchModeId {
  return value === "ide" || value === "ide-only" || value === "app";
}

function isDockTab(value: unknown): value is DockTabId {
  return (
    value === "agents" ||
    value === "terminals" ||
    value === "preview" ||
    value === "specs" ||
    value === "worktrees"
  );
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
  if (
    obj.startupMode === "ide" ||
    obj.startupMode === "ide-only" ||
    obj.startupMode === "app" ||
    obj.startupMode === "remember"
  ) {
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
  if (isWorkbenchMode(obj.lastWorkbenchMode)) {
    patch.lastWorkbenchMode = obj.lastWorkbenchMode;
  }
  if (typeof obj.agentPanelOpen === "boolean") {
    patch.agentPanelOpen = obj.agentPanelOpen;
  }
  if (isDockTab(obj.dockTab)) {
    patch.dockTab = obj.dockTab;
  }
  if (
    typeof obj.dockWidth === "number" &&
    Number.isInteger(obj.dockWidth) &&
    obj.dockWidth >= 280 &&
    obj.dockWidth <= 680
  ) {
    patch.dockWidth = obj.dockWidth;
  }
  if (typeof obj.sidebarVisible === "boolean") {
    patch.sidebarVisible = obj.sidebarVisible;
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
  const [ideMounted, setIdeMounted] = useState<boolean>((initialMode ?? "ide") !== "app");
  const [agentsMounted, setAgentsMounted] = useState<boolean>((initialMode ?? "ide") === "app");
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const [cursorOverlayOpen, setCursorOverlayOpen] = useState<boolean>(false);
  const [cursorOverlayTab, setCursorOverlayTab] = useState<CursorOverlayTab>("inline");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [modelHubInitialTab, setModelHubInitialTab] = useState<ModelHubTab | undefined>(undefined);
  const [autoCheckUpdatesPending, setAutoCheckUpdatesPending] = useState<boolean>(false);
  const handleAutoCheckUpdatesHandled = useCallback(() => {
    setAutoCheckUpdatesPending(false);
  }, []);
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(true);
  const [agentPanelOpen, setAgentPanelOpen] = useState<boolean>(true);
  const [agentsDockOpen, setAgentsDockOpen] = useState<boolean>(false);
  const [theiaLeftOpen, setTheiaLeftOpen] = useState<boolean>(true);
  const [theiaBottomOpen, setTheiaBottomOpen] = useState<boolean>(false);
  const [dockTab, setDockTab] = useState<IdeDockTab>("agents");
  const [dockWidth, setDockWidth] = useState<number>(380);
  const [showAddRepoForm, setShowAddRepoForm] = useState<boolean>(false);
  const [ideHibernatedByUser, setIdeHibernatedByUser] = useState<boolean>(false);
  const [agentHibernatedByUser, setAgentHibernatedByUser] = useState<boolean>(false);
  const [activeModelCtxSize, setActiveModelCtxSize] = useState<number | null>(null);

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
    agentPanelOpen: false,
    dockTab: false,
    dockWidth: false,
    sidebarVisible: false,
  });

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const canRelaySaveRef = useRef(false);
  canRelaySaveRef.current =
    (mode === "ide" || mode === "ide-only") &&
    !settingsOpen &&
    !commandPaletteOpen &&
    !onboardingOpen &&
    !cursorOverlayOpen;

  useEffect(() => {
    if (mode === "app") {
      setAgentsMounted(true);
    } else {
      setIdeMounted(true);
    }
  }, [mode]);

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
      const [hwRes, projRes, ideRes, agentRes, settingsRes, editorRes, activeModelRes] =
        await Promise.allSettled([
          client.call("hardware.snapshot", {}),
          client.call("projects.list", {}),
          client.call("ide.status", {}),
          client.call("agent.status", {}),
          client.call("settings.get", {}),
          client.call("editorSettings.get", {}),
          client.call("models.activeStatus", {}),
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
              const resolvedMode: WorkbenchMode =
                prefs.startupMode === "remember"
                  ? (prefs.lastWorkbenchMode ?? "ide")
                  : prefs.startupMode;
              setMode(resolvedMode);
              if (resolvedMode === "app") {
                setAgentsMounted(true);
              } else {
                setIdeMounted(true);
              }
            }
          }
        }
        if (prefs.agentPanelOpen !== undefined && !userModifiedPrefsRef.current.agentPanelOpen) {
          setAgentPanelOpen(prefs.agentPanelOpen);
        }
        if (prefs.dockTab !== undefined && !userModifiedPrefsRef.current.dockTab) {
          setDockTab(prefs.dockTab);
        }
        if (prefs.dockWidth !== undefined && !userModifiedPrefsRef.current.dockWidth) {
          setDockWidth(prefs.dockWidth);
        }
        if (prefs.sidebarVisible !== undefined && !userModifiedPrefsRef.current.sidebarVisible) {
          setSidebarVisible(prefs.sidebarVisible);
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

      if (
        activeModelRes.status === "fulfilled" &&
        activeModelRes.value &&
        typeof activeModelRes.value === "object" &&
        "ctxSize" in activeModelRes.value &&
        typeof (activeModelRes.value as { ctxSize?: unknown }).ctxSize === "number" &&
        ((activeModelRes.value as { ctxSize: number }).ctxSize ?? 0) > 0
      ) {
        setActiveModelCtxSize((activeModelRes.value as { ctxSize: number }).ctxSize);
      }
    }

    void hydrate();

    const unsubscribe = client.onEvent((event) => {
      if (event.method === "ide.status") {
        const nextIde = normalizeIdeStatus(event.params);
        setIdeStatus(nextIde);
        if (nextIde.state !== "hibernated") {
          setIdeHibernatedByUser(false);
        }
      } else if (event.method === "agent.status") {
        const nextAgent = normalizeAgentStatus(event.params);
        setAgentStatus(nextAgent);
        if (nextAgent.state !== "hibernated") {
          setAgentHibernatedByUser(false);
        }
      } else if (event.method === "model.status") {
        const params = event.params as { ctxSize?: unknown } | null | undefined;
        if (params && typeof params.ctxSize === "number" && params.ctxSize > 0) {
          setActiveModelCtxSize(params.ctxSize);
        } else {
          setActiveModelCtxSize(null);
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [client]);

  const persistLayoutPatch = useCallback(
    (patch: UiPreferencesPatch) => {
      void client.call("settings.set", patch).catch(() => undefined);
    },
    [client],
  );

  const handleSelectMode = useCallback(
    (nextMode: WorkbenchMode) => {
      userModifiedPrefsRef.current.mode = true;
      setSettingsOpen(false);
      setMode(nextMode);
      if (nextMode === "app") {
        setAgentsMounted(true);
      } else {
        setIdeMounted(true);
      }
      persistLayoutPatch({ lastWorkbenchMode: nextMode });
    },
    [persistLayoutPatch],
  );

  const handleToggleSidebar = useCallback(() => {
    userModifiedPrefsRef.current.sidebarVisible = true;
    setSidebarVisible((prev) => {
      const next = !prev;
      persistLayoutPatch({ sidebarVisible: next });
      return next;
    });
  }, [persistLayoutPatch]);

  const handleToggleAgentPanel = useCallback(() => {
    if (modeRef.current === "app") {
      setAgentsDockOpen((prev) => !prev);
      return;
    }
    if (modeRef.current === "ide-only") {
      userModifiedPrefsRef.current.mode = true;
      userModifiedPrefsRef.current.agentPanelOpen = true;
      setSettingsOpen(false);
      setMode("ide");
      setIdeMounted(true);
      setAgentPanelOpen(true);
      persistLayoutPatch({ lastWorkbenchMode: "ide", agentPanelOpen: true });
      return;
    }
    userModifiedPrefsRef.current.agentPanelOpen = true;
    setAgentPanelOpen((prev) => {
      const next = !prev;
      persistLayoutPatch({ agentPanelOpen: next });
      return next;
    });
  }, [persistLayoutPatch]);

  const handleSelectDockTab = useCallback(
    (nextTab: IdeDockTab) => {
      userModifiedPrefsRef.current.dockTab = true;
      setDockTab(nextTab);
      persistLayoutPatch({ dockTab: nextTab });
    },
    [persistLayoutPatch],
  );

  const handleChangeDockWidth = useCallback(
    (nextWidth: number) => {
      const clamped = Math.max(280, Math.min(680, Math.round(nextWidth)));
      userModifiedPrefsRef.current.dockWidth = true;
      setDockWidth(clamped);
      persistLayoutPatch({ dockWidth: clamped });
    },
    [persistLayoutPatch],
  );

  const handleOpenDockPanel = useCallback(
    (tab: IdeDockTab) => {
      setSettingsOpen(false);
      handleSelectDockTab(tab);
      if (modeRef.current === "app") {
        setAgentsDockOpen(true);
      } else {
        if (modeRef.current === "ide-only") {
          handleSelectMode("ide");
        }
        userModifiedPrefsRef.current.agentPanelOpen = true;
        setAgentPanelOpen(true);
        persistLayoutPatch({ agentPanelOpen: true });
      }
    },
    [handleSelectDockTab, handleSelectMode, persistLayoutPatch],
  );

  const dispatchShellShortcutAction = useCallback(
    (action: string) => {
      if (action === "command-palette") {
        setCommandPaletteOpen((prev) => !prev);
      } else if (action === "toggle-settings") {
        setSettingsOpen((prev) => !prev);
      } else if (action === "open-folder") {
        openFolderRef.current();
      } else if (action === "mode-ide") {
        handleSelectMode("ide");
      } else if (action === "mode-ide-only") {
        handleSelectMode("ide-only");
      } else if (action === "mode-agents") {
        handleSelectMode("app");
      } else if (action === "toggle-mode") {
        handleSelectMode(modeRef.current === "app" ? "ide" : "app");
      } else if (action === "toggle-sidebar") {
        handleToggleSidebar();
      } else if (action === "toggle-agent-panel") {
        handleToggleAgentPanel();
      } else if (action === "cursor-inline") {
        setCursorOverlayTab("inline");
        setCursorOverlayOpen(true);
      } else if (action === "cursor-composer") {
        setCursorOverlayTab("composer");
        setCursorOverlayOpen(true);
      } else if (action === "terminal-deck" || action === "open-terminals") {
        handleOpenDockPanel("terminals");
      } else if (action === "browser-preview") {
        handleOpenDockPanel("preview");
      } else if (action === "spec-graph") {
        handleOpenDockPanel("specs");
      } else if (action === "worktrees") {
        handleOpenDockPanel("worktrees");
      } else if (action === "model-hub") {
        setSettingsSection("modelos");
        setSettingsOpen(true);
      }
    },
    [handleOpenDockPanel, handleSelectMode, handleToggleAgentPanel, handleToggleSidebar],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey)) return;

      const key = event.key.toLowerCase();
      const code = event.code;

      if (!event.altKey) {
        if (event.shiftKey && key === "p") {
          event.preventDefault();
          dispatchShellShortcutAction("command-palette");
          return;
        }
        if ((!event.shiftKey && key === ",") || (event.shiftKey && key === "j")) {
          event.preventDefault();
          dispatchShellShortcutAction("toggle-settings");
          return;
        }
        if (!event.shiftKey && key === "o") {
          event.preventDefault();
          dispatchShellShortcutAction("open-folder");
          return;
        }
        if (!event.shiftKey && key === "s" && canRelaySaveRef.current) {
          const ideFrame = document.querySelector<HTMLIFrameElement>("iframe.gaolda-ide-frame");
          if (ideFrame?.contentWindow && ideFrame.src) {
            event.preventDefault();
            try {
              const targetOrigin = new URL(ideFrame.src, window.location.href).origin;
              ideFrame.contentWindow.postMessage(
                { type: "gaolda:theia-command", commandId: "core.save" },
                targetOrigin,
              );
            } catch {
              // Ignore invalid IDE iframe URLs
            }
          }
        }
        return;
      }

      if (event.shiftKey) return;
      if (key === "1" || code === "Digit1") {
        event.preventDefault();
        dispatchShellShortcutAction("mode-ide");
      } else if (key === "2" || code === "Digit2") {
        event.preventDefault();
        dispatchShellShortcutAction("mode-ide-only");
      } else if (key === "3" || code === "Digit3") {
        event.preventDefault();
        dispatchShellShortcutAction("mode-agents");
      } else if (key === "b" || code === "KeyB") {
        event.preventDefault();
        dispatchShellShortcutAction("toggle-sidebar");
      } else if (key === "l" || code === "KeyL") {
        event.preventDefault();
        dispatchShellShortcutAction("toggle-agent-panel");
      } else if (key === "k" || code === "KeyK") {
        event.preventDefault();
        dispatchShellShortcutAction("cursor-inline");
      } else if (key === "i" || code === "KeyI") {
        event.preventDefault();
        dispatchShellShortcutAction("cursor-composer");
      } else if (key === "j" || code === "KeyJ") {
        event.preventDefault();
        dispatchShellShortcutAction("terminal-deck");
      } else if (key === "p" || code === "KeyP") {
        event.preventDefault();
        dispatchShellShortcutAction("browser-preview");
      } else if (key === "g" || code === "KeyG") {
        event.preventDefault();
        dispatchShellShortcutAction("spec-graph");
      } else if (key === "w" || code === "KeyW") {
        event.preventDefault();
        dispatchShellShortcutAction("worktrees");
      } else if (key === "m" || code === "KeyM") {
        event.preventDefault();
        dispatchShellShortcutAction("model-hub");
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [dispatchShellShortcutAction]);

  useEffect(() => {
    const allowedOrigins = new Set<string>();
    for (const rawUrl of [agentStatus.url, ideStatus.url]) {
      if (!rawUrl) continue;
      try {
        allowedOrigins.add(new URL(rawUrl).origin);
      } catch {
        // Ignore invalid URL
      }
    }
    if (allowedOrigins.size === 0) return;

    function writeTextToHostClipboard(text: string): void {
      const legacyExecCopy = (): void => {
        try {
          if (!document.body) return;
          const active = document.activeElement as HTMLElement | null;
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.cssText =
            "position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;";
          document.body.appendChild(ta);
          ta.focus({ preventScroll: true });
          ta.select();
          ta.setSelectionRange(0, text.length);
          document.execCommand?.("copy");
          document.body.removeChild(ta);
          if (active && typeof active.focus === "function" && active !== document.body) {
            try {
              active.focus({ preventScroll: true });
            } catch {
              // Ignore focus restore errors
            }
          }
        } catch {
          // Ignore legacy copy fallback errors
        }
      };

      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).catch(() => {
          legacyExecCopy();
        });
      } else {
        legacyExecCopy();
      }
    }

    function handleIframeMessage(event: MessageEvent): void {
      if (!allowedOrigins.has(event.origin)) return;
      const data = event.data as {
        type?: unknown;
        action?: unknown;
        text?: unknown;
        url?: unknown;
        leftOpen?: unknown;
        bottomOpen?: unknown;
      } | null;
      if (!data || typeof data !== "object") {
        return;
      }
      if (data.type === "gaolda:clipboard-write") {
        if (typeof data.text === "string") {
          writeTextToHostClipboard(data.text);
        }
        return;
      }
      if (data.type === "gaolda:shortcut" && typeof data.action === "string") {
        dispatchShellShortcutAction(data.action);
        return;
      }
      if (data.type === "gaolda:open-external" && typeof data.url === "string") {
        void openExternalUrl(data.url);
        return;
      }
      if (data.type === "gaolda:theia-layout") {
        if (typeof data.leftOpen === "boolean") {
          setTheiaLeftOpen(data.leftOpen);
        }
        if (typeof data.bottomOpen === "boolean") {
          setTheiaBottomOpen(data.bottomOpen);
        }
      }
    }

    window.addEventListener("message", handleIframeMessage);
    return () => {
      window.removeEventListener("message", handleIframeMessage);
    };
  }, [agentStatus.url, ideStatus.url, dispatchShellShortcutAction]);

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
        setIdeHibernatedByUser(false);
        setActiveProjectId(registered.id);
        void client
          .call("settings.set", { lastActiveProjectId: registered.id, workspaceClosed: false })
          .catch(() => undefined);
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
      setIdeHibernatedByUser(false);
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
        setIdeHibernatedByUser(true);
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
      setAgentHibernatedByUser(false);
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
        setAgentHibernatedByUser(true);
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

  const handleSelectProject = useCallback(
    (projectId: string) => {
      setWorkspaceClosed(false);
      setIdeHibernatedByUser(false);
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

  const handleOpenInIde = useCallback(
    (projectId: string) => {
      userModifiedPrefsRef.current.mode = true;
      setWorkspaceClosed(false);
      setIdeHibernatedByUser(false);
      setActiveProjectId(projectId);
      setSettingsOpen(false);
      setMode("ide");
      setIdeMounted(true);
      persistLayoutPatch({
        lastActiveProjectId: projectId,
        workspaceClosed: false,
        lastWorkbenchMode: "ide",
      });
    },
    [persistLayoutPatch],
  );

  const handleOpenSettings = useCallback((section?: SettingsSection, modelTab?: ModelHubTab) => {
    if (section !== undefined) {
      setSettingsSection(section);
    }
    setModelHubInitialTab(modelTab);
    setSettingsOpen(true);
  }, []);

  const handleToggleSettings = useCallback(() => {
    setSettingsOpen((prev) => !prev);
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

  // Hybrid A+B: collapsing the rail (`⌘⌥B`) in Agents mode enters focus mode;
  // in active IDE mode, the embedded IDE already provides the primary Activity Bar,
  // so hiding the duplicate outer rail keeps a single unified workbench chrome.
  const agentsFocusMode = mode === "app" && !settingsOpen && !sidebarVisible;
  const ideModeActive = mode === "ide" || mode === "ide-only";
  const ideUnifiedChrome =
    ideModeActive && !settingsOpen && activeProject !== null && ideStatus.state === "ready";
  const hideOuterRail = agentsFocusMode || ideUnifiedChrome;

  const sendTheiaAction = useCallback(
    (action: "toggle-left-sidebar" | "toggle-bottom-panel" | "focus-extensions"): boolean => {
      if (!ideStatus.url || typeof document === "undefined") {
        return false;
      }
      const iframe = document.querySelector<HTMLIFrameElement>("iframe.gaolda-ide-frame");
      if (!iframe?.contentWindow) {
        return false;
      }
      try {
        const targetOrigin = new URL(ideStatus.url).origin;
        iframe.contentWindow.postMessage({ type: "gaolda:theia-action", action }, targetOrigin);
        return true;
      } catch {
        return false;
      }
    },
    [ideStatus.url],
  );

  const sendTheiaCommand = useCallback(
    (commandId: string, fallbackCommandIds?: readonly string[]): boolean => {
      if (!ideStatus.url || typeof document === "undefined") {
        return false;
      }
      const iframe = document.querySelector<HTMLIFrameElement>("iframe.gaolda-ide-frame");
      if (!iframe?.contentWindow) {
        return false;
      }
      try {
        const targetOrigin = new URL(ideStatus.url).origin;
        iframe.contentWindow.postMessage(
          {
            type: "gaolda:theia-command",
            commandId,
            ...(fallbackCommandIds && fallbackCommandIds.length > 0 ? { fallbackCommandIds } : {}),
          },
          targetOrigin,
        );
        return true;
      } catch {
        return false;
      }
    },
    [ideStatus.url],
  );

  const handleTopBarToggleSidebar = useCallback(() => {
    if (ideUnifiedChrome && sendTheiaAction("toggle-left-sidebar")) {
      setTheiaLeftOpen((prev) => !prev);
      return;
    }
    handleToggleSidebar();
  }, [handleToggleSidebar, ideUnifiedChrome, sendTheiaAction]);

  const handleTopBarToggleBottomPanel = useCallback(() => {
    if (ideUnifiedChrome && sendTheiaAction("toggle-bottom-panel")) {
      setTheiaBottomOpen((prev) => !prev);
      return;
    }
    if ((mode === "app" ? agentsDockOpen : agentPanelOpen) && dockTab === "terminals") {
      handleToggleAgentPanel();
      return;
    }
    handleOpenDockPanel("terminals");
  }, [
    agentPanelOpen,
    agentsDockOpen,
    dockTab,
    handleOpenDockPanel,
    handleToggleAgentPanel,
    ideUnifiedChrome,
    mode,
    sendTheiaAction,
  ]);

  const handleTopBarOpenExtensions = useCallback(() => {
    if (ideUnifiedChrome && sendTheiaAction("focus-extensions")) {
      setTheiaLeftOpen(true);
      return;
    }
    handleOpenSettings("extensiones");
  }, [handleOpenSettings, ideUnifiedChrome, sendTheiaAction]);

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
          } else if (action === "file.onboarding" || action === "help.welcome") {
            setSettingsOpen(false);
            setOnboardingOpen(true);
          } else if (action === "view.command_palette" || action === "help.command_palette") {
            setCommandPaletteOpen((prev) => !prev);
          } else if (action === "view.mode_ide") {
            handleSelectMode("ide");
          } else if (action === "view.mode_ide_only") {
            handleSelectMode("ide-only");
          } else if (action === "view.mode_agents") {
            handleSelectMode("app");
          } else if (action === "view.toggle_mode") {
            handleSelectMode(modeRef.current === "app" ? "ide" : "app");
          } else if (action === "view.toggle_sidebar") {
            handleTopBarToggleSidebar();
          } else if (action === "view.toggle_agent_panel") {
            handleToggleAgentPanel();
          } else if (action === "view.toggle_panel") {
            handleTopBarToggleBottomPanel();
          } else if (action === "view.extensions") {
            if (activeProject && ideStatus.url) {
              setSettingsOpen(false);
              if (modeRef.current === "app") {
                handleSelectMode("ide");
              }
              if (!sendTheiaCommand("vsxExtensions.toggle")) {
                sendTheiaAction("focus-extensions");
              }
              setTheiaLeftOpen(true);
            } else {
              handleOpenSettings("extensiones");
            }
          } else if (action === "view.cursor_inline") {
            setCursorOverlayTab("inline");
            setCursorOverlayOpen(true);
          } else if (action === "view.cursor_composer") {
            setCursorOverlayTab("composer");
            setCursorOverlayOpen(true);
          } else if (action === "terminal.deck") {
            if (activeProject) {
              handleOpenDockPanel("terminals");
            } else {
              handleOpenSettings("agentes");
            }
          } else if (action === "terminal.new" || action === "terminal.split") {
            const spec = THEIA_MENU_COMMAND_MAP[action];
            if (spec && activeProject && ideStatus.url) {
              setSettingsOpen(false);
              if (modeRef.current === "app") {
                handleSelectMode("ide");
              }
              if (sendTheiaCommand(spec.commandId, spec.fallbackCommandIds)) {
                return;
              }
            }
            if (activeProject) {
              handleOpenDockPanel("terminals");
            } else {
              handleOpenSettings("agentes");
            }
          } else if (action === "view.browser_preview") {
            if (activeProject) {
              handleOpenDockPanel("preview");
            } else {
              handleOpenSettings("browser-preview");
            }
          } else if (action === "view.spec_graph") {
            if (activeProject) {
              handleOpenDockPanel("specs");
            } else {
              handleOpenSettings("spec-graph");
            }
          } else if (action === "view.worktrees") {
            if (activeProject) {
              handleOpenDockPanel("worktrees");
            } else {
              handleOpenSettings("agentes");
            }
          } else if (action === "view.model_hub") {
            handleOpenSettings("modelos");
          } else {
            const spec = THEIA_MENU_COMMAND_MAP[action];
            if (!spec) {
              return;
            }
            if (activeProject && ideStatus.url) {
              setSettingsOpen(false);
              if (modeRef.current === "app") {
                handleSelectMode("ide");
              }
              sendTheiaCommand(spec.commandId, spec.fallbackCommandIds);
              return;
            }
            if (action === "file.open_file") {
              handleTopBarAddProject();
            } else if (action === "app.color_theme" || action === "app.icon_theme") {
              handleOpenSettings("general");
            } else if (activeProject) {
              handleSelectMode("ide");
            }
          }
        }),
      )
      .then((fn) => {
        if (disposed) {
          void Promise.resolve()
            .then(() => fn())
            .catch(() => undefined);
        } else {
          unlisten = fn;
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      if (unlisten) {
        const stop = unlisten;
        unlisten = null;
        void Promise.resolve()
          .then(() => stop())
          .catch(() => undefined);
      }
    };
  }, [
    activeProject,
    handleCloseFolder,
    handleHibernateIde,
    handleOpenDockPanel,
    handleOpenSettings,
    handleSelectMode,
    handleToggleAgentPanel,
    handleTopBarAddProject,
    handleTopBarToggleBottomPanel,
    handleTopBarToggleSidebar,
    ideStatus.url,
    sendTheiaAction,
    sendTheiaCommand,
  ]);

  const paletteActions = useMemo<CommandPaletteAction[]>(() => {
    const c = messages.commandPalette.categories;
    const a = messages.commandPalette.actions;
    const list: CommandPaletteAction[] = [
      {
        id: "mode-ide",
        label: a.modeIde,
        category: c.modes,
        shortcut: formatShortcut("mod+alt+1"),
        keywords: ["ide", "agents", "split", "dual", "editor"],
        run: () => handleSelectMode("ide"),
      },
      {
        id: "mode-ide-only",
        label: a.modeIdeOnly,
        category: c.modes,
        shortcut: formatShortcut("mod+alt+2"),
        keywords: ["solo ide", "ide only", "pure", "editor", "sin ia"],
        run: () => handleSelectMode("ide-only"),
      },
      {
        id: "mode-agents",
        label: a.modeAgents,
        category: c.modes,
        shortcut: formatShortcut("mod+alt+3"),
        keywords: ["agents", "chat", "ai", "dsh"],
        run: () => handleSelectMode("app"),
      },
      {
        id: "open-folder",
        label: a.openFolder,
        category: c.workspace,
        shortcut: formatShortcut("mod+o"),
        keywords: ["folder", "carpeta", "repo", "project"],
        run: () => handleTopBarAddProject(),
      },
      {
        id: "close-folder",
        label: a.closeFolder,
        category: c.workspace,
        disabled: !activeProject,
        keywords: ["close", "cerrar", "welcome"],
        run: () => handleCloseFolder(),
      },
      ...projects.map((project) => ({
        id: `project-${project.id}`,
        label: `${a.switchProjectPrefix} ${project.name}`,
        subtitle: project.path,
        category: c.workspace,
        keywords: ["project", "repo", project.name, project.path],
        run: () => handleSelectProject(project.id),
      })),
      {
        id: "toggle-sidebar",
        label: a.toggleSidebar,
        category: c.panels,
        shortcut: formatShortcut("mod+alt+b"),
        keywords: ["sidebar", "focus", "rail"],
        run: () => handleToggleSidebar(),
      },
      {
        id: "toggle-dock",
        label: a.toggleDock,
        category: c.panels,
        shortcut: formatShortcut("mod+alt+l"),
        keywords: ["dock", "panel", "agents"],
        run: () => handleToggleAgentPanel(),
      },
      {
        id: "open-terminals",
        label: a.openTerminals,
        category: c.panels,
        shortcut: formatShortcut("mod+alt+j"),
        keywords: ["terminal", "pty", "cli", "opencode", "claude", "codex", "agy"],
        run: () =>
          activeProject ? handleOpenDockPanel("terminals") : handleOpenSettings("agentes"),
      },
      {
        id: "open-preview",
        label: a.openPreview,
        category: c.panels,
        shortcut: formatShortcut("mod+alt+p"),
        keywords: ["browser", "preview", "cdp", "web"],
        run: () =>
          activeProject ? handleOpenDockPanel("preview") : handleOpenSettings("browser-preview"),
      },
      {
        id: "open-specs",
        label: a.openSpecs,
        category: c.panels,
        shortcut: formatShortcut("mod+alt+g"),
        keywords: ["spec", "dag", "graph"],
        run: () =>
          activeProject ? handleOpenDockPanel("specs") : handleOpenSettings("spec-graph"),
      },
      {
        id: "open-worktrees",
        label: a.openWorktrees,
        category: c.panels,
        shortcut: formatShortcut("mod+alt+w"),
        keywords: ["worktree", "git", "branch", "fleet"],
        run: () =>
          activeProject ? handleOpenDockPanel("worktrees") : handleOpenSettings("agentes"),
      },
      {
        id: "cursor-inline",
        label: a.openInlineEdit,
        category: c.ai,
        shortcut: formatShortcut("mod+alt+k"),
        keywords: ["inline", "edit", "diff", "ai"],
        run: () => {
          setCursorOverlayTab("inline");
          setCursorOverlayOpen(true);
        },
      },
      {
        id: "cursor-composer",
        label: a.openComposer,
        category: c.ai,
        shortcut: formatShortcut("mod+alt+i"),
        keywords: ["composer", "context", "multi-file", "ai"],
        run: () => {
          setCursorOverlayTab("composer");
          setCursorOverlayOpen(true);
        },
      },
      {
        id: "open-models",
        label: a.openModels,
        category: c.ai,
        shortcut: formatShortcut("mod+alt+m"),
        keywords: ["model", "hub", "gguf", "ollama", "api key", "cloud"],
        run: () => handleOpenSettings("modelos"),
      },
      {
        id: "toggle-theme",
        label: a.toggleTheme,
        category: c.appearance,
        keywords: ["theme", "dark", "light", "oscuro", "claro"],
        run: () =>
          void persistPreferences({
            theme: theme === "gaolda-dark" ? "gaolda-light" : "gaolda-dark",
          }),
      },
      {
        id: "toggle-offline",
        label: a.toggleOffline,
        category: c.appearance,
        keywords: ["offline", "privacy", "local"],
        run: () => void persistPreferences({ offlineMode: !offlineMode }),
      },
      {
        id: "hibernate-ide",
        label: a.hibernateIde,
        category: c.system,
        disabled: ideStatus.state === "hibernated",
        keywords: ["hibernate", "ram", "ide", "memory"],
        run: () => void handleHibernateIde().catch(() => undefined),
      },
      {
        id: "hibernate-agents",
        label: a.hibernateAgents,
        category: c.system,
        disabled: agentStatus.state === "hibernated",
        keywords: ["hibernate", "ram", "agents", "memory"],
        run: () => void handleHibernateAgent().catch(() => undefined),
      },
      {
        id: "open-settings",
        label: a.openSettings,
        category: c.system,
        shortcut: formatShortcut("mod+,"),
        keywords: ["settings", "ajustes", "preferences"],
        run: () => handleOpenSettings("general"),
      },
      {
        id: "open-onboarding",
        label: a.openOnboarding,
        category: c.system,
        keywords: ["onboarding", "wizard", "import", "asistente"],
        run: () => {
          setSettingsOpen(false);
          setOnboardingOpen(true);
        },
      },
    ];
    return list;
  }, [
    activeProject,
    agentStatus.state,
    handleCloseFolder,
    handleHibernateAgent,
    handleHibernateIde,
    handleOpenDockPanel,
    handleOpenSettings,
    handleSelectMode,
    handleSelectProject,
    handleToggleAgentPanel,
    handleToggleSidebar,
    handleTopBarAddProject,
    ideStatus.state,
    messages.commandPalette,
    offlineMode,
    persistPreferences,
    projects,
    theme,
  ]);

  const effectiveTopBarSidebarVisible = ideUnifiedChrome ? theiaLeftOpen : sidebarVisible;
  const effectiveTopBarBottomOpen = ideUnifiedChrome
    ? theiaBottomOpen
    : (mode === "app" ? agentsDockOpen : mode === "ide" && agentPanelOpen) &&
      dockTab === "terminals";
  const effectiveTopBarRightOpen =
    mode === "app" ? agentsDockOpen : mode === "ide" ? agentPanelOpen : false;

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
        sidebarVisible={effectiveTopBarSidebarVisible}
        onToggleSidebar={handleTopBarToggleSidebar}
        bottomPanelOpen={effectiveTopBarBottomOpen}
        onToggleBottomPanel={handleTopBarToggleBottomPanel}
        agentPanelOpen={effectiveTopBarRightOpen}
        onToggleAgentPanel={handleToggleAgentPanel}
        onOpenExtensions={handleTopBarOpenExtensions}
        canHibernateIde={
          !settingsOpen && ideModeActive && activeProject !== null && ideStatus.state === "ready"
        }
        onHibernateIde={() => {
          void handleHibernateIde().catch(() => undefined);
        }}
        canHibernateAgents={!settingsOpen && agentStatus.state === "ready"}
        onHibernateAgents={() => {
          void handleHibernateAgent().catch(() => undefined);
        }}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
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
          {settingsOpen && (
            <SettingsView
              client={client}
              pickFile={effectivePickFile}
              activeSection={settingsSection}
              onSelectSection={(sec) => {
                setModelHubInitialTab(undefined);
                setSettingsSection(sec);
              }}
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
                setIdeHibernatedByUser(false);
                setIdeStatus(normalizeIdeStatus(nextIdeStatus));
                setSettingsOpen(false);
                handleSelectMode("ide");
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
              {...(modelHubInitialTab !== undefined
                ? { initialModelHubTab: modelHubInitialTab }
                : {})}
              autoCheckUpdates={autoCheckUpdatesPending}
              onAutoCheckUpdatesHandled={handleAutoCheckUpdatesHandled}
              messages={messages}
            />
          )}

          {agentsMounted && (
            <div
              className={`gaolda-pane-slot ${!settingsOpen && mode === "app" ? "" : "gaolda-pane--hidden"}`}
              aria-hidden={settingsOpen || mode !== "app"}
              style={settingsOpen || mode !== "app" ? { display: "none" } : undefined}
            >
              <ModeAppView
                client={client}
                theme={theme}
                offlineMode={offlineMode}
                activeModelCtxSize={activeModelCtxSize}
                isActive={!settingsOpen && mode === "app"}
                renderAgentIframe={mode === "app"}
                agentHibernatedByUser={agentHibernatedByUser}
                projects={projects}
                activeProjectId={activeProject?.id ?? null}
                agentStatus={agentStatus}
                showAddRepoForm={showAddRepoForm}
                dockOpen={agentsDockOpen}
                onToggleDock={() => setAgentsDockOpen((prev) => !prev)}
                onOpenDock={() => setAgentsDockOpen(true)}
                dockTab={dockTab}
                onSelectDockTab={handleSelectDockTab}
                dockWidth={dockWidth}
                onPromotedWorktreeToIde={(nextIdeStatus) => {
                  setWorkspaceClosed(false);
                  setIdeHibernatedByUser(false);
                  setIdeStatus(normalizeIdeStatus(nextIdeStatus));
                  setSettingsOpen(false);
                  handleSelectMode("ide");
                }}
                busy={busy}
                errorMessage={errorMessage}
                onCloseAddRepoForm={() => setShowAddRepoForm(false)}
                onOpenInIde={handleOpenInIde}
                onRegisterProject={handleRegisterProject}
                onEnsureAgent={handleEnsureAgent}
                onHibernateAgent={handleHibernateAgent}
                messages={messages}
              />
            </div>
          )}

          {ideMounted && (
            <div
              className={`gaolda-pane-slot ${!settingsOpen && ideModeActive ? "" : "gaolda-pane--hidden"}`}
              aria-hidden={settingsOpen || !ideModeActive}
              style={settingsOpen || !ideModeActive ? { display: "none" } : undefined}
            >
              <LazyIdeFrame
                client={client}
                offlineMode={offlineMode}
                activeModelCtxSize={activeModelCtxSize}
                isActive={!settingsOpen && ideModeActive}
                allowAgentDock={mode === "ide"}
                ideHibernatedByUser={ideHibernatedByUser}
                agentHibernatedByUser={agentHibernatedByUser}
                activeProject={activeProject}
                projects={projects}
                onSelectProject={handleSelectProject}
                ideStatus={ideStatus}
                agentStatus={agentStatus}
                agentPanelOpen={agentPanelOpen}
                onToggleAgentPanel={handleToggleAgentPanel}
                onOpenAgentPanel={() => {
                  userModifiedPrefsRef.current.agentPanelOpen = true;
                  setAgentPanelOpen(true);
                  persistLayoutPatch({ agentPanelOpen: true });
                }}
                dockTab={dockTab}
                onSelectDockTab={handleSelectDockTab}
                dockWidth={dockWidth}
                onChangeDockWidth={handleChangeDockWidth}
                onPromotedWorktreeToIde={(nextIdeStatus) => {
                  setWorkspaceClosed(false);
                  setIdeHibernatedByUser(false);
                  setIdeStatus(normalizeIdeStatus(nextIdeStatus));
                  setSettingsOpen(false);
                  handleSelectMode("ide");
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
            </div>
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

      <CommandPalette
        open={commandPaletteOpen}
        actions={paletteActions}
        onClose={() => setCommandPaletteOpen(false)}
        messages={messages}
      />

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
        onOpenCloudSetup={async () => {
          setOnboardingOpen(false);
          await persistPreferences({ onboardingCompleted: true });
          handleOpenSettings("modelos", "cloud");
        }}
        onComplete={async () => {
          setOnboardingOpen(false);
          if (startupMode !== "remember") {
            handleSelectMode(startupMode);
          }
          await persistPreferences({ onboardingCompleted: true });
        }}
        {...(effectivePickFolder ? { pickFolder: effectivePickFolder } : {})}
        messages={messages}
      />
    </div>
  );
}
