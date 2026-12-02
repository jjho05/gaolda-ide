import { describe, expect, it } from "vitest";
import {
  ActiveLocalModelStateSchema,
  ActiveLocalModelStatusSchema,
  BusMessageSchema,
  CatalogModelEntrySchema,
  CliAvailabilitySchema,
  CliHarnessProfileSchema,
  CliSessionSchema,
  CliTurnCardSchema,
  CloudProviderConfigSchema,
  CloudProviderKindSchema,
  CloudProviderSaveParamsSchema,
  ComposerPlanSchema,
  DaemonDiscoverySchema,
  DaemonStatusSchema,
  DownloadProgressEventSchema,
  DownloadStateSchema,
  DownloadTargetSchema,
  ExternalProviderDiscoverySchema,
  ExternalProviderKindSchema,
  ExternalProviderScopeSchema,
  FimRequestSchema,
  FimResponseSchema,
  GpuBackendSchema,
  HardwareSnapshotSchema,
  HfModelResultSchema,
  IdeHostStatusSchema,
  IdeModeSchema,
  InlineEditProposalSchema,
  InstalledVsixSchema,
  JsonRpcErrorSchema,
  JsonRpcRequestSchema,
  JsonRpcSuccessSchema,
  LlamaRuntimeStatusSchema,
  LocalModelEntrySchema,
  LocalModelSourceSchema,
  LocaleSchema,
  McpServerConfigSchema,
  McpServerInputSchema,
  ModelRoutingConfigPatchSchema,
  ModelRoutingConfigSchema,
  ProjectSchema,
  RPC_METHODS,
  RamEstimateSchema,
  RamFitStatusSchema,
  ResourceProfileSchema,
  RpcMethodSchema,
  SafeTaskIdSchema,
  SkillEntrySchema,
  StartupModeSchema,
  ThemeSchema,
  TrustGrantStateSchema,
  TurnTokenEstimateSchema,
  UiPreferencesPatchSchema,
  UiPreferencesSchema,
  WorktreeEntrySchema,
  deriveProjectId,
  normalizeRepoPath,
} from "../src/index.js";

const VALID_TOKEN_64_HEX = "a".repeat(64);
const SHORT_32_CHAR_TOKEN = "b".repeat(32);

describe("contracts: cross-OS path normalization & projectId", () => {
  it("normalizes Windows backslashes, trailing slashes, spaces, and accents deterministically", () => {
    const a = normalizeRepoPath("C:\\Users\\José\\Mi Proyecto\\");
    const b = normalizeRepoPath("C:/Users/José/Mi Proyecto");
    expect(a).toBe("C:/Users/José/Mi Proyecto");
    expect(deriveProjectId(a)).toBe(deriveProjectId(b));
    expect(deriveProjectId(a)).toMatch(/^[a-f0-9]{16}$/);
  });

  it("NFC-normalizes decomposed Unicode accents so NFD and NFC yield identical IDs", () => {
    const nfd = normalizeRepoPath("/Users/Jose\u0301/Proyecto/");
    const nfc = normalizeRepoPath("/Users/Jos\u00e9/Proyecto");
    expect(nfd).toBe(nfc);
    expect(deriveProjectId(nfd)).toBe(deriveProjectId(nfc));
  });

  it("collapses duplicate non-UNC slashes while preserving root '/', drive root 'C:/', and UNC '//server/share'", () => {
    expect(normalizeRepoPath("///")).toBe("/");
    expect(normalizeRepoPath("/")).toBe("/");
    expect(normalizeRepoPath("C:\\\\")).toBe("C:/");
    expect(normalizeRepoPath("C:///Users//dev///repo//")).toBe("C:/Users/dev/repo");
    expect(normalizeRepoPath("\\\\server\\share\\folder\\\\")).toBe("//server/share/folder");
  });

  it("collapses '.' and '..' segments across POSIX, Windows drive, UNC, and relative paths while preserving roots and NFC accents", () => {
    expect(normalizeRepoPath("/tmp/a/../b")).toBe("/tmp/b");
    expect(normalizeRepoPath("/tmp/./a/b/../")).toBe("/tmp/a");
    expect(normalizeRepoPath("/tmp/..")).toBe("/");
    expect(normalizeRepoPath("/../../tmp")).toBe("/tmp");

    expect(normalizeRepoPath("C:/Users/José/../Proyecto")).toBe("C:/Users/Proyecto");
    expect(normalizeRepoPath("C:\\Users\\Jose\u0301\\..\\Proyecto\\")).toBe("C:/Users/Proyecto");
    expect(normalizeRepoPath("C:\\Users\\Jose\u0301\\.\\Proyecto\\")).toBe(
      "C:/Users/Jos\u00e9/Proyecto",
    );
    expect(normalizeRepoPath("C:/../..")).toBe("C:/");

    expect(normalizeRepoPath("//server/share/a/../b")).toBe("//server/share/b");
    expect(normalizeRepoPath("\\\\server\\share\\.\\a\\..\\")).toBe("//server/share");
    expect(normalizeRepoPath("//server/share/../../x")).toBe("//server/share/x");

    expect(normalizeRepoPath("a/./b/../c")).toBe("a/c");
    expect(deriveProjectId(normalizeRepoPath("/tmp/a/../b"))).toBe(
      deriveProjectId(normalizeRepoPath("/tmp/b")),
    );
  });

  it("validates ProjectSchema with deterministic 16-hex id", () => {
    const path = normalizeRepoPath("/tmp/gaolda-repo/");
    const id = deriveProjectId(path);
    const project = ProjectSchema.parse({
      id,
      name: "gaolda-repo",
      path,
    });
    expect(project.id).toBe(id);
    expect(project.lastOpenedAt).toBeNull();
  });
});

