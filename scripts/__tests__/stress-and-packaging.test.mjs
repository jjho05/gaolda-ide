import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  detectHostTargetTriple,
  prepareStandaloneBundle,
  resolveSidecarFilename,
  stripNonRuntimeArtifacts,
} from "../prepare-standalone-bundle.mjs";
import {
  applyReleaseVersion,
  compareSemver,
  computeNextReleaseTag,
  parseReleaseVersion,
} from "../set-release-version.mjs";
import { runStress8gbOfflineSuite } from "../stress-8gb-offline.mjs";

describe("Milestone 4 standalone packaging & 8 GB Eco stress scripts", () => {
  it("resolves cross-OS target triples and Tauri externalBin sidecar filenames", () => {
    assert.equal(detectHostTargetTriple("darwin", "arm64"), "aarch64-apple-darwin");
    assert.equal(detectHostTargetTriple("darwin", "x64"), "x86_64-apple-darwin");
    assert.equal(detectHostTargetTriple("linux", "x64"), "x86_64-unknown-linux-gnu");
    assert.equal(detectHostTargetTriple("linux", "arm64"), "aarch64-unknown-linux-gnu");
    assert.equal(detectHostTargetTriple("win32", "x64"), "x86_64-pc-windows-msvc");
    assert.equal(detectHostTargetTriple("win32", "arm64"), "aarch64-pc-windows-msvc");

    assert.equal(
      resolveSidecarFilename("aarch64-apple-darwin"),
      "gaolda-node-aarch64-apple-darwin",
    );
    assert.equal(
      resolveSidecarFilename("aarch64-unknown-linux-gnu"),
      "gaolda-node-aarch64-unknown-linux-gnu",
    );
    assert.equal(
      resolveSidecarFilename("x86_64-pc-windows-msvc"),
      "gaolda-node-x86_64-pc-windows-msvc.exe",
    );
    assert.equal(
      resolveSidecarFilename("aarch64-pc-windows-msvc"),
      "gaolda-node-aarch64-pc-windows-msvc.exe",
    );
  });

  it("reports missing workspace build artifacts and stages standalone sidecar + manifest cleanly when present", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-stage-test-"));
    try {
      const missingRes = prepareStandaloneBundle({
        repoRoot: tmp,
        targetTriple: "x86_64-unknown-linux-gnu",
        nodeBinaryPath: path.join(tmp, "fake-node"),
        checkOnly: true,
      });
      assert.equal(missingRes.ok, false);
      assert.ok(missingRes.missing.includes("packages/daemon/dist/index.js"));
      assert.ok(missingRes.missing.some((m) => m.startsWith("node-binary:")));

      const requiredFiles = [
        "packages/daemon/dist/index.js",
        "packages/app-ui/dist/index.html",
        "packages/theia-ide/dist/index.js",
        "packages/theia-ide/lib/backend/main.js",
        "apps/desktop/src-tauri/tauri.conf.json",
        "fake-node",
      ];
      for (const rel of requiredFiles) {
        const full = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, `stub:${rel}\n`, "utf8");
      }

      const staged = prepareStandaloneBundle({
        repoRoot: tmp,
        targetTriple: "aarch64-apple-darwin",
        nodeBinaryPath: path.join(tmp, "fake-node"),
        checkOnly: false,
      });
      assert.equal(staged.ok, true);
      assert.equal(fs.existsSync(staged.sidecarDestPath), true);
      assert.equal(fs.existsSync(staged.manifestDestPath), true);

      const parsedManifest = JSON.parse(fs.readFileSync(staged.manifestDestPath, "utf8"));
      assert.equal(parsedManifest.milestone, 4);
      assert.equal(parsedManifest.targetTriple, "aarch64-apple-darwin");
      assert.equal(parsedManifest.sidecar.filename, "gaolda-node-aarch64-apple-darwin");
      assert.equal(parsedManifest.artifacts.length, 5);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("executes 8 GB Eco & 100% Offline rehearsal suite when daemon dist is built", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const daemonDist = path.join(repoRoot, "packages", "daemon", "dist", "index.js");
    if (!fs.existsSync(daemonDist)) {
      await assert.rejects(() => runStress8gbOfflineSuite(), /Built daemon bundle not found/);
      return;
    }

    const report = await runStress8gbOfflineSuite();
    assert.equal(report.ok, true);
    assert.equal(report.profile, "eco");
    assert.equal(report.offlineMode, true);
    assert.notEqual(report.memory.status, "fail");
    assert.ok(report.checks.every((check) => check.passed));
  });

  it("validates and syncs release SemVer tags across Tauri, Cargo, and desktop manifests", () => {
    assert.equal(parseReleaseVersion("v0.2.0"), "0.2.0");
    assert.equal(parseReleaseVersion("refs/tags/v1.0.0-rc.1"), "1.0.0-rc.1");
    assert.throws(() => parseReleaseVersion("main"), /Invalid SemVer/);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-version-sync-"));
    try {
      fs.mkdirSync(path.join(tmp, "apps", "desktop", "src-tauri"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "package.json"),
        `${JSON.stringify({ name: "gaolda-ide", version: "0.1.0-alpha.1" }, null, 2)}\n`,
      );
      fs.writeFileSync(
        path.join(tmp, "apps", "desktop", "package.json"),
        `${JSON.stringify({ name: "@gaolda/desktop", version: "0.1.0-alpha.1" }, null, 2)}\n`,
      );
      fs.writeFileSync(
        path.join(tmp, "apps", "desktop", "src-tauri", "tauri.conf.json"),
        `${JSON.stringify({ productName: "Gaolda IDE", version: "0.1.0" }, null, 2)}\n`,
      );
      fs.writeFileSync(
        path.join(tmp, "apps", "desktop", "src-tauri", "Cargo.toml"),
        '[package]\nname = "gaolda-desktop"\nversion = "0.1.0"\n\n[dependencies]\nserde = "1"\n',
      );

      const res = applyReleaseVersion({ repoRoot: tmp, rawVersion: "v0.2.5" });
      assert.equal(res.ok, true);
      assert.equal(res.version, "0.2.5");
      assert.equal(res.updatedFiles.length, 4);

      const tauriConf = JSON.parse(
        fs.readFileSync(path.join(tmp, "apps", "desktop", "src-tauri", "tauri.conf.json"), "utf8"),
      );
      assert.equal(tauriConf.version, "0.2.5");

      const cargoToml = fs.readFileSync(
        path.join(tmp, "apps", "desktop", "src-tauri", "Cargo.toml"),
        "utf8",
      );
      assert.match(cargoToml, /version = "0\.2\.5"/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("prunes source maps, foreign prebuilds, non-runtime docs/src while keeping Monaco libs and dsh skills", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-prune-test-"));
    try {
      const keepFiles = [
        "dist/index.js",
        "node_modules/@gaolda/theia-ide/dist/index.js",
        "node_modules/@gaolda/theia-ide/lib/backend/main.js",
        "node_modules/better-sqlite3/prebuilds/darwin-arm64.node",
        "node_modules/node-pty/prebuilds/darwin-arm64/pty.node",
        "node_modules/@deepseek-ai/dsh-experimental-cua-macos/native/bin/darwin-arm64/helper",
        "node_modules/@theia/monaco-editor-core/esm/vs/editor/editor.api.d.ts",
        "node_modules/@deepseek-ai/dsh-skill-office/assets/office-xlsx/SKILL.md",
        "node_modules/@deepseek-ai/dsh/docs/locate-docs.md",
        "node_modules/@deepseek-ai/dsh-experimental-inspector/lib/devtools/models/issues/issue.md",
        "node_modules/some-pkg/index.js",
      ];
      const dropFiles = [
        "dist/index.js.map",
        "dist/index.d.ts",
        "node_modules/.pnpm/lock.yaml",
        "node_modules/.bin/tsc",
        "node_modules/@gaolda/theia-ide/src/index.ts",
        "node_modules/@gaolda/theia-ide/tests/index.test.ts",
        "node_modules/@gaolda/theia-ide/tsconfig.json",
        "node_modules/better-sqlite3/prebuilds/win32-x64.node",
        "node_modules/better-sqlite3/prebuilds/linux-x64.node",
        "node_modules/better-sqlite3/prebuilds/linuxmusl-x64.node",
        "node_modules/node-pty/prebuilds/win32-x64/conpty.node",
        "node_modules/node-pty/prebuilds/darwin-x64/pty.node",
        "node_modules/bare-fs/prebuilds/android-arm64/bare-fs.bare",
        "node_modules/@deepseek-ai/dsh-experimental-cua-macos/native/bin/darwin-x64/helper",
        "node_modules/openai/index.d.mts",
        "node_modules/openai/README.md",
        "node_modules/some-pkg/docs/guide.md",
        "node_modules/some-pkg/__tests__/unit.test.js",
        "node_modules/some-pkg/dist/index.js.map",
      ];

      for (const rel of [...keepFiles, ...dropFiles]) {
        const full = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, `stub:${rel}\n`, "utf8");
      }

      stripNonRuntimeArtifacts(tmp, "aarch64-apple-darwin");

      for (const rel of keepFiles) {
        assert.equal(fs.existsSync(path.join(tmp, rel)), true, `expected kept file: ${rel}`);
      }
      for (const rel of dropFiles) {
        assert.equal(fs.existsSync(path.join(tmp, rel)), false, `expected pruned file: ${rel}`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("computes automatic next SemVer tags across empty repos, existing tags, prereleases, and custom overrides", () => {
    assert.ok(compareSemver("0.2.0", "0.2.0-rc.1") > 0);
    assert.ok(compareSemver("0.2.0-rc.2", "0.2.0-rc.10") < 0);
    assert.ok(compareSemver("0.10.0", "0.2.9") > 0);

    assert.deepEqual(
      computeNextReleaseTag({ bump: "patch", existingTags: [], fallbackBaseVersion: "0.1.0" }),
      { tag: "v0.1.1", version: "0.1.1", baseVersion: "0.1.0" },
    );
    assert.deepEqual(
      computeNextReleaseTag({ bump: "minor", existingTags: [], fallbackBaseVersion: "0.1.0" }),
      { tag: "v0.2.0", version: "0.2.0", baseVersion: "0.1.0" },
    );
    assert.deepEqual(
      computeNextReleaseTag({
        bump: "patch",
        existingTags: ["v0.1.0", "v0.2.9", "v0.10.0", "random-note"],
      }),
      { tag: "v0.10.1", version: "0.10.1", baseVersion: "0.10.0" },
    );
    assert.deepEqual(
      computeNextReleaseTag({
        bump: "patch",
        existingTags: ["v0.2.0-rc.1"],
      }),
      { tag: "v0.2.0", version: "0.2.0", baseVersion: "0.2.0-rc.1" },
    );
    assert.deepEqual(
      computeNextReleaseTag({
        bump: "major",
        existingTags: ["v0.10.3"],
      }),
      { tag: "v1.0.0", version: "1.0.0", baseVersion: "0.10.3" },
    );
    assert.deepEqual(
      computeNextReleaseTag({
        bump: "patch",
        existingTags: ["v0.1.0"],
        customTag: "0.3.0",
      }),
      { tag: "v0.3.0", version: "0.3.0", baseVersion: "0.3.0" },
    );
    assert.throws(() => computeNextReleaseTag({ bump: "nightly" }), /Invalid bump kind/);
  });
});
