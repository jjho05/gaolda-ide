import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FimEngine,
  callChatCompletionEndpoint,
  parseContextMentions,
  resolveContextMentions,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("@context Resolver (file, folder, symbol, git, terminal, docs, web)", () => {
  it("resolves local mentions within token cap, blocks path escape, and blocks remote @web/@docs in Offline Mode", async () => {
    const repo = makeTempDir("gaolda-ctx-");
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, "src", "auth.ts"),
      "export function verifyToken(token: string) {\n  return token.length >= 64;\n}\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repo, "GUIDE.md"),
      "# Local Offline Guide\nWorks without Wi-Fi.",
      "utf8",
    );

    const mentions = parseContextMentions(
      "Review @file:src/auth.ts @folder:src @symbol:verifyToken @terminal @docs:GUIDE.md",
    );
    expect(mentions.map((m) => m.kind)).toEqual(["file", "folder", "symbol", "terminal", "docs"]);

    const items = await resolveContextMentions({
      repoPath: repo,
      mentions,
      offlineMode: true,
      terminalOutput: "PASS 12 tests",
      maxTotalTokens: 4000,
    });
    expect(items).toHaveLength(5);
    expect(items.find((i) => i.kind === "symbol")?.content).toContain("verifyToken");
    expect(items.find((i) => i.kind === "terminal")?.content).toContain("PASS 12 tests");
    expect(items.find((i) => i.kind === "docs")?.content).toContain("Local Offline Guide");

    // Path traversal is blocked
    await expect(
      resolveContextMentions({
        repoPath: repo,
        mentions: parseContextMentions("@file:../../etc/passwd"),
      }),
    ).rejects.toThrow(/escapes repository root/i);

    // Remote @web blocked in Offline Mode
    await expect(
      resolveContextMentions({
        repoPath: repo,
        mentions: parseContextMentions("Check @web:https://example.com/api"),
        offlineMode: true,
      }),
    ).rejects.toThrow(/Offline Mode active/i);
  });
});

describe("Tab FIM Engine (Review Focus #4)", () => {
  it("debounces and aborts superseded requests per document, supports /infill, caches results, and blocks remote routes offline", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/infill");
      expect(init?.signal?.aborted).toBe(false);
      return new Response(JSON.stringify({ content: "return a + b;" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const resolveRouteSpy = vi.fn(() => ({
      kind: "local-infill" as const,
      baseUrl: "http://127.0.0.1:44111",
      modelId: "qwen-1.5b-fim",
      isRemote: false,
    }));

    const engine = new FimEngine({
      resolveRoute: resolveRouteSpy,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Fire two rapid keystrokes on the same document -> first is aborted before fetch
    const p1 = engine.complete({
      documentId: "doc-1",
      filePath: "sum.ts",
      language: "typescript",
      prefix: "function sum(a: number, b: number) {\n  ",
      suffix: "\n}",
      maxTokens: 64,
      debounceMs: 80,
    });
    const p2 = engine.complete({
      documentId: "doc-1",
      filePath: "sum.ts",
      language: "typescript",
      prefix: "function sum(a: number, b: number) {\n  ret",
      suffix: "\n}",
      maxTokens: 64,
      debounceMs: 15,
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.aborted).toBe(true);
    expect(r2.aborted).toBe(false);
    expect(r2.completion).toBe("return a + b;");
    expect(r2.routeKind).toBe("local-infill");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resolveRouteSpy).toHaveBeenCalledTimes(1);

    // Repeating exact same prefix/suffix hits LRU cache BEFORE calling resolveRoute or fetch
    const r3 = await engine.complete({
      documentId: "doc-1",
      filePath: "sum.ts",
      language: "typescript",
      prefix: "function sum(a: number, b: number) {\n  ret",
      suffix: "\n}",
      maxTokens: 64,
      debounceMs: 0,
    });
    expect(r3.cached).toBe(true);
    expect(r3.routeKind).toBe("cache");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resolveRouteSpy).toHaveBeenCalledTimes(1);

    // Remote route blocked in Offline Mode
    const offlineEngine = new FimEngine({
      resolveRoute: () => ({
        kind: "openai-chat",
        baseUrl: "https://api.openai.com",
        modelId: "gpt-4o-mini",
        isRemote: true,
      }),
      isOfflineMode: () => true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(
      offlineEngine.complete({
        documentId: "doc-2",
        filePath: "a.ts",
        language: "typescript",
        prefix: "const x = ",
        suffix: "",
        maxTokens: 32,
        debounceMs: 0,
      }),
    ).rejects.toThrow(/Offline Mode active/i);
  });

  it("supports Anthropic Messages, Google Gemini generateContent, and /infill fallback to /v1/chat/completions", async () => {
    const seen: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      seen.push({ url, headers: hdrs, body: parsedBody });

      if (url.endsWith("/infill")) {
        return new Response("no fim template in model metadata", { status: 400 });
      }
      if (url.endsWith("/v1/chat/completions")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: "fallback()" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/messages")) {
        return new Response(
          JSON.stringify({ content: [{ type: "text", text: "anthropicOk()" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes(":generateContent")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "geminiOk()" }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const fallbackEngine = new FimEngine({
      resolveRoute: () => ({
        kind: "local-infill",
        baseUrl: "http://127.0.0.1:44112",
        modelId: "gemma-4-e4b",
        isRemote: false,
      }),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const fbRes = await fallbackEngine.complete({
      documentId: "doc-fb",
      filePath: "fb.ts",
      language: "typescript",
      prefix: "const x = ",
      suffix: "",
      maxTokens: 16,
      debounceMs: 0,
    });
    expect(fbRes.completion).toBe("fallback()");

    const anthropicText = await callChatCompletionEndpoint({
      baseUrl: "https://api.anthropic.com",
      modelId: "claude-sonnet-4-20250514",
      wireApi: "anthropic-messages",
      apiKey: "sk-ant-test-key",
      systemPrompt: "sys",
      userPrompt: "usr",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(anthropicText).toBe("anthropicOk()");
    const antReq = seen.find((s) => s.url === "https://api.anthropic.com/v1/messages");
    expect(antReq?.headers["x-api-key"]).toBe("sk-ant-test-key");
    expect(antReq?.headers["anthropic-version"]).toBe("2023-06-01");

    const geminiText = await callChatCompletionEndpoint({
      baseUrl: "https://generativelanguage.googleapis.com",
      modelId: "gemini-2.5-flash",
      wireApi: "google-generative-ai",
      apiKey: "AIza-gem-test-key",
      systemPrompt: "sys",
      userPrompt: "usr",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(geminiText).toBe("geminiOk()");
    const gemReq = seen.find((s) =>
      s.url.startsWith(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      ),
    );
    expect(gemReq?.url).not.toContain("AIza-gem-test-key");
    expect(gemReq?.headers["x-goog-api-key"]).toBe("AIza-gem-test-key");
  });
});
