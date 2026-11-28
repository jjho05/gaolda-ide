import { CatalogModelEntrySchema, HfModelResultSchema, RamEstimateSchema } from "@gaolda/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  CURATED_GGUF_CATALOG,
  DEFAULT_KV_BYTES_PER_TOKEN,
  OfflineModeError,
  estimateModelRam,
  inferQuantizationFromFilename,
  kvCacheBytes,
  searchHuggingFaceGguf,
} from "../src/index.js";

describe("estimateModelRam & kvCacheBytes (Spec §4.4)", () => {
  it("computes exact 1.15x + kvCache(ctx) math and exports DEFAULT_KV_BYTES_PER_TOKEN", () => {
    expect(DEFAULT_KV_BYTES_PER_TOKEN).toBe(131_072);
    expect(kvCacheBytes(8192)).toBe(8192 * 131_072);

    const ggufBytes = 2_000_000_003; // odd byte count exercises Math.ceil
    const ctxTokens = 8192;
    const freeRamBytes = 10_000_000_000;

    const estimate = estimateModelRam({
      ggufBytes,
      ctxTokens,
      freeRamBytes,
      profile: "eco",
    });

    const expectedKv = 8192 * DEFAULT_KV_BYTES_PER_TOKEN;
    const expectedTotal = Math.ceil(ggufBytes * 1.15 + expectedKv);

    expect(() => RamEstimateSchema.parse(estimate)).not.toThrow();
    expect(estimate.kvCacheBytes).toBe(expectedKv);
    expect(estimate.estimatedRamBytes).toBe(expectedTotal);
    expect(estimate.ratio).toBeCloseTo(expectedTotal / freeRamBytes, 8);
    expect(estimate.fit).toBe("green");
    expect(estimate.suggestedCtx).toBeNull();
    expect(estimate.requiresConfirmation).toBe(false);
  });

  it("classifies Green (<= 55%), Yellow (55-75%, suggestedCtx: 8192), and Red (> 75%, requiresConfirmation: true)", () => {
    const ctxTokens = 8192;
    const kv = kvCacheBytes(ctxTokens); // 1,073,741,824 bytes (1 GiB)
    const ggufBytes = 1_000_000_000;
    const estBytes = Math.ceil(ggufBytes * 1.15 + kv); // 2,223,741,824

    // Exact 55% boundary -> Green
    const greenExact = estimateModelRam({
      ggufBytes,
      ctxTokens,
      freeRamBytes: Math.ceil(estBytes / 0.55),
      profile: "balanced",
    });
    expect(greenExact.ratio).toBeLessThanOrEqual(0.55);
    expect(greenExact.fit).toBe("green");
    expect(greenExact.suggestedCtx).toBeNull();
    expect(greenExact.requiresConfirmation).toBe(false);

    // 65% -> Yellow with suggestedCtx capped at 8192
    const yellowMid = estimateModelRam({
      ggufBytes,
      ctxTokens: 16384,
      freeRamBytes: Math.round((ggufBytes * 1.15 + kvCacheBytes(16384)) / 0.65),
      profile: "balanced",
    });
    expect(yellowMid.fit).toBe("yellow");
    expect(yellowMid.suggestedCtx).toBe(8192);
    expect(yellowMid.requiresConfirmation).toBe(false);

    // Exact 75% boundary -> still Yellow
    const yellowExact = estimateModelRam({
      ggufBytes,
      ctxTokens,
      freeRamBytes: Math.ceil(estBytes / 0.75),
      profile: "eco",
    });
    expect(yellowExact.ratio).toBeLessThanOrEqual(0.75);
    expect(yellowExact.fit).toBe("yellow");
    expect(yellowExact.suggestedCtx).toBe(8192);
    expect(yellowExact.requiresConfirmation).toBe(false);

    // > 75% -> Red with requiresConfirmation: true
    const redOver = estimateModelRam({
      ggufBytes,
      ctxTokens: 16384,
      freeRamBytes: 3_000_000_000,
      profile: "eco",
    });
    expect(redOver.ratio).toBeGreaterThan(0.75);
    expect(redOver.fit).toBe("red");
    expect(redOver.suggestedCtx).toBe(8192);
    expect(redOver.requiresConfirmation).toBe(true);
  });

  it("handles zero freeRamBytes safely with finite ratio and Red fit", () => {
    const estimate = estimateModelRam({
      ggufBytes: 1_500_000_000,
      ctxTokens: 4096,
      freeRamBytes: 0,
      profile: "eco",
    });

    expect(() => RamEstimateSchema.parse(estimate)).not.toThrow();
    expect(Number.isFinite(estimate.ratio)).toBe(true);
    expect(estimate.ratio).toBeGreaterThan(0.75);
    expect(estimate.fit).toBe("red");
    expect(estimate.requiresConfirmation).toBe(true);
    expect(estimate.suggestedCtx).toBe(4096);
  });

  it("rejects invalid negative or non-positive RAM/context inputs", () => {
    expect(() =>
      estimateModelRam({
        ggufBytes: -10,
        ctxTokens: 4096,
        freeRamBytes: 4_000_000_000,
        profile: "eco",
      }),
    ).toThrow(RangeError);

    expect(() =>
      estimateModelRam({
        ggufBytes: 1000,
        ctxTokens: 0,
        freeRamBytes: 4_000_000_000,
        profile: "eco",
      }),
    ).toThrow(RangeError);
  });
});