describe("contracts: daemon discovery, status & IDE host status", () => {
  it("rejects short and 32-char tokens (<64 chars) on DaemonDiscoverySchema", () => {
    expect(() =>
      DaemonDiscoverySchema.parse({
        pid: 1234,
        host: "127.0.0.1",
        port: 44123,
        token: "short",
        startedAt: "2026-11-27T00:00:00Z",
        protocolVersion: "1.0",
      }),
    ).toThrow();

    expect(() =>
      DaemonDiscoverySchema.parse({
        pid: 1234,
        host: "127.0.0.1",
        port: 44123,
        token: SHORT_32_CHAR_TOKEN,
        startedAt: "2026-11-27T00:00:00Z",
        protocolVersion: "1.0",
      }),
    ).toThrow();
  });

  it("accepts a 64-hex token on DaemonDiscoverySchema", () => {
    const discovery = DaemonDiscoverySchema.parse({
      pid: 1234,
      host: "127.0.0.1",
      port: 44123,
      token: VALID_TOKEN_64_HEX,
      startedAt: "2026-11-27T00:00:00Z",
      protocolVersion: "1.0",
    });
    expect(discovery.token).toHaveLength(64);
    expect(discovery.port).toBe(44123);
  });

  it("validates IdeHostStatusSchema with default null workspacePath and pid", () => {
    const hibernated = IdeHostStatusSchema.parse({
      state: "hibernated",
      url: null,
    });
    expect(hibernated).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });

    const ready = IdeHostStatusSchema.parse({
      state: "ready",
      url: "http://127.0.0.1:45123",
      workspacePath: "/Users/dev/repo",
      pid: 9876,
    });
    expect(ready.state).toBe("ready");
    expect(ready.pid).toBe(9876);
  });

  it("validates IdeModeSchema and DaemonStatusSchema", () => {
    expect(IdeModeSchema.parse("app")).toBe("app");
    expect(IdeModeSchema.parse("ide")).toBe("ide");
    expect(IdeModeSchema.parse("model-hub")).toBe("model-hub");
    expect(() => IdeModeSchema.parse("unknown")).toThrow();

    const status = DaemonStatusSchema.parse({
      pid: 1234,
      startedAt: "2026-11-27T00:00:00Z",
      protocolVersion: "1.0",
      activeProfile: "eco",
      ideHost: {
        state: "booting",
        url: null,
      },
    });
    expect(status.mode).toBe("app");
    expect(status.ideHost?.workspacePath).toBeNull();
  });
});

