import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type DetectedExternalEditor,
  type EditorSettingsPatch,
  EditorSettingsPatchSchema,
  type ExternalEditorId,
  InstalledVsixSchema,
  McpServerConfigSchema,
  type McpSource,
  type OnboardingDiscoverResult,
  OnboardingDiscoverResultSchema,
  type OnboardingImportParams,
  OnboardingImportParamsSchema,
  type OnboardingImportResult,
  OnboardingImportResultSchema,
} from "@gaolda/contracts";
import { writeEditorSettingsPatch } from "./editor-settings.js";
import type { Milestone3Store } from "./milestone3-store.js";

const MAX_EXTENSIONS_IMPORT = 60;
const MAX_EXTENSION_BYTES = 260 * 1024 * 1024;
const MAX_SKILLS_IMPORT = 100;
const MAX_SKILL_FILE_BYTES = 2 * 1024 * 1024;

const PROPRIETARY_EXTENSION_PREFIXES = [
  "ms-vscode.vscode-copilot",
  "github.copilot",
  "anysphere.",
  "codeium.",
  "ms-vscode.remote-",
  "ms-vscode-remote.",
];

const SAFE_IMPORTABLE_SETTING_KEYS: ReadonlyArray<keyof EditorSettingsPatch> = [
  "files.autoSave",
  "files.autoSaveDelay",
  "editor.fontFamily",
  "editor.fontSize",
  "editor.fontLigatures",
  "editor.tabSize",
  "editor.insertSpaces",
  "editor.wordWrap",
  "editor.formatOnSave",
  "editor.minimap.enabled",
  "editor.lineNumbers",
  "editor.cursorStyle",
  "terminal.integrated.fontSize",
  "terminal.integrated.cursorBlinking",
  "git.autofetch",
  "git.confirmSync",
];

interface EditorLocations {
  id: ExternalEditorId;
  label: string;
  userConfigDir: string;
  extensionsDir: string;
  mcpConfigPaths: string[];
  skillsDirs: string[];
}

export interface OnboardingImporterOptions {
  homeDir?: string;
  platform?: NodeJS.Platform;
  appDataDir?: string;
  xdgConfigHome?: string;
  theiaSettingsPath: string;
  vsixPluginsDir: string;
  userSkillsDir: string;
  store?: Milestone3Store;
}

/**
 * Strips single-line (`//`), block (`/* *\/`) comments, and trailing commas from JSONC
 * while preserving strings (including URLs like `https://...`) verbatim.
 */
export function stripJsonc(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i] ?? "";
    const next = raw[i + 1] ?? "";

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < raw.length && raw[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Remove trailing commas before `}` or `]` outside strings
  let cleaned = "";
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j] ?? "";
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ",") {
      let lookahead = j + 1;
      while (lookahead < out.length && /\s/.test(out[lookahead] ?? "")) {
        lookahead += 1;
      }
      const nextToken = out[lookahead];
      if (nextToken === "}" || nextToken === "]") {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

function readJsoncFile(filePath: string): unknown {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    // Follow symlinks for known user config files (e.g. ~/.gemini/antigravity/mcp_config.json)
    // while strictly validating that the resolved target is a regular file within the 5 MB cap.
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) {
      return null;
    }
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(stripJsonc(raw)) as unknown;
  } catch {
    return null;
  }
}

function resolveUserBaseDir(
  folderName: string,
  homeDir: string,
  platform: NodeJS.Platform,
  appDataDir?: string,
  xdgConfigHome?: string,
): string {
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", folderName, "User");
  }
  const usingCustomHome = path.resolve(homeDir) !== path.resolve(os.homedir());
  if (platform === "win32") {
    const envAppData = usingCustomHome ? undefined : process.env.APPDATA;
    const appData = appDataDir ?? envAppData ?? path.join(homeDir, "AppData", "Roaming");
    return path.join(appData, folderName, "User");
  }
  const envXdg = usingCustomHome ? undefined : process.env.XDG_CONFIG_HOME;
  const xdg = xdgConfigHome ?? envXdg ?? path.join(homeDir, ".config");
  return path.join(xdg, folderName, "User");
}

