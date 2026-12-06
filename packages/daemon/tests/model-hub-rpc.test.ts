import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { type EnsureAgentHostOptions, LazyAgentHostController } from "@gaolda/agent-harness";
import {
  ActiveLocalModelStatusSchema,
  CatalogModelEntrySchema,
  CloudProviderConfigSchema,
  DownloadProgressEventSchema,
  ExternalProviderDiscoverySchema,
  HfModelResultSchema,
  JSON_RPC_ERROR_CODES,
  LlamaRuntimeStatusSchema,
  LocalModelEntrySchema,
  ModelRoutingConfigSchema,
  RamEstimateSchema,
  TurnTokenEstimateSchema,
} from "@gaolda/contracts";
import { buildStoredZipBuffer } from "@gaolda/cursor-layer";
import {
  CURATED_GGUF_CATALOG,
  KeychainSecretStore,
  type LlamaServerProcess,
  type SpawnLlamaServerOptions,
} from "@gaolda/model-hub";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { openGaoldaDb } from "../src/db.js";
import { createDaemonServer } from "../src/server.js";

const tempDirs: string[] = [];
const httpServers: http.Server[] = [];
let activeServer: ReturnType<typeof createDaemonServer> | null = null;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeFakeGgufBuffer(tag = "demo"): Buffer {
  return Buffer.concat([
    Buffer.from("GGUF", "ascii"),
    Buffer.from(`:${tag}:`, "utf8"),
    Buffer.alloc(128, 0x2a),
  ]);
}

async function startMockHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const srv = http.createServer(handler);
  httpServers.push(srv);
  await new Promise<void>((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = srv.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind mock HTTP server");
  }
  return {
    url: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    close: () =>
      new Promise<void>((resolve) => {
        srv.close(() => resolve());
      }),
  };
}

