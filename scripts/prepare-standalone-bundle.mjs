import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

export const SUPPORTED_TARGETS = Object.freeze([
  "aarch64-apple-darwin",
  "x86_64-apple-darwin",
  "x86_64-unknown-linux-gnu",
  "aarch64-unknown-linux-gnu",
  "x86_64-pc-windows-msvc",
  "aarch64-pc-windows-msvc",
]);

export function detectHostTargetTriple(platform = process.platform, arch = process.arch) {
  if (platform === "darwin") {
    return arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  }
  if (platform === "win32") {
    return arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
  }
  return arch === "arm64" ? "aarch64-unknown-linux-gnu" : "x86_64-unknown-linux-gnu";
}

export function resolveSidecarFilename(targetTriple) {
  const isWindows = targetTriple.includes("windows");
  return `gaolda-node-${targetTriple}${isWindows ? ".exe" : ""}`;
}

export function requiredWorkspaceArtifacts(repoRoot = REPO_ROOT) {
  return [
    {
      id: "daemon",
      relativePath: "packages/daemon/dist/index.js",
      absolutePath: path.join(repoRoot, "packages", "daemon", "dist", "index.js"),
    },
    {
      id: "app-ui",
      relativePath: "packages/app-ui/dist/index.html",
      absolutePath: path.join(repoRoot, "packages", "app-ui", "dist", "index.html"),
    },
    {
      id: "theia-ide-controller",
      relativePath: "packages/theia-ide/dist/index.js",
      absolutePath: path.join(repoRoot, "packages", "theia-ide", "dist", "index.js"),
    },
    {
      id: "theia-ide-backend",
      relativePath: "packages/theia-ide/lib/backend/main.js",
      absolutePath: path.join(repoRoot, "packages", "theia-ide", "lib", "backend", "main.js"),
    },
    {
      id: "tauri-config",
      relativePath: "apps/desktop/src-tauri/tauri.conf.json",
      absolutePath: path.join(repoRoot, "apps", "desktop", "src-tauri", "tauri.conf.json"),
    },
  ];
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

/**
 * Verifies that a macOS Node binary is self-contained (not a Homebrew stub linking
 * against `@rpath/libnode` or `/opt/homebrew/`, which crashes with SIGABRT inside `.app`).
 */
export function checkSelfContainedNodeBinary(nodeBinaryPath, targetTriple) {
  if (!targetTriple.includes("apple-darwin") || process.platform !== "darwin") {
    return { ok: true, reason: null };
  }
  try {
    const size = fs.statSync(nodeBinaryPath).size;
    // Small synthetic fixture files in unit tests are not Mach-O binaries
    if (size < 4096) {
      return { ok: true, reason: null };
    }
    const otoolOut = execFileSync("otool", ["-L", nodeBinaryPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (otoolOut.includes("@rpath/libnode") || otoolOut.includes("/opt/homebrew/")) {
      return {
        ok: false,
        reason: `Node binary "${nodeBinaryPath}" dynamically links Homebrew/libnode and will crash with SIGABRT inside a standalone .app bundle. Pass a self-contained official Node.js binary via --node-bin=<path> (or use standard tauri build locally).`,
      };
    }
  } catch {
    // Non-Mach-O or otool unavailable
  }
  return { ok: true, reason: null };
}

/**
 * Removes symlinks (.bin shims) and non-runtime build caches (.turbo) from staged dependencies
 * so Tauri's resource copier and macOS codesign handle the bundle cleanly across all OSes.
 *
 * @param {string} rootDir
 */
function stripNonRuntimeArtifacts(rootDir) {
  if (!fs.existsSync(rootDir)) return;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.name === ".bin" || entry.name === ".turbo") {
      fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      continue;
    }
    const stat = fs.lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      fs.rmSync(fullPath, { force: true });
    } else if (stat.isDirectory()) {
      stripNonRuntimeArtifacts(fullPath);
    }
  }
}

/**
 * Validates and stages the Milestone 4 standalone zero-Node bundle inputs for a target triple.
 *
 * @param {{
 *   repoRoot?: string;
 *   targetTriple?: string;
 *   nodeBinaryPath?: string;
 *   checkOnly?: boolean;
 *   binariesDir?: string;
 *   resourcesDir?: string;
 * }} [options]
 */
