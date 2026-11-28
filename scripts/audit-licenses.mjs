import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "lib",
  ".turbo",
  "target",
  "coverage",
  ".superpowers",
  ".worktrees",
]);

const DENIED_LICENSE_PATTERNS = [
  { label: "AGPL", regex: /\bAGPL(?:-[0-9.]+)?(?:-only|-or-later)?\b/i },
  { label: "GPL", regex: /(?<![A-Z])GPL(?:-[0-9.]+)?(?:-only|-or-later)?\b/i },
  { label: "SUL-1.0", regex: /\bSUL-1\.0\b/i },
  { label: "SSPL", regex: /\bSSPL(?:-[0-9.]+)?\b/i },
  { label: "BSL", regex: /\bBSL(?:-[0-9.]+)?\b/i },
];

function walkPackageManifests(rootDir, currentDir, manifests) {
  let entries;
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        walkPackageManifests(rootDir, fullPath, manifests);
      }
      continue;
    }
    if (entry.isFile() && entry.name === "package.json") {
      manifests.push({
        fullPath,
        relPath: path.relative(rootDir, fullPath).replaceAll("\\", "/"),
      });
    }
  }
}

function extractLicenseStrings(pkg) {
  const found = [];
  if (typeof pkg.license === "string") {
    found.push(pkg.license);
  } else if (
    pkg.license &&
    typeof pkg.license === "object" &&
    typeof pkg.license.type === "string"
  ) {
    found.push(pkg.license.type);
  }

  if (Array.isArray(pkg.licenses)) {
    for (const item of pkg.licenses) {
      if (typeof item === "string") {
        found.push(item);
      } else if (item && typeof item === "object" && typeof item.type === "string") {
        found.push(item.type);
      }
    }
  }
  return found;
}

export function auditLicenses(rootDir) {
  const manifests = [];
  const violations = [];
  walkPackageManifests(rootDir, rootDir, manifests);

  for (const { fullPath, relPath } of manifests) {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    } catch (err) {
      violations.push({
        file: relPath,
        reason: `Invalid JSON in package.json: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    const licenseStrings = extractLicenseStrings(pkg);
    for (const lic of licenseStrings) {
      for (const pattern of DENIED_LICENSE_PATTERNS) {
        if (pattern.regex.test(lic)) {
          violations.push({
            file: relPath,
            reason: `Denied license "${lic}" (matched ${pattern.label})`,
          });
          break;
        }
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
  const result = auditLicenses(targetDir);
  if (!result.ok) {
    console.error(`License audit FAILED (${result.violations.length} violation(s)):`);
    for (const v of result.violations) {
      console.error(`  - ${v.file}: ${v.reason}`);
    }
    process.exit(1);
  }
  console.log("License audit PASSED (0 violations).");
}