describe("CURATED_GGUF_CATALOG & Hugging Face GGUF Search", () => {
  it("validates every curated catalog entry and covers eco, balanced, and performance profiles", () => {
    expect(CURATED_GGUF_CATALOG.length).toBeGreaterThanOrEqual(6);

    const ids = new Set<string>();
    const profiles = new Set<string>();
    for (const entry of CURATED_GGUF_CATALOG) {
      expect(() => CatalogModelEntrySchema.parse(entry)).not.toThrow();
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.downloadUrl.startsWith("https://huggingface.co/")).toBe(true);
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
      profiles.add(entry.minProfile);
    }

    expect(profiles).toEqual(new Set(["eco", "balanced", "performance"]));
    const fimEco = CURATED_GGUF_CATALOG.find(
      (m) => m.minProfile === "eco" && m.supportsFim && m.parameterLabel === "1.5B",
    );
    expect(fimEco).toBeDefined();
  });

  it("infers GGUF quantization strings cleanly from filenames", () => {
    expect(inferQuantizationFromFilename("qwen2.5-coder-1.5b-instruct-q4_k_m.gguf")).toBe("Q4_K_M");
    expect(inferQuantizationFromFilename("Model-Q5_K_M.gguf")).toBe("Q5_K_M");
    expect(inferQuantizationFromFilename("DeepSeek-Coder-V2-Lite-IQ4_XS.gguf")).toBe("IQ4_XS");
    expect(inferQuantizationFromFilename("model.q8_0.gguf")).toBe("Q8_0");
    expect(inferQuantizationFromFilename("model-f16.gguf")).toBe("F16");
    expect(inferQuantizationFromFilename("custom-weights.gguf")).toBe("UNKNOWN");
  });

  it("rejects immediately with OfflineModeError before invoking fetchImpl when offlineMode is true", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      searchHuggingFaceGguf("qwen2.5-coder", {
        offlineMode: true,
        fetchImpl: fetchMock,
      }),
    ).rejects.toBeInstanceOf(OfflineModeError);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries HF GGUF API, filters .gguf siblings, infers quantization, and validates HfModelResult[]", async () => {
    const mockApiPayload = [
      {
        id: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
        downloads: 54321,
        likes: 210,
        siblings: [
          { rfilename: "README.md", size: 4200 },
          {
            rfilename: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
            size: 0,
            lfs: { size: 2_104_836_096, sha256: "a".repeat(64) },
          },
          {
            rfilename: "qwen2.5-coder-3b-instruct-q8_0.gguf",
            size: 3_250_000_000,
          },
        ],
      },
      {
        id: "bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF",
        downloads: 12000,
        likes: 95,
        siblings: [
          {
            rfilename: "quants/DeepSeek-Coder-V2-Lite-Instruct-Q5_K_M.gguf",
          },
        ],
      },
    ];

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      expect(url.origin).toBe("https://huggingface.co");
      expect(url.pathname).toBe("/api/models");
      expect(url.searchParams.get("search")).toBe("qwen coder");
      expect(url.searchParams.get("filter")).toBe("gguf");
      expect(url.searchParams.get("full")).toBe("true");
      expect(url.searchParams.get("limit")).toBe("5");
      return new Response(JSON.stringify(mockApiPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const results = await searchHuggingFaceGguf("qwen coder", {
      offlineMode: false,
      limit: 5,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(3);
    for (const item of results) {
      expect(() => HfModelResultSchema.parse(item)).not.toThrow();
    }

    expect(results[0]).toEqual({
      repoId: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
      modelName: "Qwen2.5-Coder-3B-Instruct-GGUF",
      fileName: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      sizeBytes: 2_104_836_096,
      downloadUrl:
        "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      downloads: 54321,
      likes: 210,
    });
    expect(results[1]?.quantization).toBe("Q8_0");
    expect(results[1]?.sizeBytes).toBe(3_250_000_000);
    expect(results[2]?.quantization).toBe("Q5_K_M");
    expect(results[2]?.sizeBytes).toBe(0);
    expect(results[2]?.downloadUrl).toBe(
      "https://huggingface.co/bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF/resolve/main/quants/DeepSeek-Coder-V2-Lite-Instruct-Q5_K_M.gguf",
    );
  });

  it("throws a descriptive error when Hugging Face API returns HTTP failure", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response("Service Unavailable", { status: 503 });
    });

    await expect(
      searchHuggingFaceGguf("qwen", {
        offlineMode: false,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/503/);
  });
});
