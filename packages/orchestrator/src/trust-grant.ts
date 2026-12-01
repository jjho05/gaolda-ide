import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type TrustArtifact,
  type TrustArtifactKind,
  type TrustGrantState,
  TrustGrantStateSchema,
} from "@gaolda/contracts";

/**
 * Error thrown when an operation requires an active Repository Trust Grant
 * (e.g. executing repo MCP servers, hooks, custom harnesses, or repo SKILL.md scripts).
 */
export class RepositoryUntrustedError extends Error {
  readonly code = "REPO_UNTRUSTED";
  readonly projectId: string;
  readonly trustState: TrustGrantState;

  constructor(projectId: string, trustState: TrustGrantState, action: string) {
    const reason =
      trustState.status === "stale"
        ? "Repository trust-sensitive files changed since approval; re-approval is required."
        : "Repository has not been granted trust yet.";
    super(`Blocked "${action}" for project ${projectId}: ${reason}`);
    this.name = "RepositoryUntrustedError";
    this.projectId = projectId;
    this.trustState = trustState;
  }
}

export interface TrustApprovalRecord {
  approvedHash: string;
  approvedAt: string;
}

const SINGLE_MCP_CANDIDATES = [
  ".mcp.json",
  ".gaolda/mcp.json",
  ".cursor/mcp.json",
  ".vscode/mcp.json",
] as const;

const DIRECTORY_SCANS: ReadonlyArray<{ relDir: string; kind: TrustArtifactKind }> = [
  { relDir: ".gaolda/harnesses", kind: "harness" },
  { relDir: ".gaolda/hooks", kind: "hook" },
  { relDir: ".gaolda/skills", kind: "skill" },
  { relDir: ".claude/skills", kind: "skill" },
];

function sha256Buffer(buf: Buffer | string): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function toPosixRelative(repoRoot: string, absPath: string): string {
  return path.relative(repoRoot, absPath).split(path.sep).join("/");
}

function walkRegularFiles(rootDir: string, maxFiles = 200): string[] {
  if (!fs.existsSync(rootDir)) return [];
  const results: string[] = [];
  const stack: string[] = [rootDir];

  while (stack.length > 0 && results.length < maxFiles) {
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        stack.push(full);
      } else if (entry.isFile()) {
        results.push(full);
      }
    }
  }
  return results.sort();
}

/**
 * Scans a repository for all trust-sensitive artifacts (MCP configs, custom CLI harnesses,
 * hooks, and repo-local skills/scripts) and returns a deterministic sorted list with SHA-256 hashes.
 */
export function scanTrustArtifacts(repoPath: string): TrustArtifact[] {
  const root = path.resolve(repoPath);
  const seen = new Map<string, TrustArtifact>();

  for (const rel of SINGLE_MCP_CANDIDATES) {
    const abs = path.join(root, rel);
    try {
      const stat = fs.lstatSync(abs);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      const content = fs.readFileSync(abs);
      seen.set(rel, {
        path: rel,
        kind: "mcp",
        sha256: sha256Buffer(content),
      });
    } catch {
      // File missing or unreadable
    }
  }

  for (const { relDir, kind } of DIRECTORY_SCANS) {
    const absDir = path.join(root, relDir);
    for (const absFile of walkRegularFiles(absDir)) {
      const rel = toPosixRelative(root, absFile);
      if (seen.has(rel)) continue;
      try {
        const content = fs.readFileSync(absFile);
        seen.set(rel, {
          path: rel,
          kind,
          sha256: sha256Buffer(content),
        });
      } catch {
        // Ignore transient read failure
      }
    }
  }

  return Array.from(seen.values()).sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Computes the canonical SHA-256 fingerprint over all trust-sensitive artifacts in a repo.
 * When a repo has zero trust-sensitive artifacts, returns the hash of `"gaolda-trust:v1:empty"`.
 */
export function computeTrustFingerprint(artifacts: readonly TrustArtifact[]): string {
  const hasher = crypto.createHash("sha256");
  hasher.update("gaolda-trust:v1:");
  if (artifacts.length === 0) {
    hasher.update("empty");
    return hasher.digest("hex");
  }
  const sorted = [...artifacts].sort((a, b) => a.path.localeCompare(b.path));
  for (const item of sorted) {
    hasher.update(`${item.kind}|${item.path}|${item.sha256}\n`);
  }
  return hasher.digest("hex");
}

/**
 * Evaluates current Repository Trust Grant state by comparing the live artifact fingerprint
 * against the stored approval record. Any modification invalidates trust into `"stale"`.
 */
export function evaluateTrustGrant(
  projectId: string,
  repoPath: string,
  storedApproval: TrustApprovalRecord | null,
): TrustGrantState {
  const artifacts = scanTrustArtifacts(repoPath);
  const currentHash = computeTrustFingerprint(artifacts);

  let status: "untrusted" | "trusted" | "stale";
  if (!storedApproval) {
    status = "untrusted";
  } else if (storedApproval.approvedHash === currentHash) {
    status = "trusted";
  } else {
    status = "stale";
  }

  return TrustGrantStateSchema.parse({
    projectId,
    status,
    currentHash,
    approvedHash: storedApproval?.approvedHash ?? null,
    approvedAt: storedApproval?.approvedAt ?? null,
    artifacts,
  });
}

/**
 * Enforces that a repository currently holds a valid, non-stale Trust Grant.
 * Throws `RepositoryUntrustedError` when untrusted or when any trust artifact drifted.
 */
export function assertRepositoryTrusted(
  projectId: string,
  repoPath: string,
  storedApproval: TrustApprovalRecord | null,
  action: string,
): TrustGrantState {
  const state = evaluateTrustGrant(projectId, repoPath, storedApproval);
  if (state.status !== "trusted") {
    throw new RepositoryUntrustedError(projectId, state, action);
  }
  return state;
}
