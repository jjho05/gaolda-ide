import path from "node:path";
import { type Project, ProjectSchema, deriveProjectId, normalizeRepoPath } from "@gaolda/contracts";
import type { GaoldaDb } from "./db.js";

interface ProjectRow {
  id: string;
  name: string;
  path: string;
  created_at: string;
  last_opened_at: string | null;
}

function deriveDefaultProjectName(normalizedPath: string): string {
  const base = path.posix.basename(normalizedPath);
  return base.length > 0 ? base : normalizedPath;
}

function mapProjectRow(row: ProjectRow): Project {
  return ProjectSchema.parse({
    id: row.id,
    name: row.name,
    path: row.path,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  });
}

/**
 * Persistent multi-repo SQLite project registry backed by `GaoldaDb`.
 */
export class ProjectRegistry {
  private readonly db: GaoldaDb;

  constructor(db: GaoldaDb) {
    this.db = db;
  }

  /**
   * Normalizes `rawPath`, derives a deterministic project ID, and upserts the project
   * without overwriting existing `createdAt` or `lastOpenedAt` timestamps. Updates `name`
   * only when explicitly provided.
   */
  register(rawPath: string, name?: string): Project {
    if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
      throw new Error("Project path must be a non-empty string");
    }

    let explicitName: string | undefined;
    if (name !== undefined) {
      const trimmed = name.trim();
      if (trimmed.length === 0) {
        throw new Error("Project name must be a non-empty string");
      }
      explicitName = trimmed;
    }

    const normalizedPath = normalizeRepoPath(rawPath);
    const id = deriveProjectId(normalizedPath);
    const resolvedName = explicitName ?? deriveDefaultProjectName(normalizedPath);
    const nowIso = new Date().toISOString();
    const hasExplicitName = explicitName !== undefined ? 1 : 0;

    return this.db.transaction(() => {
      this.db.execute(
        `INSERT INTO projects (id, name, path, created_at, last_opened_at)
         VALUES (?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           name = CASE WHEN ? THEN excluded.name ELSE projects.name END,
           path = excluded.path`,
        id,
        resolvedName,
        normalizedPath,
        nowIso,
        hasExplicitName,
      );

      const row = this.db.queryOne<ProjectRow>(
        "SELECT id, name, path, created_at, last_opened_at FROM projects WHERE id = ?",
        id,
      );
      if (!row) {
        throw new Error(`Failed to read registered project "${id}"`);
      }
      return mapProjectRow(row);
    });
  }

  /**
   * Lists all registered projects in deterministic creation order.
   */
  list(): Project[] {
    const rows = this.db.queryAll<ProjectRow>(
      "SELECT id, name, path, created_at, last_opened_at FROM projects ORDER BY created_at ASC, rowid ASC",
    );
    return rows.map(mapProjectRow);
  }

  /**
   * Fetches a registered project by its deterministic 16-hex ID, or `null` if absent.
   */
  getById(id: string): Project | null {
    const row = this.db.queryOne<ProjectRow>(
      "SELECT id, name, path, created_at, last_opened_at FROM projects WHERE id = ?",
      id,
    );
    return row ? mapProjectRow(row) : null;
  }

  /**
   * Updates `last_opened_at` for an existing project ID.
   */
  touchLastOpened(id: string): void {
    this.db.execute(
      "UPDATE projects SET last_opened_at = ? WHERE id = ?",
      new Date().toISOString(),
      id,
    );
  }

  /**
   * Removes a project by ID and returns `true` if a row was deleted.
   */
  remove(id: string): boolean {
    const res = this.db.execute("DELETE FROM projects WHERE id = ?", id);
    return res.changes > 0;
  }
}
