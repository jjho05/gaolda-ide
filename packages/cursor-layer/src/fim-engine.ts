import crypto from "node:crypto";
import {
  type FimRequest,
  FimRequestSchema,
  type FimResponse,
  FimResponseSchema,
} from "@gaolda/contracts";
import { type ChatWireApi, callChatCompletionEndpoint } from "./chat-completion.js";

export interface FimRouteTarget {
  kind: "local-infill" | "openai-chat";
  wireApi?: ChatWireApi;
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

function makeCacheKey(req: FimRequest): string {
  const tailPrefix = req.prefix.slice(-512);
  const headSuffix = req.suffix.slice(0, 256);
  return crypto
    .createHash("sha256")
    .update(`${req.language}|${tailPrefix}\0${headSuffix}`)
    .digest("hex");
}

/**
 * Strips leading/trailing markdown code fences (e.g. ```ts\n...\n```) that chat-fallback
 * models occasionally emit around inline completions.
 */
export function stripFimCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```[a-zA-Z0-9_+-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(trimmed);
  if (fenced && fenced[1] !== undefined) {
    return fenced[1];
  }
  return raw;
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
  private readonly cache = new Map<
    string,
    { completion: string; modelId: string; isRemote: boolean }
  >();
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

      // Check LRU cache BEFORE invoking async route resolution (avoids Keychain/discovery I/O on cache hits)
      const cacheKey = makeCacheKey(req);
      const cached = this.cache.get(cacheKey);
      if (cached) {
        if (cached.isRemote && this.opts.isOfflineMode?.()) {
          throw new Error("Offline Mode active: remote FIM autocomplete route is blocked.");
        }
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

      const fetchFn = this.opts.fetchImpl ?? fetch;
      const base = route.baseUrl.replace(/\/+$/, "");
      let completion = "";

      const fimSystemPrompt =
        "Return ONLY the exact code insertion that fits between <PREFIX> and <SUFFIX>. No markdown fences or explanations.";
      const fimUserPrompt = `Language: ${req.language}\n<PREFIX>\n${req.prefix.slice(-2000)}\n</PREFIX>\n<SUFFIX>\n${req.suffix.slice(0, 800)}\n</SUFFIX>`;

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
        if (res.ok) {
          const json = (await res.json()) as { content?: string; completion?: string };
          completion = String(json.content ?? json.completion ?? "");
        } else if (res.status === 400 || res.status === 404 || res.status === 501) {
          // Chat-only local GGUFs (e.g. Gemma/Llama instruct without FIM tokens) reject /infill -> fall back cleanly
          completion = await callChatCompletionEndpoint({
            baseUrl: base,
            modelId: route.modelId,
            wireApi: route.wireApi ?? "openai-completions",
            apiKey: route.apiKey,
            systemPrompt: fimSystemPrompt,
            userPrompt: fimUserPrompt,
            maxTokens: req.maxTokens,
            temperature: 0.1,
            signal: controller.signal,
            fetchImpl: fetchFn,
          });
        } else {
          throw new Error(`Local /infill failed with HTTP ${res.status}`);
        }
      } else {
        completion = await callChatCompletionEndpoint({
          baseUrl: base,
          modelId: route.modelId,
          wireApi: route.wireApi ?? "openai-completions",
          apiKey: route.apiKey,
          systemPrompt: fimSystemPrompt,
          userPrompt: fimUserPrompt,
          maxTokens: req.maxTokens,
          temperature: 0.1,
          signal: controller.signal,
          fetchImpl: fetchFn,
        });
      }

      completion = stripFimCodeFences(completion);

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

      this.cache.set(cacheKey, {
        completion,
        modelId: route.modelId,
        isRemote: route.isRemote === true,
      });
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
