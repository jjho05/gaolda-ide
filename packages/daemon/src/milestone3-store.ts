import {
  type CliSession,
  CliSessionSchema,
  type InstalledVsix,
  InstalledVsixSchema,
  type McpServerConfig,
  McpServerConfigSchema,
  type WorktreeEntry,
  WorktreeEntrySchema,
  type WorktreeStatus,
} from "@gaolda/contracts";
import type { GaoldaDb } from "./db.js";

export interface StoredTrustRecord {
  projectId: string;
  approvedHash: string;
  approvedAt: string;
}

interface TrustRow {
  project_id: string;
  approved_hash: string;
  approved_at: string;
}

interface WorktreeRow {
  id: string;
  project_id: string;
  task_id: string;
  branch: string;
  base_branch: string;
  path: string;
  status: string;
  promoted_to_ide: number;
  created_at: string;
  updated_at: string;
}

interface McpServerRow {
  id: string;
  project_id: string | null;
  name: string;
  transport: string;
  command: string | null;
  args_json: string;
  url: string | null;
  env_keys_json: string;
  enabled: number;
  source: string;
  created_at: string;
  updated_at: string;
}

interface CliSessionRow {
  id: string;
  project_id: string;
  worktree_id: string | null;
  cli_id: string;
  kind: string;
  mode: string;
  status: string;
  resume_token: string | null;
  cwd: string;
  pid: number | null;
  exit_code: number | null;
  started_at: string;
  ended_at: string | null;
}

