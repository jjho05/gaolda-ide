import type { IdeMode } from "@gaolda/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HardwareHubView } from "./components/HardwareHubView.js";
import { LazyIdeFrame } from "./components/LazyIdeFrame.js";
import { ModeAppView } from "./components/ModeAppView.js";
import { type GaoldaTheme, TopBar } from "./components/TopBar.js";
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
  initialTheme?: GaoldaTheme;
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

export function App({
  client: injectedClient,
  pickFolder,
  initialTheme = "gaolda-dark",
}: AppProps) {
  const client = useMemo(() => injectedClient ?? createDaemonClient(), [injectedClient]);
  const effectivePickFolder = useMemo(() => {
    if (pickFolder) {
      return pickFolder;
    }
    return isTauriRuntime() ? pickNativeFolder : undefined;
  }, [pickFolder]);

  const [mode, setMode] = useState<IdeMode>("app");
  const [theme, setTheme] = useState<GaoldaTheme>(initialTheme);
  const [hardware, setHardware] = useState<HardwareSnapshot | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [ideStatus, setIdeStatus] = useState<IdeHostStatus>(HIBERNATED_STATUS);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const ideMutationSeqRef = useRef(0);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let active = true;

    async function hydrate(): Promise<void> {
      const hydrateSeq = ideMutationSeqRef.current;
      const [hwRes, projRes, ideRes] = await Promise.allSettled([
        client.call("hardware.snapshot", {}),
        client.call("projects.list", {}),
        client.call("ide.status", {}),
      ]);

      if (!active) return;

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

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId],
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
          setErrorMessage("Daemon returned an invalid project payload.");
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
    [client],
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

  const handleOpenInIde = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    setMode("ide");
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "gaolda-dark" ? "gaolda-light" : "gaolda-dark"));
  }, []);

  return (
    <div className="gaolda-shell">
      <TopBar
        activeMode={mode}
        onSelectMode={setMode}
        projects={projects}
        activeProjectId={activeProject?.id ?? null}
        onSelectProject={setActiveProjectId}
        hardware={hardware}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <main className="gaolda-main">
        {mode === "app" && (
          <ModeAppView
            projects={projects}
            activeProjectId={activeProject?.id ?? null}
            ideStatus={ideStatus}
            hardware={hardware}
            busy={busy}
            errorMessage={errorMessage}
            onSelectProject={setActiveProjectId}
            onOpenInIde={handleOpenInIde}
            onRegisterProject={handleRegisterProject}
            onRemoveProject={handleRemoveProject}
            onHibernateIde={handleHibernateIde}
            onOpenModelHub={() => setMode("model-hub")}
            pickFolder={effectivePickFolder}
          />
        )}

        {mode === "model-hub" && (
          <HardwareHubView
            hardware={hardware}
            busy={busy}
            errorMessage={errorMessage}
            onSelectProfile={handleSetProfile}
            onRefreshHardware={handleRefreshHardware}
          />
        )}

        {mode === "ide" && (
          <LazyIdeFrame
            activeProject={activeProject}
            ideStatus={ideStatus}
            onEnsureIde={handleEnsureIde}
            onHibernateIde={handleHibernateIde}
            onGoToAgents={() => setMode("app")}
          />
        )}
      </main>
    </div>
  );
}
