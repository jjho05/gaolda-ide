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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("/tmp/demo")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }),
    );

    expect(screen.getByText(/Hydrating Eclipse Theia for demo/i)).toBeInTheDocument();
    expect(screen.queryByText(/Eclipse Theia Hibernated/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Wake IDE/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Hibernate IDE/i })).toBeDisabled();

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
    expect(screen.getByRole("button", { name: /Hibernate IDE/i })).toBeEnabled();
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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("/tmp/alpha")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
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
    // Must not show alpha's stale iframe while beta is booting
    expect(screen.queryByTitle(/Gaolda IDE Workspace/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Hydrating Eclipse Theia for beta/i)).toBeInTheDocument();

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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("/tmp/alpha")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49301",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Hibernate IDE/i }));
    await waitFor(() => expect(screen.getByText(/Eclipse Theia Hibernated/i)).toBeInTheDocument());

    // Switch to beta and let it boot
    fireEvent.change(screen.getByLabelText(/Active repository/i), {
      target: { value: "2222222222222222" },
    });
    await waitFor(() =>
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49400",
      ),
    );

    // Switch back to alpha: must NOT show stale "Eclipse Theia Hibernated" for alpha while beta was active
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
    expect(screen.queryByText(/Eclipse Theia Hibernated/i)).not.toBeInTheDocument();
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
      />,
    );
    await waitFor(() => expect(screen.getByText("/tmp/alpha")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() => expect(screen.getByText(/IDE Host Failed to Start/i)).toBeInTheDocument());

    // Retry Boot enters hydrating state and disables Hibernate IDE while in-flight
    fireEvent.click(screen.getByRole("button", { name: /Retry Boot/i }));
    await waitFor(() =>
      expect(screen.getByText(/Hydrating Eclipse Theia for alpha/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /Hibernate IDE/i })).toBeDisabled();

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

    // Clicking Hibernate IDE disables button while in-flight
    fireEvent.click(screen.getByRole("button", { name: /Hibernate IDE/i }));
    expect(screen.getByRole("button", { name: /Hibernate IDE/i })).toBeDisabled();

    await act(async () => {
      resolveHibernate({ state: "hibernated", url: null, workspacePath: null, pid: null });
    });
    await waitFor(() => expect(screen.getByText(/Eclipse Theia Hibernated/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Wake IDE/i })).toBeEnabled();

    // Non-hibernated status event clears hibernatedForProjectId and mounts iframe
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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("C:/Users/José/Proyecto")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() => {
      expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toHaveAttribute(
        "src",
        "http://127.0.0.1:49701",
      );
    });
    expect(screen.queryByText(/Hydrating Eclipse Theia/i)).not.toBeInTheDocument();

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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("/tmp/demo")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() => expect(screen.getByTitle(/Gaolda IDE Workspace/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Hibernate IDE/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Failed to terminate Theia host \(EPERM\)/i,
      );
    });
    expect(screen.queryByText(/Eclipse Theia Hibernated/i)).not.toBeInTheDocument();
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

    const { unmount } = render(<App client={{ call: callManualFail, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText(/Eco · 8 GB/i)).toBeInTheDocument());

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
      />,
    );
    await waitFor(() => expect(screen.getByText(/Eco · 8 GB/i)).toBeInTheDocument());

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

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText("/tmp/demo")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }),
    );

    // Switch back to Agents mid-boot: must show "Booting", not stale "Hibernated"
    fireEvent.click(screen.getByRole("tab", { name: /^Agents$/i }));
    expect(screen.getByText("Booting")).toBeInTheDocument();
    expect(screen.queryByText("Hibernated")).not.toBeInTheDocument();

    // Hibernate while slow ide.ensure is still pending
    fireEvent.click(screen.getByRole("button", { name: /Hibernate IDE/i }));
    await waitFor(() => expect(screen.getByText("Hibernated")).toBeInTheDocument());

    // Now stale ide.ensure resolves out-of-order with "ready": must NOT overwrite "Hibernated"
    await act(async () => {
      resolveSlowEnsure({
        state: "ready",
        url: "http://127.0.0.1:49888",
        workspacePath: "/tmp/demo",
        pid: 9888,
      });
    });

    expect(screen.getByText("Hibernated")).toBeInTheDocument();
    expect(screen.queryByText("Ready")).not.toBeInTheDocument();
  });
});
