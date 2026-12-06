import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type ComposerFileChange,
  type ComposerPlan,
  ComposerPlanSchema,
  type ResolvedContextItem,
} from "@gaolda/contracts";
import { parseContextMentions, resolveContextMentions } from "./context-resolver.js";
import {
  StaleFileBaseError,
  computeLineHunks,
  sha256Text,
  writeRollbackSnapshot,
} from "./inline-edit.js";

export type ComposerLlmGenerator = (params: {
  prompt: string;
  contextItems: ResolvedContextItem[];
}) => Promise<{
  summary: string;
  edits: Array<{
    filePath: string;
    action: "create" | "modify" | "delete";
    content: string;
  }>;
  modelUsed: string | null;
}>;

function resolveRepoFile(repoPath: string, relPath: string): string {
  const root = path.resolve(repoPath);
  const abs = path.resolve(root, relPath);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Composer file path "${relPath}" escapes repository root`);
  }
  return abs;
}

const MAX_DIFF_PREVIEW_BYTES = 250 * 1024;

function buildDiffPreview(
  filePath: string,
  original: string | null,
  proposed: string,
  action: "create" | "modify" | "delete",
): string {
  if (action === "delete") {
    if ((original ?? "").length > MAX_DIFF_PREVIEW_BYTES) {
      return `--- a/${filePath}\n+++ /dev/null\n@@ (large file delete: ${original?.length ?? 0} bytes) @@`;
    }
    const origLines = (original ?? "").split("\n");
    return `--- a/${filePath}\n+++ /dev/null\n${origLines.map((l) => `-${l}`).join("\n")}`;
  }
  if (action === "create" || original === null) {
    if (proposed.length > MAX_DIFF_PREVIEW_BYTES) {
      return `--- /dev/null\n+++ b/${filePath}\n@@ (large file create: ${proposed.length} bytes) @@`;
    }
    const propLines = proposed.split("\n");
    return `--- /dev/null\n+++ b/${filePath}\n${propLines.map((l) => `+${l}`).join("\n")}`;
  }
  if (original.length > MAX_DIFF_PREVIEW_BYTES || proposed.length > MAX_DIFF_PREVIEW_BYTES) {
    return `--- a/${filePath}\n+++ b/${filePath}\n@@ (large file diff summary: ${original.length} -> ${proposed.length} bytes) @@`;
  }
  const hunks = computeLineHunks(original.split("\n"), proposed.split("\n"), 1);
  if (hunks.length === 0) return "(no changes)";
  let lineOffset = 0;
  return hunks
    .map((h) => {
      const targetStart = Math.max(1, h.startLine + lineOffset);
      lineOffset += h.proposedLines.length - h.originalLines.length;
      return `@@ -${h.startLine},${h.originalLines.length} +${targetStart},${h.proposedLines.length} @@\n${[
        ...h.originalLines.map((l) => `-${l}`),
        ...h.proposedLines.map((l) => `+${l}`),
      ].join("\n")}`;
    })
    .join("\n");
}

export interface RunComposerOptions {
  projectId: string;
  repoPath: string;
  prompt: string;
  maxContextTokens?: number;
  offlineMode?: boolean;
  terminalOutput?: string;
  fetchImpl?: typeof fetch;
  generator: ComposerLlmGenerator;
}

/**
 * Executes a `@context` Composer turn: parses mentions, resolves bounded context items
 * (failing closed on remote `@web`/`@docs` when offline), invokes the routed model, and
 * emits a multi-file `ComposerPlan` with SHA-256 base hashes and per-file diffs.
 */
export async function runComposerPlan(opts: RunComposerOptions): Promise<ComposerPlan> {
  const mentions = parseContextMentions(opts.prompt);
  const contextItems = await resolveContextMentions({
    repoPath: opts.repoPath,
    mentions,
    maxTotalTokens: opts.maxContextTokens ?? 6_000,
    offlineMode: opts.offlineMode ?? false,
    terminalOutput: opts.terminalOutput,
    fetchImpl: opts.fetchImpl,
  });

  const { summary, edits, modelUsed } = await opts.generator({
    prompt: opts.prompt,
    contextItems,
  });

  const changes: ComposerFileChange[] = [];
  for (const edit of edits) {
    const absPath = resolveRepoFile(opts.repoPath, edit.filePath);
    const exists = fs.existsSync(absPath) && fs.statSync(absPath).isFile();
    const original = exists ? fs.readFileSync(absPath, "utf8") : null;
    const baseHash = original !== null ? sha256Text(original) : null;
    const diffPreview = buildDiffPreview(edit.filePath, original, edit.content, edit.action);

    changes.push({
      filePath: edit.filePath,
      baseHash,
      action: edit.action,
      proposedContent: edit.content,
      diffPreview,
      status: "pending",
    });
  }

  return ComposerPlanSchema.parse({
    id: `cmp-${crypto.randomBytes(6).toString("hex")}`,
    projectId: opts.projectId,
    prompt: opts.prompt,
    summary,
    contextItems,
    changes,
    modelUsed,
    createdAt: new Date().toISOString(),
  });
}

/**
 * Applies a single `ComposerFileChange` atomically after verifying its `baseHash` has not drifted.
 */
export function applyComposerFileChange(opts: {
  repoPath: string;
  change: ComposerFileChange;
}): { applied: true; newHash: string | null } {
  const absPath = resolveRepoFile(opts.repoPath, opts.change.filePath);
  const exists = fs.existsSync(absPath) && fs.statSync(absPath).isFile();
  const currentContent = exists ? fs.readFileSync(absPath, "utf8") : null;
  const currentHash = currentContent !== null ? sha256Text(currentContent) : null;

  if (opts.change.action === "modify" || opts.change.action === "delete") {
    if (opts.change.baseHash && currentHash !== opts.change.baseHash) {
      throw new StaleFileBaseError(opts.change.filePath);
    }
  } else if (opts.change.action === "create" && exists && currentHash !== opts.change.baseHash) {
    throw new StaleFileBaseError(opts.change.filePath);
  }

  if (currentContent !== null) {
    writeRollbackSnapshot(opts.repoPath, opts.change.filePath, currentContent);
  }

  if (opts.change.action === "delete") {
    if (exists) {
      fs.rmSync(absPath, { force: true });
    }
    return { applied: true, newHash: null };
  }

  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.gaolda-cmp-${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, opts.change.proposedContent, "utf8");
  fs.renameSync(tmpPath, absPath);

  return {
    applied: true,
    newHash: sha256Text(opts.change.proposedContent),
  };
}
