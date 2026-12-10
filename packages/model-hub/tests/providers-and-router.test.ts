import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  type CloudProviderConfig,
  ExternalProviderDiscoverySchema,
  type ModelRoutingConfig,
  TurnTokenEstimateSchema,
} from "@gaolda/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HybridModelRouter,
  InvalidProviderUrlError,
  KeychainSecretStore,
  KeychainUnavailableError,
  OfflineModeError,
  buildProviderTestModelsUrl,
  discoverExternalProviders,
  isLoopbackUrl,
  maskApiKey,
  normalizeProviderBaseUrl,
  resolveDefaultOllamaBaseUrl,
  validateProviderBaseUrl,
} from "../src/index.js";

async function startMockServer(
  handler: http.RequestListener,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected TCP address");
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

describe("discoverExternalProviders (Ollama & LM Studio + SSRF + Offline Mode)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn().catch(() => undefined);
    }
  });

  it("auto-discovers loopback Ollama (/api/tags) and LM Studio (/v1/models) and gracefully skips unreachable ports", async () => {
    const ollamaServer = await startMockServer((req, res) => {
      if (req.url === "/api/tags") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            models: [
              { name: "qwen2.5-coder:7b", model: "qwen2.5-coder:7b" },
              { name: "deepseek-r1:8b", model: "deepseek-r1:8b" },
            ],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    cleanups.push(ollamaServer.close);

    const lmStudioServer = await startMockServer((req, res) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "qwen2.5-coder-3b-instruct" }, { id: "phi-4-mini" }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    cleanups.push(lmStudioServer.close);

    // Closed ephemeral port to assert graceful unreachable skip without throwing
    const deadServer = await startMockServer((_req, res) => {
      res.writeHead(200);
      res.end();
    });
    const deadUrl = deadServer.baseUrl;
    await deadServer.close();

    // Hanging server to verify non-blocking AbortSignal.timeout handling
    const slowServer = await startMockServer(() => {
      // Intentionally never responds
    });
    cleanups.push(slowServer.close);

    const discovered = await discoverExternalProviders({
      ollamaBaseUrl: ollamaServer.baseUrl,
      lmStudioBaseUrl: lmStudioServer.baseUrl,
      lanHosts: [deadUrl, slowServer.baseUrl],
      timeoutMs: 800,
    });

    expect(discovered).toHaveLength(4);
    for (const entry of discovered) {
      expect(() => ExternalProviderDiscoverySchema.parse(entry)).not.toThrow();
    }

    const ollama = discovered.find((d) => d.kind === "ollama" && d.scope === "local");
    expect(ollama).toBeDefined();
    expect(ollama?.reachable).toBe(true);
    expect(ollama?.models).toEqual(["qwen2.5-coder:7b", "deepseek-r1:8b"]);
    expect(ollama?.latencyMs).not.toBeNull();

    const lmstudio = discovered.find((d) => d.kind === "lmstudio" && d.scope === "local");
    expect(lmstudio).toBeDefined();
    expect(lmstudio?.reachable).toBe(true);
    expect(lmstudio?.models).toEqual(["qwen2.5-coder-3b-instruct", "phi-4-mini"]);
    expect(lmstudio?.latencyMs).not.toBeNull();

    const deadEntry = discovered.find((d) => d.baseUrl === deadUrl);
    expect(deadEntry?.reachable).toBe(false);
    expect(deadEntry?.models).toEqual([]);
    expect(deadEntry?.latencyMs).toBeNull();

    const slowEntry = discovered.find((d) => d.baseUrl === slowServer.baseUrl);
    expect(slowEntry?.reachable).toBe(false);
    expect(slowEntry?.models).toEqual([]);
  }, 15_000);

  it("strictly validates custom LAN host URLs and rejects invalid schemes / SSRF control characters before probing", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const invalidInputs = [
      "file:///etc/passwd",
      "ftp://192.168.1.50:21",
      "javascript:alert(1)",
      "gopher://127.0.0.1:6379",
      "http://user:pass@192.168.1.50:11434",
      "http://192.168.1.50:11434\r\nX-Injected: true",
      "http://192.168.1.50:11434?query=1",
      "not-a-url",
    ];

    for (const bad of invalidInputs) {
      expect(() => validateProviderBaseUrl(bad)).toThrow(InvalidProviderUrlError);
      await expect(
        discoverExternalProviders({
          lanHosts: [bad],
          fetchImpl: fetchMock,
        }),
      ).rejects.toBeInstanceOf(InvalidProviderUrlError);
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("probes loopback endpoints when offlineMode is true and blocks outbound sockets to non-loopback LAN hosts", async () => {
    const probedUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      probedUrls.push(url);
      if (url.startsWith("http://127.0.0.1:11434")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen2.5-coder:7b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("http://localhost:5555")) {
        return new Response(JSON.stringify({ object: "list", data: [{ id: "local-lms" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const results = await discoverExternalProviders({
      offlineMode: true,
      lanHosts: ["http://localhost:5555", "http://192.168.1.88:11434", "https://lan.example.com"],
      fetchImpl: fetchMock,
    });

    expect(probedUrls.some((u) => u.startsWith("http://127.0.0.1:11434"))).toBe(true);
    expect(probedUrls.some((u) => u.startsWith("http://127.0.0.1:1234"))).toBe(true);
    expect(probedUrls.some((u) => u.startsWith("http://localhost:5555"))).toBe(true);
    expect(probedUrls.some((u) => u.includes("192.168.1.88"))).toBe(false);
    expect(probedUrls.some((u) => u.includes("lan.example.com"))).toBe(false);

    const lanBlocked = results.find((r) => r.baseUrl === "http://192.168.1.88:11434");
    expect(lanBlocked?.reachable).toBe(false);
    expect(lanBlocked?.scope).toBe("lan");

    const loopbackLan = results.find((r) => r.baseUrl === "http://localhost:5555");
    expect(loopbackLan?.reachable).toBe(true);
    expect(loopbackLan?.scope).toBe("local");
    expect(loopbackLan?.models).toEqual(["local-lms"]);
  });

  it("honors OLLAMA_HOST environment variable and normalizes Gemini/Anthropic provider URLs without path duplication", () => {
    expect(resolveDefaultOllamaBaseUrl({})).toBe("http://127.0.0.1:11434");
    expect(resolveDefaultOllamaBaseUrl({ OLLAMA_HOST: "0.0.0.0:11435" })).toBe(
      "http://127.0.0.1:11435",
    );
    expect(resolveDefaultOllamaBaseUrl({ OLLAMA_HOST: "127.0.0.1:11436" })).toBe(
      "http://127.0.0.1:11436",
    );
    expect(resolveDefaultOllamaBaseUrl({ OLLAMA_HOST: "http://192.168.1.50:11434/" })).toBe(
      "http://192.168.1.50:11434",
    );

    expect(normalizeProviderBaseUrl("gemini", "https://generativelanguage.googleapis.com")).toBe(
      "https://generativelanguage.googleapis.com/v1beta",
    );
    expect(
      normalizeProviderBaseUrl("gemini", "https://generativelanguage.googleapis.com/v1beta/"),
    ).toBe("https://generativelanguage.googleapis.com/v1beta");
    expect(normalizeProviderBaseUrl("anthropic", "https://api.anthropic.com/v1")).toBe(
      "https://api.anthropic.com",
    );

    expect(
      buildProviderTestModelsUrl("gemini", "https://generativelanguage.googleapis.com/v1beta"),
    ).toBe("https://generativelanguage.googleapis.com/v1beta/models");
    expect(buildProviderTestModelsUrl("gemini", "https://generativelanguage.googleapis.com")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models",
    );
    expect(buildProviderTestModelsUrl("anthropic", "https://api.anthropic.com/v1")).toBe(
      "https://api.anthropic.com/v1/models",
    );
    expect(buildProviderTestModelsUrl("anthropic", "https://api.anthropic.com")).toBe(
      "https://api.anthropic.com/v1/models",
    );
  });
});

describe("KeychainSecretStore & maskApiKey (Review Focus #4)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("masks API keys safely without exposing short secrets", () => {
    expect(maskApiKey("sk-ant-api03-1234567890abcdef")).toBe("...cdef");
    expect(maskApiKey("123456")).toBe("...56");
    expect(maskApiKey("abcd")).toBe("****");
    expect(maskApiKey("x")).toBe("****");
    expect(maskApiKey("")).toBe("");
    expect(maskApiKey("abcd")).not.toContain("abcd");
  });

  it("invokes exact macOS security execFile args without shell interpolation", async () => {
    const calls: Array<{ file: string; args: readonly string[]; stdin?: string }> = [];
    const secret = 'sk-test-$(whoami);"rm -rf"';

    const store = new KeychainSecretStore({
      platform: "darwin",
      serviceName: "gaolda-ide",
      execFile: async (file, args, options) => {
        calls.push({ file, args, stdin: options?.stdin });
        if (args[0] === "find-generic-password") {
          return { stdout: `${secret}\n`, stderr: "", exitCode: 0 };
        }
        return { stdout: "", stderr: "", exitCode: 0 };
      },
    });

    await store.setSecret("anthropic-main", secret);
    const expectedHex = Buffer.from(secret, "utf8").toString("hex");
    expect(calls[0]).toEqual({
      file: "security",
      args: ["-i"],
      stdin: `add-generic-password -U -a "anthropic-main" -s "gaolda-ide" -X ${expectedHex}\n`,
    });
    expect(calls[0]?.args.join(" ")).not.toContain(secret);

    expect(await store.getSecret("anthropic-main")).toBe(secret);
    expect(calls[1]).toEqual({
      file: "security",
      args: ["find-generic-password", "-a", "anthropic-main", "-s", "gaolda-ide", "-w"],
      stdin: undefined,
    });

    expect(await store.hasSecret("anthropic-main")).toBe(true);
    expect(await store.deleteSecret("anthropic-main")).toBe(true);
    expect(calls[3]).toEqual({
      file: "security",
      args: ["delete-generic-password", "-a", "anthropic-main", "-s", "gaolda-ide"],
      stdin: undefined,
    });
  });

  it("invokes Linux secret-tool passing secrets via stdin only (never CLI args)", async () => {
    const calls: Array<{ file: string; args: readonly string[]; stdin?: string }> = [];
    const secret = "sk-linux-super-secret-9988";

    const store = new KeychainSecretStore({
      platform: "linux",
      serviceName: "gaolda-ide",
      execFile: async (file, args, options) => {
        calls.push({ file, args, stdin: options?.stdin });
        if (args[0] === "lookup") {
          return { stdout: `${secret}\n`, stderr: "", exitCode: 0 };
        }
        return { stdout: "", stderr: "", exitCode: 0 };
      },
    });

    await store.setSecret("openai-main", secret);
    expect(calls[0]?.file).toBe("secret-tool");
    expect(calls[0]?.args).toEqual([
      "store",
      "--label=Gaolda IDE (openai-main)",
      "service",
      "gaolda-ide",
      "account",
      "openai-main",
    ]);
    expect(calls[0]?.args.join(" ")).not.toContain(secret);
    expect(calls[0]?.stdin).toBe(secret);

    expect(await store.getSecret("openai-main")).toBe(secret);
    expect(calls[1]?.args).toEqual(["lookup", "service", "gaolda-ide", "account", "openai-main"]);

    expect(await store.deleteSecret("openai-main")).toBe(true);
    expect(calls[2]?.args).toEqual(["clear", "service", "gaolda-ide", "account", "openai-main"]);
  });

  it("invokes Windows PowerShell DPAPI passing secrets via stdin only (never CLI args)", async () => {
    const calls: Array<{ file: string; args: readonly string[]; stdin?: string }> = [];
    const secret = "sk-win-dpapi-secret-7766";

    const store = new KeychainSecretStore({
      platform: "win32",
      serviceName: "gaolda-ide",
      windowsVaultDir: "C:\\Users\\Test User\\AppData\\Local\\Gaolda\\keychain",
      execFile: async (file, args, options) => {
        calls.push({ file, args, stdin: options?.stdin });
        if (args.join(" ").includes("Unprotect")) {
          return { stdout: secret, stderr: "", exitCode: 0 };
        }
        return { stdout: "", stderr: "", exitCode: 0 };
      },
    });

    await store.setSecret("deepseek-main", secret);
    expect(calls[0]?.file).toBe("powershell.exe");
    expect(calls[0]?.args).toContain("-NoProfile");
    expect(calls[0]?.args).toContain("-NonInteractive");
    expect(calls[0]?.args.join(" ")).toContain("ProtectedData");
    expect(calls[0]?.args.join(" ")).not.toContain(secret);
    expect(calls[0]?.stdin).toBe(secret);

    expect(await store.getSecret("deepseek-main")).toBe(secret);
    expect(await store.deleteSecret("deepseek-main")).toBe(true);
  });

  it("never degrades silently when OS keyring binary is missing and supports explicit 0600 fallback for tests/CI", async () => {
    const missingToolStore = new KeychainSecretStore({
      platform: "linux",
      execFile: async () => ({
        stdout: "",
        stderr: "spawn secret-tool ENOENT",
        exitCode: 127,
        errorCode: "ENOENT",
      }),
    });

    await expect(missingToolStore.setSecret("openai", "sk-secret")).rejects.toBeInstanceOf(
      KeychainUnavailableError,
    );
    await expect(missingToolStore.getSecret("openai")).rejects.toBeInstanceOf(
      KeychainUnavailableError,
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-vault-test-"));
    tempDirs.push(tmpDir);
    const vaultPath = path.join(tmpDir, "vault.json");

    const fileFallbackStore = new KeychainSecretStore({
      fallback: { mode: "file", filePath: vaultPath },
    });

    await fileFallbackStore.setSecret("anthropic", "sk-ant-12345678");
    expect(await fileFallbackStore.hasSecret("anthropic")).toBe(true);
    expect(await fileFallbackStore.getSecret("anthropic")).toBe("sk-ant-12345678");

    if (process.platform !== "win32") {
      const mode = fs.statSync(vaultPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    expect(await fileFallbackStore.deleteSecret("anthropic")).toBe(true);
    expect(await fileFallbackStore.getSecret("anthropic")).toBeNull();
  });
});

describe("HybridModelRouter (Offline Guard, Prompt Cache, Token Budget & DSH Routes)", () => {
  const cloudProviders: CloudProviderConfig[] = [
    {
      id: "anthropic-main",
      provider: "anthropic",
      displayName: "Anthropic",
      baseUrl: "https://api.anthropic.com",
      defaultModel: "claude-sonnet-4-20250514",
      hasApiKey: true,
      keyHint: "...cdef",
      promptCacheEnabled: true,
      enabled: true,
      updatedAt: "2026-11-28T20:00:00Z",
    },
    {
      id: "openai-nocache",
      provider: "openai",
      displayName: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      defaultModel: "gpt-4.1-mini",
      hasApiKey: true,
      keyHint: "...9999",
      promptCacheEnabled: false,
      enabled: true,
      updatedAt: "2026-11-28T20:00:00Z",
    },
  ];

  const baseRoutingConfig: ModelRoutingConfig = {
    chatModel: null,
    agentModel: null,
    fimModel: null,
    contextTokenBudget: 8192,
    chatLightMode: true,
    autoUnloadMinutes: 10,
    lanHosts: [],
  };

  it("refuses cloud routes in offlineMode: true and prefers local llama-server / loopback Ollama", async () => {
    const secretStore = new KeychainSecretStore({
      fallback: {
        mode: "memory",
        initialSecrets: {
          "anthropic-main": "sk-ant-real-secret-value",
        },
      },
    });

    const cloudSelectedRouter = new HybridModelRouter({
      secretStore,
      cloudProviders,
      routingConfig: {
        ...baseRoutingConfig,
        agentModel: "anthropic-main:claude-sonnet-4-20250514",
      },
      externalProviders: [
        {
          id: "ollama-local",
          kind: "ollama",
          scope: "local",
          baseUrl: "http://127.0.0.1:11434",
          reachable: true,
          models: ["qwen2.5-coder:7b"],
          latencyMs: 3.1,
        },
      ],
      getLocalModelStatus: () => ({
        state: "ready",
        modelId: "qwen2.5-coder-1.5b-q4",
        modelName: "Qwen2.5 Coder 1.5B",
        port: 41234,
        baseUrl: "http://127.0.0.1:41234",
        pid: 12345,
        ctxSize: 8192,
        estimatedRamMb: 1800,
        tokensPerSec: 42,
        lastUsedAt: "2026-11-29T00:00:00Z",
      }),
    });

    await expect(
      cloudSelectedRouter.resolveRoute("agent", { offlineMode: true }),
    ).rejects.toBeInstanceOf(OfflineModeError);

    // Auto-select chat prefers active local llama-server offline
    const chatRoute = await cloudSelectedRouter.resolveRoute("chat", { offlineMode: true });
    expect(chatRoute.source).toBe("llama-server");
    expect(chatRoute.isLocal).toBe(true);
    expect(chatRoute.baseUrl).toBe("http://127.0.0.1:41234/v1");

    // When llama-server is unloaded, auto-select falls back to loopback Ollama offline
    const ollamaFallbackRouter = new HybridModelRouter({
      secretStore,
      cloudProviders,
      routingConfig: baseRoutingConfig,
      externalProviders: [
        {
          id: "ollama-local",
          kind: "ollama",
          scope: "local",
          baseUrl: "http://127.0.0.1:11434",
          reachable: true,
          models: ["qwen2.5-coder:7b"],
          latencyMs: 2.5,
        },
      ],
      getLocalModelStatus: () => ({
        state: "unloaded",
        modelId: null,
        modelName: null,
        port: null,
        baseUrl: null,
        pid: null,
        ctxSize: null,
        estimatedRamMb: null,
        tokensPerSec: null,
        lastUsedAt: null,
      }),
    });

    const offlineOllamaRoute = await ollamaFallbackRouter.resolveRoute("agent", {
      offlineMode: true,
    });
    expect(offlineOllamaRoute.source).toBe("ollama");
    expect(offlineOllamaRoute.model).toBe("qwen2.5-coder:7b");
    expect(offlineOllamaRoute.isLocal).toBe(true);
  });

  it("sets cacheRetention based on promptCacheEnabled and never exposes raw secrets in resolved routes or DSH entries", async () => {
    const rawAnthropicSecret = "sk-ant-top-secret-key-9999";
    const rawOpenAiSecret = "sk-openai-top-secret-8888";

    const secretStore = new KeychainSecretStore({
      fallback: {
        mode: "memory",
        initialSecrets: {
          "anthropic-main": rawAnthropicSecret,
          "openai-nocache": rawOpenAiSecret,
        },
      },
    });

    const router = new HybridModelRouter({
      secretStore,
      cloudProviders,
      routingConfig: {
        ...baseRoutingConfig,
        agentModel: "anthropic-main:claude-sonnet-4-20250514",
        chatModel: "openai-nocache:gpt-4.1-mini",
      },
      externalProviders: [
        {
          id: "ollama-local",
          kind: "ollama",
          scope: "local",
          baseUrl: "http://127.0.0.1:11434",
          reachable: true,
          models: ["qwen2.5-coder:7b"],
          latencyMs: 2.2,
        },
        {
          id: "ollama-lan",
          kind: "ollama",
          scope: "lan",
          baseUrl: "http://192.168.1.99:11434",
          reachable: true,
          models: ["qwen2.5-coder:32b"],
          latencyMs: 9.8,
        },
      ],
      getLocalModelStatus: () => ({
        state: "ready",
        modelId: "qwen2.5-coder-1.5b-q4",
        modelName: "Qwen2.5 Coder 1.5B",
        port: 41234,
        baseUrl: "http://127.0.0.1:41234",
        pid: 12345,
        ctxSize: 8192,
        estimatedRamMb: 1800,
        tokensPerSec: 42,
        lastUsedAt: "2026-11-29T00:00:00Z",
      }),
    });

    const cachedAgentRoute = await router.resolveRoute("agent", { offlineMode: false });
    expect(cachedAgentRoute.source).toBe("cloud");
    expect(cachedAgentRoute.cacheRetention).toBe("long");
    expect(cachedAgentRoute.api).toBe("anthropic-messages");
    expect(cachedAgentRoute.apiKeyEnv).toBe("GAOLDA_KEY_ANTHROPIC_MAIN");
    expect(JSON.stringify(cachedAgentRoute)).not.toContain(rawAnthropicSecret);

    const uncachedChatRoute = await router.resolveRoute("chat", { offlineMode: false });
    expect(uncachedChatRoute.cacheRetention).toBe("none");
    expect(JSON.stringify(uncachedChatRoute)).not.toContain(rawOpenAiSecret);

    const onlineDsh = await router.buildDshProviderRoutes({ offlineMode: false });
    const serializedOnlineEntries = JSON.stringify(onlineDsh.providersYamlEntries);
    expect(serializedOnlineEntries).not.toContain(rawAnthropicSecret);
    expect(serializedOnlineEntries).not.toContain(rawOpenAiSecret);
    expect(onlineDsh.envSecrets).toEqual({
      GAOLDA_KEY_ANTHROPIC_MAIN: rawAnthropicSecret,
      GAOLDA_KEY_OPENAI_NOCACHE: rawOpenAiSecret,
    });
    expect(onlineDsh.providersYamlEntries.some((r) => r.id === "gaolda-local")).toBe(true);
    expect(onlineDsh.providersYamlEntries.some((r) => r.id === "ollama-local")).toBe(true);
    expect(onlineDsh.providersYamlEntries.some((r) => r.id === "ollama-lan")).toBe(true);
    const anthropicEntry = onlineDsh.providersYamlEntries.find((r) => r.id === "anthropic-main");
    expect(anthropicEntry?.apiKeyEnv).toBe("GAOLDA_KEY_ANTHROPIC_MAIN");
    expect(anthropicEntry?.cacheRetention).toBe("long");

    // Offline buildDshProviderRoutes omits ALL cloud routes, non-loopback LAN routes, and secrets
    const offlineDsh = await router.buildDshProviderRoutes({ offlineMode: true });
    expect(offlineDsh.envSecrets).toEqual({});
    expect(offlineDsh.providersYamlEntries.map((r) => r.id)).toEqual([
      "gaolda-local",
      "ollama-local",
    ]);
  });

  it("computes lightweight Chat Ligero (~400 tok) vs Agent token budgets and cache savings accurately", () => {
    const router = new HybridModelRouter();

    const chatEstimate = router.estimateTurnTokens({
      mode: "chat",
      promptText: "Explain how async/await works in TypeScript cleanly in 3 bullets.",
      activeToolCount: 12,
      promptCacheEnabled: true,
    });
    expect(() => TurnTokenEstimateSchema.parse(chatEstimate)).not.toThrow();
    expect(chatEstimate.toolSchemaTokens).toBe(0);
    expect(chatEstimate.estimatedInputTokens).toBeGreaterThanOrEqual(340);
    expect(chatEstimate.estimatedInputTokens).toBeLessThanOrEqual(460);
    expect(chatEstimate.estimatedCacheSavingsPct).toBeGreaterThan(0);

    const agentEstimate = router.estimateTurnTokens({
      mode: "agent",
      promptText: "Explain how async/await works in TypeScript cleanly in 3 bullets.",
      activeToolCount: 12,
      promptCacheEnabled: true,
    });
    expect(() => TurnTokenEstimateSchema.parse(agentEstimate)).not.toThrow();
    expect(agentEstimate.systemTokens).toBeGreaterThan(chatEstimate.systemTokens * 3);
    expect(agentEstimate.toolSchemaTokens).toBeGreaterThan(2000);
    expect(agentEstimate.estimatedInputTokens).toBeGreaterThan(
      chatEstimate.estimatedInputTokens * 5,
    );
    expect(agentEstimate.estimatedCacheSavingsPct).toBeGreaterThan(0);

    const uncachedAgent = router.estimateTurnTokens({
      mode: "agent",
      promptText: "Refactor router",
      toolCount: 8,
      promptCacheEnabled: false,
    });
    expect(uncachedAgent.estimatedCacheSavingsPct).toBe(0);
    expect(uncachedAgent.toolSchemaTokens).toBeGreaterThan(1500);
  });

  it("classifies loopback vs wildcard/spoofed hostnames strictly and resolves colon-tagged Ollama models", async () => {
    expect(isLoopbackUrl("http://127.0.0.1:11434")).toBe(true);
    expect(isLoopbackUrl("http://localhost:1234")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:11434")).toBe(true);
    expect(isLoopbackUrl("http://0.0.0.0:11434")).toBe(false);
    expect(isLoopbackUrl("http://127.evil.com:11434")).toBe(false);
    expect(isLoopbackUrl("http://localhost.evil.com:11434")).toBe(false);

    const router = new HybridModelRouter({
      externalProviders: [
        {
          id: "ollama-local",
          kind: "ollama",
          scope: "local",
          baseUrl: "http://127.0.0.1:11434",
          reachable: true,
          models: ["qwen2.5-coder:1.5b", "qwen2.5-coder:7b"],
          latencyMs: 2.1,
        },
      ],
      routingConfig: {
        chatModel: null,
        agentModel: null,
        fimModel: "qwen2.5-coder:1.5b",
        contextTokenBudget: 8192,
        chatLightMode: true,
        autoUnloadMinutes: 10,
        lanHosts: [],
      },
      getLocalModelStatus: () => ({
        state: "unloaded",
        modelId: null,
        modelName: null,
        port: null,
        baseUrl: null,
        pid: null,
        ctxSize: null,
        estimatedRamMb: null,
        tokensPerSec: null,
        lastUsedAt: null,
      }),
    });

    const fimRoute = await router.resolveRoute("fim", { offlineMode: true });
    expect(fimRoute.source).toBe("ollama");
    expect(fimRoute.model).toBe("qwen2.5-coder:1.5b");

    // Rejects unsafe 0644 fallback file permissions
    if (process.platform !== "win32") {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-unsafe-vault-"));
      try {
        const unsafePath = path.join(tmpDir, "vault.json");
        fs.writeFileSync(unsafePath, JSON.stringify({ openai: "sk-leak" }), { mode: 0o644 });
        const unsafeStore = new KeychainSecretStore({
          fallback: { mode: "file", filePath: unsafePath },
        });
        await expect(unsafeStore.getSecret("openai")).rejects.toBeInstanceOf(
          KeychainUnavailableError,
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      }
    }
  });

  it("prioritizes local llama-server and reachable Ollama over cloud defaultModel when a bare model tag is shared", async () => {
    const sharedTag = "qwen2.5-coder:7b";
    const sharedCloudProviders: CloudProviderConfig[] = [
      {
        id: "openrouter-main",
        provider: "openrouter",
        displayName: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
        defaultModel: sharedTag,
        hasApiKey: true,
        keyHint: "...1234",
        promptCacheEnabled: true,
        enabled: true,
        updatedAt: "2026-11-29T00:00:00Z",
      },
    ];

    const secretStore = new KeychainSecretStore({
      fallback: {
        mode: "memory",
        initialSecrets: { "openrouter-main": "sk-or-secret" },
      },
    });

    // 1. Shared bare tag active on llama-server -> resolves to llama-server both online and offline
    const llamaRouter = new HybridModelRouter({
      secretStore,
      cloudProviders: sharedCloudProviders,
      routingConfig: {
        ...baseRoutingConfig,
        chatModel: sharedTag,
      },
      externalProviders: [],
      getLocalModelStatus: () => ({
        state: "ready",
        modelId: sharedTag,
        modelName: sharedTag,
        port: 41234,
        baseUrl: "http://127.0.0.1:41234",
        pid: 12345,
        ctxSize: 8192,
        estimatedRamMb: 2048,
        tokensPerSec: 38,
        lastUsedAt: "2026-11-29T00:00:00Z",
      }),
    });

    const llamaOnline = await llamaRouter.resolveRoute("chat", { offlineMode: false });
    expect(llamaOnline.source).toBe("llama-server");
    expect(llamaOnline.isLocal).toBe(true);

    const llamaOffline = await llamaRouter.resolveRoute("chat", { offlineMode: true });
    expect(llamaOffline.source).toBe("llama-server");
    expect(llamaOffline.isLocal).toBe(true);

    // 2. Shared bare tag on reachable loopback Ollama (llama-server unloaded) -> resolves to Ollama both online and offline
    const ollamaRouter = new HybridModelRouter({
      secretStore,
      cloudProviders: sharedCloudProviders,
      routingConfig: {
        ...baseRoutingConfig,
        chatModel: sharedTag,
      },
      externalProviders: [
        {
          id: "ollama-local",
          kind: "ollama",
          scope: "local",
          baseUrl: "http://127.0.0.1:11434",
          reachable: true,
          models: [sharedTag],
          latencyMs: 2.0,
        },
      ],
      getLocalModelStatus: () => ({
        state: "unloaded",
        modelId: null,
        modelName: null,
        port: null,
        baseUrl: null,
        pid: null,
        ctxSize: null,
        estimatedRamMb: null,
        tokensPerSec: null,
        lastUsedAt: null,
      }),
    });

    const ollamaOnline = await ollamaRouter.resolveRoute("chat", { offlineMode: false });
    expect(ollamaOnline.source).toBe("ollama");
    expect(ollamaOnline.model).toBe(sharedTag);

    const ollamaOffline = await ollamaRouter.resolveRoute("chat", { offlineMode: true });
    expect(ollamaOffline.source).toBe("ollama");
    expect(ollamaOffline.model).toBe(sharedTag);

    // 3. No local/external match -> falls back to cloud defaultModel online, and fails closed with OfflineModeError offline
    const cloudFallbackRouter = new HybridModelRouter({
      secretStore,
      cloudProviders: sharedCloudProviders,
      routingConfig: {
        ...baseRoutingConfig,
        chatModel: sharedTag,
      },
      externalProviders: [],
      getLocalModelStatus: () => ({
        state: "unloaded",
        modelId: null,
        modelName: null,
        port: null,
        baseUrl: null,
        pid: null,
        ctxSize: null,
        estimatedRamMb: null,
        tokensPerSec: null,
        lastUsedAt: null,
      }),
    });

    const cloudFallback = await cloudFallbackRouter.resolveRoute("chat", { offlineMode: false });
    expect(cloudFallback.source).toBe("cloud");
    expect(cloudFallback.providerId).toBe("openrouter-main");
    expect(cloudFallback.model).toBe(sharedTag);

    await expect(
      cloudFallbackRouter.resolveRoute("chat", { offlineMode: true }),
    ).rejects.toBeInstanceOf(OfflineModeError);
  });

  it("propagates Ollama vision capabilities (e.g. gemma4:e2b) to input: ['text', 'image'] for DSH", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "qwen2.5-coder:7b",
                size: 4_000_000_000,
                capabilities: ["completion", "tools"],
              },
              {
                name: "gemma4:e2b",
                size: 7_000_000_000,
                capabilities: ["completion", "vision", "tools"],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const discovered = await discoverExternalProviders({
      ollamaBaseUrl: "http://127.0.0.1:11434",
      lmStudioBaseUrl: "http://127.0.0.1:1234",
      fetchImpl: mockFetch,
    });
    const ollama = discovered.find((p) => p.id === "ollama-local");
    expect(ollama?.visionModels).toEqual(["gemma4:e2b"]);

    const router = new HybridModelRouter({ externalProviders: discovered });
    const dsh = await router.buildDshProviderRoutes({ offlineMode: false });
    const ollamaRoute = dsh.providersYamlEntries.find((r) => r.id === "ollama-local");
    const coder = ollamaRoute?.models.find((m) => m.id === "qwen2.5-coder:7b");
    const gemma = ollamaRoute?.models.find((m) => m.id === "gemma4:e2b");
    expect(coder?.input).toBeUndefined();
    expect(gemma?.input).toEqual(["text", "image"]);
  });
});
