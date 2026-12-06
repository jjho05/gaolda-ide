import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  SafeTaskIdSchema,
  type WorktreeDiffFile,
  type WorktreeDiffSummary,
  WorktreeDiffSummarySchema,
  type WorktreeEntry,
  WorktreeEntrySchema,
  type WorktreeMergeStrategy,
  type WorktreeTestResult,
  WorktreeTestResultSchema,
} from "@gaolda/contracts";

const execFileAsync = promisify(execFile);

const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const DEFAULT_TEST_TIMEOUT_MS = 120_000;
const WORKTREE_EXCLUDE_LINE = ".gaolda/worktrees/";

export type WorktreeGitErrorCode =
  | "NOT_A_GIT_REPO"
  | "NO_COMMITS"
  | "DIRTY_WORKING_TREE"
  | "MERGE_CONFLICT";

export class WorktreeGitError extends Error {
  readonly code: WorktreeGitErrorCode;

  constructor(code: WorktreeGitErrorCode, message: string) {
    super(message);
    this.name = "WorktreeGitError";
    this.code = code;
  }
}

export interface GitCommandResult {
  stdout: string;
  stderr: string;
}

export type GitRunner = (cwd: string, args: string[]) => Promise<GitCommandResult>;

export async function defaultGitRunner(cwd: string, args: string[]): Promise<GitCommandResult> {
  const { stdout, stderr } = await execFileAsync("git", args, {
    cwd,
    windowsHide: true,
    maxBuffer: GIT_MAX_BUFFER_BYTES,
  });
  return { stdout: String(stdout), stderr: String(stderr) };
}

/**
 * Ensures `.gaolda/worktrees/` is present in `.git/info/exclude` (never dirtying `.gitignore`).
 * Works both for normal repositories and linked worktrees via `git rev-parse --git-common-dir`.
 */
export async function ensureGitInfoExclude(
  repoPath: string,
  gitRunner: GitRunner = defaultGitRunner,
): Promise<string> {
  const { stdout } = await gitRunner(repoPath, ["rev-parse", "--git-common-dir"]);
  const commonDirRaw = stdout.trim();
  const gitCommonDir = path.isAbsolute(commonDirRaw)
    ? commonDirRaw
    : path.resolve(repoPath, commonDirRaw);
  const infoDir = path.join(gitCommonDir, "info");
  const excludePath = path.join(infoDir, "exclude");

  fs.mkdirSync(infoDir, { recursive: true });
  const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, "utf8") : "";
  const lines = existing.split(/\r?\n/).map((line) => line.trim());
  if (!lines.includes(WORKTREE_EXCLUDE_LINE) && !lines.includes(".gaolda/worktrees")) {
    const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    fs.appendFileSync(excludePath, `${prefix}${WORKTREE_EXCLUDE_LINE}\n`, "utf8");
  }
  return excludePath;
}

export interface CreateWorktreeOptions {
  projectId: string;
  repoPath: string;
  taskId: string;
  baseBranch?: string;
  branchPrefix?: string;
  gitRunner?: GitRunner;
}

/**
 * Creates an isolated Git worktree under `<repoPath>/.gaolda/worktrees/<taskId>`
 * on branch `gaolda/<taskId>`, excluding `.gaolda/worktrees/` in `.git/info/exclude`.
 */
export async function createGitWorktree(opts: CreateWorktreeOptions): Promise<WorktreeEntry> {
  const gitRunner = opts.gitRunner ?? defaultGitRunner;
  const repoRoot = path.resolve(opts.repoPath);
  const taskId = SafeTaskIdSchema.parse(opts.taskId);
  const branchPrefix = opts.branchPrefix ?? "gaolda";
  const branch = `${branchPrefix}/${taskId}`;

  // Chaos QA C12 guard: verify repo is an initialized Git repository with at least 1 commit
  try {
    const { stdout: inside } = await gitRunner(repoRoot, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.trim() !== "true") {
      throw new WorktreeGitError(
        "NOT_A_GIT_REPO",
        `Cannot create worktree: "${repoRoot}" is not a Git repository. Run "git init" first.`,
      );
    }
  } catch (err) {
    if (err instanceof WorktreeGitError) throw err;
    throw new WorktreeGitError(
      "NOT_A_GIT_REPO",
      `Cannot create worktree: "${repoRoot}" is not a Git repository. Run "git init" first.`,
    );
  }

  try {
    await gitRunner(repoRoot, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    throw new WorktreeGitError(
      "NO_COMMITS",
      `Cannot create worktree in "${repoRoot}": repository has 0 commits (unborn HEAD). Create an initial commit first.`,
    );
  }

  // Determine base branch if not explicitly supplied
  let baseBranch = opts.baseBranch?.trim();
  if (!baseBranch) {
    const { stdout } = await gitRunner(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
    baseBranch = stdout.trim() || "HEAD";
  }

  await ensureGitInfoExclude(repoRoot, gitRunner);

  const worktreesRoot = path.join(repoRoot, ".gaolda", "worktrees");
  const targetPath = path.resolve(worktreesRoot, taskId);
  const relCheck = path.relative(worktreesRoot, targetPath);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new Error(`Invalid worktree path escape for taskId "${taskId}"`);
  }

  fs.mkdirSync(worktreesRoot, { recursive: true });

  await gitRunner(repoRoot, ["worktree", "add", "-b", branch, targetPath, baseBranch]);

  const now = new Date().toISOString();
  const id = crypto
    .createHash("sha256")
    .update(`${opts.projectId}:${taskId}:${now}`)
    .digest("hex")
    .slice(0, 16);

  return WorktreeEntrySchema.parse({
    id,
    projectId: opts.projectId,
    taskId,
    branch,
    baseBranch,
    path: targetPath,
    status: "active",
    promotedToIde: false,
    createdAt: now,
    updatedAt: now,
  });
}

function parseUnifiedDiffByFile(rawDiff: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!rawDiff.trim()) return map;
  const chunks = rawDiff.split(/(?=^diff --git )/m).filter((c) => c.trim().length > 0);
  for (const chunk of chunks) {
    const match = chunk.match(/^diff --git a\/(.+?) b\/(.+?)$/m);
    if (match?.[2]) {
      map.set(match[2], chunk);
    }
  }
  return map;
}

