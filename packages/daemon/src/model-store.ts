import {
  type CloudProviderConfig,
  CloudProviderConfigSchema,
  type LocalModelEntry,
  LocalModelEntrySchema,
  type ModelRoutingConfig,
  type ModelRoutingConfigPatch,
  ModelRoutingConfigPatchSchema,
  ModelRoutingConfigSchema,
} from "@gaolda/contracts";
import type { GaoldaDb } from "./db.js";

const SETTING_MODEL_ROUTING_CONFIG = "model_routing_config";

interface LocalModelRow {
  id: string;
  name: string;
  repo_id: string | null;
  file_name: string;
  quantization: string;
  size_bytes: number;
  sha256: string;
  local_path: string;
  source: string;
  created_at: string;
}

interface ProviderConfigRow {
  id: string;
  provider: string;
  display_name: string;
  base_url: string;
  default_model: string;
  has_api_key: number;
  key_hint: string | null;
  prompt_cache_enabled: number;
  enabled: number;
  updated_at: string;
}

function mapLocalModelRow(row: LocalModelRow): LocalModelEntry {
  return LocalModelEntrySchema.parse({
    id: row.id,
    name: row.name,
    repoId: row.repo_id,
    fileName: row.file_name,
    quantization: row.quantization,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    localPath: row.local_path,
    source: row.source,
    createdAt: row.created_at,
  });
}

function mapProviderRow(row: ProviderConfigRow): CloudProviderConfig {
  return CloudProviderConfigSchema.parse({
    id: row.id,
    provider: row.provider,
    displayName: row.display_name,
    baseUrl: row.base_url,
    defaultModel: row.default_model,
    hasApiKey: row.has_api_key === 1,
    keyHint: row.key_hint,
    promptCacheEnabled: row.prompt_cache_enabled === 1,
    enabled: row.enabled === 1,
    updatedAt: row.updated_at,
  });
}

/**
 * Persistent SQLite store for local GGUF models, secret-free cloud provider metadata,
 * and hybrid model routing/budget configuration.
 */
export class ModelStore {
  private readonly db: GaoldaDb;

  constructor(db: GaoldaDb) {
    this.db = db;
  }

  /**
   * Lists all registered local GGUF models in deterministic creation order.
   */
  listModels(): LocalModelEntry[] {
    const rows = this.db.queryAll<LocalModelRow>(
      `SELECT id, name, repo_id, file_name, quantization, size_bytes, sha256, local_path, source, created_at
       FROM local_models
       ORDER BY created_at ASC, rowid ASC`,
    );
    return rows.map(mapLocalModelRow);
  }

  /**
   * Fetches a registered local model by ID, or `null` when absent.
   */
  getModel(id: string): LocalModelEntry | null {
    const row = this.db.queryOne<LocalModelRow>(
      `SELECT id, name, repo_id, file_name, quantization, size_bytes, sha256, local_path, source, created_at
       FROM local_models
       WHERE id = ?`,
      id,
    );
    return row ? mapLocalModelRow(row) : null;
  }

  /**
   * Validates and persists a local GGUF model entry (insert or update by ID).
   */
  upsertModel(entry: LocalModelEntry): LocalModelEntry {
    const validated = LocalModelEntrySchema.parse(entry);
    return this.db.transaction(() => {
      this.db.execute(
        `INSERT INTO local_models (
           id, name, repo_id, file_name, quantization, size_bytes, sha256, local_path, source, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           repo_id = excluded.repo_id,
           file_name = excluded.file_name,
           quantization = excluded.quantization,
           size_bytes = excluded.size_bytes,
           sha256 = excluded.sha256,
           local_path = excluded.local_path,
           source = excluded.source,
           created_at = excluded.created_at`,
        validated.id,
        validated.name,
        validated.repoId,
        validated.fileName,
        validated.quantization,
        validated.sizeBytes,
        validated.sha256,
        validated.localPath,
        validated.source,
        validated.createdAt,
      );

      const saved = this.getModel(validated.id);
      if (!saved) {
        throw new Error(`Failed to read persisted local model "${validated.id}"`);
      }
      return saved;
    });
  }

