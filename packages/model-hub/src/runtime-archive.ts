import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { type TrackedFileWriter, createTrackedFileWriter } from "./stream-utils.js";

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP64_EXTRA_HEADER_ID = 0x0001;

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_EXTRACTED_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB safety cap
const DEFAULT_MAX_ENTRIES = 10_000;

export class RuntimeArchiveError extends Error {
  readonly code = "INVALID_RUNTIME_ARCHIVE";

  constructor(message: string) {
    super(message);
    this.name = "RuntimeArchiveError";
  }
}

export type RuntimeArchiveKind = "zip" | "targz";

export interface ExtractRuntimeArchiveOptions {
  archivePath: string;
  extractDir: string;
  maxExtractedBytes?: number;
  maxEntries?: number;
}

export interface ExtractRuntimeArchiveResult {
  binaryPath: string;
  extractedCount: number;
  extractedDir: string;
}

interface PendingSymlink {
  archiveEntryName: string;
  destPath: string;
  target: string;
}

/**
 * Returns `true` when the filename or path ends with a supported runtime archive suffix.
 */
export function isSupportedRuntimeArchiveName(filePathOrName: string): boolean {
  const lower = filePathOrName.trim().toLowerCase();
  return lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz");
}

/**
 * Sniffs magic bytes (first 4 bytes) to identify whether a downloaded file is a `.zip` or
 * gzip-compressed `.tar.gz` archive, returning `null` for raw executables.
 */
export function detectRuntimeArchiveKind(filePath: string): RuntimeArchiveKind | null {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 4) {
      return null;
    }
    const header = Buffer.alloc(4);
    fd = fs.openSync(filePath, "r");
    const bytesRead = fs.readSync(fd, header, 0, 4, 0);
    if (bytesRead < 2) {
      return null;
    }
    // ZIP magic: PK\x03\x04 or empty PK\x05\x06
    if (
      bytesRead >= 4 &&
      header[0] === 0x50 &&
      header[1] === 0x4b &&
      ((header[2] === 0x03 && header[3] === 0x04) || (header[2] === 0x05 && header[3] === 0x06))
    ) {
      return "zip";
    }
    // Gzip magic: \x1f\x8b
    if (header[0] === 0x1f && header[1] === 0x8b) {
      return "targz";
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function validateSafeArchiveRelPath(rawName: string): string {
  if (!rawName || rawName.includes("\0")) {
    throw new RuntimeArchiveError(`Blocked invalid archive entry path: "${rawName}"`);
  }
  const normalized = rawName.replaceAll("\\", "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new RuntimeArchiveError(`Blocked absolute archive entry path: "${rawName}"`);
  }
  const trimmed = normalized.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!trimmed || trimmed === ".") {
    return "";
  }
  const parts = trimmed.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  if (parts.length === 0) {
    return "";
  }
  if (parts.some((seg) => seg === "..")) {
    throw new RuntimeArchiveError(`Blocked path-traversal entry in archive: "${rawName}"`);
  }
  return parts.join("/");
}

function resolveInsideDir(rootDir: string, relPosixPath: string): string {
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(absRoot, ...relPosixPath.split("/"));
  const rel = path.relative(absRoot, absTarget);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new RuntimeArchiveError(`Archive path escaped extraction root: "${relPosixPath}"`);
  }
  return absTarget;
}

function isExecutableOrSharedLib(relPath: string, posixMode?: number): boolean {
  if (posixMode !== undefined && (posixMode & 0o111) !== 0) {
    return true;
  }
  const base = path.posix.basename(relPath).toLowerCase();
  if (base.startsWith("llama-") || base === "ggml-rpc-server") {
    return true;
  }
  return base.endsWith(".dylib") || base.endsWith(".so") || /\.so\.\d+/.test(base);
}

function applySafeFilePermissions(filePath: string, relPath: string, posixMode?: number): void {
  if (process.platform === "win32") {
    return;
  }
  const desired = isExecutableOrSharedLib(relPath, posixMode) ? 0o755 : 0o644;
  fs.chmodSync(filePath, desired);
}