describe("contracts: hardware & JSON-RPC 2.0", () => {
  it("validates HardwareSnapshot eco/balanced/performance profiles and GPU backends", () => {
    for (const profile of ["eco", "balanced", "performance"] as const) {
      expect(ResourceProfileSchema.parse(profile)).toBe(profile);
    }
    for (const gpu of ["metal", "cuda", "vulkan", "cpu"] as const) {
      expect(GpuBackendSchema.parse(gpu)).toBe(gpu);
    }

    const hw = HardwareSnapshotSchema.parse({
      totalRamMb: 8192,
      freeRamMb: 4200,
      cpuCores: 8,
      gpuBackend: "metal",
      recommendedProfile: "eco",
      activeProfile: "eco",
      ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
    });
    expect(hw.recommendedProfile).toBe("eco");
  });

  it("validates JSON-RPC 2.0 requests, methods, successes, and errors", () => {
    const methods = [
      "daemon.status",
      "daemon.shutdown",
      "hardware.snapshot",
      "hardware.setProfile",
      "projects.list",
      "projects.register",
      "projects.remove",
      "ide.status",
      "ide.ensure",
      "ide.hibernate",
      "settings.get",
      "settings.set",
    ] as const;

    for (const method of methods) {
      expect(RpcMethodSchema.parse(method)).toBe(method);
      const req = JsonRpcRequestSchema.parse({
        jsonrpc: "2.0",
        id: "1",
        method,
        params: {},
      });
      expect(req.method).toBe(method);
    }

    expect(() =>
      JsonRpcRequestSchema.parse({
        jsonrpc: "2.0",
        id: "1",
        method: "unknown.method",
        params: {},
      }),
    ).toThrow();

    const ok = JsonRpcSuccessSchema.parse({
      jsonrpc: "2.0",
      id: 42,
      result: { ok: true },
    });
    expect(ok.id).toBe(42);

    const err = JsonRpcErrorSchema.parse({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32601, message: "Method not found" },
    });
    expect(err.error.code).toBe(-32601);
  });
});

describe("contracts: UI preferences, locale, theme & startupMode (Paso 0.1)", () => {
  it("applies default UI preferences when parsed from an empty object", () => {
    expect(UiPreferencesSchema.parse({})).toEqual({
      locale: "es",
      theme: "gaolda-dark",
      startupMode: "ide",
      offlineMode: false,
      onboardingCompleted: false,
    });
  });

  it("validates LocaleSchema, ThemeSchema, StartupModeSchema, and partial patches", () => {
    expect(LocaleSchema.parse("es")).toBe("es");
    expect(LocaleSchema.parse("en")).toBe("en");
    expect(ThemeSchema.parse("gaolda-dark")).toBe("gaolda-dark");
    expect(ThemeSchema.parse("gaolda-light")).toBe("gaolda-light");
    expect(StartupModeSchema.parse("ide")).toBe("ide");
    expect(StartupModeSchema.parse("app")).toBe("app");

    expect(
      UiPreferencesSchema.parse({
        locale: "en",
        theme: "gaolda-light",
        startupMode: "app",
        offlineMode: true,
      }),
    ).toEqual({
      locale: "en",
      theme: "gaolda-light",
      startupMode: "app",
      offlineMode: true,
      onboardingCompleted: false,
    });

    expect(UiPreferencesPatchSchema.parse({ locale: "en" })).toEqual({ locale: "en" });
    expect(UiPreferencesPatchSchema.parse({ theme: "gaolda-light", offlineMode: true })).toEqual({
      theme: "gaolda-light",
      offlineMode: true,
    });
    expect(UiPreferencesPatchSchema.parse({})).toEqual({});
  });

  it("rejects invalid locale, theme, startupMode, types, and unknown keys", () => {
    expect(LocaleSchema.safeParse("fr").success).toBe(false);
    expect(ThemeSchema.safeParse("monokai").success).toBe(false);
    expect(StartupModeSchema.safeParse("model-hub").success).toBe(false);
    expect(UiPreferencesSchema.safeParse({ locale: "de" }).success).toBe(false);
    expect(UiPreferencesSchema.safeParse({ theme: "dark" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ locale: "pt" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ theme: "Gaolda Dark" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ offlineMode: "true" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ unknownKey: "x" }).success).toBe(false);
  });
});

