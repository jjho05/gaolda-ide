import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type SkillEntry, SkillEntrySchema, type SkillScope } from "@gaolda/contracts";
import { type TrustApprovalRecord, evaluateTrustGrant } from "./trust-grant.js";

interface ParsedSkillFrontmatter {
  name?: string;
  description?: string;
  triggers: string[];
  body: string;
}

/**
 * Lightweight zero-dependency YAML frontmatter parser for `SKILL.md` files.
 */
export function parseSkillMarkdown(raw: string): ParsedSkillFrontmatter {
  const normalized = raw.replace(/\r\n/g, "\n");
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!fmMatch) {
    return { triggers: [], body: normalized.trim() };
  }
  const fmBlock = fmMatch[1] ?? "";
  const body = (fmMatch[2] ?? "").trim();

  let name: string | undefined;
  let description: string | undefined;
  const triggers: string[] = [];

  for (const line of fmBlock.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]?.toLowerCase();
    let value = (kv[2] ?? "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key === "name" && value) {
      name = value;
    } else if (key === "description" && value) {
      description = value;
    } else if (key === "triggers" && value) {
      const cleaned = value.replace(/^\[|\]$/g, "");
      for (const token of cleaned.split(",")) {
        const t = token.trim().replace(/^["']|["']$/g, "");
        if (t) triggers.push(t);
      }
    }
  }

  return { name, description, triggers, body };
}

function scanSkillsDirectory(
  baseDir: string,
  scope: SkillScope,
  repoTrusted: boolean,
): SkillEntry[] {
  if (!fs.existsSync(baseDir)) return [];
  const entries: SkillEntry[] = [];
  let children: fs.Dirent[];
  try {
    children = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return [];
  }

  children.sort((a, b) => a.name.localeCompare(b.name));
  for (const child of children) {
    if (!child.isDirectory() || child.isSymbolicLink()) continue;
    const skillDir = path.join(baseDir, child.name);
    const skillFile = path.join(skillDir, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;

    try {
      const stat = fs.lstatSync(skillFile);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      const raw = fs.readFileSync(skillFile, "utf8");
      const parsed = parseSkillMarkdown(raw);
      const scriptsDir = path.join(skillDir, "scripts");
      const hasScripts =
        fs.existsSync(scriptsDir) &&
        fs.statSync(scriptsDir).isDirectory() &&
        fs.readdirSync(scriptsDir).length > 0;

      const name = parsed.name ?? child.name;
      const description =
        parsed.description ??
        parsed.body
          .split("\n")
          .find((l) => l.trim().length > 0)
          ?.slice(0, 180) ??
        "Portable skill";

      // User-scope skills are explicitly installed by the user; repo-scope skills with scripts
      // require an active Repository Trust Grant.
      const trusted = scope === "user" ? true : repoTrusted;

      entries.push(
        SkillEntrySchema.parse({
          id: `${scope}:${child.name}`,
          name,
          description,
          path: skillFile,
          scope,
          triggers: parsed.triggers,
          hasScripts,
          trusted,
          bodyPreview: parsed.body.slice(0, 400),
        }),
      );
    } catch {
      // Skip malformed/unreadable skill entry
    }
  }

  return entries;
}

export interface DiscoverSkillsOptions {
  projectId?: string | null;
  repoPath?: string | null;
  storedTrustApproval?: TrustApprovalRecord | null;
  userSkillsDir?: string;
}

/**
 * Discovers portable `SKILL.md` skills from both the repository (`.gaolda/skills/`, `.claude/skills/`)
 * and user-global (`~/.gaolda/skills/`) directories. Marks repo skills with `trusted` based on
 * the live SHA-256 Repository Trust Grant state.
 */
export function discoverSkills(opts: DiscoverSkillsOptions = {}): SkillEntry[] {
  const userDir = opts.userSkillsDir ?? path.join(os.homedir(), ".gaolda", "skills");
  let repoTrusted = false;

  if (opts.projectId && opts.repoPath) {
    const trustState = evaluateTrustGrant(
      opts.projectId,
      opts.repoPath,
      opts.storedTrustApproval ?? null,
    );
    repoTrusted = trustState.status === "trusted";
  }

  const results: SkillEntry[] = [];
  const seen = new Set<string>();

  if (opts.repoPath) {
    const repoRoot = path.resolve(opts.repoPath);
    for (const rel of [".gaolda/skills", ".claude/skills"]) {
      for (const skill of scanSkillsDirectory(path.join(repoRoot, rel), "repo", repoTrusted)) {
        if (!seen.has(skill.id)) {
          seen.add(skill.id);
          results.push(skill);
        }
      }
    }
  }

  for (const skill of scanSkillsDirectory(userDir, "user", true)) {
    if (!seen.has(skill.id)) {
      seen.add(skill.id);
      results.push(skill);
    }
  }

  return results;
}