async function rpc<T = unknown>(
  discovery: { host: string; port: number; token: string },
  method: string,
  params: Record<string, unknown> = {},
): Promise<{
  status: number;
  body: { result?: T; error?: { code: number; message: string; data?: unknown } };
}> {
  const res = await fetch(`http://${discovery.host}:${discovery.port}/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${discovery.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "m2-rpc", method, params }),
  });
  const body = (await res.json()) as {
    result?: T;
    error?: { code: number; message: string; data?: unknown };
  };
  return { status: res.status, body };
}

function connectWs(info: { host: string; port: number; token: string }): Promise<{
  ws: WebSocket;
  events: Array<{ method?: string; params?: Record<string, unknown> }>;
}> {
  return new Promise((resolve, reject) => {
    const events: Array<{ method?: string; params?: Record<string, unknown> }> = [];
    const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
      headers: { Authorization: `Bearer ${info.token}` },
    });
    ws.on("message", (buf) => {
      events.push(
        JSON.parse(buf.toString()) as { method?: string; params?: Record<string, unknown> },
      );
    });
    ws.on("open", () => resolve({ ws, events }));
    ws.on("error", reject);
  });
}

afterEach(async () => {
  await activeServer?.stop();
  activeServer = null;
  while (httpServers.length > 0) {
    const srv = httpServers.pop();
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

describe("daemon Model Hub, Provider & Hybrid Router RPC integration (Task 5)", () => {
  it("exposes models.catalog, models.estimateRam, and enforces OfflineModeError before outbound fetch on models.searchHf", async () => {
    const root = makeTempDir("gaolda-m2-cat-");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      expect(url).toContain("huggingface.co/api/models");
      expect(url).toContain("search=qwen");
      expect(url).toContain("limit=5");
      return new Response(
        JSON.stringify([
          {
            id: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
            downloads: 4200,
            likes: 150,
            siblings: [
              {
                rfilename: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
                lfs: { size: 2_100_000_000 },
              },
            ],
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    activeServer = createDaemonServer({
      runDir: path.join(root, "run"),
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir: path.join(root, "models"),
      runtimesDir: path.join(root, "runtimes"),
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
      hardwareProbe: {
        totalRamMb: 8192,
        freeRamMb: 4096,
        cpuCores: 8,
        gpuBackend: "metal",
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const info = await activeServer.start();

    const catalogRes = await rpc<unknown[]>(info, "models.catalog");
    expect(catalogRes.status).toBe(200);
    const catalog = CatalogModelEntrySchema.array().parse(catalogRes.body.result);
    expect(catalog.length).toBeGreaterThanOrEqual(CURATED_GGUF_CATALOG.length);
    expect(catalog.some((m) => m.id === "qwen2.5-coder-1.5b-instruct-q4_k_m")).toBe(true);

    // RAM fit estimation: 1.12 GB + 8192 ctx KV cache vs 4096 MiB free RAM -> green
    const greenEstRes = await rpc(info, "models.estimateRam", {
      modelId: "qwen2.5-coder-1.5b-instruct-q4_k_m",
      ctxTokens: 8192,
    });
    expect(greenEstRes.status).toBe(200);
    const greenEst = RamEstimateSchema.parse(greenEstRes.body.result);
    expect(greenEst.fit).toBe("green");
    expect(greenEst.requiresConfirmation).toBe(false);

    // Oversize Red estimate (>75% of 4096 MiB)
    const redEstRes = await rpc(info, "models.estimateRam", {
      ggufBytes: 5_000_000_000,
      ctxTokens: 8192,
    });
    const redEst = RamEstimateSchema.parse(redEstRes.body.result);
    expect(redEst.fit).toBe("red");
    expect(redEst.requiresConfirmation).toBe(true);

    // Live HF search works online
    const searchOk = await rpc<unknown[]>(info, "models.searchHf", { query: "qwen", limit: 5 });
    expect(searchOk.status).toBe(200);
    const hfResults = HfModelResultSchema.array().parse(searchOk.body.result);
    expect(hfResults).toHaveLength(1);
    expect(hfResults[0]?.quantization).toBe("Q4_K_M");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Offline Mode fail-closed BEFORE any outbound fetch
    await rpc(info, "settings.set", { offlineMode: true });
    fetchMock.mockClear();

    const offlineSearch = await rpc(info, "models.searchHf", { query: "qwen" });
    expect(offlineSearch.body.error).toBeDefined();
    expect(offlineSearch.body.error?.message).toMatch(/offline/i);
    expect((offlineSearch.body.error?.data as { code?: string } | undefined)?.code).toBe(
      "OFFLINE_MODE",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("streams verified models.download with WS models.downloadProgress, supports cancelDownload, blocks tampering, and refuses offline", async () => {
    const root = makeTempDir("gaolda-m2-dl-");
    const modelsDir = path.join(root, "models");
    const goodPayload = makeFakeGgufBuffer("verified-model");
    const goodSha = sha256Hex(goodPayload);

    let releaseSlowChunk!: () => void;
    const slowChunkGate = new Promise<void>((resolve) => {
      releaseSlowChunk = resolve;
    });

    const dlServer = await startMockHttpServer((req, res) => {
      if (req.url === "/good.gguf") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(goodPayload.byteLength),
        });
        res.write(goodPayload.subarray(0, 64));
        setTimeout(() => {
          res.end(goodPayload.subarray(64));
        }, 15);
        return;
      }
      if (req.url === "/slow.gguf") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": "4096",
        });
        res.write(makeFakeGgufBuffer("slow-part"));
        void slowChunkGate.then(() => {
          if (!res.destroyed) {
            res.end();
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    activeServer = createDaemonServer({
      runDir: path.join(root, "run"),
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir,
      runtimesDir: path.join(root, "runtimes"),
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
    });
    const info = await activeServer.start();
    const { ws, events } = await connectWs(info);

    try {
      // 1. Successful verified download + WS progress broadcasts
      const dlRes = await rpc(info, "models.download", {
        url: `${dlServer.url}/good.gguf`,
        expectedSha256: goodSha,
        fileName: "good.gguf",
        name: "Good Local Model",
        downloadId: "dl-good-1",
      });
      expect(dlRes.status).toBe(200);
      expect(dlRes.body.error).toBeUndefined();
      const savedModel = LocalModelEntrySchema.parse(dlRes.body.result);
      expect(savedModel.sha256).toBe(goodSha);
      expect(savedModel.localPath).toBe(path.join(modelsDir, "good.gguf"));
      expect(fs.existsSync(savedModel.localPath)).toBe(true);

      await vi.waitFor(() => {
        const dlEvents = events.filter(
          (e) =>
            e.method === "models.downloadProgress" &&
            (e.params as { downloadId?: string } | undefined)?.downloadId === "dl-good-1",
        );
        expect(dlEvents.some((e) => e.params?.state === "completed")).toBe(true);
      });
      const completedEvent = events
        .filter((e) => e.method === "models.downloadProgress")
        .map((e) => DownloadProgressEventSchema.parse(e.params))
        .find((e) => e.downloadId === "dl-good-1" && e.state === "completed");
      expect(completedEvent?.percent).toBe(100);

      // 2. Checksum mismatch must NOT overwrite existing healthy good.gguf and must clean .part
      const badShaRes = await rpc(info, "models.download", {
        url: `${dlServer.url}/good.gguf`,
        expectedSha256: "f".repeat(64),
        fileName: "good.gguf",
        downloadId: "dl-bad-1",
      });
      expect(badShaRes.body.error).toBeDefined();
      expect((badShaRes.body.error?.data as { code?: string } | undefined)?.code).toBe(
        "CHECKSUM_MISMATCH",
      );
      expect(fs.existsSync(path.join(modelsDir, "good.gguf.part"))).toBe(false);
      expect(sha256Hex(fs.readFileSync(path.join(modelsDir, "good.gguf")))).toBe(goodSha);

      // 3. Cancellation via models.cancelDownload cleans .part and broadcasts cancelled
      const cancelPromise = rpc(info, "models.download", {
        url: `${dlServer.url}/slow.gguf`,
        fileName: "slow.gguf",
        downloadId: "dl-slow-1",
      });

      await vi.waitFor(() => {
        expect(
          events.some(
            (e) =>
              e.method === "models.downloadProgress" &&
              e.params?.downloadId === "dl-slow-1" &&
              e.params?.state === "downloading",
          ),
        ).toBe(true);
      });

      const cancelRes = await rpc<{ cancelled: boolean }>(info, "models.cancelDownload", {
        downloadId: "dl-slow-1",
      });
      expect(cancelRes.body.result).toEqual({ cancelled: true });

      const cancelledOutcome = await cancelPromise;
      expect(cancelledOutcome.body.error).toBeDefined();
      expect((cancelledOutcome.body.error?.data as { code?: string } | undefined)?.code).toBe(
        "DOWNLOAD_CANCELLED",
      );
      expect(fs.existsSync(path.join(modelsDir, "slow.gguf"))).toBe(false);
      expect(fs.existsSync(path.join(modelsDir, "slow.gguf.part"))).toBe(false);

      const cancelAgain = await rpc<{ cancelled: boolean }>(info, "models.cancelDownload", {
        downloadId: "dl-slow-1",
      });
      expect(cancelAgain.body.result).toEqual({ cancelled: false });

      // 4. Offline mode blocks models.download & models.installRuntime before touching network
      await rpc(info, "settings.set", { offlineMode: true });
      const offlineDl = await rpc(info, "models.download", {
        url: `${dlServer.url}/good.gguf`,
        fileName: "offline.gguf",
      });
      expect((offlineDl.body.error?.data as { code?: string } | undefined)?.code).toBe(
        "OFFLINE_MODE",
      );

      const offlineRuntime = await rpc(info, "models.installRuntime", {
        url: `${dlServer.url}/good.gguf`,
      });
      expect((offlineRuntime.body.error?.data as { code?: string } | undefined)?.code).toBe(
        "OFFLINE_MODE",
      );
    } finally {
      releaseSlowChunk();
      ws.close();
    }
  });

  it("imports local GGUF and llama-server runtime offline, enforces Red OOM gate, broadcasts models.status, and disposes llama-server on stop()", async () => {
    const root = makeTempDir("gaolda-m2-llama-");
    const usbDir = path.join(root, "usb");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");
    fs.mkdirSync(usbDir, { recursive: true });

    const validGgufPath = path.join(usbDir, "tiny-q4_k_m.gguf");
    const validBytes = makeFakeGgufBuffer("usb-tiny");
    fs.writeFileSync(validGgufPath, validBytes);

    const corruptPath = path.join(usbDir, "corrupt.gguf");
    fs.writeFileSync(corruptPath, Buffer.from("NOT_A_GGUF_HEADER_AT_ALL"));

    const fakeBinarySrc = path.join(usbDir, "llama-server");
    fs.writeFileSync(fakeBinarySrc, "#!/bin/sh\nexit 0\n");

    const killSpy = vi.fn(async () => undefined);
    const spawnSpy = vi.fn(
      (spawnOpts: SpawnLlamaServerOptions): LlamaServerProcess => ({
        pid: 77112,
        port: 49321,
        ready: Promise.resolve(),
        kill: killSpy,
        onExit: () => () => undefined,
      }),
    );

    const dbPath = path.join(root, "gaolda.sqlite");
    const runDir = path.join(root, "run");
    const secretStore = new KeychainSecretStore({ fallback: { mode: "memory" } });

    activeServer = createDaemonServer({
      runDir,
      dbPath,
      modelsDir,
      runtimesDir,
      secretStore,
      hardwareProbe: {
        totalRamMb: 8192,
        freeRamMb: 4000,
        cpuCores: 8,
        gpuBackend: "cpu",
      },
      llamaControllerOptions: {
        spawnServer: spawnSpy,
      },
    });
    const info = await activeServer.start();
    const { ws, events } = await connectWs(info);

    try {
      // Enable Modo Feria 100% Offline: USB imports & local llama-server MUST still succeed!
      await rpc(info, "settings.set", { offlineMode: true });

      const initialRt = await rpc(info, "models.runtimeStatus");
      expect(LlamaRuntimeStatusSchema.parse(initialRt.body.result).installed).toBe(false);

      const importedRt = await rpc(info, "models.importRuntime", {
        sourcePath: fakeBinarySrc,
        backend: "cpu",
      });
      const rtStatus = LlamaRuntimeStatusSchema.parse(importedRt.body.result);
      expect(rtStatus.installed).toBe(true);
      expect(rtStatus.binaryPath).toBe(path.join(runtimesDir, "llama-server"));

      const badImport = await rpc(info, "models.importLocal", { sourcePath: corruptPath });
      expect(badImport.body.error).toBeDefined();
      expect((badImport.body.error?.data as { code?: string } | undefined)?.code).toBe(
        "INVALID_GGUF",
      );

      const okImport = await rpc(info, "models.importLocal", {
        sourcePath: validGgufPath,
        name: "USB Tiny Coder",
      });
      expect(okImport.status).toBe(200);
      const importedModel = LocalModelEntrySchema.parse(okImport.body.result);
      expect(importedModel.source).toBe("usb");
      expect(importedModel.quantization).toBe("Q4_K_M");
      expect(fs.existsSync(importedModel.localPath)).toBe(true);

      // Seed a large oversize model directly in SQLite to test Eco Red-fit gate without writing 5 GB to disk
      const oversizeGguf = path.join(modelsDir, "oversize.gguf");
      fs.writeFileSync(oversizeGguf, validBytes);
      const db = openGaoldaDb(dbPath);
      db.execute(
        `INSERT INTO local_models (id, name, repo_id, file_name, quantization, size_bytes, sha256, local_path, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        "oversize-7b",
        "Oversize 7B",
        null,
        "oversize.gguf",
        "Q4_K_M",
        5_000_000_000,
        sha256Hex(validBytes),
        oversizeGguf,
        "usb",
        new Date().toISOString(),
      );
      db.close();

      // Unconfirmed Red load MUST fail closed before spawning llama-server
      const unconfirmedRed = await rpc(info, "models.load", {
        id: "oversize-7b",
        ctxSize: 8192,
      });
      expect(unconfirmedRed.body.error).toBeDefined();
      expect((unconfirmedRed.body.error?.data as { code?: string } | undefined)?.code).toBe(
        "OVERSIZE_MODEL",
      );
      expect(spawnSpy).not.toHaveBeenCalled();

      // Confirmed Red load succeeds
      const confirmedRed = await rpc(info, "models.load", {
        id: "oversize-7b",
        ctxSize: 8192,
        confirmOversize: true,
      });
      expect(confirmedRed.body.error).toBeUndefined();
      expect(ActiveLocalModelStatusSchema.parse(confirmedRed.body.result).state).toBe("ready");
      expect(spawnSpy).toHaveBeenCalledTimes(1);

      // Load normal small model -> replaces active slot and broadcasts WS models.status
      const loadedSmall = await rpc(info, "models.load", {
        id: importedModel.id,
        ctxSize: 4096,
      });
      const readyStatus = ActiveLocalModelStatusSchema.parse(loadedSmall.body.result);
      expect(readyStatus.state).toBe("ready");
      expect(readyStatus.modelId).toBe(importedModel.id);
      expect(readyStatus.baseUrl).toBe("http://127.0.0.1:49321");

      const activeCheck = await rpc(info, "models.activeStatus");
      expect(ActiveLocalModelStatusSchema.parse(activeCheck.body.result).modelId).toBe(
        importedModel.id,
      );

      await vi.waitFor(() => {
        const modelEvents = events.filter((e) => e.method === "models.status");
        expect(modelEvents.some((e) => e.params?.state === "loading")).toBe(true);
        expect(
          modelEvents.some(
            (e) => e.params?.state === "ready" && e.params?.modelId === importedModel.id,
          ),
        ).toBe(true);
      });

      // Unload cleanly
      const unloadedRes = await rpc(info, "models.unload");
      expect(ActiveLocalModelStatusSchema.parse(unloadedRes.body.result).state).toBe("unloaded");

      // Load again and stop daemon -> MUST dispose llamaController and kill child process
      await rpc(info, "models.load", { id: importedModel.id, ctxSize: 4096 });
      const killsBeforeStop = killSpy.mock.calls.length;
      ws.close();
      await activeServer.stop();
      activeServer = null;
      expect(killSpy.mock.calls.length).toBeGreaterThan(killsBeforeStop);

      // Restart daemon -> persisted runtimeStatus and local models survive restart
      const srv2 = createDaemonServer({
        runDir,
        dbPath,
        modelsDir,
        runtimesDir,
        secretStore,
      });
      activeServer = srv2;
      const info2 = await srv2.start();
      const rtAfterRestart = await rpc(info2, "models.runtimeStatus");
      expect(LlamaRuntimeStatusSchema.parse(rtAfterRestart.body.result).installed).toBe(true);
      const listAfterRestart = await rpc<unknown[]>(info2, "models.list");
      expect(LocalModelEntrySchema.array().parse(listAfterRestart.body.result)).toHaveLength(2);

      // models.remove deletes SQLite record + managed file inside modelsDir
      const rmRes = await rpc<{ removed: boolean }>(info2, "models.remove", {
        id: importedModel.id,
      });
      expect(rmRes.body.result).toEqual({ removed: true });
      expect(fs.existsSync(importedModel.localPath)).toBe(false);
      // Original USB source file untouched
      expect(fs.existsSync(validGgufPath)).toBe(true);
    } finally {
      ws.close();
    }
  });

  it("discovers loopback/LAN Ollama & LM Studio, enforces Keychain secret isolation on providers.*, and syncs HybridModelRouter to DSH", async () => {
    const root = makeTempDir("gaolda-m2-router-");
    const dbPath = path.join(root, "gaolda.sqlite");
    const runDir = path.join(root, "run");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");

    // Mock Ollama & Cloud provider HTTP servers
    const ollamaServer = await startMockHttpServer((req, res) => {
      if (req.url === "/api/tags") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ models: [{ name: "qwen2.5-coder:7b" }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const cloudProbeCalls: Array<{
      url: string;
      auth: string | undefined;
      xApiKey: string | undefined;
    }> = [];
    const cloudServer = await startMockHttpServer((req, res) => {
      cloudProbeCalls.push({
        url: req.url ?? "",
        auth: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
        xApiKey:
          typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"] : undefined,
      });
      if (req.url === "/v1/models" && req.headers["x-api-key"] === "sk-ant-super-secret-9876") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "claude-sonnet-4-20250514" }] }));
        return;
      }
      res.writeHead(401);
      res.end();
    });

    // Spy on LazyAgentHostController spawning & reconfiguring DSH
    const agentSpawnOpts: EnsureAgentHostOptions[] = [];
    const agentCtrl = new LazyAgentHostController({
      dshHomeDir: path.join(root, "agent-harness"),
      spawnHost: (
        _wsPath,
        runOpts,
      ): {
        pid: number;
        port: number;
        url: string;
        ready: Promise<string>;
        kill: () => Promise<void>;
      } => {
        agentSpawnOpts.push(runOpts ?? {});
        return {
          pid: 88221,
          port: 49444,
          url: "http://127.0.0.1:49444/",
          ready: Promise.resolve("http://127.0.0.1:49444/"),
          kill: async () => undefined,
        };
      },
    });
    const reconfigSpy = vi.spyOn(agentCtrl, "reconfigureProviders");

    const secretStore = new KeychainSecretStore({ fallback: { mode: "memory" } });
    const rawSecret = "sk-ant-super-secret-9876";

    // Fake fetch wrapper to distinguish loopback Ollama vs unreachable LM Studio vs non-loopback LAN check
    const lanRequests: string[] = [];
    const testFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("http://192.168.1.99:11434")) {
        lanRequests.push(url);
        return new Response(JSON.stringify({ models: [{ name: "lan-coder:14b" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("http://127.0.0.1:1234")) {
        throw new Error("LM Studio not running");
      }
      return globalThis.fetch(input, init);
    };

    activeServer = createDaemonServer({
      runDir,
      dbPath,
      modelsDir,
      runtimesDir,
      secretStore,
      agentController: agentCtrl,
      fetchImpl: testFetch,
      ollamaBaseUrl: ollamaServer.url,
      lmStudioBaseUrl: "http://127.0.0.1:1234",
    });
    const info = await activeServer.start();

    // 1. Validation rejects blank fields & invalid URLs on providers.save
    for (const invalidSave of [
      {
        id: "   ",
        provider: "anthropic",
        displayName: "Anthropic",
        baseUrl: cloudServer.url,
        defaultModel: "claude-sonnet-4-20250514",
        apiKey: rawSecret,
      },
      {
        id: "ant-1",
        provider: "anthropic",
        displayName: "  ",
        baseUrl: cloudServer.url,
        defaultModel: "claude-sonnet-4-20250514",
        apiKey: rawSecret,
      },
      {
        id: "ant-1",
        provider: "anthropic",
        displayName: "Anthropic",
        baseUrl: "ftp://evil.example",
        defaultModel: "claude-sonnet-4-20250514",
        apiKey: rawSecret,
      },
      {
        id: "ant-1",
        provider: "anthropic",
        displayName: "Anthropic",
        baseUrl: cloudServer.url,
        defaultModel: "   ",
        apiKey: rawSecret,
      },
      {
        id: "ant-1",
        provider: "anthropic",
        displayName: "Anthropic",
        baseUrl: cloudServer.url,
        defaultModel: "claude-sonnet-4-20250514",
        apiKey: "   ",
      },
    ]) {
      const badRes = await rpc(info, "providers.save", invalidSave);
      expect(badRes.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    }

    // 2. providers.save stores raw key ONLY in Keychain, never in SQLite or RPC response
    const savedRes = await rpc(info, "providers.save", {
      id: "anthropic-main",
      provider: "anthropic",
      displayName: "Anthropic",
      baseUrl: cloudServer.url,
      defaultModel: "claude-sonnet-4-20250514",
      apiKey: rawSecret,
      promptCacheEnabled: true,
      enabled: true,
    });
    expect(savedRes.status).toBe(200);
    const savedCfg = CloudProviderConfigSchema.parse(savedRes.body.result);
    expect(savedCfg.hasApiKey).toBe(true);
    expect(savedCfg.keyHint).toBe("...9876");
    expect(JSON.stringify(savedRes.body.result)).not.toContain(rawSecret);

    expect(await secretStore.getSecret("anthropic-main")).toBe(rawSecret);

    const listedRes = await rpc<unknown[]>(info, "providers.list");
    const listed = CloudProviderConfigSchema.array().parse(listedRes.body.result);
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(rawSecret);

    // Inspect SQLite row directly to prove zero secret persistence
    const rawDb = openGaoldaDb(dbPath);
    const rawRow = rawDb.queryOne<Record<string, unknown>>(
      "SELECT * FROM provider_configs WHERE id = ?",
      "anthropic-main",
    );
    rawDb.close();
    expect(JSON.stringify(rawRow)).not.toContain(rawSecret);

    // 3. providers.test uses Keychain secret cleanly without echoing raw key
    const testOk = await rpc<{ ok: boolean; latencyMs: number | null; error?: string | null }>(
      info,
      "providers.test",
      { id: "anthropic-main" },
    );
    expect(testOk.body.result?.ok).toBe(true);
    expect(typeof testOk.body.result?.latencyMs).toBe("number");
    expect(cloudProbeCalls).toHaveLength(1);
    expect(cloudProbeCalls[0]?.xApiKey).toBe(rawSecret);

    // 4. providers.discover online probes local Ollama + LAN host
    const discOnline = await rpc<unknown[]>(info, "providers.discover", {
      lanHosts: ["http://192.168.1.99:11434"],
    });
    const parsedOnline = ExternalProviderDiscoverySchema.array().parse(discOnline.body.result);
    expect(parsedOnline.find((p) => p.kind === "ollama" && p.scope === "local")?.reachable).toBe(
      true,
    );
    expect(parsedOnline.find((p) => p.scope === "lan")?.reachable).toBe(true);
    expect(lanRequests).toHaveLength(1);

    // 5. router.getConfig / router.setConfig / router.estimateTurnTokens
    const cfg0 = ModelRoutingConfigSchema.parse((await rpc(info, "router.getConfig")).body.result);
    expect(cfg0.chatLightMode).toBe(true);
    expect(cfg0.autoUnloadMinutes).toBe(10);

    const cfg1 = ModelRoutingConfigSchema.parse(
      (
        await rpc(info, "router.setConfig", {
          agentModel: "anthropic-main:claude-sonnet-4-20250514",
          autoUnloadMinutes: 5,
          contextTokenBudget: 16384,
        })
      ).body.result,
    );
    expect(cfg1.agentModel).toBe("anthropic-main:claude-sonnet-4-20250514");
    expect(cfg1.autoUnloadMinutes).toBe(5);

    const chatTokens = TurnTokenEstimateSchema.parse(
      (
        await rpc(info, "router.estimateTurnTokens", {
          mode: "chat",
          promptText: "Explain this diff",
          activeToolCount: 12,
          promptCacheEnabled: true,
        })
      ).body.result,
    );
    const agentTokens = TurnTokenEstimateSchema.parse(
      (
        await rpc(info, "router.estimateTurnTokens", {
          mode: "agent",
          promptText: "Explain this diff",
          activeToolCount: 12,
          promptCacheEnabled: true,
        })
      ).body.result,
    );
    expect(chatTokens.toolSchemaTokens).toBe(0);
    expect(agentTokens.estimatedInputTokens).toBeGreaterThan(chatTokens.estimatedInputTokens);

    // 6. agent.ensure syncs HybridModelRouter DSH routes & secrets (env only, never in YAML)
    const wsDir = makeTempDir("gaolda-m2-ws-");
    const ensured = await rpc(info, "agent.ensure", { workspacePath: wsDir });
    expect(ensured.status).toBe(200);
    expect(agentSpawnOpts).toHaveLength(1);
    const firstSpawn = agentSpawnOpts[0];
    expect(firstSpawn?.defaultAgentModel).toEqual({
      provider: "anthropic-main",
      model: "claude-sonnet-4-20250514",
    });
    expect(firstSpawn?.providerEnvSecrets).toEqual({
      GAOLDA_KEY_ANTHROPIC_MAIN: rawSecret,
    });
    expect(JSON.stringify(firstSpawn?.providerRoutes)).not.toContain(rawSecret);

    // 7. Offline Mode: providers.test fails closed before fetch, loopback discovery still works, DSH drops cloud routes
    await rpc(info, "settings.set", { offlineMode: true });
    const callsBeforeOfflineTest = cloudProbeCalls.length;
    const offlineTest = await rpc(info, "providers.test", { id: "anthropic-main" });
    expect((offlineTest.body.error?.data as { code?: string } | undefined)?.code).toBe(
      "OFFLINE_MODE",
    );
    expect(cloudProbeCalls.length).toBe(callsBeforeOfflineTest);

    lanRequests.length = 0;
    const discOffline = await rpc<unknown[]>(info, "providers.discover", {
      lanHosts: ["http://192.168.1.99:11434"],
    });
    const parsedOffline = ExternalProviderDiscoverySchema.array().parse(discOffline.body.result);
    expect(parsedOffline.find((p) => p.kind === "ollama" && p.scope === "local")?.reachable).toBe(
      true,
    );
    expect(parsedOffline.find((p) => p.scope === "lan")?.reachable).toBe(false);
    expect(lanRequests).toHaveLength(0);

    // DSH was reconfigured on offlineMode change without cloud secrets
    expect(reconfigSpy).toHaveBeenCalled();
    const lastOfflineReconfig = reconfigSpy.mock.calls.at(-1)?.[0];
    expect(lastOfflineReconfig?.offlineMode).toBe(true);
    expect(lastOfflineReconfig?.providerEnvSecrets).toEqual({});

    // 8. Delete provider key & record, plus set offlineMode back to false with no models -> passes defaultAgentModel: null
    await rpc(info, "settings.set", { offlineMode: false });
    const delRes = await rpc<{ deleted: boolean }>(info, "providers.deleteKey", {
      id: "anthropic-main",
    });
    expect(delRes.body.result).toEqual({ deleted: true });
    expect(await secretStore.getSecret("anthropic-main")).toBeNull();
    expect(await rpc(info, "providers.list")).toMatchObject({ body: { result: [] } });

    const delAgain = await rpc<{ deleted: boolean }>(info, "providers.deleteKey", {
      id: "anthropic-main",
    });
    expect(delAgain.body.result).toEqual({ deleted: false });

    // Clear agentModel & verify defaultAgentModel: null cleared stale default when no providers/models exist
    const dummyFetch: typeof fetch = async () => {
      throw new Error("offline/unreachable");
    };
    await activeServer.stop();
    activeServer = createDaemonServer({
      runDir,
      dbPath,
      modelsDir,
      runtimesDir,
      secretStore,
      agentController: agentCtrl,
      fetchImpl: dummyFetch,
      ollamaBaseUrl: "http://127.0.0.1:11434",
      lmStudioBaseUrl: "http://127.0.0.1:1234",
    });
    const infoNoProviders = await activeServer.start();
    reconfigSpy.mockClear();
    await rpc(infoNoProviders, "router.setConfig", { agentModel: null });
    expect(reconfigSpy).toHaveBeenCalled();
    expect(reconfigSpy.mock.calls.at(-1)?.[0]?.defaultAgentModel).toBeNull();
  });

  it("installs runtime online, unloads on active model removal, preserves uncopied USB source, redacts provider errors, and syncs models.load/unload with DSH", async () => {
    const root = makeTempDir("gaolda-m2-edge-");
    const runDir = path.join(root, "run");
    const dbPath = path.join(root, "gaolda.sqlite");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");
    const usbDir = path.join(root, "usb");
    fs.mkdirSync(usbDir, { recursive: true });

    const runtimeBytes = Buffer.from("#!/bin/sh\necho runtime\n", "utf8");
    const runtimeSha = sha256Hex(runtimeBytes);
    const usbGgufPath = path.join(usbDir, "uncopied-q4_k_m.gguf");
    fs.writeFileSync(usbGgufPath, makeFakeGgufBuffer("uncopied"));

    const seenHeaders: Array<{ path: string; auth?: string; goog?: string }> = [];
    const mockServer = await startMockHttpServer((req, res) => {
      seenHeaders.push({
        path: req.url ?? "",
        auth: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
        goog:
          typeof req.headers["x-goog-api-key"] === "string"
            ? req.headers["x-goog-api-key"]
            : undefined,
      });
      if (req.url === "/llama-server") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(runtimeBytes.byteLength),
        });
        res.end(runtimeBytes);
        return;
      }
      if (req.url === "/v1/models" || req.url === "/v1beta/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "ok" }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const killSpy = vi.fn(async () => undefined);
    const agentCtrl = new LazyAgentHostController({
      dshHomeDir: path.join(root, "agent-harness"),
      spawnHost: () => ({
        pid: 88331,
        port: 49555,
        url: "http://127.0.0.1:49555/",
        ready: Promise.resolve("http://127.0.0.1:49555/"),
        kill: async () => undefined,
      }),
    });
    const reconfigSpy = vi.spyOn(agentCtrl, "reconfigureProviders");
    const secretStore = new KeychainSecretStore({ fallback: { mode: "memory" } });

    const fetchWrapper: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://leak-test.example")) {
        throw new Error("Connection failed for key sk-secret-leak-9999 on upstream");
      }
      if (url.startsWith("http://127.0.0.1:11434") || url.startsWith("http://127.0.0.1:1234")) {
        throw new Error("not running");
      }
      return globalThis.fetch(input, init);
    };

    activeServer = createDaemonServer({
      runDir,
      dbPath,
      modelsDir,
      runtimesDir,
      secretStore,
      agentController: agentCtrl,
      fetchImpl: fetchWrapper,
      hardwareProvider: () => ({
        totalRamMb: 8192,
        freeRamMb: 4096,
        cpuCores: 8,
        gpuBackend: "metal",
        recommendedProfile: "eco",
        activeProfile: "eco",
        ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
      }),
      llamaControllerOptions: {
        spawnServer: () => ({
          pid: 77999,
          port: 49666,
          ready: Promise.resolve(),
          kill: killSpy,
          onExit: () => () => undefined,
        }),
      },
    });
    const info = await activeServer.start();
    const { ws, events } = await connectWs(info);

    try {
      // 1. models.installRuntime online
      const installed = await rpc(info, "models.installRuntime", {
        url: `${mockServer.url}/llama-server`,
        expectedSha256: runtimeSha,
        backend: "metal",
        version: "b4600",
        downloadId: "rt-1",
      });
      expect(installed.body.error).toBeUndefined();
      const rt = LlamaRuntimeStatusSchema.parse(installed.body.result);
      expect(rt.installed).toBe(true);
      expect(rt.sha256).toBe(runtimeSha);
      expect(rt.version).toBe("b4600");
      if (process.platform !== "win32" && rt.binaryPath) {
        expect((fs.statSync(rt.binaryPath).mode & 0o111) !== 0).toBe(true);
      }
      await vi.waitFor(() => {
        expect(
          events.some(
            (e) =>
              e.method === "models.downloadProgress" &&
              e.params?.downloadId === "rt-1" &&
              e.params?.target === "runtime" &&
              e.params?.state === "completed",
          ),
        ).toBe(true);
      });

      // 2. Import USB model with copyIntoManagedDir: false, load it -> DSH synced, remove -> unloads & preserves original file
      const imported = LocalModelEntrySchema.parse(
        (
          await rpc(info, "models.importLocal", {
            sourcePath: usbGgufPath,
            copyIntoManagedDir: false,
          })
        ).body.result,
      );
      expect(imported.localPath).toBe(usbGgufPath);

      await rpc(info, "agent.ensure", { workspacePath: root });
      reconfigSpy.mockClear();

      const loadRes = await rpc(info, "models.load", { id: imported.id, ctxSize: 4096 });
      expect(loadRes.body.error).toBeUndefined();
      await vi.waitFor(() => {
        expect(reconfigSpy).toHaveBeenCalled();
      });
      const afterLoadSync = reconfigSpy.mock.calls.at(-1)?.[0];
      expect(afterLoadSync?.providerRoutes?.some((r) => r.id === "gaolda-local")).toBe(true);
      expect(afterLoadSync?.defaultAgentModel).toEqual({
        provider: "gaolda-local",
        model: imported.id,
      });

      reconfigSpy.mockClear();
      const removed = await rpc<{ removed: boolean }>(info, "models.remove", { id: imported.id });
      expect(removed.body.result).toEqual({ removed: true });
      expect(killSpy).toHaveBeenCalled();
      expect(fs.existsSync(usbGgufPath)).toBe(true);
      await vi.waitFor(() => {
        expect(reconfigSpy).toHaveBeenCalled();
      });
      expect(reconfigSpy.mock.calls.at(-1)?.[0]?.defaultAgentModel).toBeNull();

      // 3. providers.test for OpenAI Bearer & Gemini x-goog-api-key + secret redaction on error
      const openAiTest = await rpc<{ ok: boolean }>(info, "providers.test", {
        provider: "openai",
        baseUrl: mockServer.url,
        apiKey: "sk-openai-123456",
      });
      expect(openAiTest.body.result?.ok).toBe(true);
      expect(seenHeaders.some((h) => h.auth === "Bearer sk-openai-123456")).toBe(true);

      const geminiTest = await rpc<{ ok: boolean }>(info, "providers.test", {
        provider: "gemini",
        baseUrl: mockServer.url,
        apiKey: "gem-key-123456",
      });
      expect(geminiTest.body.result?.ok).toBe(true);
      expect(seenHeaders.some((h) => h.goog === "gem-key-123456")).toBe(true);

      const redactedErr = await rpc<{ ok: boolean; error: string | null }>(info, "providers.test", {
        provider: "deepseek",
        baseUrl: "https://leak-test.example",
        apiKey: "sk-secret-leak-9999",
      });
      expect(redactedErr.body.result?.ok).toBe(false);
      expect(redactedErr.body.result?.error).toContain("[REDACTED]");
      expect(redactedErr.body.result?.error).not.toContain("sk-secret-leak-9999");

      // 4. Unknown catalogId returns INVALID_PARAMS
      const unknownCat = await rpc(info, "models.download", { catalogId: "non-existent-model" });
      expect(unknownCat.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    } finally {
      ws.close();
    }
  });

  it("regression (Fix 1): stop() awaits active download cleanup so no .part file or late DB write survives shutdown", async () => {
    const root = makeTempDir("gaolda-m2-stop-dl-");
    const runDir = path.join(root, "run");
    const dbPath = path.join(root, "gaolda.sqlite");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");

    let chunkWrittenResolve!: () => void;
    const chunkWritten = new Promise<void>((resolve) => {
      chunkWrittenResolve = resolve;
    });

    const slowCancelFetch: typeof fetch = async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(makeFakeGgufBuffer("in-flight-stop"));
          chunkWrittenResolve();
        },
        async cancel() {
          // Delay stream teardown slightly to verify disposeOnStop() awaits full cleanup
          await new Promise((r) => setTimeout(r, 60));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": "8192",
        },
      });
    };

    activeServer = createDaemonServer({
      runDir,
      dbPath,
      modelsDir,
      runtimesDir,
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
      fetchImpl: slowCancelFetch,
    });
    const info = await activeServer.start();

    const dlPromise = rpc(info, "models.download", {
      url: "https://example.invalid/slow-stop.gguf",
      fileName: "slow-stop.gguf",
      downloadId: "dl-stop-race",
    }).catch(() => null);

    await chunkWritten;
    const partPath = path.join(modelsDir, "slow-stop.gguf.part");
    await vi.waitFor(() => {
      expect(fs.existsSync(partPath)).toBe(true);
    });

    await activeServer.stop();
    activeServer = null;

    // Immediately after stop() resolves, .part must ALREADY be deleted (never dangling)
    expect(fs.existsSync(partPath)).toBe(false);
    expect(fs.existsSync(path.join(modelsDir, "slow-stop.gguf"))).toBe(false);
    await dlPromise;

    const verifyDb = openGaoldaDb(dbPath);
    const rows = verifyDb.queryAll("SELECT id FROM local_models");
    verifyDb.close();
    expect(rows).toHaveLength(0);
  });

  it("regression (Fix 2): llama-server unload mid-syncAgentProviders queues a follow-up DSH sync instead of dropping it", async () => {
    const root = makeTempDir("gaolda-m2-mid-sync-");
    const runDir = path.join(root, "run");
    const dbPath = path.join(root, "gaolda.sqlite");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");
    const usbDir = path.join(root, "usb");
    fs.mkdirSync(usbDir, { recursive: true });

    const usbGgufPath = path.join(usbDir, "mid-sync-q4_k_m.gguf");
    fs.writeFileSync(usbGgufPath, makeFakeGgufBuffer("mid-sync"));

    const fakeRuntime = path.join(usbDir, "llama-server");
    fs.writeFileSync(fakeRuntime, "#!/bin/sh\nexit 0\n");

    let triggerProcessExit: ((code: number | null, signal: NodeJS.Signals | null) => void) | null =
      null;

    const agentCtrl = new LazyAgentHostController({
      dshHomeDir: path.join(root, "agent-harness"),
      spawnHost: () => ({
        pid: 88441,
        port: 49611,
        url: "http://127.0.0.1:49611/",
        ready: Promise.resolve("http://127.0.0.1:49611/"),
        kill: async () => undefined,
      }),
    });

    let pauseNextReconfig = false;
    let releaseReconfigGate!: () => void;
    let reconfigGateEnteredResolve!: () => void;
    const reconfigGateEntered = new Promise<void>((resolve) => {
      reconfigGateEnteredResolve = resolve;
    });
    const reconfigCalls: Array<Parameters<LazyAgentHostController["reconfigureProviders"]>[0]> = [];
    const origReconfigure = agentCtrl.reconfigureProviders.bind(agentCtrl);
    vi.spyOn(agentCtrl, "reconfigureProviders").mockImplementation(async (cfg) => {
      reconfigCalls.push(cfg);
      if (pauseNextReconfig) {
        pauseNextReconfig = false;
        reconfigGateEnteredResolve();
        await new Promise<void>((resolve) => {
          releaseReconfigGate = resolve;
        });
      }
      return origReconfigure(cfg);
    });

    const unreachableFetch: typeof fetch = async () => {
      throw new Error("no external providers");
    };

    activeServer = createDaemonServer({
      runDir,
      dbPath,
      modelsDir,
      runtimesDir,
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
      agentController: agentCtrl,
      fetchImpl: unreachableFetch,
      hardwareProvider: () => ({
        totalRamMb: 8192,
        freeRamMb: 4096,
        cpuCores: 8,
        gpuBackend: "cpu",
        recommendedProfile: "eco",
        activeProfile: "eco",
        ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
      }),
      llamaControllerOptions: {
        spawnServer: () => ({
          pid: 77888,
          port: 49612,
          ready: Promise.resolve(),
          kill: async () => undefined,
          onExit: (listener) => {
            triggerProcessExit = listener;
            return () => {
              triggerProcessExit = null;
            };
          },
        }),
      },
    });
    const info = await activeServer.start();

    await rpc(info, "models.importRuntime", { sourcePath: fakeRuntime, backend: "cpu" });
    const imported = LocalModelEntrySchema.parse(
      (await rpc(info, "models.importLocal", { sourcePath: usbGgufPath })).body.result,
    );
    await rpc(info, "agent.ensure", { workspacePath: root });
    await rpc(info, "models.load", { id: imported.id, ctxSize: 4096 });

    reconfigCalls.length = 0;
    pauseNextReconfig = true;

    // Trigger a syncAgentProviders() call via router.setConfig, pause inside reconfigureProviders
    const setCfgPromise = rpc(info, "router.setConfig", { contextTokenBudget: 4096 });
    await reconfigGateEntered;

    // While first sync is mid-flight, llama-server unexpectedly exits -> emits "unloaded"
    expect(triggerProcessExit).not.toBeNull();
    triggerProcessExit?.(1, "SIGKILL");

    // Release first sync
    releaseReconfigGate();
    await setCfgPromise;

    await vi.waitFor(() => {
      expect(reconfigCalls.length).toBeGreaterThanOrEqual(2);
    });
    const finalConfig = reconfigCalls.at(-1);
    expect(finalConfig?.defaultAgentModel).toBeNull();
    expect(finalConfig?.providerRoutes?.some((r) => r.id === "gaolda-local")).toBe(false);
  });

  it("regression (Fix 3): rejects concurrent downloads targeting the same destPath with INVALID_PARAMS while preserving the active download", async () => {
    const root = makeTempDir("gaolda-m2-dup-dest-");
    const modelsDir = path.join(root, "models");
    const payload = makeFakeGgufBuffer("shared-payload");
    const expectedSha = sha256Hex(payload);

    let firstStartedResolve!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      firstStartedResolve = resolve;
    });
    let releaseFirstDownload!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirstDownload = resolve;
    });

    const dlServer = await startMockHttpServer((req, res) => {
      if (req.url === "/shared.gguf") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(payload.byteLength),
        });
        res.write(payload.subarray(0, 32));
        firstStartedResolve();
        void firstGate.then(() => {
          if (!res.destroyed) {
            res.end(payload.subarray(32));
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    activeServer = createDaemonServer({
      runDir: path.join(root, "run"),
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir,
      runtimesDir: path.join(root, "runtimes"),
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
    });
    const info = await activeServer.start();

    const firstPromise = rpc(info, "models.download", {
      url: `${dlServer.url}/shared.gguf`,
      fileName: "shared.gguf",
      expectedSha256: expectedSha,
      downloadId: "dl-first",
    });

    try {
      await firstStarted;

      // Concurrent download with DIFFERENT downloadId targeting the SAME destPath MUST fail with -32602
      const secondRes = await rpc(info, "models.download", {
        url: `${dlServer.url}/shared.gguf`,
        fileName: "shared.gguf",
        expectedSha256: expectedSha,
        downloadId: "dl-second",
      });
      expect(secondRes.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    } finally {
      releaseFirstDownload();
    }

    const firstRes = await firstPromise;
    expect(firstRes.body.error).toBeUndefined();
    const saved = LocalModelEntrySchema.parse(firstRes.body.result);
    expect(saved.sha256).toBe(expectedSha);
    expect(sha256Hex(fs.readFileSync(saved.localPath))).toBe(expectedSha);

    // Once completed, downloading the same destPath again succeeds (activeDestPaths cleaned up)
    const thirdRes = await rpc(info, "models.download", {
      url: `${dlServer.url}/shared.gguf`,
      fileName: "shared.gguf",
      expectedSha256: expectedSha,
      downloadId: "dl-third",
    });
    expect(thirdRes.body.error).toBeUndefined();
  });

  it("regression (Fix Round 1): authenticates /ws via Sec-WebSocket-Protocol without echoing token, streams live events, and rejects HTTP /rpc subprotocol bypass & query tokens", async () => {
    const root = makeTempDir("gaolda-m2-ws-subprotocol-");
    const modelsDir = path.join(root, "models");
    const runtimesDir = path.join(root, "runtimes");
    const fakeRuntime = path.join(root, "llama-server");
    fs.writeFileSync(fakeRuntime, "#!/bin/sh\nexit 0\n");
    fs.chmodSync(fakeRuntime, 0o755);

    const payload = makeFakeGgufBuffer("ws-stream-payload");
    const expectedSha = sha256Hex(payload);
    const dlServer = await startMockHttpServer((req, res) => {
      if (req.url === "/ws-stream.gguf") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(payload.byteLength),
        });
        res.end(payload);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    activeServer = createDaemonServer({
      runDir: path.join(root, "run"),
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir,
      runtimesDir,
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
      hardwareProvider: () => ({
        totalRamMb: 16384,
        freeRamMb: 8192,
        cpuCores: 8,
        gpuBackend: "cpu",
        recommendedProfile: "balanced",
        activeProfile: "balanced",
        ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
      }),
      llamaControllerOptions: {
        spawnServer: () => ({
          pid: 66123,
          port: 49680,
          ready: Promise.resolve(),
          kill: async () => undefined,
          onExit: () => () => undefined,
        }),
      },
    });
    const info = await activeServer.start();

    // 1. Connect over /ws using ONLY RFC 6455 Sec-WebSocket-Protocol (browser/WebView pattern)
    const events: Array<{ method?: string; params?: Record<string, unknown> }> = [];
    let upgradeProtocolHeader: string | undefined;
    const subWs = new WebSocket(`ws://${info.host}:${info.port}/ws`, [
      "gaolda-rpc.v1",
      `gaolda-bearer.${info.token}`,
    ]);
    subWs.once("upgrade", (res) => {
      const hdr = res.headers["sec-websocket-protocol"];
      upgradeProtocolHeader = Array.isArray(hdr) ? hdr.join(", ") : hdr;
    });
    subWs.on("message", (buf) => {
      events.push(
        JSON.parse(buf.toString()) as { method?: string; params?: Record<string, unknown> },
      );
    });
    await new Promise<void>((resolve, reject) => {
      subWs.once("open", () => resolve());
      subWs.once("error", reject);
    });

    try {
      // Response echoes ONLY gaolda-rpc.v1 — MUST NEVER leak gaolda-bearer.<token>
      expect(subWs.protocol).toBe("gaolda-rpc.v1");
      expect(upgradeProtocolHeader).toBe("gaolda-rpc.v1");
      expect(upgradeProtocolHeader).not.toContain(info.token);

      // Stream live models.downloadProgress + models.status over the subprotocol-authenticated socket
      const dlRes = await rpc(info, "models.download", {
        url: `${dlServer.url}/ws-stream.gguf`,
        fileName: "ws-stream.gguf",
        expectedSha256: expectedSha,
        downloadId: "dl-ws-subprotocol",
      });
      expect(dlRes.body.error).toBeUndefined();
      const imported = LocalModelEntrySchema.parse(dlRes.body.result);

      await rpc(info, "models.importRuntime", { sourcePath: fakeRuntime, backend: "cpu" });
      await rpc(info, "models.load", { id: imported.id, ctxSize: 4096 });

      await vi.waitFor(() => {
        expect(events.some((e) => e.method === "models.downloadProgress")).toBe(true);
        expect(events.some((e) => e.method === "models.status")).toBe(true);
      });
    } finally {
      subWs.close();
    }

    // 2. Reject wrong bearer subprotocol, missing gaolda-rpc.v1 subprotocol, and ?token= query string
    const expectUpgradeRejected = (wsUrl: string, protocols?: string[]) =>
      new Promise<number>((resolve, reject) => {
        const ws = protocols ? new WebSocket(wsUrl, protocols) : new WebSocket(wsUrl);
        ws.once("unexpected-response", (_req, res) => {
          resolve(res.statusCode ?? 0);
          res.resume();
        });
        ws.once("open", () => {
          ws.close();
          reject(new Error(`Expected rejection for ${wsUrl}`));
        });
        ws.once("error", () => {
          // ignored after unexpected-response
        });
      });

    expect(
      await expectUpgradeRejected(`ws://${info.host}:${info.port}/ws`, [
        "gaolda-rpc.v1",
        `gaolda-bearer.${"0".repeat(64)}`,
      ]),
    ).toBe(401);

    expect(
      await expectUpgradeRejected(`ws://${info.host}:${info.port}/ws`, [
        `gaolda-bearer.${info.token}`,
      ]),
    ).toBe(401);

    expect(
      await expectUpgradeRejected(`ws://${info.host}:${info.port}/ws?token=${info.token}`),
    ).toBe(401);

    // 3. HTTP POST /rpc MUST STILL reject Sec-WebSocket-Protocol without Authorization: Bearer
    const httpBypassRes = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Sec-WebSocket-Protocol": `gaolda-rpc.v1, gaolda-bearer.${info.token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "bypass", method: "daemon.status", params: {} }),
    });
    expect(httpBypassRes.status).toBe(401);
  });

  it("rejects non-64-hex expectedSha256 and non-GGUF downloads without expectedSha256", async () => {
    const root = makeTempDir("gaolda-m2-gguf-guard-");
    const modelsDir = path.join(root, "models");
    const dlServer = await startMockHttpServer((req, res) => {
      if (req.url === "/not-a-gguf.bin") {
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(Buffer.from("<html>not a gguf file</html>", "utf8"));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    activeServer = createDaemonServer({
      runDir: path.join(root, "run"),
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir,
      runtimesDir: path.join(root, "runtimes"),
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
    });
    const info = await activeServer.start();

    try {
      const badHexRes = await rpc(info, "models.download", {
        url: `${dlServer.url}/not-a-gguf.bin`,
        expectedSha256: "not-valid-hex",
        fileName: "bad.gguf",
      });
      expect(badHexRes.body.error).toBeDefined();
      expect(badHexRes.body.error?.code).toBe(-32602);

      const nonGgufRes = await rpc(info, "models.download", {
        url: `${dlServer.url}/not-a-gguf.bin`,
        fileName: "not-a-gguf.gguf",
      });
      expect(nonGgufRes.body.error).toBeDefined();
      expect(nonGgufRes.body.error?.message).toMatch(/GGUF/i);
      expect(fs.existsSync(path.join(modelsDir, "not-a-gguf.gguf"))).toBe(false);
    } finally {
      await dlServer.close();
    }
  });

  it("extracts compressed runtime archives (.zip) via models.installRuntime and removes temp archive", async () => {
    const root = makeTempDir("gaolda-rt-zip-rpc-");
    const runtimesDir = path.join(root, "runtimes");
    const binaryName = process.platform === "win32" ? "llama-server.exe" : "llama-server";
    const zipBytes = buildStoredZipBuffer([
      { name: `llama-b13002/${binaryName}`, data: Buffer.from("#!/bin/sh\necho zip-ok\n") },
      { name: "llama-b13002/libllama.dylib", data: Buffer.from("LIB-DATA") },
    ]);
    const zipSha = sha256Hex(zipBytes);

    const mockServer = await startMockHttpServer((req, res) => {
      if (req.url === "/llama-b13002-bin.zip") {
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": String(zipBytes.byteLength),
        });
        res.end(zipBytes);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    activeServer = createDaemonServer({
      runDir: path.join(root, "run"),
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir: path.join(root, "models"),
      runtimesDir,
      secretStore: new KeychainSecretStore({ fallback: { mode: "memory" } }),
    });
    const info = await activeServer.start();

    try {
      const installed = await rpc<Record<string, unknown>>(info, "models.installRuntime", {
        url: `${mockServer.url}/llama-b13002-bin.zip`,
        expectedSha256: zipSha,
        backend: "cpu",
        version: "b13002",
        fileName: "llama-b13002-bin.zip",
      });
      expect(installed.body.error).toBeUndefined();
      const rt = LlamaRuntimeStatusSchema.parse(installed.body.result);
      expect(rt.installed).toBe(true);
      expect(rt.version).toBe("b13002");
      expect(rt.binaryPath).toBe(path.join(runtimesDir, "active", "llama-b13002", binaryName));
      expect(rt.binaryPath && fs.existsSync(rt.binaryPath)).toBe(true);
      expect(fs.existsSync(path.join(runtimesDir, "llama-b13002-bin.zip"))).toBe(false);
      if (process.platform !== "win32" && rt.binaryPath) {
        expect((fs.statSync(rt.binaryPath).mode & 0o111) !== 0).toBe(true);
      }

      // Rejects models.installRuntime without expectedSha256 (for unknown/custom URL) and remote plaintext http://
      const noShaRes = await rpc(info, "models.installRuntime", {
        url: `${mockServer.url}/llama-b13002-bin.zip`,
      });
      expect(noShaRes.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

      const insecureRemoteRes = await rpc(info, "models.installRuntime", {
        url: "http://example.com/llama-server.tar.gz",
        expectedSha256: "a".repeat(64),
      });
      expect(insecureRemoteRes.body.error?.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    } finally {
      await mockServer.close();
    }
  });
});