function resolveEditorLocations(
  homeDir: string,
  platform: NodeJS.Platform,
  appDataDir?: string,
  xdgConfigHome?: string,
): EditorLocations[] {
  const antigravityUser = resolveUserBaseDir(
    "Antigravity",
    homeDir,
    platform,
    appDataDir,
    xdgConfigHome,
  );
  const vscodeUser = resolveUserBaseDir("Code", homeDir, platform, appDataDir, xdgConfigHome);
  const cursorUser = resolveUserBaseDir("Cursor", homeDir, platform, appDataDir, xdgConfigHome);
  const windsurfUser = resolveUserBaseDir("Windsurf", homeDir, platform, appDataDir, xdgConfigHome);

  return [
    {
      id: "antigravity",
      label: "Antigravity",
      userConfigDir: antigravityUser,
      extensionsDir: path.join(homeDir, ".antigravity", "extensions"),
      mcpConfigPaths: [
        path.join(homeDir, ".gemini", "antigravity", "mcp_config.json"),
        path.join(antigravityUser, "mcp.json"),
      ],
      skillsDirs: [
        path.join(homeDir, ".gemini", "config", "skills"),
        path.join(homeDir, ".agent", "skills"),
      ],
    },
    {
      id: "vscode",
      label: "VS Code",
      userConfigDir: vscodeUser,
      extensionsDir: path.join(homeDir, ".vscode", "extensions"),
      mcpConfigPaths: [path.join(vscodeUser, "mcp.json")],
      skillsDirs: [],
    },
    {
      id: "cursor",
      label: "Cursor",
      userConfigDir: cursorUser,
      extensionsDir: path.join(homeDir, ".cursor", "extensions"),
      mcpConfigPaths: [path.join(homeDir, ".cursor", "mcp.json")],
      skillsDirs: [path.join(homeDir, ".cursor", "skills")],
    },
    {
      id: "windsurf",
      label: "Windsurf",
      userConfigDir: windsurfUser,
      extensionsDir: path.join(homeDir, ".windsurf", "extensions"),
      mcpConfigPaths: [path.join(homeDir, ".codeium", "windsurf", "mcp_config.json")],
      skillsDirs: [path.join(homeDir, ".codeium", "windsurf", "skills")],
    },
  ];
}

function extractSafeSettingsPatch(settingsPath: string): EditorSettingsPatch {
  const raw = readJsoncFile(settingsPath);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of SAFE_IMPORTABLE_SETTING_KEYS) {
    if (!(key in obj)) continue;
    const check = EditorSettingsPatchSchema.safeParse({ [key]: obj[key] });
    if (check.success && check.data[key] !== undefined) {
      patch[key] = check.data[key];
    }
  }
  return EditorSettingsPatchSchema.parse(patch);
}

interface RawKeybindingEntry {
  key: string;
  command: string;
  when?: string;
}

function readKeybindings(keybindingsPath: string): RawKeybindingEntry[] {
  const raw = readJsoncFile(keybindingsPath);
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: RawKeybindingEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.key !== "string" || typeof rec.command !== "string") continue;
    const key = rec.key.trim();
    const command = rec.command.trim();
    if (!key || !command) continue;
    const entry: RawKeybindingEntry = { key, command };
    if (typeof rec.when === "string" && rec.when.trim().length > 0) {
      entry.when = rec.when.trim();
    }
    entries.push(entry);
  }
  return entries;
}

interface ScannedExtension {
  id: string;
  publisher: string;
  name: string;
  version: string;
  displayName: string;
  description: string;
  dirPath: string;
  proprietary: boolean;
}

function isProprietaryExtension(extId: string): boolean {
  const lower = extId.toLowerCase();
  return PROPRIETARY_EXTENSION_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function scanExtensionsDir(extensionsDir: string): ScannedExtension[] {
  if (!fs.existsSync(extensionsDir)) {
    return [];
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(extensionsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: ScannedExtension[] = [];
  const seen = new Set<string>();
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith(".")) {
      continue;
    }
    const dirPath = path.join(extensionsDir, entry.name);
    const pkgPath = path.join(dirPath, "package.json");
    const pkgRaw = readJsoncFile(pkgPath);
    if (!pkgRaw || typeof pkgRaw !== "object" || Array.isArray(pkgRaw)) {
      continue;
    }
    const pkg = pkgRaw as Record<string, unknown>;
    const publisher = typeof pkg.publisher === "string" ? pkg.publisher.trim() : "";
    const name = typeof pkg.name === "string" ? pkg.name.trim() : "";
    const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
    if (!publisher || !name || !version) {
      continue;
    }
    const id = `${publisher}.${name}`.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);

    const displayName =
      typeof pkg.displayName === "string" &&
      pkg.displayName.trim().length > 0 &&
      !pkg.displayName.startsWith("%")
        ? pkg.displayName.trim()
        : `${publisher}.${name}`;
    const description =
      typeof pkg.description === "string" && !pkg.description.startsWith("%")
        ? pkg.description.trim()
        : "";

    results.push({
      id,
      publisher,
      name,
      version,
      displayName,
      description,
      dirPath,
      proprietary: isProprietaryExtension(id),
    });
  }

  return results;
}

