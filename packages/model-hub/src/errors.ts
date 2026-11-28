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
