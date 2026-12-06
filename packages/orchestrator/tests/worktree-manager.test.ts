import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  WorktreeGitError,
  createGitWorktree,
  defaultGitRunner,
  discardGitWorktree,
  getWorktreeDiff,
  mergeGitWorktree,
  runWorktreeTests,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function initTempGitRepo(): Promise<string> {
  const repo = makeTempDir("gaolda-wt-repo-");
  await defaultGitRunner(repo, ["init", "-b", "main"]);
  await defaultGitRunner(repo, ["config", "user.email", "test@gaolda.local"]);
  await defaultGitRunner(repo, ["config", "user.name", "Gaolda Test"]);
  fs.writeFileSync(path.join(repo, "README.md"), "# Demo\nline2\n", "utf8");
  await defaultGitRunner(repo, ["add", "-A"]);
  await defaultGitRunner(repo, ["commit", "-m", "initial commit"]);
  return repo;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("Multi-Repo Git Worktree Manager (Review Focus #2)", () => {
  it("rejects traversal taskIds, excludes .gaolda/worktrees in .git/info/exclude cleanly, computes diffs, runs tests, and squash-merges back to main", async () => {
    const repo = await initTempGitRepo();

    await expect(
      createGitWorktree({ projectId: "p1", repoPath: repo, taskId: "../escape" }),
    ).rejects.toThrow();

    const wt = await createGitWorktree({
      projectId: "p1",
      repoPath: repo,
      taskId: "feat-auth",
    });

    expect(wt.branch).toBe("gaolda/feat-auth");
    expect(wt.baseBranch).toBe("main");
    expect(fs.existsSync(wt.path)).toBe(true);

    // Main repo status remains completely clean (.gaolda/worktrees excluded via .git/info/exclude)
    const { stdout: mainStatus } = await defaultGitRunner(repo, ["status", "--porcelain"]);
    expect(mainStatus.trim()).toBe("");
    const excludeContent = fs.readFileSync(path.join(repo, ".git", "info", "exclude"), "utf8");
    expect(excludeContent).toContain(".gaolda/worktrees/");

    // Edit tracked file & add untracked file inside the isolated worktree
    fs.writeFileSync(path.join(wt.path, "README.md"), "# Demo\nline2\nadded-by-agent\n", "utf8");
    fs.writeFileSync(path.join(wt.path, "auth.ts"), "export const ok = true;\n", "utf8");

    const diff = await getWorktreeDiff(wt);
    expect(diff.files.map((f) => f.path).sort()).toEqual(["README.md", "auth.ts"]);
    expect(diff.totalAdditions).toBeGreaterThanOrEqual(2);

    // Run isolated tests inside the worktree without shell injection
    const testRes = await runWorktreeTests(wt, [process.execPath, "-e", "console.log('wt-ok')"]);
    expect(testRes.passed).toBe(true);
    expect(testRes.stdout).toContain("wt-ok");

    // Squash-merge back into main and verify worktree is removed cleanly
    const mergeRes = await mergeGitWorktree({
      repoPath: repo,
      worktree: wt,
      strategy: "squash",
      commitMessage: "feat: squash auth changes",
    });
    expect(mergeRes.merged).toBe(true);
    expect(mergeRes.commitSha.length).toBeGreaterThanOrEqual(7);
    expect(fs.existsSync(wt.path)).toBe(false);
    expect(fs.readFileSync(path.join(repo, "auth.ts"), "utf8")).toContain("ok = true");
  });

  it("discards an unwanted worktree and deletes its branch without touching main", async () => {
    const repo = await initTempGitRepo();
    const wt = await createGitWorktree({
      projectId: "p1",
      repoPath: repo,
      taskId: "throwaway",
    });
    fs.writeFileSync(path.join(wt.path, "scratch.txt"), "temp", "utf8");

    await discardGitWorktree({ repoPath: repo, worktree: wt });
    expect(fs.existsSync(wt.path)).toBe(false);
    expect(fs.existsSync(path.join(repo, "scratch.txt"))).toBe(false);
  });

  it("Sprint 4: guards non-Git dirs, 0-commit repos, dirty main trees, and auto-aborts merge conflicts", async () => {
    const nonGit = makeTempDir("gaolda-wt-nongit-");
    await expect(
      createGitWorktree({ projectId: "p1", repoPath: nonGit, taskId: "feat-1" }),
    ).rejects.toMatchObject({ code: "NOT_A_GIT_REPO" });

    const unborn = makeTempDir("gaolda-wt-unborn-");
    await defaultGitRunner(unborn, ["init", "-b", "main"]);
    await expect(
      createGitWorktree({ projectId: "p1", repoPath: unborn, taskId: "feat-1" }),
    ).rejects.toMatchObject({ code: "NO_COMMITS" });

    const repo = await initTempGitRepo();
    const wt = await createGitWorktree({ projectId: "p1", repoPath: repo, taskId: "conflict-t" });
    fs.writeFileSync(path.join(wt.path, "README.md"), "# Worktree Version\n", "utf8");

    // Dirty main tree blocks merge cleanly
    fs.writeFileSync(path.join(repo, "dirty.txt"), "unsaved\n", "utf8");
    await expect(
      mergeGitWorktree({ repoPath: repo, worktree: wt, strategy: "squash" }),
    ).rejects.toThrow(WorktreeGitError);
    fs.rmSync(path.join(repo, "dirty.txt"));

    // Conflict on main triggers automatic rollback leaving main clean
    fs.writeFileSync(path.join(repo, "README.md"), "# Main Conflict Version\n", "utf8");
    await defaultGitRunner(repo, ["add", "README.md"]);
    await defaultGitRunner(repo, ["commit", "-m", "main conflict"]);

    await expect(
      mergeGitWorktree({ repoPath: repo, worktree: wt, strategy: "merge" }),
    ).rejects.toMatchObject({ code: "MERGE_CONFLICT" });
    const { stdout: statusAfter } = await defaultGitRunner(repo, ["status", "--porcelain"]);
    expect(statusAfter.trim()).toBe("");
    await discardGitWorktree({ repoPath: repo, worktree: wt });
  });
});
