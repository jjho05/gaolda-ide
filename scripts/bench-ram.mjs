import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Memory budget thresholds (in MiB) per resource profile and execution mode.
 *
 * - `eco` / `balanced` / `performance` govern the default Tauri v2 shell.
 * - `plan-b` governs the fallback Lazy Electron Shell ceiling (<=240 MB App, <=550 MB IDE).
 */
export const RAM_BUDGET_PROFILES = Object.freeze({
  eco: Object.freeze({
    app: Object.freeze({ targetMb: 150, hardMaxMb: 200 }),
    ide: Object.freeze({ targetMb: 420, hardMaxMb: 600 }),
  }),
  balanced: Object.freeze({
    app: Object.freeze({ targetMb: 220, hardMaxMb: 320 }),
    ide: Object.freeze({ targetMb: 650, hardMaxMb: 900 }),
  }),
  performance: Object.freeze({
    app: Object.freeze({ targetMb: 320, hardMaxMb: 480 }),
    ide: Object.freeze({ targetMb: 1024, hardMaxMb: 1536 }),
  }),
  "plan-b": Object.freeze({
    app: Object.freeze({ targetMb: 190, hardMaxMb: 240 }),
    ide: Object.freeze({ targetMb: 480, hardMaxMb: 550 }),
  }),
});

const VALID_MODES = new Set(["app", "ide"]);

const BENCH_SELF_PATTERN = /(?:^|[\s/\\])bench-ram\.mjs(?:\s|$)/i;

const EXCLUDED_WORKLOAD_PATTERNS = [
  { label: "llama-server", regex: /(?:^|[\s/\\])llama-server(?:\.exe)?(?:\s|$)/i },
  { label: "ollama", regex: /(?:^|[\s/\\])ollama(?:\.exe)?(?:\s|$)/i },
  { label: "lms", regex: /(?:^|[\s/\\])lms(?:\.exe)?(?:\s|$)/i },
  {
    label: "typescript-language-server",
    regex: /(?:^|[\s/\\])typescript-language-server(?:\.cmd|\.exe)?(?:\s|$)/i,
  },
  { label: "tsserver", regex: /(?:^|[\s/\\])tsserver(?:\.js|\.exe)?(?:\s|$)/i },
  { label: "rust-analyzer", regex: /(?:^|[\s/\\])rust-analyzer(?:\.exe)?(?:\s|$)/i },
  { label: "pyright", regex: /(?:^|[\s/\\])pyright(?:-langserver)?(?:\.cmd|\.exe)?(?:\s|$)/i },
  { label: "pylsp", regex: /(?:^|[\s/\\])pylsp(?:\.exe)?(?:\s|$)/i },
  { label: "clangd", regex: /(?:^|[\s/\\])clangd(?:\.exe)?(?:\s|$)/i },
  { label: "gopls", regex: /(?:^|[\s/\\])gopls(?:\.exe)?(?:\s|$)/i },
  { label: "jdtls", regex: /(?:^|[\s/\\])jdtls(?:[\s/\\]|$)/i },
  { label: "eslint_d", regex: /(?:^|[\s/\\])eslint_d(?:\.cmd|\.exe)?(?:\s|$)/i },
];

