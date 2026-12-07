import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import { SettingsView } from "../src/components/SettingsView.js";
import { MESSAGES } from "../src/i18n/messages.js";
import { type DaemonEvent, DaemonRpcClientError } from "../src/services/daemonClient.js";
import {
  type AvailableAppUpdate,
  type DesktopUpdaterBridge,
  checkForDesktopUpdate,
  classifyUpdaterError,
  installDesktopUpdateSafely,
} from "../src/services/updaterClient.js";

function makeEcoHardware(totalRamMb = 8192) {
  return {
    totalRamMb,
    freeRamMb: Math.round(totalRamMb * 0.52),
    cpuCores: 8,
    gpuBackend: "metal",
    recommendedProfile: totalRamMb <= 8192 ? "eco" : "balanced",
    activeProfile: "eco",
    ramCapsMb: {
      appTarget: 150,
      appHardMax: 200,
      ideTarget: 420,
      ideHardMax: 600,
    },
  };
}

describe("Gaolda P2 Workbench & Dual-Mode Shell", () => {
  it("defaults to IDE mode in Spanish without Model Hub tab in Titlebar, renders empty Explorer + Cámara Abierta canvas, and does not call ide.ensure with 0 projects", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );
    expect(document.documentElement.dataset.theme).toBe("gaolda-dark");
    expect(document.documentElement.lang).toBe("es");

    // Titlebar tablist has 3-way workbench modes — zero Model Hub tab
    const tablist = screen.getByRole("tablist");
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["IDE + Agents", "Solo IDE", "Agents"]);
    expect(screen.queryByRole("tab", { name: /Model Hub/i })).not.toBeInTheDocument();

    // Empty IDE workbench renders Antigravity-style obsidian Welcome canvas + Open Folder CTA
    expect(screen.getByRole("button", { name: /^Abrir carpeta$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ingresar ruta$/i })).toBeInTheDocument();
    expect(screen.getByText("Gaolda IDE")).toBeInTheDocument();
    expect(screen.getByText(/IDE: Hibernado/i)).toBeInTheDocument();
    expect(call).not.toHaveBeenCalledWith("ide.ensure", expect.anything());

    // TopBar VS Code/Antigravity layout cluster includes Customize Layout, Left, Bottom, and Right toggles
    const toggleSidebarBtn = screen.getByRole("button", { name: /Alternar barra lateral$/i });
    expect(toggleSidebarBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggleSidebarBtn);
    expect(toggleSidebarBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggleSidebarBtn);
    expect(toggleSidebarBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: /Alternar panel inferior \(Terminal\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Personalizar diseño/i })).toBeInTheDocument();
  });

  it("allows opening a folder directly from empty IDE Explorer via pickFolder or manual path and boots Theia once registered", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "projects.register") {
        return {
          id: "abc1234567890def",
          name: "demo",
          path: String(params?.path ?? ""),
          lastOpenedAt: null,
        };
      }
      if (method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49210",
          workspacePath: "/tmp/demo",
          pid: 5110,
        };
      }
      return {};
    });

    const pickFolder = vi.fn(async () => "/tmp/demo");
    render(<App client={{ call, onEvent: () => () => {} }} pickFolder={pickFolder} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Abrir carpeta$/i })).toBeInTheDocument(),
    );
    expect(call).not.toHaveBeenCalledWith("ide.ensure", expect.anything());

    fireEvent.click(screen.getByRole("button", { name: /^Abrir carpeta$/i }));
    await waitFor(() => {
      expect(pickFolder).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("projects.register", { path: "/tmp/demo" });
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" });
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49210",
      );
    });
  });

  it("hydrates settings.get startupMode='app', locale='en', theme='gaolda-light', offlineMode=true without booting Theia, and boots IDE when switching to IDE tab", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [
          {
            id: "abc1234567890def",
            name: "demo",
            path: "/tmp/demo",
            lastOpenedAt: null,
          },
        ];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return {
          locale: "en",
          theme: "gaolda-light",
          startupMode: "app",
          offlineMode: true,
        };
      }
      if (method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49200",
          workspacePath: "/tmp/demo",
          pid: 5001,
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument();
      expect(document.documentElement.dataset.theme).toBe("gaolda-light");
      expect(document.documentElement.lang).toBe("en");
    });
    expect(screen.getByRole("button", { name: /^Offline$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^EN$/i })).toBeInTheDocument();
    // Zero redundant repository sidebar in Agents mode — active repo lives cleanly in TopBar
    expect(
      screen.queryByRole("complementary", { name: /Repository List/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Active repository/i)).toHaveValue("abc1234567890def");
    expect(call).not.toHaveBeenCalledWith("ide.ensure", expect.anything());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }),
    );
    await waitFor(() => {
      const iframe = screen.getByTitle(/Gaolda IDE Workspace/i);
      expect(iframe).toHaveAttribute("src", "http://127.0.0.1:49200");
    });
  });

  it("hydrates embedded DeepSeek Harness full-bleed in Agents mode, toggles A/B focus mode with Cmd+B, supports hibernate/wake in Settings, and opens Modelos", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") {
        return [{ id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null }];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "agent.status") {
        return {
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
          engine: "deepseek-harness",
        };
      }
      if (method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49888/?gaolda_embed=testsecret",
          workspacePath: "/tmp/demo",
          pid: 6200,
          engine: "deepseek-harness",
        };
      }
      if (method === "agent.hibernate") {
        return {
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
          engine: "deepseek-harness",
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="es" />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 16 GB$/i })).toBeInTheDocument(),
    );

    // Embedded DeepSeek Harness iframe mounts lazily via agent.ensure without debug bar or PIDs
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("agent.ensure", { projectId: "abc1234567890def" });
      expect(screen.getByTitle(/^Gaolda Agents$/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49888/?gaolda_embed=testsecret",
      );
    });
    expect(screen.queryByText(/PID 6200/i)).not.toBeInTheDocument();

    // Plain Cmd+B stays free for Eclipse Theia and does NOT collapse the outer rail
    fireEvent.keyDown(window, { key: "b", code: "KeyB", metaKey: true });
    expect(screen.getByRole("contentinfo", { name: /Barra de estado/i })).toBeInTheDocument();

    // Hybrid A+B: Cmd+Alt+B collapses the left rail and StatusBar into Codex Pure focus mode
    fireEvent.keyDown(window, { key: "b", code: "KeyB", metaKey: true, altKey: true });
    expect(
      screen.queryByRole("complementary", { name: /Barra de actividad/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("contentinfo", { name: /Barra de estado/i })).not.toBeInTheDocument();

    // Pressing Cmd+Alt+B again restores the rail and StatusBar
    fireEvent.keyDown(window, { key: "b", code: "KeyB", metaKey: true, altKey: true });
    expect(screen.getByRole("contentinfo", { name: /Barra de estado/i })).toBeInTheDocument();

    // Clicking Agents status in StatusBar opens Settings -> Agentes where Hibernate Agents lives
    fireEvent.click(screen.getByRole("button", { name: /Agents: Listo/i }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /^Agentes$/i })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Hibernar Agents$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("agent.hibernate", {});
      expect(screen.getByRole("button", { name: /^Despertar Agents$/i })).toBeInTheDocument();
    });

    // Navigate to Modelos (Model Hub) inside Unified Settings
    fireEvent.click(screen.getByRole("button", { name: /Modelos \(Model Hub\)/i }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /Modelos \(Model Hub\)/i })).toBeInTheDocument(),
    );
    expect(screen.getAllByText(/^metal$/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("tab", { name: /Locales \(GGUF\)/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Descubrir/i })).toBeInTheDocument();
    const refreshHwBtn = screen.getByRole("button", { name: /Actualizar hardware/i });
    fireEvent.click(refreshHwBtn);
    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === "hardware.snapshot")).toHaveLength(2),
    );
  });

  it("opens Unified Settings via Cmd+, and edits real VS Code editorSettings directly inline", async () => {
    const editorState = {
      "files.autoSave": "afterDelay",
      "files.autoSaveDelay": 1000,
      "editor.fontFamily": "'JetBrains Mono', monospace",
      "editor.fontSize": 13,
      "editor.fontLigatures": true,
      "editor.tabSize": 2,
      "editor.insertSpaces": true,
      "editor.wordWrap": "on",
      "editor.formatOnSave": true,
      "editor.minimap.enabled": true,
      "editor.lineNumbers": "on",
      "editor.cursorStyle": "line",
      "workbench.colorTheme": "Gaolda Dark",
      "terminal.integrated.fontSize": 12,
      "terminal.integrated.cursorBlinking": true,
      "git.autofetch": false,
      "git.confirmSync": true,
    };

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "editorSettings.get") return { ...editorState };
      if (method === "editorSettings.set") {
        Object.assign(editorState, params);
        return { ...editorState };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialLocale="es" />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    // Muscle-memory Cmd+, opens Unified Settings directly with VS Code settings right there
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /^General$/i })).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText(/Files: Auto Save/i), {
      target: { value: "onFocusChange" },
    });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("editorSettings.set", {
        "files.autoSave": "onFocusChange",
      }),
    );

    fireEvent.change(screen.getByLabelText(/Editor: Tab Size/i), {
      target: { value: "4" },
    });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("editorSettings.set", { "editor.tabSize": 4 }),
    );

    fireEvent.click(screen.getByRole("switch", { name: /Editor: Minimap/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("editorSettings.set", {
        "editor.minimap.enabled": false,
      }),
    );
  });

  it("switches ES <-> EN live, switches theme and startupMode, sets Eco/Balanced/Performance profile in Settings -> Rendimiento, and toggles offlineMode in Settings -> Privacidad", async () => {
    const settingsState = {
      locale: "es",
      theme: "gaolda-dark",
      startupMode: "ide",
      offlineMode: false,
    };

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") return { ...settingsState };
      if (method === "settings.set") {
        Object.assign(settingsState, params);
        return { ...settingsState };
      }
      if (method === "hardware.setProfile") {
        expect(params).toEqual({ profile: "balanced" });
        return {
          totalRamMb: 16384,
          freeRamMb: 8500,
          cpuCores: 8,
          gpuBackend: "metal",
          recommendedProfile: "balanced",
          activeProfile: "balanced",
          ramCapsMb: {
            appTarget: 220,
            appHardMax: 320,
            ideTarget: 650,
            ideHardMax: 900,
          },
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 16 GB$/i })).toBeInTheDocument(),
    );

    // Open Settings via Cmd+Shift+J
    fireEvent.keyDown(window, { key: "j", metaKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /^General$/i })).toBeInTheDocument(),
    );
    const settingsRegion = screen.getByRole("region", { name: /Ajustes unificados/i });
    expect(within(settingsRegion).getByText(/(⌘,|Ctrl\+,)/)).toBeInTheDocument();
    expect(within(settingsRegion).getByText(/⌘K ⌘S/)).toBeInTheDocument();

    // Live switch ES -> EN
    const localeSelect = screen.getByLabelText(/Idioma \/ Language/i);
    fireEvent.change(localeSelect, { target: { value: "en" } });

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("settings.set", { locale: "en" });
      expect(screen.getByRole("button", { name: /^EN$/i })).toBeInTheDocument();
    });
    expect(document.documentElement.lang).toBe("en");

    // Live switch Theme -> gaolda-light
    const themeSelect = screen.getByLabelText(/Theme/i);
    fireEvent.change(themeSelect, { target: { value: "gaolda-light" } });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("settings.set", { theme: "gaolda-light" }),
    );
    expect(document.documentElement.dataset.theme).toBe("gaolda-light");

    // Live switch Startup Mode -> app
    const startupSelect = screen.getByLabelText(/Startup mode/i);
    fireEvent.change(startupSelect, { target: { value: "app" } });
    await waitFor(() => expect(call).toHaveBeenCalledWith("settings.set", { startupMode: "app" }));

    // Click Eco · 16 GB in StatusBar -> navigates to Performance & RAM and switches profile to balanced
    fireEvent.click(screen.getByRole("button", { name: /^Eco · 16 GB$/i }));
    await waitFor(() => expect(screen.getByText(/metal/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Use Balanced/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("hardware.setProfile", { profile: "balanced" });
      expect(screen.getByRole("button", { name: /^Balanced · 16 GB$/i })).toBeInTheDocument();
    });

    // Click 0-Telemetry Shield in ActivityBar to jump to Privacy & Offline and toggle offlineMode
    fireEvent.click(screen.getByRole("button", { name: /0-Telemetry & Privacy/i }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /Privacy & Offline/i })).toBeInTheDocument(),
    );
    const offlineSwitch = screen.getByRole("switch", { name: /Offline Mode/i });
    expect(offlineSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(offlineSwitch);

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("settings.set", { offlineMode: true });
      expect(offlineSwitch).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("button", { name: /^Offline$/i })).toBeInTheDocument();
    });

    // Switch back to Spanish from StatusBar shortcut -> opens General
    fireEvent.click(screen.getByRole("button", { name: /^EN$/i }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /^General$/i })).toBeInTheDocument(),
    );
    fireEvent.change(screen.getByLabelText(/Idioma \/ Language/i), { target: { value: "es" } });
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("settings.set", { locale: "es" });
      expect(screen.getByRole("button", { name: /^ES$/i })).toBeInTheDocument();
    });
  });

  it("supports conflict-free Cmd/Ctrl+Alt+1/2/3 3-way mode switching while leaving Cmd+E free for Theia", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    expect(screen.getByRole("tab", { name: /^IDE \+ Agents$/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Plain Ctrl+E stays free for Theia Quick Open and does NOT switch shell modes
    fireEvent.keyDown(window, { key: "e", code: "KeyE", ctrlKey: true });
    expect(screen.getByRole("tab", { name: /^IDE \+ Agents$/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Ctrl+Alt+3 switches to Agents
    fireEvent.keyDown(window, { key: "3", code: "Digit3", ctrlKey: true, altKey: true });
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /^Agents$/i })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    expect(screen.getByRole("region", { name: /Agents Workspace/i })).toBeInTheDocument();

    // Cmd+Alt+2 switches to IDE Only
    fireEvent.keyDown(window, { key: "2", code: "Digit2", metaKey: true, altKey: true });
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /^IDE Only$/i })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );

    // Cmd+Alt+1 switches back to IDE + Agents
    fireEvent.keyDown(window, { key: "1", code: "Digit1", metaKey: true, altKey: true });
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /^IDE \+ Agents$/i })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
  });

  it("registers repositories via TopBar folder picker and inline bar, and removes repositories in Settings", async () => {
    const projects = [
      {
        id: "abc1234567890def",
        name: "demo",
        path: "/tmp/demo",
        lastOpenedAt: null,
      },
    ];

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [...projects];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "projects.register") {
        const regPath = String(params?.path ?? "");
        const name = regPath.split("/").filter(Boolean).pop() ?? "repo";
        const created = {
          id: "fedcba9876543210",
          name,
          path: regPath,
          lastOpenedAt: null,
        };
        projects.push(created);
        return created;
      }
      if (method === "projects.remove") {
        const targetId = String(params?.id ?? "");
        const idx = projects.findIndex((p) => p.id === targetId);
        if (idx >= 0) {
          projects.splice(idx, 1);
          return { removed: true };
        }
        return { removed: false };
      }
      return {};
    });

    const pickFolder = vi.fn(async () => "/tmp/native-repo");
    const { unmount } = render(
      <App
        client={{ call, onEvent: () => () => {} }}
        pickFolder={pickFolder}
        initialMode="app"
        initialLocale="en"
      />,
    );

    const repoSelect = await screen.findByLabelText(/Active repository/i);
    await waitFor(() => expect(repoSelect).toHaveValue("abc1234567890def"));

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Repository/i }));
    await waitFor(() => {
      expect(pickFolder).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("projects.register", { path: "/tmp/native-repo" });
      expect(repoSelect).toHaveValue("fedcba9876543210");
    });

    // Remove registered repository cleanly from Unified Settings -> Agents
    fireEvent.click(screen.getByRole("button", { name: /Agents:/i }));
    await waitFor(() => expect(screen.getByText("/tmp/demo")).toBeInTheDocument());
    const removeButtons = screen.getAllByRole("button", { name: /^Remove$/i });
    const firstRemove = removeButtons[0];
    expect(firstRemove).toBeDefined();
    if (firstRemove) {
      fireEvent.click(firstRemove);
    }

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("projects.remove", { id: "abc1234567890def" });
      expect(screen.queryByText("/tmp/demo")).not.toBeInTheDocument();
    });

    unmount();

    // Browser / fallback mode without native pickFolder opens compact inline path-entry bar
    const callManual = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "projects.register") {
        return {
          id: "1111222233334444",
          name: "manual-repo",
          path: String(params?.path ?? ""),
          lastOpenedAt: null,
        };
      }
      return {};
    });

    render(
      <App
        client={{ call: callManual, onEvent: () => () => {} }}
        initialMode="app"
        initialLocale="en"
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Repository/i }));
    const pathInput = screen.getByLabelText(/Repository path/i);
    fireEvent.change(pathInput, { target: { value: "/tmp/manual-repo" } });
    fireEvent.click(screen.getByRole("button", { name: /^Register$/i }));

    await waitFor(() => {
      expect(callManual).toHaveBeenCalledWith("projects.register", { path: "/tmp/manual-repo" });
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("1111222233334444");
    });
  });

  it("hibernates running IDE via ide.hibernate (both IDE view and Settings -> Performance), unmounts iframe, and reacts to ide.status events without showing PIDs", async () => {
    const bus: { listener: ((event: DaemonEvent) => void) | null } = { listener: null };

    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [{ id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null }];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49200",
          workspacePath: "/tmp/demo",
          pid: 5150,
        };
      }
      if (method === "ide.hibernate") {
        return { state: "hibernated", url: null, workspacePath: null, pid: null };
      }
      return {};
    });

    render(
      <App
        client={{
          call,
          onEvent: (cb) => {
            bus.listener = cb;
            return () => {
              bus.listener = null;
            };
          },
        }}
        initialMode="app"
        initialLocale="en"
      />,
    );

    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("abc1234567890def"),
    );

    // Open in IDE from Customize Layout menu
    const topBar = screen.getByRole("banner");
    fireEvent.click(within(topBar).getByRole("button", { name: /^Customize Layout$/i }));
    fireEvent.click(within(topBar).getByRole("menuitem", { name: /^Open in IDE$/i }));

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" });
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBeInTheDocument();
    });

    // StatusBar is quiet: shows IDE: Ready with zero raw PIDs or noisy Hibernate buttons
    const statusBar = screen.getByRole("contentinfo", { name: /Status Bar/i });
    expect(within(statusBar).getByText(/IDE: Ready/i)).toBeInTheDocument();
    expect(within(statusBar).queryByText(/PID 5150/i)).not.toBeInTheDocument();

    // Click Hibernate IDE from Customize Layout menu inside IDE view
    fireEvent.click(within(topBar).getByRole("button", { name: /^Customize Layout$/i }));
    fireEvent.click(within(topBar).getByRole("menuitem", { name: /^Hibernate IDE$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("ide.hibernate", {});
      expect(screen.queryByTitle(/Gaolda IDE Workspace/i)).not.toBeInTheDocument();
    });

    // Switching back to Agents still reflects external ide.status events
    fireEvent.click(screen.getByRole("tab", { name: /^Agents$/i }));
    act(() => {
      bus.listener?.({
        method: "ide.status",
        params: {
          state: "ready",
          url: "http://127.0.0.1:49500",
          workspacePath: "/tmp/demo",
          pid: 6160,
        },
      });
    });
    await waitFor(() => expect(within(statusBar).getByText(/IDE: Ready/i)).toBeInTheDocument());

    // Clicking IDE: Ready in StatusBar opens Performance & RAM where Hibernate IDE lives cleanly
    fireEvent.click(within(statusBar).getByRole("button", { name: /IDE: Ready/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Hibernate IDE$/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Hibernate IDE$/i }));
    await waitFor(() =>
      expect(within(statusBar).getByText(/IDE: Hibernated/i)).toBeInTheDocument(),
    );
  });

  it("retargets IDE host when switching active repository while in IDE mode", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [
          { id: "1111111111111111", name: "alpha", path: "/tmp/alpha", lastOpenedAt: null },
          { id: "2222222222222222", name: "beta", path: "/tmp/beta", lastOpenedAt: null },
        ];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "ide.ensure") {
        const pid = String(params?.projectId ?? "");
        return pid === "2222222222222222"
          ? {
              state: "ready",
              url: "http://127.0.0.1:49302",
              workspacePath: "/tmp/beta",
              pid: 9002,
            }
          : {
              state: "ready",
              url: "http://127.0.0.1:49301",
              workspacePath: "/tmp/alpha",
              pid: 9001,
            };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("1111111111111111"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "1111111111111111" }),
    );
    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49301",
      );
    });

    fireEvent.change(screen.getByLabelText(/Active repository/i), {
      target: { value: "2222222222222222" },
    });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "2222222222222222" }),
    );
    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49302",
      );
    });
  });

  it("shows hydrating screen instead of hibernated during pending initial ide.ensure and disables Hibernate IDE while in-flight", async () => {
    let resolveEnsure!: (val: unknown) => void;
    const ensurePromise = new Promise((resolve) => {
      resolveEnsure = resolve;
    });

    const call = vi.fn((method: string) => {
      if (method === "hardware.snapshot") return Promise.resolve(makeEcoHardware());
      if (method === "projects.list") {
        return Promise.resolve([
          { id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null },
        ]);
      }
      if (method === "ide.status") return Promise.resolve({ state: "hibernated", url: null });
      if (method === "ide.ensure") return ensurePromise;
      return Promise.resolve({});
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("abc1234567890def"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }),
    );

    expect(screen.getByText(/Starting Gaolda IDE for demo/i)).toBeInTheDocument();
    expect(screen.queryByText(/IDE Editor Hibernated/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Wake IDE/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Hibernate IDE$/i })).toBeDisabled();

    await act(async () => {
      resolveEnsure({
        state: "ready",
        url: "http://127.0.0.1:49200",
        workspacePath: "/tmp/demo",
        pid: 7001,
      });
    });

    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49200",
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /^Customize Layout$/i }));
    expect(screen.getByRole("menuitem", { name: /^Hibernate IDE$/i })).toBeEnabled();
  });

  it("hides stale iframe while retargeting and surfaces bootError when retarget ide.ensure rejects", async () => {
    let rejectBeta!: (err: Error) => void;
    const betaEnsurePromise = new Promise((_, reject) => {
      rejectBeta = reject;
    });
    let currentStatus: Record<string, unknown> = { state: "hibernated", url: null };

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [
          { id: "1111111111111111", name: "alpha", path: "/tmp/alpha", lastOpenedAt: null },
          { id: "2222222222222222", name: "beta", path: "/tmp/beta", lastOpenedAt: null },
        ];
      }
      if (method === "ide.status") return currentStatus;
      if (method === "ide.ensure") {
        if (params?.projectId === "1111111111111111") {
          currentStatus = {
            state: "ready",
            url: "http://127.0.0.1:49301",
            workspacePath: "/tmp/alpha",
            pid: 9001,
          };
          return currentStatus;
        }
        currentStatus = { state: "hibernated", url: null, workspacePath: null, pid: null };
        return betaEnsurePromise;
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("1111111111111111"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49301",
      ),
    );

    fireEvent.change(screen.getByLabelText(/Active repository/i), {
      target: { value: "2222222222222222" },
    });

    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "2222222222222222" }),
    );
    expect(screen.queryByTitle(/Gaolda IDE Workspace/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Starting Gaolda IDE for beta/i)).toBeInTheDocument();

    await act(async () => {
      rejectBeta(new Error("Theia port bind failed"));
    });

    await waitFor(() => {
      expect(screen.getByText(/IDE Host Failed to Start/i)).toBeInTheDocument();
      expect(screen.getByText(/Theia port bind failed/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Retry Boot/i })).toBeInTheDocument();
    });
    expect(screen.queryByTitle(/Gaolda IDE Workspace/i)).not.toBeInTheDocument();
  });

  it("clears hibernatedForProjectId when switching A -> Hibernate -> B -> A so returning to A retargets instead of showing stale Hibernated", async () => {
    let alphaCalls = 0;
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [
          { id: "1111111111111111", name: "alpha", path: "/tmp/alpha", lastOpenedAt: null },
          { id: "2222222222222222", name: "beta", path: "/tmp/beta", lastOpenedAt: null },
        ];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "ide.hibernate") {
        return { state: "hibernated", url: null, workspacePath: null, pid: null };
      }
      if (method === "ide.ensure") {
        if (params?.projectId === "1111111111111111") {
          alphaCalls++;
          return {
            state: "ready",
            url: `http://127.0.0.1:${49300 + alphaCalls}`,
            workspacePath: "/tmp/alpha",
            pid: 9000 + alphaCalls,
          };
        }
        return {
          state: "ready",
          url: "http://127.0.0.1:49400",
          workspacePath: "/tmp/beta",
          pid: 9400,
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("1111111111111111"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49301",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Customize Layout$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Hibernate IDE$/i }));
    await waitFor(() => expect(screen.getByText(/IDE Editor Hibernated/i)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/Active repository/i), {
      target: { value: "2222222222222222" },
    });
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49400",
      ),
    );

    fireEvent.change(screen.getByLabelText(/Active repository/i), {
      target: { value: "1111111111111111" },
    });
    await waitFor(() => expect(alphaCalls).toBe(2));
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49302",
      ),
    );
    expect(screen.queryByText(/IDE Editor Hibernated/i)).not.toBeInTheDocument();
  });

  it("disables Hibernate IDE / Wake IDE during in-flight operations, retries boot cleanly, and clears hibernated state on non-hibernated status event", async () => {
    const bus: { listener: ((event: DaemonEvent) => void) | null } = { listener: null };
    let attempt = 0;
    let resolveRetry!: (val: unknown) => void;
    let resolveHibernate!: (val: unknown) => void;

    const call = vi.fn((method: string) => {
      if (method === "hardware.snapshot") return Promise.resolve(makeEcoHardware());
      if (method === "projects.list") {
        return Promise.resolve([
          { id: "1111111111111111", name: "alpha", path: "/tmp/alpha", lastOpenedAt: null },
        ]);
      }
      if (method === "ide.status") return Promise.resolve({ state: "hibernated", url: null });
      if (method === "ide.ensure") {
        attempt++;
        if (attempt === 1) {
          return Promise.reject(new Error("Initial boot failure"));
        }
        return new Promise((resolve) => {
          resolveRetry = resolve;
        });
      }
      if (method === "ide.hibernate") {
        return new Promise((resolve) => {
          resolveHibernate = resolve;
        });
      }
      return Promise.resolve({});
    });

    render(
      <App
        client={{
          call,
          onEvent: (cb) => {
            bus.listener = cb;
            return () => {
              bus.listener = null;
            };
          },
        }}
        initialMode="app"
        initialLocale="en"
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("1111111111111111"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() => expect(screen.getByText(/IDE Host Failed to Start/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Retry Boot/i }));
    await waitFor(() =>
      expect(screen.getByText(/Starting Gaolda IDE for alpha/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /^Hibernate IDE$/i })).toBeDisabled();

    await act(async () => {
      resolveRetry({
        state: "ready",
        url: "http://127.0.0.1:49601",
        workspacePath: "/tmp/alpha",
        pid: 9601,
      });
    });

    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49601",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Customize Layout$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Hibernate IDE$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Customize Layout$/i }));
    expect(screen.getByRole("menuitem", { name: /^Hibernate IDE$/i })).toBeDisabled();

    await act(async () => {
      resolveHibernate({ state: "hibernated", url: null, workspacePath: null, pid: null });
    });
    await waitFor(() => expect(screen.getByText(/IDE Editor Hibernated/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Wake IDE/i })).toBeEnabled();

    act(() => {
      bus.listener?.({
        method: "ide.status",
        params: {
          state: "ready",
          url: "http://127.0.0.1:49602",
          workspacePath: "/tmp/alpha",
          pid: 9602,
        },
      });
    });

    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49602",
      ),
    );
  });

  it("matches normalized workspacePath (slashes, trailing slashes, and '..') in LazyIdeFrame without stalling on Hydrating, while hiding stale iframes on switch", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [
          {
            id: "1111111111111111",
            name: "Proyecto",
            path: "C:/Users/José/Proyecto",
            lastOpenedAt: null,
          },
          {
            id: "2222222222222222",
            name: "Other",
            path: "/tmp/other",
            lastOpenedAt: null,
          },
        ];
      }
      if (method === "ide.status") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49701",
          workspacePath: "C:\\Users\\José\\Sub\\..\\Proyecto\\",
          pid: 9701,
        };
      }
      if (method === "ide.ensure") {
        if (params?.projectId === "2222222222222222") {
          return {
            state: "ready",
            url: "http://127.0.0.1:49702",
            workspacePath: "/tmp/a/../other/",
            pid: 9702,
          };
        }
        return {
          state: "ready",
          url: "http://127.0.0.1:49701",
          workspacePath: "C:\\Users\\José\\Proyecto\\",
          pid: 9701,
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("1111111111111111"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49701",
      );
    });
    expect(screen.queryByText(/Starting Gaolda IDE/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Active repository/i), {
      target: { value: "2222222222222222" },
    });
    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49702",
      );
    });
  });

  it("does not falsely claim Hibernated when ide.hibernate fails and surfaces error cleanly", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [{ id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null }];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49710",
          workspacePath: "/tmp/demo",
          pid: 9710,
        };
      }
      if (method === "ide.hibernate") {
        throw new Error("Failed to terminate Theia host (EPERM)");
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("abc1234567890def"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() => expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^Customize Layout$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Hibernate IDE$/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Failed to terminate Theia host \(EPERM\)/i,
      );
    });
    expect(screen.queryByText(/IDE Editor Hibernated/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 MiB IDE RAM/i)).not.toBeInTheDocument();
    expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBeInTheDocument();
  });

  it("preserves manual form inputs on failed projects.register and catches pickFolder() rejections cleanly", async () => {
    const callManualFail = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "projects.register") {
        throw new Error("Project path must exist on disk");
      }
      return {};
    });

    const { unmount } = render(
      <App
        client={{ call: callManualFail, onEvent: () => () => {} }}
        initialMode="app"
        initialLocale="en"
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Repository/i }));
    const pathInput = screen.getByLabelText(/Repository path/i) as HTMLInputElement;
    const nameInput = screen.getByLabelText(/Display name/i) as HTMLInputElement;
    fireEvent.change(pathInput, { target: { value: "/tmp/nonexistent" } });
    fireEvent.change(nameInput, { target: { value: "Broken Repo" } });
    fireEvent.click(screen.getByRole("button", { name: /^Register$/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Project path must exist on disk/i);
    });
    expect(screen.getByLabelText(/Repository path/i)).toHaveValue("/tmp/nonexistent");
    expect(screen.getByLabelText(/Display name/i)).toHaveValue("Broken Repo");
    expect(screen.getByRole("button", { name: /^Register$/i })).toBeInTheDocument();

    unmount();

    const rejectingPickFolder = vi.fn(async () => {
      throw new Error("Native folder picker unavailable");
    });
    const callPicker = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      return {};
    });

    render(
      <App
        client={{ call: callPicker, onEvent: () => () => {} }}
        pickFolder={rejectingPickFolder}
        initialMode="app"
        initialLocale="en"
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Repository/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Native folder picker unavailable/i);
    });
  });

  it("shows Booting when switching IDE -> Agents mid-boot and prevents out-of-order ide.ensure from overwriting newer hibernate", async () => {
    let resolveSlowEnsure!: (val: unknown) => void;
    const slowEnsurePromise = new Promise((resolve) => {
      resolveSlowEnsure = resolve;
    });

    const call = vi.fn((method: string) => {
      if (method === "hardware.snapshot") return Promise.resolve(makeEcoHardware());
      if (method === "projects.list") {
        return Promise.resolve([
          { id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null },
        ]);
      }
      if (method === "ide.status") return Promise.resolve({ state: "hibernated", url: null });
      if (method === "ide.ensure") return slowEnsurePromise;
      if (method === "ide.hibernate") {
        return Promise.resolve({ state: "hibernated", url: null, workspacePath: null, pid: null });
      }
      return Promise.resolve({});
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="app" initialLocale="en" />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Active repository/i)).toHaveValue("abc1234567890def"),
    );

    fireEvent.click(screen.getByRole("tab", { name: /^IDE \+ Agents$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }),
    );

    // Switch back to Agents mid-boot: must show Booting, not stale Hibernated
    fireEvent.click(screen.getByRole("tab", { name: /^Agents$/i }));
    const statusBar = screen.getByRole("contentinfo", { name: /Status Bar/i });
    expect(within(statusBar).getByText(/IDE: Booting/i)).toBeInTheDocument();
    expect(within(statusBar).queryByText(/IDE: Hibernated/i)).not.toBeInTheDocument();

    // Hibernate via Settings -> Performance while slow ide.ensure is still pending
    fireEvent.click(within(statusBar).getByRole("button", { name: /IDE: Booting/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Hibernate IDE$/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Hibernate IDE$/i }));
    await waitFor(() =>
      expect(within(statusBar).getByText(/IDE: Hibernated/i)).toBeInTheDocument(),
    );

    // Now stale ide.ensure resolves out-of-order with "ready": must NOT overwrite "Hibernated"
    await act(async () => {
      resolveSlowEnsure({
        state: "ready",
        url: "http://127.0.0.1:49888",
        workspacePath: "/tmp/demo",
        pid: 9888,
      });
    });

    expect(within(statusBar).getByText(/IDE: Hibernated/i)).toBeInTheDocument();
    expect(within(statusBar).queryByText(/IDE: Ready/i)).not.toBeInTheDocument();
  });

  it("renders Model Hub local GGUF traffic lights, blocks Red-fit load until confirmed, displays tok/s, and supports offline USB import", async () => {
    const localModels: Array<Record<string, unknown>> = [
      {
        id: "qwen-1.5b",
        name: "Qwen 2.5 Coder 1.5B",
        repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
        fileName: "qwen2.5-coder-1.5b-q4_k_m.gguf",
        quantization: "Q4_K_M",
        sizeBytes: 1_100_000_000,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        localPath: "/models/qwen-1.5b.gguf",
        source: "catalog",
        createdAt: "2026-11-29T00:00:00.000Z",
      },
      {
        id: "qwen-3b",
        name: "Qwen 2.5 Coder 3B",
        repoId: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
        fileName: "qwen2.5-coder-3b-q4_k_m.gguf",
        quantization: "Q4_K_M",
        sizeBytes: 1_900_000_000,
        sha256: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        localPath: "/models/qwen-3b.gguf",
        source: "catalog",
        createdAt: "2026-11-29T00:00:00.000Z",
      },
      {
        id: "qwen-32b",
        name: "Qwen 2.5 Coder 32B",
        repoId: "bartowski/Qwen2.5-Coder-32B-Instruct-GGUF",
        fileName: "qwen2.5-coder-32b-q4_k_m.gguf",
        quantization: "Q4_K_M",
        sizeBytes: 19_851_000_000,
        sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        localPath: "/models/qwen-32b.gguf",
        source: "catalog",
        createdAt: "2026-11-29T00:00:00.000Z",
      },
    ];

    let activeModel = {
      state: "unloaded",
      modelId: null as string | null,
      modelName: null as string | null,
      port: null as number | null,
      baseUrl: null as string | null,
      pid: null as number | null,
      ctxSize: null as number | null,
      estimatedRamMb: null as number | null,
      tokensPerSec: null as number | null,
      lastUsedAt: null as string | null,
    };

    let runtimeStatus = {
      installed: true,
      binaryPath: "/runtimes/llama-server",
      backend: "metal",
      version: "b5000",
      sha256: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    };

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware(8192);
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: true };
      }
      if (method === "models.list") return [...localModels];
      if (method === "models.catalog") return [];
      if (method === "models.runtimeStatus") return runtimeStatus;
      if (method === "models.activeStatus") return activeModel;
      if (method === "providers.list") return [];
      if (method === "router.getConfig") {
        return {
          chatModel: null,
          agentModel: null,
          fimModel: null,
          contextTokenBudget: 8192,
          chatLightMode: true,
          autoUnloadMinutes: 10,
          lanHosts: [],
        };
      }
      if (method === "models.estimateRam") {
        if (params?.modelId === "qwen-32b" || Number(params?.ggufBytes ?? 0) > 10_000_000_000) {
          return {
            ggufBytes: 19_851_000_000,
            ctxTokens: 8192,
            kvCacheBytes: 1_073_741_824,
            estimatedRamBytes: 23_902_391_824,
            estimatedRamMb: 22795,
            freeRamBytes: 4_466_933_760,
            freeRamMb: 4260,
            ratio: 5.35,
            fit: "red",
            suggestedCtx: 8192,
            requiresConfirmation: true,
          };
        }
        if (params?.modelId === "qwen-3b") {
          return {
            ggufBytes: 1_900_000_000,
            ctxTokens: 8192,
            kvCacheBytes: 1_073_741_824,
            estimatedRamBytes: 2_900_000_000,
            estimatedRamMb: 2765,
            freeRamBytes: 4_466_933_760,
            freeRamMb: 4260,
            ratio: 0.65,
            fit: "yellow",
            suggestedCtx: 8192,
            requiresConfirmation: false,
          };
        }
        return {
          ggufBytes: 1_100_000_000,
          ctxTokens: 8192,
          kvCacheBytes: 1_073_741_824,
          estimatedRamBytes: 2_338_741_824,
          estimatedRamMb: 2230,
          freeRamBytes: 4_466_933_760,
          freeRamMb: 4260,
          ratio: 0.52,
          fit: "green",
          suggestedCtx: null,
          requiresConfirmation: false,
        };
      }
      if (method === "models.load") {
        const id = String(params?.id ?? params?.modelId ?? "");
        if (id === "qwen-32b" && params?.confirmOversize !== true) {
          throw new Error("Oversize model requires confirmOversize: true");
        }
        activeModel = {
          state: "ready",
          modelId: id,
          modelName: id === "qwen-32b" ? "Qwen 2.5 Coder 32B" : "Qwen 2.5 Coder 1.5B",
          port: 49901,
          baseUrl: "http://127.0.0.1:49901",
          pid: 8888,
          ctxSize: 8192,
          estimatedRamMb: id === "qwen-32b" ? 22795 : 2230,
          tokensPerSec: 38.4,
          lastUsedAt: "2026-11-29T00:05:00.000Z",
        };
        return activeModel;
      }
      if (method === "models.unload") {
        activeModel = {
          state: "unloaded",
          modelId: null,
          modelName: null,
          port: null,
          baseUrl: null,
          pid: null,
          ctxSize: null,
          estimatedRamMb: null,
          tokensPerSec: null,
          lastUsedAt: null,
        };
        return activeModel;
      }
      if (method === "models.importLocal") {
        const imported = {
          id: "usb-custom-gguf",
          name: String(params?.displayName ?? "usb-custom"),
          repoId: null,
          fileName: "usb-custom.gguf",
          quantization: "Q4_K_M",
          sizeBytes: 1_500_000_000,
          sha256: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
          localPath: "/models/usb-custom.gguf",
          source: "usb",
          createdAt: "2026-11-29T00:10:00.000Z",
        };
        localModels.push(imported);
        return imported;
      }
      if (method === "models.remove") {
        const idx = localModels.findIndex((m) => m.id === params?.id);
        if (idx >= 0) {
          localModels.splice(idx, 1);
          return { removed: true };
        }
        return { removed: false };
      }
      if (method === "models.importRuntime") {
        runtimeStatus = {
          installed: true,
          binaryPath: "/runtimes/llama-server-usb",
          backend: String(params?.backend ?? "metal"),
          version: "usb",
          sha256: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        };
        return runtimeStatus;
      }
      if (method === "router.estimateTurnTokens") {
        return {
          mode: params?.mode === "agent" ? "agent" : "chat",
          systemTokens: params?.mode === "agent" ? 1850 : 360,
          toolSchemaTokens: params?.mode === "agent" ? 1920 : 0,
          promptTokens: 32,
          estimatedInputTokens: params?.mode === "agent" ? 3802 : 392,
          promptCacheEnabled: params?.promptCacheEnabled !== false,
          estimatedCacheSavingsPct: params?.promptCacheEnabled === false ? 0 : 75,
        };
      }
      return {};
    });

    const pickFile = vi.fn(async () => "/Volumes/USB/usb-custom.gguf");

    render(
      <App client={{ call, onEvent: () => () => {} }} pickFile={pickFile} initialLocale="en" />,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    // Open Settings -> Models (Model Hub)
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Models \(Model Hub\)/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Models \(Model Hub\)/i }));

    // Offline Mode banner must be shown cleanly
    await waitFor(() => expect(screen.getByText(/Offline Mode active/i)).toBeInTheDocument());

    // Local models + Green/Yellow/Red traffic-light badges render
    expect(screen.getByText("Qwen 2.5 Coder 1.5B")).toBeInTheDocument();
    expect(screen.getByText("Qwen 2.5 Coder 3B")).toBeInTheDocument();
    expect(screen.getByText("Qwen 2.5 Coder 32B")).toBeInTheDocument();
    expect(screen.getByText(/Good fit/i)).toBeInTheDocument();
    expect(screen.getByText(/Tight fit/i)).toBeInTheDocument();
    expect(screen.getByText(/Suggested ctx ≤ 8192/i)).toBeInTheDocument();
    expect(screen.getByText(/Exceeds RAM/i)).toBeInTheDocument();

    // Load Green model directly
    const greenCard = screen.getByTestId("gaolda-local-model-qwen-1.5b");
    fireEvent.click(within(greenCard).getByRole("button", { name: /^Load$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("models.load", { id: "qwen-1.5b" });
      expect(screen.getByText(/38\.4 tok\/s/i)).toBeInTheDocument();
    });

    // Attempting to load Red-fit model MUST require explicit confirmation first
    const redCard = screen.getByTestId("gaolda-local-model-qwen-32b");
    fireEvent.click(within(redCard).getByRole("button", { name: /^Load$/i }));

    const confirmDialog = await screen.findByRole("alertdialog");
    expect(confirmDialog).toHaveTextContent(/22795/);
    expect(call).not.toHaveBeenCalledWith("models.load", { id: "qwen-32b" });

    fireEvent.click(within(confirmDialog).getByRole("button", { name: /Load Anyway/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("models.load", {
        id: "qwen-32b",
        confirmOversize: true,
      });
    });

    // Unload active model
    const unloadBtns = screen.getAllByRole("button", { name: /^Unload$/i });
    const firstUnloadBtn = unloadBtns[0];
    expect(firstUnloadBtn).toBeDefined();
    if (firstUnloadBtn) {
      fireEvent.click(firstUnloadBtn);
    }
    await waitFor(() => expect(call).toHaveBeenCalledWith("models.unload", {}));

    // 100% Offline USB Import GGUF via native file picker + Import button
    fireEvent.click(screen.getByRole("button", { name: /Browse \.gguf/i }));
    await waitFor(() => expect(pickFile).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /^Import GGUF$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        "models.importLocal",
        expect.objectContaining({
          sourcePath: "/Volumes/USB/usb-custom.gguf",
          copyIntoManagedDir: true,
        }),
      );
      expect(screen.getByText("usb-custom.gguf")).toBeInTheDocument();
    });

    // 100% Offline USB Import llama-server binary
    const runtimeInput = screen.getByLabelText(/llama-server binary path/i);
    fireEvent.change(runtimeInput, { target: { value: "/Volumes/USB/llama-server" } });
    fireEvent.click(screen.getByRole("button", { name: /^Import Runtime$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        "models.importRuntime",
        expect.objectContaining({ sourcePath: "/Volumes/USB/llama-server" }),
      ),
    );

    // Delete a local model cleanly
    const targetDeleteCard = screen.getByTestId("gaolda-local-model-qwen-3b");
    fireEvent.click(within(targetDeleteCard).getByRole("button", { name: /^Delete$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("models.remove", { id: "qwen-3b", deleteFile: true });
      expect(screen.queryByTestId("gaolda-local-model-qwen-3b")).not.toBeInTheDocument();
    });
  });

  it("streams live download progress + cancel, enforces Offline Mode on HF/Cloud, discovers Ollama/LM Studio, and never echoes Cloud API keys", async () => {
    const busListeners = new Set<(event: DaemonEvent) => void>();
    const emitBus = (event: DaemonEvent) => {
      for (const listener of busListeners) {
        listener(event);
      }
    };
    let offline = false;
    const providers: Array<Record<string, unknown>> = [];
    let rejectCatalogDownload!: (reason: unknown) => void;

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: offline };
      }
      if (method === "settings.set") {
        if (typeof params?.offlineMode === "boolean") offline = params.offlineMode;
        return { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: offline };
      }
      if (method === "models.list") return [];
      if (method === "models.catalog") {
        return [
          {
            id: "qwen2.5-coder-1.5b-instruct-q4_k_m",
            name: "Qwen2.5-Coder 1.5B Instruct (Q4_K_M)",
            repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
            fileName: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            quantization: "Q4_K_M",
            parameterLabel: "1.5B",
            sizeBytes: 1_120_000_000,
            sha256: "cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046",
            downloadUrl:
              "https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            minProfile: "eco",
            defaultCtx: 8192,
            supportsFim: true,
            description: "Ultra-light coding model.",
          },
        ];
      }
      if (method === "models.runtimeStatus") {
        return {
          installed: false,
          binaryPath: null,
          backend: "metal",
          version: null,
          sha256: null,
        };
      }
      if (method === "models.activeStatus") {
        return {
          state: "unloaded",
          modelId: null,
          modelName: null,
          port: null,
          baseUrl: null,
          pid: null,
          ctxSize: null,
          estimatedRamMb: null,
          tokensPerSec: null,
          lastUsedAt: null,
        };
      }
      if (method === "models.estimateRam") {
        return {
          ggufBytes: 1_120_000_000,
          ctxTokens: 8192,
          kvCacheBytes: 1_073_741_824,
          estimatedRamBytes: 2_361_741_824,
          estimatedRamMb: 2252,
          freeRamBytes: 8_933_867_520,
          freeRamMb: 8520,
          ratio: 0.26,
          fit: "green",
          suggestedCtx: null,
          requiresConfirmation: false,
        };
      }
      if (method === "models.download") {
        return new Promise((_resolve, reject) => {
          rejectCatalogDownload = reject;
        });
      }
      if (method === "models.cancelDownload") {
        return { cancelled: true };
      }
      if (method === "models.searchHf") {
        return [
          {
            repoId: "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF",
            modelName: "Qwen2.5-Coder-3B-Instruct-GGUF",
            fileName: "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
            quantization: "Q4_K_M",
            sizeBytes: 2_100_000_000,
            downloadUrl:
              "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
            downloads: 5000,
            likes: 120,
          },
        ];
      }
      if (method === "providers.discover") {
        return [
          {
            id: "ollama-local",
            kind: "ollama",
            scope: "local",
            baseUrl: "http://127.0.0.1:11434",
            reachable: true,
            models: ["qwen2.5-coder:7b"],
            latencyMs: 4.5,
          },
          {
            id: "lmstudio-local",
            kind: "lmstudio",
            scope: "local",
            baseUrl: "http://127.0.0.1:1234",
            reachable: false,
            models: [],
            latencyMs: null,
          },
        ];
      }
      if (method === "providers.list") return [...providers];
      if (method === "providers.save") {
        const saved = {
          id: String(params?.id ?? "anthropic-main"),
          provider: params?.provider ?? "anthropic",
          displayName: String(params?.displayName ?? "Anthropic"),
          baseUrl: String(params?.baseUrl ?? "https://api.anthropic.com"),
          defaultModel: String(params?.defaultModel ?? "claude-sonnet-4-20250514"),
          hasApiKey: typeof params?.apiKey === "string" && params.apiKey.length > 0,
          keyHint:
            typeof params?.apiKey === "string" && params.apiKey.length > 4
              ? `...${params.apiKey.slice(-4)}`
              : null,
          promptCacheEnabled: Boolean(params?.promptCacheEnabled ?? true),
          enabled: Boolean(params?.enabled ?? true),
          updatedAt: "2026-11-29T00:00:00.000Z",
        };
        providers.push(saved);
        return saved;
      }
      if (method === "providers.test") {
        return { ok: true, latencyMs: 42.1, error: null };
      }
      if (method === "providers.deleteKey") {
        providers.length = 0;
        return { deleted: true };
      }
      if (method === "router.getConfig" || method === "router.setConfig") {
        return {
          chatModel: params?.chatModel ?? null,
          agentModel: params?.agentModel ?? null,
          fimModel: params?.fimModel ?? null,
          contextTokenBudget: params?.contextTokenBudget ?? 8192,
          chatLightMode: params?.chatLightMode ?? true,
          autoUnloadMinutes: params?.autoUnloadMinutes ?? 10,
          lanHosts: params?.lanHosts ?? [],
        };
      }
      if (method === "router.estimateTurnTokens") {
        return {
          mode: params?.mode === "agent" ? "agent" : "chat",
          systemTokens: params?.mode === "agent" ? 1850 : 360,
          toolSchemaTokens: params?.mode === "agent" ? 1920 : 0,
          promptTokens: 32,
          estimatedInputTokens: params?.mode === "agent" ? 3802 : 392,
          promptCacheEnabled: params?.promptCacheEnabled !== false,
          estimatedCacheSavingsPct: params?.promptCacheEnabled === false ? 0 : 75,
        };
      }
      return {};
    });

    render(
      <App
        client={{
          call,
          onEvent: (cb) => {
            busListeners.add(cb);
            return () => {
              busListeners.delete(cb);
            };
          },
        }}
        initialLocale="en"
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 16 GB$/i })).toBeInTheDocument(),
    );

    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Models \(Model Hub\)/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Models \(Model Hub\)/i }));

    // 1. Discover (Catalog & HF) tab: live download progress + cancel + HF search
    fireEvent.click(screen.getByRole("tab", { name: /Discover/i }));
    await waitFor(() =>
      expect(screen.getByText("Qwen2.5-Coder 1.5B Instruct (Q4_K_M)")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Download$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        "models.download",
        expect.objectContaining({ catalogId: "qwen2.5-coder-1.5b-instruct-q4_k_m" }),
      ),
    );
    const dlParams = call.mock.calls.find(([m]) => m === "models.download")?.[1] as
      | { downloadId?: string }
      | undefined;
    const downloadId = dlParams?.downloadId ?? "dl-test";

    act(() => {
      emitBus({
        method: "models.downloadProgress",
        params: {
          downloadId,
          target: "model",
          fileName: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
          receivedBytes: 560_000_000,
          totalBytes: 1_120_000_000,
          percent: 50,
          state: "downloading",
          error: null,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    });

    fireEvent.click(screen.getByRole("button", { name: /Cancel Download/i }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("models.cancelDownload", { downloadId }));
    await act(async () => {
      rejectCatalogDownload(
        new DaemonRpcClientError(
          'Download cancelled for "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf"',
          {
            code: -32603,
            data: { code: "DOWNLOAD_CANCELLED" },
          },
        ),
      );
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/Cancelled/i)).toBeInTheDocument();

    // HF Search
    fireEvent.change(screen.getByLabelText(/Search Hugging Face GGUF/i), {
      target: { value: "qwen" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Search Hugging Face/i }));
    await waitFor(() =>
      expect(screen.getByText("qwen2.5-coder-3b-instruct-q4_k_m.gguf")).toBeInTheDocument(),
    );

    // 2. External Local / LAN tab (Ollama & LM Studio)
    fireEvent.click(screen.getByRole("tab", { name: /Ollama \/ LM Studio/i }));
    fireEvent.click(screen.getByRole("button", { name: /Auto-Discover/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("providers.discover", expect.anything());
      expect(screen.getByText("qwen2.5-coder:7b")).toBeInTheDocument();
    });

    // 3. Cloud APIs (Keychain) + Cache & Token Budget tab
    fireEvent.click(screen.getByRole("tab", { name: /Cloud APIs/i }));
    const rawSecret = "sk-ant-super-secret-value-9876";
    const keyInput = screen.getByLabelText(/API Key \(OS Keychain\)/i) as HTMLInputElement;
    expect(keyInput.type).toBe("password");
    fireEvent.change(keyInput, { target: { value: rawSecret } });
    fireEvent.click(screen.getByRole("button", { name: /Save Provider/i }));

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        "providers.save",
        expect.objectContaining({ apiKey: rawSecret }),
      );
      expect(screen.getByText(/\.\.\.9876/)).toBeInTheDocument();
    });

    // Raw API key MUST NEVER be echoed anywhere in DOM or input after save
    expect(document.body.textContent ?? "").not.toContain(rawSecret);
    expect(keyInput.value).toBe("");

    // Test Connection & Delete Key
    fireEvent.click(screen.getByRole("button", { name: /Test Connection/i }));
    await waitFor(() => expect(screen.getByText(/42\.1 ms/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Delete Key/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        "providers.deleteKey",
        expect.objectContaining({ id: "anthropic-main" }),
      ),
    );

    // Token budget Chat Ligero vs Agent comparison renders
    expect(screen.getByText(/392/)).toBeInTheDocument();
    expect(screen.getByText(/3802/)).toBeInTheDocument();

    // 4. Enable Offline Mode -> Discover HF & Download are blocked cleanly
    fireEvent.click(screen.getByRole("button", { name: /Privacy & Offline/i }));
    fireEvent.click(screen.getByRole("switch", { name: /Offline Mode/i }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("settings.set", { offlineMode: true }));

    fireEvent.click(screen.getByRole("button", { name: /Models \(Model Hub\)/i }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /Discover/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: /Discover/i }));
    expect(screen.getAllByText(/Offline Mode active/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: /Search Hugging Face/i })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Download$/i })).toBeDisabled());
  });

  it("uses fluid responsive CSS tokens (clamp, minmax, @container, auto-fit, and narrow breakpoints) in gaolda-tokens.css", () => {
    const cssPath = path.resolve(import.meta.dirname, "../src/styles/gaolda-tokens.css");
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toMatch(/clamp\(/);
    expect(css).toMatch(/minmax\(/);
    expect(css).toMatch(/@container/);
    expect(css).toMatch(/repeat\(\s*auto-fit\s*,\s*minmax\(min\(100%,/);
    expect(css).toMatch(/@media\s*\(\s*max-width:\s*1120px\s*\)/);
    expect(css).toMatch(/@media\s*\(\s*max-width:\s*860px\s*\)/);
  });

  it("regression (Fix Round 1): preserves unsaved Hybrid Router edits across Prompt Caching toggles and hardware refreshes without duplicate RPCs, and handles DOWNLOAD_CANCELLED cleanly on runtime install", async () => {
    let hardwareFreeRamMb = 4200;
    let totalRamMb = 8192;
    const rpcCounts = new Map<string, number>();
    let rejectRuntimeInstall!: (reason: unknown) => void;

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      rpcCounts.set(method, (rpcCounts.get(method) ?? 0) + 1);
      if (method === "hardware.snapshot") {
        return {
          ...makeEcoHardware(totalRamMb),
          freeRamMb: hardwareFreeRamMb,
        };
      }
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: false };
      }
      if (method === "models.list") return [];
      if (method === "models.catalog") {
        return [
          {
            id: "qwen2.5-coder-1.5b-instruct-q4_k_m",
            name: "Qwen2.5-Coder 1.5B Instruct (Q4_K_M)",
            repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
            fileName: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            quantization: "Q4_K_M",
            parameterLabel: "1.5B",
            sizeBytes: 1_120_000_000,
            sha256: "cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046",
            downloadUrl:
              "https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            minProfile: "eco",
            defaultCtx: 8192,
            supportsFim: true,
            description: "Ultra-light coding model.",
          },
        ];
      }
      if (method === "models.runtimeStatus") {
        return {
          installed: false,
          binaryPath: null,
          backend: "metal",
          version: null,
          sha256: null,
        };
      }
      if (method === "models.activeStatus") {
        return {
          state: "unloaded",
          modelId: null,
          modelName: null,
          port: null,
          baseUrl: null,
          pid: null,
          ctxSize: null,
          estimatedRamMb: null,
          tokensPerSec: null,
          lastUsedAt: null,
        };
      }
      if (method === "models.estimateRam") {
        return {
          ggufBytes: 1_120_000_000,
          ctxTokens: Number(params?.ctxTokens ?? 8192),
          kvCacheBytes: 1_073_741_824,
          estimatedRamBytes: 2_361_741_824,
          estimatedRamMb: 2252,
          freeRamBytes: hardwareFreeRamMb * 1024 * 1024,
          freeRamMb: hardwareFreeRamMb,
          ratio: 2252 / hardwareFreeRamMb,
          fit: "green",
          suggestedCtx: null,
          requiresConfirmation: false,
        };
      }
      if (method === "providers.list") return [];
      if (method === "router.getConfig") {
        return {
          chatModel: null,
          agentModel: null,
          fimModel: null,
          contextTokenBudget: 8192,
          chatLightMode: true,
          autoUnloadMinutes: 10,
          lanHosts: [],
        };
      }
      if (method === "router.estimateTurnTokens") {
        return {
          mode: params?.mode === "agent" ? "agent" : "chat",
          systemTokens: params?.mode === "agent" ? 1850 : 360,
          toolSchemaTokens: params?.mode === "agent" ? 1920 : 0,
          promptTokens: 32,
          estimatedInputTokens: params?.mode === "agent" ? 3802 : 392,
          promptCacheEnabled: params?.promptCacheEnabled !== false,
          estimatedCacheSavingsPct: params?.promptCacheEnabled === false ? 0 : 75,
        };
      }
      if (method === "models.installRuntime") {
        return new Promise((_resolve, reject) => {
          rejectRuntimeInstall = reject;
        });
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialLocale="en" />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Eco · 8 GB$/i })).toBeInTheDocument(),
    );

    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Models \(Model Hub\)/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Models \(Model Hub\)/i }));

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Cloud APIs/i })).toBeInTheDocument();
      expect(rpcCounts.get("router.getConfig")).toBe(1);
      expect(rpcCounts.get("models.list")).toBe(1);
    });

    fireEvent.click(screen.getByRole("tab", { name: /Cloud APIs/i }));

    const chatInput = screen.getByLabelText(/Light Chat model/i) as HTMLInputElement;
    const agentInput = screen.getByLabelText(/^Agent model$/i) as HTMLInputElement;
    const ctxSelect = screen.getByLabelText(/Context budget \(tokens\)/i) as HTMLSelectElement;
    const unloadInput = screen.getByLabelText(/Idle auto-unload/i) as HTMLInputElement;

    fireEvent.change(chatInput, { target: { value: "anthropic:claude-sonnet-4-20250514" } });
    fireEvent.change(agentInput, { target: { value: "llama-server:qwen-7b" } });
    fireEvent.change(ctxSelect, { target: { value: "16384" } });
    fireEvent.change(unloadInput, { target: { value: "25" } });

    const baselineTokenCalls = rpcCounts.get("router.estimateTurnTokens") ?? 0;
    const baselineListCalls = rpcCounts.get("models.list") ?? 0;
    const baselineRouterCalls = rpcCounts.get("router.getConfig") ?? 0;

    // 1. Toggle Prompt Caching checkbox -> must NOT reset Hybrid Router edits or re-fetch all 6 RPCs
    const promptCacheCheckbox = screen.getByLabelText(/Enable Prompt Caching/i) as HTMLInputElement;
    fireEvent.click(promptCacheCheckbox);

    await waitFor(() => {
      expect(rpcCounts.get("router.estimateTurnTokens")).toBe(baselineTokenCalls + 2);
    });
    expect(rpcCounts.get("models.list")).toBe(baselineListCalls);
    expect(rpcCounts.get("router.getConfig")).toBe(baselineRouterCalls);
    expect(chatInput.value).toBe("anthropic:claude-sonnet-4-20250514");
    expect(agentInput.value).toBe("llama-server:qwen-7b");
    expect(ctxSelect.value).toBe("16384");
    expect(unloadInput.value).toBe("25");

    // 2. Refresh Hardware -> hardware prop changes; must recompute estimates ONLY without wiping edits
    totalRamMb = 16384;
    hardwareFreeRamMb = 10240;
    const baselineEstimateRamCalls = rpcCounts.get("models.estimateRam") ?? 0;
    fireEvent.click(screen.getByRole("button", { name: /Refresh Hardware/i }));

    await waitFor(() => {
      expect(rpcCounts.get("models.estimateRam")).toBeGreaterThan(baselineEstimateRamCalls);
    });
    expect(rpcCounts.get("models.list")).toBe(baselineListCalls);
    expect(rpcCounts.get("router.getConfig")).toBe(baselineRouterCalls);
    expect(chatInput.value).toBe("anthropic:claude-sonnet-4-20250514");
    expect(agentInput.value).toBe("llama-server:qwen-7b");
    expect(ctxSelect.value).toBe("16384");
    expect(unloadInput.value).toBe("25");

    // 3. Cancel runtime install rejecting with DOWNLOAD_CANCELLED must NOT display role="alert"
    fireEvent.click(screen.getByRole("tab", { name: /Local \(GGUF\)/i }));
    fireEvent.change(screen.getByLabelText(/Verified runtime download URL/i), {
      target: { value: "https://example.com/llama-server" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Download Runtime/i }));

    await waitFor(() => expect(rpcCounts.get("models.installRuntime")).toBe(1));
    await act(async () => {
      rejectRuntimeInstall(
        new DaemonRpcClientError('Download cancelled for "llama-server"', {
          code: -32603,
          data: { code: "DOWNLOAD_CANCELLED" },
        }),
      );
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/Cancelled/i)).toBeInTheDocument();
  });

  it("regression (Fix Round 1): default App daemon client enables WebSocket streaming with Sec-WebSocket-Protocol", async () => {
    const token = "a".repeat(64);
    let wsUrl = "";
    let wsProtocols: string | string[] | undefined;

    class AppMockWebSocket {
      readyState = 1;
      constructor(url: string, protocols?: string | string[]) {
        wsUrl = url;
        wsProtocols = protocols;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {
        this.readyState = 3;
      }
    }

    const win = window as unknown as { __TAURI_INTERNALS__?: unknown };
    const previousTauri = win.__TAURI_INTERNALS__;
    win.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        if (cmd === "get_daemon_connection") {
          return { pid: 5050, host: "127.0.0.1", port: 49333, token };
        }
        return null;
      },
    };
    vi.stubGlobal("WebSocket", AppMockWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
        let result: unknown = {};
        if (body.method === "hardware.snapshot") result = makeEcoHardware();
        if (body.method === "projects.list") result = [];
        if (body.method === "ide.status") result = { state: "hibernated", url: null };
        if (body.method === "settings.get") {
          result = { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: false };
        }
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    try {
      const { unmount } = render(<App initialLocale="en" />);
      await waitFor(() => {
        expect(wsUrl).toBe("ws://127.0.0.1:49333/ws");
      });
      expect(wsUrl).not.toContain(token);
      expect(wsProtocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${token}`]);
      unmount();
    } finally {
      vi.unstubAllGlobals();
      if (previousTauri === undefined) {
        Reflect.deleteProperty(win, "__TAURI_INTERNALS__");
      } else {
        win.__TAURI_INTERNALS__ = previousTauri;
      }
    }
  });

  it("regression (Fix Round 2): opens /ws cleanly when <App /> mounts inside React <StrictMode>", async () => {
    const token = "b".repeat(64);
    const wsConnections: Array<{ url: string; protocols: string | string[] | undefined }> = [];

    class StrictAppMockWs {
      readyState = 1;
      constructor(url: string, protocols?: string | string[]) {
        wsConnections.push({ url, protocols });
      }
      addEventListener() {}
      removeEventListener() {}
      close() {
        this.readyState = 3;
      }
    }

    const win = window as unknown as { __TAURI_INTERNALS__?: unknown };
    const previousTauri = win.__TAURI_INTERNALS__;
    win.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        if (cmd === "get_daemon_connection") {
          // Ensure resolution finishes after React StrictMode cleanup + remount cycle
          await new Promise((resolve) => setTimeout(resolve, 10));
          return { pid: 5051, host: "127.0.0.1", port: 49334, token };
        }
        return null;
      },
    };
    vi.stubGlobal("WebSocket", StrictAppMockWs);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { id: number; method: string };
        let result: unknown = {};
        if (body.method === "hardware.snapshot") result = makeEcoHardware();
        if (body.method === "projects.list") result = [];
        if (body.method === "ide.status") result = { state: "hibernated", url: null };
        if (body.method === "settings.get") {
          result = { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: false };
        }
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    try {
      const { unmount } = render(
        <StrictMode>
          <App initialLocale="en" />
        </StrictMode>,
      );
      await waitFor(() => {
        expect(wsConnections.length).toBeGreaterThanOrEqual(1);
      });
      const last = wsConnections.at(-1);
      expect(last?.url).toBe("ws://127.0.0.1:49334/ws");
      expect(last?.protocols).toEqual(["gaolda-rpc.v1", `gaolda-bearer.${token}`]);
      unmount();
    } finally {
      vi.unstubAllGlobals();
      if (previousTauri === undefined) {
        Reflect.deleteProperty(win, "__TAURI_INTERNALS__");
      } else {
        win.__TAURI_INTERNALS__ = previousTauri;
      }
    }
  });

  it("keeps all user-facing UI strings (es/en) free of leaked internal engine names or codenames", () => {
    const collectStrings = (node: unknown, prefix = ""): Array<{ path: string; value: string }> => {
      if (typeof node === "string") {
        return [{ path: prefix, value: node }];
      }
      if (node && typeof node === "object") {
        return Object.entries(node).flatMap(([k, v]) =>
          collectStrings(v, prefix ? `${prefix}.${k}` : k),
        );
      }
      return [];
    };

    const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
      { label: "DeepSeek Harness", regex: /deepseek[\s-]?harness/i },
      { label: "DSH", regex: /\bdsh\b/i },
      { label: "Cordis", regex: /\bcordis\b/i },
      { label: "Eclipse Theia / Theia", regex: /\btheia\b|\beclipse\s+theia\b/i },
      { label: "Monaco", regex: /\bmonaco\b/i },
      { label: "Ring 1/2/3", regex: /\bring\s+[123]\b/i },
      { label: "Internal P2 codename", regex: /\bp2\b/i },
      { label: "Internal package scope", regex: /@deepseek-ai\/|@gaolda\//i },
      { label: "Internal plugin IDs", regex: /deepseek-account|ui-brand-official|\botel\b/i },
      { label: "Feria / Fair mode tag", regex: /\(feria\)|\(fair\)/i },
    ];

    const violations: string[] = [];
    for (const locale of ["es", "en"] as const) {
      for (const entry of collectStrings(MESSAGES[locale], locale)) {
        for (const rule of forbiddenPatterns) {
          if (rule.regex.test(entry.value)) {
            violations.push(`${entry.path} matched ${rule.label}: "${entry.value}"`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("supports Milestone 3 UI flows: Worktrees + Promote-to-IDE pill, 5 CLIs, Trust/MCP/Skills/VSIX, and Cmd+K / Cmd+I Cursor overlay", async () => {
    const project = {
      id: "proj-m3",
      name: "demo-m3",
      path: "/tmp/demo-m3",
      createdAt: "2026-12-01T15:00:00.000Z",
      lastOpenedAt: null,
    };
    const hash = "a".repeat(64);
    let trusted = false;
    const worktrees: Array<Record<string, unknown>> = [];

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") return [project];
      if (method === "ide.status")
        return { state: "hibernated", url: null, workspacePath: null, pid: null };
      if (method === "agent.status")
        return {
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
          engine: "deepseek-harness",
        };
      if (method === "settings.get") {
        return { locale: "en", theme: "gaolda-dark", startupMode: "app", offlineMode: false };
      }
      if (method === "editorSettings.get") return {};
      if (method === "worktrees.list") return worktrees;
      if (method === "worktrees.create") {
        const entry = {
          id: "wt-1",
          projectId: project.id,
          taskId: String(params?.taskId ?? "fix"),
          branch: `gaolda/${String(params?.taskId ?? "fix")}`,
          baseBranch: "main",
          path: "/tmp/demo-m3/.gaolda/worktrees/fix",
          status: "active",
          promotedToIde: false,
          createdAt: "2026-12-01T15:00:00.000Z",
          updatedAt: "2026-12-01T15:00:00.000Z",
        };
        worktrees.push(entry);
        return entry;
      }
      if (method === "worktrees.promoteToIde") {
        return {
          worktree: { ...worktrees[0], promotedToIde: true },
          ideStatus: {
            state: "ready",
            url: "http://127.0.0.1:41999",
            workspacePath: "/tmp/demo-m3/.gaolda/worktrees/fix",
            pid: 9999,
            activeWorktreeId: "wt-1",
            activeWorktreeBranch: "gaolda/feat-ui",
          },
        };
      }
      if (method === "clis.discover") {
        return [
          {
            id: "claude",
            kind: "claude",
            displayName: "Claude Code",
            command: "claude",
            installed: true,
            resolvedPath: "/usr/bin/claude",
            supportsStructured: true,
            supportsResume: true,
            source: "builtin",
          },
          {
            id: "codex",
            kind: "codex",
            displayName: "Codex CLI",
            command: "codex",
            installed: false,
            resolvedPath: null,
            supportsStructured: true,
            supportsResume: true,
            source: "builtin",
          },
        ];
      }
      if (method === "clis.sessions") return [];
      if (method === "trust.status") {
        return {
          projectId: project.id,
          status: trusted ? "trusted" : "untrusted",
          currentHash: hash,
          approvedHash: trusted ? hash : null,
          approvedAt: trusted ? "2026-12-01T15:00:00.000Z" : null,
          artifacts: [{ path: ".mcp.json", kind: "mcp", sha256: hash }],
        };
      }
      if (method === "trust.grant") {
        trusted = true;
        return {
          projectId: project.id,
          status: "trusted",
          currentHash: hash,
          approvedHash: hash,
          approvedAt: "2026-12-01T15:00:00.000Z",
          artifacts: [{ path: ".mcp.json", kind: "mcp", sha256: hash }],
        };
      }
      if (method === "mcp.list") return [];
      if (method === "skills.list") return [];
      if (method === "extensions.listVsix") return [];
      if (method === "cursor.inlineEdit") {
        return {
          id: "ie-1",
          filePath: "src/app.ts",
          baseHash: hash,
          instruction: "Fix bug",
          startLine: 1,
          endLine: 1,
          hunks: [
            {
              id: "hunk-1",
              startLine: 1,
              endLine: 1,
              originalLines: ["const x = 1;"],
              proposedLines: ["const x = 2;"],
              status: "pending",
            },
          ],
          modelUsed: "qwen-3b",
          createdAt: "2026-12-01T15:00:00.000Z",
        };
      }
      if (method === "cursor.applyInlineEdit") {
        return { appliedCount: 1, newHash: hash, updatedContent: "const x = 2;" };
      }
      if (method === "cursor.composer") {
        return {
          id: "cmp-1",
          projectId: project.id,
          prompt: "Update @file:src/app.ts",
          summary: "Updated app.ts",
          contextItems: [
            {
              kind: "file",
              target: "src/app.ts",
              label: "@file:src/app.ts",
              content: "x",
              estimatedTokens: 10,
              truncated: false,
            },
          ],
          changes: [
            {
              filePath: "src/app.ts",
              baseHash: hash,
              action: "modify",
              proposedContent: "const x = 3;",
              diffPreview: "+const x = 3;",
              status: "pending",
            },
          ],
          modelUsed: "qwen-3b",
          createdAt: "2026-12-01T15:00:00.000Z",
        };
      }
      if (method === "cursor.applyComposerChange") {
        return { applied: true, newHash: hash };
      }
      return {};
    });

    render(
      <App
        client={{ call: call as never, onEvent: () => () => undefined }}
        initialLocale="en"
        initialMode="app"
      />,
    );

    // 1. Open Settings -> expand Advanced -> MCP, Skills & Extensions and grant Trust
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    fireEvent.click(screen.getByRole("button", { name: /Show advanced settings/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /MCP, Skills & Extensions/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /MCP, Skills & Extensions/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Trust Repository/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Trust Repository/i }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("trust.grant", { projectId: "proj-m3" }));

    // 2. Open Agents -> create worktree + see 5-CLI adapter + Promote to IDE -> TopBar pill appears
    fireEvent.click(screen.getByRole("button", { name: /^Agents$/i }));
    await waitFor(() => expect(screen.getByLabelText(/Worktree task ID/i)).toBeInTheDocument());
    expect(screen.getByText("Claude Code")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Worktree task ID/i), {
      target: { value: "feat-ui" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Worktree/i }));
    await waitFor(() => expect(screen.getByText("gaolda/feat-ui")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^Open in IDE$/i }));
    await waitFor(() =>
      expect(screen.getByTestId("active-worktree-pill")).toHaveTextContent("gaolda/feat-ui"),
    );

    // 3. Cmd+Alt+K opens Inline Edit modal, generates diff hunk & applies it
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true, altKey: true });
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Relative file path/i), {
      target: { value: "src/app.ts" },
    });
    fireEvent.change(screen.getByLabelText(/Edit instruction/i), {
      target: { value: "Fix bug" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Diff/i }));
    await waitFor(() => expect(screen.getByText(/const x = 2;/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Apply Accepted Hunks/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("cursor.applyInlineEdit", expect.anything()),
    );

    // 4. Switch to Composer tab (Cmd+Alt+I), run @context plan & apply file
    fireEvent.keyDown(window, { key: "i", code: "KeyI", metaKey: true, altKey: true });
    fireEvent.change(screen.getByLabelText(/Composer prompt/i), {
      target: { value: "Update @file:src/app.ts" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Plan/i }));
    await waitFor(() => expect(screen.getByText(/Updated app\.ts/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Apply File/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("cursor.applyComposerChange", expect.anything()),
    );
  });

  it("renders IDE workspace alongside docked right-side Agents panel with zero PID debug strip and toggles via Cmd+L", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [{ id: "proj-dock", name: "AetherStudio", path: "/tmp/aether", lastOpenedAt: null }];
      }
      if (method === "ide.status") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49210",
          workspacePath: "/tmp/aether",
          pid: 51860,
        };
      }
      if (method === "agent.status") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49220/?token=abc",
          workspacePath: "/tmp/aether",
          pid: 51941,
          engine: "deepseek-harness",
        };
      }
      if (method === "settings.get") {
        return { locale: "es", theme: "gaolda-dark", startupMode: "ide", offlineMode: false };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49210",
      );
      expect(screen.getByTitle(/Gaolda Agents/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49220/?token=abc",
      );
    });

    // Zero developer debug strip showing raw PID inside the IDE canvas
    expect(screen.queryByText(/PID 51860/i)).not.toBeInTheDocument();
    // Outer duplicate Activity Bar is hidden while IDE workspace is active
    expect(
      screen.queryByRole("complementary", { name: /Barra de actividad/i }),
    ).not.toBeInTheDocument();

    // Plain Cmd+L stays free for Theia Select Line and does NOT hide the docked panel
    fireEvent.keyDown(window, { key: "l", code: "KeyL", metaKey: true });
    expect(screen.getByLabelText(/Panel lateral de Gaolda Agents/i)).toBeInTheDocument();

    // Cmd+Alt+L hides and restores the docked right-hand Agents panel
    fireEvent.keyDown(window, { key: "l", code: "KeyL", metaKey: true, altKey: true });
    expect(screen.queryByLabelText(/Panel lateral de Gaolda Agents/i)).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "l", code: "KeyL", metaKey: true, altKey: true });
    expect(screen.getByLabelText(/Panel lateral de Gaolda Agents/i)).toBeInTheDocument();

    // Close Folder returns cleanly to Welcome screen with Workspaces list
    fireEvent.click(screen.getByRole("button", { name: /^Cerrar carpeta$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("ide.hibernate", {});
      expect(screen.getByText(/^Workspaces$/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /AetherStudio/i })).toBeInTheDocument();
    });
  });

  it("launches 4-step First-Run Onboarding Wizard when onboardingCompleted=false, imports from Antigravity, and persists completion", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
          onboardingCompleted: false,
        };
      }
      if (method === "settings.set") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
          onboardingCompleted: Boolean(params?.onboardingCompleted ?? false),
        };
      }
      if (method === "onboarding.discover") {
        return {
          editors: [
            {
              id: "antigravity",
              label: "Antigravity",
              detected: true,
              userConfigDir: "/mock/Antigravity/User",
              extensionsDir: "/mock/.antigravity/extensions",
              settingsCount: 6,
              keybindingsCount: 4,
              extensionsCount: 9,
              mcpServersCount: 2,
              skillsCount: 5,
            },
            {
              id: "vscode",
              label: "VS Code",
              detected: true,
              userConfigDir: "/mock/Code/User",
              extensionsDir: "/mock/.vscode/extensions",
              settingsCount: 3,
              keybindingsCount: 1,
              extensionsCount: 4,
              mcpServersCount: 0,
              skillsCount: 0,
            },
          ],
        };
      }
      if (method === "onboarding.import") {
        return {
          editorId: "antigravity",
          settingsImported: 6,
          keybindingsImported: 4,
          extensionsImported: 9,
          extensionsSkipped: 1,
          mcpServersImported: 2,
          skillsImported: 5,
          warnings: [],
        };
      }
      if (method === "providers.discover")
        return [{ provider: "ollama", reachable: true, models: [{ id: "qwen3" }] }];
      if (method === "clis.discover")
        return [{ id: "claude", displayName: "Claude Code", installed: true }];
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    // Wizard opens automatically on first run
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Asistente de bienvenida/i })).toBeInTheDocument(),
    );
    expect(screen.getByText(/Bienvenido a Gaolda IDE/i)).toBeInTheDocument();

    // Advance to Step 2 (Import)
    fireEvent.click(screen.getByRole("button", { name: /^Continuar$/i }));
    await waitFor(() => expect(screen.getByText("Antigravity")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^Importar seleccionados$/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("onboarding.import", {
        editorId: "antigravity",
        importSettings: true,
        importKeybindings: true,
        importExtensions: true,
        importMcpServers: true,
        importSkills: true,
      });
      expect(screen.getByText(/Importación completada:/i)).toBeInTheDocument();
    });

    // Advance to Step 3 (Hardware & Engines) -> sees Ollama & Claude Code
    fireEvent.click(screen.getByRole("button", { name: /^Continuar$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Ollama/i)).toBeInTheDocument();
      expect(screen.getByText(/Claude Code/i)).toBeInTheDocument();
    });

    // Advance to Step 4 -> Finish wizard and persist onboardingCompleted=true
    fireEvent.click(screen.getByRole("button", { name: /^Continuar$/i }));
    const enterBtn = screen.getAllByRole("button", { name: /^Entrar a Gaolda IDE$/i })[0];
    expect(enterBtn).toBeDefined();
    if (enterBtn) {
      fireEvent.click(enterBtn);
    }
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("settings.set", { onboardingCompleted: true });
      expect(
        screen.queryByRole("dialog", { name: /Asistente de bienvenida/i }),
      ).not.toBeInTheDocument();
    });
  });

  it("supports Milestone 4 Dual Spec Graph (Navigator <-> Executable DAG + dispatch) and Browser Preview On-Demand panels", async () => {
    let specMode: "navigator" | "dag" = "navigator";
    const nodes = [
      {
        id: "spec-schema",
        title: "Define Schema",
        filePath: ".gaolda/specs/spec-schema.md",
        dependsOn: [],
        status: "done",
        mode: "navigator",
        agentProfile: "architect",
        worktree: null as string | null,
        bodyPreview: "Schema spec",
        unblocked: true,
        inCycle: false,
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "spec-api",
        title: "Build API",
        filePath: ".gaolda/specs/spec-api.md",
        dependsOn: ["spec-schema"],
        status: "ready",
        mode: "navigator",
        agentProfile: "backend",
        worktree: null as string | null,
        bodyPreview: "API spec",
        unblocked: true,
        inCycle: false,
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ];
    let browserState: "stopped" | "running" = "stopped";

    const makeSnapshot = () => ({
      projectId: "proj-m4",
      repoPath: "/tmp/proj-m4",
      mode: specMode,
      nodes,
      edges: [{ from: "spec-schema", to: "spec-api", satisfied: true }],
      topologicalOrder: ["spec-schema", "spec-api"],
      cyclePaths: [],
      maxParallelWorkers: 1,
      activeWorkers: nodes.filter((n) => n.status === "running").length,
    });

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [{ id: "proj-m4", name: "proj-m4", path: "/tmp/proj-m4", lastOpenedAt: null }];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return { locale: "en", theme: "gaolda-dark", startupMode: "ide", offlineMode: false };
      }
      if (method === "specs.load") return makeSnapshot();
      if (method === "specs.setMode") {
        specMode = params?.mode === "dag" ? "dag" : "navigator";
        return makeSnapshot();
      }
      if (method === "specs.dispatchReady") {
        const second = nodes[1];
        if (second) {
          nodes[1] = { ...second, status: "running", worktree: "gaolda/spec-api" };
        }
        return {
          projectId: "proj-m4",
          dispatchedNodeIds: ["spec-api"],
          skippedReason: null,
          snapshot: makeSnapshot(),
        };
      }
      if (method === "browser.discover") {
        return [
          { id: "chrome", name: "Google Chrome", executablePath: "/mock/chrome", available: true },
        ];
      }
      if (method === "browser.status") {
        return {
          state: browserState,
          browserId: browserState === "running" ? "chrome" : null,
          browserName: browserState === "running" ? "Google Chrome" : null,
          executablePath: browserState === "running" ? "/mock/chrome" : null,
          pid: browserState === "running" ? 4242 : null,
          cdpPort: browserState === "running" ? 9222 : null,
          activeUrl: browserState === "running" ? "http://127.0.0.1:5173/" : null,
          pageTitle: null,
          detectedLocalPorts: [5173],
        };
      }
      if (method === "browser.detectPorts") return [5173];
      if (method === "browser.launch") {
        browserState = "running";
        return {
          state: "running",
          browserId: "chrome",
          browserName: "Google Chrome",
          executablePath: "/mock/chrome",
          pid: 4242,
          cdpPort: 9222,
          activeUrl: String(params?.url ?? "http://127.0.0.1:5173/"),
          pageTitle: null,
          detectedLocalPorts: [5173],
        };
      }
      if (method === "browser.console")
        return [{ timestamp: "2026-12-01T00:00:00.000Z", level: "info", text: "Preview ready" }];
      if (method === "browser.network") return [];
      if (method === "browser.domSnapshot") {
        return {
          url: "http://127.0.0.1:5173/",
          title: "Local App",
          elementCount: 24,
          headings: ["Hello"],
          textExcerpt: "Hello from Local App",
          capturedAt: "2026-12-01T00:00:00.000Z",
        };
      }
      if (method === "browser.stop") {
        browserState = "stopped";
        return {
          state: "stopped",
          browserId: null,
          browserName: null,
          executablePath: null,
          pid: null,
          cdpPort: null,
          activeUrl: null,
          pageTitle: null,
          detectedLocalPorts: [5173],
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialLocale="en" />);
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    fireEvent.click(screen.getByRole("button", { name: /Show advanced settings/i }));

    // 1. Spec Graph Dual
    fireEvent.click(screen.getByRole("button", { name: /Spec Graph \(DAG\)/i }));
    await waitFor(() => expect(screen.getAllByText("Build API").length).toBeGreaterThanOrEqual(2));

    fireEvent.click(screen.getByRole("button", { name: /^Executable DAG$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("specs.setMode", { projectId: "proj-m4", mode: "dag" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Dispatch Ready$/i }));
    await waitFor(() =>
      expect(screen.getByText(/Dispatched nodes: spec-api/i)).toBeInTheDocument(),
    );

    // 2. Browser Preview On-Demand
    fireEvent.click(screen.getByRole("button", { name: /^Browser Preview$/i }));
    await waitFor(() => expect(screen.getByText("Google Chrome")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^Launch Preview$/i }));
    await waitFor(() => expect(screen.getByText(/Preview ready/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^DOM$/i }));
    await waitFor(() => expect(screen.getByText(/Hello from Local App/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^Stop$/i }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("browser.stop", {}));
  });

  it("supports Milestone 5 multitask resizable IDE dock (Agents/Preview/Specs/Worktrees), SVG DAG canvas, smart Cmd+K file autocomplete, and persisted lastActiveProjectId", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") {
        return [
          { id: "proj-1", name: "Alpha", path: "/tmp/alpha", lastOpenedAt: null },
          { id: "proj-2", name: "Beta", path: "/tmp/beta", lastOpenedAt: null },
        ];
      }
      if (method === "settings.get") {
        return {
          locale: "en",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
          onboardingCompleted: true,
          lastActiveProjectId: "proj-2",
          workspaceClosed: false,
        };
      }
      if (method === "settings.set") return { ...params };
      if (method === "ide.status" || method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:4100/",
          workspacePath: "/tmp/beta",
          pid: 1234,
        };
      }
      if (method === "agent.status" || method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:4101/",
          workspacePath: "/tmp/beta",
          pid: 1235,
          engine: "deepseek-harness",
        };
      }
      if (method === "projects.listFiles") {
        return { projectId: "proj-2", files: ["src/index.ts", "src/api.ts"], truncated: false };
      }
      if (method === "models.activeStatus") {
        return {
          state: "ready",
          modelId: "qwen-coder",
          modelName: "Qwen2.5-Coder 3B",
          port: 8080,
          baseUrl: "http://127.0.0.1:8080",
          pid: 999,
          ctxSize: 4096,
          estimatedRamMb: 2100,
          tokensPerSec: 32,
          lastUsedAt: null,
        };
      }
      if (method === "specs.load") {
        return {
          projectId: "proj-2",
          repoPath: "/tmp/beta",
          mode: "navigator",
          nodes: [
            {
              id: "spec-a",
              title: "Core Auth",
              filePath: ".gaolda/specs/spec-a.md",
              dependsOn: [],
              status: "done",
              mode: "navigator",
              agentProfile: "architect",
              worktree: null as string | null,
              bodyPreview: "Auth",
              unblocked: true,
              inCycle: false,
              updatedAt: "2026-12-01T00:00:00.000Z",
            },
            {
              id: "spec-b",
              title: "Checkout API",
              filePath: ".gaolda/specs/spec-b.md",
              dependsOn: ["spec-a"],
              status: "ready",
              mode: "navigator",
              agentProfile: "backend",
              worktree: null as string | null,
              bodyPreview: "Checkout",
              unblocked: true,
              inCycle: false,
              updatedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
          edges: [{ from: "spec-a", to: "spec-b", satisfied: true }],
          topologicalOrder: ["spec-a", "spec-b"],
          cyclePaths: [],
          maxParallelWorkers: 1,
          activeWorkers: 0,
        };
      }
      if (method === "browser.discover") return [];
      if (method === "browser.status") {
        return {
          state: "stopped",
          browserId: null,
          browserName: null,
          executablePath: null,
          pid: null,
          cdpPort: null,
          activeUrl: null,
          pageTitle: null,
          detectedLocalPorts: [],
        };
      }
      if (method === "browser.detectPorts") return [];
      return {};
    });

    const client = { call, onEvent: () => () => {} };
    render(<App client={client} initialMode="ide" initialLocale="en" />);

    await waitFor(() => {
      const select = screen.getByLabelText("Active repository") as HTMLSelectElement;
      expect(select.value).toBe("proj-2");
    });

    const specsTab = await screen.findByRole("tab", { name: /Spec Graph/i });
    fireEvent.click(specsTab);

    await waitFor(() => {
      expect(screen.getByTestId("spec-dag-canvas")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Customize Layout$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Edit \/ Composer/i }));
    await waitFor(() => {
      expect(screen.getByTestId("cursor-active-model")).toHaveTextContent(/Qwen2\.5-Coder 3B/i);
    });
    expect(call).toHaveBeenCalledWith("projects.listFiles", {
      projectId: "proj-2",
      limit: 250,
    });
  });
});

describe("Desktop Auto-Updater & Settings UI", () => {
  const defaultEditorSettings = {
    "files.autoSave": "afterDelay" as const,
    "files.autoSaveDelay": 1000,
    "editor.fontFamily": "'JetBrains Mono', monospace",
    "editor.fontSize": 13,
    "editor.fontLigatures": true,
    "editor.tabSize": 2,
    "editor.insertSpaces": true,
    "editor.wordWrap": "on" as const,
    "editor.formatOnSave": true,
    "editor.minimap.enabled": true,
    "editor.lineNumbers": "on" as const,
    "editor.cursorStyle": "line" as const,
    "workbench.colorTheme": "Gaolda Dark" as const,
    "terminal.integrated.fontSize": 12,
    "terminal.integrated.cursorBlinking": true,
    "git.autofetch": false,
    "git.confirmSync": true,
  };

  function renderSettingsWithUpdater(opts: {
    offlineMode: boolean;
    updaterBridge: DesktopUpdaterBridge;
    autoCheckUpdates?: boolean;
    onAutoCheckUpdatesHandled?: () => void;
  }) {
    const client = {
      call: vi.fn(async () => ({})),
      onEvent: () => () => {},
    };
    return render(
      <SettingsView
        client={client}
        activeSection="about"
        onSelectSection={vi.fn()}
        onClose={vi.fn()}
        locale="en"
        theme="gaolda-dark"
        startupMode="ide"
        offlineMode={opts.offlineMode}
        editorSettings={defaultEditorSettings}
        ideStatus={{ state: "hibernated", url: null, workspacePath: null, pid: null }}
        agentStatus={{
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
          engine: "deepseek-harness",
        }}
        projects={[]}
        activeProjectId={null}
        onChangeLocale={vi.fn(async () => {})}
        onChangeTheme={vi.fn(async () => {})}
        onChangeStartupMode={vi.fn(async () => {})}
        onChangeOfflineMode={vi.fn(async () => {})}
        onChangeEditorSettings={vi.fn(async () => {})}
        onWakeAgent={vi.fn(async () => {})}
        onHibernateAgent={vi.fn(async () => {})}
        onHibernateIde={vi.fn(async () => {})}
        onRemoveProject={vi.fn(async () => {})}
        hardware={{
          ...makeEcoHardware(),
          gpuBackend: "metal",
          recommendedProfile: "eco",
          activeProfile: "eco",
        }}
        busy={false}
        errorMessage={null}
        onSelectProfile={vi.fn(async () => {})}
        onRefreshHardware={vi.fn(async () => {})}
        updaterBridge={opts.updaterBridge}
        {...(opts.autoCheckUpdates !== undefined
          ? { autoCheckUpdates: opts.autoCheckUpdates }
          : {})}
        {...(opts.onAutoCheckUpdatesHandled !== undefined
          ? { onAutoCheckUpdatesHandled: opts.onAutoCheckUpdatesHandled }
          : {})}
        messages={MESSAGES.en}
      />,
    );
  }

  it("shows desktop-only badge when updater bridge is unsupported", () => {
    const updaterBridge: DesktopUpdaterBridge = {
      isSupported: () => false,
      getVersion: vi.fn(async () => "0.1.0"),
      checkForUpdate: vi.fn(async () => null),
      installUpdate: vi.fn(async () => {}),
      relaunch: vi.fn(async () => {}),
    };

    renderSettingsWithUpdater({ offlineMode: false, updaterBridge });

    expect(screen.getByTestId("settings-updates-unsupported")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-updates-check-btn")).not.toBeInTheDocument();
  });

  it("fail-closes update check and install UI when offlineMode is active", async () => {
    const checkForUpdate = vi.fn(async () => null);
    const updaterBridge: DesktopUpdaterBridge = {
      isSupported: () => true,
      getVersion: vi.fn(async () => "0.1.0"),
      checkForUpdate,
      installUpdate: vi.fn(async () => {}),
      relaunch: vi.fn(async () => {}),
    };

    renderSettingsWithUpdater({ offlineMode: true, updaterBridge });

    await waitFor(() =>
      expect(screen.getByTestId("settings-updates-version")).toHaveTextContent("v0.1.0"),
    );
    expect(screen.getByTestId("settings-updates-offline-badge")).toBeInTheDocument();
    const checkBtn = screen.getByTestId("settings-updates-check-btn");
    expect(checkBtn).toBeDisabled();
    fireEvent.click(checkBtn);
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it("checks for updates, installs when found, and triggers desktop relaunch", async () => {
    const fakeUpdate: AvailableAppUpdate = {
      version: "0.2.0",
      currentVersion: "0.1.0",
      date: "2026-12-05T00:00:00Z",
      body: "ARM64 & Auto-Updater release",
      downloadAndInstall: vi.fn(async () => {}),
    };
    const checkForUpdate = vi
      .fn<DesktopUpdaterBridge["checkForUpdate"]>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(fakeUpdate);
    const installUpdate = vi.fn<DesktopUpdaterBridge["installUpdate"]>(async ({ onProgress }) => {
      onProgress?.({ event: "started", contentLength: 100 });
      onProgress?.({ event: "progress", downloadedBytes: 50, totalBytes: 100, percent: 50 });
      onProgress?.({ event: "finished" });
    });
    const relaunch = vi.fn(async () => {});

    renderSettingsWithUpdater({
      offlineMode: false,
      updaterBridge: {
        isSupported: () => true,
        getVersion: vi.fn(async () => "0.1.0"),
        checkForUpdate,
        installUpdate,
        relaunch,
      },
    });

    await waitFor(() =>
      expect(screen.getByTestId("settings-updates-version")).toHaveTextContent("v0.1.0"),
    );

    fireEvent.click(screen.getByTestId("settings-updates-check-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("settings-updates-uptodate")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId("settings-updates-check-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("settings-updates-available")).toHaveTextContent("v0.2.0"),
    );

    fireEvent.click(screen.getByTestId("settings-updates-install-btn"));
    await waitFor(() => expect(screen.getByTestId("settings-updates-ready")).toBeInTheDocument());
    expect(installUpdate).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("settings-updates-relaunch-btn"));
    await waitFor(() => expect(relaunch).toHaveBeenCalledTimes(1));
  });

  it("installDesktopUpdateSafely fail-closes offline and hibernates IDE/Agent/daemon before installing", async () => {
    const events: string[] = [];
    const client = {
      call: vi.fn(async (method: string) => {
        events.push(`rpc:${method}`);
        return {};
      }),
      onEvent: () => () => {},
    };
    const update: AvailableAppUpdate = {
      version: "0.2.0",
      currentVersion: "0.1.0",
      date: null,
      body: null,
      downloadAndInstall: vi.fn(async (cb) => {
        events.push("updater:downloadAndInstall");
        cb?.({ event: "started", contentLength: 200 });
        cb?.({ event: "progress", downloadedBytes: 100, totalBytes: 200, percent: 50 });
        cb?.({ event: "finished" });
      }),
    };

    await expect(checkForDesktopUpdate({ offlineMode: true })).rejects.toThrow(/offline/i);
    await expect(installDesktopUpdateSafely({ update, client, offlineMode: true })).rejects.toThrow(
      /offline/i,
    );
    expect(client.call).not.toHaveBeenCalled();

    const progressLog: number[] = [];
    await installDesktopUpdateSafely({
      update,
      client,
      offlineMode: false,
      onProgress: (p) => {
        if (p.event === "progress" && p.percent !== null) {
          progressLog.push(p.percent);
        }
      },
    });

    expect(events).toEqual([
      "rpc:ide.hibernate",
      "rpc:agent.hibernate",
      "rpc:daemon.shutdown",
      "updater:downloadAndInstall",
    ]);
    expect(progressLog).toEqual([50]);
  });

  it("renders About section metadata, auto-checks when triggered from menu, and classifies no-release & network errors cleanly", async () => {
    expect(
      classifyUpdaterError(new Error("Could not fetch a valid release JSON from the remote")),
    ).toBe("noReleasePublished");
    expect(
      classifyUpdaterError(
        new Error(
          "error sending request for url (https://github.com/jjho05/gaolda-ide/releases/latest/download/latest.json)",
        ),
      ),
    ).toBe("networkError");
    expect(classifyUpdaterError(new Error("Offline Mode active"))).toBe("offline");

    const checkForUpdate = vi
      .fn<DesktopUpdaterBridge["checkForUpdate"]>()
      .mockRejectedValueOnce(new Error("Could not fetch a valid release JSON from the remote"))
      .mockRejectedValueOnce(
        new Error(
          "error sending request for url (https://github.com/jjho05/gaolda-ide/releases/latest/download/latest.json)",
        ),
      );
    const onAutoCheckUpdatesHandled = vi.fn();

    renderSettingsWithUpdater({
      offlineMode: false,
      autoCheckUpdates: true,
      onAutoCheckUpdatesHandled,
      updaterBridge: {
        isSupported: () => true,
        getVersion: vi.fn(async () => "0.1.0"),
        checkForUpdate,
        installUpdate: vi.fn(async () => {}),
        relaunch: vi.fn(async () => {}),
      },
    });

    expect(screen.getByTestId("settings-about-panel")).toBeInTheDocument();
    expect(screen.getByTestId("settings-about-version")).toHaveTextContent("v0.1.0");
    expect(screen.getByText("MIT / Apache-2.0")).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByTestId("settings-updates-no-release")).toHaveTextContent(/latest\.json/i),
    );
    expect(onAutoCheckUpdatesHandled).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("settings-updates-check-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("settings-updates-error")).toHaveTextContent(
        /Could not reach GitHub Releases/i,
      ),
    );
  });

  it("Sprint 2: preserves live Theia iframe across Settings & 3-way mode switches (Zero-Unmount), supports Solo IDE with 0 agent.ensure calls, Command Palette, real hibernation, and Theia/DSH postMessage bridge", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") {
        return [{ id: "proj-z", name: "ZeroUnmount", path: "/tmp/zero", lastOpenedAt: null }];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "agent.status") {
        return {
          state: "hibernated",
          url: null,
          workspacePath: null,
          pid: null,
          engine: "deepseek-harness",
        };
      }
      if (method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49901",
          workspacePath: "/tmp/zero",
          pid: 9901,
        };
      }
      if (method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49902",
          workspacePath: "/tmp/zero",
          pid: 9902,
          engine: "deepseek-harness",
        };
      }
      if (method === "ide.hibernate") {
        return { state: "hibernated", url: null, workspacePath: null, pid: null };
      }
      if (method === "settings.get") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide-only",
          offlineMode: false,
          onboardingCompleted: true,
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    // Starts in Solo IDE -> boots IDE once, NEVER calls agent.ensure, hides Agent Dock
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49901",
      ),
    );
    expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "proj-z" });
    expect(call).not.toHaveBeenCalledWith("agent.ensure", expect.anything());
    expect(screen.queryByLabelText(/Panel lateral de Gaolda Agents/i)).not.toBeInTheDocument();

    const theiaIframeNode = screen.getByTitle(/Gaolda IDE Workspace/i);

    // Open Settings and close Settings -> EXACT same iframe DOM node (Zero-Unmount, 0 extra ide.ensure)
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /^General$/i })).toBeInTheDocument(),
    );
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: /^General$/i })).not.toBeInTheDocument(),
    );
    expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBe(theiaIframeNode);
    expect(call.mock.calls.filter(([m]) => m === "ide.ensure")).toHaveLength(1);

    // Switch Solo IDE -> IDE + Agents via Command Palette (Cmd+Shift+P) -> preserves Theia iframe & wakes Agents dock
    fireEvent.keyDown(window, { key: "p", metaKey: true, shiftKey: true });
    const paletteDialog = await screen.findByRole("dialog", {
      name: /Paleta de comandos de Gaolda/i,
    });
    const paletteInput = within(paletteDialog).getByRole("searchbox");
    fireEvent.change(paletteInput, { target: { value: "IDE + Agents" } });
    fireEvent.keyDown(paletteInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /^IDE \+ Agents$/i })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(call).toHaveBeenCalledWith("agent.ensure", { projectId: "proj-z" });
    });
    expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBe(theiaIframeNode);

    // Theia origin postMessage shortcut opens Command Palette
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "http://127.0.0.1:49901",
        data: { type: "gaolda:shortcut", action: "command-palette" },
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: /Paleta de comandos de Gaolda/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.keyDown(
      within(screen.getByRole("dialog", { name: /Paleta de comandos de Gaolda/i })).getByRole(
        "searchbox",
      ),
      { key: "Escape" },
    );

    // Real hibernation from Settings -> Performance does NOT auto-wake when closing Settings
    fireEvent.click(screen.getByRole("button", { name: /IDE: Listo/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Hibernar IDE$/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Hibernar IDE$/i }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("ide.hibernate", {}));
    fireEvent.click(screen.getByRole("button", { name: /Cerrar ajustes/i }));
    await waitFor(() => expect(screen.getByText(/Editor IDE hibernado/i)).toBeInTheDocument());
    expect(call.mock.calls.filter(([m]) => m === "ide.ensure")).toHaveLength(1);
  });

  it("Sprint 2: renders Zero-Ollama 1-Click Local AI Setup in Onboarding Step 2 and chains runtime -> download -> load", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "settings.get") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
          onboardingCompleted: false,
        };
      }
      if (method === "settings.set") return { ...params };
      if (method === "onboarding.discover") return { editors: [] };
      if (method === "providers.discover") return [];
      if (method === "clis.discover") return [];
      if (method === "models.list") return [];
      if (method === "providers.list") return [];
      if (method === "models.runtimeStatus") {
        return {
          installed: false,
          binaryPath: null,
          backend: "metal",
          version: null,
          sha256: null,
        };
      }
      if (method === "models.runtimeCatalog") {
        return [
          {
            id: "llama-macos-arm64",
            label: "macOS Apple Silicon (Metal)",
            backend: "metal",
            version: "b13024",
            fileName: "llama-b13024-bin-macos-arm64.tar.gz",
            downloadUrl:
              "https://github.com/ggml-org/llama.cpp/releases/download/b13024/test.tar.gz",
            sha256: "275b536fe986487c7f69520e4f1e7296069da98a462576ff74ea340c4ab42ad1",
            recommended: true,
          },
        ];
      }
      if (method === "models.catalog") {
        return [
          {
            id: "qwen2.5-coder-1.5b",
            name: "Qwen 2.5 Coder 1.5B",
            description: "Fast Eco coding model",
            repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
            fileName: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            quantization: "Q4_K_M",
            sizeBytes: 1_100_000_000,
            sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            parameterLabel: "1.5B",
            downloadUrl: "https://huggingface.co/test.gguf",
            minProfile: "eco",
            defaultCtx: 8192,
            supportsFim: false,
          },
        ];
      }
      if (method === "models.installRuntime") {
        return {
          installed: true,
          binaryPath: "/tmp/llama-server",
          backend: "metal",
          version: "b13024",
          sha256: "275b536fe986487c7f69520e4f1e7296069da98a462576ff74ea340c4ab42ad1",
        };
      }
      if (method === "models.download") {
        return { id: "qwen2.5-coder-1.5b" };
      }
      if (method === "models.load") {
        return { state: "ready", modelId: "qwen2.5-coder-1.5b" };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /Asistente de bienvenida/i })).toBeInTheDocument(),
    );
    // Navigate to Step 3 (System / Hardware)
    fireEvent.click(screen.getByRole("button", { name: /^Continuar$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continuar$/i }));

    const zeroConfigCard = await screen.findByTestId("onboarding-zero-config-card");
    expect(zeroConfigCard).toHaveTextContent(/Qwen 2\.5 Coder 1\.5B/i);

    fireEvent.click(
      within(zeroConfigCard).getByRole("button", { name: /Instalar IA local recomendada/i }),
    );

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        "models.installRuntime",
        expect.objectContaining({
          expectedSha256: "275b536fe986487c7f69520e4f1e7296069da98a462576ff74ea340c4ab42ad1",
        }),
      );
      expect(call).toHaveBeenCalledWith(
        "models.download",
        expect.objectContaining({ catalogId: "qwen2.5-coder-1.5b" }),
      );
      expect(call).toHaveBeenCalledWith("models.load", { id: "qwen2.5-coder-1.5b" });
      expect(screen.getByText(/Tu modelo local ya está instalado/i)).toBeInTheDocument();
    });
  });

  it("Sprint 3: renders Context Meter pill, MultiTerminalDeck with auto-detected CLIs, worktree isolation, 2x2 split, Shared Bus, and MCP args/envKeys form", async () => {
    const project = {
      id: "proj-deck",
      name: "deck-repo",
      path: "/tmp/deck-repo",
      createdAt: "2026-12-06T12:00:00.000Z",
    };
    const sessions: Array<Record<string, unknown>> = [];
    const worktrees: Array<Record<string, unknown>> = [];
    const busMessages: Array<Record<string, unknown>> = [];

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [project];
      if (method === "ide.status" || method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49911",
          workspacePath: project.path,
          pid: 7001,
        };
      }
      if (method === "agent.status" || method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49912",
          workspacePath: project.path,
          pid: 7002,
          engine: "deepseek-harness",
        };
      }
      if (method === "models.activeStatus") {
        return {
          state: "ready",
          modelId: "qwen-7b",
          modelName: "Qwen 7B",
          port: 49920,
          baseUrl: "http://127.0.0.1:49920",
          pid: 7003,
          ctxSize: 8192,
          estimatedRamMb: 4800,
          tokensPerSec: 32,
          lastUsedAt: "2026-12-06T12:00:00.000Z",
        };
      }
      if (method === "settings.get") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
          onboardingCompleted: true,
        };
      }
      if (method === "settings.set") return { ...params };
      if (method === "clis.discover") {
        return [
          {
            id: "shell",
            kind: "shell",
            displayName: "Terminal",
            command: "/bin/zsh",
            installed: true,
            resolvedPath: "/bin/zsh",
            source: "builtin",
          },
          {
            id: "opencode",
            kind: "opencode",
            displayName: "OpenCode",
            command: "opencode",
            installed: true,
            resolvedPath: "/usr/local/bin/opencode",
            source: "builtin",
          },
          {
            id: "agy",
            kind: "agy",
            displayName: "Antigravity CLI",
            command: "agy",
            installed: true,
            resolvedPath: "/usr/local/bin/agy",
            source: "builtin",
          },
        ];
      }
      if (method === "clis.sessions") return [...sessions];
      if (method === "worktrees.list") return [...worktrees];
      if (method === "bus.list") return [...busMessages];
      if (method === "worktrees.create") {
        const wt = {
          id: `wt-${worktrees.length + 1}`,
          projectId: project.id,
          taskId: String(params?.taskId ?? "task"),
          branch: `gaolda/${String(params?.taskId ?? "task")}`,
          baseBranch: "main",
          path: `/tmp/deck-repo/.gaolda/worktrees/${String(params?.taskId ?? "task")}`,
          status: "active",
          promotedToIde: false,
          createdAt: "2026-12-06T12:00:00.000Z",
        };
        worktrees.push(wt);
        return wt;
      }
      if (method === "clis.start") {
        const sess = {
          id: `sess-${sessions.length + 1}`,
          projectId: project.id,
          worktreeId: params?.worktreeId ?? null,
          cliId: String(params?.cliId ?? "shell"),
          mode: "pty",
          status: "running",
          cwd: project.path,
          pid: 8000 + sessions.length,
          resumeToken: null,
          startedAt: "2026-12-06T12:00:00.000Z",
          finishedAt: null,
        };
        sessions.push(sess);
        return sess;
      }
      if (method === "clis.logs") {
        return { session: sessions[0] ?? null, turns: [], rawLog: "PTY_READY\n" };
      }
      if (method === "bus.publish") {
        const msg = {
          id: `bus-${busMessages.length + 1}`,
          projectId: project.id,
          sender: String(params?.sender ?? "user"),
          topic: String(params?.topic ?? "coordination.note"),
          worktreeId: null,
          payload: params?.payload ?? {},
          createdAt: "2026-12-06T12:00:00.000Z",
        };
        busMessages.push(msg);
        return msg;
      }
      if (method === "trust.status") {
        return {
          projectId: project.id,
          repoPath: project.path,
          status: "trusted",
          currentHash: "h1",
          approvedHash: "h1",
          approvedAt: "2026-12-06T12:00:00.000Z",
          artifacts: [],
        };
      }
      if (method === "extensions.listVsix") return [];
      if (method === "mcp.list") return [];
      if (method === "skills.list") return [];
      if (method === "mcp.save") return { id: "mcp-1", ...params };
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    // Context Meter pill displays live ctx size + Auto-compact in Agents dock header
    const ctxPill = await screen.findByTestId("context-meter-pill");
    expect(ctxPill).toHaveTextContent(/Ctx 8K · Auto-compact/i);

    // Switch right dock rail to Multi-Terminal & Multi-CLI Deck
    fireEvent.click(screen.getByRole("tab", { name: /Terminales \/ CLIs/i }));
    const deck = await screen.findByTestId("multi-terminal-deck");
    expect(within(deck).getByRole("button", { name: /\+ OpenCode/i })).toBeInTheDocument();
    expect(within(deck).getByRole("button", { name: /\+ Antigravity CLI/i })).toBeInTheDocument();

    // Enable 1-click isolated worktree toggle and launch OpenCode
    fireEvent.click(within(deck).getByLabelText(/Rama aislada/i));
    fireEvent.click(within(deck).getByRole("button", { name: /\+ OpenCode/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        "worktrees.create",
        expect.objectContaining({ projectId: project.id }),
      );
      expect(call).toHaveBeenCalledWith(
        "clis.start",
        expect.objectContaining({
          projectId: project.id,
          cliId: "opencode",
          worktreeId: "wt-1",
          mode: "pty",
        }),
      );
    });

    // Switch layout to 2x2 and publish to Shared Bus drawer
    fireEvent.click(within(deck).getByRole("button", { name: "2x2" }));
    expect(within(deck).getByRole("button", { name: "2x2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(deck).getByRole("button", { name: /Bus compartido/i }));
    const busDrawer = await screen.findByTestId("shared-bus-drawer");
    fireEvent.change(within(busDrawer).getByRole("textbox"), {
      target: { value: "Sincronizar migración DB" },
    });
    fireEvent.click(within(busDrawer).getByRole("button", { name: /Publicar/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        "bus.publish",
        expect.objectContaining({
          projectId: project.id,
          topic: "coordination.note",
          payload: { message: "Sincronizar migración DB" },
        }),
      );
      expect(busDrawer).toHaveTextContent(/Sincronizar migración DB/i);
    });

    // Open Settings -> Trust, MCP & Skills and verify args + envKeys inputs wire to mcp.save
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /avanzad/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /avanzad/i }));
    fireEvent.click(await screen.findByRole("button", { name: /MCP, Skills y Extensiones/i }));

    const nameInput = await screen.findByLabelText(/Nombre del servidor MCP/i);
    fireEvent.change(nameInput, { target: { value: "pg-mcp" } });
    fireEvent.change(screen.getByLabelText(/Comando o URL MCP/i), { target: { value: "npx" } });
    fireEvent.change(screen.getByLabelText(/Argumentos MCP/i), {
      target: { value: "-y @modelcontextprotocol/server-postgres" },
    });
    fireEvent.change(screen.getByLabelText(/Variables de entorno/i), {
      target: { value: "DATABASE_URL, PGSSLMODE" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Agregar MCP/i }));

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        "mcp.save",
        expect.objectContaining({
          name: "pg-mcp",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-postgres"],
          envKeys: ["DATABASE_URL", "PGSSLMODE"],
        }),
      );
    });
  });

  it("Sprint 4: pre-fills CursorOverlay from editor context bridge, supports Cancel & Apply All, allows clearing numeric settings, and shows Settings empty search state", async () => {
    const project = {
      id: "proj-s4",
      name: "s4-repo",
      path: "/tmp/s4-repo",
      createdAt: "2026-12-06T12:00:00.000Z",
    };
    let resolvePendingInline!: (val: unknown) => void;

    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [project];
      if (method === "ide.status" || method === "ide.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49921",
          workspacePath: project.path,
          pid: 7101,
        };
      }
      if (method === "agent.status" || method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49922",
          workspacePath: project.path,
          pid: 7102,
          engine: "deepseek-harness",
        };
      }
      if (method === "settings.get") {
        return {
          locale: "es",
          theme: "gaolda-dark",
          startupMode: "ide",
          offlineMode: false,
          onboardingCompleted: true,
        };
      }
      if (method === "editorSettings.get") {
        return { "editor.fontSize": 13, "files.autoSaveDelay": 1000 };
      }
      if (method === "editorSettings.set") {
        return { "editor.fontSize": 13, "files.autoSaveDelay": 1000, ...params };
      }
      if (method === "projects.listFiles") {
        return { projectId: project.id, files: ["src/a.ts", "src/b.ts"], truncated: false };
      }
      if (method === "cursor.getEditorContext") {
        return {
          filePath: "src/b.ts",
          startLine: 12,
          endLine: 28,
          selectedText: "export const x = 1;",
          updatedAt: "2026-12-06T12:00:00.000Z",
        };
      }
      if (method === "cursor.inlineEdit") {
        return new Promise((resolve) => {
          resolvePendingInline = resolve;
        });
      }
      if (method === "cursor.composer") {
        return {
          id: "cmp-1",
          projectId: project.id,
          prompt: String(params?.prompt ?? ""),
          summary: "Update 2 files",
          contextItems: [],
          changes: [
            {
              filePath: "src/a.ts",
              baseHash: "h1",
              action: "modify",
              proposedContent: "export const a = 2;\n",
              diffPreview: "@@ -1,1 +1,1 @@\n-a=1\n+a=2",
              status: "pending",
            },
            {
              filePath: "src/b.ts",
              baseHash: "h2",
              action: "modify",
              proposedContent: "export const b = 2;\n",
              diffPreview: "@@ -1,1 +1,1 @@\n-b=1\n+b=2",
              status: "pending",
            },
          ],
          modelUsed: "mock",
          createdAt: "2026-12-06T12:00:00.000Z",
        };
      }
      if (method === "cursor.applyComposerChange") {
        return { applied: true, newHash: "h-new" };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);

    await waitFor(() => expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBeInTheDocument());

    // Open CursorOverlay (Cmd+Alt+K) -> auto-prefilled from cursor.getEditorContext!
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true, altKey: true });
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(within(dialog).getByLabelText(/Ruta relativa del archivo/i)).toHaveValue("src/b.ts");
      expect(within(dialog).getByLabelText(/Línea inicio/i)).toHaveValue(12);
      expect(within(dialog).getByLabelText(/Línea fin/i)).toHaveValue(28);
    });

    // Start Inline Edit and click Cancel before resolution -> unlocks UI cleanly
    fireEvent.change(within(dialog).getByLabelText(/Instrucción de edición/i), {
      target: { value: "Refactor" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Generar diff/i }));
    const cancelBtn = await within(dialog).findByRole("button", { name: /^Cancelar$/i });
    fireEvent.click(cancelBtn);
    resolvePendingInline({
      id: "ie-stale",
      filePath: "src/b.ts",
      baseHash: "h",
      instruction: "Refactor",
      startLine: 12,
      endLine: 28,
      hunks: [],
      modelUsed: "mock",
      createdAt: "2026-12-06T12:00:00.000Z",
    });

    // Switch to Composer -> Run -> Apply All applies both files sequentially
    fireEvent.click(within(dialog).getByRole("tab", { name: /Composer/i }));
    fireEvent.change(within(dialog).getByLabelText(/Instrucción de Composer/i), {
      target: { value: "Update @file:src/a.ts and @file:src/b.ts" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Generar plan/i }));
    const applyAllBtn = await within(dialog).findByRole("button", {
      name: /Aplicar bloques aceptados/i,
    });
    fireEvent.click(applyAllBtn);
    await waitFor(() => {
      expect(call.mock.calls.filter(([m]) => m === "cursor.applyComposerChange")).toHaveLength(2);
    });

    // Escape closes CursorOverlay
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // Settings numeric input clearing + searchNoResults empty state
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() => expect(screen.getByPlaceholderText(/Buscar ajustes/i)).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Buscar ajustes/i);
    fireEvent.change(searchInput, { target: { value: "zzzz_nonexistent_setting_xyz" } });
    expect(await screen.findByTestId("settings-search-empty")).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /avanzad/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Editor de texto/i }));
    const fontSizeInput = (await screen.findByLabelText(/Font Size/i)) as HTMLInputElement;
    // User can clear the numeric field completely while typing a new value
    fireEvent.change(fontSizeInput, { target: { value: "" } });
    expect(fontSizeInput.value).toBe("");
    fireEvent.change(fontSizeInput, { target: { value: "16" } });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("editorSettings.set", { "editor.fontSize": 16 }),
    );
  });

  it("grants clipboard permissions to Agents/IDE iframes, forwards gaolda:clipboard-write messages, and relays Ctrl+S save", async () => {
    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") {
        return [{ id: "abc1234567890def", name: "demo", path: "/tmp/demo", lastOpenedAt: null }];
      }
      if (method === "ide.status") return { state: "ready", url: "http://127.0.0.1:49200" };
      if (method === "ide.ensure") return { state: "ready", url: "http://127.0.0.1:49200" };
      if (method === "agent.status") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49888/?gaolda_embed=testsecret",
          workspacePath: "/tmp/demo",
          pid: 6200,
          engine: "deepseek-harness",
        };
      }
      if (method === "agent.ensure") {
        return {
          state: "ready",
          url: "http://127.0.0.1:49888/?gaolda_embed=testsecret",
          workspacePath: "/tmp/demo",
          pid: 6200,
          engine: "deepseek-harness",
        };
      }
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} initialMode="ide" initialLocale="es" />);

    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "allow",
        "clipboard-read; clipboard-write",
      );
      expect(screen.getByTitle(/^Gaolda Agents$/i)).toHaveAttribute(
        "allow",
        "clipboard-read; clipboard-write",
      );
    });

    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "http://127.0.0.1:49888",
        data: { type: "gaolda:clipboard-write", text: 'print("Hola G4bZ")' },
      }),
    );
    expect(writeTextMock).toHaveBeenCalledWith('print("Hola G4bZ")');

    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "http://evil.example",
        data: { type: "gaolda:clipboard-write", text: "blocked" },
      }),
    );
    expect(writeTextMock).toHaveBeenCalledTimes(1);

    const ideFrame = screen.getByTitle(/Gaolda IDE Workspace/i) as HTMLIFrameElement;
    const postMsgSpy = vi.fn();
    Object.defineProperty(ideFrame, "contentWindow", {
      configurable: true,
      value: { postMessage: postMsgSpy },
    });
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(postMsgSpy).toHaveBeenCalledWith(
      { type: "gaolda:theia-command", commandId: "core.save" },
      "http://127.0.0.1:49200",
    );
  });
});
