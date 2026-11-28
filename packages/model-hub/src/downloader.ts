import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type DownloadProgressEvent,
  DownloadProgressEventSchema,
  type DownloadTarget,
} from "@gaolda/contracts";
import { ChecksumMismatchError, DownloadCancelledError, OfflineModeError } from "./errors.js";
import {
  destroyWriteStreamQuietly,
  finalizeWriteStream,
  writeChunkWithBackpressure,
} from "./stream-utils.js";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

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

/**
 * Streams a remote file to `<destPath>.part`, computes its SHA-256 digest on the fly,
 * verifies any expected SHA-256 checksum, and atomically renames `.part` to `destPath`.
 * Refuses immediately with `OfflineModeError` when `offlineMode` is true and guarantees
 * `.part` cleanup on cancellation, checksum mismatch, or transport errors.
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
  const partPath = `${resolvedDest}.part`;
  const fileName = path.basename(resolvedDest) || "download";
  const downloadId = opts.downloadId ?? crypto.randomUUID();
  const target: DownloadTarget = opts.target ?? "model";
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;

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

  await fs.promises.mkdir(path.dirname(resolvedDest), { recursive: true });

  let writeStream: fs.WriteStream | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let abortListener: (() => void) | null = null;
  let receivedBytes = 0;
  let totalBytes: number | null = null;
  let terminalEmitted = false;

  try {
    const response = await fetchImpl(parsedUrl.toString(), { signal: opts.signal });
    if (!response.ok) {
      throw new Error(`Download failed with HTTP ${response.status} for "${fileName}"`);
    }

    totalBytes = parseContentLength(response.headers.get("content-length"));
    const contentEncoding = response.headers.get("content-encoding");
    emitProgress(opts.onProgress, {
      downloadId,
      target,
      fileName,
      receivedBytes: 0,
      totalBytes,
      percent: computePercent(0, totalBytes),
      state: "downloading",
      error: null,
    });

    const hash = crypto.createHash("sha256");
    writeStream = fs.createWriteStream(partPath, { flags: "w" });

    if (response.body === null) {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > 0) {
        hash.update(buf);
        receivedBytes += buf.byteLength;
        await writeChunkWithBackpressure(writeStream, buf);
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
          await writeChunkWithBackpressure(writeStream, buf);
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
      }
    }

    if (opts.signal?.aborted) {
      throw new DownloadCancelledError(fileName, { cause: opts.signal.reason });
    }

    await finalizeWriteStream(writeStream);
    writeStream = null;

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
    await destroyWriteStreamQuietly(writeStream);
    writeStream = null;
    await fs.promises.rm(partPath, { force: true }).catch(() => {});

    const cancelled = isAbortLikeError(err, opts.signal);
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
