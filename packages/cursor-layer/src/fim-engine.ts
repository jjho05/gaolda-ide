import crypto from "node:crypto";
import {
  type FimRequest,
  FimRequestSchema,
  type FimResponse,
  FimResponseSchema,
} from "@gaolda/contracts";

export interface FimRouteTarget {
  kind: "local-infill" | "openai-chat";
  baseUrl: string;
  modelId: string;
  apiKey?: string | null;
  isRemote?: boolean;
}

export interface FimEngineOptions {
  resolveRoute: () => Promise<FimRouteTarget | null> | FimRouteTarget | null;
  isOfflineMode?: () => boolean;
  fetchImpl?: typeof fetch;
  cacheSize?: number;
}

function makeCacheKey(req: FimRequest, modelId: string): string {
  const tailPrefix = req.prefix.slice(-512);
  const headSuffix = req.suffix.slice(0, 256);
  return crypto
    .createHash("sha256")
    .update(`${modelId}|${req.language}|${tailPrefix}\0${headSuffix}`)
    .digest("hex");
}

function abortableWait(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Tab Autocomplete (FIM / Next-Edit Prediction) engine with:
 * - Configurable 150-250ms debounce
 * - Per-document `AbortController` single-flight cancellation
 * - Native local `/infill` support + OpenAI-compatible `/v1/chat/completions` fallback
 * - Bounded LRU cache for instant repeated completions
 * - Strict Offline Mode enforcement for remote routes
 */
export class FimEngine {
  private readonly opts: FimEngineOptions;
  private readonly inFlightByDoc = new Map<string, AbortController>();
  private readonly cache = new Map<string, { completion: string; modelId: string }>();
  private readonly maxCache: number;

  constructor(opts: FimEngineOptions) {
    this.opts = opts;
    this.maxCache = Math.max(8, opts.cacheSize ?? 64);
  }

  cancel(documentId: string): void {
    const prev = this.inFlightByDoc.get(documentId);
    if (prev) {
      prev.abort();
      this.inFlightByDoc.delete(documentId);
    }
  }

  clearCache(): void {
    this.cache.clear();
  }

  async complete(rawRequest: FimRequest): Promise<FimResponse> {
    const req = FimRequestSchema.parse(rawRequest);
    const startedAt = Date.now();

    // Cancel any previous in-flight completion for the same document immediately
    this.cancel(req.documentId);
    const controller = new AbortController();
    this.inFlightByDoc.set(req.documentId, controller);

    try {
      const proceeded = await abortableWait(req.debounceMs, controller.signal);
      if (!proceeded || controller.signal.aborted) {
        return FimResponseSchema.parse({
          documentId: req.documentId,
          completion: "",
          cached: false,
          aborted: true,
          routeKind: "none",
          modelId: null,
          latencyMs: Math.max(0, Date.now() - startedAt),
        });
      }

      const route = await this.opts.resolveRoute();
      if (!route) {
        return FimResponseSchema.parse({
          documentId: req.documentId,
          completion: "",
          cached: false,
          aborted: false,
          routeKind: "none",
          modelId: null,
          latencyMs: Math.max(0, Date.now() - startedAt),
        });
      }

      if (route.isRemote && this.opts.isOfflineMode?.()) {
        throw new Error("Offline Mode active: remote FIM autocomplete route is blocked.");
      }

      const cacheKey = makeCacheKey(req, route.modelId);
      const cached = this.cache.get(cacheKey);
      if (cached) {
        // Refresh LRU order
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, cached);
        return FimResponseSchema.parse({
          documentId: req.documentId,
          completion: cached.completion,
          cached: true,
          aborted: false,
          routeKind: "cache",
          modelId: cached.modelId,
          latencyMs: Math.max(0, Date.now() - startedAt),
        });
      }

      const fetchFn = this.opts.fetchImpl ?? fetch;
      const base = route.baseUrl.replace(/\/+$/, "");
      let completion = "";

      if (route.kind === "local-infill") {
        const res = await fetchFn(`${base}/infill`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            input_prefix: req.prefix,
            input_suffix: req.suffix,
            n_predict: req.maxTokens,
            temperature: 0.1,
            stop: ["\n\n", "<|endoftext|>", "<|file_sep|>"],
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Local /infill failed with HTTP ${res.status}`);
        }
        const json = (await res.json()) as { content?: string; completion?: string };
        completion = String(json.content ?? json.completion ?? "");
      } else {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (route.apiKey) {
          headers.Authorization = `Bearer ${route.apiKey}`;
        }
        const endpoint = base.endsWith("/v1")
          ? `${base}/chat/completions`
          : `${base}/v1/chat/completions`;
        const res = await fetchFn(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: route.modelId,
            max_tokens: req.maxTokens,
            temperature: 0.1,
            messages: [
              {
                role: "system",
                content:
                  "Return ONLY the exact code insertion that fits between <PREFIX> and <SUFFIX>. No markdown fences or explanations.",
              },
              {
                role: "user",
                content: `Language: ${req.language}\n<PREFIX>\n${req.prefix.slice(-2000)}\n</PREFIX>\n<SUFFIX>\n${req.suffix.slice(0, 800)}\n</SUFFIX>`,
              },
            ],
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`FIM chat completion failed with HTTP ${res.status}`);
        }
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        completion = String(json.choices?.[0]?.message?.content ?? "");
      }

      if (controller.signal.aborted) {
        return FimResponseSchema.parse({
          documentId: req.documentId,
          completion: "",
          cached: false,
          aborted: true,
          routeKind: "none",
          modelId: route.modelId,
          latencyMs: Math.max(0, Date.now() - startedAt),
        });
      }

      this.cache.set(cacheKey, { completion, modelId: route.modelId });
      if (this.cache.size > this.maxCache) {
        const oldest = this.cache.keys().next().value;
        if (oldest) this.cache.delete(oldest);
      }

      return FimResponseSchema.parse({
        documentId: req.documentId,
        completion,
        cached: false,
        aborted: false,
        routeKind: route.kind,
        modelId: route.modelId,
        latencyMs: Math.max(0, Date.now() - startedAt),
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return FimResponseSchema.parse({
          documentId: req.documentId,
          completion: "",
          cached: false,
          aborted: true,
          routeKind: "none",
          modelId: null,
          latencyMs: Math.max(0, Date.now() - startedAt),
        });
      }
      throw err;
    } finally {
      if (this.inFlightByDoc.get(req.documentId) === controller) {
        this.inFlightByDoc.delete(req.documentId);
      }
    }
  }
}
