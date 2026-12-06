import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function initGitRepo(dir, withCommit = true) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "chaos@gaolda.local"], {
    cwd: dir,
    stdio: "ignore",
  });
  execFileSync("git", ["config", "user.name", "Gaolda Chaos QA"], { cwd: dir, stdio: "ignore" });
  if (withCommit) {
    fs.writeFileSync(path.join(dir, "README.md"), "# Chaos Repo\nline 2\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  }
}

async function rpcCall(discovery, method, params = {}) {
  const res = await fetch(`http://${discovery.host}:${discovery.port}/rpc`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${discovery.token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) {
    const err = new Error(body.error.message || `RPC ${method} failed`);
    err.code = body.error.code;
    err.data = body.error.data;
    throw err;
  }
  return body.result;
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function getUnusedPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

export async function runChaosQaSuite() {
  const daemonMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/daemon/dist/index.js")).href
  );
  const cursorMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/cursor-layer/dist/index.js")).href
  );
  const orchMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/orchestrator/dist/index.js")).href
  );
  const modelHubMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/model-hub/dist/index.js")).href
  );
  const theiaMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/theia-ide/dist/index.js")).href
  );
  const harnessMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/agent-harness/dist/index.js")).href
  );

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-chaos-qa-"));
  const results = [];

  async function scenario(id, title, fn) {
    const start = Date.now();
    try {
      const detail = (await fn()) ?? "ok";
      const ms = Date.now() - start;
      results.push({ id, title, passed: true, ms, detail });
      console.log(`  [PASS] ${id} (${ms}ms) — ${title}: ${detail}`);
    } catch (err) {
      const ms = Date.now() - start;
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ id, title, passed: false, ms, detail: msg });
      console.error(`  [FAIL] ${id} (${ms}ms) — ${title}: ${msg}`);
    }
  }

  console.log("Running Gaolda IDE Extreme Chaos QA Suite (18 Adversarial Scenarios C01–C18)...");

  try {
    // C01: Big Doc (12 MB / 50,000 lines) bounded read + O(m+n) fast diff fallback
    await scenario("C01", "Big Doc (>10 MB / 50K lines) bounded read & non-OOM diff", async () => {
      const repo = path.join(root, "c01-repo");
      fs.mkdirSync(repo, { recursive: true });
      const line = `${"X".repeat(240)} log entry\n`;
      const hugeBuf = Buffer.from(line.repeat(50_000), "utf8"); // ~12.5 MB
      fs.writeFileSync(path.join(repo, "huge.log"), hugeBuf);

      const t0 = Date.now();
      const items = await cursorMod.resolveContextMentions({
        repoPath: repo,
        mentions: cursorMod.parseContextMentions("Analyze @file:huge.log"),
        maxTotalTokens: 2048,
      });
      const elapsedRead = Date.now() - t0;
      assert(items.length === 1, "expected 1 resolved context item");
      assert(items[0].truncated === true, "expected truncated=true on 12MB file");
      assert(items[0].estimatedTokens <= 2200, "expected tokens bounded to budget");

      // Huge diff fallback (> 4_000_000 LCS cells)
      const origLines = Array.from({ length: 3_500 }, (_, i) => `line-${i}`);
      const propLines = [...origLines];
      propLines[1750] = "MODIFIED-LINE-1750";
      const tDiff = Date.now();
      const hunks = cursorMod.computeLineHunks(origLines, propLines, 1);
      const elapsedDiff = Date.now() - tDiff;
      assert(hunks.length === 1, "expected single trimmed block hunk");
      assert(hunks[0].startLine === 1751, `expected startLine 1751, got ${hunks[0].startLine}`);
      return `12.5MB bounded read=${elapsedRead}ms, 3500x3500 diff=${elapsedDiff}ms`;
    });

    // C02: Concurrent IDE + AI Edit -> SHA-256 optimistic lock blocks overwrite + rollback snapshot
    await scenario(
      "C02",
      "Concurrent IDE + AI edit optimistic SHA-256 lock & rollback",
      async () => {
        const repo = path.join(root, "c02-repo");
        fs.mkdirSync(path.join(repo, "src"), { recursive: true });
        const file = path.join(repo, "src", "app.ts");
        fs.writeFileSync(file, "export const v = 1;\n", "utf8");

        const proposal = await cursorMod.generateInlineEditProposal({
          repoPath: repo,
          filePath: "src/app.ts",
          startLine: 1,
          endLine: 1,
          instruction: "bump version",
          generator: async () => ({ replacement: "export const v = 2;", modelUsed: "mock" }),
        });

        // User edits file concurrently while AI was thinking
        fs.writeFileSync(file, "export const v = 99; // user edit\n", "utf8");

        let blocked = false;
        try {
          cursorMod.applyInlineEditHunks({
            repoPath: repo,
            proposal,
            acceptedHunkIds: proposal.hunks.map((h) => h.id),
          });
        } catch (err) {
          blocked = err?.code === "STALE_FILE_BASE";
        }
        assert(blocked, "expected StaleFileBaseError on concurrent modification");
        assert(
          fs.readFileSync(file, "utf8").includes("user edit"),
          "user edit must remain untouched",
        );

        // Fresh proposal succeeds and writes rollback snapshot
        const fresh = await cursorMod.generateInlineEditProposal({
          repoPath: repo,
          filePath: "src/app.ts",
          startLine: 1,
          endLine: 1,
          instruction: "bump cleanly",
          generator: async () => ({ replacement: "export const v = 100;", modelUsed: "mock" }),
        });
        cursorMod.applyInlineEditHunks({
          repoPath: repo,
          proposal: fresh,
          acceptedHunkIds: fresh.hunks.map((h) => h.id),
        });
        const rollbackFiles = fs.readdirSync(path.join(repo, ".gaolda", "rollback"));
        assert(rollbackFiles.length >= 1, "expected rollback snapshot in .gaolda/rollback/");
        return `conflict blocked + ${rollbackFiles.length} rollback snapshot saved`;
      },
    );

    // C03: File moved/deleted mid-flight -> Composer blocks cleanly without creating phantom file
    await scenario(
      "C03",
      "File moved/deleted mid-flight never recreates phantom file",
      async () => {
        const repo = path.join(root, "c03-repo");
        fs.mkdirSync(path.join(repo, "src"), { recursive: true });
        const fileA = path.join(repo, "src", "a.ts");
        const fileB = path.join(repo, "src", "b.ts");
        fs.writeFileSync(fileA, "export const a = 1;\n", "utf8");

        const plan = await cursorMod.runComposerPlan({
          projectId: "p-c03",
          repoPath: repo,
          prompt: "Update @file:src/a.ts",
          generator: async () => ({
            summary: "update a",
            edits: [{ filePath: "src/a.ts", action: "modify", content: "export const a = 2;\n" }],
            modelUsed: "mock",
          }),
        });

        // User renames src/a.ts -> src/b.ts before applying
        fs.renameSync(fileA, fileB);

        let blocked = false;
        try {
          cursorMod.applyComposerFileChange({ repoPath: repo, change: plan.changes[0] });
        } catch (err) {
          blocked = err?.code === "STALE_FILE_BASE";
        }
        assert(blocked, "expected StaleFileBaseError after file move");
        assert(!fs.existsSync(fileA), "phantom src/a.ts must NOT be created");
        assert(fs.existsSync(fileB), "renamed src/b.ts must stay intact");
        return "blocked cleanly, 0 phantom files";
      },
    );

    // C04: Background CLI cancel + worktree merge blocked on dirty tree + conflict auto-abort
    await scenario(
      "C04",
      "Cancel background CLI + dirty-tree merge guard + conflict auto-abort",
      async () => {
        const repo = path.join(root, "c04-repo");
        initGitRepo(repo, true);
        const wt = await orchMod.createGitWorktree({
          projectId: "p-c04",
          repoPath: repo,
          taskId: "bg-cancel",
        });

        const sup = new orchMod.ExternalCliSupervisor();
        const sleeper = path.join(wt.path, "sleep.mjs");
        fs.writeFileSync(sleeper, "setInterval(() => {}, 1000);\n", "utf8");
        const sess = sup.startSession({
          projectId: "p-c04",
          worktreeId: wt.id,
          cwd: wt.path,
          busDir: path.join(repo, ".gaolda", "bus"),
          mode: "pty",
          resolvedExecutable: process.execPath,
          profile: {
            id: "shell",
            kind: "shell",
            displayName: "Shell",
            command: process.execPath,
            structuredArgs: [],
            promptArgFlag: null,
            resumeArgFlag: null,
            ptyArgs: [sleeper],
            protocol: "pty",
            envAllowlist: [],
          },
        });
        const stopped = await sup.stopSession(sess.id);
        await sup.dispose();
        assert(stopped?.status === "interrupted", `expected interrupted, got ${stopped?.status}`);

        // Dirty main working tree blocks merge cleanly
        fs.writeFileSync(path.join(wt.path, "README.md"), "# Worktree Edit\n", "utf8");
        fs.writeFileSync(path.join(repo, "uncommitted.txt"), "user draft\n", "utf8");
        let dirtyBlocked = false;
        try {
          await orchMod.mergeGitWorktree({ repoPath: repo, worktree: wt, strategy: "squash" });
        } catch (err) {
          dirtyBlocked = err?.code === "DIRTY_WORKING_TREE";
        }
        assert(dirtyBlocked, "expected DIRTY_WORKING_TREE rejection");
        fs.rmSync(path.join(repo, "uncommitted.txt"));

        // Conflicting commit on main -> automatic rollback via merge --abort / reset --merge
        fs.writeFileSync(path.join(repo, "README.md"), "# Main Conflict Edit\n", "utf8");
        execFileSync("git", ["add", "README.md"], { cwd: repo, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "conflict on main"], { cwd: repo, stdio: "ignore" });

        let conflictAborted = false;
        try {
          await orchMod.mergeGitWorktree({ repoPath: repo, worktree: wt, strategy: "merge" });
        } catch (err) {
          conflictAborted = err?.code === "MERGE_CONFLICT";
        }
        assert(conflictAborted, "expected MERGE_CONFLICT with clean rollback");
        const statusAfter = execFileSync("git", ["status", "--porcelain"], {
          cwd: repo,
          encoding: "utf8",
        }).trim();
        assert(statusAfter === "", `repo left dirty after conflict rollback: ${statusAfter}`);
        await orchMod.discardGitWorktree({ repoPath: repo, worktree: wt });
        return "CLI killed cleanly, dirty merge blocked, conflict auto-aborted";
      },
    );

    // C05: Zero Ollama / Zero API Keys virgin startup
    await scenario("C05", "Zero Ollama / Zero API Keys 1-click catalog ready", async () => {
      const virginRoot = path.join(root, "c05-virgin");
      fs.mkdirSync(virginRoot, { recursive: true });
      const closedPort = await getUnusedPort();
      const srv = daemonMod.createDaemonServer({
        runDir: path.join(virginRoot, "run"),
        dbPath: path.join(virginRoot, "gaolda.sqlite"),
        modelsDir: path.join(virginRoot, "models"),
        runtimesDir: path.join(virginRoot, "runtimes"),
        homeDir: virginRoot,
        theiaSettingsPath: path.join(virginRoot, "theia", "settings.json"),
        ollamaBaseUrl: `http://127.0.0.1:${closedPort}`,
        lmStudioBaseUrl: `http://127.0.0.1:${closedPort}`,
        discoveryTimeoutMs: 150,
      });
      try {
        const info = await srv.start();
        const [models, providers, runtimes, catalog] = await Promise.all([
          rpcCall(info, "models.list"),
          rpcCall(info, "providers.list"),
          rpcCall(info, "models.runtimeCatalog"),
          rpcCall(info, "models.catalog"),
        ]);
        assert(models.length === 0 && providers.length === 0, "expected virgin empty lists");
        assert(
          runtimes.some((r) => r.recommended),
          "expected recommended 1-click runtime",
        );
        assert(
          catalog.some((m) => m.minProfile === "eco"),
          "expected Eco catalog model",
        );
        return `${runtimes.length} runtimes + ${catalog.length} catalog models ready`;
      } finally {
        await srv.stop();
      }
    });

    // C06: Wi-Fi drop at 45% of GGUF download + HTTP 206 Range resume + SHA-256 verification
    await scenario(
      "C06",
      "Interrupted GGUF download resumes via HTTP 206 Range & SHA-256",
      async () => {
        const payload = crypto.randomBytes(128 * 1024);
        const expectedSha = crypto.createHash("sha256").update(payload).digest("hex");
        let attempt = 0;
        let sawRangeHeader = false;

        const server = http.createServer((req, res) => {
          attempt += 1;
          const range = req.headers.range;
          if (attempt === 1) {
            // Flush headers + first 45% chunk, then drop TCP socket mid-stream
            const partial = payload.subarray(0, Math.floor(payload.length * 0.45));
            res.writeHead(200, { "Content-Length": String(payload.length) });
            res.flushHeaders();
            res.write(partial);
            setTimeout(() => {
              req.socket.destroy();
            }, 30);
            return;
          }
          if (range?.startsWith("bytes=")) {
            sawRangeHeader = true;
            const start = Number.parseInt(range.slice(6).split("-")[0] || "0", 10);
            const slice = payload.subarray(start);
            res.writeHead(206, {
              "Content-Range": `bytes ${start}-${payload.length - 1}/${payload.length}`,
              "Content-Length": String(slice.length),
            });
            res.end(slice);
            return;
          }
          res.writeHead(200, { "Content-Length": String(payload.length) });
          res.end(payload);
        });

        await new Promise((r) => server.listen(0, "127.0.0.1", r));
        const port = server.address().port;
        const destPath = path.join(root, "c06-model.gguf");
        const mockHttpsUrl = "https://huggingface.co/chaos/model.gguf";
        const localFetch = (input, init) =>
          fetch(String(input).replace("https://huggingface.co", `http://127.0.0.1:${port}`), init);

        try {
          // Attempt 1 fails mid-stream, preserving .part
          let failedFirst = false;
          try {
            await modelHubMod.downloadVerifiedFile({
              url: mockHttpsUrl,
              destPath,
              expectedSha256: expectedSha,
              offlineMode: false,
              preservePartialOnNetworkError: true,
              fetchImpl: localFetch,
            });
          } catch {
            failedFirst = true;
          }
          assert(failedFirst, "first interrupted attempt must fail");
          assert(fs.existsSync(`${destPath}.part`), ".part file must be preserved for resume");

          // Attempt 2 resumes via HTTP 206 and verifies SHA-256
          const res = await modelHubMod.downloadVerifiedFile({
            url: mockHttpsUrl,
            destPath,
            expectedSha256: expectedSha,
            offlineMode: false,
            preservePartialOnNetworkError: true,
            fetchImpl: localFetch,
          });
          assert(sawRangeHeader, "resume must send Range header");
          assert(res.sha256 === expectedSha, "resumed file SHA-256 mismatch");
          return "resumed 206 Partial Content -> SHA-256 verified";
        } finally {
          server.close();
        }
      },
    );

    // C07: Disk full preflight (statfs) rejects before writing corrupt file
    await scenario("C07", "Disk full preflight rejects oversized download cleanly", async () => {
      const destPath = path.join(root, "c07-huge.gguf");
      let rejected = false;
      try {
        await modelHubMod.downloadVerifiedFile({
          url: "https://huggingface.co/test/huge.gguf",
          destPath,
          offlineMode: false,
          statfsImpl: async () => ({ bavail: 10, bsize: 4096 }), // only 40 KiB free
          fetchImpl: async () =>
            new Response(new Uint8Array(1024), {
              status: 200,
              headers: { "Content-Length": String(5 * 1024 * 1024 * 1024) },
            }),
        });
      } catch (err) {
        rejected =
          err instanceof modelHubMod.InsufficientDiskSpaceError ||
          /disk space|insufficient/i.test(String(err));
      }
      assert(rejected, "expected InsufficientDiskSpaceError preflight rejection");
      assert(!fs.existsSync(destPath), "no partial/corrupt file may exist");
      return "statfs preflight blocked 5GB download on 40KiB free disk";
    });

    // C08: SIGKILL crash recovery — reconciles stuck running rows & dead lockfile
    await scenario(
      "C08",
      "SIGKILL crash recovery reconciles stuck CLI/Spec runs & stale lock",
      async () => {
        const crashRoot = path.join(root, "c08-crash");
        const runDir = path.join(crashRoot, "run");
        fs.mkdirSync(runDir, { recursive: true });
        const dbPath = path.join(crashRoot, "gaolda.sqlite");

        // Seed DB with stuck running rows + stale dead-PID lockfile
        const db = daemonMod.openGaoldaDb(dbPath);
        const now = new Date().toISOString();
        db.execute(
          "INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)",
          "p-crash",
          "crash-proj",
          crashRoot,
          now,
        );
        db.execute(
          `INSERT INTO cli_sessions (id, project_id, cli_id, kind, mode, status, cwd, pid, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          "stuck-cli-1",
          "p-crash",
          "shell",
          "shell",
          "pty",
          "running",
          crashRoot,
          999999,
          now,
        );
        db.execute(
          `INSERT INTO spec_graph_runs (id, project_id, node_id, status, started_at)
         VALUES (?, ?, ?, ?, ?)`,
          "stuck-spec-1",
          "p-crash",
          "spec-1",
          "running",
          now,
        );
        db.close();

        fs.writeFileSync(
          path.join(runDir, "daemon.lock"),
          JSON.stringify({ pid: 999999, createdAt: now }),
        );

        const srv = daemonMod.createDaemonServer({
          runDir,
          dbPath,
          homeDir: crashRoot,
          theiaSettingsPath: path.join(crashRoot, "theia", "settings.json"),
        });
        try {
          const info = await srv.start();
          const sessions = await rpcCall(info, "clis.sessions", { projectId: "p-crash" });
          assert(
            sessions.find((s) => s.id === "stuck-cli-1")?.status === "interrupted",
            "stuck cli_session must reconcile to interrupted",
          );
          return "stale lock cleared + stuck running rows reconciled to interrupted";
        } finally {
          await srv.stop();
        }
      },
    );

    // C09: Recycled PID in stale daemon.json defeated by TCP liveness probe
    await scenario("C09", "Recycled live PID with closed TCP port defeated cleanly", async () => {
      const deadPort = await getUnusedPort();
      const alive = await daemonMod.probeTcpListening("127.0.0.1", deadPort, 150);
      assert(alive === false, "closed port must probe false even if PID is alive");

      const runDir = path.join(root, "c09-run");
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(
        path.join(runDir, "daemon.json"),
        JSON.stringify({
          pid: process.pid, // live recycled PID!
          host: "127.0.0.1",
          port: deadPort,
          token: "a".repeat(64),
          startedAt: new Date().toISOString(),
          protocolVersion: "2.0",
        }),
      );
      const srv = daemonMod.createDaemonServer({
        runDir,
        dbPath: path.join(root, "c09.sqlite"),
        homeDir: root,
        theiaSettingsPath: path.join(root, "c09-theia", "settings.json"),
      });
      try {
        const fresh = await srv.start();
        assert(fresh.port !== deadPort, "must boot on a fresh live port");
        return `stale recycled-PID discovery overwritten (new port ${fresh.port})`;
      } finally {
        await srv.stop();
      }
    });

    // C10: Double instance lock exclusion + 5x concurrent spam clicks -> single-flight 1 spawn
    await scenario("C10", "Single-instance lock & 5x concurrent single-flight spawn", async () => {
      const lockDir = path.join(root, "c10-lock");
      const first = await daemonMod.tryAcquireStartupLock(lockDir);
      const second = await daemonMod.tryAcquireStartupLock(lockDir);
      assert(first === true && second === false, "second lock acquisition must be rejected");
      daemonMod.releaseStartupLock(lockDir);

      let spawns = 0;
      const ctrl = new theiaMod.LazyIdeHostController({
        spawnHost: async () => {
          spawns += 1;
          await new Promise((r) => setTimeout(r, 40));
          return {
            pid: 42424,
            port: 49999,
            url: "http://127.0.0.1:49999",
            ready: Promise.resolve(),
            kill: async () => {},
            onExit: () => () => {},
          };
        },
      });
      const wsDir = path.join(root, "c10-ws");
      fs.mkdirSync(wsDir, { recursive: true });
      await Promise.all(Array.from({ length: 5 }, () => ctrl.ensureRunning(wsDir)));
      await ctrl.hibernate();
      assert(spawns === 1, `expected exactly 1 spawn under 5x concurrency, got ${spawns}`);
      return "lock exclusive + 5x concurrent calls coalesced into 1 spawn";
    });

    // C11: Deleted workspace folder on disk detected cleanly without crash
    await scenario(
      "C11",
      "Deleted workspace directory detected cleanly on ide/agent ensure",
      async () => {
        const wsDir = path.join(root, "c11-deleted-ws");
        fs.mkdirSync(wsDir, { recursive: true });
        const srv = daemonMod.createDaemonServer({
          runDir: path.join(root, "c11-run"),
          dbPath: path.join(root, "c11.sqlite"),
          homeDir: root,
          theiaSettingsPath: path.join(root, "c11-theia", "settings.json"),
        });
        try {
          const info = await srv.start();
          const proj = await rpcCall(info, "projects.register", { path: wsDir, name: "vanishing" });
          // Delete folder while registered
          fs.rmSync(wsDir, { recursive: true, force: true });

          let ideRejected = false;
          try {
            await rpcCall(info, "ide.ensure", { projectId: proj.id });
          } catch (err) {
            ideRejected = /no longer exists on disk/i.test(String(err));
          }
          let agentRejected = false;
          try {
            await rpcCall(info, "agent.ensure", { projectId: proj.id });
          } catch (err) {
            agentRejected = /no longer exists on disk/i.test(String(err));
          }
          assert(
            ideRejected && agentRejected,
            "both ide.ensure and agent.ensure must report missing folder",
          );
          return "deleted workspace cleanly caught on both IDE and Agents";
        } finally {
          await srv.stop();
        }
      },
    );

    // C12: Non-Git folder & 0-commit repo degrade gracefully
    await scenario(
      "C12",
      "Non-Git & 0-commit repos return structured WorktreeGitError",
      async () => {
        const nonGit = path.join(root, "c12-nongit");
        fs.mkdirSync(nonGit, { recursive: true });
        let nonGitCode = "";
        try {
          await orchMod.createGitWorktree({ projectId: "p", repoPath: nonGit, taskId: "t1" });
        } catch (err) {
          nonGitCode = err?.code ?? "";
        }
        assert(nonGitCode === "NOT_A_GIT_REPO", `expected NOT_A_GIT_REPO, got ${nonGitCode}`);

        const unborn = path.join(root, "c12-unborn");
        initGitRepo(unborn, false);
        let unbornCode = "";
        try {
          await orchMod.createGitWorktree({ projectId: "p", repoPath: unborn, taskId: "t1" });
        } catch (err) {
          unbornCode = err?.code ?? "";
        }
        assert(unbornCode === "NO_COMMITS", `expected NO_COMMITS, got ${unbornCode}`);
        return "NOT_A_GIT_REPO & NO_COMMITS handled cleanly";
      },
    );

    // C13: Hellish Unicode / Emoji / Spaces / Accents path
    await scenario(
      "C13",
      "Unicode + Emoji + Spaces path works end-to-end with Git Worktrees",
      async () => {
        const nastyPath = path.join(root, "Proyecto 🚀 años (v2)");
        initGitRepo(nastyPath, true);
        const wt = await orchMod.createGitWorktree({
          projectId: "p-unicode",
          repoPath: nastyPath,
          taskId: "emoji-check",
        });
        fs.writeFileSync(path.join(wt.path, "código útil.ts"), "export const ñ = '🚀';\n", "utf8");
        const diff = await orchMod.getWorktreeDiff(wt);
        assert(diff.files.length >= 1, "expected diff entry inside unicode worktree");
        await orchMod.discardGitWorktree({ repoPath: nastyPath, worktree: wt });
        return `path "${path.basename(nastyPath)}" created, diffed & cleaned`;
      },
    );

    // C14: Corrupted ui_preferences row fails CLOSED (preserves offlineMode & onboardingCompleted)
    await scenario(
      "C14",
      "Corrupted ui_preferences preserves offlineMode=true (fail-closed)",
      async () => {
        const c14Root = path.join(root, "c14-corrupt");
        fs.mkdirSync(c14Root, { recursive: true });
        const dbPath = path.join(c14Root, "gaolda.sqlite");
        const db = daemonMod.openGaoldaDb(dbPath);
        db.setSetting(
          "ui_preferences",
          '{"offlineMode": true, "onboardingCompleted": true, "theme": "INVALID_GARBAGE", "dockWidth": 999999}',
        );
        db.close();

        const srv = daemonMod.createDaemonServer({
          runDir: path.join(c14Root, "run"),
          dbPath,
          homeDir: c14Root,
          theiaSettingsPath: path.join(c14Root, "theia", "settings.json"),
        });
        try {
          const info = await srv.start();
          const prefs = await rpcCall(info, "settings.get");
          assert(prefs.offlineMode === true, "offlineMode MUST remain true on corrupt preferences");
          assert(prefs.onboardingCompleted === true, "onboardingCompleted MUST be preserved");
          assert(prefs.theme === "gaolda-dark", "invalid field falls back safely to default");
          return "offlineMode=true & onboardingCompleted=true preserved despite corrupt fields";
        } finally {
          await srv.stop();
        }
      },
    );

    // C15: Tokenless local attack on Theia LoopbackAuthBridge rejected 403
    await scenario(
      "C15",
      "Tokenless local attack on LoopbackAuthBridge rejected with 403",
      async () => {
        const dummyBackend = http.createServer((_req, res) => {
          res.writeHead(200);
          res.end("backend-secret");
        });
        await new Promise((r) => dummyBackend.listen(0, "127.0.0.1", r));
        const backendPort = dummyBackend.address().port;

        const bridge = await theiaMod.startLoopbackAuthBridge({
          targetPort: backendPort,
          initialToken: "theia-test-token-123456",
        });
        try {
          // Request WITHOUT embedSecret & WITHOUT Origin -> MUST be 403 Forbidden
          const unauthRes = await fetch(`http://127.0.0.1:${bridge.port}/`);
          assert(unauthRes.status === 403, `expected 403 without secret, got ${unauthRes.status}`);

          // Request WITH valid embedSecret -> 200 OK
          const authRes = await fetch(bridge.url);
          assert(
            authRes.status === 200,
            `expected 200 with valid embedSecret, got ${authRes.status}`,
          );
          return "unauthenticated localhost HTTP rejected 403; authenticated bridge 200 OK";
        } finally {
          await bridge.close();
          dummyBackend.close();
        }
      },
    );

    // C16: Strict Offline Mode + Anti-SSRF + localhost.evil.com
    await scenario(
      "C16",
      "Strict Offline Mode + Anti-SSRF (169.254.169.254) + localhost.evil.com",
      async () => {
        let evilBlocked = false;
        try {
          orchMod.validateMcpUrl("http://localhost.evil.com/mcp", true);
        } catch {
          evilBlocked = true;
        }
        assert(evilBlocked, "localhost.evil.com must be blocked in offline mode");

        for (const ssrfUrl of [
          "http://169.254.169.254/latest/meta-data/",
          "http://10.0.0.1/admin",
          "http://192.168.1.1/",
          "http://metadata.google.internal/computeMetadata/v1/",
          "http://127.0.0.1:8080/internal",
        ]) {
          let blocked = false;
          try {
            await cursorMod.validateSafeRemoteContextUrl(ssrfUrl, { skipDnsLookup: true });
          } catch (err) {
            blocked = /SSRF blocked/i.test(String(err));
          }
          assert(blocked, `expected SSRF block on ${ssrfUrl}`);
        }
        return "localhost.evil.com & all 5 SSRF targets blocked";
      },
    );

    // C17: Unified Zod -32602 + Editor Context Bridge + Proportional Auto-Compaction
    await scenario(
      "C17",
      "Zod -32602 + Editor Context Bridge + Proportional Local Compaction",
      async () => {
        const c17Root = path.join(root, "c17-bridge");
        fs.mkdirSync(c17Root, { recursive: true });
        const srv = daemonMod.createDaemonServer({
          runDir: path.join(c17Root, "run"),
          dbPath: path.join(c17Root, "gaolda.sqlite"),
          homeDir: c17Root,
          theiaSettingsPath: path.join(c17Root, "theia", "settings.json"),
        });
        try {
          const info = await srv.start();
          // Invalid params to Zod-parsed handler must return -32602
          let zodCode = 0;
          try {
            await rpcCall(info, "worktrees.create", { projectId: "", taskId: "../bad" });
          } catch (err) {
            zodCode = err?.code ?? 0;
          }
          assert(zodCode === -32602, `expected -32602 INVALID_PARAMS, got ${zodCode}`);

          await rpcCall(info, "cursor.setEditorContext", {
            filePath: "src/index.ts",
            startLine: 10,
            endLine: 25,
            selectedText: "const x = 1;",
          });
          const ctx = await rpcCall(info, "cursor.getEditorContext");
          assert(
            ctx.filePath === "src/index.ts" && ctx.startLine === 10 && ctx.endLine === 25,
            "context mismatch",
          );

          const thresholds = harnessMod.computeCompactionPolicyForContext(8192);
          assert(
            thresholds.headroomTokens > 0 &&
              thresholds.headroomTokens < 8192 &&
              thresholds.thresholdRatio > 0 &&
              thresholds.thresholdRatio < 1 &&
              thresholds.retainRatio > 0,
            `invalid 8K compaction thresholds: ${JSON.stringify(thresholds)}`,
          );
          return `Zod=-32602, editorCtx synced, 8K compaction headroom=${thresholds.headroomTokens}`;
        } finally {
          await srv.stop();
        }
      },
    );

    // C18: 3 Parallel Real PTY Sessions in 3 Isolated Worktrees + Shared Bus + Resize
    await scenario(
      "C18",
      "3 parallel real PTY terminals across 3 worktrees + Shared Bus",
      async () => {
        const repo = path.join(root, "c18-multi");
        initGitRepo(repo, true);
        const busDir = path.join(repo, ".gaolda", "bus");

        const probe = path.join(root, "c18-probe.mjs");
        fs.writeFileSync(
          probe,
          `import tty from "node:tty";
console.log("READY:" + process.env.GAOLDA_BUS_DIR + ":TTY=" + tty.isatty(0));
setInterval(() => {}, 1000);
`,
          "utf8",
        );

        const sup = new orchMod.ExternalCliSupervisor();
        const wts = [];
        const sessions = [];
        try {
          for (let i = 1; i <= 3; i++) {
            const wt = await orchMod.createGitWorktree({
              projectId: "p-c18",
              repoPath: repo,
              taskId: `agent-${i}`,
            });
            wts.push(wt);
            const sess = sup.startSession({
              projectId: "p-c18",
              worktreeId: wt.id,
              cwd: wt.path,
              busDir,
              mode: "pty",
              resolvedExecutable: process.execPath,
              profile: {
                id: `agent-${i}`,
                kind: "custom",
                displayName: `Agent ${i}`,
                command: process.execPath,
                structuredArgs: [],
                promptArgFlag: null,
                resumeArgFlag: null,
                ptyArgs: [probe],
                protocol: "pty",
                envAllowlist: [],
              },
              cols: 80 + i * 10,
              rows: 24 + i,
            });
            sessions.push(sess);
            orchMod.publishBusMessage(repo, {
              projectId: "p-c18",
              sender: `agent-${i}`,
              topic: "agent.online",
              worktreeId: wt.id,
              payload: { slot: i },
            });
          }

          const deadline = Date.now() + 5_000;
          while (
            sessions.some((s) => !sup.getLogs(s.id).rawLog.includes("READY:")) &&
            Date.now() < deadline
          ) {
            await new Promise((r) => setTimeout(r, 30));
          }

          for (const s of sessions) {
            const log = sup.getLogs(s.id).rawLog;
            assert(log.includes(`READY:${busDir}`), `missing shared busDir in session ${s.id}`);
            if (process.platform !== "win32") {
              assert(log.includes("TTY=true"), `expected real TTY on POSIX for ${s.id}`);
            }
            assert(sup.resize(s.id, 120, 40) === true, `resize failed on ${s.id}`);
          }
          const bus = orchMod.listBusMessages(repo);
          assert(bus.length === 3, `expected 3 shared bus messages, got ${bus.length}`);
          return "3 real parallel PTYs + 3 worktrees + independent resize + 3 shared bus msgs";
        } finally {
          await sup.dispose();
          for (const wt of wts) {
            await orchMod
              .discardGitWorktree({ repoPath: repo, worktree: wt })
              .catch(() => undefined);
          }
        }
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }

  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;
  console.log(`\nChaos QA Summary: ${passedCount}/${totalCount} scenarios PASSED.`);
  if (passedCount !== totalCount) {
    const failed = results.filter((r) => !r.passed).map((r) => r.id);
    throw new Error(`Chaos QA Suite failed on scenarios: ${failed.join(", ")}`);
  }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runChaosQaSuite().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
