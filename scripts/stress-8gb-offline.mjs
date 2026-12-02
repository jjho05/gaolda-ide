import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateRamBudget } from "./bench-ram.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function roundMb(bytes) {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

function initTempGitRepo(repoDir) {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "stress@gaolda.local"], {
    cwd: repoDir,
    stdio: "ignore",
  });
  execFileSync("git", ["config", "user.name", "Gaolda Stress"], {
    cwd: repoDir,
    stdio: "ignore",
  });
  fs.writeFileSync(path.join(repoDir, "README.md"), "# Gaolda 8GB Eco Stress Repo\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-q", "-m", "chore: initial commit"], {
    cwd: repoDir,
    stdio: "ignore",
  });
}

async function rpcCall(discovery, method, params = {}) {
  const res = await fetch(`http://${discovery.host}:${discovery.port}/rpc`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${discovery.token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
  });
  const payload = await res.json();
  if (payload.error) {
    const err = new Error(payload.error.message || `RPC ${method} failed`);
    err.code = payload.error.code;
    throw err;
  }
  return payload.result;
}

/**
 * Runs the Milestone 4 8 GB RAM Eco & 100% Offline rehearsal suite against a real
 * isolated `createDaemonServer` instance.
 */
export async function runStress8gbOfflineSuite() {
  const daemonDistPath = path.join(REPO_ROOT, "packages", "daemon", "dist", "index.js");
  if (!fs.existsSync(daemonDistPath)) {
    throw new Error(
      `Built daemon bundle not found at ${daemonDistPath}. Run "pnpm build" before running stress:8gb.`,
    );
  }

  const { createDaemonServer } = await import(pathToFileURL(daemonDistPath).href);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-stress-8gb-"));
  const runDir = path.join(root, "run");
  const repoAlpha = path.join(root, "repo-alpha");
  const repoBeta = path.join(root, "repo-beta");
  const checks = [];

  const recordCheck = (name, passed, detail) => {
    checks.push({ name, passed, detail });
    if (!passed) {
      throw new Error(`Stress check failed [${name}]: ${detail}`);
    }
  };

  let srv = null;
  const startedAt = Date.now();

  try {
    initTempGitRepo(repoAlpha);
    initTempGitRepo(repoBeta);

    srv = createDaemonServer({
      runDir,
      dbPath: path.join(root, "gaolda.sqlite"),
      modelsDir: path.join(root, "models"),
      runtimesDir: path.join(root, "runtimes"),
      pluginsDir: path.join(root, "plugins"),
      userSkillsDir: path.join(root, "user-skills"),
      homeDir: root,
      theiaSettingsPath: path.join(root, "theia-settings.json"),
    });

    const discovery = await srv.start();

    // 1. Enforce Eco 8 GB profile & 100% Offline Mode
    const hw = await rpcCall(discovery, "hardware.setProfile", { profile: "eco" });
    recordCheck(
      "eco-profile-caps",
      hw.activeProfile === "eco" &&
        hw.ramCapsMb.appHardMax <= 200 &&
        hw.ramCapsMb.ideHardMax <= 600,
      `activeProfile=${hw.activeProfile}, appHardMax=${hw.ramCapsMb.appHardMax}MiB, ideHardMax=${hw.ramCapsMb.ideHardMax}MiB`,
    );

    const prefs = await rpcCall(discovery, "settings.set", { offlineMode: true });
    recordCheck(
      "offline-mode-enabled",
      prefs.offlineMode === true,
      `offlineMode=${prefs.offlineMode}`,
    );

    // 2. Multi-repo registration under Eco profile
    const projAlpha = await rpcCall(discovery, "projects.register", {
      name: "stress-alpha",
      path: repoAlpha,
    });
    const projBeta = await rpcCall(discovery, "projects.register", {
      name: "stress-beta",
      path: repoBeta,
    });
    const projects = await rpcCall(discovery, "projects.list", {});
    recordCheck(
      "multi-repo-registry",
      projects.length === 2 && Boolean(projAlpha.id) && Boolean(projBeta.id),
      `registered=${projects.length}`,
    );

    // 3. Dual Spec Graph — Navigator → Executable DAG under Eco concurrency cap (1 worker)
    await rpcCall(discovery, "specs.create", {
      projectId: projAlpha.id,
      id: "spec-db",
      title: "Database Schema",
    });
    await rpcCall(discovery, "specs.create", {
      projectId: projAlpha.id,
      id: "spec-api",
      title: "API Layer",
      dependsOn: ["spec-db"],
    });
    await rpcCall(discovery, "specs.create", {
      projectId: projAlpha.id,
      id: "spec-ui",
      title: "UI Shell",
      dependsOn: ["spec-api"],
    });
    await rpcCall(discovery, "specs.create", {
      projectId: projAlpha.id,
      id: "spec-qa",
      title: "Offline Verification",
      dependsOn: ["spec-ui"],
    });

    const dagSnap = await rpcCall(discovery, "specs.setMode", {
      projectId: projAlpha.id,
      mode: "dag",
    });
    recordCheck(
      "spec-graph-topological-and-eco-cap",
      dagSnap.mode === "dag" &&
        dagSnap.maxParallelWorkers === 1 &&
        dagSnap.cyclePaths.length === 0 &&
        dagSnap.topologicalOrder.join(">") === "spec-db>spec-api>spec-ui>spec-qa",
      `maxParallelWorkers=${dagSnap.maxParallelWorkers}, order=${dagSnap.topologicalOrder.join(" -> ")}`,
    );

    const dispatchRes = await rpcCall(discovery, "specs.dispatchReady", {
      projectId: projAlpha.id,
    });
    recordCheck(
      "eco-single-worker-dispatch",
      dispatchRes.dispatchedNodeIds.length === 1 && dispatchRes.dispatchedNodeIds[0] === "spec-db",
      `dispatched=${JSON.stringify(dispatchRes.dispatchedNodeIds)}`,
    );

    // Verify bidirectional Markdown writeback persisted status: running and worktree
    const specDbMarkdown = fs.readFileSync(
      path.join(repoAlpha, ".gaolda", "specs", "spec-db.md"),
      "utf8",
    );
    recordCheck(
      "spec-bidirectional-markdown",
      specDbMarkdown.includes("status: running") && specDbMarkdown.includes("worktree:"),
      "spec-db.md frontmatter updated atomically",
    );

    // 4. Browser Preview On-Demand — 0 MB at rest + fail-closed Offline Mode block on remote URLs
    const browserStatus = await rpcCall(discovery, "browser.status", {});
    recordCheck(
      "browser-zero-ram-at-rest",
      browserStatus.state === "stopped" && browserStatus.pid === null,
      `state=${browserStatus.state}, pid=${browserStatus.pid}`,
    );

    let blockedRemoteOffline = false;
    try {
      await rpcCall(discovery, "browser.launch", { url: "https://example.com" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      blockedRemoteOffline = /offline|loopback|local/i.test(msg);
    }
    recordCheck(
      "offline-fail-closed-browser-guard",
      blockedRemoteOffline,
      "remote https://example.com rejected while offlineMode=true",
    );

    // 5. Measure resident memory against Eco App budget
    const rssMb = roundMb(process.memoryUsage().rss);
    const budget = evaluateRamBudget("app", rssMb, "eco");
    recordCheck(
      "eco-memory-budget",
      budget.status !== "fail",
      `daemon+harness RSS=${budget.rssMb} MiB (target <= ${budget.targetMb} MiB, hardMax <= ${budget.hardMaxMb} MiB) -> ${budget.status}`,
    );

    return {
      ok: true,
      profile: "eco",
      offlineMode: true,
      durationMs: Date.now() - startedAt,
      memory: budget,
      checks,
    };
  } finally {
    if (srv) {
      await srv.stop();
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(
      "Usage: node scripts/stress-8gb-offline.mjs [--json]\nRuns Milestone 4 8 GB Eco & 100% Offline rehearsal suite.\n",
    );
    process.exit(0);
  }
  const asJson = args.includes("--json");
  runStress8gbOfflineSuite()
    .then((report) => {
      if (asJson) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Gaolda 8 GB Eco & 100% Offline Rehearsal: PASS (${report.checks.length} checks, ${report.durationMs}ms)\n`,
        );
        for (const check of report.checks) {
          process.stdout.write(`  [PASS] ${check.name}: ${check.detail}\n`);
        }
      }
      process.exit(0);
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      if (asJson) {
        process.stderr.write(`${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
      } else {
        process.stderr.write(`Gaolda 8 GB Eco & 100% Offline Rehearsal: FAIL\n  ${message}\n`);
      }
      process.exit(1);
    });
}
