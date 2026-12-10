import { performance } from "node:perf_hooks";
import {
  type ExternalProviderDiscovery,
  ExternalProviderDiscoverySchema,
  type ExternalProviderKind,
  type ExternalProviderScope,
} from "@gaolda/contracts";
import { InvalidProviderUrlError } from "./errors.js";

export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
export const DEFAULT_LM_STUDIO_BASE_URL = "http://127.0.0.1:1234";
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 1_200;

/**
 * Resolves the default Ollama endpoint, honoring `OLLAMA_HOST` when set and valid
 * (mapping wildcard binds like `0.0.0.0:11434` or `:11434` safely to `127.0.0.1`).
 */
export function resolveDefaultOllamaBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw = env.OLLAMA_HOST?.trim();
  if (!raw) {
    return DEFAULT_OLLAMA_BASE_URL;
  }
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.startsWith(":")) {
      candidate = `http://127.0.0.1${candidate}`;
    } else if (/^0\.0\.0\.0(?::\d+)?(?:\/.*)?$/.test(candidate)) {
      candidate = `http://${candidate.replace(/^0\.0\.0\.0/, "127.0.0.1")}`;
    } else {
      candidate = `http://${candidate}`;
    }
  }
  try {
    const parsed = validateProviderBaseUrl(candidate);
    if (parsed.hostname === "0.0.0.0" || parsed.hostname === "::" || parsed.hostname === "[::]") {
      parsed.hostname = "127.0.0.1";
    }
    return normalizeValidatedBaseUrl(parsed);
  } catch {
    return DEFAULT_OLLAMA_BASE_URL;
  }
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: Explicit SSRF defense against control characters in URLs.
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const INTERNAL_WHITESPACE_REGEX = /\s/;
const IPV4_LOOPBACK_REGEX =
  /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_MAPPED_LOOPBACK_HEX_REGEX = /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/;

/**
 * Options for discovering local and LAN Ollama / LM Studio inference servers.
 */
