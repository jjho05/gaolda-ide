import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectSchema } from "@gaolda/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { type GaoldaDb, openGaoldaDb } from "../src/db.js";
import { ProjectRegistry } from "../src/project-registry.js";

const tempDirs: string[] = [];
const openDbs: GaoldaDb[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function trackDb(db: GaoldaDb): GaoldaDb {
  openDbs.push(db);
  return db;
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

describe("SQLite database & migrations", () => {
  it("creates parent dir, enables WAL mode, runs idempotent migrations, and persists settings", () => {
    const base = makeTempDir("gaolda-db-init-");
    const dbPath = path.join(base, "nested", "state", "gaolda.sqlite");

    const db1 = trackDb(openGaoldaDb(dbPath));
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(db1.getJournalMode().toLowerCase()).toBe("wal");
    const initialMigrations = db1.getAppliedMigrations();
    expect(initialMigrations.map((m) => m.version)).toEqual([1, 2, 3, 4, 5]);

    expect(db1.getSetting("activeProfile")).toBeNull();
    db1.setSetting("activeProfile", "balanced");
    expect(db1.getSetting("activeProfile")).toBe("balanced");
    db1.setSetting("activeProfile", "performance");
    expect(db1.getSetting("activeProfile")).toBe("performance");
    db1.close();
    // Idempotent second close
    db1.close();

    // Reopening runs migrations idempotently and preserves settings
    const db2 = trackDb(openGaoldaDb(dbPath));
    expect(db2.getAppliedMigrations()).toEqual(initialMigrations);
    expect(db2.getSetting("activeProfile")).toBe("performance");
    expect(db2.deleteSetting("activeProfile")).toBe(true);
    expect(db2.deleteSetting("activeProfile")).toBe(false);
    expect(db2.getSetting("activeProfile")).toBeNull();
    db2.close();
  });
});

describe("Multi-Repo ProjectRegistry (Review Focus #3)", () => {
  it("persists multiple repos, deduplicates Windows/POSIX variants, and survives reopen", () => {
    const tmp = makeTempDir("gaolda-db-");
    const dbPath = path.join(tmp, "gaolda.sqlite");
    const db1 = trackDb(openGaoldaDb(dbPath));
    const reg1 = new ProjectRegistry(db1);

    const p1 = reg1.register("C:\\Users\\José\\Mi Proyecto\\");
    const p1Dup = reg1.register("C:/Users/José/Mi Proyecto");
    const p2 = reg1.register("/tmp/repo-b", "Repo B");
    expect(p1.id).toBe(p1Dup.id);
    expect(reg1.list()).toHaveLength(2);
    db1.close();

    const db2 = trackDb(openGaoldaDb(dbPath));
    const reg2 = new ProjectRegistry(db2);
    expect(reg2.getById(p1.id)?.path).toBe("C:/Users/José/Mi Proyecto");
    expect(reg2.getById(p1.id)?.name).toBe("Mi Proyecto");
    expect(reg2.getById(p2.id)?.name).toBe("Repo B");
    db2.close();
  });

  it("deduplicates NFC/NFD Unicode accents, preserves createdAt, and updates name only when explicitly passed", async () => {
    const tmp = makeTempDir("gaolda-db-upsert-");
    const dbPath = path.join(tmp, "gaolda.sqlite");
    const db = trackDb(openGaoldaDb(dbPath));
    const reg = new ProjectRegistry(db);

    const first = reg.register("/Users/Jose\u0301/Proyecto/");
    expect(() => ProjectSchema.parse(first)).not.toThrow();
    expect(first.path).toBe("/Users/Jos\u00e9/Proyecto");
    expect(first.name).toBe("Proyecto");
    expect(first.createdAt).toBeTruthy();

    await new Promise((r) => setTimeout(r, 15));

    // Upsert with explicit name updates name without altering createdAt
    const renamed = reg.register("/Users/Jos\u00e9/Proyecto", "Mi Repo");
    expect(renamed.id).toBe(first.id);
    expect(renamed.name).toBe("Mi Repo");
    expect(renamed.createdAt).toBe(first.createdAt);

    // Re-registering without explicit name preserves custom name and createdAt
    const preserved = reg.register("/Users/Jos\u00e9/Proyecto/");
    expect(preserved.id).toBe(first.id);
    expect(preserved.name).toBe("Mi Repo");
    expect(preserved.createdAt).toBe(first.createdAt);
  });

  it("handles root paths, parameterized SQL-injection inputs, and remove(id)", () => {
    const tmp = makeTempDir("gaolda-db-edge-");
    const dbPath = path.join(tmp, "gaolda.sqlite");
    const db = trackDb(openGaoldaDb(dbPath));
    const reg = new ProjectRegistry(db);

    const rootProj = reg.register("///");
    expect(rootProj.path).toBe("/");
    expect(rootProj.name).toBe("/");

    const driveProj = reg.register("C:\\\\");
    expect(driveProj.path).toBe("C:/");
    expect(driveProj.name.length).toBeGreaterThan(0);

    const injectionPath = "/tmp/'; DROP TABLE projects; --";
    const injProj = reg.register(injectionPath, "Safe'; DELETE FROM projects; --");
    expect(injProj.path).toBe(injectionPath);
    expect(reg.list()).toHaveLength(3);

    expect(reg.remove(injProj.id)).toBe(true);
    expect(reg.remove(injProj.id)).toBe(false);
    expect(reg.getById(injProj.id)).toBeNull();
    expect(reg.list()).toHaveLength(2);

    expect(() => reg.register("   ")).toThrow();
    expect(() => reg.register("/tmp/valid", "   ")).toThrow();
  });
});
