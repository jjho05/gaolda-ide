import path from "node:path";
import {
  type DaemonDiscovery,
  type DaemonStatus,
  DaemonStatusSchema,
  type HardwareSnapshot,
  HardwareSnapshotSchema,
  type Project,
  ProjectSchema,
  type ResourceProfile,
  ResourceProfileSchema,
  normalizeRepoPath,
} from "@gaolda/contracts";
import {
  ensureDaemonRunning,
  getDefaultRunDir,
  readValidDiscovery,
  stopDaemon,
} from "@gaolda/daemon";
import { GaoldaRpcClient } from "./client.js";

const DAEMON_NOT_RUNNING_MESSAGE =
  "gaolda-daemon is not running. Start it with: gaolda daemon start";

export const CLI_USAGE = `Usage: gaolda <command> [options]

Commands:
  status [--json]                                         Show daemon status
  hardware [--profile eco|balanced|performance] [--json]  Show or update hardware profile
  projects list [--json]                                  List registered projects
  projects add <path> [--name <name>] [--json]            Register a project path
  projects remove <id> [--json]                           Remove a registered project
  daemon start [--json]                                   Start gaolda-daemon if not running
  daemon stop [--json]                                    Stop running gaolda-daemon

Options:
  --json                                                  Output machine-readable JSON
  -h, --help                                              Show this help message
`;

/**
 * Structured result returned by `runCli`.
 */
export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Injectable dependencies for testing or overriding CLI runtime targets.
 */
export interface CliDeps {
  runDir?: string;
  dbPath?: string;
  timeoutMs?: number;
  readDiscovery?: typeof readValidDiscovery;
  ensureDaemon?: typeof ensureDaemonRunning;
  stopDaemonFn?: typeof stopDaemon;
}

type ParsedCommand =
  | { kind: "help" }
  | { kind: "usage_error"; message: string }
  | { kind: "status"; json: boolean }
  | { kind: "hardware"; json: boolean; profile?: ResourceProfile }
  | { kind: "projects_list"; json: boolean }
  | { kind: "projects_add"; json: boolean; path: string; name?: string }
  | { kind: "projects_remove"; json: boolean; id: string }
  | { kind: "daemon_start"; json: boolean }
  | { kind: "daemon_stop"; json: boolean };

function usageError(message: string): ParsedCommand {
  return { kind: "usage_error", message };
}

function parseCommandArgs(argv: string[]): ParsedCommand {
  const positionals: string[] = [];
  let json = false;
  let hasProfileFlag = false;
  let profileRaw: string | undefined;
  let hasNameFlag = false;
  let nameRaw: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }

    if (arg === "--json") {
      json = true;
      continue;
    }

    if (arg === "--profile") {
      hasProfileFlag = true;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        return usageError("Missing value for --profile (expected eco, balanced, or performance)");
      }
      profileRaw = next;
      i++;
      continue;
    }

    if (arg.startsWith("--profile=")) {
      hasProfileFlag = true;
      profileRaw = arg.slice("--profile=".length);
      if (profileRaw.length === 0) {
        return usageError("Missing value for --profile (expected eco, balanced, or performance)");
      }
      continue;
    }

    if (arg === "--name") {
      hasNameFlag = true;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        return usageError("Missing value for --name");
      }
      nameRaw = next;
      i++;
      continue;
    }

    if (arg.startsWith("--name=")) {
      hasNameFlag = true;
      nameRaw = arg.slice("--name=".length);
      if (nameRaw.length === 0) {
        return usageError("Missing value for --name");
      }
      continue;
    }

    if (arg.startsWith("-")) {
      return usageError(`Unknown option: ${arg}`);
    }

    positionals.push(arg);
  }

  const root = positionals[0];
  if (!root) {
    return usageError("Missing command");
  }

  switch (root) {
    case "status": {
      if (hasProfileFlag || hasNameFlag) {
        return usageError("Unexpected option for status command");
      }
      if (positionals.length > 1) {
        return usageError(`Unexpected argument for status: ${positionals[1]}`);
      }
      return { kind: "status", json };
    }

    case "hardware": {
      if (hasNameFlag) {
        return usageError("Unexpected option --name for hardware command");
      }
      if (positionals.length > 1) {
        return usageError(`Unexpected argument for hardware: ${positionals[1]}`);
      }
      if (!hasProfileFlag) {
        return { kind: "hardware", json };
      }
      const parsedProfile = ResourceProfileSchema.safeParse(profileRaw);
      if (!parsedProfile.success) {
        return usageError(
          `Invalid profile "${profileRaw ?? ""}". Expected one of: eco, balanced, performance`,
        );
      }
      return { kind: "hardware", json, profile: parsedProfile.data };
    }

    case "projects": {
      if (hasProfileFlag) {
        return usageError("Unexpected option --profile for projects command");
      }
      const sub = positionals[1];
      if (!sub) {
        return usageError("Missing projects subcommand (expected list, add, or remove)");
      }

      if (sub === "list") {
        if (hasNameFlag) {
          return usageError("Unexpected option --name for projects list");
        }
        if (positionals.length > 2) {
          return usageError(`Unexpected argument for projects list: ${positionals[2]}`);
        }
        return { kind: "projects_list", json };
      }

      if (sub === "add") {
        const projectPath = positionals[2];
        if (!projectPath) {
          return usageError("Missing <path> for projects add");
        }
        if (positionals.length > 3) {
          return usageError(`Unexpected argument for projects add: ${positionals[3]}`);
        }
        return {
          kind: "projects_add",
          json,
          path: projectPath,
          ...(nameRaw !== undefined ? { name: nameRaw } : {}),
        };
      }

      if (sub === "remove") {
        if (hasNameFlag) {
          return usageError("Unexpected option --name for projects remove");
        }
        const id = positionals[2];
        if (!id) {
          return usageError("Missing <id> for projects remove");
        }
        if (positionals.length > 3) {
          return usageError(`Unexpected argument for projects remove: ${positionals[3]}`);
        }
        return { kind: "projects_remove", json, id };
      }

      return usageError(`Unknown projects subcommand: ${sub}`);
    }

    case "daemon": {
      if (hasProfileFlag || hasNameFlag) {
        return usageError("Unexpected option for daemon command");
      }
      const sub = positionals[1];
      if (!sub) {
        return usageError("Missing daemon subcommand (expected start or stop)");
      }
      if (sub !== "start" && sub !== "stop") {
        return usageError(`Unknown daemon subcommand: ${sub}`);
      }
      if (positionals.length > 2) {
        return usageError(`Unexpected argument for daemon ${sub}: ${positionals[2]}`);
      }
      return sub === "start" ? { kind: "daemon_start", json } : { kind: "daemon_stop", json };
    }

    default:
      return usageError(`Unknown command: ${root}`);
  }
}

