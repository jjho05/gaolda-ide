import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FimEngine, parseContextMentions, resolveContextMentions } from "../src/index.js";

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

    const engine = new FimEngine({
      resolveRoute: () => ({
        kind: "local-infill",
        baseUrl: "http://127.0.0.1:44111",
        modelId: "qwen-1.5b-fim",
        isRemote: false,
      }),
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

    // Repeating exact same prefix/suffix hits LRU cache without another fetch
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
});
