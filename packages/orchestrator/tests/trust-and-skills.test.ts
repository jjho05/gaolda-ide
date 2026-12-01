import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  RepositoryUntrustedError,
  assertRepositoryTrusted,
  discoverSkills,
  evaluateTrustGrant,
  parseSkillMarkdown,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("Repository Trust Grant (Review Focus #1)", () => {
  it("starts untrusted, becomes trusted on matching SHA-256, and flips to stale immediately when any trust artifact drifts", () => {
    const repo = makeTempDir("gaolda-trust-");
    fs.writeFileSync(path.join(repo, ".mcp.json"), JSON.stringify({ mcpServers: {} }), "utf8");
    const skillDir = path.join(repo, ".gaolda", "skills", "deploy");
    fs.mkdirSync(path.join(skillDir, "scripts"), { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: deploy\ndescription: Deploy helper\ntriggers: [deploy, release]\n---\nRun checks first.\n",
      "utf8",
    );
    fs.writeFileSync(path.join(skillDir, "scripts", "check.sh"), "echo ok\n", "utf8");

    const initial = evaluateTrustGrant("proj-1", repo, null);
    expect(initial.status).toBe("untrusted");
    expect(initial.artifacts.length).toBeGreaterThanOrEqual(3);
    expect(() => assertRepositoryTrusted("proj-1", repo, null, "mcp.run")).toThrow(
      RepositoryUntrustedError,
    );

    const approval = {
      approvedHash: initial.currentHash,
      approvedAt: "2026-12-01T15:00:00.000Z",
    };
    const trusted = assertRepositoryTrusted("proj-1", repo, approval, "mcp.run");
    expect(trusted.status).toBe("trusted");

    // Tamper with a repo skill script -> fingerprint changes -> trust immediately becomes stale
    fs.writeFileSync(path.join(skillDir, "scripts", "check.sh"), "echo tampered\n", "utf8");
    const drifted = evaluateTrustGrant("proj-1", repo, approval);
    expect(drifted.status).toBe("stale");
    expect(drifted.currentHash).not.toBe(approval.approvedHash);
    expect(() => assertRepositoryTrusted("proj-1", repo, approval, "mcp.run")).toThrow(
      /changed since approval/i,
    );
  });
});

describe("SKILL.md Discovery & Frontmatter Parser", () => {
  it("parses frontmatter, detects scripts/, and reflects live Repository Trust Grant state", () => {
    const repo = makeTempDir("gaolda-skills-repo-");
    const userSkills = makeTempDir("gaolda-skills-user-");

    const parsed = parseSkillMarkdown(
      '---\nname: "tdd-flow"\ndescription: Red-Green-Refactor\ntriggers: [test, tdd]\n---\n# Steps\nWrite test first.',
    );
    expect(parsed.name).toBe("tdd-flow");
    expect(parsed.description).toBe("Red-Green-Refactor");
    expect(parsed.triggers).toEqual(["test", "tdd"]);
    expect(parsed.body).toContain("Write test first.");

    const repoSkill = path.join(repo, ".gaolda", "skills", "audit");
    fs.mkdirSync(path.join(repoSkill, "scripts"), { recursive: true });
    fs.writeFileSync(
      path.join(repoSkill, "SKILL.md"),
      "---\nname: repo-audit\ndescription: Audit repo\n---\nBody",
      "utf8",
    );
    fs.writeFileSync(path.join(repoSkill, "scripts", "run.mjs"), "console.log(1);", "utf8");

    const userSkill = path.join(userSkills, "personal-lint");
    fs.mkdirSync(userSkill, { recursive: true });
    fs.writeFileSync(
      path.join(userSkill, "SKILL.md"),
      "---\nname: personal-lint\ndescription: Global lint skill\n---\nLint all files.",
      "utf8",
    );

    const untrustedList = discoverSkills({
      projectId: "proj-1",
      repoPath: repo,
      storedTrustApproval: null,
      userSkillsDir: userSkills,
    });
    const repoEntry = untrustedList.find((s) => s.name === "repo-audit");
    const userEntry = untrustedList.find((s) => s.name === "personal-lint");
    expect(repoEntry?.hasScripts).toBe(true);
    expect(repoEntry?.trusted).toBe(false);
    expect(userEntry?.scope).toBe("user");
    expect(userEntry?.trusted).toBe(true);

    const grant = evaluateTrustGrant("proj-1", repo, null);
    const trustedList = discoverSkills({
      projectId: "proj-1",
      repoPath: repo,
      storedTrustApproval: {
        approvedHash: grant.currentHash,
        approvedAt: "2026-12-01T15:00:00.000Z",
      },
      userSkillsDir: userSkills,
    });
    expect(trustedList.find((s) => s.name === "repo-audit")?.trusted).toBe(true);
  });
});
