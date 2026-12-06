import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  InvalidVsixError,
  StaleFileBaseError,
  applyComposerFileChange,
  applyInlineEditHunks,
  buildStoredZipBuffer,
  computeLineHunks,
  generateInlineEditProposal,
  installLocalVsix,
  removeInstalledVsix,
  runComposerPlan,
  validateSafeRemoteContextUrl,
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

describe("Inline Edit Cmd/Ctrl+K & Composer (Review Focus #4)", () => {
  it("generates per-block hunks, applies only accepted hunks, and rejects stale base hashes", async () => {
    const repo = makeTempDir("gaolda-inline-");
    const target = path.join(repo, "calc.ts");
    fs.writeFileSync(
      target,
      ["const a = 1;", "const b = 2;", "const c = 3;", "const d = 4;"].join("\n"),
      "utf8",
    );

    const proposal = await generateInlineEditProposal({
      repoPath: repo,
      filePath: "calc.ts",
      startLine: 1,
      endLine: 4,
      instruction: "Double a and d",
      generator: async () => ({
        replacement: ["const a = 2;", "const b = 2;", "const c = 3;", "const d = 8;"].join("\n"),
        modelUsed: "qwen-3b",
      }),
    });

    expect(proposal.hunks).toHaveLength(2);
    // Accept only the first hunk, reject the second
    const firstHunkId = proposal.hunks[0]?.id ?? "";
    const applied = applyInlineEditHunks({
      repoPath: repo,
      proposal,
      acceptedHunkIds: [firstHunkId],
    });
    expect(applied.appliedCount).toBe(1);
    expect(fs.readFileSync(target, "utf8")).toBe(
      ["const a = 2;", "const b = 2;", "const c = 3;", "const d = 4;"].join("\n"),
    );

    // Re-applying with stale baseHash fails safely instead of clobbering edits
    expect(() =>
      applyInlineEditHunks({
        repoPath: repo,
        proposal,
        acceptedHunkIds: [proposal.hunks[1]?.id ?? ""],
      }),
    ).toThrow(StaleFileBaseError);
  });

  it("plans and applies multi-file Composer changes with @file context", async () => {
    const repo = makeTempDir("gaolda-composer-");
    fs.writeFileSync(path.join(repo, "app.ts"), "export const v = 1;\n", "utf8");

    const plan = await runComposerPlan({
      projectId: "proj-1",
      repoPath: repo,
      prompt: "Bump version in @file:app.ts and create notes.txt",
      offlineMode: true,
      generator: async ({ contextItems }) => {
        expect(contextItems[0]?.content).toContain("v = 1");
        return {
          summary: "Bumped version and added notes",
          modelUsed: "local-qwen",
          edits: [
            { filePath: "app.ts", action: "modify", content: "export const v = 2;\n" },
            { filePath: "notes.txt", action: "create", content: "v2 ready\n" },
          ],
        };
      },
    });

    expect(plan.changes).toHaveLength(2);
    for (const change of plan.changes) {
      applyComposerFileChange({ repoPath: repo, change });
    }
    expect(fs.readFileSync(path.join(repo, "app.ts"), "utf8")).toContain("v = 2");
    expect(fs.readFileSync(path.join(repo, "notes.txt"), "utf8")).toContain("v2 ready");
  });

  it("Sprint 4: uses O(m+n) fast diff fallback for huge files, tracks '+' hunk line offset drift, saves rollback snapshots, and blocks SSRF URLs", async () => {
    const repo = makeTempDir("gaolda-s4-cursor-");
    const target = path.join(repo, "multi.ts");
    fs.writeFileSync(
      target,
      ["line1", "line2", "line3", "line4", "line5", "line6"].join("\n"),
      "utf8",
    );

    // Multi-hunk diff checks cumulative '+' line offset drift
    const plan = await runComposerPlan({
      projectId: "proj-s4",
      repoPath: repo,
      prompt: "Edit @file:multi.ts",
      offlineMode: true,
      generator: async () => ({
        summary: "Insert lines in hunk 1 and edit hunk 2",
        modelUsed: "mock",
        edits: [
          {
            filePath: "multi.ts",
            action: "modify",
            content: [
              "line1",
              "extraA",
              "extraB",
              "line2",
              "line3",
              "line4",
              "line5",
              "line6_mod",
            ].join("\n"),
          },
        ],
      }),
    });

    // First hunk inserts 2 lines (+2 offset); second hunk at original line 6 must show +8,1
    expect(plan.changes[0]?.diffPreview).toContain("@@ -6,1 +8,1 @@");

    // Apply saves rollback backup in .gaolda/rollback/
    const firstChange = plan.changes[0];
    expect(firstChange).toBeDefined();
    if (firstChange) {
      applyComposerFileChange({ repoPath: repo, change: firstChange });
    }
    const rollbacks = fs.readdirSync(path.join(repo, ".gaolda", "rollback"));
    expect(rollbacks.length).toBeGreaterThanOrEqual(1);

    // Huge file (> 4M cells) completes fast via trimmed single-block fallback
    const hugeOrig = Array.from({ length: 2500 }, (_, i) => `row-${i}`);
    const hugeProp = [...hugeOrig];
    hugeProp[1200] = "row-1200-edited";
    const hunks = computeLineHunks(hugeOrig, hugeProp, 1);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.startLine).toBe(1201);

    // Anti-SSRF blocks cloud metadata & private LAN hosts
    await expect(
      validateSafeRemoteContextUrl("http://169.254.169.254/latest/meta-data/", {
        skipDnsLookup: true,
      }),
    ).rejects.toThrow(/SSRF blocked/i);
    await expect(
      validateSafeRemoteContextUrl("http://10.0.0.5/secret", { skipDnsLookup: true }),
    ).rejects.toThrow(/SSRF blocked/i);
  });
});

