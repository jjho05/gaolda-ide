import {
  type RamEstimate,
  RamEstimateSchema,
  type RamFitStatus,
  type ResourceProfile,
  ResourceProfileSchema,
} from "@gaolda/contracts";

const BYTES_PER_MIB = 1024 * 1024;
const GREEN_RATIO_LIMIT = 0.55;
const YELLOW_RATIO_LIMIT = 0.75;
const SUGGESTED_CONTEXT_CAP_DEFAULT = 8192;
const SUGGESTED_CONTEXT_CAP_PERFORMANCE = 16384;

/**
 * Returns the recommended local context window (`--ctx-size`) for a hardware resource profile.
 */
export function resolveDefaultCtxForProfile(profile: ResourceProfile): number {
  const valid = ResourceProfileSchema.parse(profile);
  switch (valid) {
    case "eco":
      return 8192;
    case "balanced":
      return 16384;
    case "performance":
      return 32768;
  }
}

/**
 * Deterministic KV cache memory estimate per context token (128 KiB/token for 7B FP16 KV cache).
 */
export const DEFAULT_KV_BYTES_PER_TOKEN = 131_072;

/**
 * Runtime overhead multiplier applied to GGUF file size (weights + scratch/compute buffers).
 */
export const GGUF_OVERHEAD_MULTIPLIER = 1.15;

/**
 * Input parameters for estimating local GGUF inference memory usage and hardware fit.
 */
export interface EstimateModelRamOptions {
  ggufBytes: number;
  ctxTokens: number;
  freeRamBytes: number;
  profile: ResourceProfile;
}

/**
 * Computes the deterministic KV cache footprint in bytes for a target context length.
 */
export function kvCacheBytes(
  ctxTokens: number,
  bytesPerToken: number = DEFAULT_KV_BYTES_PER_TOKEN,
): number {
  if (!Number.isInteger(ctxTokens) || ctxTokens <= 0) {
    throw new RangeError(`ctxTokens must be a positive integer, received ${String(ctxTokens)}`);
  }
  if (!Number.isFinite(bytesPerToken) || bytesPerToken < 0) {
    throw new RangeError(
      `bytesPerToken must be a non-negative finite number, received ${String(bytesPerToken)}`,
    );
  }
  return Math.ceil(ctxTokens * bytesPerToken);
}

/**
 * Evaluates total estimated RAM footprint (`ceil(ggufBytes * 1.15 + kvCacheBytes(ctxTokens))`)
 * against currently free host RAM using Spec §4.4 traffic-light thresholds.
 */
export function estimateModelRam(opts: EstimateModelRamOptions): RamEstimate {
  ResourceProfileSchema.parse(opts.profile);

  if (!Number.isFinite(opts.ggufBytes) || opts.ggufBytes < 0) {
    throw new RangeError(
      `ggufBytes must be a non-negative finite number, received ${String(opts.ggufBytes)}`,
    );
  }
  if (!Number.isFinite(opts.freeRamBytes) || opts.freeRamBytes < 0) {
    throw new RangeError(
      `freeRamBytes must be a non-negative finite number, received ${String(opts.freeRamBytes)}`,
    );
  }

  const ggufBytes = Math.round(opts.ggufBytes);
  const freeRamBytes = Math.round(opts.freeRamBytes);
  const kvBytes = kvCacheBytes(opts.ctxTokens);
  const estimatedRamBytes = Math.ceil(ggufBytes * GGUF_OVERHEAD_MULTIPLIER + kvBytes);

  const rawRatio = freeRamBytes > 0 ? estimatedRamBytes / freeRamBytes : Number.POSITIVE_INFINITY;
  const fit: RamFitStatus =
    rawRatio <= GREEN_RATIO_LIMIT ? "green" : rawRatio <= YELLOW_RATIO_LIMIT ? "yellow" : "red";

  // Keep ratio JSON-safe and finite for Ring 2 RPC & Zod validation when freeRamBytes === 0.
  const ratio = Number.isFinite(rawRatio) ? rawRatio : 1;
  const suggestedCap =
    opts.profile === "performance"
      ? SUGGESTED_CONTEXT_CAP_PERFORMANCE
      : SUGGESTED_CONTEXT_CAP_DEFAULT;
  const suggestedCtx = fit === "green" ? null : Math.min(opts.ctxTokens, suggestedCap);
  const requiresConfirmation = fit === "red";

  return RamEstimateSchema.parse({
    ggufBytes,
    ctxTokens: opts.ctxTokens,
    kvCacheBytes: kvBytes,
    estimatedRamBytes,
    estimatedRamMb: Number((estimatedRamBytes / BYTES_PER_MIB).toFixed(2)),
    freeRamBytes,
    freeRamMb: Number((freeRamBytes / BYTES_PER_MIB).toFixed(2)),
    ratio,
    fit,
    suggestedCtx,
    requiresConfirmation,
  });
}