/**
 * Computes a consolidated diff (committed + staged + unstaged + untracked files)
 * between `baseBranch` and the live state of `worktree.path`.
 */
export async function getWorktreeDiff(
  worktree: WorktreeEntry,
  gitRunner: GitRunner = defaultGitRunner,
): Promise<WorktreeDiffSummary> {
  const wtPath = path.resolve(worktree.path);
  const { stdout: rawDiff } = await gitRunner(wtPath, ["diff", "--no-color", worktree.baseBranch]);
  const { stdout: numstatRaw } = await gitRunner(wtPath, [
    "diff",
    "--numstat",
    worktree.baseBranch,
  ]);
  const { stdout: nameStatusRaw } = await gitRunner(wtPath, [
    "diff",
    "--name-status",
    worktree.baseBranch,
  ]);
  const { stdout: untrackedRaw } = await gitRunner(wtPath, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);

  const patchByFile = parseUnifiedDiffByFile(rawDiff);
  const statusByFile = new Map<string, WorktreeDiffFile["status"]>();

  for (const line of nameStatusRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split("\t");
    const code = parts[0]?.[0] ?? "M";
    const filePath = parts.length >= 3 ? parts[2] : parts[1];
    if (!filePath) continue;
    const mapped: WorktreeDiffFile["status"] =
      code === "A" ? "added" : code === "D" ? "deleted" : code === "R" ? "renamed" : "modified";
    statusByFile.set(filePath, mapped);
  }

  const files: WorktreeDiffFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const line of numstatRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 3) continue;
    const adds = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const dels = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const filePath = parts[2] ?? "";
    if (!filePath) continue;
    totalAdditions += adds;
    totalDeletions += dels;
    files.push({
      path: filePath,
      status: statusByFile.get(filePath) ?? "modified",
      additions: adds,
      deletions: dels,
      patch: patchByFile.get(filePath) ?? "",
    });
  }

  const seenPaths = new Set(files.map((f) => f.path));
  for (const line of untrackedRaw.split(/\r?\n/)) {
    const rel = line.trim();
    if (!rel || seenPaths.has(rel)) continue;
    const abs = path.join(wtPath, rel);
    let content = "";
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        content = fs.readFileSync(abs, "utf8");
      }
    } catch {
      // ignore binary/unreadable
    }
    const lineList = content.length > 0 ? content.split(/\r?\n/) : [];
    totalAdditions += lineList.length;
    const patch =
      lineList.length > 0
        ? `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lineList.length} @@\n${lineList.map((l) => `+${l}`).join("\n")}\n`
        : "";
    files.push({
      path: rel,
      status: "untracked",
      additions: lineList.length,
      deletions: 0,
      patch,
    });
  }

  return WorktreeDiffSummarySchema.parse({
    worktreeId: worktree.id,
    branch: worktree.branch,
    baseBranch: worktree.baseBranch,
    files,
    totalAdditions,
    totalDeletions,
    rawDiff,
  });
}

/**
 * Executes a test command (explicit argv array, shell: false) inside a worktree directory,
 * capturing stdout/stderr with bounded memory and timeout termination.
 */
export async function runWorktreeTests(
  worktree: WorktreeEntry,
  command: readonly string[],
  timeoutMs = DEFAULT_TEST_TIMEOUT_MS,
): Promise<WorktreeTestResult> {
  if (command.length === 0 || !command[0]) {
    throw new Error("Test command must contain an executable at index 0");
  }
  const [exe, ...args] = command;
  const startedAt = Date.now();
  const MAX_CAPTURE_BYTES = 512 * 1024;

  return new Promise<WorktreeTestResult>((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: path.resolve(worktree.path),
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      try {
        child.kill("SIGKILL");
      } catch {
        // already exited
      }
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (stdout.length < MAX_CAPTURE_BYTES) {
        stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      }
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < MAX_CAPTURE_BYTES) {
        stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      }
    });

    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const exitCode = code ?? 1;
      resolve(
        WorktreeTestResultSchema.parse({
          worktreeId: worktree.id,
          command: [...command],
          exitCode,
          stdout,
          stderr,
          durationMs: Math.max(0, Date.now() - startedAt),
          passed: exitCode === 0,
        }),
      );
    });
  });
}

