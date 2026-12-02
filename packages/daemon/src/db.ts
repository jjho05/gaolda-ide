import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Applied schema migration record persisted in `schema_migrations`.
 */
export interface MigrationRecord {
  version: number;
  name: string;
  appliedAt: string;
}

/**
 * Result returned by write/mutation SQL statements.
 */
export interface SqlRunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

/**
 * Typed SQLite handle wrapping `better-sqlite3` with WAL mode, migrations,
 * parameterized query helpers, and settings key-value access.
 */
export interface GaoldaDb {
  readonly path: string;
  readonly isOpen: boolean;
  getJournalMode(): string;
  getAppliedMigrations(): MigrationRecord[];
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
  deleteSetting(key: string): boolean;
  queryAll<Result = unknown, Params extends unknown[] = unknown[]>(
    sql: string,
    ...params: Params
  ): Result[];
  queryOne<Result = unknown, Params extends unknown[] = unknown[]>(
    sql: string,
    ...params: Params
  ): Result | null;
  execute<Params extends unknown[] = unknown[]>(sql: string, ...params: Params): SqlRunResult;
  transaction<T>(fn: () => T): T;
  close(): void;
}

interface DbMigration {
  readonly version: number;
  readonly name: string;
  readonly up: (sqlite: Database.Database) => void;
}

const DEFAULT_ROUTING_CONFIG_JSON = JSON.stringify({
  chatModel: null,
  agentModel: null,
  fimModel: null,
  contextTokenBudget: 8192,
  chatLightMode: true,
  autoUnloadMinutes: 10,
  lanHosts: [],
});

const MIGRATIONS: readonly DbMigration[] = [
  {
    version: 1,
    name: "001_initial_projects_and_settings",
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          path TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          last_opened_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_projects_created_at
          ON projects (created_at);

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: "002_model_hub",
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS local_models (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          repo_id TEXT,
          file_name TEXT NOT NULL,
          quantization TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          local_path TEXT NOT NULL UNIQUE,
          source TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_local_models_created_at
          ON local_models (created_at);

        CREATE TABLE IF NOT EXISTS provider_configs (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          display_name TEXT NOT NULL,
          base_url TEXT NOT NULL,
          default_model TEXT NOT NULL,
          has_api_key INTEGER NOT NULL DEFAULT 0,
          key_hint TEXT,
          prompt_cache_enabled INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_provider_configs_provider
          ON provider_configs (provider);
      `);

      sqlite
        .prepare<[string, string, string]>(
          "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
        )
        .run("model_routing_config", DEFAULT_ROUTING_CONFIG_JSON, new Date().toISOString());
    },
  },
  {
    version: 3,
    name: "003_milestone3_trust_worktrees_mcp_clis_vsix",
    up: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS trust_grants (
          project_id TEXT PRIMARY KEY,
          approved_hash TEXT NOT NULL,
          approved_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS worktrees (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          branch TEXT NOT NULL,
          base_branch TEXT NOT NULL,
          path TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'active',
          promoted_to_ide INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id, task_id)
        );

        CREATE INDEX IF NOT EXISTS idx_worktrees_project_id
          ON worktrees (project_id);

        CREATE TABLE IF NOT EXISTS mcp_servers (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          name TEXT NOT NULL,
          transport TEXT NOT NULL,
          command TEXT,
          args_json TEXT NOT NULL DEFAULT '[]',
          url TEXT,
          env_keys_json TEXT NOT NULL DEFAULT '[]',
          enabled INTEGER NOT NULL DEFAULT 1,
          source TEXT NOT NULL DEFAULT 'gaolda',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_mcp_servers_project_id
          ON mcp_servers (project_id);

        CREATE TABLE IF NOT EXISTS cli_sessions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          worktree_id TEXT,
          cli_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          resume_token TEXT,
          cwd TEXT NOT NULL,
          pid INTEGER,
          exit_code INTEGER,
          started_at TEXT NOT NULL,
          ended_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_cli_sessions_project_id
          ON cli_sessions (project_id);

        CREATE TABLE IF NOT EXISTS installed_vsix (
          id TEXT PRIMARY KEY,
          publisher TEXT NOT NULL,
          name TEXT NOT NULL,
          version TEXT NOT NULL,
          display_name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          install_path TEXT NOT NULL UNIQUE,
          sha256 TEXT NOT NULL,
          installed_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 4,
    name: "004_milestone4_spec_graph_and_browser",
    up(sqlite) {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS spec_graph_plans (
          project_id TEXT PRIMARY KEY,
          mode TEXT NOT NULL DEFAULT 'navigator',
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS spec_graph_runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          node_id TEXT NOT NULL,
          status TEXT NOT NULL,
          worktree_id TEXT,
          cli_session_id TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT,
          error TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_spec_graph_runs_project_id
          ON spec_graph_runs (project_id);
      `);
    },
  },
];

