import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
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

const TARGET_PLATFORM_PREBUILDS = Object.freeze({
  "aarch64-apple-darwin": new Set(["darwin-arm64", "darwin-universal"]),
  "x86_64-apple-darwin": new Set(["darwin-x64", "darwin-universal"]),
  "x86_64-unknown-linux-gnu": new Set(["linux-x64"]),
  "aarch64-unknown-linux-gnu": new Set(["linux-arm64"]),
  "x86_64-pc-windows-msvc": new Set(["win32-x64"]),
  "aarch64-pc-windows-msvc": new Set(["win32-arm64"]),
});

const PLATFORM_ARCH_ENTRY_RE =
  /^(?:darwin|win32|linux|linuxmusl|android|ios)[-_](?:arm64(?:-simulator)?|arm|ia32|x64(?:-simulator)?|x86_64|universal)(?:\.node)?$/i;
const DOC_OR_TEST_DIR_NAMES = new Set([
  "__tests__",
  "tests",
  "test",
  "docs",
  "example",
  "examples",
]);
const DOC_MARKDOWN_RE =
  /^(?:readme|changelog|history|contributing|authors|security)(?:\.[^.]+)?\.md$/i;
const DSH_ASSET_SEGMENT_RE = /(?:^|[/\\])(?:assets|skills|references|devtools)(?:[/\\]|$)/i;
const MSBUILD_TEMP_EXT_RE =
  /\.(?:tlog|lastbuildstate|obj|iobj|ipdb|ilk|pdb|vcxproj(?:\.[^.]+)?|sln)$/i;

function shouldPreserveTypeDeclaration(fullPath) {
  // Monaco Editor's worker can inspect bundled TypeScript lib definitions at runtime.
  const normalized = fullPath.replace(/\\/g, "/");
  return normalized.includes("/monaco-editor-core/esm/");
}

function isPrebuildContainer(dirPath) {
  const normalized = dirPath.replace(/\\/g, "/");
  return /(?:^|\/)(?:prebuilds|native\/bin)$/.test(normalized);
}

/**
 * Removes symlinks (.bin shims), pnpm store locks, source maps, type declarations,
 * foreign-target native prebuilds, and non-runtime docs/tests from staged dependencies
 * so standalone bundles stay lean and codesign cleanly across all OSes.
 *
 * @param {string} rootDir
 * @param {string} [targetTriple]
 */
