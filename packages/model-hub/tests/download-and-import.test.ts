import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  type DownloadProgressEvent,
  DownloadProgressEventSchema,
  LlamaRuntimeStatusSchema,
  LocalModelEntrySchema,
} from "@gaolda/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChecksumMismatchError,
  DownloadCancelledError,
  InsufficientDiskSpaceError,
  InvalidGgufError,
  OfflineModeError,
  downloadVerifiedFile,
  importLocalGguf,
  importLocalLlamaRuntime,
} from "../src/index.js";

const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Of(data: Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function startTestServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("downloadVerifiedFile", () => {
  it("rejects immediately with OfflineModeError before calling fetchImpl or writing files", async () => {
    const tmp = makeTempDir("gaolda-dl-offline-");
    const destPath = path.join(tmp, "model.gguf");
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      downloadVerifiedFile({
        url: "https://example.com/model.gguf",
        destPath,
        offlineMode: true,
        fetchImpl: fetchMock,
      }),
    ).rejects.toBeInstanceOf(OfflineModeError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(fs.existsSync(destPath)).toBe(false);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
  });

  it("streams chunks with progress events, verifies SHA-256, and atomically renames .part to destPath", async () => {
    const tmp = makeTempDir("gaolda-dl-ok-");
    const destPath = path.join(tmp, "nested", "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf");
    const chunk1 = Buffer.concat([Buffer.from("GGUF", "ascii"), Buffer.alloc(4096, 0x11)]);
    const chunk2 = Buffer.alloc(4096, 0x22);
    const fullPayload = Buffer.concat([chunk1, chunk2]);
    const expectedSha = sha256Of(fullPayload);

    const { baseUrl } = await startTestServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(fullPayload.byteLength),
      });
      res.write(chunk1);
      setTimeout(() => {
        res.end(chunk2);
      }, 15);
    });

    const events: DownloadProgressEvent[] = [];
    const result = await downloadVerifiedFile({
      url: `${baseUrl}/model.gguf`,
      destPath,
      expectedSha256: expectedSha.toUpperCase(), // verify case-insensitive matching
      offlineMode: false,
      onProgress: (ev) => events.push(ev),
    });

    expect(result).toEqual({
      path: destPath,
      sizeBytes: fullPayload.byteLength,
      sha256: expectedSha,
    });
    expect(fs.existsSync(destPath)).toBe(true);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
    expect(fs.readFileSync(destPath)).toEqual(fullPayload);

    expect(events.length).toBeGreaterThanOrEqual(3);
    for (const ev of events) {
      expect(() => DownloadProgressEventSchema.parse(ev)).not.toThrow();
    }
    expect(events.some((e) => e.state === "downloading" && e.receivedBytes > 0)).toBe(true);
    expect(events.some((e) => e.state === "verifying")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      state: "completed",
      receivedBytes: fullPayload.byteLength,
      totalBytes: fullPayload.byteLength,
      percent: 100,
      error: null,
    });
  });

  it("deletes .part on SHA-256 mismatch and leaves any existing healthy destPath untouched", async () => {
    const tmp = makeTempDir("gaolda-dl-badhash-");
    const destPath = path.join(tmp, "healthy.gguf");
    const originalHealthy = Buffer.from("GGUF-HEALTHY-ORIGINAL");
    fs.writeFileSync(destPath, originalHealthy);

    const payload = Buffer.from("GGUF-TAMPERED-PAYLOAD");
    const wrongSha = "0".repeat(64);

    const { baseUrl } = await startTestServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(payload.byteLength),
      });
      res.end(payload);
    });

    const events: DownloadProgressEvent[] = [];
    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/tampered.gguf`,
        destPath,
        expectedSha256: wrongSha,
        offlineMode: false,
        onProgress: (ev) => events.push(ev),
      }),
    ).rejects.toBeInstanceOf(ChecksumMismatchError);

    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
    expect(fs.readFileSync(destPath)).toEqual(originalHealthy);
    expect(events.at(-1)?.state).toBe("failed");
    expect(events.at(-1)?.error).toMatch(/SHA-256/i);
  });

  it("cleans up .part and emits cancelled state when aborted via AbortController", async () => {
    const tmp = makeTempDir("gaolda-dl-abort-");
    const destPath = path.join(tmp, "aborted.gguf");
    const controller = new AbortController();

    const { baseUrl } = await startTestServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": "100000",
      });
      res.write(Buffer.alloc(1024, 0xaa));
      const timer = setTimeout(() => {
        res.end(Buffer.alloc(98976, 0xbb));
      }, 2000);
      res.on("close", () => clearTimeout(timer));
    });

    const events: DownloadProgressEvent[] = [];
    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/slow.gguf`,
        destPath,
        offlineMode: false,
        signal: controller.signal,
        onProgress: (ev) => {
          events.push(ev);
          if (ev.state === "downloading" && ev.receivedBytes > 0) {
            controller.abort();
          }
        },
      }),
    ).rejects.toBeInstanceOf(DownloadCancelledError);

    expect(fs.existsSync(destPath)).toBe(false);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
    expect(events.at(-1)?.state).toBe("cancelled");
  });

  it("cleans up .part when HTTP response fails or stream truncates", async () => {
    const tmp = makeTempDir("gaolda-dl-http-err-");
    const dest404 = path.join(tmp, "missing.gguf");
    const { baseUrl } = await startTestServer((req, res) => {
      if (req.url === "/404") {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Length": "1024" });
      res.write(Buffer.alloc(128, 0x55));
      res.destroy();
    });

    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/404`,
        destPath: dest404,
        offlineMode: false,
      }),
    ).rejects.toThrow(/404/);
    expect(fs.existsSync(`${dest404}.part`)).toBe(false);

    const destTruncated = path.join(tmp, "truncated.gguf");
    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/truncated`,
        destPath: destTruncated,
        offlineMode: false,
      }),
    ).rejects.toThrow();
    expect(fs.existsSync(destTruncated)).toBe(false);
    expect(fs.existsSync(`${destTruncated}.part`)).toBe(false);
  });

  it("handles pre-aborted signal, invalid URL/hash inputs, and downloads without expectedSha256", async () => {
    const tmp = makeTempDir("gaolda-dl-edge-");
    const fetchMock = vi.fn<typeof fetch>();

    const preAborted = new AbortController();
    preAborted.abort();
    const events: DownloadProgressEvent[] = [];
    await expect(
      downloadVerifiedFile({
        url: "https://example.com/a.gguf",
        destPath: path.join(tmp, "preaborted.gguf"),
        offlineMode: false,
        signal: preAborted.signal,
        fetchImpl: fetchMock,
        onProgress: (ev) => events.push(ev),
      }),
    ).rejects.toBeInstanceOf(DownloadCancelledError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(events.at(-1)?.state).toBe("cancelled");

    await expect(
      downloadVerifiedFile({
        url: "file:///etc/passwd",
        destPath: path.join(tmp, "bad-scheme.gguf"),
        offlineMode: false,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/scheme/i);

    await expect(
      downloadVerifiedFile({
        url: "https://example.com/a.gguf",
        destPath: path.join(tmp, "bad-sha.gguf"),
        expectedSha256: "not-hex",
        offlineMode: false,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/expectedSha256/i);

    const payload = Buffer.from("GGUF-NO-EXPECTED-HASH");
    const { baseUrl } = await startTestServer((_req, res) => {
      res.writeHead(200, { "Content-Length": String(payload.byteLength) });
      res.end(payload);
    });
    const destNoHash = path.join(tmp, "no-hash.gguf");
    const res = await downloadVerifiedFile({
      url: `${baseUrl}/no-hash.gguf`,
      destPath: destNoHash,
      offlineMode: false,
    });
    expect(res).toEqual({
      path: destNoHash,
      sizeBytes: payload.byteLength,
      sha256: sha256Of(payload),
    });
  });

  it("handles async WriteStream open failures (EISDIR on .part) across multi-chunk streams without crashing and preserves healthy destPath", async () => {
    const tmp = makeTempDir("gaolda-dl-eisdir-");
    const destPath = path.join(tmp, "model.gguf");
    const originalHealthy = Buffer.from("GGUF-ORIGINAL-SAFE");
    fs.writeFileSync(destPath, originalHealthy);
    // Pre-create .part as a directory so fs.createWriteStream fails asynchronously with EISDIR
    fs.mkdirSync(`${destPath}.part`);

    const chunk1 = Buffer.from("GGUF-CHUNK-1-");
    const chunk2 = Buffer.from("CHUNK-2");
    const { baseUrl } = await startTestServer((_req, res) => {
      res.writeHead(200, {
        "Content-Length": String(chunk1.byteLength + chunk2.byteLength),
      });
      res.write(chunk1);
      setTimeout(() => {
        res.end(chunk2);
      }, 20);
    });

    const events: DownloadProgressEvent[] = [];
    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/eisdir.gguf`,
        destPath,
        offlineMode: false,
        onProgress: (ev) => events.push(ev),
      }),
    ).rejects.toThrow(/EISDIR|directory/i);

    expect(fs.readFileSync(destPath)).toEqual(originalHealthy);
    expect(events.at(-1)?.state).toBe("failed");
  });

  it("resumes interrupted downloads via HTTP Range (206) and verifies full SHA-256 across chunks", async () => {
    const tmp = makeTempDir("gaolda-dl-resume-");
    const destPath = path.join(tmp, "resumable.gguf");
    const part1 = Buffer.concat([Buffer.from("GGUF", "ascii"), Buffer.alloc(4096, 0x31)]);
    const part2 = Buffer.alloc(4096, 0x62);
    const full = Buffer.concat([part1, part2]);
    const fullSha = sha256Of(full);

    let attempts = 0;
    const seenRanges: Array<string | undefined> = [];
    const { baseUrl } = await startTestServer((req, res) => {
      attempts += 1;
      seenRanges.push(typeof req.headers.range === "string" ? req.headers.range : undefined);
      if (attempts === 1) {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(full.byteLength),
        });
        res.write(part1, () => {
          setTimeout(() => res.destroy(), 25);
        });
        return;
      }
      const match = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? ""));
      const start = match ? Number(match[1]) : 0;
      const slice = full.subarray(start);
      res.writeHead(206, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(slice.byteLength),
        "Content-Range": `bytes ${start}-${full.byteLength - 1}/${full.byteLength}`,
      });
      res.end(slice);
    });

    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/resumable.gguf`,
        destPath,
        expectedSha256: fullSha,
        offlineMode: false,
        preservePartialOnNetworkError: true,
      }),
    ).rejects.toThrow();

    expect(fs.existsSync(`${destPath}.part`)).toBe(true);
    expect(fs.statSync(`${destPath}.part`).size).toBe(part1.byteLength);

    const resumed = await downloadVerifiedFile({
      url: `${baseUrl}/resumable.gguf`,
      destPath,
      expectedSha256: fullSha,
      offlineMode: false,
      preservePartialOnNetworkError: true,
    });
    expect(seenRanges).toEqual([undefined, `bytes=${part1.byteLength}-`]);
    expect(resumed).toEqual({
      path: destPath,
      sizeBytes: full.byteLength,
      sha256: fullSha,
    });
    expect(fs.readFileSync(destPath)).toEqual(full);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
  });

  it("rejects with InsufficientDiskSpaceError before writing when statfs reports insufficient free bytes", async () => {
    const tmp = makeTempDir("gaolda-dl-nospace-");
    const destPath = path.join(tmp, "huge.gguf");
    const payload = Buffer.alloc(1024, 0xaa);
    const { baseUrl } = await startTestServer((_req, res) => {
      res.writeHead(200, { "Content-Length": String(payload.byteLength) });
      res.end(payload);
    });

    await expect(
      downloadVerifiedFile({
        url: `${baseUrl}/huge.gguf`,
        destPath,
        offlineMode: false,
        statfsImpl: async () => ({ bavail: 1, bsize: 4096 }),
      }),
    ).rejects.toBeInstanceOf(InsufficientDiskSpaceError);

    expect(fs.existsSync(destPath)).toBe(false);
    expect(fs.existsSync(`${destPath}.part`)).toBe(false);
  });
});