function runMigrations(sqlite: Database.Database): void {
  const applyAll = sqlite.transaction(() => {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = sqlite
      .prepare<[], { version: number }>("SELECT version FROM schema_migrations")
      .all();
    const applied = new Set(appliedRows.map((row) => row.version));

    const insertMigration = sqlite.prepare<[number, string, string]>(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    );

    const sortedMigrations = [...MIGRATIONS].sort((a, b) => a.version - b.version);
    for (const migration of sortedMigrations) {
      if (!applied.has(migration.version)) {
        migration.up(sqlite);
        insertMigration.run(migration.version, migration.name, new Date().toISOString());
      }
    }
  });

  applyAll();
}

/**
 * Opens the Gaolda SQLite database at `dbPath`, ensures its parent directory exists,
 * enables `WAL` mode, and runs versioned idempotent migrations inside a transaction.
 */
export function openGaoldaDb(dbPath: string): GaoldaDb {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0) {
    throw new Error("SQLite dbPath must be a non-empty string");
  }

  const targetPath = dbPath === ":memory:" ? ":memory:" : path.resolve(dbPath);
  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const sqlite = new Database(targetPath);

  try {
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");

    runMigrations(sqlite);

    const selectSettingStmt = sqlite.prepare<[string], { value: string }>(
      "SELECT value FROM settings WHERE key = ?",
    );
    const upsertSettingStmt = sqlite.prepare<[string, string, string]>(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    );
    const deleteSettingStmt = sqlite.prepare<[string]>("DELETE FROM settings WHERE key = ?");
    const listMigrationsStmt = sqlite.prepare<[], MigrationRecord>(
      "SELECT version, name, applied_at AS appliedAt FROM schema_migrations ORDER BY version ASC",
    );

    return {
      path: targetPath,
      get isOpen(): boolean {
        return sqlite.open;
      },
      getJournalMode(): string {
        return String(sqlite.pragma("journal_mode", { simple: true }));
      },
      getAppliedMigrations(): MigrationRecord[] {
        return listMigrationsStmt.all();
      },
      getSetting(key: string): string | null {
        const row = selectSettingStmt.get(key);
        return row ? row.value : null;
      },
      setSetting(key: string, value: string): void {
        upsertSettingStmt.run(key, value, new Date().toISOString());
      },
      deleteSetting(key: string): boolean {
        return deleteSettingStmt.run(key).changes > 0;
      },
      queryAll<Result = unknown, Params extends unknown[] = unknown[]>(
        sql: string,
        ...params: Params
      ): Result[] {
        return sqlite.prepare<Params, Result>(sql).all(...params);
      },
      queryOne<Result = unknown, Params extends unknown[] = unknown[]>(
        sql: string,
        ...params: Params
      ): Result | null {
        const row = sqlite.prepare<Params, Result>(sql).get(...params);
        return row ?? null;
      },
      execute<Params extends unknown[] = unknown[]>(sql: string, ...params: Params): SqlRunResult {
        const res = sqlite.prepare<Params>(sql).run(...params);
        return { changes: res.changes, lastInsertRowid: res.lastInsertRowid };
      },
      transaction<T>(fn: () => T): T {
        return sqlite.transaction(fn)();
      },
      close(): void {
        if (sqlite.open) {
          sqlite.close();
        }
      },
    };
  } catch (err) {
    if (sqlite.open) {
      sqlite.close();
    }
    throw err;
  }
}