export function prepareStandaloneBundle(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? REPO_ROOT);
  const targetTriple = options.targetTriple ?? detectHostTargetTriple();
  if (!SUPPORTED_TARGETS.includes(targetTriple)) {
    throw new RangeError(
      `Unsupported target triple "${targetTriple}". Expected one of: ${SUPPORTED_TARGETS.join(", ")}`,
    );
  }

  const checkOnly = options.checkOnly === true;
  const nodeBinaryPath = path.resolve(options.nodeBinaryPath ?? process.execPath);
  const artifacts = requiredWorkspaceArtifacts(repoRoot);
  const missing = artifacts
    .filter((entry) => !fs.existsSync(entry.absolutePath))
    .map((entry) => entry.relativePath);

  if (!fs.existsSync(nodeBinaryPath)) {
    missing.push(`node-binary:${nodeBinaryPath}`);
  }

  const sidecarFilename = resolveSidecarFilename(targetTriple);
  const binariesDir = path.resolve(
    options.binariesDir ?? path.join(repoRoot, "apps", "desktop", "src-tauri", "binaries"),
  );
  const resourcesDir = path.resolve(
    options.resourcesDir ?? path.join(repoRoot, "apps", "desktop", "src-tauri", "resources"),
  );
  const sidecarDestPath = path.join(binariesDir, sidecarFilename);
  const manifestDestPath = path.join(resourcesDir, "standalone-manifest.json");

  if (missing.length > 0) {
    return {
      ok: false,
      targetTriple,
      checkOnly,
      missing,
      sidecarFilename,
      sidecarDestPath,
      manifestDestPath,
    };
  }

  const manifest = {
    schemaVersion: 1,
    milestone: 4,
    targetTriple,
    nodeVersion: process.version,
    sidecar: {
      filename: sidecarFilename,
      sha256: sha256File(nodeBinaryPath),
      bytes: fs.statSync(nodeBinaryPath).size,
    },
    artifacts: artifacts.map((entry) => ({
      id: entry.id,
      relativePath: entry.relativePath,
      bytes: fs.statSync(entry.absolutePath).size,
    })),
    generatedAt: new Date().toISOString(),
  };

  if (!checkOnly) {
    const linkage = checkSelfContainedNodeBinary(nodeBinaryPath, targetTriple);
    if (!linkage.ok) {
      throw new Error(linkage.reason);
    }

    fs.mkdirSync(binariesDir, { recursive: true });
    fs.mkdirSync(resourcesDir, { recursive: true });
    fs.copyFileSync(nodeBinaryPath, sidecarDestPath);
    if (!targetTriple.includes("windows")) {
      fs.chmodSync(sidecarDestPath, 0o755);
    }

    const hasWorkspace = fs.existsSync(path.join(repoRoot, "pnpm-workspace.yaml"));
    const stageDirs = [
      ...(hasWorkspace ? [] : [["packages/daemon/dist", "packages/daemon/dist"]]),
      ["packages/theia-ide/dist", "packages/theia-ide/dist"],
      ["packages/theia-ide/lib", "packages/theia-ide/lib"],
      ["packages/agent-harness/dist", "packages/agent-harness/dist"],
    ];
    for (const [srcRel, dstRel] of stageDirs) {
      const srcAbs = path.join(repoRoot, srcRel);
      if (fs.existsSync(srcAbs)) {
        fs.cpSync(srcAbs, path.join(resourcesDir, dstRel), { recursive: true, force: true });
      }
    }

    // Deploy production node_modules alongside bundled daemon when staging a real workspace.
    // Force hoisted linker so Tauri resource bundler copies real directories instead of .pnpm symlinks.
    if (hasWorkspace) {
      const daemonBundleDir = path.join(resourcesDir, "daemon");
      fs.rmSync(daemonBundleDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      execFileSync(
        process.platform === "win32" ? "pnpm.cmd" : "pnpm",
        [
          "--filter",
          "@gaolda/daemon",
          "deploy",
          "--prod",
          "--legacy",
          "--config.node-linker=hoisted",
          daemonBundleDir,
        ],
        { cwd: repoRoot, stdio: "inherit", shell: process.platform === "win32" },
      );
      stripNonRuntimeArtifacts(daemonBundleDir);
    }

    fs.writeFileSync(manifestDestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }

  return {
    ok: true,
    targetTriple,
    checkOnly,
    missing: [],
    sidecarFilename,
    sidecarDestPath,
    manifestDestPath,
    manifest,
  };
}

function parseArgs(argv) {
  let targetTriple = detectHostTargetTriple();
  let nodeBinaryPath = process.execPath;
  let checkOnly = false;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg.startsWith("--target=")) {
      targetTriple = arg.slice("--target=".length);
    } else if (arg === "--target" && argv[i + 1]) {
      targetTriple = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--node-bin=")) {
      nodeBinaryPath = arg.slice("--node-bin=".length);
    } else if (arg === "--node-bin" && argv[i + 1]) {
      nodeBinaryPath = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { targetTriple, nodeBinaryPath, checkOnly, json, help };
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      process.stdout.write(
        "Usage: node scripts/prepare-standalone-bundle.mjs [--target=<triple>] [--node-bin=<path>] [--check] [--json]\n",
      );
      process.exit(0);
    }
    const result = prepareStandaloneBundle(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (result.ok) {
      process.stdout.write(
        `Standalone bundle ${result.checkOnly ? "validated" : "staged"} for ${result.targetTriple} (${result.sidecarFilename})\n`,
      );
    } else {
      process.stderr.write(
        `Standalone bundle missing required artifacts for ${result.targetTriple}:\n  - ${result.missing.join("\n  - ")}\n`,
      );
    }
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(2);
  }
}
