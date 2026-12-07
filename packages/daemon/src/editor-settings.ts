import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type EditorSettings,
  type EditorSettingsPatch,
  EditorSettingsPatchSchema,
  EditorSettingsSchema,
} from "@gaolda/contracts";

/**
 * Resolves Gaolda's isolated Eclipse Theia / VS Code `settings.json` path.
 * Honors `$THEIA_CONFIG_DIR` when configured, otherwise isolates under `~/.gaolda/theia-config/settings.json`
 * so standalone Eclipse Theia configurations in `~/.theia` are never mutated.
 */
export function resolveDefaultTheiaSettingsPath(): string {
  const envDir = process.env.THEIA_CONFIG_DIR?.trim();
  const baseDir =
    envDir && envDir.length > 0
      ? path.resolve(envDir)
      : path.join(os.homedir(), ".gaolda", "theia-config");
  return path.join(baseDir, "settings.json");
}

function readRawSettingsObject(settingsPath: string): Record<string, unknown> {
  if (!fs.existsSync(settingsPath)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(settingsPath, "utf8").trim();
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Reads the real Eclipse Theia / VS Code `settings.json` and extracts all validated
 * core editor/workbench settings with defaults filled in.
 */
export function readEditorSettings(settingsPath: string): EditorSettings {
  const raw = readRawSettingsObject(settingsPath);
  const defaults = EditorSettingsSchema.parse({});
  const merged: Record<string, unknown> = { ...defaults };

  for (const key of Object.keys(defaults) as Array<keyof EditorSettings>) {
    if (key in raw) {
      const candidate = EditorSettingsPatchSchema.safeParse({ [key]: raw[key] });
      if (candidate.success) {
        const val = candidate.data[key];
        if (val !== undefined) {
          merged[key] = val;
        }
      }
    }
  }

  return EditorSettingsSchema.parse(merged);
}

/**
 * Atomically merges `patch` into the real Eclipse Theia / VS Code `settings.json`
 * while preserving all unrelated extension and user keys intact.
 */
export function writeEditorSettingsPatch(
  settingsPath: string,
  patch: EditorSettingsPatch,
): EditorSettings {
  const validatedPatch = EditorSettingsPatchSchema.parse(patch);
  const existing = readRawSettingsObject(settingsPath);
  const nextRaw: Record<string, unknown> = { ...existing };

  for (const [key, value] of Object.entries(validatedPatch)) {
    if (value !== undefined) {
      nextRaw[key] = value;
    }
  }

  const dir = path.dirname(settingsPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${settingsPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(nextRaw, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, settingsPath);

  return readEditorSettings(settingsPath);
}

/**
 * Ensures the embedded IDE host matches Gaolda's active color theme and hides redundant
 * web menu/status bars so the workbench renders as one unified native shell.
 */
export function syncEmbeddedWorkbenchDefaults(
  settingsPath: string,
  colorTheme: "Gaolda Dark" | "Gaolda Light",
  platform: NodeJS.Platform = process.platform,
): void {
  const existing = readRawSettingsObject(settingsPath);
  const nextRaw: Record<string, unknown> = {
    ...existing,
    "workbench.colorTheme": colorTheme,
    "window.menuBarVisibility": "hidden",
    "workbench.statusBar.visible": false,
    "explorer.openEditors.visible": 0,
    "files.autoSave": existing["files.autoSave"] ?? "off",
    "terminal.integrated.drawBoldTextInBrightColors": true,
    ...(platform === "win32"
      ? {
          "terminal.integrated.defaultProfile.windows": "PowerShell",
          "terminal.integrated.profiles.windows": {
            PowerShell: {
              path: "C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
              args: ["-NoLogo"],
              env: {
                PYTHON_COLORS: "1",
                FORCE_COLOR: "1",
                CLICOLOR_FORCE: "1",
                TERM: "xterm-256color",
              },
            },
          },
        }
      : {}),
  };
  const dir = path.dirname(settingsPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${settingsPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(nextRaw, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, settingsPath);
}
