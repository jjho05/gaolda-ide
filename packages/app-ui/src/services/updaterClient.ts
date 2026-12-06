import { type DaemonClient, isTauriRuntime } from "./daemonClient.js";

export interface AvailableAppUpdate {
  version: string;
  currentVersion: string;
  date: string | null;
  body: string | null;
  downloadAndInstall: (onEvent?: (progress: AppUpdateProgress) => void) => Promise<void>;
}

export type AppUpdateProgress =
  | { event: "started"; contentLength: number | null }
  | {
      event: "progress";
      downloadedBytes: number;
      totalBytes: number | null;
      percent: number | null;
    }
  | { event: "finished" };

export interface DesktopUpdaterBridge {
  isSupported: () => boolean;
  getVersion: () => Promise<string>;
  checkForUpdate: (opts: { offlineMode: boolean }) => Promise<AvailableAppUpdate | null>;
  installUpdate: (opts: {
    update: AvailableAppUpdate;
    client: DaemonClient;
    offlineMode: boolean;
    onProgress?: (progress: AppUpdateProgress) => void;
  }) => Promise<void>;
  relaunch: () => Promise<void>;
}

export async function getDesktopAppVersion(): Promise<string> {
  if (!isTauriRuntime()) {
    return "0.1.0";
  }
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    return await getVersion();
  } catch {
    return "0.1.0";
  }
}

export async function checkForDesktopUpdate(opts: {
  offlineMode: boolean;
}): Promise<AvailableAppUpdate | null> {
  if (opts.offlineMode) {
    throw new Error("Offline Mode active: update checks are disabled.");
  }
  if (!isTauriRuntime()) {
    throw new Error("Updates are only available in the Gaolda IDE desktop app.");
  }

  const { check } = await import("@tauri-apps/plugin-updater");
  const currentVersion = await getDesktopAppVersion();
  const update = await check({ timeout: 15_000 });
  if (!update) {
    return null;
  }

  return {
    version: update.version,
    currentVersion: update.currentVersion || currentVersion,
    date: update.date ?? null,
    body: update.body ?? null,
    async downloadAndInstall(onEvent) {
      let totalBytes: number | null = null;
      let downloadedBytes = 0;
      await update.downloadAndInstall((evt) => {
        if (evt.event === "Started") {
          totalBytes = typeof evt.data?.contentLength === "number" ? evt.data.contentLength : null;
          downloadedBytes = 0;
          onEvent?.({ event: "started", contentLength: totalBytes });
        } else if (evt.event === "Progress") {
          downloadedBytes += typeof evt.data?.chunkLength === "number" ? evt.data.chunkLength : 0;
          const percent =
            totalBytes && totalBytes > 0
              ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
              : null;
          onEvent?.({ event: "progress", downloadedBytes, totalBytes, percent });
        } else if (evt.event === "Finished") {
          onEvent?.({ event: "finished" });
        }
      });
    },
  };
}

/**
 * Gracefully hibernates child hosts and stops gaolda-daemon before applying a binary
 * desktop update so Windows/macOS/Linux installers never hit locked sidecar files.
 */
export async function installDesktopUpdateSafely(opts: {
  update: AvailableAppUpdate;
  client: DaemonClient;
  offlineMode: boolean;
  onProgress?: (progress: AppUpdateProgress) => void;
}): Promise<void> {
  if (opts.offlineMode) {
    throw new Error("Offline Mode active: update installation is disabled.");
  }
  // Suspend background polling & WS reconnects BEFORE daemon shutdown so the UI never
  // respawns gaolda-daemon while the installer replaces desktop binaries.
  opts.client.suspendForUpdate?.();
  await Promise.allSettled([
    opts.client.call("ide.hibernate", {}),
    opts.client.call("agent.hibernate", {}),
  ]);
  await opts.client.call("daemon.shutdown", {}).catch(() => undefined);
  await opts.update.downloadAndInstall(opts.onProgress);
}

export async function relaunchDesktopApp(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  const { relaunch } = await import("@tauri-apps/plugin-process");
  await relaunch();
}

export type UpdaterErrorKind = "offline" | "noReleasePublished" | "networkError" | "unknown";

export function classifyUpdaterError(err: unknown): UpdaterErrorKind {
  const detail = err instanceof Error ? err.message : String(err);
  if (/offline\s*mode|disabled.*offline|modo\s*offline/i.test(detail)) {
    return "offline";
  }
  if (/valid release json|release not found|\b404\b|nosuchkey/i.test(detail)) {
    return "noReleasePublished";
  }
  if (
    /error sending request|timed out|\bdns\b|connect|network|proxy|certificate|\btls\b/i.test(
      detail,
    )
  ) {
    return "networkError";
  }
  return "unknown";
}

export const defaultDesktopUpdaterBridge: DesktopUpdaterBridge = {
  isSupported: isTauriRuntime,
  getVersion: getDesktopAppVersion,
  checkForUpdate: checkForDesktopUpdate,
  installUpdate: installDesktopUpdateSafely,
  relaunch: relaunchDesktopApp,
};