export interface DiscoverExternalProvidersOptions {
  lanHosts?: readonly string[];
  timeoutMs?: number;
  offlineMode?: boolean;
  ollamaBaseUrl?: string;
  lmStudioBaseUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Validates that a custom provider or LAN host URL uses `http:` or `https:` strictly,
 * carries no SSRF control characters, whitespace, embedded credentials, query string, or fragment.
 */
export function validateProviderBaseUrl(rawUrl: string): URL {
  if (typeof rawUrl !== "string") {
    throw new InvalidProviderUrlError("Provider URL must be a string");
  }
  if (CONTROL_CHAR_REGEX.test(rawUrl)) {
    throw new InvalidProviderUrlError("Provider URL contains forbidden control characters");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new InvalidProviderUrlError("Provider URL must be non-empty");
  }
  if (INTERNAL_WHITESPACE_REGEX.test(trimmed)) {
    throw new InvalidProviderUrlError("Provider URL must not contain whitespace");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new InvalidProviderUrlError(`Invalid provider URL "${trimmed}"`, { cause: err });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new InvalidProviderUrlError(
      `Unsupported provider URL scheme "${parsed.protocol}"; only http:// and https:// are allowed`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new InvalidProviderUrlError("Provider URL must not contain embedded credentials");
  }
  if (parsed.hostname.length === 0) {
    throw new InvalidProviderUrlError("Provider URL must include a hostname");
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new InvalidProviderUrlError("Provider base URL must not include query strings or hashes");
  }

  return parsed;
}

/**
 * Formats a validated URL without trailing slashes on its pathname.
 */
export function normalizeValidatedBaseUrl(url: URL): string {
  const cleanPath = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${cleanPath}`;
}

/**
 * Returns `true` strictly for loopback hosts (`localhost`, `127.0.0.0/8`, `::1`, and IPv4-mapped loopback).
 * Rejects wildcard (`0.0.0.0`) and external LAN/internet hosts.
 */
export function isLoopbackUrl(urlOrRaw: URL | string): boolean {
  const parsed = typeof urlOrRaw === "string" ? validateProviderBaseUrl(urlOrRaw) : urlOrRaw;
  const host = parsed.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  if (host === "localhost" || host === "::1" || host === "::ffff:127.0.0.1") {
    return true;
  }
  if (IPV4_LOOPBACK_REGEX.test(host)) {
    return true;
  }
  if (IPV6_MAPPED_LOOPBACK_HEX_REGEX.test(host)) {
    return true;
  }
  return false;
}

function makeDiscoveryId(
  kind: ExternalProviderKind,
  scope: ExternalProviderScope,
  url: URL,
  isDefaultLocal: boolean,
): string {
  if (isDefaultLocal && scope === "local") {
    return `${kind}-local`;
  }
  const safeHost = url.host.replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${kind}-${scope}-${safeHost}`;
}

function createProbeSignal(timeoutMs: number, outerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return outerSignal ? AbortSignal.any([outerSignal, timeoutSignal]) : timeoutSignal;
}

function roundLatencyMs(ms: number): number {
  return Math.max(0, Math.round(ms * 100) / 100);
}

interface ProbeSuccess {
  ok: true;
  models: string[];
  visionModels?: string[];
  latencyMs: number;
}

interface ProbeFailure {
  ok: false;
}

type ProbeOutcome = ProbeSuccess | ProbeFailure;

function extractUniqueStrings(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    if (typeof val !== "string") continue;
    const trimmed = val.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

const VISION_MODEL_NAME_REGEX =
  /(?:^|[-_:/])(?:vision|vl|llava|bakllava|moondream|minicpm[-_]?v|pixtral|gemma[-_]?[34])(?:$|[-_:/])/i;

/**
 * Heuristic fallback for identifying multimodal vision models when the provider does not
 * return explicit `capabilities` metadata (for example LM Studio `/v1/models`).
 */
export function isLikelyVisionModelName(modelName: string): boolean {
  return VISION_MODEL_NAME_REGEX.test(modelName.trim());
}

async function probeOllamaEndpoint(
  baseUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<ProbeOutcome> {
  const start = performance.now();
  try {
    const res = await fetchImpl(`${baseUrl}/api/tags`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: createProbeSignal(timeoutMs, outerSignal),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false };
    }
    const payload = (await res.json()) as {
      models?: Array<{
        name?: unknown;
        model?: unknown;
        id?: unknown;
        size?: unknown;
        capabilities?: unknown;
      }>;
    };
    if (!payload || typeof payload !== "object" || !Array.isArray(payload.models)) {
      return { ok: false };
    }
    const candidates = payload.models
      .map((entry, idx) => {
        if (!entry || typeof entry !== "object") return null;
        const rawName =
          typeof entry.name === "string"
            ? entry.name
            : typeof entry.model === "string"
              ? entry.model
              : typeof entry.id === "string"
                ? entry.id
                : null;
        if (!rawName || !rawName.trim()) return null;
        const size = typeof entry.size === "number" && entry.size > 0 ? entry.size : null;
        const hasVisionCap =
          Array.isArray(entry.capabilities) &&
          entry.capabilities.some(
            (cap) => typeof cap === "string" && cap.trim().toLowerCase() === "vision",
          );
        const isVision = hasVisionCap || isLikelyVisionModelName(rawName);
        return { name: rawName.trim(), size, isVision, idx };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Prefer faster non-vision, smaller local models first (preserves original order when sizes are absent)
    candidates.sort((a, b) => {
      if (a.isVision !== b.isVision) return a.isVision ? 1 : -1;
      if (a.size !== null && b.size !== null && a.size !== b.size) return a.size - b.size;
      return a.idx - b.idx;
    });

    const models = extractUniqueStrings(candidates.map((c) => c.name));
    const visionModels = extractUniqueStrings(
      candidates.filter((c) => c.isVision).map((c) => c.name),
    );
    return {
      ok: true,
      models,
      ...(visionModels.length > 0 ? { visionModels } : {}),
      latencyMs: roundLatencyMs(performance.now() - start),
    };
  } catch {
    return { ok: false };
  }
}

async function probeLmStudioEndpoint(
  baseUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<ProbeOutcome> {
  const start = performance.now();
  try {
    const res = await fetchImpl(`${baseUrl}/v1/models`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: createProbeSignal(timeoutMs, outerSignal),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false };
    }
    const payload = (await res.json()) as {
      data?: Array<{ id?: unknown }>;
    };
    if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) {
      return { ok: false };
    }
    const models = extractUniqueStrings(
      payload.data.map((entry) => {
        if (!entry || typeof entry !== "object") return undefined;
        return typeof entry.id === "string" ? entry.id : undefined;
      }),
    );
    const visionModels = models.filter((name) => isLikelyVisionModelName(name));
    return {
      ok: true,
      models,
      ...(visionModels.length > 0 ? { visionModels } : {}),
      latencyMs: roundLatencyMs(performance.now() - start),
    };
  } catch {
    return { ok: false };
  }
}

function buildDiscoveryRecord(
  kind: ExternalProviderKind,
  scope: ExternalProviderScope,
  url: URL,
  baseUrl: string,
  isDefaultLocal: boolean,
  outcome: ProbeOutcome,
): ExternalProviderDiscovery {
  return ExternalProviderDiscoverySchema.parse({
    id: makeDiscoveryId(kind, scope, url, isDefaultLocal),
    kind,
    scope,
    baseUrl,
    reachable: outcome.ok,
    models: outcome.ok ? outcome.models : [],
    ...(outcome.ok && outcome.visionModels && outcome.visionModels.length > 0
      ? { visionModels: outcome.visionModels }
      : {}),
    latencyMs: outcome.ok ? outcome.latencyMs : null,
  });
}

async function probeDefaultLocalTarget(
  kind: ExternalProviderKind,
  url: URL,
  baseUrl: string,
  offlineMode: boolean,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<ExternalProviderDiscovery> {
  const scope: ExternalProviderScope = isLoopbackUrl(url) ? "local" : "lan";
  if (offlineMode && scope !== "local") {
    return buildDiscoveryRecord(kind, scope, url, baseUrl, false, { ok: false });
  }
  const outcome =
    kind === "ollama"
      ? await probeOllamaEndpoint(baseUrl, fetchImpl, timeoutMs, outerSignal)
      : await probeLmStudioEndpoint(baseUrl, fetchImpl, timeoutMs, outerSignal);
  return buildDiscoveryRecord(kind, scope, url, baseUrl, scope === "local", outcome);
}

async function probeCustomLanHost(
  url: URL,
  baseUrl: string,
  offlineMode: boolean,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<ExternalProviderDiscovery> {
  const scope: ExternalProviderScope = isLoopbackUrl(url) ? "local" : "lan";
  const inferredKind: ExternalProviderKind = url.port === "1234" ? "lmstudio" : "ollama";

  if (offlineMode && scope !== "local") {
    return buildDiscoveryRecord(inferredKind, scope, url, baseUrl, false, { ok: false });
  }

  if (url.port === "1234") {
    const lms = await probeLmStudioEndpoint(baseUrl, fetchImpl, timeoutMs, outerSignal);
    return buildDiscoveryRecord("lmstudio", scope, url, baseUrl, false, lms);
  }
  if (url.port === "11434") {
    const ollama = await probeOllamaEndpoint(baseUrl, fetchImpl, timeoutMs, outerSignal);
    return buildDiscoveryRecord("ollama", scope, url, baseUrl, false, ollama);
  }

  const ollama = await probeOllamaEndpoint(baseUrl, fetchImpl, timeoutMs, outerSignal);
  if (ollama.ok) {
    return buildDiscoveryRecord("ollama", scope, url, baseUrl, false, ollama);
  }
  const lms = await probeLmStudioEndpoint(baseUrl, fetchImpl, timeoutMs, outerSignal);
  if (lms.ok) {
    return buildDiscoveryRecord("lmstudio", scope, url, baseUrl, false, lms);
  }
  return buildDiscoveryRecord("ollama", scope, url, baseUrl, false, { ok: false });
}

/**
 * Probes loopback Ollama (`:11434`), loopback LM Studio (`:1234`), and validated custom LAN nodes
 * concurrently with bounded per-request `AbortSignal.timeout`.
 * When `offlineMode` is `true`, loopback endpoints continue probing normally while non-loopback LAN
 * targets never open outbound sockets.
 */
export async function discoverExternalProviders(
  opts: DiscoverExternalProvidersOptions = {},
): Promise<ExternalProviderDiscovery[]> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(
      `timeoutMs must be a positive finite number, received ${String(timeoutMs)}`,
    );
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const offlineMode = opts.offlineMode === true;

  // Validate ALL URLs upfront before opening any network socket.
  const ollamaUrl = validateProviderBaseUrl(opts.ollamaBaseUrl ?? resolveDefaultOllamaBaseUrl());
  const ollamaBase = normalizeValidatedBaseUrl(ollamaUrl);

  const lmStudioUrl = validateProviderBaseUrl(opts.lmStudioBaseUrl ?? DEFAULT_LM_STUDIO_BASE_URL);
  const lmStudioBase = normalizeValidatedBaseUrl(lmStudioUrl);

  const seenUrls = new Set<string>([ollamaBase, lmStudioBase]);
  const validatedLanTargets: Array<{ url: URL; baseUrl: string }> = [];
  for (const rawHost of opts.lanHosts ?? []) {
    const parsed = validateProviderBaseUrl(rawHost);
    const normalized = normalizeValidatedBaseUrl(parsed);
    if (seenUrls.has(normalized)) continue;
    seenUrls.add(normalized);
    validatedLanTargets.push({ url: parsed, baseUrl: normalized });
  }

  const probes: Array<Promise<ExternalProviderDiscovery>> = [
    probeDefaultLocalTarget(
      "ollama",
      ollamaUrl,
      ollamaBase,
      offlineMode,
      fetchImpl,
      timeoutMs,
      opts.signal,
    ),
    probeDefaultLocalTarget(
      "lmstudio",
      lmStudioUrl,
      lmStudioBase,
      offlineMode,
      fetchImpl,
      timeoutMs,
      opts.signal,
    ),
    ...validatedLanTargets.map(({ url, baseUrl }) =>
      probeCustomLanHost(url, baseUrl, offlineMode, fetchImpl, timeoutMs, opts.signal),
    ),
  ];

  return Promise.all(probes);
}