function finalizeSymlinksSafe(rootDir: string, symlinks: readonly PendingSymlink[]): void {
  const absRoot = path.resolve(rootDir);
  const remaining = [...symlinks];
  const resolvedSymlinks = new Set<string>();

  for (const link of remaining) {
    if (!link.target || link.target.includes("\0")) {
      throw new RuntimeArchiveError(
        `Blocked empty/NUL symlink target for "${link.archiveEntryName}"`,
      );
    }
    const cleanTarget = link.target.replaceAll("\\", "/");
    if (cleanTarget.startsWith("/") || /^[a-zA-Z]:/.test(cleanTarget)) {
      throw new RuntimeArchiveError(
        `Blocked absolute symlink target "${link.target}" in "${link.archiveEntryName}"`,
      );
    }
    const resolvedTarget = path.resolve(path.dirname(link.destPath), cleanTarget);
    const rel = path.relative(absRoot, resolvedTarget);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new RuntimeArchiveError(
        `Blocked escaping symlink target "${link.target}" in "${link.archiveEntryName}"`,
      );
    }
  }

  // Create symlinks across passes so chained symlinks (libfoo.dylib -> libfoo.1.dylib -> libfoo.1.2.0.dylib)
  // work cleanly even if Windows falls back to copying the resolved target file.
  let progress = true;
  let pending = remaining;
  while (pending.length > 0 && progress) {
    progress = false;
    const nextPending: PendingSymlink[] = [];
    for (const link of pending) {
      const targetAbs = path.resolve(
        path.dirname(link.destPath),
        link.target.replaceAll("\\", "/"),
      );
      fs.mkdirSync(path.dirname(link.destPath), { recursive: true });
      if (process.platform === "win32") {
        if (fs.existsSync(targetAbs)) {
          fs.rmSync(link.destPath, { force: true });
          try {
            fs.symlinkSync(link.target, link.destPath, "file");
          } catch {
            fs.copyFileSync(targetAbs, link.destPath);
          }
          resolvedSymlinks.add(link.destPath);
          progress = true;
        } else {
          nextPending.push(link);
        }
      } else {
        fs.rmSync(link.destPath, { force: true });
        fs.symlinkSync(link.target, link.destPath);
        resolvedSymlinks.add(link.destPath);
        progress = true;
      }
    }
    pending = nextPending;
  }

  for (const unresolved of pending) {
    const targetAbs = path.resolve(
      path.dirname(unresolved.destPath),
      unresolved.target.replaceAll("\\", "/"),
    );
    fs.mkdirSync(path.dirname(unresolved.destPath), { recursive: true });
    fs.rmSync(unresolved.destPath, { force: true });
    if (fs.existsSync(targetAbs)) {
      fs.copyFileSync(targetAbs, unresolved.destPath);
    }
  }
}

function readUInt64LEAsSafeNumber(buf: Buffer, offset: number, fieldName: string): number {
  const val = Number(buf.readBigUInt64LE(offset));
  if (!Number.isSafeInteger(val) || val < 0) {
    throw new RuntimeArchiveError(`ZIP64 field "${fieldName}" exceeds safe integer range`);
  }
  return val;
}

function parseZip64ExtraFields(opts: {
  extraBuf: Buffer;
  uncompressedSize: number;
  compressedSize: number;
  localHeaderOffset: number;
}): { uncompressedSize: number; compressedSize: number; localHeaderOffset: number } {
  let { uncompressedSize, compressedSize, localHeaderOffset } = opts;
  let pos = 0;
  while (pos + 4 <= opts.extraBuf.length) {
    const headerId = opts.extraBuf.readUInt16LE(pos);
    const dataSize = opts.extraBuf.readUInt16LE(pos + 2);
    pos += 4;
    if (pos + dataSize > opts.extraBuf.length) {
      break;
    }
    if (headerId === ZIP64_EXTRA_HEADER_ID) {
      let inner = pos;
      if (uncompressedSize === 0xffffffff && inner + 8 <= pos + dataSize) {
        uncompressedSize = readUInt64LEAsSafeNumber(opts.extraBuf, inner, "uncompressedSize");
        inner += 8;
      }
      if (compressedSize === 0xffffffff && inner + 8 <= pos + dataSize) {
        compressedSize = readUInt64LEAsSafeNumber(opts.extraBuf, inner, "compressedSize");
        inner += 8;
      }
      if (localHeaderOffset === 0xffffffff && inner + 8 <= pos + dataSize) {
        localHeaderOffset = readUInt64LEAsSafeNumber(opts.extraBuf, inner, "localHeaderOffset");
      }
      break;
    }
    pos += dataSize;
  }
  return { uncompressedSize, compressedSize, localHeaderOffset };
}

