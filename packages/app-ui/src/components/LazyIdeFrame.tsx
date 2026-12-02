import type { AgentHostStatus, ThemeId } from "@gaolda/contracts";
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
import { BrowserPreviewPanel } from "./BrowserPreviewPanel.js";
import { CamaraAbiertaMark } from "./CamaraAbiertaMark.js";
import type { SettingsSection } from "./SettingsView.js";
import { SpecGraphView } from "./SpecGraphView.js";
import { WorktreeFleetPanel } from "./WorktreeFleetPanel.js";

export type IdeDockTab = "agents" | "preview" | "specs" | "worktrees";

const DOCK_WIDTH_STORAGE_KEY = "gaolda.ideDockWidth";
const DEFAULT_DOCK_WIDTH = 380;
const MIN_DOCK_WIDTH = 280;
const MAX_DOCK_WIDTH = 680;

function readInitialDockWidth(): number {
  try {
    const raw = window.localStorage.getItem(DOCK_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_DOCK_WIDTH;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      return Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, parsed));
    }
  } catch {
    // Ignore storage access errors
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
  activeProject: Project | null;
  projects?: Project[];
  onSelectProject?: (projectId: string) => void;
  ideStatus: IdeHostStatus;
  agentStatus?: AgentHostStatus;
  agentPanelOpen?: boolean;
  dockTab?: IdeDockTab;
  onSelectDockTab?: (tab: IdeDockTab) => void;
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
  activeProject,
  projects = [],
  onSelectProject,
  ideStatus,
  agentStatus,
  agentPanelOpen = true,
  dockTab: controlledDockTab,
  onSelectDockTab,
  onPromotedWorktreeToIde,
  onEnsureAgent,
  onClearAgentSessions,
  theme,
  sidebarVisible,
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
  const [manualPath, setManualPath] = useState("");
  const [manualName, setManualName] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [agentDockEnsuring, setAgentDockEnsuring] = useState(false);
  const [agentDockError, setAgentDockError] = useState<string | null>(null);
  const [internalDockTab, setInternalDockTab] = useState<IdeDockTab>("agents");
  const [dockWidth, setDockWidth] = useState<number>(readInitialDockWidth);
  const [resizingDock, setResizingDock] = useState(false);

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
        const clamped = Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, startWidth + delta));
        setDockWidth(clamped);
      };

      const handleUp = (upEvent: PointerEvent) => {
        const delta = startX - upEvent.clientX;
        const finalWidth = Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, startWidth + delta));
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
    [dockWidth],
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

  const hibernatedManually = activeProjectId !== null && hibernatedForProjectId === activeProjectId;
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

  const workspaceMatchesActive =
    activeProject !== null &&
    (normalizedIdeWorkspace === null
      ? ensuredProjectId === activeProject.id
      : normalizedIdeWorkspace === normalizedActivePath);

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
    if (!activeProject || hibernatedManually || hibernating) {
      return;
    }

    const alreadyMatchedByPath =
      ideStatus.state === "ready" &&
      ideStatus.url !== null &&
      normalizedIdeWorkspace !== null &&
      normalizedIdeWorkspace === normalizedActivePath;

    const alreadyRequestedThisProject = lastRequestedProjectIdRef.current === activeProject.id;

    if (alreadyMatchedByPath || alreadyRequestedThisProject) {
      return;
    }

    startEnsure(activeProject.id);
  }, [
    activeProject,
    hibernatedManually,
    hibernating,
    ideStatus.state,
    ideStatus.url,
    normalizedActivePath,
    normalizedIdeWorkspace,
    startEnsure,
  ]);

  useEffect(() => {
    if (
      !activeProject ||
      !isReadyForActiveProject ||
      !agentPanelOpen ||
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
  }, [activeProject, agentPanelOpen, agentStatus, isReadyForActiveProject, onEnsureAgent]);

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
    return (
      <section
        className={`gaolda-ide-empty-layout ${sidebarVisible ? "" : "gaolda-ide-empty-layout--collapsed"}`}
        aria-label={t.emptyCanvasLabel}
      >
        {sidebarVisible && (
          <aside className="gaolda-explorer-sidebar" aria-label={t.explorerRegionLabel}>
            <div className="gaolda-sidebar-head">
              <span className="gaolda-pane-heading">{t.explorerHeading}</span>
            </div>

            <div className="gaolda-explorer-body">
              <p className="gaolda-setting-desc">{t.noFolderOpened}</p>
              <div className="gaolda-actions">
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--compact gaolda-btn--primary"
                  onClick={() => void handleOpenFolderClick()}
                  disabled={busy}
                >
                  {t.openFolder}
                </button>
                {pickFolder && (
                  <button
                    type="button"
                    className="gaolda-btn-ghost"
                    onClick={() => setShowManualForm((prev) => !prev)}
                    disabled={busy}
                  >
                    {t.enterPath}
                  </button>
                )}
              </div>

              {showManualForm && (
                <form className="gaolda-inline-form" onSubmit={(e) => void handleManualSubmit(e)}>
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
                <div className="gaolda-recent-section">
                  <div className="gaolda-pane-heading">{t.recentFoldersHeading}</div>
                  <ul className="gaolda-recent-list">
                    {projects.map((project) => (
                      <li key={project.id}>
                        <button
                          type="button"
                          className="gaolda-recent-item"
                          onClick={() => onSelectProject(project.id)}
                          disabled={busy}
                          title={project.path}
                        >
                          <span className="gaolda-recent-name">{project.name}</span>
                          <span className="gaolda-recent-path">{project.path}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </aside>
        )}

        <div className="gaolda-empty-canvas">
          <div className="gaolda-empty-hero">
            <CamaraAbiertaMark theme={theme} size={48} />
            <h1 className="gaolda-empty-brand">Gaolda IDE</h1>
            <p className="gaolda-empty-subtitle">{t.emptySubtitle}</p>

            <div className="gaolda-shortcut-list">
              <button type="button" className="gaolda-shortcut-row" onClick={onGoToAgents}>
                <span>{t.shortcutAgents}</span>
                <kbd className="gaolda-kbd">⌘E</kbd>
              </button>
              <button
                type="button"
                className="gaolda-shortcut-row"
                onClick={() => onOpenSettings("general")}
              >
                <span>{t.shortcutSettings}</span>
                <kbd className="gaolda-kbd">⌘,</kbd>
              </button>
              <button
                type="button"
                className="gaolda-shortcut-row"
                onClick={() => void handleOpenFolderClick()}
              >
                <span>{t.shortcutOpenFolder}</span>
                <kbd className="gaolda-kbd">⌘O</kbd>
              </button>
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
    const showAgentDock = agentPanelOpen && agentStatus !== undefined;
    const dockAgentReady =
      agentStatus?.state === "ready" && agentStatus.url !== null && !agentDockEnsuring;

    return (
      <section className="gaolda-ide-shell" aria-label={t.workspaceLabel}>
        {(hibernateError || errorMessage) && (
          <div className="gaolda-banner-error gaolda-banner-error--inset" role="alert">
            {hibernateError ?? errorMessage}
          </div>
        )}
        <div className={`gaolda-ide-split ${resizingDock ? "gaolda-ide-split--resizing" : ""}`}>
          <div className="gaolda-ide-primary">
            <iframe src={ideStatus.url} title={t.iframeTitle} className="gaolda-ide-frame" />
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
                aria-valuemax={MAX_DOCK_WIDTH}
                aria-valuenow={dockWidth}
                onPointerDown={startDockResize}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setDockWidth((w) => Math.min(MAX_DOCK_WIDTH, w + 24));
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
                  <div className="gaolda-ide-dock-bar">
                    <div className="gaolda-ide-dock-tabs" role="tablist" aria-label="Dock views">
                      {(
                        [
                          ["agents", messages.topbar.agentsTab],
                          ["preview", messages.settings.categories.browserPreview],
                          ["specs", messages.settings.categories.specGraph],
                          ["worktrees", messages.agents.worktreeLabel],
                        ] as const
                      ).map(([tabId, label]) => (
                        <button
                          key={tabId}
                          type="button"
                          role="tab"
                          aria-selected={activeDockTab === tabId}
                          className={`gaolda-ide-dock-tab ${activeDockTab === tabId ? "gaolda-ide-dock-tab--active" : ""}`}
                          onClick={() => setActiveDockTab(tabId)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="gaolda-ide-dock-quick-actions">
                      <button
                        type="button"
                        className="gaolda-ide-dock-tab"
                        title={messages.settings.categories.modelos}
                        onClick={() => onOpenSettings("modelos")}
                      >
                        API Keys
                      </button>
                      {activeDockTab === "agents" && onClearAgentSessions && (
                        <button
                          type="button"
                          className="gaolda-ide-dock-tab"
                          title="Clear saved chats"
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
                          ✕ Chats
                        </button>
                      )}
                    </div>
                  </div>
                )}
                <div className="gaolda-ide-agent-dock-body">
                  {activeDockTab === "agents" || !client ? (
                    dockAgentReady && agentStatus.url ? (
                      <iframe
                        src={agentStatus.url}
                        title={messages.agents.iframeTitle}
                        className="gaolda-agent-frame"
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
                        <p className="gaolda-setting-desc">{messages.agents.bootingTitle}</p>
                        {!agentDockEnsuring &&
                          agentStatus.state === "hibernated" &&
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
                  ) : activeDockTab === "preview" ? (
                    <div className="gaolda-ide-dock-scroll">
                      <BrowserPreviewPanel
                        client={client}
                        offlineMode={offlineMode}
                        messages={messages}
                      />
                    </div>
                  ) : activeDockTab === "specs" ? (
                    <div className="gaolda-ide-dock-scroll">
                      <SpecGraphView
                        client={client}
                        activeProject={activeProject}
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
