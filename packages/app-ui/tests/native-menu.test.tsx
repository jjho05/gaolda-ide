import fs from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import { THEIA_MENU_COMMAND_MAP } from "../src/services/menuCommandMap.js";

const menuListeners = new Map<string, (event: { payload: string }) => void>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (eventName: string, handler: (event: { payload: string }) => void) => {
    menuListeners.set(eventName, handler);
    return () => {
      menuListeners.delete(eventName);
    };
  }),
}));

function makeHardware() {
  return {
    totalRamMb: 16384,
    freeRamMb: 8192,
    cpuCores: 8,
    gpu: { vendor: "apple", name: "Apple Silicon", vramMb: null, metalSupported: true },
    recommendedProfile: "balanced",
    activeProfile: "balanced",
    ramCapsMb: { ideMaxMb: 2048, agentMaxMb: 1024, modelMaxMb: 6144 },
  };
}

describe("Native 10-menu OS bar (VS Code / Antigravity parity)", () => {
  afterEach(() => {
    menuListeners.clear();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  it("declares all 10 top-level menus in Tauri Rust and handles every custom menu ID without dead entries", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const rustSrc = fs.readFileSync(
      path.join(repoRoot, "apps/desktop/src-tauri/src/lib.rs"),
      "utf8",
    );
    const appSrc = fs.readFileSync(path.join(repoRoot, "packages/app-ui/src/App.tsx"), "utf8");

    const expectedSubmenus = [
      "Gaolda IDE",
      "File",
      "Edit",
      "Selection",
      "View",
      "Go",
      "Run",
      "Terminal",
      "Window",
      "Help",
    ];
    for (const label of expectedSubmenus) {
      expect(rustSrc).toContain(`SubmenuBuilder::new(app, "${label}")`);
    }

    const menuIds = [...rustSrc.matchAll(/MenuItemBuilder::with_id\(\s*"([^"]+)"/g)].map(
      (match) => match[1] as string,
    );
    expect(menuIds.length).toBeGreaterThanOrEqual(80);

    const unhandled: string[] = [];
    for (const id of menuIds) {
      const inMap = Object.prototype.hasOwnProperty.call(THEIA_MENU_COMMAND_MAP, id);
      const inAppSwitch = appSrc.includes(`"${id}"`);
      if (!inMap && !inAppSwitch) {
        unhandled.push(id);
      }
    }
    expect(unhandled).toEqual([]);

    // Sanity check verified Theia 1.77 command IDs
    expect(THEIA_MENU_COMMAND_MAP["app.keybindings"]?.commandId).toBe("keymaps:open");
    expect(THEIA_MENU_COMMAND_MAP["help.keybindings"]?.commandId).toBe("keymaps:open");
    expect(THEIA_MENU_COMMAND_MAP["run.active_file"]?.commandId).toBe("gaolda.runActiveFile");
    expect(THEIA_MENU_COMMAND_MAP["selection.copy_line_down"]?.commandId).toBe(
      "editor.action.copyLinesDownAction",
    );
    expect(THEIA_MENU_COMMAND_MAP["go.line"]?.commandId).toBe("editor.action.gotoLine");
    expect(THEIA_MENU_COMMAND_MAP["terminal.new"]?.commandId).toBe("terminal:new");
  });

  it("dispatches native gaolda:menu commands directly to the Theia iframe and shell overlays", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      writable: true,
      value: { invoke: vi.fn() },
    });

    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeHardware();
      if (method === "projects.list") {
        return [{ id: "proj-1", name: "demo", path: "/tmp/demo", lastOpenedAt: null }];
      }
      if (method === "ide.status" || method === "ide.ensure") {
        return { state: "ready", url: "http://127.0.0.1:49200/?gaolda_embed=abc" };
      }
      if (method === "agent.status" || method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49888/?gaolda_embed=xyz",
          workspacePath: "/tmp/demo",
          pid: 6200,
          engine: "deepseek-harness",
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="ide" initialLocale="es" />);

    const ideFrame = (await screen.findByTitle(/Gaolda IDE Workspace/i)) as HTMLIFrameElement;
    await waitFor(() => expect(menuListeners.has("gaolda:menu")).toBe(true));

    const postMsgSpy = vi.fn();
    Object.defineProperty(ideFrame, "contentWindow", {
      configurable: true,
      value: { postMessage: postMsgSpy },
    });

    const emitMenu = (action: string) => {
      const handler = menuListeners.get("gaolda:menu");
      expect(handler).toBeDefined();
      act(() => {
        handler?.({ payload: action });
      });
    };

    emitMenu("file.save");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "core.save" },
      "http://127.0.0.1:49200",
    );

    emitMenu("edit.toggle_line_comment");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "editor.action.commentLine" },
      "http://127.0.0.1:49200",
    );

    emitMenu("selection.copy_line_down");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "editor.action.copyLinesDownAction" },
      "http://127.0.0.1:49200",
    );

    emitMenu("view.problems");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "problemsView:toggle" },
      "http://127.0.0.1:49200",
    );

    emitMenu("go.line");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "editor.action.gotoLine" },
      "http://127.0.0.1:49200",
    );

    emitMenu("run.active_file");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "gaolda.runActiveFile" },
      "http://127.0.0.1:49200",
    );

    emitMenu("terminal.new");
    expect(postMsgSpy).toHaveBeenCalledWith(
      {
        type: "gaolda:theia-command",
        commandId: "terminal:new",
        fallbackCommandIds: ["gaolda.newTerminal"],
      },
      "http://127.0.0.1:49200",
    );

    emitMenu("window.next_editor");
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "core.nextTab" },
      "http://127.0.0.1:49200",
    );

    emitMenu("app.keybindings");
    expect(postMsgSpy).toHaveBeenCalledWith(
      {
        type: "gaolda:theia-command",
        commandId: "keymaps:open",
        fallbackCommandIds: ["keymaps:openJson"],
      },
      "http://127.0.0.1:49200",
    );

    emitMenu("help.command_palette");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