interface ParsedMcpEntry {
  name: string;
  transport: "stdio" | "http" | "sse";
  command: string | null;
  args: string[];
  url: string | null;
  envKeys: string[];
}

function scanMcpConfigs(mcpConfigPaths: readonly string[]): ParsedMcpEntry[] {
  const results: ParsedMcpEntry[] = [];
  const seen = new Set<string>();

  for (const cfgPath of mcpConfigPaths) {
    const raw = readJsoncFile(cfgPath);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;
    const container =
      (obj.mcpServers && typeof obj.mcpServers === "object" && !Array.isArray(obj.mcpServers)
        ? (obj.mcpServers as Record<string, unknown>)
        : null) ??
      (obj.servers && typeof obj.servers === "object" && !Array.isArray(obj.servers)
        ? (obj.servers as Record<string, unknown>)
        : null);
    if (!container) continue;

    for (const [name, def] of Object.entries(container)) {
      if (!name.trim() || seen.has(name) || !def || typeof def !== "object" || Array.isArray(def)) {
        continue;
      }
      const d = def as Record<string, unknown>;
      const envKeys: string[] = [];
      if (d.env && typeof d.env === "object" && !Array.isArray(d.env)) {
        for (const k of Object.keys(d.env as Record<string, unknown>)) {
          if (k.trim()) envKeys.push(k.trim());
        }
      }

      if (typeof d.command === "string" && d.command.trim().length > 0) {
        const args = Array.isArray(d.args)
          ? d.args.filter((a): a is string => typeof a === "string")
          : [];
        seen.add(name);
        results.push({
          name: name.trim(),
          transport: "stdio",
          command: d.command.trim(),
          args,
          url: null,
          envKeys,
        });
      } else if (
        (typeof d.url === "string" && d.url.trim().length > 0) ||
        (typeof d.serverUrl === "string" && d.serverUrl.trim().length > 0)
      ) {
        const url = String(d.url ?? d.serverUrl ?? "").trim();
        const typeStr = typeof d.type === "string" ? d.type.toLowerCase() : "";
        const transport = typeStr === "sse" ? "sse" : "http";
        seen.add(name);
        results.push({
          name: name.trim(),
          transport,
          command: null,
          args: [],
          url,
          envKeys,
        });
      }
    }
  }

  return results;
}

interface ScannedSkill {
  folderName: string;
  dirPath: string;
}

function scanSkillsDirs(skillsDirs: readonly string[]): ScannedSkill[] {
  const results: ScannedSkill[] = [];
  const seen = new Set<string>();

  for (const baseDir of skillsDirs) {
    if (!fs.existsSync(baseDir)) continue;
    let children: fs.Dirent[];
    try {
      children = fs.readdirSync(baseDir, { withFileTypes: true });
    } catch {
      continue;
    }
    children.sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      if (!child.isDirectory() || child.isSymbolicLink() || child.name.startsWith(".")) {
        continue;
      }
      if (seen.has(child.name)) continue;
      const dirPath = path.join(baseDir, child.name);
      const skillFile = path.join(dirPath, "SKILL.md");
      try {
        const st = fs.lstatSync(skillFile);
        if (!st.isFile() || st.isSymbolicLink()) continue;
      } catch {
        continue;
      }
      seen.add(child.name);
      results.push({ folderName: child.name, dirPath });
    }
  }

  return results;
}

function measureDirectorySize(dirPath: string, capBytes: number): number {
  let total = 0;
  const stack = [dirPath];
  while (stack.length > 0 && total <= capBytes) {
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += fs.lstatSync(full).size;
          if (total > capBytes) return total;
        } catch {
          // ignore
        }
      }
    }
  }
  return total;
}

