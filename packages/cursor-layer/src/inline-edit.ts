import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type InlineEditHunk,
  type InlineEditProposal,
  InlineEditProposalSchema,
} from "@gaolda/contracts";

export class StaleFileBaseError extends Error {
  readonly code = "STALE_FILE_BASE";

  constructor(filePath: string) {
    super(
      `Refused to apply inline edit to "${filePath}": file changed on disk since the proposal was generated.`,
    );
    this.name = "StaleFileBaseError";
  }
}

export function sha256Text(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

function stripMarkdownCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/);
  return match?.[1] !== undefined ? match[1] : trimmed;
}

/**
 * Computes line-level diff hunks between `originalLines` (starting at 1-based `startLine`)
 * and `proposedLines` using an exact LCS alignment so each changed block can be independently
 * accepted or rejected.
 */
export function computeLineHunks(
  originalLines: readonly string[],
  proposedLines: readonly string[],
  startLine: number,
): InlineEditHunk[] {
  const m = originalLines.length;
  const n = proposedLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i];
    if (!row) continue;
    for (let j = n - 1; j >= 0; j--) {
      if (originalLines[i] === proposedLines[j]) {
        row[j] = (dp[i + 1]?.[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(dp[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const hunks: InlineEditHunk[] = [];
  let i = 0;
  let j = 0;
  let hunkIndex = 0;

  while (i < m || j < n) {
    if (i < m && j < n && originalLines[i] === proposedLines[j]) {
      i++;
      j++;
      continue;
    }

    const origStart = i;
    const propStart = j;

    while (i < m || j < n) {
      if (i < m && j < n && originalLines[i] === proposedLines[j]) {
        break;
      }
      if (i < m && (j >= n || (dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0))) {
        i++;
      } else if (j < n) {
        j++;
      }
    }

    const origSlice = originalLines.slice(origStart, i);
    const propSlice = proposedLines.slice(propStart, j);
    hunkIndex++;
    hunks.push({
      id: `hunk-${hunkIndex}`,
      startLine: startLine + origStart,
      endLine: startLine + Math.max(origStart, i - 1),
      originalLines: [...origSlice],
      proposedLines: [...propSlice],
      status: "pending",
    });
  }

  return hunks;
}

export type InlineEditLlmGenerator = (params: {
  filePath: string;
  instruction: string;
  selectedCode: string;
  beforeContext: string;
  afterContext: string;
}) => Promise<{ replacement: string; modelUsed: string | null }>;

export interface GenerateInlineEditOptions {
  repoPath: string;
  filePath: string;
  startLine: number;
  endLine: number;
  instruction: string;
  generator: InlineEditLlmGenerator;
}

function resolveInsideRepo(repoPath: string, filePath: string): string {
  const root = path.resolve(repoPath);
  const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(root, filePath);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`File "${filePath}" escapes repository root`);
  }
  return abs;
}

/**
 * Generates an Inline Edit (`Cmd/Ctrl+K`) hunk proposal pinned to the file's current SHA-256 hash.
 */
export async function generateInlineEditProposal(
  opts: GenerateInlineEditOptions,
): Promise<InlineEditProposal> {
  const absPath = resolveInsideRepo(opts.repoPath, opts.filePath);
  const content = fs.readFileSync(absPath, "utf8");
  const baseHash = sha256Text(content);
  const lines = content.split("\n");

  const safeStart = Math.max(1, Math.min(opts.startLine, lines.length));
  const safeEnd = Math.max(safeStart, Math.min(opts.endLine, lines.length));

  const beforeContext = lines.slice(Math.max(0, safeStart - 21), safeStart - 1).join("\n");
  const selectedLines = lines.slice(safeStart - 1, safeEnd);
  const afterContext = lines.slice(safeEnd, Math.min(lines.length, safeEnd + 20)).join("\n");

  const { replacement, modelUsed } = await opts.generator({
    filePath: opts.filePath,
    instruction: opts.instruction,
    selectedCode: selectedLines.join("\n"),
    beforeContext,
    afterContext,
  });

  const cleanReplacement = stripMarkdownCodeFence(replacement);
  const proposedLines = cleanReplacement.length > 0 ? cleanReplacement.split("\n") : [];
  const hunks = computeLineHunks(selectedLines, proposedLines, safeStart);

  return InlineEditProposalSchema.parse({
    id: `ie-${crypto.randomBytes(6).toString("hex")}`,
    filePath: opts.filePath,
    baseHash,
    instruction: opts.instruction,
    startLine: safeStart,
    endLine: safeEnd,
    hunks,
    modelUsed,
    createdAt: new Date().toISOString(),
  });
}

/**
 * Applies only the accepted hunk IDs from an `InlineEditProposal` atomically to disk.
 * Rejects with `StaleFileBaseError` if the file was modified since the proposal was generated.
 */
export function applyInlineEditHunks(opts: {
  repoPath: string;
  proposal: InlineEditProposal;
  acceptedHunkIds: readonly string[];
}): { appliedCount: number; newHash: string; updatedContent: string } {
  const absPath = resolveInsideRepo(opts.repoPath, opts.proposal.filePath);
  const currentContent = fs.readFileSync(absPath, "utf8");
  const currentHash = sha256Text(currentContent);

  if (currentHash !== opts.proposal.baseHash) {
    throw new StaleFileBaseError(opts.proposal.filePath);
  }

  const acceptedSet = new Set(opts.acceptedHunkIds);
  const lines = currentContent.split("\n");

  // Apply hunks from bottom to top so line indices remain exact
  const sortedHunks = [...opts.proposal.hunks].sort((a, b) => b.startLine - a.startLine);
  let appliedCount = 0;

  for (const hunk of sortedHunks) {
    if (!acceptedSet.has(hunk.id)) continue;
    const startIdx = hunk.startLine - 1;
    const deleteCount = hunk.originalLines.length;
    lines.splice(startIdx, deleteCount, ...hunk.proposedLines);
    appliedCount++;
  }

  const updatedContent = lines.join("\n");
  const tmpPath = `${absPath}.gaolda-edit-${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, updatedContent, "utf8");
  fs.renameSync(tmpPath, absPath);

  return {
    appliedCount,
    newHash: sha256Text(updatedContent),
    updatedContent,
  };
}
