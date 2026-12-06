import type { RamEstimate } from "@gaolda/contracts";

/**
 * Raised when a network-dependent operation is invoked while Offline Mode is active.
 */
export class OfflineModeError extends Error {
  readonly code = "OFFLINE_MODE" as const;
  readonly operation: string;

  constructor(operation = "network operation", message?: string) {
    super(
      message ??
        `Cannot perform "${operation}" while Offline Mode is enabled. Disable Offline Mode or import local files via USB.`,
    );
    this.name = "OfflineModeError";
    this.operation = operation;
  }
}

/**
 * Raised when a downloaded artifact's computed SHA-256 digest does not match expectations.
 */
export class ChecksumMismatchError extends Error {
  readonly code = "CHECKSUM_MISMATCH" as const;
  readonly expectedSha256: string;
  readonly actualSha256: string;

  constructor(fileName: string, expectedSha256: string, actualSha256: string) {
    super(
      `SHA-256 checksum mismatch for "${fileName}": expected ${expectedSha256}, got ${actualSha256}`,
    );
    this.name = "ChecksumMismatchError";
    this.expectedSha256 = expectedSha256;
    this.actualSha256 = actualSha256;
  }
}

/**
 * Raised when an active download is cancelled via an `AbortSignal`.
 */
export class DownloadCancelledError extends Error {
  readonly code = "DOWNLOAD_CANCELLED" as const;

  constructor(fileName: string, options?: { cause?: unknown }) {
    super(`Download cancelled for "${fileName}"`, options);
    this.name = "DownloadCancelledError";
  }
}

/**
 * Raised when an imported file is missing, unreadable, or lacks a valid GGUF magic header.
 */
export class InvalidGgufError extends Error {
  readonly code = "INVALID_GGUF" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "InvalidGgufError";
  }
}

/**
 * Raised when attempting to load a Red-fit (>75% free RAM) local model without explicit confirmation.
 */
export class OversizeModelError extends Error {
  readonly code = "OVERSIZE_MODEL" as const;
  readonly modelId: string;
  readonly estimate: RamEstimate;

  constructor(modelId: string, estimate: RamEstimate, message?: string) {
    super(
      message ??
        `Model "${modelId}" requires ${estimate.estimatedRamMb} MiB (${(estimate.ratio * 100).toFixed(1)}% of ${estimate.freeRamMb} MiB free RAM, fit=${estimate.fit}). Pass confirmOversize: true to load anyway.`,
    );
    this.name = "OversizeModelError";
    this.modelId = modelId;
    this.estimate = estimate;
  }
}

/**
 * Raised when no executable local `llama-server` binary is installed or configured.
 */
export class LlamaRuntimeNotInstalledError extends Error {
  readonly code = "RUNTIME_NOT_INSTALLED" as const;

  constructor(
    message = 'Local "llama-server" runtime is not installed. Download or import a runtime binary first.',
  ) {
    super(message);
    this.name = "LlamaRuntimeNotInstalledError";
  }
}

/**
 * Raised when an in-flight or queued model load is aborted by `unload()` or `dispose()`.
 */
export class LlamaServerLoadAbortedError extends Error {
  readonly code = "LLAMA_LOAD_ABORTED" as const;

  constructor(message = "Local model load aborted", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlamaServerLoadAbortedError";
  }
}

/**
 * Raised when a custom provider or LAN host URL violates strict HTTP(S) / anti-SSRF validation.
 */
export class InvalidProviderUrlError extends Error {
  readonly code = "INVALID_PROVIDER_URL" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "InvalidProviderUrlError";
  }
}

/**
 * Raised when the host OS Keychain / Secret Service / DPAPI backend is unavailable.
 */
export class KeychainUnavailableError extends Error {
  readonly code = "KEYCHAIN_UNAVAILABLE" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "KeychainUnavailableError";
  }
}

/**
 * Raised when no matching local, external, or cloud model route can satisfy a routing request.
 */
export class ModelRouteNotFoundError extends Error {
  readonly code = "MODEL_ROUTE_NOT_FOUND" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ModelRouteNotFoundError";
  }
}

/**
 * Raised when the destination filesystem lacks enough free space for a model or runtime download.
 */
export class InsufficientDiskSpaceError extends Error {
  readonly code = "INSUFFICIENT_DISK_SPACE" as const;
  readonly requiredBytes: number;
  readonly availableBytes: number;

  constructor(fileName: string, requiredBytes: number, availableBytes: number) {
    const reqGb = (requiredBytes / (1024 * 1024 * 1024)).toFixed(2);
    const availGb = (availableBytes / (1024 * 1024 * 1024)).toFixed(2);
    super(
      `Insufficient disk space for "${fileName}": needs at least ${reqGb} GiB free, only ${availGb} GiB available.`,
    );
    this.name = "InsufficientDiskSpaceError";
    this.requiredBytes = requiredBytes;
    this.availableBytes = availableBytes;
  }
}
