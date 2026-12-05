import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  detectHostTargetTriple,
  prepareStandaloneBundle,
  resolveSidecarFilename,
} from "../prepare-standalone-bundle.mjs";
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
});
