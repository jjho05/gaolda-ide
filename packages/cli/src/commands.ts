import path from "node:path";
import {
  type ActiveLocalModelStatus,
  ActiveLocalModelStatusSchema,
  type CatalogModelEntry,
  CatalogModelEntrySchema,
  type CloudProviderConfig,
  CloudProviderConfigSchema,
  type DaemonDiscovery,
  type DaemonStatus,
  DaemonStatusSchema,
  type ExternalProviderDiscovery,
  ExternalProviderDiscoverySchema,
  type HardwareSnapshot,
  HardwareSnapshotSchema,
  type HfModelResult,
  HfModelResultSchema,
  type LocalModelEntry,
  LocalModelEntrySchema,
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
const PULL_RPC_TIMEOUT_MS = 10 * 60_000;
const LOAD_RPC_TIMEOUT_MS = 60_000;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const POSITIVE_INT_RE = /^\d+$/;

export const CLI_USAGE = `Usage: gaolda <command> [options]

Commands:
  status [--json]                                                      Show daemon status
  hardware [--profile eco|balanced|performance] [--json]               Show or update hardware profile
  projects list [--json]                                               List registered projects
  projects add <path> [--name <name>] [--json]                         Register a project path
  projects remove <id> [--json]                                        Remove a registered project
  models catalog [--json]                                              List curated GGUF catalog entries
  models list [--json]                                                 List installed local GGUF models
  models search <query> [--limit <n>] [--json]                         Search Hugging Face GGUF models
  models pull <catalogId|url> [--sha256 <hex>] [--name <name>] [--json] Download and verify a GGUF model
  models import <path> [--name <name>] [--copy|--no-copy] [--json]     Import a local GGUF model offline
  models load <id> [--ctx <n>] [--confirm-oversize] [--json]           Load a local GGUF model via llama-server
  models unload [--json]                                               Unload the active local GGUF model
  models status [--json]                                               Show active local model runtime status
  providers discover [--lan <url>] [--json]                            Discover Ollama / LM Studio nodes
  providers list [--json]                                              List configured cloud providers
  trust status|grant|revoke <projectId> [--json]                       Manage Repository Trust Grant
  worktrees list [projectId] [--json]                                  List active Git worktrees
  worktrees create <projectId> <taskId> [--json]                       Create isolated Git worktree
  worktrees promote <worktreeId> [--json]                              Promote worktree to active IDE
  worktrees merge|discard <worktreeId> [--json]                        Merge (squash) or discard worktree
  agents clis|sessions [projectId] [--json]                            Discover 5 CLIs or list sessions
  mcp list|import [projectId] [--json]                                 List or import MCP configs
  skills list [projectId] [--json]                                     List discovered SKILL.md skills
  extensions list|install-vsix [<path>] [--json]                       Manage offline .vsix extensions
  daemon start [--json]                                                Start gaolda-daemon if not running
  daemon stop [--json]                                                 Stop running gaolda-daemon

Options:
  --json                                                               Output machine-readable JSON
  -h, --help                                                           Show this help message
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
  | { kind: "models_catalog"; json: boolean }
  | { kind: "models_list"; json: boolean }
  | { kind: "models_search"; json: boolean; query: string; limit?: number }
  | { kind: "models_pull"; json: boolean; target: string; sha256?: string; name?: string }
  | {
      kind: "models_import";
      json: boolean;
      path: string;
      name?: string;
      copyIntoManagedDir?: boolean;
    }
  | {
      kind: "models_load";
      json: boolean;
      id: string;
      ctxSize?: number;
      confirmOversize: boolean;
    }
  | { kind: "models_unload"; json: boolean }
  | { kind: "models_status"; json: boolean }
  | { kind: "providers_discover"; json: boolean; lanHosts: string[] }
  | { kind: "providers_list"; json: boolean }
  | { kind: "trust_cmd"; json: boolean; action: "status" | "grant" | "revoke"; projectId: string }
  | { kind: "worktrees_list"; json: boolean; projectId?: string }
  | { kind: "worktrees_create"; json: boolean; projectId: string; taskId: string }
  | {
      kind: "worktrees_action";
      json: boolean;
      action: "promote" | "merge" | "discard";
      worktreeId: string;
    }
  | { kind: "agents_clis"; json: boolean; projectId?: string }
  | { kind: "agents_sessions"; json: boolean; projectId?: string }
  | { kind: "mcp_cmd"; json: boolean; action: "list" | "import"; projectId?: string }
  | { kind: "skills_list"; json: boolean; projectId?: string }
  | { kind: "extensions_list"; json: boolean }
  | { kind: "extensions_install"; json: boolean; vsixPath: string }
  | { kind: "specs_list"; json: boolean; projectId: string }
  | { kind: "specs_create"; json: boolean; projectId: string; id: string; title: string }
  | { kind: "specs_mode"; json: boolean; projectId: string; mode: "navigator" | "dag" }
  | { kind: "specs_dispatch"; json: boolean; projectId: string }
  | { kind: "browser_discover"; json: boolean }
  | { kind: "browser_status"; json: boolean }
  | { kind: "browser_launch"; json: boolean; url?: string }
  | { kind: "browser_navigate"; json: boolean; url: string }
  | { kind: "browser_ports"; json: boolean }
  | { kind: "browser_stop"; json: boolean }
  | { kind: "daemon_start"; json: boolean }
  | { kind: "daemon_stop"; json: boolean };

function usageError(message: string): ParsedCommand {
  return { kind: "usage_error", message };
}

type OptionName =
  | "profile"
  | "name"
  | "sha256"
  | "ctx"
  | "limit"
  | "lan"
  | "copy"
  | "confirmOversize";

interface ParsedFlags {
  json: boolean;
  positionals: string[];
  usedOptions: Set<OptionName>;
  profile?: string;
  name?: string;
  sha256?: string;
  ctx?: string;
  limit?: string;
  lanHosts: string[];
  copyIntoManagedDir?: boolean;
  confirmOversize: boolean;
}

function readOptionValue(
  argv: string[],
  index: number,
  flag: string,
): { ok: true; value: string; nextIndex: number } | { ok: false; error: ParsedCommand } {
  const arg = argv[index] ?? "";
  if (arg === flag) {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("-")) {
      return { ok: false, error: usageError(`Missing value for ${flag}`) };
    }
    return { ok: true, value: next, nextIndex: index + 1 };
  }
  const value = arg.slice(flag.length + 1);
  if (value.length === 0) {
    return { ok: false, error: usageError(`Missing value for ${flag}`) };
  }
  return { ok: true, value, nextIndex: index };
}

function assertAllowedOptions(
  used: ReadonlySet<OptionName>,
  allowed: ReadonlySet<OptionName>,
  commandLabel: string,
): ParsedCommand | null {
  for (const opt of used) {
    if (!allowed.has(opt)) {
      return usageError(`Unexpected option for ${commandLabel}`);
    }
  }
  return null;
}

function parsePositiveIntOption(raw: string, max?: number): number | null {
  if (!POSITIVE_INT_RE.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    return null;
  }
  return parsed;
}

function parseFlags(
  argv: string[],
): { ok: true; flags: ParsedFlags } | { ok: false; error: ParsedCommand } {
  const flags: ParsedFlags = {
    json: false,
    positionals: [],
    usedOptions: new Set<OptionName>(),
    lanHosts: [],
    confirmOversize: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      return { ok: false, error: { kind: "help" } };
    }

    if (arg === "--json") {
      flags.json = true;
      continue;
    }

    if (arg === "--confirm-oversize") {
      flags.usedOptions.add("confirmOversize");
      flags.confirmOversize = true;
      continue;
    }

    if (arg === "--copy" || arg === "--no-copy" || arg.startsWith("--copy=")) {
      flags.usedOptions.add("copy");
      if (arg === "--copy") {
        flags.copyIntoManagedDir = true;
      } else if (arg === "--no-copy") {
        flags.copyIntoManagedDir = false;
      } else {
        const rawVal = arg.slice("--copy=".length).toLowerCase();
        if (rawVal === "true") {
          flags.copyIntoManagedDir = true;
        } else if (rawVal === "false") {
          flags.copyIntoManagedDir = false;
        } else {
          return { ok: false, error: usageError(`Invalid value for --copy: ${rawVal}`) };
        }
      }
      continue;
    }

    const valueHandlers: Array<[string, OptionName, (val: string) => void]> = [
      [
        "--profile",
        "profile",
        (val) => {
          flags.profile = val;
        },
      ],
      [
        "--name",
        "name",
        (val) => {
          flags.name = val;
        },
      ],
      [
        "--sha256",
        "sha256",
        (val) => {
          flags.sha256 = val;
        },
      ],
      [
        "--ctx",
        "ctx",
        (val) => {
          flags.ctx = val;
        },
      ],
      [
        "--limit",
        "limit",
        (val) => {
          flags.limit = val;
        },
      ],
      [
        "--lan",
        "lan",
        (val) => {
          flags.lanHosts.push(val);
        },
      ],
    ];

    let matchedValueFlag = false;
    for (const [flagName, optKey, assign] of valueHandlers) {
      if (arg === flagName || arg.startsWith(`${flagName}=`)) {
        const res = readOptionValue(argv, i, flagName);
        if (!res.ok) {
          return { ok: false, error: res.error };
        }
        flags.usedOptions.add(optKey);
        assign(res.value);
        i = res.nextIndex;
        matchedValueFlag = true;
        break;
      }
    }
    if (matchedValueFlag) {
      continue;
    }

    if (arg.startsWith("-")) {
      return { ok: false, error: usageError(`Unknown option: ${arg}`) };
    }

    flags.positionals.push(arg);
  }

  return { ok: true, flags };
}

function parseModelsSubcommand(flags: ParsedFlags): ParsedCommand {
  const { json, positionals, usedOptions } = flags;
  const sub = positionals[1];
  if (!sub) {
    return usageError(
      "Missing models subcommand (expected catalog, list, search, pull, import, load, unload, or status)",
    );
  }

  switch (sub) {
    case "catalog":
    case "list":
    case "unload":
    case "status": {
      const optErr = assertAllowedOptions(usedOptions, new Set(), `models ${sub}`);
      if (optErr) return optErr;
      if (positionals.length > 2) {
        return usageError(`Unexpected argument for models ${sub}: ${positionals[2]}`);
      }
      const kindMap = {
        catalog: "models_catalog",
        list: "models_list",
        unload: "models_unload",
        status: "models_status",
      } as const;
      return { kind: kindMap[sub], json };
    }

    case "search": {
      const optErr = assertAllowedOptions(usedOptions, new Set(["limit"]), "models search");
      if (optErr) return optErr;
      const query = positionals[2];
      if (!query || query.trim().length === 0) {
        return usageError("Missing <query> for models search");
      }
      if (positionals.length > 3) {
        return usageError(`Unexpected argument for models search: ${positionals[3]}`);
      }
      let limit: number | undefined;
      if (flags.limit !== undefined) {
        const parsedLimit = parsePositiveIntOption(flags.limit, 100);
        if (parsedLimit === null) {
          return usageError("Invalid value for --limit (expected integer 1..100)");
        }
        limit = parsedLimit;
      }
      return {
        kind: "models_search",
        json,
        query,
        ...(limit !== undefined ? { limit } : {}),
      };
    }

    case "pull": {
      const optErr = assertAllowedOptions(usedOptions, new Set(["sha256", "name"]), "models pull");
      if (optErr) return optErr;
      const target = positionals[2];
      if (!target || target.trim().length === 0) {
        return usageError("Missing <catalogId|url> for models pull");
      }
      if (positionals.length > 3) {
        return usageError(`Unexpected argument for models pull: ${positionals[3]}`);
      }
      let sha256: string | undefined;
      if (flags.sha256 !== undefined) {
        if (!SHA256_HEX_RE.test(flags.sha256.trim())) {
          return usageError("Invalid value for --sha256 (expected 64-character hex string)");
        }
        sha256 = flags.sha256.trim().toLowerCase();
      }
      return {
        kind: "models_pull",
        json,
        target,
        ...(sha256 !== undefined ? { sha256 } : {}),
        ...(flags.name !== undefined ? { name: flags.name } : {}),
      };
    }

    case "import": {
      const optErr = assertAllowedOptions(usedOptions, new Set(["name", "copy"]), "models import");
      if (optErr) return optErr;
      const modelPath = positionals[2];
      if (!modelPath || modelPath.trim().length === 0) {
        return usageError("Missing <path> for models import");
      }
      if (positionals.length > 3) {
        return usageError(`Unexpected argument for models import: ${positionals[3]}`);
      }
      return {
        kind: "models_import",
        json,
        path: modelPath,
        ...(flags.name !== undefined ? { name: flags.name } : {}),
        ...(flags.copyIntoManagedDir !== undefined
          ? { copyIntoManagedDir: flags.copyIntoManagedDir }
          : {}),
      };
    }

    case "load": {
      const optErr = assertAllowedOptions(
        usedOptions,
        new Set(["ctx", "confirmOversize"]),
        "models load",
      );
      if (optErr) return optErr;
      const id = positionals[2];
      if (!id || id.trim().length === 0) {
        return usageError("Missing <id> for models load");
      }
      if (positionals.length > 3) {
        return usageError(`Unexpected argument for models load: ${positionals[3]}`);
      }
      let ctxSize: number | undefined;
      if (flags.ctx !== undefined) {
        const parsedCtx = parsePositiveIntOption(flags.ctx);
        if (parsedCtx === null) {
          return usageError("Invalid value for --ctx (expected positive integer)");
        }
        ctxSize = parsedCtx;
      }
      return {
        kind: "models_load",
        json,
        id,
        ...(ctxSize !== undefined ? { ctxSize } : {}),
        confirmOversize: flags.confirmOversize,
      };
    }

    default:
      return usageError(`Unknown models subcommand: ${sub}`);
  }
}

function parseProvidersSubcommand(flags: ParsedFlags): ParsedCommand {
  const { json, positionals, usedOptions, lanHosts } = flags;
  const sub = positionals[1];
  if (!sub) {
    return usageError("Missing providers subcommand (expected discover or list)");
  }

  if (sub === "discover") {
    const optErr = assertAllowedOptions(usedOptions, new Set(["lan"]), "providers discover");
    if (optErr) return optErr;
    if (positionals.length > 2) {
      return usageError(`Unexpected argument for providers discover: ${positionals[2]}`);
    }
    return { kind: "providers_discover", json, lanHosts };
  }

  if (sub === "list") {
    const optErr = assertAllowedOptions(usedOptions, new Set(), "providers list");
    if (optErr) return optErr;
    if (positionals.length > 2) {
      return usageError(`Unexpected argument for providers list: ${positionals[2]}`);
    }
    return { kind: "providers_list", json };
  }

  return usageError(`Unknown providers subcommand: ${sub}`);
}

function parseCommandArgs(argv: string[]): ParsedCommand {
  const parsedFlags = parseFlags(argv);
  if (!parsedFlags.ok) {
    return parsedFlags.error;
  }

  const { flags } = parsedFlags;
  const { json, positionals, usedOptions } = flags;
  const root = positionals[0];
  if (!root) {
    return usageError("Missing command");
  }

  switch (root) {
    case "status": {
      const optErr = assertAllowedOptions(usedOptions, new Set(), "status");
      if (optErr) return optErr;
      if (positionals.length > 1) {
        return usageError(`Unexpected argument for status: ${positionals[1]}`);
      }
      return { kind: "status", json };
    }

    case "hardware": {
      const optErr = assertAllowedOptions(usedOptions, new Set(["profile"]), "hardware");
      if (optErr) return optErr;
      if (positionals.length > 1) {
        return usageError(`Unexpected argument for hardware: ${positionals[1]}`);
      }
      if (!usedOptions.has("profile")) {
        return { kind: "hardware", json };
      }
      const parsedProfile = ResourceProfileSchema.safeParse(flags.profile);
      if (!parsedProfile.success) {
        return usageError(
          `Invalid profile "${flags.profile ?? ""}". Expected one of: eco, balanced, performance`,
        );
      }
      return { kind: "hardware", json, profile: parsedProfile.data };
    }

    case "projects": {
      const sub = positionals[1];
      if (!sub) {
        return usageError("Missing projects subcommand (expected list, add, or remove)");
      }
      if (sub === "list") {
        const optErr = assertAllowedOptions(usedOptions, new Set(), "projects list");
        if (optErr) return optErr;
        if (positionals.length > 2) {
          return usageError(`Unexpected argument for projects list: ${positionals[2]}`);
        }
        return { kind: "projects_list", json };
      }
      if (sub === "add") {
        const optErr = assertAllowedOptions(usedOptions, new Set(["name"]), "projects add");
        if (optErr) return optErr;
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
          ...(flags.name !== undefined ? { name: flags.name } : {}),
        };
      }
      if (sub === "remove") {
        const optErr = assertAllowedOptions(usedOptions, new Set(), "projects remove");
        if (optErr) return optErr;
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

    case "models":
      return parseModelsSubcommand(flags);

    case "providers":
      return parseProvidersSubcommand(flags);

    case "trust": {
      const sub = positionals[1];
      const projectId = positionals[2];
      if ((sub !== "status" && sub !== "grant" && sub !== "revoke") || !projectId) {
        return usageError("Usage: gaolda trust status|grant|revoke <projectId> [--json]");
      }
      return { kind: "trust_cmd", json, action: sub, projectId };
    }

    case "worktrees": {
      const sub = positionals[1];
      if (sub === "list") {
        return {
          kind: "worktrees_list",
          json,
          ...(positionals[2] ? { projectId: positionals[2] } : {}),
        };
      }
      if (sub === "create") {
        const projectId = positionals[2];
        const taskId = positionals[3];
        if (!projectId || !taskId) {
          return usageError("Usage: gaolda worktrees create <projectId> <taskId> [--json]");
        }
        return { kind: "worktrees_create", json, projectId, taskId };
      }
      if (sub === "promote" || sub === "merge" || sub === "discard") {
        const worktreeId = positionals[2];
        if (!worktreeId) {
          return usageError(`Usage: gaolda worktrees ${sub} <worktreeId> [--json]`);
        }
        return { kind: "worktrees_action", json, action: sub, worktreeId };
      }
      return usageError("Unknown worktrees subcommand (list|create|promote|merge|discard)");
    }

    case "agents": {
      const sub = positionals[1];
      if (sub === "clis") {
        return {
          kind: "agents_clis",
          json,
          ...(positionals[2] ? { projectId: positionals[2] } : {}),
        };
      }
      if (sub === "sessions") {
        return {
          kind: "agents_sessions",
          json,
          ...(positionals[2] ? { projectId: positionals[2] } : {}),
        };
      }
      return usageError("Unknown agents subcommand (clis|sessions)");
    }

    case "mcp": {
      const sub = positionals[1];
      if (sub === "list" || sub === "import") {
        return {
          kind: "mcp_cmd",
          json,
          action: sub,
          ...(positionals[2] ? { projectId: positionals[2] } : {}),
        };
      }
      return usageError("Unknown mcp subcommand (list|import)");
    }

    case "skills": {
      const sub = positionals[1];
      if (sub === "list") {
        return {
          kind: "skills_list",
          json,
          ...(positionals[2] ? { projectId: positionals[2] } : {}),
        };
      }
      return usageError("Unknown skills subcommand (list)");
    }

    case "extensions": {
      const sub = positionals[1];
      if (sub === "list") {
        return { kind: "extensions_list", json };
      }
      if (sub === "install-vsix") {
        const vsixPath = positionals[2];
        if (!vsixPath) {
          return usageError("Usage: gaolda extensions install-vsix <path> [--json]");
        }
        return { kind: "extensions_install", json, vsixPath: path.resolve(vsixPath) };
      }
      return usageError("Unknown extensions subcommand (list|install-vsix)");
    }

    case "specs": {
      const sub = positionals[1];
      if (sub === "list") {
        const projectId = positionals[2];
        if (!projectId) return usageError("Usage: gaolda specs list <projectId> [--json]");
        return { kind: "specs_list", json, projectId };
      }
      if (sub === "create") {
        const projectId = positionals[2];
        const id = positionals[3];
        const title = positionals.slice(4).join(" ").trim();
        if (!projectId || !id || !title) {
          return usageError("Usage: gaolda specs create <projectId> <id> <title> [--json]");
        }
        return { kind: "specs_create", json, projectId, id, title };
      }
      if (sub === "mode") {
        const projectId = positionals[2];
        const mode = positionals[3];
        if (!projectId || (mode !== "navigator" && mode !== "dag")) {
          return usageError("Usage: gaolda specs mode <projectId> navigator|dag [--json]");
        }
        return { kind: "specs_mode", json, projectId, mode };
      }
      if (sub === "dispatch") {
        const projectId = positionals[2];
        if (!projectId) return usageError("Usage: gaolda specs dispatch <projectId> [--json]");
        return { kind: "specs_dispatch", json, projectId };
      }
      return usageError("Unknown specs subcommand (list|create|mode|dispatch)");
    }

    case "browser": {
      const sub = positionals[1];
      if (sub === "discover") return { kind: "browser_discover", json };
      if (sub === "status") return { kind: "browser_status", json };
      if (sub === "launch") {
        return {
          kind: "browser_launch",
          json,
          ...(positionals[2] ? { url: positionals[2] } : {}),
        };
      }
      if (sub === "navigate") {
        const url = positionals[2];
        if (!url) return usageError("Usage: gaolda browser navigate <url> [--json]");
        return { kind: "browser_navigate", json, url };
      }
      if (sub === "ports") return { kind: "browser_ports", json };
      if (sub === "stop") return { kind: "browser_stop", json };
      return usageError("Unknown browser subcommand (discover|status|launch|navigate|ports|stop)");
    }

    case "daemon": {
      const optErr = assertAllowedOptions(usedOptions, new Set(), "daemon");
      if (optErr) return optErr;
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

function resolveCliLocalFilePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || isWindowsDriveOrUncPath(trimmed)) {
    return trimmed;
  }
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed);
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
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

function formatCatalogHuman(entries: readonly CatalogModelEntry[]): string {
  if (entries.length === 0) {
    return "No catalog models available.\n";
  }
  return formatTable(
    ["ID", "NAME", "QUANT", "SIZE", "PROFILE", "CTX", "FIM"],
    entries.map((m) => [
      m.id,
      m.name,
      m.quantization,
      formatBytes(m.sizeBytes),
      m.minProfile,
      String(m.defaultCtx),
      m.supportsFim ? "yes" : "no",
    ]),
  );
}

function formatLocalModelsHuman(models: readonly LocalModelEntry[]): string {
  if (models.length === 0) {
    return "No local models installed.\n";
  }
  return formatTable(
    ["ID", "NAME", "QUANT", "SIZE", "SOURCE", "PATH"],
    models.map((m) => [
      m.id,
      m.name,
      m.quantization,
      formatBytes(m.sizeBytes),
      m.source,
      m.localPath,
    ]),
  );
}

function formatHfSearchHuman(results: readonly HfModelResult[]): string {
  if (results.length === 0) {
    return "No matching Hugging Face GGUF models found.\n";
  }
  return formatTable(
    ["REPO", "FILE", "QUANT", "SIZE", "DOWNLOADS", "LIKES"],
    results.map((r) => [
      r.repoId,
      r.fileName,
      r.quantization,
      formatBytes(r.sizeBytes),
      String(r.downloads),
      String(r.likes),
    ]),
  );
}

function formatActiveModelStatusHuman(status: ActiveLocalModelStatus): string {
  return formatKeyValueSection("Gaolda Local Model Status", [
    ["State", status.state],
    ["Model", status.modelName ?? "-"],
    ["Model ID", status.modelId ?? "-"],
    ["Base URL", status.baseUrl ?? "-"],
    ["Context Size", status.ctxSize !== null ? String(status.ctxSize) : "-"],
    ["Estimated RAM", status.estimatedRamMb !== null ? `${status.estimatedRamMb} MiB` : "-"],
    ["Throughput", status.tokensPerSec !== null ? `${status.tokensPerSec} tok/s` : "-"],
    ["Last Used", status.lastUsedAt ?? "-"],
  ]);
}

function formatExternalProvidersHuman(providers: readonly ExternalProviderDiscovery[]): string {
  if (providers.length === 0) {
    return "No external providers discovered.\n";
  }
  return formatTable(
    ["ID", "KIND", "SCOPE", "BASE URL", "REACHABLE", "LATENCY", "MODELS"],
    providers.map((p) => [
      p.id,
      p.kind,
      p.scope,
      p.baseUrl,
      p.reachable ? "yes" : "no",
      p.latencyMs !== null ? `${p.latencyMs}ms` : "-",
      p.models.length > 0 ? p.models.join(", ") : "-",
    ]),
  );
}

function formatCloudProvidersHuman(providers: readonly CloudProviderConfig[]): string {
  if (providers.length === 0) {
    return "No cloud providers configured.\n";
  }
  return formatTable(
    ["ID", "PROVIDER", "NAME", "MODEL", "API KEY", "CACHE", "ENABLED"],
    providers.map((p) => [
      p.id,
      p.provider,
      p.displayName,
      p.defaultModel,
      p.hasApiKey ? (p.keyHint ?? "configured") : "none",
      p.promptCacheEnabled ? "on" : "off",
      p.enabled ? "yes" : "no",
    ]),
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
        if (!res.ok) return res.result;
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
        if (!res.ok) return res.result;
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
        if (!res.ok) return res.result;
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
        if (!res.ok) return res.result;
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
        if (!res.ok) return res.result;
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

      case "models_catalog": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("models.catalog", {});
          return CatalogModelEntrySchema.array().parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatCatalogHuman(res.value),
          stderr: "",
        };
      }

      case "models_list": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("models.list", {});
          return LocalModelEntrySchema.array().parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatLocalModelsHuman(res.value),
          stderr: "",
        };
      }

      case "models_search": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("models.searchHf", {
            query: parsed.query,
            ...(parsed.limit !== undefined ? { limit: parsed.limit } : {}),
          });
          return HfModelResultSchema.array().parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatHfSearchHuman(res.value),
          stderr: "",
        };
      }

      case "models_pull": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const params: Record<string, unknown> = isHttpUrl(parsed.target)
            ? { url: parsed.target }
            : { catalogId: parsed.target };
          if (parsed.sha256 !== undefined) {
            params.expectedSha256 = parsed.sha256;
          }
          if (parsed.name !== undefined) {
            params.name = parsed.name;
          }
          const raw = await client.call("models.download", params, {
            timeoutMs: deps.timeoutMs ?? PULL_RPC_TIMEOUT_MS,
          });
          return LocalModelEntrySchema.parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Downloaded ${res.value.name} (${res.value.id}) -> ${res.value.localPath} [${res.value.quantization}, ${formatBytes(res.value.sizeBytes)}]\n`,
          stderr: "",
        };
      }

      case "models_import": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const params: Record<string, unknown> = {
            sourcePath: resolveCliLocalFilePath(parsed.path),
          };
          if (parsed.name !== undefined) {
            params.displayName = parsed.name;
          }
          if (parsed.copyIntoManagedDir !== undefined) {
            params.copyIntoManagedDir = parsed.copyIntoManagedDir;
          }
          const raw = await client.call("models.importLocal", params, {
            timeoutMs: deps.timeoutMs ?? PULL_RPC_TIMEOUT_MS,
          });
          return LocalModelEntrySchema.parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Imported ${res.value.name} (${res.value.id}) -> ${res.value.localPath} [${res.value.quantization}, ${formatBytes(res.value.sizeBytes)}]\n`,
          stderr: "",
        };
      }

      case "models_load": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const params: Record<string, unknown> = { id: parsed.id };
          if (parsed.ctxSize !== undefined) {
            params.ctxSize = parsed.ctxSize;
          }
          if (parsed.confirmOversize) {
            params.confirmOversize = true;
          }
          const raw = await client.call("models.load", params, {
            timeoutMs: deps.timeoutMs ?? LOAD_RPC_TIMEOUT_MS,
          });
          return ActiveLocalModelStatusSchema.parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatActiveModelStatusHuman(res.value),
          stderr: "",
        };
      }

      case "models_unload": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("models.unload", {});
          return ActiveLocalModelStatusSchema.parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Local model unloaded (state=${res.value.state}).\n`,
          stderr: "",
        };
      }

      case "models_status": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("models.activeStatus", {});
          return ActiveLocalModelStatusSchema.parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatActiveModelStatusHuman(res.value),
          stderr: "",
        };
      }

      case "providers_discover": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const params: Record<string, unknown> = {};
          if (parsed.lanHosts.length > 0) {
            params.lanHosts = parsed.lanHosts;
          }
          const raw = await client.call("providers.discover", params);
          return ExternalProviderDiscoverySchema.array().parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatExternalProvidersHuman(res.value),
          stderr: "",
        };
      }

      case "providers_list": {
        const res = await withLiveClient(runDir, deps, async (client) => {
          const raw = await client.call("providers.list", {});
          return CloudProviderConfigSchema.array().parse(raw);
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : formatCloudProvidersHuman(res.value),
          stderr: "",
        };
      }

      case "trust_cmd": {
        const method =
          parsed.action === "grant"
            ? "trust.grant"
            : parsed.action === "revoke"
              ? "trust.revoke"
              : "trust.status";
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call(method, { projectId: parsed.projectId }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Trust (${res.value.projectId}): ${res.value.status} [${res.value.currentHash.slice(0, 12)}]\n`,
          stderr: "",
        };
      }

      case "worktrees_list": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("worktrees.list", parsed.projectId ? { projectId: parsed.projectId } : {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.length === 0
              ? "No worktrees registered.\n"
              : formatTable(
                  ["ID", "BRANCH", "STATUS", "IDE", "PATH"],
                  res.value.map((w) => [
                    w.id,
                    w.branch,
                    w.status,
                    w.promotedToIde ? "hot" : "-",
                    w.path,
                  ]),
                ),
          stderr: "",
        };
      }

      case "worktrees_create": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("worktrees.create", {
            projectId: parsed.projectId,
            taskId: parsed.taskId,
          }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Created worktree ${res.value.id} (${res.value.branch}) at ${res.value.path}\n`,
          stderr: "",
        };
      }

      case "worktrees_action": {
        const res = await withLiveClient<unknown>(runDir, deps, async (client) => {
          if (parsed.action === "promote") {
            return client.call("worktrees.promoteToIde", { worktreeId: parsed.worktreeId });
          }
          if (parsed.action === "merge") {
            return client.call("worktrees.merge", {
              worktreeId: parsed.worktreeId,
              strategy: "squash",
            });
          }
          return client.call("worktrees.discard", { worktreeId: parsed.worktreeId });
        });
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : `Worktree ${parsed.action} complete.\n`,
          stderr: "",
        };
      }

      case "agents_clis": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("clis.discover", parsed.projectId ? { projectId: parsed.projectId } : {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : formatTable(
                ["ID", "NAME", "INSTALLED", "STRUCTURED", "RESUME"],
                res.value.map((c) => [
                  c.id,
                  c.displayName,
                  c.installed ? "yes" : "no",
                  c.supportsStructured ? "yes" : "no",
                  c.supportsResume ? "yes" : "no",
                ]),
              ),
          stderr: "",
        };
      }

      case "agents_sessions": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("clis.sessions", parsed.projectId ? { projectId: parsed.projectId } : {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.length === 0
              ? "No CLI sessions.\n"
              : formatTable(
                  ["ID", "CLI", "MODE", "STATUS", "CWD"],
                  res.value.map((s) => [s.id, s.cliId, s.mode, s.status, s.cwd]),
                ),
          stderr: "",
        };
      }

      case "mcp_cmd": {
        const method = parsed.action === "import" ? "mcp.importConfigs" : "mcp.list";
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call(method, parsed.projectId ? { projectId: parsed.projectId } : {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : `${formatJson(res.value)}`,
          stderr: "",
        };
      }

      case "skills_list": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("skills.list", parsed.projectId ? { projectId: parsed.projectId } : {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.length === 0
              ? "No SKILL.md skills discovered.\n"
              : formatTable(
                  ["ID", "NAME", "SCOPE", "SCRIPTS", "TRUSTED"],
                  res.value.map((s) => [
                    s.id,
                    s.name,
                    s.scope,
                    s.hasScripts ? "yes" : "no",
                    s.trusted ? "yes" : "no",
                  ]),
                ),
          stderr: "",
        };
      }

      case "extensions_list": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("extensions.listVsix", {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.length === 0
              ? "No offline .vsix extensions installed.\n"
              : formatTable(
                  ["ID", "NAME", "VERSION"],
                  res.value.map((e) => [e.id, e.displayName, e.version]),
                ),
          stderr: "",
        };
      }

      case "extensions_install": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("extensions.installVsix", { vsixPath: parsed.vsixPath }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Installed ${res.value.id}@${res.value.version}\n`,
          stderr: "",
        };
      }

      case "specs_list": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("specs.load", { projectId: parsed.projectId }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.nodes.length === 0
              ? `No specs found (mode=${res.value.mode}).\n`
              : formatTable(
                  ["ID", "TITLE", "STATUS", "DEPENDS_ON", "UNBLOCKED"],
                  res.value.nodes.map((n) => [
                    n.id,
                    n.title,
                    n.status,
                    n.dependsOn.join(",") || "-",
                    n.unblocked ? "yes" : "no",
                  ]),
                ),
          stderr: "",
        };
      }

      case "specs_create": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("specs.create", {
            projectId: parsed.projectId,
            id: parsed.id,
            title: parsed.title,
          }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : `Created spec ${parsed.id}\n`,
          stderr: "",
        };
      }

      case "specs_mode": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("specs.setMode", { projectId: parsed.projectId, mode: parsed.mode }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : `Spec Graph mode: ${res.value.mode}\n`,
          stderr: "",
        };
      }

      case "specs_dispatch": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("specs.dispatchReady", { projectId: parsed.projectId }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.dispatchedNodeIds.length > 0
              ? `Dispatched: ${res.value.dispatchedNodeIds.join(", ")}\n`
              : `${res.value.skippedReason ?? "No nodes dispatched."}\n`,
          stderr: "",
        };
      }

      case "browser_discover": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("browser.discover", {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : formatTable(
                ["ID", "NAME", "AVAILABLE", "PATH"],
                res.value.map((b) => [
                  b.id,
                  b.name,
                  b.available ? "yes" : "no",
                  b.executablePath ?? "-",
                ]),
              ),
          stderr: "",
        };
      }

      case "browser_status": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("browser.status", {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Browser Preview: ${res.value.state}${res.value.activeUrl ? ` (${res.value.activeUrl})` : ""}\n`,
          stderr: "",
        };
      }

      case "browser_launch": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("browser.launch", parsed.url ? { url: parsed.url } : {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : `Browser Preview running (${res.value.browserName ?? "system"})\n`,
          stderr: "",
        };
      }

      case "browser_navigate": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("browser.navigate", { url: parsed.url }),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : `Navigated to ${parsed.url}\n`,
          stderr: "",
        };
      }

      case "browser_ports": {
        const res = await withLiveClient(runDir, deps, (client) =>
          client.call("browser.detectPorts", {}),
        );
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json
            ? formatJson(res.value)
            : res.value.length === 0
              ? "No local dev ports listening.\n"
              : `Listening localhost ports: ${res.value.join(", ")}\n`,
          stderr: "",
        };
      }

      case "browser_stop": {
        const res = await withLiveClient(runDir, deps, (client) => client.call("browser.stop", {}));
        if (!res.ok) return res.result;
        return {
          exitCode: 0,
          stdout: parsed.json ? formatJson(res.value) : "Browser Preview stopped.\n",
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
