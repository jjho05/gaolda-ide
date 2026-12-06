import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  type DownloadProgressEvent,
  DownloadProgressEventSchema,
  type DownloadTarget,
} from "@gaolda/contracts";
import {
  ChecksumMismatchError,
  DownloadCancelledError,
  InsufficientDiskSpaceError,
  OfflineModeError,
} from "./errors.js";
import { type TrackedFileWriter, createTrackedFileWriter } from "./stream-utils.js";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const DEFAULT_PROGRESS_THROTTLE_MS = 150;
const DEFAULT_FREE_SPACE_MARGIN_BYTES = 64 * 1024 * 1024; // 64 MiB safety margin

/**
 * Options for streaming and verifying a remote model or runtime artifact to disk.
 */
export interface DownloadVerifiedFileOptions {
  url: string;
  destPath: string;
  expectedSha256?: string;
  offlineMode: boolean;
  signal?: AbortSignal;
  onProgress?: (event: DownloadProgressEvent) => void;
  fetchImpl?: typeof fetch;
  downloadId?: string;
  target?: DownloadTarget;
  /**
   * When true, preserves `.part` on transient transport/truncation errors so a subsequent
   * attempt can resume via HTTP `Range` (`206 Partial Content`). Always deletes `.part` on
   * cancellation, checksum mismatch, insufficient disk space, or HTTP 4xx errors.
   */
  preservePartialOnNetworkError?: boolean;
  /** Minimum interval in ms between repeated `"downloading"` progress emissions (default 150ms). */
  progressThrottleMs?: number;
  /** Optional `statfs` implementation override for deterministic disk-space testing. */
  statfsImpl?: (targetPath: string) => Promise<{ bavail: number; bsize: number }>;
  /** Extra free-space margin in bytes required on top of 1.05x remaining size (default 64 MiB). */
  minFreeSpaceMarginBytes?: number;
}

/**
 * Metadata describing a completed and checksum-verified file download.
 */
export interface DownloadVerifiedFileResult {
  path: string;
  sizeBytes: number;
  sha256: string;
}

function emitProgress(
  onProgress: ((event: DownloadProgressEvent) => void) | undefined,
  event: DownloadProgressEvent,
): void {
  if (!onProgress) {
    return;
  }
  onProgress(DownloadProgressEventSchema.parse(event));
}

function normalizeExpectedSha256(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normalized)) {
    throw new Error("Invalid expectedSha256 format: must be a 64-character hex string");
  }
  return normalized;
}