const GAOLDA_DESKTOP_PATTERNS = [
  /(?:^|[\s/\\"])gaolda-desktop(?:\.exe)?(?:\s|"|$)/i,
  /(?:^|[\s/\\"])Gaolda IDE(?:\.app|\.exe)?(?:[/\\"\s]|$)/,
];

const GAOLDA_CORE_PATTERNS = [
  { label: "gaolda-daemon", regex: /(?:^|[\s/\\"])gaolda-daemon(?:\.exe)?(?:\s|"|$)/i },
  {
    label: "gaolda-daemon",
    regex: /packages[/\\]daemon[/\\]dist[/\\]index\.js(?:\s|$)/i,
  },
  {
    label: "theia-ide",
    regex: /packages[/\\]theia-ide(?:[/\\]|$)/i,
  },
  {
    label: "theia-backend",
    regex: /lib[/\\]backend[/\\]main\.js(?:\s|$)/i,
  },
];

const WEBVIEW_HELPER_PATTERNS = [
  /(?:^|[\s/\\"])WebKitWebProcess(?:\s|"|$)/i,
  /(?:^|[\s/\\"])WKWebView(?:\s|"|$)/i,
  /(?:^|[\s/\\"])msedgewebview2(?:\.exe)?(?:\s|"|$)/i,
  /(?:^|[\s/\\"])WebKitNetworkProcess(?:\s|"|$)/i,
];

function roundMb(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Evaluates a measured RSS value (in MiB) against the Gaolda RAM budget.
 *
 * @param {"app" | "ide"} mode
 * @param {number} rssMb
 * @param {"eco" | "balanced" | "performance" | "plan-b"} [profile="eco"]
 * @returns {{ mode: string, profile: string, rssMb: number, targetMb: number, hardMaxMb: number, status: "pass" | "warn" | "fail" }}
 */
export function evaluateRamBudget(mode, rssMb, profile = "eco") {
  if (!VALID_MODES.has(mode)) {
    throw new RangeError(`Invalid mode "${mode}". Expected "app" or "ide".`);
  }
  const profileThresholds = RAM_BUDGET_PROFILES[profile];
  if (!profileThresholds) {
    throw new RangeError(
      `Invalid profile "${profile}". Expected one of: ${Object.keys(RAM_BUDGET_PROFILES).join(", ")}.`,
    );
  }
  if (typeof rssMb !== "number" || !Number.isFinite(rssMb) || rssMb < 0) {
    throw new RangeError(`Invalid rssMb "${rssMb}". Expected a non-negative finite number.`);
  }

  const { targetMb, hardMaxMb } = profileThresholds[mode];
  let status = "fail";
  if (rssMb <= targetMb) {
    status = "pass";
  } else if (rssMb <= hardMaxMb) {
    status = "warn";
  }

  return {
    mode,
    profile,
    rssMb: roundMb(rssMb),
    targetMb,
    hardMaxMb,
    status,
  };
}

/**
 * Parses POSIX `ps -axo pid=,ppid=,rss=,command=` output (macOS & Linux).
 *
 * @param {string} stdout
 * @returns {Array<{ pid: number, ppid: number, rssKb: number, rssMb: number, command: string }>}
 */
export function parsePosixPsOutput(stdout) {
  if (typeof stdout !== "string" || stdout.trim().length === 0) {
    return [];
  }

  const results = [];
  const lines = stdout.split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const pid = Number.parseInt(match[1], 10);
    const ppid = Number.parseInt(match[2], 10);
    const rssKb = Number.parseInt(match[3], 10);
    const command = match[4];
    if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(rssKb)) {
      continue;
    }
    results.push({
      pid,
      ppid,
      rssKb,
      rssMb: roundMb(rssKb / 1024),
      command,
    });
  }
  return results;
}

/**
 * Extracts `VmRSS` in KiB from Linux `/proc/<pid>/status` file text.
 *
 * @param {string} statusText
 * @returns {number | null}
 */
export function parseLinuxProcStatusRssKb(statusText) {
  if (typeof statusText !== "string") {
    return null;
  }
  const match = /^VmRSS:\s+(\d+)\s+kB\b/m.exec(statusText);
  if (!match) {
    return null;
  }
  const rssKb = Number.parseInt(match[1], 10);
  return Number.isFinite(rssKb) ? rssKb : null;
}

function parseLinuxProcStatusField(statusText, fieldName) {
  const regex = new RegExp(`^${fieldName}:\\s+(.+)$`, "m");
  const match = regex.exec(statusText);
  return match ? match[1].trim() : null;
}

/**
 * Parses PowerShell `Get-CimInstance Win32_Process | ConvertTo-Json` output.
 * Handles both single JSON object and array outputs and converts WorkingSetSize bytes to KiB/MiB.
 *
 * @param {string} jsonText
 * @returns {Array<{ pid: number, ppid: number, rssKb: number, rssMb: number, command: string }>}
 */
export function parseWindowsProcessJson(jsonText) {
  if (typeof jsonText !== "string" || jsonText.trim().length === 0) {
    return [];
  }
  const trimmed = jsonText.trim();
  if (trimmed === "null") {
    return [];
  }

  const parsed = JSON.parse(trimmed);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const results = [];

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const pid = Number(item.ProcessId);
    const ppid = Number(item.ParentProcessId ?? 0);
    const workingSetBytes = Number(item.WorkingSetSize ?? 0);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(workingSetBytes)) {
      continue;
    }
    const rawCmd =
      typeof item.CommandLine === "string" && item.CommandLine.trim().length > 0
        ? item.CommandLine.trim()
        : typeof item.Name === "string"
          ? item.Name.trim()
          : "";
    if (rawCmd.length === 0) continue;

    const rssKb = Math.round(workingSetBytes / 1024);
    results.push({
      pid,
      ppid,
      rssKb,
      rssMb: roundMb(workingSetBytes / (1024 * 1024)),
      command: rawCmd,
    });
  }

  return results;
}

function matchExcludedWorkload(command) {
  for (const pattern of EXCLUDED_WORKLOAD_PATTERNS) {
    if (pattern.regex.test(command)) {
      return pattern.label;
    }
  }
  return null;
}

function isGaoldaDesktopCommand(command) {
  return GAOLDA_DESKTOP_PATTERNS.some((regex) => regex.test(command));
}

function matchGaoldaCoreCommand(command) {
  for (const pattern of GAOLDA_CORE_PATTERNS) {
    if (pattern.regex.test(command)) {
      return pattern.label;
    }
  }
  return null;
}

function isWebViewHelperCommand(command) {
  return WEBVIEW_HELPER_PATTERNS.some((regex) => regex.test(command));
}

function hasGaoldaDesktopAncestor(proc, byPid, desktopPids) {
  const visited = new Set([proc.pid]);
  let currentPpid = proc.ppid;

  while (currentPpid > 0 && !visited.has(currentPpid)) {
    if (desktopPids.has(currentPpid)) {
      return true;
    }
    visited.add(currentPpid);
    const parent = byPid.get(currentPpid);
    if (!parent) {
      return false;
    }
    currentPpid = parent.ppid;
  }

  return false;
}

/**
 * Classifies host processes into Gaolda's own footprint vs. explicitly excluded
 * local LLM servers and user language servers. Foreign WebViews (e.g. Safari/Edge)
 * without a Gaolda desktop ancestor are ignored completely.
 *
 * @param {Array<{ pid: number, ppid: number, rssKb: number, rssMb?: number, command: string }>} processes
 */
export function classifyProcesses(processes) {
  const normalized = processes.map((proc) => ({
    pid: proc.pid,
    ppid: proc.ppid,
    rssKb: proc.rssKb,
    rssMb: typeof proc.rssMb === "number" ? proc.rssMb : roundMb(proc.rssKb / 1024),
    command: proc.command,
  }));

  const byPid = new Map();
  const desktopPids = new Set();

  for (const proc of normalized) {
    byPid.set(proc.pid, proc);
    if (
      !BENCH_SELF_PATTERN.test(proc.command) &&
      matchExcludedWorkload(proc.command) === null &&
      isGaoldaDesktopCommand(proc.command)
    ) {
      desktopPids.add(proc.pid);
    }
  }

  const gaoldaProcesses = [];
  const excludedProcesses = [];

  for (const proc of normalized) {
    if (BENCH_SELF_PATTERN.test(proc.command)) {
      continue;
    }

    // Exclusion runs first so LSPs or llama-server spawned under Gaolda/Theia never inflate Gaolda RSS.
    const excludedLabel = matchExcludedWorkload(proc.command);
    if (excludedLabel !== null) {
      excludedProcesses.push({ ...proc, category: excludedLabel });
      continue;
    }

    if (desktopPids.has(proc.pid)) {
      gaoldaProcesses.push({ ...proc, category: "gaolda-desktop" });
      continue;
    }

    const coreLabel = matchGaoldaCoreCommand(proc.command);
    if (coreLabel !== null) {
      gaoldaProcesses.push({ ...proc, category: coreLabel });
      continue;
    }

    if (
      isWebViewHelperCommand(proc.command) &&
      hasGaoldaDesktopAncestor(proc, byPid, desktopPids)
    ) {
      gaoldaProcesses.push({ ...proc, category: "webview-helper" });
    }
  }

  const gaoldaRssKb = gaoldaProcesses.reduce((sum, p) => sum + p.rssKb, 0);
  const excludedRssKb = excludedProcesses.reduce((sum, p) => sum + p.rssKb, 0);

  return {
    gaoldaProcesses,
    excludedProcesses,
    gaoldaRssKb,
    gaoldaRssMb: roundMb(gaoldaRssKb / 1024),
    excludedRssKb,
    excludedRssMb: roundMb(excludedRssKb / 1024),
  };
}

function sampleLinuxProcFs() {
  const entries = fs.readdirSync("/proc", { withFileTypes: true });
  const results = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) {
      continue;
    }
    const pid = Number.parseInt(entry.name, 10);
    try {
      const statusText = fs.readFileSync(`/proc/${pid}/status`, "utf8");
      const rssKb = parseLinuxProcStatusRssKb(statusText);
      if (rssKb === null) {
        continue;
      }
      const ppidRaw = parseLinuxProcStatusField(statusText, "PPid");
      const ppid = ppidRaw ? Number.parseInt(ppidRaw, 10) : 0;

      let command = "";
      try {
        const rawCmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
        command = rawCmdline.replaceAll("\0", " ").trim();
      } catch {
        command = "";
      }
      if (!command) {
        command = parseLinuxProcStatusField(statusText, "Name") ?? "";
      }
      if (!command) continue;

      results.push({
        pid,
        ppid: Number.isFinite(ppid) ? ppid : 0,
        rssKb,
        rssMb: roundMb(rssKb / 1024),
        command,
      });
    } catch {
      // Process may have exited or belong to another user with hidepid enabled.
    }
  }

  return results;
}

/**
 * Samples live host processes using OS-native inspection:
 * - Linux: `/proc` with `ps` fallback
 * - Windows: PowerShell `Get-CimInstance Win32_Process` JSON
 * - macOS / other POSIX: `ps -axo pid=,ppid=,rss=,command=`
 *
 * @param {NodeJS.Platform} [platform=process.platform]
 */
export function sampleHostProcesses(platform = process.platform) {
  if (platform === "win32") {
    const psCommand =
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,Name,CommandLine | ConvertTo-Json -Compress";
    const stdout = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psCommand],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    return parseWindowsProcessJson(stdout);
  }

  if (platform === "linux") {
    try {
      const procResults = sampleLinuxProcFs();
      if (procResults.length > 0) {
        return procResults;
      }
    } catch {
      // Fall back to POSIX ps below.
    }
  }

  const stdout = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return parsePosixPsOutput(stdout);
}

