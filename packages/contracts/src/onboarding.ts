import { z } from "zod";

/**
 * Supported external code editors for first-run configuration migration.
 */
export const ExternalEditorIdSchema = z.enum(["antigravity", "vscode", "cursor", "windsurf"]);
export type ExternalEditorId = z.infer<typeof ExternalEditorIdSchema>;

/**
 * Summary of an external editor installation detected on the user's machine.
 */
export const DetectedExternalEditorSchema = z.object({
  id: ExternalEditorIdSchema,
  label: z.string().min(1),
  detected: z.boolean(),
  userConfigDir: z.string().nullable(),
  extensionsDir: z.string().nullable(),
  settingsCount: z.number().int().nonnegative(),
  keybindingsCount: z.number().int().nonnegative(),
  extensionsCount: z.number().int().nonnegative(),
  mcpServersCount: z.number().int().nonnegative(),
  skillsCount: z.number().int().nonnegative(),
});
export type DetectedExternalEditor = z.infer<typeof DetectedExternalEditorSchema>;

/**
 * Result of `onboarding.discover` scanning local Antigravity / VS Code / Cursor / Windsurf configs.
 */
export const OnboardingDiscoverResultSchema = z.object({
  editors: z.array(DetectedExternalEditorSchema),
});
export type OnboardingDiscoverResult = z.infer<typeof OnboardingDiscoverResultSchema>;

/**
 * Params for `onboarding.import` migrating selected artifacts from an external editor.
 */
export const OnboardingImportParamsSchema = z.object({
  editorId: ExternalEditorIdSchema,
  importSettings: z.boolean().default(true),
  importKeybindings: z.boolean().default(true),
  importExtensions: z.boolean().default(true),
  importMcpServers: z.boolean().default(true),
  importSkills: z.boolean().default(true),
});
export type OnboardingImportParams = z.infer<typeof OnboardingImportParamsSchema>;

/**
 * Result of `onboarding.import` reporting exact imported/skipped counts and non-fatal warnings.
 */
export const OnboardingImportResultSchema = z.object({
  editorId: ExternalEditorIdSchema,
  settingsImported: z.number().int().nonnegative(),
  keybindingsImported: z.number().int().nonnegative(),
  extensionsImported: z.number().int().nonnegative(),
  extensionsSkipped: z.number().int().nonnegative(),
  mcpServersImported: z.number().int().nonnegative(),
  skillsImported: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});
export type OnboardingImportResult = z.infer<typeof OnboardingImportResultSchema>;