function parseContentLength(raw: string | null): number | null {
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function computePercent(receivedBytes: number, totalBytes: number | null): number | null {
  if (totalBytes === null) {
    return null;
  }
  if (totalBytes === 0) {
    return 100;
  }
  return Math.min(100, Math.max(0, Number(((receivedBytes / totalBytes) * 100).toFixed(2))));
}

function validateHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw new Error(`Invalid download URL "${rawUrl}"`, { cause: err });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported download URL scheme "${parsed.protocol}" (expected http/https)`);
  }
  return parsed;
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return (
    err instanceof DownloadCancelledError ||
    (err instanceof Error && (err.name === "AbortError" || err.name === "DOMException"))
  );
}

function parseContentRange(
  raw: string | null,
): { start: number; end: number; total: number | null } | null {
  if (!raw) {
    return null;
  }
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(raw.trim());
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  const totalRaw = match[3];
  const total = totalRaw === "*" ? null : Number(totalRaw);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end < start ||
    (total !== null && (!Number.isSafeInteger(total) || total <= end))
  ) {
    return null;
  }
  return { start, end, total };
}

async function hashExistingFilePrefix(
  filePath: string,
  hash: crypto.Hash,
  signal?: AbortSignal,
): Promise<number> {
  let hashedBytes = 0;
  const stream = fs.createReadStream(filePath);
  try {
    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw new DownloadCancelledError(path.basename(filePath), { cause: signal.reason });
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      hash.update(buf);
      hashedBytes += buf.byteLength;
    }
  } finally {
    stream.destroy();
  }
  return hashedBytes;
}

async function ensureSufficientDiskSpace(params: {
  dirPath: string;
  fileName: string;
  remainingBytes: number;
  minMarginBytes: number;
  statfsImpl?: (targetPath: string) => Promise<{ bavail: number; bsize: number }>;
}): Promise<void> {
  if (params.remainingBytes <= 0) {
    return;
  }
  const statfsFn =
    params.statfsImpl ??
    (typeof fs.promises.statfs === "function"
      ? async (p: string) => {
          const stats = await fs.promises.statfs(p);
          return { bavail: Number(stats.bavail), bsize: Number(stats.bsize) };
        }
      : null);
  if (!statfsFn) {
    return;
  }

  let availableBytes: number;
  try {
    const stats = await statfsFn(params.dirPath);
    if (!Number.isFinite(stats.bavail) || !Number.isFinite(stats.bsize) || stats.bsize <= 0) {
      return;
    }
    availableBytes = Math.max(0, stats.bavail * stats.bsize);
  } catch {
    // Filesystem or OS does not support statfs; skip pre-flight check instead of failing spuriously.
    return;
  }

  const requiredBytes = Math.ceil(params.remainingBytes * 1.05) + params.minMarginBytes;
  if (availableBytes < requiredBytes) {
    throw new InsufficientDiskSpaceError(params.fileName, requiredBytes, availableBytes);
  }
}

class HttpStatusError extends Error {
  readonly status: number;

  constructor(status: number, fileName: string) {
    super(`Download failed with HTTP ${status} for "${fileName}"`);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

/**
 * Streams a remote file to `<destPath>.part`, computes its SHA-256 digest on the fly,
 * supports HTTP `Range` (`206 Partial Content`) resume when a valid `.part` file exists,
 * verifies free disk space via `statfs` and any expected SHA-256 checksum, and atomically
 * renames `.part` to `destPath`.
 * Refuses immediately with `OfflineModeError` when `offlineMode` is true.
 */
export async function downloadVerifiedFile(
  opts: DownloadVerifiedFileOptions,
): Promise<DownloadVerifiedFileResult> {
  if (opts.offlineMode) {
    throw new OfflineModeError("downloadVerifiedFile");
  }

  const parsedUrl = validateHttpUrl(opts.url);
  const expectedSha256 = normalizeExpectedSha256(opts.expectedSha256);
  const resolvedDest = path.resolve(opts.destPath);
  const destDir = path.dirname(resolvedDest);
  const partPath = `${resolvedDest}.part`;
  const fileName = path.basename(resolvedDest) || "download";
  const downloadId = opts.downloadId ?? crypto.randomUUID();
  const target: DownloadTarget = opts.target ?? "model";
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const throttleMs = Math.max(0, opts.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS);
  const minMarginBytes = Math.max(
    0,
    opts.minFreeSpaceMarginBytes ?? DEFAULT_FREE_SPACE_MARGIN_BYTES,
  );

  if (opts.signal?.aborted) {
    const err = new DownloadCancelledError(fileName, { cause: opts.signal.reason });
    emitProgress(opts.onProgress, {
      downloadId,
      target,
      fileName,
      receivedBytes: 0,
      totalBytes: null,
      percent: null,
      state: "cancelled",
      error: err.message,
    });
    throw err;
  }

  await fs.promises.mkdir(destDir, { recursive: true });

  // Detect resumable regular `.part` file (ignore directories so EISDIR handling stays intact).
  let existingPartSize = 0;
  try {
    const partStat = await fs.promises.stat(partPath);
    if (partStat.isFile() && partStat.size > 0) {
      existingPartSize = partStat.size;
    }
  } catch {
    existingPartSize = 0;
  }

  let writer: TrackedFileWriter | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let abortListener: (() => void) | null = null;
  let receivedBytes = 0;
  let totalBytes: number | null = null;
  let terminalEmitted = false;
  let wroteBytesToPart = existingPartSize > 0;
  let lastProgressEmitMs = 0;
  let emittedFirstChunk = false;

  const emitThrottledDownloading = (force = false) => {
    const now = performance.now();
    if (force || !emittedFirstChunk || throttleMs === 0 || now - lastProgressEmitMs >= throttleMs) {
      if (receivedBytes > existingPartSize) {
        emittedFirstChunk = true;
      }
      lastProgressEmitMs = now;
      emitProgress(opts.onProgress, {
        downloadId,
        target,
        fileName,
        receivedBytes,
        totalBytes,
        percent: computePercent(receivedBytes, totalBytes),
        state: "downloading",
        error: null,
      });
    }
  };

  try {
    const requestHeaders: Record<string, string> = {};
    if (existingPartSize > 0) {
      requestHeaders.Range = `bytes=${existingPartSize}-`;
    }

    let response = await fetchImpl(parsedUrl.toString(), {
      signal: opts.signal,
      ...(Object.keys(requestHeaders).length > 0 ? { headers: requestHeaders } : {}),
    });

    // If stale `.part` exceeded remote size (416), wipe `.part` and retry cleanly from byte 0.
    if (response.status === 416 && existingPartSize > 0) {
      await response.body?.cancel().catch(() => undefined);
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined);
      existingPartSize = 0;
      wroteBytesToPart = false;
      response = await fetchImpl(parsedUrl.toString(), { signal: opts.signal });
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new HttpStatusError(response.status, fileName);
    }

    let resuming = false;
    const contentLength = parseContentLength(response.headers.get("content-length"));
    const contentRange = parseContentRange(response.headers.get("content-range"));
    const contentEncoding = response.headers.get("content-encoding");

    if (
      response.status === 206 &&
      existingPartSize > 0 &&
      contentRange !== null &&
      contentRange.start === existingPartSize
    ) {
      resuming = true;
      totalBytes =
        contentRange.total ?? (contentLength !== null ? existingPartSize + contentLength : null);
      receivedBytes = existingPartSize;
    } else {
      existingPartSize = 0;
      receivedBytes = 0;
      totalBytes = contentLength;
    }

    // Pre-flight disk space check before writing chunks to disk.
    if (totalBytes !== null) {
      const remainingBytes = Math.max(0, totalBytes - receivedBytes);
      try {
        await ensureSufficientDiskSpace({
          dirPath: destDir,
          fileName,
          remainingBytes,
          minMarginBytes,
          ...(opts.statfsImpl ? { statfsImpl: opts.statfsImpl } : {}),
        });
      } catch (diskErr) {
        await response.body?.cancel().catch(() => undefined);
        throw diskErr;
      }
    }

    emitThrottledDownloading(true);

    const hash = crypto.createHash("sha256");
    if (resuming) {
      const hashedPrefix = await hashExistingFilePrefix(partPath, hash, opts.signal);
      if (hashedPrefix !== existingPartSize) {
        throw new Error(
          `Resumed partial file "${fileName}" changed on disk (${hashedPrefix} != ${existingPartSize} bytes)`,
        );
      }
    }

    writer = createTrackedFileWriter(partPath, { flags: resuming ? "a" : "w" });

    if (response.body === null) {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > 0) {
        hash.update(buf);
        receivedBytes += buf.byteLength;
        wroteBytesToPart = true;
        await writer.write(buf);
        emitThrottledDownloading(true);
      }
    } else {
      reader = response.body.getReader();
      if (opts.signal) {
        abortListener = () => {
          void reader?.cancel().catch(() => {});
        };
        opts.signal.addEventListener("abort", abortListener, { once: true });
      }

      while (true) {
        if (opts.signal?.aborted) {
          throw new DownloadCancelledError(fileName, { cause: opts.signal.reason });
        }
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (opts.signal?.aborted) {
          throw new DownloadCancelledError(fileName, { cause: opts.signal.reason });
        }
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          hash.update(buf);
          receivedBytes += buf.byteLength;
          wroteBytesToPart = true;
          await writer.write(buf);
          emitThrottledDownloading(false);
        }
      }
    }

    if (opts.signal?.aborted) {
      throw new DownloadCancelledError(fileName, { cause: opts.signal.reason });
    }

    await writer.finalize();
    writer = null;

    if (contentEncoding === null && totalBytes !== null && receivedBytes < totalBytes) {
      throw new Error(
        `Truncated download for "${fileName}": received ${receivedBytes} of ${totalBytes} bytes`,
      );
    }

    emitProgress(opts.onProgress, {
      downloadId,
      target,
      fileName,
      receivedBytes,
      totalBytes: totalBytes ?? receivedBytes,
      percent: 100,
      state: "verifying",
      error: null,
    });

    const actualSha256 = hash.digest("hex");
    if (expectedSha256 !== undefined && actualSha256 !== expectedSha256) {
      const mismatch = new ChecksumMismatchError(fileName, expectedSha256, actualSha256);
      await fs.promises.rm(partPath, { force: true });
      emitProgress(opts.onProgress, {
        downloadId,
        target,
        fileName,
        receivedBytes,
        totalBytes: totalBytes ?? receivedBytes,
        percent: computePercent(receivedBytes, totalBytes),
        state: "failed",
        error: mismatch.message,
      });
      terminalEmitted = true;
      throw mismatch;
    }

    await fs.promises.rename(partPath, resolvedDest);
    emitProgress(opts.onProgress, {
      downloadId,
      target,
      fileName,
      receivedBytes,
      totalBytes: totalBytes ?? receivedBytes,
      percent: 100,
      state: "completed",
      error: null,
    });
    terminalEmitted = true;

    return {
      path: resolvedDest,
      sizeBytes: receivedBytes,
      sha256: actualSha256,
    };
  } catch (err) {
    const cancelled = isAbortLikeError(err, opts.signal);
    const isHardCleanupError =
      cancelled ||
      err instanceof ChecksumMismatchError ||
      err instanceof InsufficientDiskSpaceError ||
      (err instanceof HttpStatusError && err.status >= 400 && err.status < 500);

    const shouldPreservePartial =
      opts.preservePartialOnNetworkError === true && wroteBytesToPart && !isHardCleanupError;

    if (writer !== null) {
      if (shouldPreservePartial) {
        await writer.finalize().catch(async () => {
          await writer?.destroy().catch(() => {});
        });
      } else {
        await writer.destroy();
      }
      writer = null;
    }

    if (!shouldPreservePartial) {
      await fs.promises.rm(partPath, { force: true }).catch(() => {});
    }

    const outErr = cancelled
      ? err instanceof DownloadCancelledError
        ? err
        : new DownloadCancelledError(fileName, { cause: err })
      : err instanceof Error
        ? err
        : new Error(String(err));

    if (!terminalEmitted) {
      emitProgress(opts.onProgress, {
        downloadId,
        target,
        fileName,
        receivedBytes,
        totalBytes,
        percent: computePercent(receivedBytes, totalBytes),
        state: cancelled ? "cancelled" : "failed",
        error: outErr.message,
      });
    }

    throw outErr;
  } finally {
    if (opts.signal && abortListener) {
      opts.signal.removeEventListener("abort", abortListener);
    }
    reader?.releaseLock();
  }
}
