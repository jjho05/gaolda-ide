import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type GpuBackend,
  GpuBackendSchema,
  type LlamaRuntimeStatus,
  LlamaRuntimeStatusSchema,
  type LocalModelEntry,
  LocalModelEntrySchema,
} from "@gaolda/contracts";
import { inferQuantizationFromFilename } from "./catalog.js";
import { InvalidGgufError } from "./errors.js";
import {
  destroyWriteStreamQuietly,
  finalizeWriteStream,
  writeChunkWithBackpressure,
} from "./stream-utils.js";

const GGUF_MAGIC = Buffer.from("GGUF", "ascii");

/**
 * Options for importing a local GGUF weight file (e.g., from a USB drive).
 */
export interface ImportLocalGgufOptions {
  sourcePath: string;
  modelsDir: string;
  copyIntoManagedDir?: boolean;
  displayName?: string;
}

/**
 * Options for importing a local `llama-server` executable binary offline.
 */
export interface ImportLocalLlamaRuntimeOptions {
  sourcePath: string;
  runtimesDir: string;
  backend: GpuBackend;
}

function ensureSafeDestinationPath(targetDir: string, rawFileName: string): string {
  const baseName = path.basename(rawFileName);
  if (!baseName || baseName === "." || baseName === ".." || baseName.includes("\0")) {
    throw new Error(`Unsafe file name "${rawFileName}"`);
  }
  const resolvedDir = path.resolve(targetDir);
  const resolvedDest = path.resolve(resolvedDir, baseName);
  if (!resolvedDest.startsWith(resolvedDir + path.sep)) {
    throw new Error(`Destination path "${resolvedDest}" escapes managed directory`);
  }
  return resolvedDest;
}

function deriveModelDisplayName(fileName: string): string {
  const withoutExt = fileName.replace(/\.gguf$/i, "");
  return withoutExt.length > 0 ? withoutExt : fileName;
}

async function verifyGgufMagicHeader(filePath: string): Promise<void> {
  const magic = Buffer.alloc(GGUF_MAGIC.byteLength);
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, "r");
    const { bytesRead } = await handle.read(magic, 0, magic.byteLength, 0);
    if (bytesRead < GGUF_MAGIC.byteLength || !magic.equals(GGUF_MAGIC)) {
      throw new InvalidGgufError(
        `Invalid GGUF file "${filePath}": missing "GGUF" 4-byte magic header`,
      );
    }
  } finally {
    if (handle !== null) {
      await handle.close();
    }
  }
}

async function streamHashAndOptionalCopy(
  sourcePath: string,
  destPartPath?: string,
): Promise<{ sha256: string; sizeBytes: number }> {
  const hash = crypto.createHash("sha256");
  const readStream = fs.createReadStream(sourcePath);
  const writeStream = destPartPath ? fs.createWriteStream(destPartPath, { flags: "w" }) : null;
  let sizeBytes = 0;

  try {
    for await (const chunk of readStream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      hash.update(buf);
      sizeBytes += buf.byteLength;
      if (writeStream) {
        await writeChunkWithBackpressure(writeStream, buf);
      }
    }

    if (writeStream) {
      await finalizeWriteStream(writeStream);
    }

    return {
      sha256: hash.digest("hex"),
      sizeBytes,
    };
  } catch (err) {
    readStream.destroy();
    await destroyWriteStreamQuietly(writeStream);
    if (destPartPath) {
      await fs.promises.rm(destPartPath, { force: true }).catch(() => {});
    }
    throw err;
  }
}

async function stageOrHashSource(
  resolvedSource: string,
  destPath?: string,
): Promise<{ sha256: string; sizeBytes: number; localPath: string }> {
  if (!destPath || destPath === resolvedSource) {
    const { sha256, sizeBytes } = await streamHashAndOptionalCopy(resolvedSource);
    return { sha256, sizeBytes, localPath: resolvedSource };
  }

  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;
  try {
    const { sha256, sizeBytes } = await streamHashAndOptionalCopy(resolvedSource, partPath);
    await fs.promises.rename(partPath, destPath);
    return { sha256, sizeBytes, localPath: destPath };
  } catch (err) {
    await fs.promises.rm(partPath, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Validates and imports a local `.gguf` file offline without mutating the source file.
 * Verifies the 4-byte `"GGUF"` magic header, computes streaming SHA-256, and optionally
 * copies atomically via `.part` + rename into `modelsDir`.
 */
export async function importLocalGguf(opts: ImportLocalGgufOptions): Promise<LocalModelEntry> {
  const resolvedSource = path.resolve(opts.sourcePath);
  const stat = await fs.promises.stat(resolvedSource);
  if (!stat.isFile()) {
    throw new InvalidGgufError(`GGUF import source "${resolvedSource}" is not a regular file`);
  }
  if (stat.size < GGUF_MAGIC.byteLength) {
    throw new InvalidGgufError(
      `Invalid GGUF file "${resolvedSource}": file is smaller than 4-byte magic header`,
    );
  }

  await verifyGgufMagicHeader(resolvedSource);

  const fileName = path.basename(resolvedSource);
  const copyIntoManagedDir = opts.copyIntoManagedDir !== false;
  const targetDest = copyIntoManagedDir
    ? ensureSafeDestinationPath(opts.modelsDir, fileName)
    : undefined;
  const { sha256, sizeBytes, localPath } = await stageOrHashSource(resolvedSource, targetDest);

  const displayName = opts.displayName?.trim();
  return LocalModelEntrySchema.parse({
    id: `usb-${sha256.slice(0, 16)}`,
    name: displayName && displayName.length > 0 ? displayName : deriveModelDisplayName(fileName),
    repoId: null,
    fileName,
    quantization: inferQuantizationFromFilename(fileName),
    sizeBytes,
    sha256,
    localPath,
    source: "usb",
    createdAt: new Date().toISOString(),
  });
}

/**
 * Validates and imports a local `llama-server` executable binary offline into `runtimesDir`.
 * Copies atomically via `.part` + rename without mutating the source file, computes SHA-256,
 * and enforces `0o755` executable permissions on POSIX platforms.
 */
export async function importLocalLlamaRuntime(
  opts: ImportLocalLlamaRuntimeOptions,
): Promise<LlamaRuntimeStatus> {
  const backend = GpuBackendSchema.parse(opts.backend);
  const resolvedSource = path.resolve(opts.sourcePath);
  const stat = await fs.promises.stat(resolvedSource);
  if (!stat.isFile()) {
    throw new Error(`Runtime binary source "${resolvedSource}" is not a regular file`);
  }
  if (stat.size <= 0) {
    throw new Error(`Runtime binary source "${resolvedSource}" is empty`);
  }

  const destPath = ensureSafeDestinationPath(opts.runtimesDir, path.basename(resolvedSource));
  const { sha256, localPath } = await stageOrHashSource(resolvedSource, destPath);

  if (process.platform !== "win32") {
    await fs.promises.chmod(localPath, 0o755);
    const verified = await fs.promises.stat(localPath);
    if ((verified.mode & 0o111) === 0) {
      throw new Error(`Imported runtime binary "${localPath}" is not executable`);
    }
  }

  return LlamaRuntimeStatusSchema.parse({
    installed: true,
    binaryPath: localPath,
    backend,
    version: null,
    sha256,
  });
}
