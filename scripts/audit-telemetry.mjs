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
  "docs",
  "assets",
]);

const FORBIDDEN_PACKAGES = [
  "posthog",
  "mixpanel",
  "amplitude",
  "segment",
  "@sentry",
  "google-analytics",
  "telemetry.vscode",
  "applicationinsights",
  "datadog-rum",
  "bugsnag",
  "rollbar",
  "plausible-tracker",
];

const FORBIDDEN_SOURCE_PATTERNS = [
  { label: "posthog", regex: /\bposthog(?:-js|-node|\.com)\b/i },
  { label: "mixpanel", regex: /\bmixpanel\b/i },
  { label: "amplitude", regex: /\bamplitude(?:-js|\.com)\b/i },
  { label: "segment", regex: /\b(?:analytics-node|api\.segment\.io)\b/i },
  { label: "@sentry", regex: /@sentry\/|sentry\.io/i },
  { label: "google-analytics", regex: /google-analytics\.com|googletagmanager\.com/i },
  { label: "telemetry.vscode", regex: /telemetry\.vscode/i },
  {
    label: "visualstudio-telemetry",
    regex: /dc\.services\.visualstudio\.com|vortex\.data\.microsoft\.com/i,
  },
];

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".rs"]);

const SELF_SKIP_PATHS = new Set(["scripts/audit-telemetry.mjs", "scripts/audit-licenses.mjs"]);

function walkFiles(rootDir, currentDir, results) {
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
        walkFiles(rootDir, fullPath, results);
      }
      continue;
    }
    if (entry.isFile()) {
      results.push({
        fullPath,
        relPath: path.relative(rootDir, fullPath).replaceAll("\\", "/"),
      });
    }
  }
}

function checkPackageManifest(fullPath, relPath, violations) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  } catch (err) {
    violations.push({
      file: relPath,
      reason: `Invalid JSON in package.json: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  const depFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  for (const field of depFields) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object") continue;
    for (const depName of Object.keys(deps)) {
      const lower = depName.toLowerCase();
      for (const forbidden of FORBIDDEN_PACKAGES) {
        if (lower === forbidden || lower.includes(forbidden)) {
          violations.push({
            file: relPath,
            reason: `Forbidden telemetry dependency "${depName}" in ${field} (matched "${forbidden}")`,
          });
        }
      }
    }
  }
}

function checkSourceFile(fullPath, relPath, violations) {
  if (SELF_SKIP_PATHS.has(relPath) || relPath.startsWith("scripts/__tests__/")) {
    return;
  }
  const ext = path.extname(relPath).toLowerCase();
  if (!SOURCE_EXTENSIONS.has(ext)) {
    return;
  }

  const content = fs.readFileSync(fullPath, "utf8");
  for (const pattern of FORBIDDEN_SOURCE_PATTERNS) {
    if (pattern.regex.test(content)) {
      violations.push({
        file: relPath,
        reason: `Forbidden telemetry reference matched "${pattern.label}"`,
      });
    }
  }
}

export function auditTelemetry(rootDir) {
  const files = [];
  const violations = [];
  walkFiles(rootDir, rootDir, files);

  for (const { fullPath, relPath } of files) {
    if (path.basename(fullPath) === "package.json") {
      checkPackageManifest(fullPath, relPath, violations);
    } else {
      checkSourceFile(fullPath, relPath, violations);
    }
  }

  return { ok: violations.length === 0, violations };
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
  const result = auditTelemetry(targetDir);
  if (!result.ok) {
    console.error(`Telemetry audit FAILED (${result.violations.length} violation(s)):`);
    for (const v of result.violations) {
      console.error(`  - ${v.file}: ${v.reason}`);
    }
    process.exit(1);
  }
  console.log("Telemetry audit PASSED (0 violations).");
}