  /**
   * Removes a local model record by ID and returns `true` if a row was deleted.
   */
  removeModel(id: string): boolean {
    const res = this.db.execute("DELETE FROM local_models WHERE id = ?", id);
    return res.changes > 0;
  }

  /**
   * Lists all persisted cloud provider metadata rows (strictly secret-free).
   */
  listProviders(): CloudProviderConfig[] {
    const rows = this.db.queryAll<ProviderConfigRow>(
      `SELECT id, provider, display_name, base_url, default_model, has_api_key, key_hint, prompt_cache_enabled, enabled, updated_at
       FROM provider_configs
       ORDER BY updated_at ASC, rowid ASC`,
    );
    return rows.map(mapProviderRow);
  }

  /**
   * Fetches persisted secret-free cloud provider metadata by ID, or `null` when absent.
   */
  getProvider(id: string): CloudProviderConfig | null {
    const row = this.db.queryOne<ProviderConfigRow>(
      `SELECT id, provider, display_name, base_url, default_model, has_api_key, key_hint, prompt_cache_enabled, enabled, updated_at
       FROM provider_configs
       WHERE id = ?`,
      id,
    );
    return row ? mapProviderRow(row) : null;
  }

  /**
   * Validates via strict `CloudProviderConfigSchema` (rejecting any raw `apiKey`) and
   * persists cloud provider metadata by ID.
   */
  upsertProvider(cfg: CloudProviderConfig): CloudProviderConfig {
    const validated = CloudProviderConfigSchema.parse(cfg);
    return this.db.transaction(() => {
      this.db.execute(
        `INSERT INTO provider_configs (
           id, provider, display_name, base_url, default_model, has_api_key, key_hint, prompt_cache_enabled, enabled, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           provider = excluded.provider,
           display_name = excluded.display_name,
           base_url = excluded.base_url,
           default_model = excluded.default_model,
           has_api_key = excluded.has_api_key,
           key_hint = excluded.key_hint,
           prompt_cache_enabled = excluded.prompt_cache_enabled,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`,
        validated.id,
        validated.provider,
        validated.displayName,
        validated.baseUrl,
        validated.defaultModel,
        validated.hasApiKey ? 1 : 0,
        validated.keyHint,
        validated.promptCacheEnabled ? 1 : 0,
        validated.enabled ? 1 : 0,
        validated.updatedAt,
      );

      const saved = this.getProvider(validated.id);
      if (!saved) {
        throw new Error(`Failed to read persisted provider config "${validated.id}"`);
      }
      return saved;
    });
  }

  /**
   * Removes a cloud provider metadata row by ID and returns `true` if a row was deleted.
   */
  removeProvider(id: string): boolean {
    const res = this.db.execute("DELETE FROM provider_configs WHERE id = ?", id);
    return res.changes > 0;
  }

  /**
   * Reads persisted hybrid routing config from SQLite `settings`, falling back cleanly
   * to Eco defaults when missing or corrupted.
   */
  getRoutingConfig(): ModelRoutingConfig {
    const raw = this.db.getSetting(SETTING_MODEL_ROUTING_CONFIG);
    if (!raw) {
      return ModelRoutingConfigSchema.parse({});
    }
    try {
      const decoded: unknown = JSON.parse(raw);
      const parsed = ModelRoutingConfigSchema.safeParse(decoded);
      return parsed.success ? parsed.data : ModelRoutingConfigSchema.parse({});
    } catch {
      return ModelRoutingConfigSchema.parse({});
    }
  }

  /**
   * Atomically validates and merges a partial routing config update into SQLite `settings`.
   */
  setRoutingConfig(patch: ModelRoutingConfigPatch): ModelRoutingConfig {
    const validatedPatch = ModelRoutingConfigPatchSchema.parse(patch);
    const definedEntries = Object.entries(validatedPatch).filter(
      ([, value]) => value !== undefined,
    );

    return this.db.transaction(() => {
      const current = this.getRoutingConfig();
      const next = ModelRoutingConfigSchema.parse({
        ...current,
        ...Object.fromEntries(definedEntries),
      });
      this.db.setSetting(SETTING_MODEL_ROUTING_CONFIG, JSON.stringify(next));
      return next;
    });
  }
}