describe("importLocalGguf & importLocalLlamaRuntime (USB Offline Importer)", () => {
  it("imports valid GGUF magic-header file, copies atomically, hashes SHA-256, and never mutates source", async () => {
    const tmp = makeTempDir("gaolda-usb-gguf-");
    const usbDir = path.join(tmp, "usb-drive");
    const modelsDir = path.join(tmp, "managed-models");
    fs.mkdirSync(usbDir, { recursive: true });

    const sourcePath = path.join(usbDir, "qwen2.5-coder-3b-instruct-q4_k_m.gguf");
    const ggufBytes = Buffer.concat([
      Buffer.from("GGUF", "ascii"),
      Buffer.from([3, 0, 0, 0]),
      Buffer.alloc(2048, 0x7f),
    ]);
    fs.writeFileSync(sourcePath, ggufBytes);
    const sourceSha = sha256Of(ggufBytes);

    const entry = await importLocalGguf({
      sourcePath,
      modelsDir,
      displayName: "Qwen 2.5 Coder 3B (USB)",
    });

    expect(() => LocalModelEntrySchema.parse(entry)).not.toThrow();
    expect(entry.name).toBe("Qwen 2.5 Coder 3B (USB)");
    expect(entry.repoId).toBeNull();
    expect(entry.fileName).toBe("qwen2.5-coder-3b-instruct-q4_k_m.gguf");
    expect(entry.quantization).toBe("Q4_K_M");
    expect(entry.sizeBytes).toBe(ggufBytes.byteLength);
    expect(entry.sha256).toBe(sourceSha);
    expect(entry.source).toBe("usb");
    expect(entry.localPath).toBe(path.join(modelsDir, "qwen2.5-coder-3b-instruct-q4_k_m.gguf"));

    expect(fs.existsSync(entry.localPath)).toBe(true);
    expect(fs.existsSync(`${entry.localPath}.part`)).toBe(false);
    expect(fs.readFileSync(entry.localPath)).toEqual(ggufBytes);
    // Source USB file must remain untouched
    expect(fs.readFileSync(sourcePath)).toEqual(ggufBytes);
    expect(sha256Of(fs.readFileSync(sourcePath))).toBe(sourceSha);
  });

  it("supports copyIntoManagedDir: false by hashing in-place without copying", async () => {
    const tmp = makeTempDir("gaolda-usb-inplace-");
    const sourcePath = path.join(tmp, "external-model-q8_0.gguf");
    const modelsDir = path.join(tmp, "models");
    const ggufBytes = Buffer.concat([Buffer.from("GGUF", "ascii"), Buffer.alloc(512, 0x33)]);
    fs.writeFileSync(sourcePath, ggufBytes);

    const entry = await importLocalGguf({
      sourcePath,
      modelsDir,
      copyIntoManagedDir: false,
    });

    expect(() => LocalModelEntrySchema.parse(entry)).not.toThrow();
    expect(entry.localPath).toBe(path.resolve(sourcePath));
    expect(entry.quantization).toBe("Q8_0");
    expect(entry.sha256).toBe(sha256Of(ggufBytes));
    expect(fs.existsSync(path.join(modelsDir, "external-model-q8_0.gguf"))).toBe(false);
  });

  it("rejects corrupted, non-GGUF, truncated (<4 bytes), or missing files", async () => {
    const tmp = makeTempDir("gaolda-usb-invalid-");
    const modelsDir = path.join(tmp, "models");

    const badMagic = path.join(tmp, "not-a-model.gguf");
    fs.writeFileSync(badMagic, Buffer.from("HTML<html>not gguf</html>"));
    await expect(importLocalGguf({ sourcePath: badMagic, modelsDir })).rejects.toBeInstanceOf(
      InvalidGgufError,
    );

    const tooSmall = path.join(tmp, "tiny.gguf");
    fs.writeFileSync(tooSmall, Buffer.from("GGU"));
    await expect(importLocalGguf({ sourcePath: tooSmall, modelsDir })).rejects.toBeInstanceOf(
      InvalidGgufError,
    );

    await expect(
      importLocalGguf({ sourcePath: path.join(tmp, "does-not-exist.gguf"), modelsDir }),
    ).rejects.toThrow();
    expect(fs.existsSync(modelsDir)).toBe(false);
  });

  it("imports local llama-server runtime binary, computes SHA-256, and sets 0o755 on POSIX", async () => {
    const tmp = makeTempDir("gaolda-usb-runtime-");
    const usbBin = path.join(tmp, "llama-server");
    const runtimesDir = path.join(tmp, "runtimes");
    const binaryBytes = Buffer.from("#!/bin/sh\necho mock llama-server\n", "utf8");
    fs.writeFileSync(usbBin, binaryBytes, { mode: 0o644 });

    const status = await importLocalLlamaRuntime({
      sourcePath: usbBin,
      runtimesDir,
      backend: "metal",
    });

    expect(() => LlamaRuntimeStatusSchema.parse(status)).not.toThrow();
    const expectedBinaryPath = path.join(runtimesDir, "llama-server");
    expect(status).toEqual({
      installed: true,
      binaryPath: expectedBinaryPath,
      backend: "metal",
      version: null,
      sha256: sha256Of(binaryBytes),
    });
    expect(fs.existsSync(expectedBinaryPath)).toBe(true);
    expect(fs.existsSync(`${expectedBinaryPath}.part`)).toBe(false);

    if (process.platform !== "win32") {
      const mode = fs.statSync(expectedBinaryPath).mode & 0o777;
      expect(mode).toBe(0o755);
      // Original USB binary permissions must remain untouched
      expect(fs.statSync(usbBin).mode & 0o777).toBe(0o644);
    }

    // Rejects empty binary
    const emptyBin = path.join(tmp, "empty-llama-server");
    fs.writeFileSync(emptyBin, Buffer.alloc(0));
    await expect(
      importLocalLlamaRuntime({ sourcePath: emptyBin, runtimesDir, backend: "cpu" }),
    ).rejects.toThrow(/empty/i);
  });

  it("rejects cleanly without unhandled stream error crash when USB staging .part fails to open (EISDIR)", async () => {
    const tmp = makeTempDir("gaolda-usb-eisdir-");
    const usbDir = path.join(tmp, "usb");
    const modelsDir = path.join(tmp, "models");
    fs.mkdirSync(usbDir, { recursive: true });
    fs.mkdirSync(modelsDir, { recursive: true });

    const sourcePath = path.join(usbDir, "model-q4_k_m.gguf");
    const ggufBytes = Buffer.concat([Buffer.from("GGUF", "ascii"), Buffer.alloc(256, 0x12)]);
    fs.writeFileSync(sourcePath, ggufBytes);

    // Block staging path by creating model-q4_k_m.gguf.part as a directory
    fs.mkdirSync(path.join(modelsDir, "model-q4_k_m.gguf.part"));

    await expect(importLocalGguf({ sourcePath, modelsDir })).rejects.toThrow(/EISDIR|directory/i);
    expect(fs.readFileSync(sourcePath)).toEqual(ggufBytes);
  });
});
