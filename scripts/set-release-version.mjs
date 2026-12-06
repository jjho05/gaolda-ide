#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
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
  const rawArg = process.argv[2] ?? process.env.RELEASE_VERSION ?? "";
  try {
    const result = applyReleaseVersion({ rawVersion: rawArg });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
