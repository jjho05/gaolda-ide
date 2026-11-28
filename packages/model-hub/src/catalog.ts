import {
  type CatalogModelEntry,
  CatalogModelEntrySchema,
  type HfModelResult,
  HfModelResultSchema,
} from "@gaolda/contracts";
import { OfflineModeError } from "./errors.js";

const HF_API_MODELS_URL = "https://huggingface.co/api/models";
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;

const QUANTIZATION_PATTERN =
  /(?:^|[-_.])((?:I?Q[1-8](?:_[KMNSXL01]{1,3})*|TQ[12]_[0K]|B?F(?:16|32)|FP(?:16|32)|MXFP4))(?=$|[-_.])/i;

/**
 * Curated offline-friendly open-weight coding GGUF catalog spanning Eco, Balanced,
 * and Performance hardware profiles with verified SHA-256 checksums.
 */
export const CURATED_GGUF_CATALOG: readonly CatalogModelEntry[] = Object.freeze(
  [
    {
      id: "qwen2.5-coder-1.5b-instruct-q4_k_m",
      name: "Qwen2.5-Coder 1.5B Instruct (Q4_K_M)",
      repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
      fileName: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "1.5B",
      sizeBytes: 1_120_000_000,
      sha256: "cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046",
      downloadUrl:
        "https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
      minProfile: "eco" as const,
      defaultCtx: 8192,
      supportsFim: true,
      description:
        "Ultra-light Apache-2.0 coding and Tab FIM autocomplete model sized for 8 GB Eco laptops.",
    },
    {
      id: "qwen2.5-coder-3b-instruct-q4_k_m",
      name: "Qwen2.5-Coder 3B Instruct (Q4_K_M)",
      repoId: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
      fileName: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "3B",
      sizeBytes: 2_100_000_000,
      sha256: "724fb256bec1ff062b2f65e4569e871ad2e95ab2a3989723d1769c54294730b7",
      downloadUrl:
        "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      minProfile: "eco" as const,
      defaultCtx: 8192,
      supportsFim: true,
      description:
        "Fast 3B coding assistant with FIM infill support and strong Eco memory headroom.",
    },
    {
      id: "qwen2.5-coder-7b-instruct-q4_k_m",
      name: "Qwen2.5-Coder 7B Instruct (Q4_K_M)",
      repoId: "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF",
      fileName: "qwen2.5-coder-7b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "7B",
      sizeBytes: 4_680_000_000,
      sha256: "509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c",
      downloadUrl:
        "https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/main/qwen2.5-coder-7b-instruct-q4_k_m.gguf",
      minProfile: "balanced" as const,
      defaultCtx: 8192,
      supportsFim: true,
      description:
        "Balanced Apache-2.0 7B coding model suited for inline edits and local agent tasks on 16 GB hosts.",
    },
    {
      id: "deepseek-coder-v2-lite-instruct-q4_k_m",
      name: "DeepSeek-Coder-V2-Lite Instruct (Q4_K_M)",
      repoId: "bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF",
      fileName: "DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "16B",
      sizeBytes: 10_370_000_000,
      sha256: "603bd3f8a0281d16571da7c08bd661ee17ff0d1be6fcbd1b42242da257ef0bb8",
      downloadUrl:
        "https://huggingface.co/bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF/resolve/main/DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf",
      minProfile: "balanced" as const,
      defaultCtx: 8192,
      supportsFim: true,
      description:
        "Permissive MoE 16B coding specialist offering fast active-parameter throughput and FIM support.",
    },
    {
      id: "qwen2.5-coder-14b-instruct-q4_k_m",
      name: "Qwen2.5-Coder 14B Instruct (Q4_K_M)",
      repoId: "Qwen/Qwen2.5-Coder-14B-Instruct-GGUF",
      fileName: "qwen2.5-coder-14b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "14B",
      sizeBytes: 8_988_110_272,
      sha256: "c1e659736d89ac1065fb495330fb824d94001974a4bfa78e7270e43476a8d940",
      downloadUrl:
        "https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct-GGUF/resolve/main/qwen2.5-coder-14b-instruct-q4_k_m.gguf",
      minProfile: "performance" as const,
      defaultCtx: 16384,
      supportsFim: false,
      description:
        "High-accuracy Apache-2.0 14B local reasoning and refactoring model for 24–32 GB workstations.",
    },
    {
      id: "qwen2.5-coder-32b-instruct-q4_k_m",
      name: "Qwen2.5-Coder 32B Instruct (Q4_K_M)",
      repoId: "bartowski/Qwen2.5-Coder-32B-Instruct-GGUF",
      fileName: "Qwen2.5-Coder-32B-Instruct-Q4_K_M.gguf",
      quantization: "Q4_K_M",
      parameterLabel: "32B",
      sizeBytes: 19_851_000_000,
      sha256: "8e2fd78ff55e7cdf577fda257bac2776feb7d73d922613caf35468073807e815",
      downloadUrl:
        "https://huggingface.co/bartowski/Qwen2.5-Coder-32B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-32B-Instruct-Q4_K_M.gguf",
      minProfile: "performance" as const,
      defaultCtx: 16384,
      supportsFim: false,
      description:
        "Flagship Apache-2.0 32B local coding model for high-RAM / high-VRAM Performance rigs.",
    },
  ].map((entry) => Object.freeze(CatalogModelEntrySchema.parse(entry))),
);

