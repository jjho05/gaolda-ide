import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  RuntimeArchiveError,
  detectRuntimeArchiveKind,
  extractRuntimeArchive,
  findRuntimeBinaryInDir,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
    }
  }
});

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

function buildZip(entries: Array<{ name: string; data: Buffer; mode?: number }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);

    localParts.push(local, nameBuf, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    if (entry.mode !== undefined) {
      central.writeUInt32LE(((entry.mode & 0o177777) << 16) >>> 0, 38);
    }
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += 30 + nameBuf.length + entry.data.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function makeTarHeader(opts: {
  name: string;
  size: number;
  type: "0" | "2" | "5" | "x";
  linkname?: string;
  mode?: number;
}): Buffer {
  const hdr = Buffer.alloc(512, 0);
  hdr.write(opts.name.slice(0, 100), 0, "utf8");
  hdr.write(`${(opts.mode ?? 0o755).toString(8).padStart(7, "0")}\0`, 100, "ascii");
  hdr.write("0000000\0", 108, "ascii");
  hdr.write("0000000\0", 116, "ascii");
  hdr.write(`${opts.size.toString(8).padStart(11, "0")}\0`, 124, "ascii");
  hdr.write("00000000000\0", 136, "ascii");
  hdr.fill(" ", 148, 156);
  hdr.write(opts.type, 156, "ascii");
  if (opts.linkname) {
    hdr.write(opts.linkname.slice(0, 100), 157, "utf8");
  }
  hdr.write("ustar\0", 257, "ascii");
  hdr.write("00", 263, "ascii");

  let sum = 0;
  for (let i = 0; i < 512; i++) {
    sum += hdr[i] ?? 0;
  }
  hdr.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return hdr;
}

function buildTarGz(
  entries: Array<{ name: string; data?: Buffer; type?: "0" | "2" | "5"; linkname?: string }>,
): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const type = entry.type ?? "0";
    const data = type === "0" ? (entry.data ?? Buffer.alloc(0)) : Buffer.alloc(0);
    blocks.push(
      makeTarHeader({
        name: entry.name,
        size: data.length,
        type,
        ...(entry.linkname ? { linkname: entry.linkname } : {}),
      }),
    );
    if (data.length > 0) {
      blocks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

describe("runtime-archive safe extraction", () => {
  it("extracts nested llama.cpp .tar.gz archives, preserves intra-archive symlinks, and locates llama-server", async () => {
    const dir = makeTempDir("gaolda-rt-targz-");
    const archivePath = path.join(dir, "llama-b13002-bin-macos-arm64.tar.gz");
    const binaryName = process.platform === "win32" ? "llama-server.exe" : "llama-server";

    const tarGz = buildTarGz([
      { name: "llama-b13002/", type: "5" },
      { name: `llama-b13002/${binaryName}`, data: Buffer.from("#!/bin/sh\necho ok\n") },
      { name: "llama-b13002/libllama.1.1.1.dylib", data: Buffer.from("REAL-DYLIB-BYTES") },
      { name: "llama-b13002/libllama.1.dylib", type: "2", linkname: "libllama.1.1.1.dylib" },
      { name: "llama-b13002/libllama.dylib", type: "2", linkname: "libllama.1.dylib" },
    ]);
    fs.writeFileSync(archivePath, tarGz);

    expect(detectRuntimeArchiveKind(archivePath)).toBe("targz");

    const runtimesDir = path.join(dir, "runtimes");
    const extractDir = path.join(runtimesDir, "active");
    const res = await extractRuntimeArchive({ archivePath, extractDir });

    expect(res.binaryPath).toBe(path.join(extractDir, "llama-b13002", binaryName));
    expect(fs.existsSync(res.binaryPath)).toBe(true);
    expect(fs.readFileSync(path.join(extractDir, "llama-b13002", "libllama.dylib"), "utf8")).toBe(
      "REAL-DYLIB-BYTES",
    );
    expect(findRuntimeBinaryInDir(runtimesDir)).toBe(res.binaryPath);
    if (process.platform !== "win32") {
      expect((fs.statSync(res.binaryPath).mode & 0o111) !== 0).toBe(true);
    }
  });

  it("extracts nested .zip archives (e.g., build/bin/llama-server.exe + companion libs)", async () => {
    const dir = makeTempDir("gaolda-rt-zip-");
    const archivePath = path.join(dir, "llama-b13002-bin-win-cpu-x64.zip");
    const binaryName = process.platform === "win32" ? "llama-server.exe" : "llama-server";

    const zipBuf = buildZip([
      { name: `build/bin/${binaryName}`, data: Buffer.from("BIN"), mode: 0o100755 },
      { name: "build/bin/llama.dll", data: Buffer.from("DLL"), mode: 0o100755 },
    ]);
    fs.writeFileSync(archivePath, zipBuf);

    expect(detectRuntimeArchiveKind(archivePath)).toBe("zip");
    const extractDir = path.join(dir, "runtimes", "active");
    const res = await extractRuntimeArchive({ archivePath, extractDir });
    expect(res.binaryPath).toBe(path.join(extractDir, "build", "bin", binaryName));
    expect(fs.readFileSync(path.join(extractDir, "build", "bin", "llama.dll"), "utf8")).toBe("DLL");
  });

  it("blocks Zip-Slip and Tar-Slip traversal entries & external symlink escapes", async () => {
    const dir = makeTempDir("gaolda-rt-slip-");
    const zipSlipPath = path.join(dir, "evil.zip");
    fs.writeFileSync(
      zipSlipPath,
      buildZip([{ name: "../../outside.txt", data: Buffer.from("pwn") }]),
    );
    await expect(
      extractRuntimeArchive({ archivePath: zipSlipPath, extractDir: path.join(dir, "out1") }),
    ).rejects.toThrow(RuntimeArchiveError);

    const tarSlipPath = path.join(dir, "evil.tar.gz");
    fs.writeFileSync(
      tarSlipPath,
      buildTarGz([
        { name: "llama-server", data: Buffer.from("ok") },
        { name: "escape-link", type: "2", linkname: "../../etc/passwd" },
      ]),
    );
    await expect(
      extractRuntimeArchive({ archivePath: tarSlipPath, extractDir: path.join(dir, "out2") }),
    ).rejects.toThrow(RuntimeArchiveError);
  });
});