describe("contracts: Milestone 2 Model Hub schemas & RPC methods", () => {
  it("validates RamFitStatusSchema and RamEstimateSchema and rejects invalid values", () => {
    for (const fit of ["green", "yellow", "red"] as const) {
      expect(RamFitStatusSchema.parse(fit)).toBe(fit);
    }
    expect(RamFitStatusSchema.safeParse("amber").success).toBe(false);

    const green = RamEstimateSchema.parse({
      ggufBytes: 2_000_000_000,
      ctxTokens: 8192,
      kvCacheBytes: 268_435_456,
      estimatedRamBytes: 2_568_435_456,
      estimatedRamMb: 2449,
      freeRamBytes: 6_000_000_000,
      freeRamMb: 5722,
      ratio: 0.428,
      fit: "green",
      suggestedCtx: null,
      requiresConfirmation: false,
    });
    expect(green.fit).toBe("green");
    expect(green.suggestedCtx).toBeNull();

    const red = RamEstimateSchema.parse({
      ggufBytes: 5_000_000_000,
      ctxTokens: 16384,
      kvCacheBytes: 536_870_912,
      estimatedRamBytes: 6_286_870_912,
      estimatedRamMb: 5996,
      freeRamBytes: 6_000_000_000,
      freeRamMb: 5722,
      ratio: 1.048,
      fit: "red",
      suggestedCtx: 8192,
      requiresConfirmation: true,
    });
    expect(red.requiresConfirmation).toBe(true);
    expect(red.suggestedCtx).toBe(8192);

    expect(
      RamEstimateSchema.safeParse({
        ...green,
        ggufBytes: -1,
      }).success,
    ).toBe(false);
    expect(
      RamEstimateSchema.safeParse({
        ...green,
        ctxTokens: 0,
      }).success,
    ).toBe(false);
    expect(
      RamEstimateSchema.safeParse({
        ...green,
        suggestedCtx: 0,
      }).success,
    ).toBe(false);
    expect(
      RamEstimateSchema.safeParse({
        ...green,
        ratio: -0.1,
      }).success,
    ).toBe(false);
  });

  it("validates LocalModelEntrySchema, CatalogModelEntrySchema, and HfModelResultSchema", () => {
    for (const source of ["catalog", "huggingface", "usb"] as const) {
      expect(LocalModelSourceSchema.parse(source)).toBe(source);
    }
    expect(LocalModelSourceSchema.safeParse("s3").success).toBe(false);

    const usbModel = LocalModelEntrySchema.parse({
      id: "model-qwen-3b",
      name: "Qwen 2.5 Coder 3B",
      repoId: null,
      fileName: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      sizeBytes: 2_100_000_000,
      sha256: "a".repeat(64),
      localPath: "/Users/dev/.gaolda/models/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      source: "usb",
      createdAt: "2026-11-28T19:00:00Z",
    });
    expect(usbModel.repoId).toBeNull();
    expect(usbModel.source).toBe("usb");

    expect(
      LocalModelEntrySchema.safeParse({
        ...usbModel,
        sizeBytes: 0,
      }).success,
    ).toBe(false);
    expect(
      LocalModelEntrySchema.safeParse({
        ...usbModel,
        sha256: "",
      }).success,
    ).toBe(false);

    const catalogEntry = CatalogModelEntrySchema.parse({
      id: "qwen2.5-coder-3b-q4",
      name: "Qwen 2.5 Coder 3B",
      repoId: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
      fileName: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "3B",
      sizeBytes: 2_100_000_000,
      sha256: "b".repeat(64),
      downloadUrl:
        "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      minProfile: "eco",
      defaultCtx: 8192,
      supportsFim: true,
      description: "Fast local coding model",
    });
    expect(catalogEntry.supportsFim).toBe(true);
    expect(
      CatalogModelEntrySchema.safeParse({
        ...catalogEntry,
        downloadUrl: "not-a-url",
      }).success,
    ).toBe(false);

    const hfResult = HfModelResultSchema.parse({
      repoId: "bartowski/Llama-3.2-3B-Instruct-GGUF",
      modelName: "Llama-3.2-3B-Instruct-GGUF",
      fileName: "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
      quantization: "Q4_K_M",
      sizeBytes: 2_019_377_440,
      downloadUrl:
        "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf",
      downloads: 12000,
      likes: 340,
    });
    expect(hfResult.downloads).toBe(12000);
  });

  it("validates LlamaRuntimeStatusSchema, ActiveLocalModelStatusSchema, and DownloadProgressEventSchema", () => {
    const runtime = LlamaRuntimeStatusSchema.parse({
      installed: true,
      binaryPath: "/Users/dev/.gaolda/runtimes/llama-server",
      backend: "metal",
      version: "b4500",
      sha256: "c".repeat(64),
    });
    expect(runtime.installed).toBe(true);

    for (const state of ["unloaded", "loading", "ready", "unloading"] as const) {
      expect(ActiveLocalModelStateSchema.parse(state)).toBe(state);
    }

    const activeReady = ActiveLocalModelStatusSchema.parse({
      state: "ready",
      modelId: "model-qwen-3b",
      modelName: "Qwen 2.5 Coder 3B",
      port: 49210,
      baseUrl: "http://127.0.0.1:49210",
      pid: 4242,
      ctxSize: 8192,
      estimatedRamMb: 2449,
      tokensPerSec: 42.5,
      lastUsedAt: "2026-11-28T19:05:00Z",
    });
    expect(activeReady.port).toBe(49210);
    expect(
      ActiveLocalModelStatusSchema.safeParse({
        ...activeReady,
        port: 70000,
      }).success,
    ).toBe(false);

    expect(DownloadTargetSchema.parse("model")).toBe("model");
    expect(DownloadTargetSchema.parse("runtime")).toBe("runtime");
    for (const st of ["downloading", "verifying", "completed", "failed", "cancelled"] as const) {
      expect(DownloadStateSchema.parse(st)).toBe(st);
    }

    const progress = DownloadProgressEventSchema.parse({
      downloadId: "dl-1",
      target: "model",
      fileName: "qwen.gguf",
      receivedBytes: 512,
      totalBytes: 1024,
      percent: 50,
      state: "downloading",
      error: null,
    });
    expect(progress.percent).toBe(50);
    expect(
      DownloadProgressEventSchema.safeParse({
        ...progress,
        percent: 101,
      }).success,
    ).toBe(false);
  });

  it("validates ExternalProviderDiscoverySchema and rejects raw apiKey on CloudProviderConfigSchema", () => {
    expect(ExternalProviderKindSchema.parse("ollama")).toBe("ollama");
    expect(ExternalProviderKindSchema.parse("lmstudio")).toBe("lmstudio");
    expect(ExternalProviderScopeSchema.parse("local")).toBe("local");
    expect(ExternalProviderScopeSchema.parse("lan")).toBe("lan");

    const discovered = ExternalProviderDiscoverySchema.parse({
      id: "ollama-local",
      kind: "ollama",
      scope: "local",
      baseUrl: "http://127.0.0.1:11434",
      reachable: true,
      models: ["qwen2.5-coder:7b"],
      latencyMs: 4.2,
    });
    expect(discovered.reachable).toBe(true);

    for (const kind of [
      "anthropic",
      "openai",
      "deepseek",
      "gemini",
      "openrouter",
      "custom",
    ] as const) {
      expect(CloudProviderKindSchema.parse(kind)).toBe(kind);
    }

    const providerCfg = CloudProviderConfigSchema.parse({
      id: "anthropic-main",
      provider: "anthropic",
      displayName: "Anthropic",
      baseUrl: "https://api.anthropic.com",
      defaultModel: "claude-sonnet-4-20250514",
      hasApiKey: true,
      keyHint: "sk-ant-...99aa",
      promptCacheEnabled: true,
      enabled: true,
      updatedAt: "2026-11-28T19:10:00Z",
    });
    expect(providerCfg.hasApiKey).toBe(true);

    // Must explicitly reject raw apiKey or unknown fields via .strict()
    expect(
      CloudProviderConfigSchema.safeParse({
        ...providerCfg,
        apiKey: "sk-ant-raw-secret-must-never-appear",
      }).success,
    ).toBe(false);
    expect(
      CloudProviderConfigSchema.safeParse({
        ...providerCfg,
        secret: "nope",
      }).success,
    ).toBe(false);

    const saveParams = CloudProviderSaveParamsSchema.parse({
      id: "deepseek-main",
      provider: "deepseek",
      displayName: "DeepSeek",
      baseUrl: "https://api.deepseek.com",
      defaultModel: "deepseek-chat",
      apiKey: "sk-ds-secret",
    });
    expect(saveParams.promptCacheEnabled).toBe(true);
    expect(saveParams.enabled).toBe(true);
    expect(
      CloudProviderSaveParamsSchema.safeParse({
        ...saveParams,
        apiKey: "",
      }).success,
    ).toBe(false);
  });

  it("validates ModelRoutingConfigSchema, ModelRoutingConfigPatchSchema, and TurnTokenEstimateSchema", () => {
    expect(ModelRoutingConfigSchema.parse({})).toEqual({
      chatModel: null,
      agentModel: null,
      fimModel: null,
      contextTokenBudget: 8192,
      chatLightMode: true,
      autoUnloadMinutes: 10,
      lanHosts: [],
    });

    expect(
      ModelRoutingConfigSchema.safeParse({
        contextTokenBudget: 512,
      }).success,
    ).toBe(false);
    expect(
      ModelRoutingConfigSchema.safeParse({
        autoUnloadMinutes: 1441,
      }).success,
    ).toBe(false);

    expect(
      ModelRoutingConfigPatchSchema.parse({
        chatModel: "local/qwen2.5-coder-3b",
        autoUnloadMinutes: 5,
      }),
    ).toEqual({
      chatModel: "local/qwen2.5-coder-3b",
      autoUnloadMinutes: 5,
    });
    expect(ModelRoutingConfigPatchSchema.parse({})).toEqual({});
    expect(ModelRoutingConfigPatchSchema.safeParse({ unknownField: 123 }).success).toBe(false);

    const tokenEst = TurnTokenEstimateSchema.parse({
      mode: "chat",
      systemTokens: 180,
      toolSchemaTokens: 0,
      promptTokens: 220,
      estimatedInputTokens: 400,
      promptCacheEnabled: true,
      estimatedCacheSavingsPct: 75,
    });
    expect(tokenEst.estimatedInputTokens).toBe(400);
    expect(
      TurnTokenEstimateSchema.safeParse({
        ...tokenEst,
        estimatedCacheSavingsPct: 120,
      }).success,
    ).toBe(false);
  });

  it("registers all Milestone 2 Model Hub, Provider, and Router RPC_METHODS", () => {
    const expectedM2Methods = [
      "models.catalog",
      "models.searchHf",
      "models.list",
      "models.estimateRam",
      "models.download",
      "models.cancelDownload",
      "models.importLocal",
      "models.remove",
      "models.runtimeStatus",
      "models.installRuntime",
      "models.importRuntime",
      "models.load",
      "models.unload",
      "models.activeStatus",
      "providers.discover",
      "providers.list",
      "providers.save",
      "providers.deleteKey",
      "providers.test",
      "router.getConfig",
      "router.setConfig",
      "router.estimateTurnTokens",
    ] as const;

    for (const method of expectedM2Methods) {
      expect(RPC_METHODS).toContain(method);
      expect(RpcMethodSchema.parse(method)).toBe(method);
      const req = JsonRpcRequestSchema.parse({
        jsonrpc: "2.0",
        id: `req-${method}`,
        method,
        params: {},
      });
      expect(req.method).toBe(method);
    }
  });
});

