import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CloudProviderConfig, LocalModelEntry } from "@gaolda/contracts";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { type GaoldaDb, openGaoldaDb, reconcileInterruptedSessions } from "../src/db.js";
import { createMilestone3Store } from "../src/milestone3-store.js";
import { ModelStore } from "../src/model-store.js";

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

describe("SQLite migration 002_model_hub", () => {
  it("applies migration 002_model_hub idempotently, creates secret-free tables, and seeds Eco routing defaults", () => {
    const dir = makeTempDir("gaolda-m2-db-");
    const dbPath = path.join(dir, "gaolda.sqlite");

    const db1 = trackDb(openGaoldaDb(dbPath));
    const migrations1 = db1.getAppliedMigrations();
    expect(migrations1.map((m) => ({ version: m.version, name: m.name }))).toEqual([
      { version: 1, name: "001_initial_projects_and_settings" },
      { version: 2, name: "002_model_hub" },
      { version: 3, name: "003_milestone3_trust_worktrees_mcp_clis_vsix" },
      { version: 4, name: "004_milestone4_spec_graph_and_browser" },
      { version: 5, name: "005_foreign_keys_and_worktree_reuse" },
    ]);

    const localModelCols = db1
      .queryAll<{ name: string }>("PRAGMA table_info(local_models)")
      .map((col) => col.name);
    expect(localModelCols).toEqual([
      "id",
      "name",
      "repo_id",
      "file_name",
      "quantization",
      "size_bytes",
      "sha256",
      "local_path",
      "source",
      "created_at",
    ]);

    const providerCols = db1
      .queryAll<{ name: string }>("PRAGMA table_info(provider_configs)")
      .map((col) => col.name);
    expect(providerCols).toEqual([
      "id",
      "provider",
      "display_name",
      "base_url",
      "default_model",
      "has_api_key",
      "key_hint",
      "prompt_cache_enabled",
      "enabled",
      "updated_at",
    ]);
    expect(providerCols).not.toContain("api_key");
    expect(providerCols).not.toContain("apiKey");
    expect(providerCols).not.toContain("secret");

    const seededRoutingRaw = db1.getSetting("model_routing_config");
    expect(seededRoutingRaw).not.toBeNull();
    expect(JSON.parse(seededRoutingRaw ?? "{}")).toEqual({
      chatModel: null,
      agentModel: null,
      fimModel: null,
      contextTokenBudget: 8192,
      chatLightMode: true,
      autoUnloadMinutes: 10,
      lanHosts: [],
    });

    db1.close();

    // Reopening applies migrations idempotently
    const db2 = trackDb(openGaoldaDb(dbPath));
    const migrations2 = db2.getAppliedMigrations();
    expect(migrations2.map((m) => m.version)).toEqual([1, 2, 3, 4, 5]);
    db2.close();
  });

  it("upgrades an existing v1 database cleanly to v2 without losing projects or settings", () => {
    const dir = makeTempDir("gaolda-m2-upgrade-");
    const dbPath = path.join(dir, "gaolda.sqlite");

    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_opened_at TEXT
      );
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO schema_migrations (version, name, applied_at)
        VALUES (1, '001_initial_projects_and_settings', '2026-11-27T00:00:00.000Z');
      INSERT INTO projects (id, name, path, created_at, last_opened_at)
        VALUES ('0123456789abcdef', 'demo', '/tmp/demo', '2026-11-27T00:00:00.000Z', NULL);
      INSERT INTO settings (key, value, updated_at)
        VALUES ('activeProfile', 'eco', '2026-11-27T00:00:00.000Z');
    `);
    legacy.close();

    const upgraded = trackDb(openGaoldaDb(dbPath));
    expect(upgraded.getAppliedMigrations().map((m) => m.version)).toEqual([1, 2, 3, 4, 5]);
    expect(upgraded.getSetting("activeProfile")).toBe("eco");
    expect(
      upgraded.queryOne<{ name: string }>(
        "SELECT name FROM projects WHERE id = ?",
        "0123456789abcdef",
      )?.name,
    ).toBe("demo");
    expect(new ModelStore(upgraded).getRoutingConfig()).toEqual({
      chatModel: null,
      agentModel: null,
      fimModel: null,
      contextTokenBudget: 8192,
      chatLightMode: true,
      autoUnloadMinutes: 10,
      lanHosts: [],
    });
  });
});

describe("ModelStore CRUD & routing config persistence", () => {
  it("supports local_models CRUD, upsert updates, unique local_path, and reopen persistence", () => {
    const dir = makeTempDir("gaolda-model-store-");
    const dbPath = path.join(dir, "gaolda.sqlite");
    const db1 = trackDb(openGaoldaDb(dbPath));
    const store1 = new ModelStore(db1);

    expect(store1.listModels()).toEqual([]);
    expect(store1.getModel("missing")).toBeNull();

    const m1: LocalModelEntry = {
      id: "qwen-3b-q4",
      name: "Qwen 2.5 Coder 3B",
      repoId: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
      fileName: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      quantization: "Q4_K_M",
      sizeBytes: 2_100_000_000,
      sha256: "a".repeat(64),
      localPath: "/Users/dev/.gaolda/models/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
      source: "catalog",
      createdAt: "2026-11-28T19:00:00.000Z",
    };

    const m2: LocalModelEntry = {
      id: "usb-model-1",
      name: "Offline USB Model'; DROP TABLE local_models; --",
      repoId: null,
      fileName: "offline-model.gguf",
      quantization: "Q5_K_M",
      sizeBytes: 3_400_000_000,
      sha256: "b".repeat(64),
      localPath: "/Volumes/USB/offline-model.gguf",
      source: "usb",
      createdAt: "2026-11-28T19:01:00.000Z",
    };

    expect(store1.upsertModel(m1)).toEqual(m1);
    expect(store1.upsertModel(m2)).toEqual(m2);
    expect(store1.listModels()).toEqual([m1, m2]);
    expect(store1.getModel(m1.id)).toEqual(m1);
    expect(store1.getModel(m2.id)).toEqual(m2);

    // Upsert updates existing model by ID
    const m1Updated: LocalModelEntry = {
      ...m1,
      name: "Qwen 2.5 Coder 3B (Renamed)",
    };
    expect(store1.upsertModel(m1Updated)).toEqual(m1Updated);
    expect(store1.getModel(m1.id)).toEqual(m1Updated);

    // Duplicate local_path under a different ID violates UNIQUE constraint
    expect(() =>
      store1.upsertModel({
        ...m2,
        id: "different-id-same-path",
      }),
    ).toThrow();

    db1.close();

    // Persists across reopen and deletes cleanly
    const db2 = trackDb(openGaoldaDb(dbPath));
    const store2 = new ModelStore(db2);
    expect(store2.listModels()).toEqual([m1Updated, m2]);
    expect(store2.removeModel(m1.id)).toBe(true);
    expect(store2.removeModel(m1.id)).toBe(false);
    expect(store2.getModel(m1.id)).toBeNull();
    expect(store2.listModels()).toEqual([m2]);
  });

  it("supports provider_configs CRUD without secrets and rejects raw apiKey injection", () => {
    const dir = makeTempDir("gaolda-provider-store-");
    const dbPath = path.join(dir, "gaolda.sqlite");
    const db1 = trackDb(openGaoldaDb(dbPath));
    const store1 = new ModelStore(db1);

    expect(store1.listProviders()).toEqual([]);
    expect(store1.getProvider("anthropic-main")).toBeNull();

    const anthropic: CloudProviderConfig = {
      id: "anthropic-main",
      provider: "anthropic",
      displayName: "Anthropic",
      baseUrl: "https://api.anthropic.com",
      defaultModel: "claude-sonnet-4-20250514",
      hasApiKey: true,
      keyHint: "sk-ant-...4f2a",
      promptCacheEnabled: true,
      enabled: true,
      updatedAt: "2026-11-28T19:10:00.000Z",
    };

    const deepseek: CloudProviderConfig = {
      id: "deepseek-main",
      provider: "deepseek",
      displayName: "DeepSeek",
      baseUrl: "https://api.deepseek.com",
      defaultModel: "deepseek-chat",
      hasApiKey: false,
      keyHint: null,
      promptCacheEnabled: true,
      enabled: false,
      updatedAt: "2026-11-28T19:11:00.000Z",
    };

    expect(store1.upsertProvider(anthropic)).toEqual(anthropic);
    expect(store1.upsertProvider(deepseek)).toEqual(deepseek);
    expect(store1.listProviders()).toEqual([anthropic, deepseek]);
    expect(store1.getProvider("anthropic-main")).toEqual(anthropic);

    // Explicitly reject any accidental raw apiKey property
    expect(() =>
      store1.upsertProvider({
        ...anthropic,
        apiKey: "sk-ant-plaintext-secret",
      } as CloudProviderConfig),
    ).toThrow();

    const updatedAnthropic: CloudProviderConfig = {
      ...anthropic,
      hasApiKey: false,
      keyHint: null,
      promptCacheEnabled: false,
      updatedAt: "2026-11-28T19:12:00.000Z",
    };
    expect(store1.upsertProvider(updatedAnthropic)).toEqual(updatedAnthropic);
    expect(store1.getProvider("anthropic-main")).toEqual(updatedAnthropic);

    db1.close();

    const db2 = trackDb(openGaoldaDb(dbPath));
    const store2 = new ModelStore(db2);
    expect(store2.listProviders()).toEqual([deepseek, updatedAnthropic]);
    expect(store2.removeProvider("deepseek-main")).toBe(true);
    expect(store2.removeProvider("deepseek-main")).toBe(false);
    expect(store2.getProvider("deepseek-main")).toBeNull();
  });

  it("reads, partially updates, persists, and recovers ModelRoutingConfig in SQLite settings", () => {
    const dir = makeTempDir("gaolda-routing-store-");
    const dbPath = path.join(dir, "gaolda.sqlite");
    const db1 = trackDb(openGaoldaDb(dbPath));
    const store1 = new ModelStore(db1);

    expect(store1.getRoutingConfig()).toEqual({
      chatModel: null,
      agentModel: null,
      fimModel: null,
      contextTokenBudget: 8192,
      chatLightMode: true,
      autoUnloadMinutes: 10,
      lanHosts: [],
    });

    const patched1 = store1.setRoutingConfig({
      chatModel: "local/qwen-3b-q4",
      lanHosts: ["http://192.168.1.50:11434"],
    });
    expect(patched1).toEqual({
      chatModel: "local/qwen-3b-q4",
      agentModel: null,
      fimModel: null,
      contextTokenBudget: 8192,
      chatLightMode: true,
      autoUnloadMinutes: 10,
      lanHosts: ["http://192.168.1.50:11434"],
    });

    const patched2 = store1.setRoutingConfig({
      agentModel: "cloud/anthropic-main",
      contextTokenBudget: 32768,
      chatLightMode: false,
      autoUnloadMinutes: 0,
    });
    expect(patched2).toEqual({
      chatModel: "local/qwen-3b-q4",
      agentModel: "cloud/anthropic-main",
      fimModel: null,
      contextTokenBudget: 32768,
      chatLightMode: false,
      autoUnloadMinutes: 0,
      lanHosts: ["http://192.168.1.50:11434"],
    });

    expect(() => store1.setRoutingConfig({ contextTokenBudget: 512 })).toThrow();
    expect(() => store1.setRoutingConfig({ autoUnloadMinutes: 2000 })).toThrow();

    db1.close();

    const db2 = trackDb(openGaoldaDb(dbPath));
    const store2 = new ModelStore(db2);
    expect(store2.getRoutingConfig()).toEqual(patched2);

    // Corrupt JSON falls back cleanly to defaults
    db2.setSetting("model_routing_config", "{corrupt");
    expect(store2.getRoutingConfig()).toEqual({
      chatModel: null,
      agentModel: null,
      fimModel: null,
      contextTokenBudget: 8192,
      chatLightMode: true,
      autoUnloadMinutes: 10,
      lanHosts: [],
    });
  });

  it("persists Milestone 3 trust grants, worktrees, MCP servers, CLI sessions, and VSIX records", () => {
    const dir = makeTempDir("gaolda-m3-store-");
    const db = trackDb(openGaoldaDb(path.join(dir, "gaolda.sqlite")));
    const m3 = createMilestone3Store(db);
    const now = "2026-12-01T15:00:00.000Z";
    const hash = "c".repeat(64);

    // Seed parent project row for FK ON DELETE CASCADE integrity (migration 5)
    db.execute(
      "INSERT INTO projects (id, name, path, created_at, last_opened_at) VALUES (?, ?, ?, ?, NULL)",
      "proj-1",
      "Proj 1",
      "/repo",
      now,
    );

    // Trust grant
    expect(m3.getTrustRecord("proj-1")).toBeNull();
    m3.saveTrustRecord("proj-1", hash, now);
    expect(m3.getTrustRecord("proj-1")).toEqual({
      projectId: "proj-1",
      approvedHash: hash,
      approvedAt: now,
    });
    expect(m3.revokeTrustRecord("proj-1")).toBe(true);
    expect(m3.getTrustRecord("proj-1")).toBeNull();

    // Worktrees + promotion exclusivity
    m3.upsertWorktree({
      id: "wt-1",
      projectId: "proj-1",
      taskId: "task-1",
      branch: "gaolda/task-1",
      baseBranch: "main",
      path: "/repo/.gaolda/worktrees/task-1",
      status: "active",
      promotedToIde: false,
      createdAt: now,
      updatedAt: now,
    });
    m3.upsertWorktree({
      id: "wt-2",
      projectId: "proj-1",
      taskId: "task-2",
      branch: "gaolda/task-2",
      baseBranch: "main",
      path: "/repo/.gaolda/worktrees/task-2",
      status: "active",
      promotedToIde: false,
      createdAt: now,
      updatedAt: now,
    });
    m3.setPromotedWorktree("wt-1");
    expect(m3.getWorktree("wt-1")?.promotedToIde).toBe(true);
    expect(m3.getWorktree("wt-2")?.promotedToIde).toBe(false);
    m3.setPromotedWorktree("wt-2");
    expect(m3.getWorktree("wt-1")?.promotedToIde).toBe(false);
    expect(m3.getWorktree("wt-2")?.promotedToIde).toBe(true);
    expect(m3.updateWorktreeStatus("wt-2", "merged")?.promotedToIde).toBe(false);

    // Task ID reuse succeeds once prior worktree is merged (partial unique index WHERE status = 'active')
    m3.upsertWorktree({
      id: "wt-2-reused",
      projectId: "proj-1",
      taskId: "task-2",
      branch: "gaolda/task-2",
      baseBranch: "main",
      path: "/repo/.gaolda/worktrees/task-2",
      status: "active",
      promotedToIde: false,
      createdAt: now,
      updatedAt: now,
    });
    expect(m3.getWorktree("wt-2-reused")?.status).toBe("active");

    // MCP servers (envKeys only, zero raw secrets)
    m3.upsertMcpServer({
      id: "mcp-1",
      projectId: "proj-1",
      name: "git-tools",
      transport: "stdio",
      command: "npx",
      args: ["-y", "mcp-git"],
      url: null,
      envKeys: ["GITHUB_TOKEN"],
      enabled: true,
      source: "claude",
      createdAt: now,
      updatedAt: now,
    });
    expect(m3.listMcpServers("proj-1")).toHaveLength(1);
    expect(m3.deleteMcpServer("mcp-1")).toBe(true);

    // CLI sessions & VSIX
    m3.upsertCliSession({
      id: "cli-1",
      projectId: "proj-1",
      worktreeId: "wt-1",
      cliId: "claude",
      kind: "claude",
      mode: "structured",
      status: "running",
      resumeToken: "res-123",
      cwd: "/repo/.gaolda/worktrees/task-1",
      pid: 4242,
      exitCode: null,
      startedAt: now,
      endedAt: null,
    });
    expect(m3.listCliSessions("proj-1")[0]?.resumeToken).toBe("res-123");

    m3.upsertInstalledVsix({
      id: "gaolda.demo",
      publisher: "gaolda",
      name: "demo",
      version: "0.1.0",
      displayName: "Demo Extension",
      description: "Offline VSIX",
      installPath: "/tmp/plugins/gaolda.demo-0.1.0",
      sha256: hash,
      installedAt: now,
    });
    expect(m3.listInstalledVsix()).toHaveLength(1);
    expect(m3.deleteInstalledVsix("gaolda.demo")).toBe(true);

    // Reconcile stale running CLI sessions after crash/restart
    const reconciled = reconcileInterruptedSessions(db);
    expect(reconciled.cliSessions).toBe(1);
    expect(m3.listCliSessions("proj-1")[0]?.status).toBe("interrupted");

    // Deleting project cascades to worktrees & cli_sessions
    db.execute("DELETE FROM projects WHERE id = ?", "proj-1");
    expect(m3.listWorktrees("proj-1")).toHaveLength(0);
    expect(m3.listCliSessions("proj-1")).toHaveLength(0);
  });
});