/**
 * Merges a worktree branch back into its base branch using `merge` or `squash` strategy,
 * optionally committing staged changes in the worktree first if `commitMessage` is provided.
 */
export async function mergeGitWorktree(opts: {
  repoPath: string;
  worktree: WorktreeEntry;
  strategy: WorktreeMergeStrategy;
  commitMessage?: string;
  removeAfterMerge?: boolean;
  gitRunner?: GitRunner;
}): Promise<{ merged: true; strategy: WorktreeMergeStrategy; commitSha: string }> {
  const gitRunner = opts.gitRunner ?? defaultGitRunner;
  const repoRoot = path.resolve(opts.repoPath);
  const wtPath = path.resolve(opts.worktree.path);

  // Chaos QA C04 guard: refuse to merge onto a dirty main working tree (ignoring .gaolda/)
  const { stdout: mainStatusRaw } = await gitRunner(repoRoot, ["status", "--porcelain"]);
  const dirtyMainLines = mainStatusRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line.length > 0 && !line.endsWith(" .gaolda/") && !line.includes(" .gaolda/"),
    );
  if (dirtyMainLines.length > 0) {
    throw new WorktreeGitError(
      "DIRTY_WORKING_TREE",
      `Refused to merge "${opts.worktree.branch}": main repository has uncommitted changes (${dirtyMainLines.length} file(s)). Commit or stash them first.`,
    );
  }

  // If the worktree has uncommitted edits, auto-stage & commit them before merging
  const { stdout: statusOut } = await gitRunner(wtPath, ["status", "--porcelain"]);
  if (statusOut.trim().length > 0) {
    await gitRunner(wtPath, ["add", "-A"]);
    await gitRunner(wtPath, [
      "commit",
      "-m",
      opts.commitMessage ?? `feat(worktree): changes from ${opts.worktree.taskId}`,
    ]);
  }

  await gitRunner(repoRoot, ["checkout", opts.worktree.baseBranch]);

  try {
    if (opts.strategy === "squash") {
      await gitRunner(repoRoot, ["merge", "--squash", opts.worktree.branch]);
      await gitRunner(repoRoot, [
        "commit",
        "-m",
        opts.commitMessage ?? `feat: squash merge ${opts.worktree.branch}`,
      ]);
    } else {
      await gitRunner(repoRoot, [
        "merge",
        "--no-ff",
        opts.worktree.branch,
        "-m",
        opts.commitMessage ?? `Merge branch '${opts.worktree.branch}'`,
      ]);
    }
  } catch (err) {
    // Always abort half-applied merge / squash conflict so main repo never stays broken
    await gitRunner(repoRoot, ["merge", "--abort"]).catch(() => undefined);
    await gitRunner(repoRoot, ["reset", "--merge"]).catch(() => undefined);
    const detail = err instanceof Error ? err.message : String(err);
    throw new WorktreeGitError(
      "MERGE_CONFLICT",
      `Merge conflict while merging "${opts.worktree.branch}" into "${opts.worktree.baseBranch}". Working tree was automatically rolled back cleanly. (${detail})`,
    );
  }

  const { stdout: headSha } = await gitRunner(repoRoot, ["rev-parse", "HEAD"]);

  if (opts.removeAfterMerge !== false) {
    await discardGitWorktree({
      repoPath: repoRoot,
      worktree: opts.worktree,
      deleteBranch: true,
      gitRunner,
    });
  }

  return {
    merged: true,
    strategy: opts.strategy,
    commitSha: headSha.trim(),
  };
}

/**
 * Removes a Git worktree cleanly (`git worktree remove --force`) and deletes its local branch.
 */
export async function discardGitWorktree(opts: {
  repoPath: string;
  worktree: WorktreeEntry;
  deleteBranch?: boolean;
  gitRunner?: GitRunner;
}): Promise<void> {
  const gitRunner = opts.gitRunner ?? defaultGitRunner;
  const repoRoot = path.resolve(opts.repoPath);
  const wtPath = path.resolve(opts.worktree.path);

  if (fs.existsSync(wtPath)) {
    try {
      await gitRunner(repoRoot, ["worktree", "remove", "--force", wtPath]);
    } catch {
      fs.rmSync(wtPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      await gitRunner(repoRoot, ["worktree", "prune"]).catch(() => undefined);
    }
  } else {
    await gitRunner(repoRoot, ["worktree", "prune"]).catch(() => undefined);
  }

  if (opts.deleteBranch !== false) {
    await gitRunner(repoRoot, ["branch", "-D", opts.worktree.branch]).catch(() => undefined);
  }
}