describe("contracts: Milestone 3 Trust, Worktrees, MCP, Skills, 5 CLIs & Cursor Layer", () => {
  it("rejects path traversal and shell metacharacters in SafeTaskIdSchema", () => {
    expect(SafeTaskIdSchema.parse("task-auth_01.fix")).toBe("task-auth_01.fix");
    expect(SafeTaskIdSchema.safeParse("../escape").success).toBe(false);
    expect(SafeTaskIdSchema.safeParse("a/b").success).toBe(false);
    expect(SafeTaskIdSchema.safeParse("a;rm -rf").success).toBe(false);
    expect(SafeTaskIdSchema.safeParse("..").success).toBe(false);
  });

  it("validates TrustGrant, Worktree, MCP, Skill, CLI, Bus, Cursor, and VSIX schemas", () => {
    const hash = "a".repeat(64);
    const now = "2026-12-01T15:00:00.000Z";

    expect(
      TrustGrantStateSchema.parse({
        projectId: "proj-1",
        status: "trusted",
        currentHash: hash,
        approvedHash: hash,
        approvedAt: now,
        artifacts: [{ path: ".mcp.json", kind: "mcp", sha256: hash }],
      }).status,
    ).toBe("trusted");

    expect(
      WorktreeEntrySchema.parse({
        id: "wt-1",
        projectId: "proj-1",
        taskId: "fix-login",
        branch: "gaolda/fix-login",
        baseBranch: "main",
        path: "/repo/.gaolda/worktrees/fix-login",
        status: "active",
        promotedToIde: false,
        createdAt: now,
        updatedAt: now,
      }).branch,
    ).toBe("gaolda/fix-login");

    expect(
      McpServerInputSchema.safeParse({
        name: "bad-stdio",
        transport: "stdio",
      }).success,
    ).toBe(false);
    expect(
      McpServerInputSchema.safeParse({
        name: "bad-http",
        transport: "http",
      }).success,
    ).toBe(false);
    expect(
      McpServerConfigSchema.parse({
        id: "mcp-fs",
        projectId: "proj-1",
        name: "filesystem",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem"],
        url: null,
        envKeys: ["MCP_ROOT"],
        enabled: true,
        source: "claude",
        createdAt: now,
        updatedAt: now,
      }).envKeys,
    ).toEqual(["MCP_ROOT"]);

    expect(
      SkillEntrySchema.parse({
        id: "repo:tdd",
        name: "tdd",
        description: "Test-driven workflow",
        path: "/repo/.gaolda/skills/tdd/SKILL.md",
        scope: "repo",
        triggers: ["test"],
        hasScripts: false,
        trusted: true,
        bodyPreview: "Write failing tests first.",
      }).name,
    ).toBe("tdd");

    expect(
      CliHarnessProfileSchema.parse({
        id: "claude",
        kind: "claude",
        displayName: "Claude Code",
        command: "claude",
        structuredArgs: ["--output-format", "stream-json"],
        promptArgFlag: "-p",
        resumeArgFlag: "--resume",
      }).protocol,
    ).toBe("ndjson");

    expect(
      CliAvailabilitySchema.parse({
        id: "codex",
        kind: "codex",
        displayName: "Codex CLI",
        command: "codex",
        installed: false,
        resolvedPath: null,
        supportsStructured: true,
        supportsResume: true,
        source: "builtin",
      }).kind,
    ).toBe("codex");

    expect(
      CliSessionSchema.parse({
        id: "sess-1",
        projectId: "proj-1",
        worktreeId: "wt-1",
        cliId: "claude",
        kind: "claude",
        mode: "structured",
        status: "running",
        cwd: "/repo/.gaolda/worktrees/fix-login",
        startedAt: now,
      }).mode,
    ).toBe("structured");

    expect(
      CliTurnCardSchema.parse({
        id: "turn-1",
        sessionId: "sess-1",
        index: 0,
        kind: "assistant",
        title: "Assistant",
        content: "Done.",
        timestamp: now,
      }).kind,
    ).toBe("assistant");

    expect(
      BusMessageSchema.parse({
        id: "msg-1",
        projectId: "proj-1",
        sender: "claude",
        topic: "task.done",
        payload: { ok: true },
        timestamp: now,
      }).topic,
    ).toBe("task.done");

    expect(
      FimRequestSchema.parse({
        documentId: "doc-1",
        filePath: "src/index.ts",
        prefix: "const x = ",
      }).debounceMs,
    ).toBe(180);

    expect(
      FimResponseSchema.parse({
        documentId: "doc-1",
        completion: "42;",
        cached: false,
        routeKind: "local-infill",
        modelId: "qwen-1.5b",
        latencyMs: 32,
      }).completion,
    ).toBe("42;");

    expect(
      InlineEditProposalSchema.parse({
        id: "ie-1",
        filePath: "src/index.ts",
        baseHash: hash,
        instruction: "Rename x to count",
        startLine: 1,
        endLine: 3,
        hunks: [
          {
            id: "h1",
            startLine: 1,
            endLine: 1,
            originalLines: ["const x = 1;"],
            proposedLines: ["const count = 1;"],
            status: "pending",
          },
        ],
        modelUsed: "qwen-3b",
        createdAt: now,
      }).hunks,
    ).toHaveLength(1);

    expect(
      ComposerPlanSchema.parse({
        id: "cmp-1",
        projectId: "proj-1",
        prompt: "Update @file:src/index.ts",
        summary: "Updated constant",
        contextItems: [],
        changes: [],
        modelUsed: "qwen-3b",
        createdAt: now,
      }).id,
    ).toBe("cmp-1");

    expect(
      InstalledVsixSchema.parse({
        id: "acme.demo",
        publisher: "acme",
        name: "demo",
        version: "1.0.0",
        displayName: "Acme Demo",
        installPath: "/home/.gaolda/plugins/acme.demo-1.0.0",
        sha256: hash,
        installedAt: now,
      }).id,
    ).toBe("acme.demo");

    expect(
      IdeHostStatusSchema.parse({
        state: "ready",
        url: "http://127.0.0.1:4100",
        workspacePath: "/repo/.gaolda/worktrees/fix-login",
        pid: 1234,
        activeWorktreeId: "wt-1",
        activeWorktreeBranch: "gaolda/fix-login",
      }).activeWorktreeBranch,
    ).toBe("gaolda/fix-login");
  });

  it("registers all Milestone 3 RPC_METHODS", () => {
    const expectedM3 = [
      "trust.status",
      "trust.grant",
      "trust.revoke",
      "worktrees.list",
      "worktrees.create",
      "worktrees.diff",
      "worktrees.runTests",
      "worktrees.merge",
      "worktrees.discard",
      "worktrees.promoteToIde",
      "mcp.list",
      "mcp.save",
      "mcp.remove",
      "mcp.importConfigs",
      "mcp.listTools",
      "skills.list",
      "clis.discover",
      "clis.sessions",
      "clis.start",
      "clis.sendInput",
      "clis.resize",
      "clis.stop",
      "clis.logs",
      "bus.publish",
      "bus.list",
      "cursor.fim",
      "cursor.resolveContext",
      "cursor.inlineEdit",
      "cursor.applyInlineEdit",
      "cursor.composer",
      "cursor.applyComposerChange",
      "extensions.listVsix",
      "extensions.installVsix",
      "extensions.removeVsix",
    ] as const;

    for (const method of expectedM3) {
      expect(RPC_METHODS).toContain(method);
      expect(RpcMethodSchema.parse(method)).toBe(method);
    }
  });

  it("registers all Milestone 4 Dual Spec Graph & Browser Preview RPC_METHODS", () => {
    const expectedM4 = [
      "specs.load",
      "specs.create",
      "specs.updateNode",
      "specs.setMode",
      "specs.dispatchReady",
      "browser.discover",
      "browser.status",
      "browser.launch",
      "browser.navigate",
      "browser.screenshot",
      "browser.console",
      "browser.network",
      "browser.domSnapshot",
      "browser.detectPorts",
      "browser.stop",
    ] as const;

    for (const method of expectedM4) {
      expect(RPC_METHODS).toContain(method);
      expect(RpcMethodSchema.parse(method)).toBe(method);
    }
  });
});
