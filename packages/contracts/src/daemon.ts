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
 */
export const StartupModeSchema = z.enum(["ide", "app"]);
export type StartupMode = z.infer<typeof StartupModeSchema>;

/**
 * Persisted global UI preferences shared between desktop shell, daemon, and IDE host.
 */
export const UiPreferencesSchema = z.object({
  locale: LocaleSchema.default("es"),
  theme: ThemeSchema.default("gaolda-dark"),
  startupMode: StartupModeSchema.default("ide"),
  offlineMode: z.boolean().default(false),
});
export type UiPreferences = z.infer<typeof UiPreferencesSchema>;

/**
 * Strict partial patch payload accepted by `settings.set`.
 */
export const UiPreferencesPatchSchema = UiPreferencesSchema.partial().strict();
export type UiPreferencesPatch = z.infer<typeof UiPreferencesPatchSchema>;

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
});
export type IdeHostStatus = z.infer<typeof IdeHostStatusSchema>;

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
});
export type DaemonStatus = z.infer<typeof DaemonStatusSchema>;
