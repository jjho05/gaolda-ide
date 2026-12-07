import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const req = createRequire(import.meta.url);
const ext = req(path.resolve(import.meta.dirname, "../src/gaolda-fim/extension.js")) as {
  buildRunCommandForFile: (filePath: string, platform?: NodeJS.Platform) => string | null;
};
const pkgPath = path.resolve(import.meta.dirname, "../src/gaolda-fim/package.json");

describe("Gaolda Theia built-in cross-OS Code Runner", () => {
  it("builds POSIX commands safely for JS, TS, Python, Shell, Go, Dart, Swift, R, and C++", () => {
    expect(ext.buildRunCommandForFile("/tmp/my app/hello.js", "darwin")).toBe(
      "node '/tmp/my app/hello.js'",
    );
    expect(ext.buildRunCommandForFile("/tmp/hello.py", "linux")).toBe("python3 '/tmp/hello.py'");
    expect(ext.buildRunCommandForFile("/tmp/script.ts", "darwin")).toBe(
      "node --experimental-strip-types '/tmp/script.ts'",
    );
    expect(ext.buildRunCommandForFile("/tmp/run.sh", "linux")).toBe("bash '/tmp/run.sh'");
    expect(ext.buildRunCommandForFile("/tmp/main.go", "darwin")).toBe("go run '/tmp/main.go'");
    expect(ext.buildRunCommandForFile("/tmp/main.dart", "darwin")).toBe(
      "dart run '/tmp/main.dart'",
    );
    expect(ext.buildRunCommandForFile("/tmp/main.swift", "darwin")).toBe("swift '/tmp/main.swift'");
    expect(ext.buildRunCommandForFile("/tmp/analysis.R", "darwin")).toBe(
      "Rscript '/tmp/analysis.R'",
    );
    expect(ext.buildRunCommandForFile("/tmp/main.cpp", "linux")).toContain("c++ -std=c++17");
  });

  it("builds Windows-safe quoted commands for JS, Python, and PowerShell", () => {
    expect(ext.buildRunCommandForFile("C:\\Users\\José\\hello.py", "win32")).toBe(
      'python "C:\\Users\\José\\hello.py"',
    );
    expect(ext.buildRunCommandForFile("C:\\Users\\José\\app.js", "win32")).toBe(
      'node "C:\\Users\\José\\app.js"',
    );
    expect(ext.buildRunCommandForFile("C:\\Users\\José\\task.ps1", "win32")).toBe(
      'powershell -ExecutionPolicy Bypass -File "C:\\Users\\José\\task.ps1"',
    );
  });

  it("returns null for non-runnable files like README.md", () => {
    expect(ext.buildRunCommandForFile("/tmp/README.md", "darwin")).toBeNull();
  });

  it("contributes direct 1-click Run/Debug/Task/Terminal commands in editor/title (no broken submenu)", () => {
    const manifest = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      contributes?: {
        submenus?: unknown[];
        menus?: { "editor/title"?: Array<{ command?: string; submenu?: string }> };
      };
    };
    const titleItems = manifest.contributes?.menus?.["editor/title"] ?? [];
    expect(manifest.contributes?.submenus).toBeUndefined();
    expect(titleItems.some((item) => item.submenu !== undefined)).toBe(false);
    expect(titleItems.map((item) => item.command)).toEqual([
      "gaolda.runActiveFile",
      "gaolda.debugActiveFile",
      "gaolda.runTask",
      "gaolda.newTerminal",
    ]);
  });

  it("bundles offline MIT TextMate syntax grammars and configures Open VSX recommendations without nag toast", () => {
    const theiaPkgPath = path.resolve(import.meta.dirname, "../package.json");
    const theiaPkg = JSON.parse(fs.readFileSync(theiaPkgPath, "utf8")) as {
      theia?: {
        frontend?: {
          config?: {
            preferences?: {
              "extensions.ignoreRecommendations"?: boolean;
              extensions?: { recommendations?: string[] };
            };
          };
        };
      };
    };
    const prefs = theiaPkg.theia?.frontend?.config?.preferences;
    expect(prefs?.["extensions.ignoreRecommendations"]).toBe(true);
    expect(prefs?.extensions?.recommendations).toContain("ms-python.python");
    expect(prefs?.extensions?.recommendations).toContain("esbenp.prettier-vscode");

    const langDir = path.resolve(import.meta.dirname, "../lib/plugins/gaolda-languages");
    const langPkg = JSON.parse(fs.readFileSync(path.join(langDir, "package.json"), "utf8")) as {
      license?: string;
      contributes?: {
        languages?: Array<{ id: string }>;
        grammars?: Array<{ language?: string; scopeName: string; path: string }>;
      };
    };
    expect(langPkg.license).toBe("MIT");
    const langIds = new Set((langPkg.contributes?.languages ?? []).map((l) => l.id));
    for (const expected of [
      "python",
      "javascript",
      "typescript",
      "typescriptreact",
      "html",
      "css",
      "json",
      "rust",
      "go",
      "cpp",
      "dart",
      "sql",
      "markdown",
    ]) {
      expect(langIds.has(expected)).toBe(true);
    }
    const grammars = langPkg.contributes?.grammars ?? [];
    expect(grammars.length).toBeGreaterThanOrEqual(45);
    for (const g of grammars) {
      expect(fs.existsSync(path.resolve(langDir, g.path))).toBe(true);
    }
  });
});
