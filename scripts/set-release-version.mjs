#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER_REGEX = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const VALID_BUMPS = new Set(["patch", "minor", "major"]);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Normalizes and validates a release tag (e.g. `v0.2.0` or `0.2.0`) as SemVer.
 *
 * @param {string} rawVersion
 * @returns {string}
 */
export function parseReleaseVersion(rawVersion) {
  if (typeof rawVersion !== "string") {
    throw new TypeError("Release version must be a non-empty string.");
  }
  const stripped = rawVersion
    .trim()
    .replace(/^refs\/tags\//, "")
    .replace(/^v/, "");
  if (!SEMVER_REGEX.test(stripped)) {
    throw new RangeError(
      `Invalid SemVer release version "${rawVersion}". Expected format like "v0.2.0" or "0.2.0-rc.1".`,
    );
  }
  return stripped;
}

function parseSemverParts(version) {
  const normalized = parseReleaseVersion(version);
  const match = SEMVER_REGEX.exec(normalized);
  if (!match) {
    throw new RangeError(`Invalid SemVer release version "${version}".`);
  }
  return {
    normalized,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

function comparePrereleaseIds(a, b) {
  const aParts = a.split(".");
  const bParts = b.split(".");
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    if (aParts[i] === undefined) return -1;
    if (bParts[i] === undefined) return 1;
    const aNum = /^\d+$/.test(aParts[i]) ? Number(aParts[i]) : null;
    const bNum = /^\d+$/.test(bParts[i]) ? Number(bParts[i]) : null;
    if (aNum !== null && bNum !== null) {
      if (aNum !== bNum) return aNum - bNum;
    } else if (aNum !== null) {
      return -1;
    } else if (bNum !== null) {
      return 1;
    } else if (aParts[i] !== bParts[i]) {
      return aParts[i] < bParts[i] ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Compares two SemVer strings (`< 0` if a < b, `0` if equal, `> 0` if a > b).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return comparePrereleaseIds(pa.prerelease, pb.prerelease);
}

/**
 * Computes the next release tag (`vX.Y.Z`) from existing tags or fallback manifest version.
 *
 * @param {{
 *   bump?: "patch" | "minor" | "major";
 *   existingTags?: string[];
 *   customTag?: string;
 *   fallbackBaseVersion?: string;
 * }} [options]
 * @returns {{ tag: string; version: string; baseVersion: string }}
 */
export function computeNextReleaseTag(options = {}) {
  const customTag = typeof options.customTag === "string" ? options.customTag.trim() : "";
  if (customTag.length > 0) {
    const version = parseReleaseVersion(customTag);
    return { tag: `v${version}`, version, baseVersion: version };
  }

  const bump = options.bump ?? "patch";
  if (!VALID_BUMPS.has(bump)) {
    throw new RangeError(`Invalid bump kind "${bump}". Expected one of: patch, minor, major.`);
  }

  const parsedTags = [];
  for (const candidate of options.existingTags ?? []) {
    try {
      parsedTags.push(parseReleaseVersion(candidate));
    } catch {
      // Ignore non-SemVer helper tags
    }
  }
  parsedTags.sort((a, b) => compareSemver(b, a));

  const fallback = parseReleaseVersion(options.fallbackBaseVersion ?? "0.1.0");
  const baseVersion = parsedTags[0] ?? fallback;
  const base = parseSemverParts(baseVersion);

  let nextVersion;
  if (bump === "major") {
    nextVersion = `${base.major + 1}.0.0`;
  } else if (bump === "minor") {
    nextVersion = `${base.major}.${base.minor + 1}.0`;
  } else if (base.prerelease !== null) {
    nextVersion = `${base.major}.${base.minor}.${base.patch}`;
  } else {
    nextVersion = `${base.major}.${base.minor}.${base.patch + 1}`;
  }

  return {
    tag: `v${nextVersion}`,
    version: nextVersion,
    baseVersion,
  };
}

export function resolveNextReleaseTagFromRepo(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? REPO_ROOT);
  const tauriConfPath = path.join(repoRoot, "apps", "desktop", "src-tauri", "tauri.conf.json");
  let fallbackBaseVersion = "0.1.0";
  if (fs.existsSync(tauriConfPath)) {
    const conf = JSON.parse(fs.readFileSync(tauriConfPath, "utf8"));
    if (typeof conf.version === "string" && conf.version.trim().length > 0) {
      fallbackBaseVersion = conf.version;
    }
  }

  let existingTags = [];
  try {
    const stdout = execFileSync("git", ["tag", "-l"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    existingTags = stdout.split(/\r?\n/).filter((line) => line.trim().length > 0);
  } catch {
    existingTags = [];
  }

  return computeNextReleaseTag({
    bump: options.bump,
    customTag: options.customTag,
    existingTags,
    fallbackBaseVersion,
  });
}

function updateJsonVersion(filePath, version) {
  if (!fs.existsSync(filePath)) return false;
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  parsed.version = version;
  fs.writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return true;
}

function updateCargoPackageVersion(filePath, version) {
  if (!fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, "utf8");
  const updated = raw.replace(
    /(\[package\][\s\S]*?\r?\nversion\s*=\s*")([^"]*)(")/,
    `$1${version}$3`,
  );
  if (updated === raw && !raw.includes(`version = "${version}"`)) {
    throw new Error(`Could not locate [package] version in ${filePath}`);
  }
  fs.writeFileSync(filePath, updated, "utf8");
  return true;
}

/**
 * Synchronizes desktop bundle & workspace root versions prior to release packaging
 * so generated installers and Tauri updater `latest.json` match the release tag.
 *
 * @param {{ repoRoot?: string; rawVersion: string }} options
 * @returns {{ ok: true; version: string; updatedFiles: string[] }}
 */
export function applyReleaseVersion(options) {
  const repoRoot = path.resolve(options?.repoRoot ?? REPO_ROOT);
  const version = parseReleaseVersion(options?.rawVersion);
  const updatedFiles = [];

  const jsonTargets = [
    path.join(repoRoot, "package.json"),
    path.join(repoRoot, "apps", "desktop", "package.json"),
    path.join(repoRoot, "apps", "desktop", "src-tauri", "tauri.conf.json"),
  ];
  for (const target of jsonTargets) {
    if (updateJsonVersion(target, version)) {
      updatedFiles.push(path.relative(repoRoot, target));
    }
  }

  const cargoPath = path.join(repoRoot, "apps", "desktop", "src-tauri", "Cargo.toml");
  if (updateCargoPackageVersion(cargoPath, version)) {
    updatedFiles.push(path.relative(repoRoot, cargoPath));
  }

  return { ok: true, version, updatedFiles };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const args = process.argv.slice(2);
  try {
    if (args.includes("--next-tag")) {
      let bump = "patch";
      let customTag = "";
      let printTag = false;
      for (const arg of args) {
        if (arg === "--print-tag") printTag = true;
        else if (arg.startsWith("--bump=")) bump = arg.slice("--bump=".length);
        else if (arg.startsWith("--custom=")) customTag = arg.slice("--custom=".length);
      }
      const next = resolveNextReleaseTagFromRepo({ bump, customTag });
      process.stdout.write(printTag ? `${next.tag}\n` : `${JSON.stringify(next)}\n`);
    } else {
      const rawArg = args[0] ?? process.env.RELEASE_VERSION ?? "";
      const result = applyReleaseVersion({ rawVersion: rawArg });
      process.stdout.write(`${JSON.stringify(result)}\n`);
    }
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
