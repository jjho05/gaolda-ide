import { HardwareSnapshotSchema } from "@gaolda/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  classifyProfile,
  parseDarwinVmStatAvailableBytes,
  parseLinuxMemAvailableBytes,
  probeCommandWithTimeout,
  probeHardware,
} from "../src/hardware-profiler.js";

describe("Hardware Profiler", () => {
  it("classifies 8GB RAM laptops into eco with exact 150/420 MB targets", async () => {
    expect(classifyProfile(8192, "cpu")).toBe("eco");
    expect(classifyProfile(8192, "metal")).toBe("eco");
    expect(classifyProfile(16384, "metal")).toBe("balanced");
    expect(classifyProfile(32768, "cuda")).toBe("performance");

    const snap = await probeHardware({
      totalRamMb: 8192,
      freeRamMb: 4000,
      cpuCores: 8,
      gpuBackend: "cpu",
    });
    expect(snap.recommendedProfile).toBe("eco");
    expect(snap.activeProfile).toBe("eco");
    expect(snap.ramCapsMb).toEqual({
      appTarget: 150,
      appHardMax: 200,
      ideTarget: 420,
      ideHardMax: 600,
    });
    expect(() => HardwareSnapshotSchema.parse(snap)).not.toThrow();
  });

  it("enforces exact RAM tier thresholds across cpu and GPU backends", () => {
    // <= 8192 always eco
    expect(classifyProfile(4096, "cuda")).toBe("eco");
    expect(classifyProfile(8192, "cuda")).toBe("eco");

    // cpu + < 12288 -> eco; >= 12288 -> balanced
    expect(classifyProfile(8193, "cpu")).toBe("eco");
    expect(classifyProfile(12287, "cpu")).toBe("eco");
    expect(classifyProfile(12288, "cpu")).toBe("balanced");

    // GPU-accelerated > 8192 and < 28672 -> balanced
    expect(classifyProfile(8193, "metal")).toBe("balanced");
    expect(classifyProfile(16384, "vulkan")).toBe("balanced");
    expect(classifyProfile(28671, "cuda")).toBe("balanced");

    // >= 28672 -> performance (regardless of GPU)
    expect(classifyProfile(28672, "cuda")).toBe("performance");
    expect(classifyProfile(28672, "cpu")).toBe("performance");
  });

  it("maps balanced and performance RAM caps accurately and applies activeProfile override", async () => {
    const balancedSnap = await probeHardware({
      totalRamMb: 16384,
      freeRamMb: 9000,
      cpuCores: 8,
      gpuBackend: "metal",
    });
    expect(balancedSnap.recommendedProfile).toBe("balanced");
    expect(balancedSnap.ramCapsMb).toEqual({
      appTarget: 220,
      appHardMax: 320,
      ideTarget: 650,
      ideHardMax: 900,
    });

    const perfSnap = await probeHardware({
      totalRamMb: 32768,
      freeRamMb: 20000,
      cpuCores: 16,
      gpuBackend: "cuda",
    });
    expect(perfSnap.recommendedProfile).toBe("performance");
    expect(perfSnap.ramCapsMb).toEqual({
      appTarget: 320,
      appHardMax: 480,
      ideTarget: 1024,
      ideHardMax: 1536,
    });

    // Overriding activeProfile updates ramCapsMb while preserving recommendedProfile
    const overridden = await probeHardware({
      totalRamMb: 8192,
      freeRamMb: 4000,
      cpuCores: 8,
      gpuBackend: "cpu",
      activeProfile: "performance",
    });
    expect(overridden.recommendedProfile).toBe("eco");
    expect(overridden.activeProfile).toBe("performance");
    expect(overridden.ramCapsMb).toEqual({
      appTarget: 320,
      appHardMax: 480,
      ideTarget: 1024,
      ideHardMax: 1536,
    });
  });

  it("probes GPU backends non-blockingly with 1500ms default timeout across OSes", async () => {
    const neverCalled = vi.fn(async () => true);
    const macArmSnap = await probeHardware({
      platform: "darwin",
      arch: "arm64",
      totalMemBytes: () => 16 * 1024 * 1024 * 1024,
      freeMemBytes: () => 8 * 1024 * 1024 * 1024,
      cpus: () =>
        Array.from({ length: 8 }, () => ({
          model: "M",
          speed: 3000,
          times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 },
        })),
      runCommand: neverCalled,
    });
    expect(macArmSnap.gpuBackend).toBe("metal");
    expect(neverCalled).not.toHaveBeenCalled();

    const cudaCmd = vi.fn(async (cmd: string, _args: string[], timeoutMs: number) => {
      expect(timeoutMs).toBe(1500);
      return cmd === "nvidia-smi";
    });
    const linuxCuda = await probeHardware({
      platform: "linux",
      arch: "x64",
      totalRamMb: 32768,
      freeRamMb: 16000,
      cpuCores: 12,
      runCommand: cudaCmd,
    });
    expect(linuxCuda.gpuBackend).toBe("cuda");
    expect(cudaCmd).toHaveBeenCalledTimes(1);
    expect(cudaCmd).toHaveBeenCalledWith("nvidia-smi", ["-L"], 1500);

    const vulkanCmd = vi.fn(async (cmd: string) => cmd === "vulkaninfo");
    const winVulkan = await probeHardware({
      platform: "win32",
      arch: "x64",
      totalRamMb: 16384,
      freeRamMb: 8000,
      cpuCores: 8,
      runCommand: vulkanCmd,
    });
    expect(winVulkan.gpuBackend).toBe("vulkan");
    expect(vulkanCmd).toHaveBeenNthCalledWith(1, "nvidia-smi", ["-L"], 1500);
    expect(vulkanCmd).toHaveBeenNthCalledWith(2, "vulkaninfo", ["--summary"], 1500);

    const throwingCmd = vi.fn(async () => {
      throw new Error("ENOENT");
    });
    const cpuFallback = await probeHardware({
      platform: "linux",
      arch: "x64",
      totalRamMb: 8192,
      freeRamMb: 3000,
      cpuCores: 4,
      runCommand: throwingCmd,
    });
    expect(cpuFallback.gpuBackend).toBe("cpu");
  });

  it("enforces command timeout and handles missing binaries in probeCommandWithTimeout", async () => {
    const missing = await probeCommandWithTimeout("gaolda-nonexistent-gpu-tool-xyz", [], 200);
    expect(missing).toBe(false);

    const startedAt = Date.now();
    const timedOut = await probeCommandWithTimeout(
      process.execPath,
      ["-e", "setTimeout(() => {}, 5000)"],
      60,
    );
    expect(timedOut).toBe(false);
    expect(Date.now() - startedAt).toBeLessThan(1000);

    const ok = await probeCommandWithTimeout(process.execPath, ["-e", "process.exit(0)"], 2500);
    expect(ok).toBe(true);
  });

  it("parses macOS vm_stat reclaimable pages and Linux /proc/meminfo MemAvailable", () => {
    const vmStat = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages free:                                     4000.",
      "Pages inactive:                               140000.",
      "Pages speculative:                              2000.",
      "Pages purgeable:                                4000.",
    ].join("\n");
    expect(parseDarwinVmStatAvailableBytes(vmStat)).toBe(150000 * 16384);
    expect(
      parseLinuxMemAvailableBytes("MemTotal:       16384000 kB\nMemAvailable:   12345678 kB\n"),
    ).toBe(12345678 * 1024);
  });
});