function extractZipToDir(
  archivePath: string,
  destDir: string,
  maxExtractedBytes: number,
  maxEntries: number,
): number {
  const zipBuf = fs.readFileSync(archivePath);
  if (zipBuf.length < 22) {
    throw new RuntimeArchiveError("Archive is truncated or not a valid ZIP file");
  }

  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65_557);
  for (let pos = zipBuf.length - 22; pos >= minOffset; pos--) {
    if (zipBuf.readUInt32LE(pos) === ZIP_EOCD_SIG) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new RuntimeArchiveError("Corrupt runtime ZIP archive: missing End of Central Directory");
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > maxEntries) {
    throw new RuntimeArchiveError(`Runtime ZIP exceeds max allowed entry count (${maxEntries})`);
  }

  const symlinks: PendingSymlink[] = [];
  let totalBytes = 0;
  let extractedFiles = 0;
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== ZIP_CENTRAL_HEADER_SIG) {
      throw new RuntimeArchiveError("Corrupt runtime ZIP archive: invalid central directory entry");
    }

    const compressionMethod = zipBuf.readUInt16LE(cursor + 10);
    let compressedSize = zipBuf.readUInt32LE(cursor + 20);
    let uncompressedSize = zipBuf.readUInt32LE(cursor + 24);
    const fileNameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const externalAttrs = zipBuf.readUInt32LE(cursor + 38);
    let localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);

    const rawName = zipBuf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString("utf8");
    const extraBuf = zipBuf.subarray(
      cursor + 46 + fileNameLen,
      cursor + 46 + fileNameLen + extraLen,
    );
    cursor += 46 + fileNameLen + extraLen + commentLen;

    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      const resolved = parseZip64ExtraFields({
        extraBuf,
        uncompressedSize,
        compressedSize,
        localHeaderOffset,
      });
      uncompressedSize = resolved.uncompressedSize;
      compressedSize = resolved.compressedSize;
      localHeaderOffset = resolved.localHeaderOffset;
    }

    const relPath = validateSafeArchiveRelPath(rawName);
    if (!relPath) {
      continue;
    }
    const targetPath = resolveInsideDir(destDir, relPath);
    if (rawName.endsWith("/") || rawName.endsWith("\\")) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (
      localHeaderOffset + 30 > zipBuf.length ||
      zipBuf.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_HEADER_SIG
    ) {
      throw new RuntimeArchiveError(`Corrupt ZIP local file header for "${rawName}"`);
    }

    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuf.length) {
      throw new RuntimeArchiveError(`Truncated ZIP entry payload for "${rawName}"`);
    }

    const compressed = zipBuf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (compressionMethod === 0) {
      data = Buffer.from(compressed);
    } else if (compressionMethod === 8) {
      data = zlib.inflateRawSync(compressed);
    } else {
      throw new RuntimeArchiveError(
        `Unsupported ZIP compression method ${compressionMethod} for "${rawName}"`,
      );
    }

    totalBytes += data.length;
    if (totalBytes > maxExtractedBytes) {
      throw new RuntimeArchiveError("Runtime ZIP archive exceeds safety size limit");
    }

    const posixMode = (externalAttrs >>> 16) & 0o177777;
    const isSymlink = (posixMode & 0o170000) === 0o120000;
    if (isSymlink) {
      symlinks.push({
        archiveEntryName: rawName,
        destPath: targetPath,
        target: data.toString("utf8"),
      });
      continue;
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, data);
    applySafeFilePermissions(targetPath, relPath, posixMode & 0o777);
    extractedFiles += 1;
  }

  finalizeSymlinksSafe(destDir, symlinks);
  return extractedFiles + symlinks.length;
}