interface InstalledVsixRow {
  id: string;
  publisher: string;
  name: string;
  version: string;
  display_name: string;
  description: string;
  install_path: string;
  sha256: string;
  installed_at: string;
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function rowToWorktree(row: WorktreeRow): WorktreeEntry {
  return WorktreeEntrySchema.parse({
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    branch: row.branch,
    baseBranch: row.base_branch,
    path: row.path,
    status: row.status,
    promotedToIde: row.promoted_to_ide === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function rowToMcpServer(row: McpServerRow): McpServerConfig {
  return McpServerConfigSchema.parse({
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    transport: row.transport,
    command: row.command,
    args: parseJsonStringArray(row.args_json),
    url: row.url,
    envKeys: parseJsonStringArray(row.env_keys_json),
    enabled: row.enabled === 1,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function rowToCliSession(row: CliSessionRow): CliSession {
  return CliSessionSchema.parse({
    id: row.id,
    projectId: row.project_id,
    worktreeId: row.worktree_id,
    cliId: row.cli_id,
    kind: row.kind,
    mode: row.mode,
    status: row.status,
    resumeToken: row.resume_token,
    cwd: row.cwd,
    pid: row.pid,
    exitCode: row.exit_code,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  });
}

function rowToVsix(row: InstalledVsixRow): InstalledVsix {
  return InstalledVsixSchema.parse({
    id: row.id,
    publisher: row.publisher,
    name: row.name,
    version: row.version,
    displayName: row.display_name,
    description: row.description,
    installPath: row.install_path,
    sha256: row.sha256,
    installedAt: row.installed_at,
  });
}

export interface Milestone3Store {
  getTrustRecord(projectId: string): StoredTrustRecord | null;
  saveTrustRecord(projectId: string, approvedHash: string, approvedAt?: string): StoredTrustRecord;
  revokeTrustRecord(projectId: string): boolean;

  listWorktrees(projectId?: string): WorktreeEntry[];
  getWorktree(id: string): WorktreeEntry | null;
  upsertWorktree(entry: WorktreeEntry): WorktreeEntry;
  updateWorktreeStatus(id: string, status: WorktreeStatus): WorktreeEntry | null;
  setPromotedWorktree(id: string | null): void;
  deleteWorktree(id: string): boolean;

  listMcpServers(projectId?: string | null): McpServerConfig[];
  getMcpServer(id: string): McpServerConfig | null;
  upsertMcpServer(server: McpServerConfig): McpServerConfig;
  deleteMcpServer(id: string): boolean;

  listCliSessions(projectId?: string): CliSession[];
  getCliSession(id: string): CliSession | null;
  upsertCliSession(session: CliSession): CliSession;

  listInstalledVsix(): InstalledVsix[];
  getInstalledVsix(id: string): InstalledVsix | null;
  upsertInstalledVsix(ext: InstalledVsix): InstalledVsix;
  deleteInstalledVsix(id: string): boolean;
}

export function createMilestone3Store(db: GaoldaDb): Milestone3Store {
  return {
    getTrustRecord(projectId: string): StoredTrustRecord | null {
      const row = db.queryOne<TrustRow>(
        "SELECT project_id, approved_hash, approved_at FROM trust_grants WHERE project_id = ?",
        projectId,
      );
      if (!row) return null;
      return {
        projectId: row.project_id,
        approvedHash: row.approved_hash,
        approvedAt: row.approved_at,
      };
    },

    saveTrustRecord(
      projectId: string,
      approvedHash: string,
      approvedAt = new Date().toISOString(),
    ): StoredTrustRecord {
      db.execute(
        `INSERT INTO trust_grants (project_id, approved_hash, approved_at)
         VALUES (?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           approved_hash = excluded.approved_hash,
           approved_at = excluded.approved_at`,
        projectId,
        approvedHash,
        approvedAt,
      );
      return { projectId, approvedHash, approvedAt };
    },

    revokeTrustRecord(projectId: string): boolean {
      return db.execute("DELETE FROM trust_grants WHERE project_id = ?", projectId).changes > 0;
    },

    listWorktrees(projectId?: string): WorktreeEntry[] {
      const rows = projectId
        ? db.queryAll<WorktreeRow>(
            "SELECT * FROM worktrees WHERE project_id = ? ORDER BY created_at DESC",
            projectId,
          )
        : db.queryAll<WorktreeRow>("SELECT * FROM worktrees ORDER BY created_at DESC");
      return rows.map(rowToWorktree);
    },

    getWorktree(id: string): WorktreeEntry | null {
      const row = db.queryOne<WorktreeRow>("SELECT * FROM worktrees WHERE id = ?", id);
      return row ? rowToWorktree(row) : null;
    },

    upsertWorktree(entry: WorktreeEntry): WorktreeEntry {
      const parsed = WorktreeEntrySchema.parse(entry);
      db.execute(
        `INSERT INTO worktrees (id, project_id, task_id, branch, base_branch, path, status, promoted_to_ide, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           branch = excluded.branch,
           base_branch = excluded.base_branch,
           path = excluded.path,
           status = excluded.status,
           promoted_to_ide = excluded.promoted_to_ide,
           updated_at = excluded.updated_at`,
        parsed.id,
        parsed.projectId,
        parsed.taskId,
        parsed.branch,
        parsed.baseBranch,
        parsed.path,
        parsed.status,
        parsed.promotedToIde ? 1 : 0,
        parsed.createdAt,
        parsed.updatedAt,
      );
      return parsed;
    },

    updateWorktreeStatus(id: string, status: WorktreeStatus): WorktreeEntry | null {
      const now = new Date().toISOString();
      const changes = db.execute(
        "UPDATE worktrees SET status = ?, promoted_to_ide = CASE WHEN ? != 'active' THEN 0 ELSE promoted_to_ide END, updated_at = ? WHERE id = ?",
        status,
        status,
        now,
        id,
      ).changes;
      if (changes === 0) return null;
      return this.getWorktree(id);
    },

    setPromotedWorktree(id: string | null): void {
      const now = new Date().toISOString();
      db.transaction(() => {
        db.execute("UPDATE worktrees SET promoted_to_ide = 0, updated_at = ?", now);
        if (id) {
          db.execute(
            "UPDATE worktrees SET promoted_to_ide = 1, updated_at = ? WHERE id = ?",
            now,
            id,
          );
        }
      });
    },

    deleteWorktree(id: string): boolean {
      return db.execute("DELETE FROM worktrees WHERE id = ?", id).changes > 0;
    },

    listMcpServers(projectId?: string | null): McpServerConfig[] {
      const rows =
        projectId === undefined
          ? db.queryAll<McpServerRow>("SELECT * FROM mcp_servers ORDER BY created_at DESC")
          : projectId === null
            ? db.queryAll<McpServerRow>(
                "SELECT * FROM mcp_servers WHERE project_id IS NULL ORDER BY created_at DESC",
              )
            : db.queryAll<McpServerRow>(
                "SELECT * FROM mcp_servers WHERE project_id IS NULL OR project_id = ? ORDER BY created_at DESC",
                projectId,
              );
      return rows.map(rowToMcpServer);
    },

    getMcpServer(id: string): McpServerConfig | null {
      const row = db.queryOne<McpServerRow>("SELECT * FROM mcp_servers WHERE id = ?", id);
      return row ? rowToMcpServer(row) : null;
    },

    upsertMcpServer(server: McpServerConfig): McpServerConfig {
      const parsed = McpServerConfigSchema.parse(server);
      db.execute(
        `INSERT INTO mcp_servers (id, project_id, name, transport, command, args_json, url, env_keys_json, enabled, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           project_id = excluded.project_id,
           name = excluded.name,
           transport = excluded.transport,
           command = excluded.command,
           args_json = excluded.args_json,
           url = excluded.url,
           env_keys_json = excluded.env_keys_json,
           enabled = excluded.enabled,
           source = excluded.source,
           updated_at = excluded.updated_at`,
        parsed.id,
        parsed.projectId,
        parsed.name,
        parsed.transport,
        parsed.command,
        JSON.stringify(parsed.args),
        parsed.url,
        JSON.stringify(parsed.envKeys),
        parsed.enabled ? 1 : 0,
        parsed.source,
        parsed.createdAt,
        parsed.updatedAt,
      );
      return parsed;
    },

    deleteMcpServer(id: string): boolean {
      return db.execute("DELETE FROM mcp_servers WHERE id = ?", id).changes > 0;
    },

    listCliSessions(projectId?: string): CliSession[] {
      const rows = projectId
        ? db.queryAll<CliSessionRow>(
            "SELECT * FROM cli_sessions WHERE project_id = ? ORDER BY started_at DESC",
            projectId,
          )
        : db.queryAll<CliSessionRow>("SELECT * FROM cli_sessions ORDER BY started_at DESC");
      return rows.map(rowToCliSession);
    },

    getCliSession(id: string): CliSession | null {
      const row = db.queryOne<CliSessionRow>("SELECT * FROM cli_sessions WHERE id = ?", id);
      return row ? rowToCliSession(row) : null;
    },

    upsertCliSession(session: CliSession): CliSession {
      const parsed = CliSessionSchema.parse(session);
      db.execute(
        `INSERT INTO cli_sessions (id, project_id, worktree_id, cli_id, kind, mode, status, resume_token, cwd, pid, exit_code, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           resume_token = excluded.resume_token,
           pid = excluded.pid,
           exit_code = excluded.exit_code,
           ended_at = excluded.ended_at`,
        parsed.id,
        parsed.projectId,
        parsed.worktreeId,
        parsed.cliId,
        parsed.kind,
        parsed.mode,
        parsed.status,
        parsed.resumeToken,
        parsed.cwd,
        parsed.pid,
        parsed.exitCode,
        parsed.startedAt,
        parsed.endedAt,
      );
      return parsed;
    },

    listInstalledVsix(): InstalledVsix[] {
      return db
        .queryAll<InstalledVsixRow>("SELECT * FROM installed_vsix ORDER BY installed_at DESC")
        .map(rowToVsix);
    },

    getInstalledVsix(id: string): InstalledVsix | null {
      const row = db.queryOne<InstalledVsixRow>("SELECT * FROM installed_vsix WHERE id = ?", id);
      return row ? rowToVsix(row) : null;
    },

    upsertInstalledVsix(ext: InstalledVsix): InstalledVsix {
      const parsed = InstalledVsixSchema.parse(ext);
      db.execute(
        `INSERT INTO installed_vsix (id, publisher, name, version, display_name, description, install_path, sha256, installed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           version = excluded.version,
           display_name = excluded.display_name,
           description = excluded.description,
           install_path = excluded.install_path,
           sha256 = excluded.sha256,
           installed_at = excluded.installed_at`,
        parsed.id,
        parsed.publisher,
        parsed.name,
        parsed.version,
        parsed.displayName,
        parsed.description,
        parsed.installPath,
        parsed.sha256,
        parsed.installedAt,
      );
      return parsed;
    },

    deleteInstalledVsix(id: string): boolean {
      return db.execute("DELETE FROM installed_vsix WHERE id = ?", id).changes > 0;
    },
  };
}