describe("Offline .vsix Installer (Review Focus #3)", () => {
  it("installs a valid offline .vsix into pluginsDir and rejects Zip-Slip traversal or corrupt archives", () => {
    const dir = makeTempDir("gaolda-vsix-");
    const pluginsDir = path.join(dir, "plugins");

    // 1. Valid VSIX
    const validBuf = buildStoredZipBuffer([
      {
        name: "extension/package.json",
        data: Buffer.from(
          JSON.stringify({
            publisher: "gaolda",
            name: "sample-ext",
            version: "1.2.0",
            displayName: "Sample Offline Extension",
            description: "Works offline",
          }),
        ),
      },
      {
        name: "extension/index.js",
        data: Buffer.from("module.exports = {};\n"),
      },
    ]);
    const validPath = path.join(dir, "sample.vsix");
    fs.writeFileSync(validPath, validBuf);

    const installed = installLocalVsix({ vsixPath: validPath, pluginsDir });
    expect(installed.id).toBe("gaolda.sample-ext");
    expect(installed.version).toBe("1.2.0");
    expect(fs.existsSync(path.join(installed.installPath, "extension", "index.js"))).toBe(true);
    expect(removeInstalledVsix(installed.installPath, pluginsDir)).toBe(true);
    expect(fs.existsSync(installed.installPath)).toBe(false);

    // 2. Zip-Slip attack archive MUST be rejected before writing outside pluginsDir
    const evilBuf = buildStoredZipBuffer([
      {
        name: "extension/package.json",
        data: Buffer.from(JSON.stringify({ publisher: "evil", name: "slip", version: "0.0.1" })),
      },
      {
        name: "../../pwned.txt",
        data: Buffer.from("hacked"),
      },
    ]);
    const evilPath = path.join(dir, "evil.vsix");
    fs.writeFileSync(evilPath, evilBuf);
    expect(() => installLocalVsix({ vsixPath: evilPath, pluginsDir })).toThrow(InvalidVsixError);
    expect(fs.existsSync(path.join(dir, "pwned.txt"))).toBe(false);

    // 3. Corrupt non-ZIP file
    const badPath = path.join(dir, "bad.vsix");
    fs.writeFileSync(badPath, "not a zip file");
    expect(() => installLocalVsix({ vsixPath: badPath, pluginsDir })).toThrow(InvalidVsixError);
  });
});
