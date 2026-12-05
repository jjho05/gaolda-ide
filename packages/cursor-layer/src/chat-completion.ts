export type ChatWireApi =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";

export interface CallChatCompletionOptions {
  baseUrl: string;
  modelId: string;
  wireApi?: ChatWireApi | undefined;
  apiKey?: string | null | undefined;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number | undefined;
  temperature?: number | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}

const DEFAULT_TIMEOUT_MS = 45_000;

function sanitizeErrorSnippet(text: string, apiKey?: string | null): string {
  let out = text.replace(/\s+/g, " ").trim().slice(0, 240);
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join("[REDACTED]");
  }
  return out;
}

function resolveCombinedSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!callerSignal) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  return callerSignal;
}

function buildOpenAiChatUrl(base: string): string {
  if (base.endsWith("/v1") || base.endsWith("/v1beta/openai") || base.endsWith("/openai")) {
    return `${base}/chat/completions`;
  }
  return `${base}/v1/chat/completions`;
}

/**
 * Unified non-streaming text completion caller supporting OpenAI-compatible (`/v1/chat/completions`),
 * OpenAI Responses (`/v1/responses`), Anthropic Messages (`/v1/messages` with `x-api-key`),
 * and Google Gemini (`generateContent` with `x-goog-api-key`).
 */
export async function callChatCompletionEndpoint(opts: CallChatCompletionOptions): Promise<string> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");
  const wireApi: ChatWireApi = opts.wireApi ?? "openai-completions";
  const temperature = opts.temperature ?? 0.15;
  const signal = resolveCombinedSignal(opts.signal, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  if (wireApi === "anthropic-messages") {
    const endpoint = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (opts.apiKey) {
      headers["x-api-key"] = opts.apiKey;
    }
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: opts.modelId,
        max_tokens: opts.maxTokens ?? 4096,
        temperature,
        system: opts.systemPrompt,
        messages: [{ role: "user", content: opts.userPrompt }],
      }),
      signal,
    });
    if (!res.ok) {
      const detail = sanitizeErrorSnippet(await res.text().catch(() => ""), opts.apiKey);
      throw new Error(
        `Anthropic endpoint returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`,
      );
    }
    const json = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    if (!Array.isArray(json.content)) {
      return "";
    }
    return json.content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("");
  }

  if (
    wireApi === "google-generative-ai" &&
    !base.endsWith("/openai") &&
    !base.endsWith("/openai/v1")
  ) {
    const versionBase = base.endsWith("/v1beta") || base.endsWith("/v1") ? base : `${base}/v1beta`;
    const endpoint = `${versionBase}/models/${encodeURIComponent(opts.modelId)}:generateContent`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts.apiKey) {
      headers["x-goog-api-key"] = opts.apiKey;
    }
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: opts.userPrompt }] }],
        generationConfig: {
          temperature,
          ...(opts.maxTokens !== undefined ? { maxOutputTokens: opts.maxTokens } : {}),
        },
      }),
      signal,
    });
    if (!res.ok) {
      const detail = sanitizeErrorSnippet(await res.text().catch(() => ""), opts.apiKey);
      throw new Error(`Gemini endpoint returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const parts = json.candidates?.[0]?.content?.parts;
    return Array.isArray(parts)
      ? parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("")
      : "";
  }

  if (wireApi === "openai-responses") {
    const endpoint = base.endsWith("/v1") ? `${base}/responses` : `${base}/v1/responses`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts.apiKey) {
      headers.Authorization = `Bearer ${opts.apiKey}`;
    }
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: opts.modelId,
        instructions: opts.systemPrompt,
        input: opts.userPrompt,
        temperature,
        ...(opts.maxTokens !== undefined ? { max_output_tokens: opts.maxTokens } : {}),
      }),
      signal,
    });
    if (!res.ok) {
      const detail = sanitizeErrorSnippet(await res.text().catch(() => ""), opts.apiKey);
      throw new Error(
        `Model responses endpoint returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`,
      );
    }
    const json = (await res.json()) as {
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    };
    if (typeof json.output_text === "string") {
      return json.output_text;
    }
    const chunks: string[] = [];
    for (const item of json.output ?? []) {
      for (const part of item.content ?? []) {
        if (typeof part.text === "string") chunks.push(part.text);
      }
    }
    return chunks.join("");
  }

  // OpenAI-compatible (`/v1/chat/completions`: llama-server, Ollama, LM Studio, DeepSeek, OpenAI, OpenRouter)
  const endpoint = buildOpenAiChatUrl(base);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.apiKey) {
    headers.Authorization = `Bearer ${opts.apiKey}`;
  }
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: opts.modelId,
      temperature,
      ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      messages: [
        { role: "system", content: opts.systemPrompt },
        { role: "user", content: opts.userPrompt },
      ],
    }),
    signal,
  });
  if (!res.ok) {
    const detail = sanitizeErrorSnippet(await res.text().catch(() => ""), opts.apiKey);
    throw new Error(`Model endpoint returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return String(json.choices?.[0]?.message?.content ?? "");
}