/**
 * Options for searching Hugging Face GGUF repositories.
 */
export interface SearchHuggingFaceGgufOptions {
  offlineMode: boolean;
  limit?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

interface RawHfSibling {
  rfilename?: unknown;
  size?: unknown;
  lfs?: {
    size?: unknown;
  };
}

interface RawHfModel {
  id?: unknown;
  modelId?: unknown;
  downloads?: unknown;
  likes?: unknown;
  siblings?: unknown;
}

/**
 * Infers a normalized GGUF quantization label (e.g., `Q4_K_M`, `Q8_0`, `IQ4_XS`)
 * from a `.gguf` file name, falling back to `"UNKNOWN"` if none matches.
 */
export function inferQuantizationFromFilename(fileName: string): string {
  const match = QUANTIZATION_PATTERN.exec(fileName);
  return match?.[1] ? match[1].toUpperCase() : "UNKNOWN";
}

function encodePosixPathSegments(rawPath: string): string {
  return rawPath
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.trunc(value);
}

/**
 * Queries the Hugging Face Hub API for GGUF model files matching `query`.
 * Refuses immediately with `OfflineModeError` when `opts.offlineMode` is true.
 */
export async function searchHuggingFaceGguf(
  query: string,
  opts: SearchHuggingFaceGgufOptions,
): Promise<HfModelResult[]> {
  if (opts.offlineMode) {
    throw new OfflineModeError("searchHuggingFaceGguf");
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const rawLimit = opts.limit ?? DEFAULT_SEARCH_LIMIT;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(rawLimit)))
    : DEFAULT_SEARCH_LIMIT;

  const url = new URL(HF_API_MODELS_URL);
  const trimmedQuery = query.trim();
  if (trimmedQuery.length > 0) {
    url.searchParams.set("search", trimmedQuery);
  }
  url.searchParams.set("filter", "gguf");
  url.searchParams.set("full", "true");
  url.searchParams.set("limit", String(limit));

  const response = await fetchImpl(url.toString(), {
    headers: { Accept: "application/json" },
    signal: opts.signal,
  });
  if (!response.ok) {
    throw new Error(`Hugging Face GGUF search failed with HTTP ${response.status}`);
  }

  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error("Hugging Face GGUF search returned unexpected non-array JSON payload");
  }

  const results: HfModelResult[] = [];
  for (const item of payload as RawHfModel[]) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const repoId =
      typeof item.id === "string" && item.id.trim().length > 0
        ? item.id.trim()
        : typeof item.modelId === "string" && item.modelId.trim().length > 0
          ? item.modelId.trim()
          : null;
    if (!repoId || !Array.isArray(item.siblings)) {
      continue;
    }

    const slashIndex = repoId.indexOf("/");
    const modelName = slashIndex >= 0 ? repoId.slice(slashIndex + 1) : repoId;
    const downloads = toNonNegativeInt(item.downloads);
    const likes = toNonNegativeInt(item.likes);

    for (const rawSibling of item.siblings as RawHfSibling[]) {
      if (!rawSibling || typeof rawSibling !== "object") {
        continue;
      }
      const rfilename = typeof rawSibling.rfilename === "string" ? rawSibling.rfilename.trim() : "";
      if (!rfilename || !rfilename.toLowerCase().endsWith(".gguf")) {
        continue;
      }

      const rawSize =
        typeof rawSibling.size === "number" && rawSibling.size > 0
          ? rawSibling.size
          : (rawSibling.lfs?.size ?? rawSibling.size ?? 0);
      const sizeBytes = toNonNegativeInt(rawSize);
      const downloadUrl = `https://huggingface.co/${encodePosixPathSegments(repoId)}/resolve/main/${encodePosixPathSegments(rfilename)}`;

      const parsed = HfModelResultSchema.safeParse({
        repoId,
        modelName: modelName || repoId,
        fileName: rfilename,
        quantization: inferQuantizationFromFilename(rfilename),
        sizeBytes,
        downloadUrl,
        downloads,
        likes,
      });
      if (parsed.success) {
        results.push(parsed.data);
      }
    }
  }

  return results;
}
