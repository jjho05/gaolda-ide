import { z } from "zod";

/**
 * Resource allocation profile governing memory caps for app and IDE processes.
 */
export const ResourceProfileSchema = z.enum(["eco", "balanced", "performance"]);
export type ResourceProfile = z.infer<typeof ResourceProfileSchema>;

/**
 * Detected or configured GPU acceleration backend.
 */
export const GpuBackendSchema = z.enum(["metal", "cuda", "vulkan", "cpu"]);
export type GpuBackend = z.infer<typeof GpuBackendSchema>;

/**
 * Target and hard-maximum RAM budgets (in MiB) for the shell UI and IDE host.
 */
export const RamCapsSchema = z.object({
  appTarget: z.number().int().positive(),
  appHardMax: z.number().int().positive(),
  ideTarget: z.number().int().positive(),
  ideHardMax: z.number().int().positive(),
});
export type RamCaps = z.infer<typeof RamCapsSchema>;

/**
 * Point-in-time hardware capability and resource budget snapshot.
 */
export const HardwareSnapshotSchema = z.object({
  totalRamMb: z.number().int().positive(),
  freeRamMb: z.number().int().nonnegative(),
  cpuCores: z.number().int().positive(),
  gpuBackend: GpuBackendSchema,
  recommendedProfile: ResourceProfileSchema,
  activeProfile: ResourceProfileSchema,
  ramCapsMb: RamCapsSchema,
});
export type HardwareSnapshot = z.infer<typeof HardwareSnapshotSchema>;