const CLI_USAGE = `Usage: node scripts/bench-ram.mjs [options]

Options:
  --mode=app|ide                            Target Gaolda mode (default: app)
  --profile=eco|balanced|performance|plan-b RAM budget profile (default: eco)
  --json                                    Output machine-readable JSON
  -h, --help                                Show this help message
`;

function parseCliArgs(argv) {
  let mode = "app";
  let profile = "eco";
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length);
      continue;
    }
    if (arg === "--mode") {
      const next = argv[i + 1];
      if (!next) {
        return { error: "Missing value for --mode" };
      }
      mode = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--profile=")) {
      profile = arg.slice("--profile=".length);
      continue;
    }
    if (arg === "--profile") {
      const next = argv[i + 1];
      if (!next) {
        return { error: "Missing value for --profile" };
      }
      profile = next;
      i += 1;
      continue;
    }
    return { error: `Unknown argument "${arg}"` };
  }

  if (!VALID_MODES.has(mode)) {
    return { error: `Invalid --mode "${mode}". Expected "app" or "ide".` };
  }
  if (!RAM_BUDGET_PROFILES[profile]) {
    return {
      error: `Invalid --profile "${profile}". Expected one of: ${Object.keys(RAM_BUDGET_PROFILES).join(", ")}.`,
    };
  }

  return { mode, profile, json, help };
}

