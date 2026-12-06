import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { type InstalledVsix, InstalledVsixSchema } from "@gaolda/contracts";

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;

export class InvalidVsixError extends Error {
  readonly code = "INVALID_VSIX";

  constructor(message: string) {
    super(message);
    this.name = "InvalidVsixError";
  }
}

export interface ZipFileEntry {
  name: string;
  data: Buffer;
}

/**
 * Pure Node.js ZIP reader supporting stored (method 0) and deflate (method 8) `.vsix` archives
 * with strict Zip-Slip traversal validation. Zero third-party dependencies.
 */
export function extractZipEntriesSafe(zipBuf: Buffer): ZipFileEntry[] {
  if (zipBuf.length < 22 || zipBuf.readUInt32LE(0) !== ZIP_LOCAL_HEADER_SIG) {
    throw new InvalidVsixError("File is not a valid ZIP/.vsix archive (missing PK header)");
  }

  // Locate End of Central Directory (EOCD) scanning backwards up to 65KB comment window
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65_557);
  for (let pos = zipBuf.length - 22; pos >= minOffset; pos--) {
    if (zipBuf.readUInt32LE(pos) === ZIP_EOCD_SIG) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new InvalidVsixError("Corrupt .vsix archive: missing ZIP end-of-central-directory");
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const entries: ZipFileEntry[] = [];

  let cursor = centralDirOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== ZIP_CENTRAL_HEADER_SIG) {
      throw new InvalidVsixError("Corrupt .vsix archive: invalid central directory entry");
    }

    const compressionMethod = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const fileNameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);

    const rawName = zipBuf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString("utf8");
    cursor += 46 + fileNameLen + extraLen + commentLen;

    // Strict Zip-Slip validation before touching any entry data or filesystem
    const normalized = rawName.replace(/\\/g, "/");
    if (
      normalized.startsWith("/") ||
      /^[a-zA-Z]:/.test(normalized) ||
      normalized.split("/").includes("..")
    ) {
      throw new InvalidVsixError(`Blocked Zip-Slip path traversal entry in .vsix: "${rawName}"`);
    }

    if (normalized.endsWith("/")) {
      continue;
    }

    if (
      localHeaderOffset + 30 > zipBuf.length ||
      zipBuf.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_HEADER_SIG
    ) {
      throw new InvalidVsixError(`Corrupt .vsix local header for entry "${rawName}"`);
    }

    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuf.length) {
      throw new InvalidVsixError(`Truncated .vsix payload for entry "${rawName}"`);
    }

    const compressed = zipBuf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (compressionMethod === 0) {
      data = Buffer.from(compressed);
    } else if (compressionMethod === 8) {
      data = zlib.inflateRawSync(compressed);
    } else {
      throw new InvalidVsixError(
        `Unsupported ZIP compression method ${compressionMethod} for "${rawName}"`,
      );
    }

    entries.push({ name: normalized, data });
  }

  return entries;
}

/**
 * Helper to create a minimal valid `.vsix` (ZIP stored) buffer — useful for tests and packaging.
 */
export function buildStoredZipBuffer(entries: readonly ZipFileEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(ZIP_LOCAL_HEADER_SIG, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(ZIP_CENTRAL_HEADER_SIG, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += 30 + nameBuf.length + entry.data.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Installs a local `.vsix` extension completely offline into `pluginsDir`, verifying:
 * 1. Valid ZIP structure + zero Zip-Slip traversal entries
 * 2. Valid `extension/package.json` with publisher, name, and version
 * 3. SHA-256 digest of the `.vsix` archive
 */
export function installLocalVsix(opts: {
  vsixPath: string;
  pluginsDir: string;
}): InstalledVsix {
  const absVsix = path.resolve(opts.vsixPath);
  if (!fs.existsSync(absVsix) || !fs.statSync(absVsix).isFile()) {
    throw new InvalidVsixError(`VSIX file not found: "${absVsix}"`);
  }

  const archiveBuf = fs.readFileSync(absVsix);
  const sha256 = crypto.createHash("sha256").update(archiveBuf).digest("hex");
  const entries = extractZipEntriesSafe(archiveBuf);

  const pkgEntry = entries.find((e) => e.name === "extension/package.json");
  if (!pkgEntry) {
    throw new InvalidVsixError("Invalid .vsix archive: missing extension/package.json manifest");
  }

  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(pkgEntry.data.toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new InvalidVsixError("Invalid .vsix archive: extension/package.json is not valid JSON");
  }

  const publisher = typeof manifest.publisher === "string" ? manifest.publisher.trim() : "";
  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  if (!publisher || !name || !version) {
    throw new InvalidVsixError("Invalid .vsix manifest: publisher, name, and version are required");
  }
  if (
    !/^[a-zA-Z0-9._-]+$/.test(publisher) ||
    !/^[a-zA-Z0-9._-]+$/.test(name) ||
    !/^[a-zA-Z0-9._+-]+$/.test(version)
  ) {
    throw new InvalidVsixError("Invalid .vsix manifest identifiers");
  }

  const id = `${publisher}.${name}`.toLowerCase();
  const managedRoot = path.resolve(opts.pluginsDir);
  const installPath = path.resolve(managedRoot, `${id}-${version}`);
  const relRoot = path.relative(managedRoot, installPath);
  if (relRoot.startsWith("..") || path.isAbsolute(relRoot)) {
    throw new InvalidVsixError("Resolved VSIX install path escapes pluginsDir");
  }

  // Extract atomically to a staging dir first, then swap into installPath
  fs.mkdirSync(managedRoot, { recursive: true });
  const stageDir = path.join(managedRoot, `.stage-${crypto.randomBytes(6).toString("hex")}`);
  fs.mkdirSync(stageDir, { recursive: true });

  try {
    for (const entry of entries) {
      const target = path.resolve(stageDir, entry.name);
      const rel = path.relative(stageDir, target);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new InvalidVsixError(`Blocked Zip-Slip extraction for "${entry.name}"`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, entry.data);
    }

    if (fs.existsSync(installPath)) {
      fs.rmSync(installPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
    fs.renameSync(stageDir, installPath);
  } catch (err) {
    fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    throw err;
  }

  const displayName =
    typeof manifest.displayName === "string" && manifest.displayName.trim()
      ? manifest.displayName.trim()
      : `${publisher}.${name}`;
  const description = typeof manifest.description === "string" ? manifest.description : "";

  return InstalledVsixSchema.parse({
    id,
    publisher,
    name,
    version,
    displayName,
    description,
    installPath,
    sha256,
    installedAt: new Date().toISOString(),
  });
}

/**
 * Removes an installed offline `.vsix` directory safely when it resides inside `pluginsDir`.
 */
export function removeInstalledVsix(installPath: string, pluginsDir: string): boolean {
  const root = path.resolve(pluginsDir);
  const abs = path.resolve(installPath);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Refusing to remove VSIX path outside pluginsDir");
  }
  if (!fs.existsSync(abs)) return false;
  fs.rmSync(abs, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  return true;
}
