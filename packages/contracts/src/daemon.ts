import { z } from "zod";
import { ResourceProfileSchema } from "./hardware.js";

/**
 * Active surface mode presented by the Gaolda desktop shell.
 */
export const IdeModeSchema = z.enum(["app", "ide", "model-hub"]);
export type IdeMode = z.infer<typeof IdeModeSchema>;

/**
 * Supported UI localization identifiers.
 */
export const LocaleSchema = z.enum(["es", "en"]);
export type Locale = z.infer<typeof LocaleSchema>;

/**
 * Supported Gaolda desktop & IDE color theme identifiers.
 */
export const ThemeSchema = z.enum(["gaolda-dark", "gaolda-light"]);
export type ThemeId = z.infer<typeof ThemeSchema>;

/**
 * Preferred launch surface when opening Gaolda Desktop.
 * - `"ide"`: IDE + Agents split workbench
 * - `"ide-only"`: Pure IDE without right Agent Dock
 * - `"app"`: Full-bleed Agents workspace
 * - `"remember"`: Restore the last workbench mode used
 */
export const StartupModeSchema = z.enum(["ide", "ide-only", "app", "remember"]);
export type StartupMode = z.infer<typeof StartupModeSchema>;

/**
 * Concrete 3-way workbench layout mode.
 */
export const WorkbenchModeSchema = z.enum(["ide", "ide-only", "app"]);
export type WorkbenchModeId = z.infer<typeof WorkbenchModeSchema>;

/**
 * Side dock tab identifiers shared between IDE and Agents layouts.
 */
export const DockTabSchema = z.enum(["agents", "terminals", "preview", "specs", "worktrees"]);
export type DockTabId = z.infer<typeof DockTabSchema>;

/**
 * Persisted global UI preferences shared between desktop shell, daemon, and IDE host.
 */
export const UiPreferencesSchema = z.object({
  locale: LocaleSchema.default("es"),
  theme: ThemeSchema.default("gaolda-dark"),
  startupMode: StartupModeSchema.default("ide"),
  offlineMode: z.boolean().default(false),
  onboardingCompleted: z.boolean().default(false),
  lastActiveProjectId: z.string().nullable().optional(),
  workspaceClosed: z.boolean().optional(),
  lastWorkbenchMode: WorkbenchModeSchema.optional(),
  agentPanelOpen: z.boolean().optional(),
  dockTab: DockTabSchema.optional(),
  dockWidth: z.number().int().min(280).max(680).optional(),
  sidebarVisible: z.boolean().optional(),
});
export type UiPreferences = z.infer<typeof UiPreferencesSchema>;

/**
 * Strict partial patch payload accepted by `settings.set`.
 */
export const UiPreferencesPatchSchema = UiPreferencesSchema.partial().strict();
export type UiPreferencesPatch = z.infer<typeof UiPreferencesPatchSchema>;

/**
 * Real VS Code / Eclipse Theia `settings.json` keys surfaced directly in Gaolda Unified Settings.
 */
export const EditorSettingsSchema = z.object({
  "files.autoSave": z
    .enum(["off", "afterDelay", "onFocusChange", "onWindowChange"])
    .default("afterDelay"),
  "files.autoSaveDelay": z.number().int().min(100).max(60000).default(1000),
  "editor.fontFamily": z.string().min(1).default("'JetBrains Mono', monospace"),
  "editor.fontSize": z.number().int().min(8).max(36).default(13),
  "editor.fontLigatures": z.boolean().default(true),
  "editor.tabSize": z.number().int().min(1).max(8).default(2),
  "editor.insertSpaces": z.boolean().default(true),
  "editor.wordWrap": z.enum(["off", "on", "wordWrapColumn", "bounded"]).default("on"),
  "editor.formatOnSave": z.boolean().default(true),
  "editor.minimap.enabled": z.boolean().default(true),
  "editor.lineNumbers": z.enum(["on", "off", "relative"]).default("on"),
  "editor.cursorStyle": z.enum(["line", "block", "underline"]).default("line"),
  "workbench.colorTheme": z.string().min(1).default("Gaolda Dark"),
  "terminal.integrated.fontSize": z.number().int().min(8).max(32).default(12),
  "terminal.integrated.cursorBlinking": z.boolean().default(true),
  "git.autofetch": z.boolean().default(false),
  "git.confirmSync": z.boolean().default(true),
});
export type EditorSettings = z.infer<typeof EditorSettingsSchema>;

/**
 * Strict partial patch payload accepted by `editorSettings.set`.
 */
export const EditorSettingsPatchSchema = EditorSettingsSchema.partial().strict();
export type EditorSettingsPatch = z.infer<typeof EditorSettingsPatchSchema>;

/**
 * Loopback daemon discovery file schema. Enforces a >=256-bit (64+ char) bearer token.
 */
export const DaemonDiscoverySchema = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65535),
  host: z.string().min(1),
  token: z.string().min(64),
  startedAt: z.string().datetime({ offset: true }),
  protocolVersion: z.string().min(1),
});
export type DaemonDiscovery = z.infer<typeof DaemonDiscoverySchema>;

/**
 * Lifecycle state of the lazy-started Theia IDE host process.
 */
export const IdeHostStatusSchema = z.object({
  state: z.enum(["hibernated", "booting", "ready", "stopping"]),
  url: z.string().nullable(),
  workspacePath: z.string().nullable().default(null),
  pid: z.number().int().positive().nullable().default(null),
  activeWorktreeId: z.string().nullable().optional(),
  activeWorktreeBranch: z.string().nullable().optional(),
});
export type IdeHostStatus = z.infer<typeof IdeHostStatusSchema>;

/**
 * Lifecycle state of the lazy-started DeepSeek Harness (`dsh`) Agent host process.
 */
export const AgentHostStatusSchema = z.object({
  state: z.enum(["hibernated", "booting", "ready", "stopping"]),
  url: z.string().nullable(),
  workspacePath: z.string().nullable().default(null),
  pid: z.number().int().positive().nullable().default(null),
  engine: z.literal("deepseek-harness").default("deepseek-harness"),
});
export type AgentHostStatus = z.infer<typeof AgentHostStatusSchema>;

/**
 * Runtime status payload returned by `daemon.status`.
 */
export const DaemonStatusSchema = z.object({
  pid: z.number().int().positive(),
  startedAt: z.string().datetime({ offset: true }),
  uptimeMs: z.number().int().nonnegative().default(0),
  protocolVersion: z.string().min(1),
  mode: IdeModeSchema.default("app"),
  activeProfile: ResourceProfileSchema,
  ideHost: IdeHostStatusSchema.optional(),
  agentHost: AgentHostStatusSchema.optional(),
});
export type DaemonStatus = z.infer<typeof DaemonStatusSchema>;