export function stripNonRuntimeArtifacts(rootDir, targetTriple = detectHostTargetTriple()) {
  if (!fs.existsSync(rootDir)) return;
  const keepPrebuilds = TARGET_PLATFORM_PREBUILDS[targetTriple] ?? new Set();
  const rootNormalized = path.resolve(rootDir);

  function walk(dir) {
    const inPrebuildDir = isPrebuildContainer(dir);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const relPosix = path.relative(rootNormalized, fullPath).replace(/\\/g, "/");

      if (entry.name === ".bin" || entry.name === ".turbo" || entry.name === ".pnpm") {
        fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        continue;
      }

      if (inPrebuildDir && PLATFORM_ARCH_ENTRY_RE.test(entry.name)) {
        const normalizedArch = entry.name
          .toLowerCase()
          .replace(/\.node$/, "")
          .replace(/_/g, "-");
        if (keepPrebuilds.size > 0 && !keepPrebuilds.has(normalizedArch)) {
          fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
          continue;
        }
      }

      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        fs.rmSync(fullPath, { force: true });
        continue;
      }

      if (stat.isDirectory()) {
        const inGaoldaPkg = /(?:^|\/)node_modules\/@gaolda\/[^/]+$/.test(
          path.dirname(fullPath).replace(/\\/g, "/"),
        );
        if (
          inGaoldaPkg &&
          (entry.name === "src" || entry.name === "tests" || entry.name === "__tests__")
        ) {
          fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
          continue;
        }
        if (
          relPosix.includes("node_modules/") &&
          !relPosix.includes("@deepseek-ai/") &&
          DOC_OR_TEST_DIR_NAMES.has(entry.name)
        ) {
          fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
          continue;
        }
        if (
          relPosix.includes("node_modules/") &&
          (entry.name === "obj" || entry.name.endsWith(".tlog")) &&
          /(?:^|\/)build\//i.test(relPosix)
        ) {
          fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
          continue;
        }
        walk(fullPath);
        continue;
      }

      if (!stat.isFile()) continue;

      if (
        relPosix.includes("node_modules/") &&
        /(?:^|\/)build\//i.test(relPosix) &&
        MSBUILD_TEMP_EXT_RE.test(entry.name)
      ) {
        fs.rmSync(fullPath, { force: true });
        continue;
      }

      if (entry.name.endsWith(".map") || entry.name.endsWith(".tsbuildinfo")) {
        fs.rmSync(fullPath, { force: true });
        continue;
      }

      if (/\.d\.[cm]?ts$/.test(entry.name) && !shouldPreserveTypeDeclaration(fullPath)) {
        fs.rmSync(fullPath, { force: true });
        continue;
      }

      if (
        relPosix.includes("node_modules/") &&
        DOC_MARKDOWN_RE.test(entry.name) &&
        !DSH_ASSET_SEGMENT_RE.test(relPosix)
      ) {
        fs.rmSync(fullPath, { force: true });
        continue;
      }

      if (
        entry.name === "tsconfig.json" &&
        /(?:^|\/)node_modules\/@gaolda\/[^/]+\//.test(relPosix)
      ) {
        fs.rmSync(fullPath, { force: true });
      }
    }
  }

  walk(rootNormalized);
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
    // Overwriting a signed Mach-O in place keeps the destination inode and can
    // leave macOS executing it with SIGKILL. Remove it first so the sidecar gets
    // a fresh inode, then copy the clean Node binary.
    fs.rmSync(sidecarDestPath, { force: true });
    fs.copyFileSync(nodeBinaryPath, sidecarDestPath);
    if (!targetTriple.includes("windows")) {
      fs.chmodSync(sidecarDestPath, 0o755);
    }

    const hasWorkspace = fs.existsSync(path.join(repoRoot, "pnpm-workspace.yaml"));
    if (hasWorkspace) {
      // Production node_modules deployed below already includes @gaolda/theia-ide & @gaolda/agent-harness;
      // drop any stale Resources/packages copy to avoid shipping ~86 MiB twice.
      fs.rmSync(path.join(resourcesDir, "packages"), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 50,
      });

      // Deploy production node_modules alongside bundled daemon when staging a real workspace.
      // Force hoisted linker so Tauri resource bundler copies real directories instead of .pnpm symlinks.
      const daemonBundleDir = path.join(resourcesDir, "daemon");
      fs.rmSync(daemonBundleDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      // On Windows, node-gyp embeds `<cwd>/build/node.profdata` unquoted on Node 24+,
      // which breaks if the workspace path contains spaces (e.g. `Gaolda IDE`). Deploy
      // into a space-free temp dir first and move it into `daemonBundleDir` when needed.
      const needsSpaceFreeDeploy = process.platform === "win32" && daemonBundleDir.includes(" ");
      const stageTargetDir = needsSpaceFreeDeploy
        ? path.join(os.tmpdir(), `gaolda-daemon-deploy-${process.pid}`)
        : daemonBundleDir;
      if (needsSpaceFreeDeploy) {
        fs.rmSync(stageTargetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
      const childEnv = { ...process.env };
      if (!childEnv.npm_config_node_gyp) {
        try {
          const pnpmStoreDir = path.join(repoRoot, "node_modules", ".pnpm");
          const gypDir = fs
            .readdirSync(pnpmStoreDir)
            .find((name) => name.startsWith("node-gyp@12.") || name.startsWith("node-gyp@13."));
          if (gypDir) {
            const gypBin = path.join(
              pnpmStoreDir,
              gypDir,
              "node_modules",
              "node-gyp",
              "bin",
              "node-gyp.js",
            );
            if (fs.existsSync(gypBin)) {
              childEnv.npm_config_node_gyp = gypBin;
            }
          }
        } catch {
          // Fall back to pnpm's bundled node-gyp
        }
      }
      const deployTarget =
        !needsSpaceFreeDeploy &&
        !path.relative(repoRoot, stageTargetDir).startsWith("..") &&
        !path.isAbsolute(path.relative(repoRoot, stageTargetDir)) &&
        !path.relative(repoRoot, stageTargetDir).includes(" ")
          ? path.relative(repoRoot, stageTargetDir)
          : stageTargetDir;
      try {
        execFileSync(
          process.platform === "win32" ? "pnpm.cmd" : "pnpm",
          [
            "--filter",
            "@gaolda/daemon",
            "deploy",
            "--prod",
            "--legacy",
            "--config.node-linker=hoisted",
            deployTarget,
          ],
          { cwd: repoRoot, env: childEnv, stdio: "inherit", shell: process.platform === "win32" },
        );
        if (needsSpaceFreeDeploy) {
          fs.mkdirSync(path.dirname(daemonBundleDir), { recursive: true });
          try {
            fs.renameSync(stageTargetDir, daemonBundleDir);
          } catch {
            fs.cpSync(stageTargetDir, daemonBundleDir, { recursive: true, force: true });
            fs.rmSync(stageTargetDir, {
              recursive: true,
              force: true,
              maxRetries: 5,
              retryDelay: 50,
            });
          }
        }
      } catch (err) {
        if (needsSpaceFreeDeploy) {
          fs.rmSync(stageTargetDir, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 50,
          });
        }
        throw err;
      }
      stripNonRuntimeArtifacts(daemonBundleDir, targetTriple);
    } else {
      const stageDirs = [
        ["packages/daemon/dist", "packages/daemon/dist"],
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
      stripNonRuntimeArtifacts(path.join(resourcesDir, "packages"), targetTriple);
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