function formatHumanReport(report) {
  const lines = [
    `Gaolda RAM Benchmark (${report.platform})`,
    `Mode: ${report.mode} | Profile: ${report.profile}`,
    `Gaolda RSS: ${report.rssMb} MiB (Target <= ${report.targetMb} MiB, Hard Max <= ${report.hardMaxMb} MiB) -> ${report.status.toUpperCase()}`,
    `Gaolda processes counted: ${report.gaoldaProcessCount}`,
  ];

  for (const proc of report.gaoldaProcesses) {
    lines.push(`  - [${proc.category}] pid=${proc.pid} ${proc.rssMb} MiB :: ${proc.command}`);
  }

  lines.push(
    `Excluded workloads (LLMs/LSPs): ${report.excludedProcessCount} process(es), ${report.excludedRssMb} MiB`,
  );
  for (const proc of report.excludedProcesses) {
    lines.push(
      `  - [excluded:${proc.category}] pid=${proc.pid} ${proc.rssMb} MiB :: ${proc.command}`,
    );
  }

  return `${lines.join("\n")}\n`;
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.error) {
    process.stderr.write(`Error: ${parsed.error}\n\n${CLI_USAGE}`);
    process.exit(2);
  }
  if (parsed.help) {
    process.stdout.write(CLI_USAGE);
    process.exit(0);
  }

  const processes = sampleHostProcesses();
  const classified = classifyProcesses(processes);
  const budget = evaluateRamBudget(parsed.mode, classified.gaoldaRssMb, parsed.profile);

  const report = {
    platform: process.platform,
    ...budget,
    gaoldaProcessCount: classified.gaoldaProcesses.length,
    excludedProcessCount: classified.excludedProcesses.length,
    excludedRssMb: classified.excludedRssMb,
    gaoldaProcesses: classified.gaoldaProcesses,
    excludedProcesses: classified.excludedProcesses,
  };

  if (parsed.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatHumanReport(report));
  }

  process.exit(budget.status === "fail" ? 1 : 0);
}
