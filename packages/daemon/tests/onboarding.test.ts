import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DaemonDiscovery,
  OnboardingDiscoverResult,
  OnboardingImportResult,
} from "@gaolda/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  discoverExternalEditors,
  importExternalEditor,
  stripJsonc,
} from "../src/onboarding-importer.js";
import { type DaemonServer, createDaemonServer } from "../src/server.js";

const tempDirs: string[] = [];
let activeServer: DaemonServer | null = null;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (activeServer) {
    await activeServer.stop();
    activeServer = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

async function callRpc<T>(
  info: DaemonDiscovery,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(`http://${info.host}:${info.port}/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error) {
    throw new Error(body.error.message);
  }
  return body.result as T;
}

describe("onboarding importer & RPC wiring (Antigravity / VS Code / Cursor / Windsurf)", () => {
  it("strips JSONC comments and trailing commas without corrupting URLs inside strings", () => {
    const raw = `{
      // editor font comment
      "editor.fontSize": 15, /* inline comment */
      "url": "https://example.com/path//keep",
      "arr": [1, 2,],
    }`;
    const parsed = JSON.parse(stripJsonc(raw)) as Record<string, unknown>;
    expect(parsed["editor.fontSize"]).toBe(15);
    expect(parsed.url).toBe("https://example.com/path//keep");
    expect(parsed.arr).toEqual([1, 2]);
  });

  it("discovers and imports Antigravity & VS Code settings, keybindings, open extensions, secret-free MCPs, and SKILL.md via daemon RPC", async () => {
    const fakeHome = makeTempDir("gaolda-onboard-home-");
    const runDir = makeTempDir("gaolda-onboard-run-");
    const theiaSettingsPath = path.join(runDir, ".theia", "settings.json");
    const pluginsDir = path.join(runDir, "plugins");
    const userSkillsDir = path.join(runDir, "skills");

    // Seed fake Antigravity installation for the current platform
    const antigravityUserDir =
      process.platform === "darwin"
        ? path.join(fakeHome, "Library", "Application Support", "Antigravity", "User")
        : process.platform === "win32"
          ? path.join(fakeHome, "AppData", "Roaming", "Antigravity", "User")
          : path.join(fakeHome, ".config", "Antigravity", "User");

    fs.mkdirSync(antigravityUserDir, { recursive: true });
    fs.writeFileSync(
      path.join(antigravityUserDir, "settings.json"),
      `{
        // User preferences
        "editor.fontSize": 15,
        "editor.tabSize": 4,
        "workbench.colorTheme": "Proprietary Theme Should Not Overwrite",
        "telemetry.telemetryLevel": "all",
      }`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(antigravityUserDir, "keybindings.json"),
      `[
        { "key": "cmd+shift+p", "command": "workbench.action.showCommands" },
      ]`,
      "utf8",
    );

    // Compatible open extension + proprietary extension (must be skipped)
    const openExtDir = path.join(
      fakeHome,
      ".antigravity",
      "extensions",
      "esbenp.prettier-vscode-11.0.0",
    );
    fs.mkdirSync(openExtDir, { recursive: true });
    fs.writeFileSync(
      path.join(openExtDir, "package.json"),
      JSON.stringify({
        publisher: "esbenp",
        name: "prettier-vscode",
        version: "11.0.0",
        displayName: "Prettier - Code formatter",
        description: "Code formatter",
      }),
      "utf8",
    );

    const propExtDir = path.join(fakeHome, ".antigravity", "extensions", "github.copilot-1.0.0");
    fs.mkdirSync(propExtDir, { recursive: true });
    fs.writeFileSync(
      path.join(propExtDir, "package.json"),
      JSON.stringify({
        publisher: "github",
        name: "copilot",
        version: "1.0.0",
        displayName: "Copilot",
      }),
      "utf8",
    );

    // MCP config with raw secret value that MUST be stripped to envKeys only
    const mcpDir = path.join(fakeHome, ".gemini", "antigravity");
    fs.mkdirSync(mcpDir, { recursive: true });
    fs.writeFileSync(
      path.join(mcpDir, "mcp_config.json"),
      JSON.stringify({
        mcpServers: {
          github: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github"],
            env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_SUPER_SECRET_NEVER_PERSIST" },
          },
        },
      }),
      "utf8",
    );

    // Portable SKILL.md
    const skillDir = path.join(fakeHome, ".gemini", "config", "skills", "clean-commits");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: clean-commits\ndescription: Write crisp conventional commits\n---\nAlways use conventional commits.\n",
      "utf8",
    );

    // Direct unit check on Windows path resolution as well
    const winDiscover = discoverExternalEditors({
      homeDir: fakeHome,
      platform: "win32",
      appDataDir: path.join(fakeHome, "AppData", "Roaming"),
    });
    expect(winDiscover.editors.find((e) => e.id === "antigravity")?.mcpServersCount).toBe(1);

    // Full daemon RPC integration check
    activeServer = createDaemonServer({
      runDir,
      dbPath: path.join(runDir, "gaolda.sqlite"),
      theiaSettingsPath,
      pluginsDir,
      userSkillsDir,
      homeDir: fakeHome,
    });
    const info = await activeServer.start();

    const discovered = await callRpc<OnboardingDiscoverResult>(info, "onboarding.discover", {});
    const ag = discovered.editors.find((e) => e.id === "antigravity");
    expect(ag?.detected).toBe(true);
    expect(ag?.settingsCount).toBe(2);
    expect(ag?.keybindingsCount).toBe(1);
    expect(ag?.extensionsCount).toBe(1);
    expect(ag?.mcpServersCount).toBe(1);
    expect(ag?.skillsCount).toBe(1);

    const imported = await callRpc<OnboardingImportResult>(info, "onboarding.import", {
      editorId: "antigravity",
      importSettings: true,
      importKeybindings: true,
      importExtensions: true,
      importMcpServers: true,
      importSkills: true,
    });
    expect(imported.settingsImported).toBe(2);
    expect(imported.keybindingsImported).toBe(1);
    expect(imported.extensionsImported).toBe(1);
    expect(imported.extensionsSkipped).toBe(1);
    expect(imported.mcpServersImported).toBe(1);
    expect(imported.skillsImported).toBe(1);

    // Settings imported without overwriting Gaolda Dark or importing telemetry
    const rawSettings = JSON.parse(fs.readFileSync(theiaSettingsPath, "utf8")) as Record<
      string,
      unknown
    >;
    expect(rawSettings["editor.fontSize"]).toBe(15);
    expect(rawSettings["editor.tabSize"]).toBe(4);
    expect(rawSettings["workbench.colorTheme"]).toBeUndefined();
    expect(rawSettings["telemetry.telemetryLevel"]).toBeUndefined();

    // Keymaps written beside settings.json
    const keymaps = JSON.parse(
      fs.readFileSync(path.join(runDir, ".theia", "keymaps.json"), "utf8"),
    ) as Array<{ key: string; command: string }>;
    expect(keymaps).toHaveLength(1);
    expect(keymaps[0]?.command).toBe("workbench.action.showCommands");

    // MCP stored with envKeys only, ZERO raw secret values persisted
    const mcpServers = await callRpc<Array<{ name: string; envKeys: string[] }>>(
      info,
      "mcp.list",
      {},
    );
    expect(mcpServers).toHaveLength(1);
    expect(mcpServers[0]?.envKeys).toEqual(["GITHUB_PERSONAL_ACCESS_TOKEN"]);
    expect(JSON.stringify(mcpServers)).not.toContain("ghp_SUPER_SECRET_NEVER_PERSIST");

    // Compatible extension visible in extensions.listVsix and proprietary skipped
    const installedExts = await callRpc<Array<{ id: string }>>(info, "extensions.listVsix", {});
    expect(installedExts.map((e) => e.id)).toEqual(["esbenp.prettier-vscode"]);

    // Imported skill immediately visible via skills.list
    const skills = await callRpc<Array<{ name: string }>>(info, "skills.list", {});
    expect(skills.some((s) => s.name === "clean-commits")).toBe(true);

    // Direct helper check: calling importExternalEditor with all flags false is a safe no-op
    const noop = importExternalEditor(
      {
        editorId: "antigravity",
        importSettings: false,
        importKeybindings: false,
        importExtensions: false,
        importMcpServers: false,
        importSkills: false,
      },
      {
        homeDir: fakeHome,
        theiaSettingsPath,
        vsixPluginsDir: pluginsDir,
        userSkillsDir,
      },
    );
    expect(noop.settingsImported).toBe(0);
    expect(noop.extensionsImported).toBe(0);
  });

  it("follows symlinked mcp_config.json and imports google.antigravity extensions cleanly", async () => {
    const fakeHome = makeTempDir("gaolda-onboard-sym-");
    const runDir = makeTempDir("gaolda-onboard-sym-run-");
    const theiaSettingsPath = path.join(runDir, ".theia", "settings.json");
    const pluginsDir = path.join(runDir, "plugins");
    const userSkillsDir = path.join(runDir, "skills");

    // Symlinked MCP config (matches macOS Antigravity installations)
    const realMcpPath = path.join(fakeHome, "real-mcp.json");
    fs.writeFileSync(
      realMcpPath,
      JSON.stringify({
        mcpServers: {
          browse: { command: "npx", args: ["-y", "browse-mcp"] },
        },
      }),
      "utf8",
    );
    const agMcpDir = path.join(fakeHome, ".gemini", "antigravity");
    fs.mkdirSync(agMcpDir, { recursive: true });
    fs.symlinkSync(realMcpPath, path.join(agMcpDir, "mcp_config.json"));

    // Antigravity extension should be importable (not blocked as proprietary)
    const agExtDir = path.join(fakeHome, ".antigravity", "extensions", "google.antigravity-1.14.0");
    fs.mkdirSync(agExtDir, { recursive: true });
    fs.writeFileSync(
      path.join(agExtDir, "package.json"),
      JSON.stringify({
        publisher: "google",
        name: "antigravity",
        version: "1.14.0",
        displayName: "Google Antigravity",
      }),
      "utf8",
    );

    const discovered = discoverExternalEditors({ homeDir: fakeHome });
    const ag = discovered.editors.find((e) => e.id === "antigravity");
    expect(ag?.detected).toBe(true);
    expect(ag?.mcpServersCount).toBe(1);
    expect(ag?.extensionsCount).toBe(1);

    const result = importExternalEditor(
      {
        editorId: "antigravity",
        importSettings: false,
        importKeybindings: false,
        importExtensions: true,
        importMcpServers: false,
        importSkills: false,
      },
      {
        homeDir: fakeHome,
        theiaSettingsPath,
        vsixPluginsDir: pluginsDir,
        userSkillsDir,
      },
    );
    expect(result.extensionsImported).toBe(1);
    expect(result.extensionsSkipped).toBe(0);
    expect(fs.existsSync(path.join(pluginsDir, "google.antigravity-1.14.0", "package.json"))).toBe(
      true,
    );
  });
});