function parseTarNumber(buf: Buffer, offset: number, length: number): number {
  const slice = buf.subarray(offset, offset + length);
  const firstByte = slice[0] ?? 0;
  if (slice.length > 0 && (firstByte & 0x80) !== 0) {
    // GNU base-256 unsigned encoding
    let acc = 0;
    for (let i = 0; i < slice.length; i++) {
      const byte = i === 0 ? firstByte & 0x7f : (slice[i] ?? 0);
      acc = acc * 256 + byte;
    }
    return acc;
  }
  const nulIdx = slice.indexOf(0);
  const text = (nulIdx >= 0 ? slice.subarray(0, nulIdx) : slice).toString("ascii").trim();
  if (!text) return 0;
  const parsed = Number.parseInt(text, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new RuntimeArchiveError(`Invalid tar numeric field: "${text}"`);
  }
  return parsed;
}

function parseTarString(buf: Buffer, offset: number, length: number): string {
  const slice = buf.subarray(offset, offset + length);
  const nulIdx = slice.indexOf(0);
  return (nulIdx >= 0 ? slice.subarray(0, nulIdx) : slice).toString("utf8");
}

function parsePaxHeaders(payload: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  const text = payload.toString("utf8");
  let idx = 0;
  while (idx < text.length) {
    const spaceIdx = text.indexOf(" ", idx);
    if (spaceIdx < 0) break;
    const lenStr = text.slice(idx, spaceIdx);
    const recLen = Number.parseInt(lenStr, 10);
    if (!Number.isFinite(recLen) || recLen <= 0) break;
    const recordEnd = idx + recLen;
    const record = text.slice(spaceIdx + 1, Math.max(spaceIdx + 1, recordEnd - 1));
    const eqIdx = record.indexOf("=");
    if (eqIdx > 0) {
      result[record.slice(0, eqIdx)] = record.slice(eqIdx + 1);
    }
    idx = recordEnd;
  }
  return result;
}

