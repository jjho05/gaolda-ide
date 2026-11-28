import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import type { DaemonEvent } from "../src/services/daemonClient.js";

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

describe("Gaolda Dual-Mode Shell", () => {
  it("starts in Modo App without booting Theia, and triggers ide.ensure only when switching to IDE", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") {
        return {
          totalRamMb: 8192,
          freeRamMb: 4200,
          cpuCores: 8,
          gpuBackend: "metal",
          recommendedProfile: "eco",
          activeProfile: "eco",
          ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
        };
      }
      if (method === "projects.list") {
        return [
          {
            id: "abc1234567890def",
            name: "demo",
            path: "/tmp/demo",
            addedAt: "2026-11-27T00:00:00Z",
          },
        ];
      }
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "ide.ensure") return { state: "ready", url: "http://127.0.0.1:49200" };
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText(/Eco · 8 GB/i)).toBeTruthy());
    expect(call).not.toHaveBeenCalledWith("ide.ensure", expect.anything());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }),
    );
    await waitFor(() => {
      const iframe = screen.getByTitle(/Gaolda IDE Workspace/i);
      expect(iframe).toHaveAttribute("src", "http://127.0.0.1:49200");
    });
  });

  it("registers repositories via native folder picker and inline path entry, and removes repositories", async () => {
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
      <App client={{ call, onEvent: () => () => {} }} pickFolder={pickFolder} />,
    );

    await waitFor(() => expect(screen.getByText("/tmp/demo")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Repository/i }));
    await waitFor(() => {
      expect(pickFolder).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("projects.register", { path: "/tmp/native-repo" });
      expect(screen.getByText("/tmp/native-repo")).toBeInTheDocument();
    });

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

    // Browser / fallback mode without native pickFolder opens inline path-entry form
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

    render(<App client={{ call: callManual, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText(/Eco · 8 GB/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Repository/i }));
    const pathInput = screen.getByLabelText(/Repository path/i);
    fireEvent.change(pathInput, { target: { value: "/tmp/manual-repo" } });
    fireEvent.click(screen.getByRole("button", { name: /^Register$/i }));

    await waitFor(() => {
      expect(callManual).toHaveBeenCalledWith("projects.register", { path: "/tmp/manual-repo" });
      expect(screen.getByText("/tmp/manual-repo")).toBeInTheDocument();
    });
  });

  it("displays Hardware Profiler in Model Hub and switches profiles via hardware.setProfile", async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "hardware.snapshot") return makeEcoHardware(16384);
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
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
    await waitFor(() => expect(screen.getByText(/Eco · 16 GB/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^Model Hub$/i }));
    await waitFor(() => expect(screen.getByText(/Hardware Profiler/i)).toBeInTheDocument());
    expect(screen.getByText(/metal/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Use Balanced/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("hardware.setProfile", { profile: "balanced" });
      expect(screen.getByText(/Balanced · 16 GB/i)).toBeInTheDocument();
    });
  });

  it("hibernates running IDE via ide.hibernate, unmounts iframe, and reacts to ide.status events", async () => {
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
      />,
    );

    await waitFor(() => expect(screen.getByText("/tmp/demo")).toBeInTheDocument());

    // Open in IDE from Modo App card
    fireEvent.click(screen.getByRole("button", { name: /Open in IDE/i }));
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" });
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBeInTheDocument();
    });

    // Click Hibernate IDE inside IDE view
    fireEvent.click(screen.getByRole("button", { name: /Hibernate IDE/i }));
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
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Hibernate IDE/i })).toBeInTheDocument(),
    );
  });

  it("toggles between gaolda-dark and gaolda-light themes", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") return makeEcoHardware();
      if (method === "projects.list") return [];
      if (method === "ide.status") return { state: "hibernated", url: null };
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText(/Eco · 8 GB/i)).toBeInTheDocument());
    expect(document.documentElement.dataset.theme).toBe("gaolda-dark");

    fireEvent.click(screen.getByRole("button", { name: /Switch theme/i }));
    expect(document.documentElement.dataset.theme).toBe("gaolda-light");

    fireEvent.click(screen.getByRole("button", { name: /Switch theme/i }));
    expect(document.documentElement.dataset.theme).toBe("gaolda-dark");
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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("/tmp/alpha")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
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
});
