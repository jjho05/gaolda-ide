import { spawn } from "node:child_process";
import os from "node:os";
import {
  type GpuBackend,
  type HardwareSnapshot,
  HardwareSnapshotSchema,
  type RamCaps,
  type ResourceProfile,
} from "@gaolda/contracts";

const BYTES_PER_MIB = 1024 * 1024;
const DEFAULT_GPU_PROBE_TIMEOUT_MS = 1500;

/**
 * Target and hard-maximum RAM budgets (in MiB) per resource profile.
 */
export const RAM_CAPS_BY_PROFILE: Readonly<Record<ResourceProfile, RamCaps>> = {
  eco: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
  balanced: { appTarget: 220, appHardMax: 320, ideTarget: 650, ideHardMax: 900 },
  performance: { appTarget: 320, appHardMax: 480, ideTarget: 1024, ideHardMax: 1536 },
};

/**
 * Function signature for probing external GPU CLI tools with a hard timeout.
 */
export type GpuProbeCommandRunner = (
  command: string,
  args: string[],
  timeoutMs: number,
) => Promise<boolean>;

/**
 * Injectable hardware/OS probes for deterministic cross-OS testing.
 */
export interface HardwareProbeIO {
  totalRamMb?: number;
  freeRamMb?: number;
  cpuCores?: number;
  gpuBackend?: GpuBackend;
  activeProfile?: ResourceProfile;
  platform: NodeJS.Platform;
  arch: string;
  totalMemBytes: () => number;
  freeMemBytes: () => number;
  cpus: () => os.CpuInfo[];
  runCommand: GpuProbeCommandRunner;
  commandTimeoutMs: number;
}

/**
 * Returns a copy of the RAM target/hard-max caps for the given profile.
 */
export function getRamCapsForProfile(profile: ResourceProfile): RamCaps {
  return { ...RAM_CAPS_BY_PROFILE[profile] };
}

/**
 * Classifies host RAM and GPU capabilities into `eco`, `balanced`, or `performance`.
 */
export function classifyProfile(totalRamMb: number, gpuBackend: GpuBackend): ResourceProfile {
  if (totalRamMb <= 8192 || (gpuBackend === "cpu" && totalRamMb < 12288)) {
    return "eco";
  }
  if (totalRamMb < 28672) {
    return "balanced";
  }
  return "performance";
}

/**
 * Spawns a probe command without buffering stdio and resolves `true` only if it exits `0`
 * within `timeoutMs`. Never throws on missing binaries or timeouts.
 */
export function probeCommandWithTimeout(
  command: string,
  args: string[],
  timeoutMs: number = DEFAULT_GPU_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (ok: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      resolve(ok);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      finish(false);
      return;
    }

    const boundedTimeoutMs = Math.max(1, timeoutMs);
    timeoutTimer = setTimeout(() => {
      timeoutTimer = null;
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore if already exited
      }
      finish(false);
      killTimer = setTimeout(() => {
        killTimer = null;
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore if already exited
        }
      }, 100);
      killTimer.unref?.();
      child.unref?.();
    }, boundedTimeoutMs);
    timeoutTimer.unref?.();

    child.once("error", () => {
      if (killTimer !== null) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      finish(false);
    });
    child.once("close", (code) => {
      if (killTimer !== null) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      finish(code === 0);
    });
  });
}

async function safeRunCommand(
  runner: GpuProbeCommandRunner,
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<boolean> {
  try {
    return await runner(command, args, timeoutMs);
  } catch {
    return false;
  }
}

async function detectGpuBackend(
  platform: NodeJS.Platform,
  arch: string,
  runCommand: GpuProbeCommandRunner,
  timeoutMs: number,
): Promise<GpuBackend> {
  if (platform === "darwin" && arch === "arm64") {
    return "metal";
  }
  if (await safeRunCommand(runCommand, "nvidia-smi", ["-L"], timeoutMs)) {
    return "cuda";
  }
  if (await safeRunCommand(runCommand, "vulkaninfo", ["--summary"], timeoutMs)) {
    return "vulkan";
  }
  return "cpu";
}

/**
 * Probes host RAM, CPU cores, and GPU acceleration non-blockingly and returns a
 * validated `HardwareSnapshot`.
 */
export async function probeHardware(
  overrides: Partial<HardwareProbeIO> = {},
): Promise<HardwareSnapshot> {
  const totalMemFn = overrides.totalMemBytes ?? os.totalmem;
  const freeMemFn = overrides.freeMemBytes ?? os.freemem;
  const cpusFn = overrides.cpus ?? os.cpus;

  const totalRamMb =
    overrides.totalRamMb !== undefined
      ? Math.max(1, Math.round(overrides.totalRamMb))
      : Math.max(1, Math.round(totalMemFn() / BYTES_PER_MIB));

  const freeRamMb =
    overrides.freeRamMb !== undefined
      ? Math.max(0, Math.round(overrides.freeRamMb))
      : Math.max(0, Math.round(freeMemFn() / BYTES_PER_MIB));

  const cpuCores =
    overrides.cpuCores !== undefined
      ? Math.max(1, Math.round(overrides.cpuCores))
      : Math.max(1, cpusFn().length);

  const platform = overrides.platform ?? process.platform;
  const arch = overrides.arch ?? process.arch;
  const runCommand = overrides.runCommand ?? probeCommandWithTimeout;
  const timeoutMs = overrides.commandTimeoutMs ?? DEFAULT_GPU_PROBE_TIMEOUT_MS;

  const gpuBackend =
    overrides.gpuBackend ?? (await detectGpuBackend(platform, arch, runCommand, timeoutMs));

  const recommendedProfile = classifyProfile(totalRamMb, gpuBackend);
  const activeProfile = overrides.activeProfile ?? recommendedProfile;
  const ramCapsMb = getRamCapsForProfile(activeProfile);

  return HardwareSnapshotSchema.parse({
    totalRamMb,
    freeRamMb,
    cpuCores,
    gpuBackend,
    recommendedProfile,
    activeProfile,
    ramCapsMb,
  });
}