async function extractTarGzToDir(
  archivePath: string,
  destDir: string,
  maxExtractedBytes: number,
  maxEntries: number,
): Promise<number> {
  const symlinks: PendingSymlink[] = [];
  let entryCount = 0;
  let totalBytes = 0;
  let paxOverrides: Record<string, string> = {};
  let gnuLongName: string | null = null;
  let gnuLongLink: string | null = null;

  let state: "header" | "file" | "meta" | "pad" = "header";
  let pendingChunks: Buffer[] = [];
  let pendingBytes = 0;
  let remainingFileBytes = 0;
  let remainingPadBytes = 0;
  const writerHolder: { current: TrackedFileWriter | null } = { current: null };
  let currentFileTargetPath = "";
  let currentFileRelPath = "";
  let currentFileMode = 0o644;
  let currentMetaType: "x" | "g" | "L" | "K" | null = null;
  let metaChunks: Buffer[] = [];
  let metaBytes = 0;

  const consumeChunk = async (chunk: Buffer): Promise<void> => {
    let offset = 0;
    while (offset < chunk.length) {
      if (state === "header") {
        const needed = TAR_BLOCK_SIZE - pendingBytes;
        const take = Math.min(needed, chunk.length - offset);
        pendingChunks.push(chunk.subarray(offset, offset + take));
        pendingBytes += take;
        offset += take;

        if (pendingBytes < TAR_BLOCK_SIZE) {
          continue;
        }
        const header = Buffer.concat(pendingChunks, TAR_BLOCK_SIZE);
        pendingChunks = [];
        pendingBytes = 0;

        // Two consecutive 512-byte NUL blocks signal EOF
        if (header.every((b) => b === 0)) {
          continue;
        }

        const rawTypeByte = header[156] ?? 0;
        const typeFlag = rawTypeByte === 0 ? "0" : String.fromCharCode(rawTypeByte);
        const mode = parseTarNumber(header, 100, 8) & 0o777;
        const headerSize = parseTarNumber(header, 124, 12);
        const size =
          paxOverrides.size !== undefined ? Number.parseInt(paxOverrides.size, 10) : headerSize;
        if (!Number.isFinite(size) || size < 0) {
          throw new RuntimeArchiveError("Corrupt tar entry size");
        }

        if (typeFlag === "x" || typeFlag === "g" || typeFlag === "L" || typeFlag === "K") {
          if (size > 16 * 1024 * 1024) {
            throw new RuntimeArchiveError("Tar metadata header exceeds safety cap");
          }
          currentMetaType = typeFlag;
          metaChunks = [];
          metaBytes = 0;
          remainingFileBytes = size;
          remainingPadBytes = (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
          state = size > 0 ? "meta" : remainingPadBytes > 0 ? "pad" : "header";
          continue;
        }

        const headerName = parseTarString(header, 0, 100);
        const headerPrefix = parseTarString(header, 345, 155);
        const rawCombinedName =
          paxOverrides.path ??
          gnuLongName ??
          (headerPrefix ? `${headerPrefix}/${headerName}` : headerName);
        const rawLinkName =
          paxOverrides.linkpath ?? gnuLongLink ?? parseTarString(header, 157, 100);

        paxOverrides = {};
        gnuLongName = null;
        gnuLongLink = null;

        entryCount += 1;
        if (entryCount > maxEntries) {
          throw new RuntimeArchiveError(`Runtime tar archive exceeds max entries (${maxEntries})`);
        }
        totalBytes += size;
        if (totalBytes > maxExtractedBytes) {
          throw new RuntimeArchiveError("Runtime tar archive exceeds safety size limit");
        }

        const relPath = validateSafeArchiveRelPath(rawCombinedName);
        remainingFileBytes = size;
        remainingPadBytes = (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;

        if (!relPath) {
          state = size > 0 ? "meta" : remainingPadBytes > 0 ? "pad" : "header";
          currentMetaType = null;
          continue;
        }

        const targetPath = resolveInsideDir(destDir, relPath);
        if (typeFlag === "5") {
          fs.mkdirSync(targetPath, { recursive: true });
          state = remainingPadBytes > 0 ? "pad" : "header";
        } else if (typeFlag === "2") {
          symlinks.push({
            archiveEntryName: rawCombinedName,
            destPath: targetPath,
            target: rawLinkName,
          });
          state = remainingPadBytes > 0 ? "pad" : "header";
        } else if (typeFlag === "0") {
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          if (size === 0) {
            fs.writeFileSync(targetPath, Buffer.alloc(0));
            applySafeFilePermissions(targetPath, relPath, mode);
            state = remainingPadBytes > 0 ? "pad" : "header";
          } else {
            currentFileTargetPath = targetPath;
            currentFileRelPath = relPath;
            currentFileMode = mode;
            writerHolder.current = createTrackedFileWriter(targetPath);
            state = "file";
          }
        } else {
          // Skip other special entry types while advancing cleanly past any payload/padding
          currentMetaType = null;
          state = size > 0 ? "meta" : remainingPadBytes > 0 ? "pad" : "header";
        }
      } else if (state === "meta") {
        const take = Math.min(remainingFileBytes, chunk.length - offset);
        if (currentMetaType !== null && take > 0) {
          metaChunks.push(chunk.subarray(offset, offset + take));
          metaBytes += take;
        }
        offset += take;
        remainingFileBytes -= take;
        if (remainingFileBytes === 0) {
          const payload = Buffer.concat(metaChunks, metaBytes);
          if (currentMetaType === "x") {
            paxOverrides = { ...paxOverrides, ...parsePaxHeaders(payload) };
          } else if (currentMetaType === "L") {
            gnuLongName = payload.toString("utf8").replace(/\0+$/, "");
          } else if (currentMetaType === "K") {
            gnuLongLink = payload.toString("utf8").replace(/\0+$/, "");
          }
          currentMetaType = null;
          metaChunks = [];
          metaBytes = 0;
          state = remainingPadBytes > 0 ? "pad" : "header";
        }
      } else if (state === "file") {
        const take = Math.min(remainingFileBytes, chunk.length - offset);
        const slice = chunk.subarray(offset, offset + take);
        offset += take;
        remainingFileBytes -= take;
        const activeWriter = writerHolder.current;
        if (activeWriter && slice.length > 0) {
          await activeWriter.write(slice);
        }
        if (remainingFileBytes === 0) {
          writerHolder.current = null;
          if (activeWriter) {
            await activeWriter.finalize();
          }
          applySafeFilePermissions(currentFileTargetPath, currentFileRelPath, currentFileMode);
          state = remainingPadBytes > 0 ? "pad" : "header";
        }
      } else if (state === "pad") {
        const take = Math.min(remainingPadBytes, chunk.length - offset);
        offset += take;
        remainingPadBytes -= take;
        if (remainingPadBytes === 0) {
          state = "header";
        }
      }
    }
  };

  const gunzip = zlib.createGunzip();
  const fileStream = fs.createReadStream(archivePath);
  const piped = fileStream.pipe(gunzip);
  fileStream.on("error", (err) => gunzip.destroy(err));

  try {
    for await (const chunk of piped) {
      await consumeChunk(chunk as Buffer);
    }
  } finally {
    if (writerHolder.current) {
      await writerHolder.current.destroy().catch(() => undefined);
      writerHolder.current = null;
    }
  }

  if (state !== "header" || pendingBytes !== 0) {
    throw new RuntimeArchiveError("Corrupt or truncated runtime .tar.gz archive");
  }

  finalizeSymlinksSafe(destDir, symlinks);
  return entryCount;
}

/**
 * Recursively discovers `llama-server` / `llama-server.exe` inside an extracted directory,
 * preferring shallowest matches (e.g. `llama-server`, `llama-b13002/llama-server`,
 * `build/bin/llama-server`).
 */
export function locateExtractedRuntimeBinary(rootDir: string, maxDepth = 4): string | null {
  const preferredExact =
    process.platform === "win32"
      ? ["llama-server.exe", "llama-server"]
      : ["llama-server", "llama-server.exe"];

  const queue: Array<{ dir: string; depth: number }> = [{ dir: path.resolve(rootDir), depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const sortedNames = entries.map((e) => e.name).sort();
    for (const preferred of preferredExact) {
      if (sortedNames.includes(preferred)) {
        const candidate = path.join(current.dir, preferred);
        try {
          if (fs.statSync(candidate).isFile()) {
            return candidate;
          }
        } catch {
          // ignore broken symlink or unreadable file
        }
      }
    }

    if (current.depth < maxDepth) {
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory()) {
          queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
        }
      }
    }
  }

  return null;
}

/**
 * Safely extracts a `.zip` or `.tar.gz`/`.tgz` `llama.cpp` runtime bundle into `extractDir`,
 * preserving companion `.dylib`/`.so`/`.dll`/`.metal` files and intra-archive symlinks,
 * while strictly blocking Zip-Slip / Tar-Slip traversal and external symlink escapes.
 */
export async function extractRuntimeArchive(
  opts: ExtractRuntimeArchiveOptions,
): Promise<ExtractRuntimeArchiveResult> {
  const archivePath = path.resolve(opts.archivePath);
  const extractDir = path.resolve(opts.extractDir);
  if (!fs.existsSync(archivePath) || !fs.statSync(archivePath).isFile()) {
    throw new RuntimeArchiveError(`Runtime archive not found: "${archivePath}"`);
  }

  const magicKind = detectRuntimeArchiveKind(archivePath);
  const lower = archivePath.toLowerCase();
  const kind: RuntimeArchiveKind | null =
    magicKind ??
    (lower.endsWith(".zip")
      ? "zip"
      : lower.endsWith(".tar.gz") || lower.endsWith(".tgz")
        ? "targz"
        : null);

  if (!kind) {
    throw new RuntimeArchiveError(
      `Unsupported runtime archive format for "${path.basename(archivePath)}"`,
    );
  }

  const maxExtractedBytes = opts.maxExtractedBytes ?? DEFAULT_MAX_EXTRACTED_BYTES;
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const parentDir = path.dirname(extractDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const stagingDir = path.join(
    parentDir,
    `${path.basename(extractDir)}.staging-${process.pid}-${Date.now()}`,
  );
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    const extractedCount =
      kind === "zip"
        ? extractZipToDir(archivePath, stagingDir, maxExtractedBytes, maxEntries)
        : await extractTarGzToDir(archivePath, stagingDir, maxExtractedBytes, maxEntries);

    const stagedBinary = locateExtractedRuntimeBinary(stagingDir);
    if (!stagedBinary) {
      throw new RuntimeArchiveError(
        `Archive "${path.basename(archivePath)}" extracted successfully but did not contain llama-server`,
      );
    }

    if (process.platform !== "win32") {
      fs.chmodSync(stagedBinary, 0o755);
    }

    fs.rmSync(extractDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    fs.renameSync(stagingDir, extractDir);

    const relBinary = path.relative(stagingDir, stagedBinary);
    const finalBinary = path.join(extractDir, relBinary);
    return {
      binaryPath: finalBinary,
      extractedCount,
      extractedDir: extractDir,
    };
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
    throw err;
  }
}