function copyDirectorySafely(srcDir: string, destDir: string, maxFileBytes?: number): void {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectorySafely(srcPath, destPath, maxFileBytes);
    } else if (entry.isFile()) {
      if (maxFileBytes !== undefined) {
        const st = fs.lstatSync(srcPath);
        if (st.size > maxFileBytes) continue;
      }
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Discovers installed external editors (Antigravity, VS Code, Cursor, Windsurf) and counts
 * importable settings, keybindings, compatible extensions, MCP servers, and skills.
 */
export function discoverExternalEditors(
  opts: Pick<
    OnboardingImporterOptions,
    "homeDir" | "platform" | "appDataDir" | "xdgConfigHome"
  > = {},
): OnboardingDiscoverResult {
  const homeDir = opts.homeDir ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const locations = resolveEditorLocations(homeDir, platform, opts.appDataDir, opts.xdgConfigHome);

  const editors: DetectedExternalEditor[] = locations.map((loc) => {
    const hasUserDir = fs.existsSync(loc.userConfigDir);
    const hasExtDir = fs.existsSync(loc.extensionsDir);
    const settingsPatch = hasUserDir
      ? extractSafeSettingsPatch(path.join(loc.userConfigDir, "settings.json"))
      : {};
    const keybindings = hasUserDir
      ? readKeybindings(path.join(loc.userConfigDir, "keybindings.json"))
      : [];
    const extensions = hasExtDir
      ? scanExtensionsDir(loc.extensionsDir).filter((e) => !e.proprietary)
      : [];
    const mcpServers = scanMcpConfigs(loc.mcpConfigPaths);
    const skills = scanSkillsDirs(loc.skillsDirs);

    const detected = hasUserDir || hasExtDir || mcpServers.length > 0 || skills.length > 0;

    return {
      id: loc.id,
      label: loc.label,
      detected,
      userConfigDir: hasUserDir ? loc.userConfigDir : null,
      extensionsDir: hasExtDir ? loc.extensionsDir : null,
      settingsCount: Object.keys(settingsPatch).length,
      keybindingsCount: keybindings.length,
      extensionsCount: extensions.length,
      mcpServersCount: mcpServers.length,
      skillsCount: skills.length,
    };
  });

  return OnboardingDiscoverResultSchema.parse({ editors });
}

function toMcpSource(editorId: ExternalEditorId): McpSource {
  if (editorId === "cursor") return "cursor";
  if (editorId === "vscode") return "vscode";
  return "gaolda";
}

/**
 * Migrates selected settings, keybindings, compatible extensions, MCP servers (secret-free),
 * and `SKILL.md` skills from an external editor into Gaolda IDE.
 */
export function importExternalEditor(
  rawParams: OnboardingImportParams,
  opts: OnboardingImporterOptions,
): OnboardingImportResult {
  const params = OnboardingImportParamsSchema.parse(rawParams);
  const homeDir = opts.homeDir ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const locations = resolveEditorLocations(homeDir, platform, opts.appDataDir, opts.xdgConfigHome);
  const target = locations.find((loc) => loc.id === params.editorId);

  if (!target) {
    throw new Error(`Unsupported editor: ${params.editorId}`);
  }

  let settingsImported = 0;
  let keybindingsImported = 0;
  let extensionsImported = 0;
  let extensionsSkipped = 0;
  let mcpServersImported = 0;
  let skillsImported = 0;
  const warnings: string[] = [];

  // 1. Editor settings (never overwriting Gaolda color theme or importing telemetry)
  if (params.importSettings) {
    const patch = extractSafeSettingsPatch(path.join(target.userConfigDir, "settings.json"));
    const keys = Object.keys(patch);
    if (keys.length > 0) {
      writeEditorSettingsPatch(opts.theiaSettingsPath, patch);
      settingsImported = keys.length;
    }
  }

  // 2. Keybindings -> keymaps.json beside settings.json
  if (params.importKeybindings) {
    const incoming = readKeybindings(path.join(target.userConfigDir, "keybindings.json"));
    if (incoming.length > 0) {
      const keymapsPath = path.join(path.dirname(opts.theiaSettingsPath), "keymaps.json");
      const existingRaw = readJsoncFile(keymapsPath);
      const existing = Array.isArray(existingRaw) ? (existingRaw as RawKeybindingEntry[]) : [];
      const seen = new Set(existing.map((e) => `${e.key}|${e.command}|${e.when ?? ""}`));
      const merged = [...existing];
      for (const entry of incoming) {
        const sig = `${entry.key}|${entry.command}|${entry.when ?? ""}`;
        if (!seen.has(sig)) {
          seen.add(sig);
          merged.push(entry);
          keybindingsImported += 1;
        }
      }
      if (keybindingsImported > 0) {
        fs.mkdirSync(path.dirname(keymapsPath), { recursive: true });
        const tmpPath = `${keymapsPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
        fs.renameSync(tmpPath, keymapsPath);
      }
    }
  }

  // 3. Compatible VS Code extensions (skip proprietary/telemetry extensions & oversized blobs)
  if (params.importExtensions && fs.existsSync(target.extensionsDir)) {
    const scanned = scanExtensionsDir(target.extensionsDir);
    fs.mkdirSync(opts.vsixPluginsDir, { recursive: true });
    const now = new Date().toISOString();

    for (const ext of scanned) {
      if (ext.proprietary) {
        extensionsSkipped += 1;
        continue;
      }
      if (extensionsImported >= MAX_EXTENSIONS_IMPORT) {
        extensionsSkipped += 1;
        continue;
      }
      const size = measureDirectorySize(ext.dirPath, MAX_EXTENSION_BYTES);
      if (size > MAX_EXTENSION_BYTES) {
        extensionsSkipped += 1;
        warnings.push(
          `Skipped oversized extension ${ext.id} (>${Math.round(MAX_EXTENSION_BYTES / (1024 * 1024))} MB).`,
        );
        continue;
      }
      const safeDirName = `${ext.publisher}.${ext.name}-${ext.version}`.replace(
        /[^a-zA-Z0-9._-]/g,
        "_",
      );
      const destDir = path.join(opts.vsixPluginsDir, safeDirName);
      try {
        if (fs.existsSync(destDir)) {
          fs.rmSync(destDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
        }
        copyDirectorySafely(ext.dirPath, destDir);
        const pkgBytes = fs.readFileSync(path.join(destDir, "package.json"));
        const sha256 = crypto.createHash("sha256").update(pkgBytes).digest("hex");

        if (opts.store) {
          const record = InstalledVsixSchema.parse({
            id: ext.id.toLowerCase(),
            publisher: ext.publisher,
            name: ext.name,
            version: ext.version,
            displayName: ext.displayName,
            description: ext.description,
            installPath: destDir,
            sha256,
            installedAt: now,
          });
          opts.store.upsertInstalledVsix(record);
        }
        extensionsImported += 1;
      } catch (err) {
        extensionsSkipped += 1;
        warnings.push(
          `Could not import extension ${ext.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (scanned.filter((e) => !e.proprietary).length > MAX_EXTENSIONS_IMPORT) {
      warnings.push(
        `Imported first ${MAX_EXTENSIONS_IMPORT} compatible extensions; additional extensions can be installed from Settings.`,
      );
    }
  }

  // 4. MCP servers (secret values stripped; only envKeys kept)
  if (params.importMcpServers && opts.store) {
    const discoveredMcp = scanMcpConfigs(target.mcpConfigPaths);
    const source = toMcpSource(params.editorId);
    const now = new Date().toISOString();
    for (const entry of discoveredMcp) {
      const id = `mcp-${crypto
        .createHash("sha256")
        .update(`${source}:${entry.name}`)
        .digest("hex")
        .slice(0, 12)}`;
      const config = McpServerConfigSchema.parse({
        id,
        projectId: null,
        name: entry.name,
        transport: entry.transport,
        command: entry.command,
        args: entry.args,
        url: entry.url,
        envKeys: entry.envKeys,
        enabled: true,
        source,
        createdAt: now,
        updatedAt: now,
      });
      opts.store.upsertMcpServer(config);
      mcpServersImported += 1;
    }
  }

  // 5. Portable SKILL.md skills -> ~/.gaolda/skills/
  if (params.importSkills) {
    const discoveredSkills = scanSkillsDirs(target.skillsDirs);
    if (discoveredSkills.length > 0) {
      fs.mkdirSync(opts.userSkillsDir, { recursive: true });
      for (const skill of discoveredSkills) {
        if (skillsImported >= MAX_SKILLS_IMPORT) {
          warnings.push(
            `Imported first ${MAX_SKILLS_IMPORT} skills; remaining skills can be added to ~/.gaolda/skills.`,
          );
          break;
        }
        const safeName = skill.folderName.replace(/[^a-zA-Z0-9._-]/g, "_");
        const destSkillDir = path.join(opts.userSkillsDir, safeName);
        try {
          if (!fs.existsSync(path.join(destSkillDir, "SKILL.md"))) {
            copyDirectorySafely(skill.dirPath, destSkillDir, MAX_SKILL_FILE_BYTES);
            skillsImported += 1;
          }
        } catch (err) {
          warnings.push(
            `Could not import skill ${skill.folderName}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  }

  return OnboardingImportResultSchema.parse({
    editorId: params.editorId,
    settingsImported,
    keybindingsImported,
    extensionsImported,
    extensionsSkipped,
    mcpServersImported,
    skillsImported,
    warnings,
  });
}
