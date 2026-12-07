import type { AgentHostStatus, DockTabId, ThemeId } from "@gaolda/contracts";
import {
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Messages } from "../i18n/messages.js";
import type { DaemonClient, IdeHostStatus, Project } from "../services/daemonClient.js";
import { formatShortcut } from "../utils/shortcuts.js";
import { BrowserPreviewPanel } from "./BrowserPreviewPanel.js";
import { CamaraAbiertaMark } from "./CamaraAbiertaMark.js";
import { MultiTerminalDeck } from "./MultiTerminalDeck.js";
import type { SettingsSection } from "./SettingsView.js";
import { SpecGraphView } from "./SpecGraphView.js";
import { WorktreeFleetPanel } from "./WorktreeFleetPanel.js";

export type IdeDockTab = DockTabId;

const DOCK_WIDTH_STORAGE_KEY = "gaolda.ideDockWidth";
const DEFAULT_DOCK_WIDTH = 440;
const MIN_DOCK_WIDTH = 280;
const MAX_DOCK_WIDTH = 960;

function computeMaxDockWidth(): number {
  if (
    typeof window !== "undefined" &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth > 0
  ) {
    return Math.max(480, Math.min(MAX_DOCK_WIDTH, Math.round(window.innerWidth * 0.65)));
  }
  return MAX_DOCK_WIDTH;
}

function readInitialDockWidth(): number {
  const maxWidth = computeMaxDockWidth();
  try {
    const raw = window.localStorage.getItem(DOCK_WIDTH_STORAGE_KEY);
    if (raw) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed)) {
        return Math.max(MIN_DOCK_WIDTH, Math.min(maxWidth, parsed));
      }
    }
  } catch {
    // Ignore storage access errors
  }
  if (
    typeof window !== "undefined" &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth >= 960
  ) {
    return Math.max(400, Math.min(520, Math.round(window.innerWidth * 0.34)));
  }
  return DEFAULT_DOCK_WIDTH;
}

function collapseDotSegments(segments: readonly string[], allowLeadingParent: boolean): string[] {
  const stack: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (allowLeadingParent) {
        stack.push("..");
      }
      continue;
    }
    stack.push(segment);
  }
  return stack;
}

function normalizeComparablePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    return "";
  }
  const nfc = trimmed.normalize("NFC").replaceAll("\\", "/");
  if (/^\/\/[^/]/.test(nfc)) {
    const collapsed = `//${nfc.slice(2).replace(/\/{2,}/g, "/")}`;
    const parts = collapsed.slice(2).split("/").filter(Boolean);
    if (parts.length <= 1) {
      return parts.length === 1 ? `//${parts[0]}` : "//";
    }
    const uncRoot = `//${parts[0]}/${parts[1]}`;
    const rest = collapseDotSegments(parts.slice(2), false);
    return rest.length > 0 ? `${uncRoot}/${rest.join("/")}` : uncRoot;
  }

  const collapsed = nfc.replace(/\/{2,}/g, "/");
  const driveAbsMatch = /^([A-Za-z]:)\/(.*)$/.exec(collapsed);
  if (driveAbsMatch) {
    const drive = driveAbsMatch[1] ?? "";
    const rest = collapseDotSegments((driveAbsMatch[2] ?? "").split("/"), false);
    return rest.length > 0 ? `${drive}/${rest.join("/")}` : `${drive}/`;
  }

  if (collapsed.startsWith("/")) {
    const rest = collapseDotSegments(collapsed.slice(1).split("/"), false);
    return rest.length > 0 ? `/${rest.join("/")}` : "/";
  }

  const rest = collapseDotSegments(collapsed.split("/"), true);
  return rest.length > 0 ? rest.join("/") : ".";
}

export interface LazyIdeFrameProps {
  client?: DaemonClient;
  offlineMode?: boolean;
  activeModelCtxSize?: number | null;
  isActive?: boolean;
  allowAgentDock?: boolean;
  ideHibernatedByUser?: boolean;
  agentHibernatedByUser?: boolean;
  activeProject: Project | null;
  projects?: Project[];
  onSelectProject?: (projectId: string) => void;
  ideStatus: IdeHostStatus;
  agentStatus?: AgentHostStatus;
  agentPanelOpen?: boolean;
  onToggleAgentPanel?: () => void;
  onOpenAgentPanel?: () => void;
  dockTab?: IdeDockTab;
  onSelectDockTab?: (tab: IdeDockTab) => void;
  dockWidth?: number;
  onChangeDockWidth?: (width: number) => void;
  onPromotedWorktreeToIde?: (ideStatus: IdeHostStatus) => void;
  onEnsureAgent?: (projectId?: string) => Promise<void>;
  onClearAgentSessions?: () => Promise<void>;
  theme: ThemeId;
  sidebarVisible: boolean;
  busy: boolean;
  errorMessage: string | null;
  onEnsureIde: (projectId: string) => Promise<void>;
  onHibernateIde: () => Promise<void>;
  onRegisterProject: (path: string, name?: string) => Promise<boolean>;
  onGoToAgents: () => void;
  onOpenSettings: (section?: SettingsSection) => void;
  pickFolder?: () => Promise<string | null>;
  messages: Messages;
}