function isWindowsDriveOrUncPath(value: string): boolean {
  return /^[A-Za-z]:/.test(value) || value.startsWith("\\\\") || /^\/\/[^/]/.test(value);
}

function resolveCliProjectPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    return rawPath;
  }
  if (isWindowsDriveOrUncPath(trimmed)) {
    return normalizeRepoPath(trimmed);
  }
  const resolved = path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed);
  return normalizeRepoPath(resolved);
}

function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function formatKeyValueSection(
  title: string,
  rows: ReadonlyArray<readonly [string, string]>,
): string {
  const maxLabel = rows.reduce((max, [label]) => Math.max(max, label.length), 0);
  const lines = [title];
  for (const [label, value] of rows) {
    lines.push(`  ${`${label}:`.padEnd(maxLabel + 2)}${value}`);
  }
  return `${lines.join("\n")}\n`;
}

function formatTable(headers: readonly string[], rows: ReadonlyArray<readonly string[]>): string {
  const widths = headers.map((header, idx) =>
    rows.reduce((max, row) => Math.max(max, (row[idx] ?? "").length), header.length),
  );

  const renderRow = (cells: readonly string[]): string =>
    cells
      .map((cell, idx) => cell.padEnd(widths[idx] ?? cell.length))
      .join("  ")
      .trimEnd();

  const separator = widths.map((w) => "-".repeat(w));
  return `${[renderRow(headers), renderRow(separator), ...rows.map(renderRow)].join("\n")}\n`;
}

function formatStatusHuman(status: DaemonStatus): string {
  const rows: Array<[string, string]> = [
    ["PID", String(status.pid)],
    ["Protocol Version", status.protocolVersion],
    ["Mode", status.mode],
    ["Active Profile", status.activeProfile],
    ["Uptime", `${status.uptimeMs}ms`],
    ["Started At", status.startedAt],
  ];
  if (status.ideHost) {
    rows.push(["IDE Host", status.ideHost.state]);
  }
  return formatKeyValueSection("Gaolda Daemon Status", rows);
}

function formatHardwareHuman(snapshot: HardwareSnapshot): string {
  return formatKeyValueSection("Gaolda Hardware Profile", [
    ["GPU Backend", snapshot.gpuBackend],
    ["CPU Cores", String(snapshot.cpuCores)],
    ["Total RAM", `${snapshot.totalRamMb} MiB`],
    ["Free RAM", `${snapshot.freeRamMb} MiB`],
    ["Active Profile", snapshot.activeProfile],
    ["Recommended Profile", snapshot.recommendedProfile],
    ["App RAM Cap", `${snapshot.ramCapsMb.appTarget} / ${snapshot.ramCapsMb.appHardMax} MiB`],
    ["IDE RAM Cap", `${snapshot.ramCapsMb.ideTarget} / ${snapshot.ramCapsMb.ideHardMax} MiB`],
  ]);
}