export function LazyIdeFrame({
  client,
  offlineMode = false,
  activeModelCtxSize = null,
  isActive = true,
  allowAgentDock = true,
  ideHibernatedByUser = false,
  agentHibernatedByUser = false,
  activeProject,
  projects = [],
  onSelectProject,
  ideStatus,
  agentStatus,
  agentPanelOpen = true,
  onToggleAgentPanel,
  onOpenAgentPanel,
  dockTab: controlledDockTab,
  onSelectDockTab,
  dockWidth: controlledDockWidth,
  onChangeDockWidth,
  onPromotedWorktreeToIde,
  onEnsureAgent,
  onClearAgentSessions,
  theme,
  sidebarVisible: _sidebarVisible,
  busy,
  errorMessage,
  onEnsureIde,
  onHibernateIde,
  onRegisterProject,
  onGoToAgents,
  onOpenSettings,
  pickFolder,
  messages,
}: LazyIdeFrameProps) {
  const [hibernatedForProjectId, setHibernatedForProjectId] = useState<string | null>(null);
  const [ensuringProjectId, setEnsuringProjectId] = useState<string | null>(null);
  const [ensuredProjectId, setEnsuredProjectId] = useState<string | null>(null);
  const [hibernating, setHibernating] = useState(false);
  const [bootErrorState, setBootErrorState] = useState<{
    projectId: string;
    message: string;
  } | null>(null);
  const [hibernateErrorState, setHibernateErrorState] = useState<{
    projectId: string;
    message: string;
  } | null>(null);

  const [showManualForm, setShowManualForm] = useState(false);
  const [showAllWorkspaces, setShowAllWorkspaces] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [manualName, setManualName] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [agentDockEnsuring, setAgentDockEnsuring] = useState(false);
  const [agentDockError, setAgentDockError] = useState<string | null>(null);
  const [internalDockTab, setInternalDockTab] = useState<IdeDockTab>("agents");
  const [internalDockWidth, setInternalDockWidth] = useState<number>(readInitialDockWidth);
  const [resizingDock, setResizingDock] = useState(false);
  const dockWidth = controlledDockWidth ?? internalDockWidth;
  const setDockWidth = useCallback(
    (next: number | ((prev: number) => number)) => {
      const resolved = typeof next === "function" ? next(dockWidth) : next;
      const clamped = Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, Math.round(resolved)));
      setInternalDockWidth(clamped);
      onChangeDockWidth?.(clamped);
    },
    [dockWidth, onChangeDockWidth],
  );

  const activeDockTab = controlledDockTab ?? internalDockTab;
  const setActiveDockTab = useCallback(
    (next: IdeDockTab) => {
      if (onSelectDockTab) {
        onSelectDockTab(next);
      } else {
        setInternalDockTab(next);
      }
    },
    [onSelectDockTab],
  );

  const startDockResize = useCallback(
    (startEvent: ReactPointerEvent<HTMLDivElement>) => {
      startEvent.preventDefault();
      const startX = startEvent.clientX;
      const startWidth = dockWidth;
      setResizingDock(true);

      const handleMove = (moveEvent: PointerEvent) => {
        const delta = startX - moveEvent.clientX;
        const clamped = Math.max(
          MIN_DOCK_WIDTH,
          Math.min(computeMaxDockWidth(), startWidth + delta),
        );
        setDockWidth(clamped);
      };

      const handleUp = (upEvent: PointerEvent) => {
        const delta = startX - upEvent.clientX;
        const finalWidth = Math.max(
          MIN_DOCK_WIDTH,
          Math.min(computeMaxDockWidth(), startWidth + delta),
        );
        setDockWidth(finalWidth);
        setResizingDock(false);
        try {
          window.localStorage.setItem(DOCK_WIDTH_STORAGE_KEY, String(Math.round(finalWidth)));
        } catch {
          // Ignore storage access errors
        }
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
      };

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
    },
    [dockWidth, setDockWidth],
  );

  const lastRequestedProjectIdRef = useRef<string | null>(null);
  const lastRequestedAgentProjectIdRef = useRef<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(activeProject?.id ?? null);
  const activeProjectIdRef = useRef<string | null>(activeProject?.id ?? null);
  const ensureSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const activeProjectId = activeProject?.id ?? null;
  activeProjectIdRef.current = activeProjectId;

  if (prevProjectIdRef.current !== activeProjectId) {
    prevProjectIdRef.current = activeProjectId;
    lastRequestedProjectIdRef.current = null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setHibernatedForProjectId((curr) => (curr === activeProjectId ? curr : null));
    setEnsuredProjectId((curr) => (curr === activeProjectId ? curr : null));
    setBootErrorState((curr) => (curr?.projectId === activeProjectId ? curr : null));
    setHibernateErrorState((curr) => (curr?.projectId === activeProjectId ? curr : null));
    lastRequestedProjectIdRef.current = null;
  }, [activeProjectId]);

  useEffect(() => {
    if (ideStatus.state !== "hibernated") {
      setHibernatedForProjectId(null);
    } else {
      setHibernateErrorState(null);
    }
  }, [ideStatus.state]);

  const hibernatedManually =
    ideHibernatedByUser || (activeProjectId !== null && hibernatedForProjectId === activeProjectId);
  const bootError =
    activeProjectId !== null && bootErrorState?.projectId === activeProjectId
      ? bootErrorState.message
      : null;
  const hibernateError =
    activeProjectId !== null && hibernateErrorState?.projectId === activeProjectId
      ? hibernateErrorState.message
      : null;
  const isBusy = ensuringProjectId !== null || hibernating;

  const normalizedActivePath = activeProject ? normalizeComparablePath(activeProject.path) : null;
  const normalizedIdeWorkspace =
    ideStatus.workspacePath !== null ? normalizeComparablePath(ideStatus.workspacePath) : null;

  const isPromotedWorktreeOfActive =
    Boolean(ideStatus.activeWorktreeId) &&
    normalizedActivePath !== null &&
    normalizedIdeWorkspace !== null &&
    (normalizedIdeWorkspace === normalizedActivePath ||
      normalizedIdeWorkspace.startsWith(`${normalizedActivePath}/`));

  const workspaceMatchesActive =
    activeProject !== null &&
    (normalizedIdeWorkspace === null
      ? ensuredProjectId === activeProject.id
      : normalizedIdeWorkspace === normalizedActivePath || isPromotedWorktreeOfActive);

  const isReadyForActiveProject =
    !hibernatedManually &&
    !bootError &&
    ensuringProjectId === null &&
    ideStatus.state === "ready" &&
    ideStatus.url !== null &&
    workspaceMatchesActive;

  const startEnsure = useCallback(
    (projectId: string) => {
      const seq = ++ensureSeqRef.current;
      lastRequestedProjectIdRef.current = projectId;
      setEnsuringProjectId(projectId);
      setBootErrorState(null);
      setHibernateErrorState(null);
      void onEnsureIde(projectId)
        .then(() => {
          if (
            mountedRef.current &&
            ensureSeqRef.current === seq &&
            activeProjectIdRef.current === projectId
          ) {
            setEnsuredProjectId(projectId);
          }
        })
        .catch((err) => {
          if (
            mountedRef.current &&
            ensureSeqRef.current === seq &&
            activeProjectIdRef.current === projectId
          ) {
            setBootErrorState({
              projectId,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        })
        .finally(() => {
          if (mountedRef.current && ensureSeqRef.current === seq) {
            setEnsuringProjectId((curr) => (curr === projectId ? null : curr));
          }
        });
    },
    [onEnsureIde],
  );

  useEffect(() => {
    if (!isActive || !activeProject || hibernatedManually || hibernating) {
      return;
    }

    const alreadyMatchedByPath =
      ideStatus.state === "ready" &&
      ideStatus.url !== null &&
      normalizedIdeWorkspace !== null &&
      (normalizedIdeWorkspace === normalizedActivePath || isPromotedWorktreeOfActive);

    const alreadyRequestedThisProject = lastRequestedProjectIdRef.current === activeProject.id;

    if (alreadyMatchedByPath || alreadyRequestedThisProject) {
      return;
    }

    startEnsure(activeProject.id);
  }, [
    isActive,
    activeProject,
    hibernatedManually,
    hibernating,
    ideStatus.state,
    ideStatus.url,
    isPromotedWorktreeOfActive,
    normalizedActivePath,
    normalizedIdeWorkspace,
    startEnsure,
  ]);

  useEffect(() => {
    if (
      !isActive ||
      !allowAgentDock ||
      agentHibernatedByUser ||
      !activeProject ||
      !isReadyForActiveProject ||
      !agentPanelOpen ||
      activeDockTab !== "agents" ||
      !onEnsureAgent ||
      !agentStatus
    ) {
      return;
    }

    const agentMatchesReady =
      agentStatus.state === "ready" &&
      agentStatus.url !== null &&
      agentStatus.workspacePath === activeProject.path;

    if (
      agentMatchesReady ||
      agentStatus.state === "booting" ||
      lastRequestedAgentProjectIdRef.current === activeProject.id
    ) {
      return;
    }

    lastRequestedAgentProjectIdRef.current = activeProject.id;
    setAgentDockEnsuring(true);
    setAgentDockError(null);
    void onEnsureAgent(activeProject.id)
      .catch((err) => {
        if (mountedRef.current) {
          setAgentDockError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setAgentDockEnsuring(false);
        }
      });
  }, [
    isActive,
    allowAgentDock,
    agentHibernatedByUser,
    activeProject,
    activeDockTab,
    agentPanelOpen,
    agentStatus,
    isReadyForActiveProject,
    onEnsureAgent,
  ]);

  async function handleHibernateClick(): Promise<void> {
    if (isBusy) return;
    setHibernating(true);
    setBootErrorState(null);
    setHibernateErrorState(null);
    try {
      await onHibernateIde();
      if (mountedRef.current) {
        setHibernatedForProjectId(activeProjectId);
        setEnsuredProjectId(null);
        lastRequestedProjectIdRef.current = null;
      }
    } catch (err) {
      if (mountedRef.current && activeProjectId !== null) {
        setHibernateErrorState({
          projectId: activeProjectId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (mountedRef.current) {
        setHibernating(false);
      }
    }
  }

  function handleWakeClick(): void {
    if (!activeProject || isBusy) return;
    setHibernatedForProjectId(null);
    startEnsure(activeProject.id);
  }

  const t = messages.ide;

  async function handleOpenFolderClick(): Promise<void> {
    setLocalError(null);
    if (pickFolder) {
      try {
        const selected = await pickFolder();
        if (selected && selected.trim().length > 0) {
          await onRegisterProject(selected.trim());
        }
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    setShowManualForm((prev) => !prev);
  }

  async function handleManualSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedPath = manualPath.trim();
    if (!trimmedPath) {
      setLocalError(t.invalidPathError);
      return;
    }
    setLocalError(null);
    const trimmedName = manualName.trim();
    try {
      const ok = await onRegisterProject(
        trimmedPath,
        trimmedName.length > 0 ? trimmedName : undefined,
      );
      if (ok) {
        setManualPath("");
        setManualName("");
        setShowManualForm(false);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }

  if (!activeProject) {
    const visibleProjects = showAllWorkspaces ? projects : projects.slice(0, 4);
    const shortenWorkspacePath = (rawPath: string): string => {
      const normalized = rawPath.replace(/\\/g, "/");
      const homeMatch = /^\/(?:Users|home)\/[^/]+(\/.*)?$/i.exec(normalized);
      if (homeMatch) {
        const rest = homeMatch[1] ?? "";
        const parent = rest.split("/").slice(0, -1).join("/");
        return `~${parent || "/"}`;
      }
      const winMatch = /^[A-Za-z]:\/Users\/[^/]+(\/.*)?$/i.exec(normalized);
      if (winMatch) {
        const rest = winMatch[1] ?? "";
        const parent = rest.split("/").slice(0, -1).join("/");
        return `~${parent || "/"}`;
      }
      return rawPath;
    };

    return (
      <section className="gaolda-welcome-layout" aria-label={t.emptyCanvasLabel}>
        <div className="gaolda-welcome-canvas">
          <div className="gaolda-welcome-hero">
            <CamaraAbiertaMark theme={theme} size={46} />
            <h1 className="gaolda-welcome-brand">Gaolda IDE</h1>

            <div className="gaolda-welcome-cta-stack">
              <button
                type="button"
                className="gaolda-welcome-cta gaolda-welcome-cta--primary"
                onClick={() => void handleOpenFolderClick()}
                disabled={busy}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M2.25 4.25A1.25 1.25 0 0 1 3.5 3h3l1.3 1.4h4.7a1.25 1.25 0 0 1 1.25 1.25v6.1A1.25 1.25 0 0 1 12.5 13h-9a1.25 1.25 0 0 1-1.25-1.25v-7.5Z"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>{t.shortcutOpenFolder}</span>
              </button>

              <button
                type="button"
                className="gaolda-welcome-cta gaolda-welcome-cta--secondary"
                onClick={() => setShowManualForm((prev) => !prev)}
                disabled={busy}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M3 4.5h10M3 8h7M3 11.5h5"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                </svg>
                <span>{t.enterPath}</span>
              </button>
            </div>

            {showManualForm && (
              <form
                className="gaolda-welcome-manual-form"
                onSubmit={(e) => void handleManualSubmit(e)}
              >
                <div className="gaolda-field">
                  <label htmlFor="gaolda-ide-repo-path">{t.repoPathLabel}</label>
                  <input
                    id="gaolda-ide-repo-path"
                    className="gaolda-input"
                    type="text"
                    placeholder={t.repoPathPlaceholder}
                    value={manualPath}
                    onChange={(e) => setManualPath(e.target.value)}
                  />
                </div>
                <div className="gaolda-field">
                  <label htmlFor="gaolda-ide-repo-name">{t.displayNameLabel}</label>
                  <input
                    id="gaolda-ide-repo-name"
                    className="gaolda-input"
                    type="text"
                    placeholder={t.displayNamePlaceholder}
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                  />
                </div>
                <div className="gaolda-actions">
                  <button
                    type="submit"
                    className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                    disabled={busy}
                  >
                    {t.registerButton}
                  </button>
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--compact"
                    onClick={() => {
                      setShowManualForm(false);
                      setLocalError(null);
                    }}
                    disabled={busy}
                  >
                    {t.cancelButton}
                  </button>
                </div>
              </form>
            )}

            {(localError || errorMessage) && (
              <div className="gaolda-banner-error" role="alert">
                {localError ?? errorMessage}
              </div>
            )}

            {projects.length > 0 && onSelectProject && (
              <div className="gaolda-welcome-section">
                <div className="gaolda-welcome-section-title">{t.workspacesHeading}</div>
                <div className="gaolda-welcome-ws-list">
                  {visibleProjects.map((project) => (
                    <button
                      key={project.id}
                      type="button"
                      className="gaolda-welcome-ws-card"
                      onClick={() => onSelectProject(project.id)}
                      disabled={busy}
                      title={project.path}
                    >
                      <span className="gaolda-welcome-ws-name">{project.name}</span>
                      <span className="gaolda-welcome-ws-path">
                        {shortenWorkspacePath(project.path)}
                      </span>
                    </button>
                  ))}
                </div>
                {projects.length > 4 && (
                  <button
                    type="button"
                    className="gaolda-welcome-more-btn"
                    onClick={() => setShowAllWorkspaces((prev) => !prev)}
                  >
                    {showAllWorkspaces ? t.showLessWorkspaces : t.showMoreWorkspaces}
                  </button>
                )}
              </div>
            )}

            <div className="gaolda-welcome-section">
              <div className="gaolda-welcome-section-title">{t.extensionsCardHeading}</div>
              <div className="gaolda-welcome-ext-card">
                <div className="gaolda-welcome-ext-copy">
                  <span className="gaolda-welcome-ext-title">{t.extensionsCardTitle}</span>
                  <span className="gaolda-welcome-ext-desc">{t.extensionsCardDesc}</span>
                </div>
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--compact"
                  onClick={() => onOpenSettings("extensiones")}
                >
                  {t.extensionsCardBtn}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const externallyHibernatedAfterEnsure =
    ensuredProjectId === activeProject.id &&
    ideStatus.state === "hibernated" &&
    !isBusy &&
    bootError === null;

  if (hibernatedManually || externallyHibernatedAfterEnsure) {
    return (
      <section className="gaolda-ide-state-surface" aria-label={t.hibernatedLabel}>
        <div className="gaolda-ide-state-panel">
          <h2 className="gaolda-section-heading">{t.hibernatedTitle}</h2>
          <p className="gaolda-setting-desc">
            {t.hibernatedBodyPrefix}{" "}
            <span className="gaolda-mono-inline">{activeProject.path}</span>.
          </p>
          <div className="gaolda-actions">
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              disabled={isBusy}
              onClick={handleWakeClick}
            >
              {t.wakeIde}
            </button>
            <button type="button" className="gaolda-btn" onClick={onGoToAgents}>
              {t.backToAgents}
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (isReadyForActiveProject && ideStatus.url) {
    const showAgentDock = allowAgentDock && agentPanelOpen && agentStatus !== undefined;
    const dockAgentReady =
      !agentHibernatedByUser &&
      agentStatus?.state === "ready" &&
      agentStatus.url !== null &&
      !agentDockEnsuring;

    const dockMeta: Record<IdeDockTab, { label: string; shortTitle: string }> = {
      agents: { label: messages.topbar.agentsTab, shortTitle: messages.topbar.agentsTab },
      terminals: {
        label: messages.ide.terminalsDockTitle,
        shortTitle: messages.ide.terminalsDockTitle,
      },
      preview: {
        label: messages.settings.categories.browserPreview,
        shortTitle: messages.settings.categories.browserPreview,
      },
      specs: {
        label: messages.settings.categories.specGraph,
        shortTitle: messages.settings.categories.specGraph,
      },
      worktrees: {
        label: messages.agents.worktreeLabel,
        shortTitle: messages.agents.worktreeLabel,
      },
    };

    const handleRailTabClick = (tabId: IdeDockTab) => {
      if (agentPanelOpen && activeDockTab === tabId) {
        onToggleAgentPanel?.();
        return;
      }
      setActiveDockTab(tabId);
      if (!agentPanelOpen) {
        onOpenAgentPanel?.();
      }
    };

    const renderDockTabButtons = (variant: "header" | "rail") => {
      const btnClass = variant === "header" ? "gaolda-dock-header-tab" : "gaolda-right-rail-btn";
      const activeClass =
        variant === "header" ? "gaolda-dock-header-tab--active" : "gaolda-right-rail-btn--active";
      const iconSize = variant === "header" ? 14 : 16;

      return (
        <div
          className={variant === "header" ? "gaolda-dock-header-tabs" : "gaolda-right-rail-tabs"}
          role="tablist"
          aria-orientation={variant === "header" ? "horizontal" : "vertical"}
          aria-label="Dock views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={agentPanelOpen && activeDockTab === "agents"}
            aria-label={dockMeta.agents.label}
            title={`${dockMeta.agents.label} (${formatShortcut("mod+alt+l")})`}
            className={`${btnClass} ${agentPanelOpen && activeDockTab === "agents" ? activeClass : ""}`}
            onClick={() => handleRailTabClick("agents")}
          >
            <svg
              width={iconSize}
              height={iconSize}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3.5 4.75A1.75 1.75 0 0 1 5.25 3h9.5a1.75 1.75 0 0 1 1.75 1.75v6.5A1.75 1.75 0 0 1 14.75 13H8.5l-3.75 3.25V13H5.25a1.75 1.75 0 0 1-1.75-1.75v-6.5Z"
                stroke="currentColor"
                strokeWidth="1.45"
                strokeLinejoin="round"
              />
              <circle cx="7.5" cy="8" r="0.9" fill="currentColor" />
              <circle cx="10" cy="8" r="0.9" fill="currentColor" />
              <circle cx="12.5" cy="8" r="0.9" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={agentPanelOpen && activeDockTab === "preview"}
            aria-label={dockMeta.preview.label}
            title={dockMeta.preview.label}
            className={`${btnClass} ${agentPanelOpen && activeDockTab === "preview" ? activeClass : ""}`}
            onClick={() => handleRailTabClick("preview")}
          >
            <svg
              width={iconSize}
              height={iconSize}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="10" cy="10" r="6.75" stroke="currentColor" strokeWidth="1.4" />
              <ellipse cx="10" cy="10" rx="3" ry="6.75" stroke="currentColor" strokeWidth="1.3" />
              <path d="M3.6 7.75h12.8M3.6 12.25h12.8" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={agentPanelOpen && activeDockTab === "specs"}
            aria-label={dockMeta.specs.label}
            title={dockMeta.specs.label}
            className={`${btnClass} ${agentPanelOpen && activeDockTab === "specs" ? activeClass : ""}`}
            onClick={() => handleRailTabClick("specs")}
          >
            <svg
              width={iconSize}
              height={iconSize}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <rect
                x="2.75"
                y="7.5"
                width="4.5"
                height="5"
                rx="1.1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <rect
                x="12.75"
                y="3.25"
                width="4.5"
                height="4.5"
                rx="1.1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <rect
                x="12.75"
                y="12.25"
                width="4.5"
                height="4.5"
                rx="1.1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M7.25 10h2.5m0 0v-4.5h3m-3 4.5v4.5h3"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={agentPanelOpen && activeDockTab === "worktrees"}
            aria-label={dockMeta.worktrees.label}
            title={dockMeta.worktrees.label}
            className={`${btnClass} ${agentPanelOpen && activeDockTab === "worktrees" ? activeClass : ""}`}
            onClick={() => handleRailTabClick("worktrees")}
          >
            <svg
              width={iconSize}
              height={iconSize}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="6" cy="5" r="2" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="6" cy="15" r="2" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="14" cy="8.5" r="2" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M6 7v6M6 12c0-2 2-3.5 6-3.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      );
    };

    return (
      <section className="gaolda-ide-shell" aria-label={t.workspaceLabel}>
        {(hibernateError || errorMessage) && (
          <div className="gaolda-banner-error gaolda-banner-error--inset" role="alert">
            {hibernateError ?? errorMessage}
          </div>
        )}
        <div className={`gaolda-ide-split ${resizingDock ? "gaolda-ide-split--resizing" : ""}`}>
          <div className="gaolda-ide-primary">
            <iframe
              src={ideStatus.url}
              title={t.iframeTitle}
              className="gaolda-ide-frame"
              allow="clipboard-read; clipboard-write"
            />
          </div>
          {showAgentDock && (
            <>
              <div
                className="gaolda-split-resizer"
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label="Resize side panel"
                aria-valuemin={MIN_DOCK_WIDTH}
                aria-valuemax={computeMaxDockWidth()}
                aria-valuenow={dockWidth}
                onPointerDown={startDockResize}
                onKeyDown={(e) => {
                  const maxW = computeMaxDockWidth();
                  if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setDockWidth((w) => Math.min(maxW, w + 24));
                  } else if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setDockWidth((w) => Math.max(MIN_DOCK_WIDTH, w - 24));
                  }
                }}
              />
              <aside
                className="gaolda-ide-agent-dock"
                aria-label={t.agentDockLabel}
                style={{ flexBasis: `${dockWidth}px`, width: `${dockWidth}px` }}
              >
                {client && (
                  <div className="gaolda-ide-dock-header">
                    <div className="gaolda-ide-dock-title-group">
                      <span className="gaolda-ide-dock-title">
                        {dockMeta[activeDockTab].shortTitle}
                      </span>
                      {activeDockTab === "agents" && (
                        <span
                          className="gaolda-context-meter-pill"
                          title={messages.ide.contextAutoCompactTooltip}
                          data-testid="context-meter-pill"
                        >
                          {activeModelCtxSize
                            ? `Ctx ${activeModelCtxSize >= 1024 ? `${Math.round(activeModelCtxSize / 1024)}K` : activeModelCtxSize} · ${messages.ide.contextAutoCompactLabel}`
                            : messages.ide.contextAutoCompactLabel}
                        </span>
                      )}
                    </div>
                    <div className="gaolda-ide-dock-quick-actions">
                      <button
                        type="button"
                        className="gaolda-icon-btn"
                        aria-label={messages.topbar.apiKeysTooltip}
                        title={messages.settings.categories.modelos}
                        onClick={() => onOpenSettings("modelos")}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <circle
                            cx="5.5"
                            cy="8"
                            r="2.75"
                            stroke="currentColor"
                            strokeWidth="1.3"
                          />
                          <path
                            d="M8.25 8h6M12 8v2.25M14 8v1.75"
                            stroke="currentColor"
                            strokeWidth="1.3"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                      {activeDockTab === "agents" && onClearAgentSessions && (
                        <button
                          type="button"
                          className="gaolda-icon-btn"
                          aria-label={messages.topbar.clearSavedChats}
                          title={messages.topbar.clearSavedChats}
                          disabled={busy || agentDockEnsuring}
                          onClick={() => {
                            lastRequestedAgentProjectIdRef.current = null;
                            void onClearAgentSessions().then(() => {
                              if (mountedRef.current && onEnsureAgent && activeProject) {
                                void onEnsureAgent(activeProject.id).catch(() => undefined);
                              }
                            });
                          }}
                        >
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M3 4.5h10M6 4.5V3.25A.75.75 0 0 1 6.75 2.5h2.5a.75.75 0 0 1 .75.75V4.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .93h3.8a1 1 0 0 0 1-.93l.6-8.2"
                              stroke="currentColor"
                              strokeWidth="1.25"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                      )}
                      {onToggleAgentPanel && (
                        <button
                          type="button"
                          className="gaolda-icon-btn"
                          aria-label={messages.topbar.toggleAgentPanel}
                          title={`${messages.topbar.toggleAgentPanel} (${formatShortcut("mod+alt+l")})`}
                          onClick={onToggleAgentPanel}
                        >
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"
                              stroke="currentColor"
                              strokeWidth="1.35"
                              strokeLinecap="round"
                            />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                )}
                <div className="gaolda-ide-agent-dock-body">
                  {activeDockTab === "agents" || !client ? (
                    dockAgentReady && agentStatus.url ? (
                      <iframe
                        key={agentStatus.url}
                        src={agentStatus.url}
                        title={messages.agents.iframeTitle}
                        className="gaolda-agent-frame"
                        allow="clipboard-read; clipboard-write"
                      />
                    ) : agentDockError && !agentDockEnsuring ? (
                      <div className="gaolda-ide-dock-state">
                        <div className="gaolda-banner-error" role="alert">
                          {agentDockError}
                        </div>
                        {onEnsureAgent && (
                          <button
                            type="button"
                            className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                            onClick={() => {
                              lastRequestedAgentProjectIdRef.current = null;
                              setAgentDockError(null);
                              setAgentDockEnsuring(true);
                              void onEnsureAgent(activeProject.id)
                                .catch((err) => {
                                  if (mountedRef.current) {
                                    setAgentDockError(
                                      err instanceof Error ? err.message : String(err),
                                    );
                                  }
                                })
                                .finally(() => {
                                  if (mountedRef.current) {
                                    setAgentDockEnsuring(false);
                                  }
                                });
                            }}
                          >
                            {messages.agents.retryBoot}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="gaolda-ide-dock-state">
                        <p className="gaolda-setting-desc">
                          {agentHibernatedByUser
                            ? messages.agents.hibernatedTitle
                            : messages.agents.bootingTitle}
                        </p>
                        {!agentDockEnsuring &&
                          (agentHibernatedByUser || agentStatus.state === "hibernated") &&
                          onEnsureAgent && (
                            <button
                              type="button"
                              className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                              onClick={() => {
                                lastRequestedAgentProjectIdRef.current = activeProject.id;
                                setAgentDockEnsuring(true);
                                setAgentDockError(null);
                                void onEnsureAgent(activeProject.id)
                                  .catch((err) => {
                                    if (mountedRef.current) {
                                      setAgentDockError(
                                        err instanceof Error ? err.message : String(err),
                                      );
                                    }
                                  })
                                  .finally(() => {
                                    if (mountedRef.current) {
                                      setAgentDockEnsuring(false);
                                    }
                                  });
                              }}
                            >
                              {messages.agents.wakeAgents}
                            </button>
                          )}
                      </div>
                    )
                  ) : activeDockTab === "terminals" ? (
                    <div className="gaolda-ide-dock-scroll gaolda-ide-dock-scroll--flush">
                      <MultiTerminalDeck
                        client={client}
                        activeProject={activeProject}
                        theme={theme}
                        offlineMode={offlineMode}
                        {...(onPromotedWorktreeToIde
                          ? { onPromotedToIde: onPromotedWorktreeToIde }
                          : {})}
                        messages={messages}
                      />
                    </div>
                  ) : activeDockTab === "preview" ? (
                    <div className="gaolda-ide-dock-scroll gaolda-ide-dock-scroll--flush">
                      <BrowserPreviewPanel
                        client={client}
                        offlineMode={offlineMode}
                        compact
                        messages={messages}
                      />
                    </div>
                  ) : activeDockTab === "specs" ? (
                    <div className="gaolda-ide-dock-scroll">
                      <SpecGraphView
                        client={client}
                        activeProject={activeProject}
                        compact
                        onOpenWorktrees={() => setActiveDockTab("worktrees")}
                        messages={messages}
                      />
                    </div>
                  ) : (
                    <div className="gaolda-ide-dock-scroll">
                      <WorktreeFleetPanel
                        client={client}
                        projects={projects}
                        activeProjectId={activeProject.id}
                        offlineMode={offlineMode}
                        {...(onPromotedWorktreeToIde
                          ? { onPromotedToIde: onPromotedWorktreeToIde }
                          : {})}
                        messages={messages}
                      />
                    </div>
                  )}
                </div>
              </aside>
            </>
          )}
          {allowAgentDock && client && agentStatus !== undefined && (
            <nav
              className="gaolda-right-rail"
              role="tablist"
              aria-orientation="vertical"
              aria-label="Dock views"
            >
              <button
                type="button"
                role="tab"
                aria-selected={agentPanelOpen && activeDockTab === "agents"}
                aria-label={dockMeta.agents.label}
                title={`${dockMeta.agents.label} (${formatShortcut("mod+alt+l")})`}
                className={`gaolda-right-rail-btn ${agentPanelOpen && activeDockTab === "agents" ? "gaolda-right-rail-btn--active" : ""}`}
                onClick={() => handleRailTabClick("agents")}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path
                    d="M3.5 4.75A1.75 1.75 0 0 1 5.25 3h9.5a1.75 1.75 0 0 1 1.75 1.75v6.5A1.75 1.75 0 0 1 14.75 13H8.5l-3.75 3.25V13H5.25a1.75 1.75 0 0 1-1.75-1.75v-6.5Z"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    strokeLinejoin="round"
                  />
                  <circle cx="7.5" cy="8" r="0.9" fill="currentColor" />
                  <circle cx="10" cy="8" r="0.9" fill="currentColor" />
                  <circle cx="12.5" cy="8" r="0.9" fill="currentColor" />
                </svg>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={agentPanelOpen && activeDockTab === "terminals"}
                aria-label={dockMeta.terminals.label}
                title={`${dockMeta.terminals.label} (${formatShortcut("mod+alt+j")})`}
                className={`gaolda-right-rail-btn ${agentPanelOpen && activeDockTab === "terminals" ? "gaolda-right-rail-btn--active" : ""}`}
                onClick={() => handleRailTabClick("terminals")}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect
                    x="2.75"
                    y="3.75"
                    width="14.5"
                    height="12.5"
                    rx="1.75"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="m6.25 8 2.5 2-2.5 2M10.25 12h3.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={agentPanelOpen && activeDockTab === "preview"}
                aria-label={dockMeta.preview.label}
                title={dockMeta.preview.label}
                className={`gaolda-right-rail-btn ${agentPanelOpen && activeDockTab === "preview" ? "gaolda-right-rail-btn--active" : ""}`}
                onClick={() => handleRailTabClick("preview")}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <circle cx="10" cy="10" r="6.75" stroke="currentColor" strokeWidth="1.4" />
                  <ellipse
                    cx="10"
                    cy="10"
                    rx="3"
                    ry="6.75"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <path d="M3.6 7.75h12.8M3.6 12.25h12.8" stroke="currentColor" strokeWidth="1.3" />
                </svg>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={agentPanelOpen && activeDockTab === "specs"}
                aria-label={dockMeta.specs.label}
                title={dockMeta.specs.label}
                className={`gaolda-right-rail-btn ${agentPanelOpen && activeDockTab === "specs" ? "gaolda-right-rail-btn--active" : ""}`}
                onClick={() => handleRailTabClick("specs")}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect
                    x="2.75"
                    y="7.5"
                    width="4.5"
                    height="5"
                    rx="1.1"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="12.75"
                    y="3.25"
                    width="4.5"
                    height="4.5"
                    rx="1.1"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="12.75"
                    y="12.25"
                    width="4.5"
                    height="4.5"
                    rx="1.1"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M7.25 10h2.5m0 0v-4.5h3m-3 4.5v4.5h3"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={agentPanelOpen && activeDockTab === "worktrees"}
                aria-label={dockMeta.worktrees.label}
                title={dockMeta.worktrees.label}
                className={`gaolda-right-rail-btn ${agentPanelOpen && activeDockTab === "worktrees" ? "gaolda-right-rail-btn--active" : ""}`}
                onClick={() => handleRailTabClick("worktrees")}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <circle cx="6" cy="5" r="2" stroke="currentColor" strokeWidth="1.4" />
                  <circle cx="6" cy="15" r="2" stroke="currentColor" strokeWidth="1.4" />
                  <circle cx="14" cy="8.5" r="2" stroke="currentColor" strokeWidth="1.4" />
                  <path
                    d="M6 7v6M6 12c0-2 2-3.5 6-3.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </nav>
          )}
        </div>
      </section>
    );
  }

  const displayError = bootError ?? hibernateError;

  return (
    <section className="gaolda-ide-state-surface" aria-label={t.hydrationLabel}>
      <div className="gaolda-ide-state-panel">
        <h2 className="gaolda-section-heading">
          {bootError && ensuringProjectId === null
            ? t.bootFailedTitle
            : `${t.hydratingPrefix} ${activeProject.name}…`}
        </h2>
        <span className="gaolda-mono-inline">{activeProject.path}</span>
        {displayError && ensuringProjectId === null ? (
          <div className="gaolda-banner-error" role="alert">
            {displayError}
          </div>
        ) : (
          <p className="gaolda-setting-desc">{t.startingBackend}</p>
        )}
        <div className="gaolda-actions">
          {bootError && ensuringProjectId === null && (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--primary"
              disabled={isBusy}
              onClick={handleWakeClick}
            >
              {t.retryBoot}
            </button>
          )}
          <button
            type="button"
            className="gaolda-btn gaolda-btn--danger"
            disabled={isBusy}
            onClick={() => void handleHibernateClick()}
          >
            {t.hibernateIde}
          </button>
        </div>
      </div>
    </section>
  );
}