function formatProjectsHuman(projects: readonly Project[]): string {
  if (projects.length === 0) {
    return "No projects registered.\n";
  }
  return formatTable(
    ["ID", "NAME", "PATH", "LAST OPENED"],
    projects.map((p) => [p.id, p.name, p.path, p.lastOpenedAt ?? "-"]),
  );
}

function sanitizeDiscoveryForOutput(discovery: DaemonDiscovery): {
  pid: number;
  host: string;
  port: number;
  startedAt: string;
  protocolVersion: string;
} {
  return {
    pid: discovery.pid,
    host: discovery.host,
    port: discovery.port,
    startedAt: discovery.startedAt,
    protocolVersion: discovery.protocolVersion,
  };
}

async function withLiveClient<T>(
  runDir: string,
  deps: CliDeps,
  fn: (client: GaoldaRpcClient) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; result: CliResult }> {
  const readDiscovery = deps.readDiscovery ?? readValidDiscovery;
  const discovery = await readDiscovery(runDir);
  if (!discovery) {
    return {
      ok: false,
      result: {
        exitCode: 1,
        stdout: "",
        stderr: `${DAEMON_NOT_RUNNING_MESSAGE}\n`,
      },
    };
  }

  const client = new GaoldaRpcClient(
    discovery,
    deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {},
  );
  try {
    const value = await fn(client);
    return { ok: true, value };
  } finally {
    client.close();
  }
}

/**
 * Executes a `gaolda` CLI command and returns structured exit code, stdout, and stderr.
 */
export async function runCli(argv: string[], deps: CliDeps = {}): Promise<CliResult> {
  const parsed = parseCommandArgs(argv);

  if (parsed.kind === "help") {
    return { exitCode: 0, stdout: CLI_USAGE, stderr: "" };
  }

  if (parsed.kind === "usage_error") {
    return {
      exitCode: 2,
      stdout: "",
      stderr: `Error: ${parsed.message}\n\n${CLI_USAGE}`,
    };
  }

  const runDir = deps.runDir ?? getDefaultRunDir();

  try {
    switch (parsed.kind) {
      case "daemon_start": {
        const ensureDaemon = deps.ensureDaemon ?? ensureDaemonRunning;
        const discovery = await ensureDaemon(runDir, {
          ...(deps.dbPath !== undefined ? { dbPath: deps.dbPath } : {}),
          ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
        });
        const summary = sanitizeDiscoveryForOutput(discovery);
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(summary)
            : `gaolda-daemon running (pid=${summary.pid}, http://${summary.host}:${summary.port})\n`,
          stderr: "",
        };
      }

      case "daemon_stop": {
        const stopDaemonFn = deps.stopDaemonFn ?? stopDaemon;
        const stopped = await stopDaemonFn(
          runDir,
          deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {},
        );
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson({ stopped })
            : stopped
              ? "gaolda-daemon stopped.\n"
              : "gaolda-daemon is not running.\n",
          stderr: "",
        };
      }

      case "status": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("daemon.status", {});
          return DaemonStatusSchema.parse(raw);
        });
        if (!res.ok) {
          return res.result;
        }
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatStatusHuman(res.value),
          stderr: "",
        };
      }

      case "hardware": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw =
            parsed.profile !== undefined
              ? await client.call("hardware.setProfile", { profile: parsed.profile })
              : await client.call("hardware.snapshot", {});
          return HardwareSnapshotSchema.parse(raw);
        });
        if (!res.ok) {
          return res.result;
        }
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatHardwareHuman(res.value),
          stderr: "",
        };
      }

      case "projects_list": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("projects.list", {});
          return ProjectSchema.array().parse(raw);
        });
        if (!res.ok) {
          return res.result;
        }
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatProjectsHuman(res.value),
          stderr: "",
        };
      }

      case "projects_add": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const params: Record<string, unknown> = {
            path: resolveCliProjectPath(parsed.path),
          };
          if (parsed.name !== undefined) {
            params.name = parsed.name;
          }
          const raw = await client.call("projects.register", params);
          return ProjectSchema.parse(raw);
        });
        if (!res.ok) {
          return res.result;
        }
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Registered project ${res.value.name} (${res.value.id}) -> ${res.value.path}\n`,
          stderr: "",
        };
      }

      case "projects_remove": {
        const res = await withLiveClient(runDir, deps, async (client) =>
          client.call("projects.remove", { id: parsed.id }),
        );
        if (!res.ok) {
          return res.result;
        }
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.removed
              ? `Removed project ${parsed.id}\n`
              : `Project not found: ${parsed.id}\n`,
          stderr: "",
        };
      }
    }
  } catch (err) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${err instanceof Error ? err.message : String(err)}\n`,
    };
  }
}
