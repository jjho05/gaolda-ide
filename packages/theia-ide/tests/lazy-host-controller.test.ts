import { IdeHostStatusSchema } from "@gaolda/contracts";
import { describe, expect, it, vi } from "vitest";
import { type IdeHostProcess, LazyIdeHostController } from "../src/lazy-host-controller.js";

describe("LazyIdeHostController (Review Focus #4)", () => {
  it("deduplicates concurrent ensureRunning calls and cleans up child if hibernated mid-boot", async () => {
    let resolveBoot!: () => void;
    const kill = vi.fn();
    const spawnFn = vi.fn(
      (): IdeHostProcess => ({
        pid: 5555,
        port: 49200,
        ready: new Promise<void>((r) => {
          resolveBoot = r;
        }),
        kill,
      }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const p1 = ctrl.ensureRunning("/tmp/repo-a");
    const p2 = ctrl.ensureRunning("/tmp/repo-a");
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("booting");
    expect(ctrl.status().workspacePath).toBe("/tmp/repo-a");

    // User switches back to Modo App mid-boot
    const hib = ctrl.hibernate();
    resolveBoot();
    await hib;
    await Promise.allSettled([p1, p2]);

    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status()).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
  });

  it("invalidates async spawnHost mid-boot on hibernate() without leaking zombies", async () => {
    let resolveSpawn!: (proc: IdeHostProcess) => void;
    const kill = vi.fn();
    const spawnFn = vi.fn(
      () =>
        new Promise<IdeHostProcess>((r) => {
          resolveSpawn = r;
        }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const bootPromise = ctrl.ensureRunning("/tmp/repo-async");
    expect(ctrl.status().state).toBe("booting");

    const hibPromise = ctrl.hibernate();
    resolveSpawn({
      pid: 6666,
      port: 49201,
      ready: Promise.resolve(),
      kill,
    });

    await hibPromise;
    const settledStatus = await bootPromise;
    expect(settledStatus).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("hibernated");
  });

  it("returns ready status idempotently for the same workspace and validates IdeHostStatusSchema", async () => {
    const kill = vi.fn();
    const spawnFn = vi.fn(
      (): IdeHostProcess => ({
        pid: 7777,
        port: 49202,
        ready: Promise.resolve(),
        kill,
      }),
    );

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const status1 = await ctrl.ensureRunning("/tmp/repo-a");
    const status2 = await ctrl.ensureRunning("/tmp/repo-a");

    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(status1).toEqual({
      state: "ready",
      url: "http://127.0.0.1:49202",
      workspacePath: "/tmp/repo-a",
      pid: 7777,
    });
    expect(status2).toEqual(status1);
    expect(() => IdeHostStatusSchema.parse(ctrl.status())).not.toThrow();
  });

  it("retargets workspace cleanly via retargetWorkspace and ensureRunning(otherWorkspace)", async () => {
    const kills: number[] = [];
    let nextPort = 49300;
    let nextPid = 8000;
    const spawnFn = vi.fn((_ws: string): IdeHostProcess => {
      const pid = ++nextPid;
      const port = ++nextPort;
      return {
        pid,
        port,
        ready: Promise.resolve(),
        kill: () => {
          kills.push(pid);
        },
      };
    });

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const s1 = await ctrl.ensureRunning("/tmp/repo-a");
    expect(s1.workspacePath).toBe("/tmp/repo-a");
    expect(s1.pid).toBe(8001);

    const s2 = await ctrl.retargetWorkspace("/tmp/repo-b");
    expect(kills).toEqual([8001]);
    expect(s2).toEqual({
      state: "ready",
      url: "http://127.0.0.1:49302",
      workspacePath: "/tmp/repo-b",
      pid: 8002,
    });

    const s3 = await ctrl.ensureRunning("/tmp/repo-c");
    expect(kills).toEqual([8001, 8002]);
    expect(s3.workspacePath).toBe("/tmp/repo-c");
    expect(s3.pid).toBe(8003);

    await ctrl.hibernate();
    expect(kills).toEqual([8001, 8002, 8003]);
    expect(ctrl.status().state).toBe("hibernated");
  });

  it("recovers cleanly to hibernated when spawnHost or ready fails, allowing retries", async () => {
    const kill = vi.fn();
    let attempt = 0;
    const spawnFn = vi.fn((): IdeHostProcess => {
      attempt++;
      if (attempt === 1) {
        throw new Error("spawn EACCES");
      }
      if (attempt === 2) {
        return {
          pid: 9002,
          port: 49402,
          ready: Promise.reject(new Error("readiness probe timed out")),
          kill,
        };
      }
      return {
        pid: 9003,
        port: 49403,
        ready: Promise.resolve(),
        kill,
      };
    });

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });

    await expect(ctrl.ensureRunning("/tmp/repo-err")).rejects.toThrow(/spawn EACCES/);
    expect(ctrl.status().state).toBe("hibernated");

    await expect(ctrl.ensureRunning("/tmp/repo-err")).rejects.toThrow(/readiness probe timed out/);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("hibernated");

    const ok = await ctrl.ensureRunning("/tmp/repo-err");
    expect(ok.state).toBe("ready");
    expect(ok.pid).toBe(9003);
  });

  it("transitions back to hibernated on unexpected child exit and rejects blank workspacePath", async () => {
    let exitListener: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
    const ctrl = new LazyIdeHostController({
      spawnHost: () => ({
        pid: 9100,
        port: 49500,
        ready: Promise.resolve(),
        kill: vi.fn(),
        onExit: (cb) => {
          exitListener = cb;
        },
      }),
    });

    await expect(ctrl.ensureRunning("   ")).rejects.toThrow();

    const ready = await ctrl.ensureRunning("/tmp/repo-watch");
    expect(ready.state).toBe("ready");

    exitListener?.(1, null);
    expect(ctrl.status()).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });
  });

  it("handles retarget -> hibernate -> ensureRunning(sameWorkspace) mid-stop without attaching to cancelled retarget", async () => {
    let resolveKillA!: () => void;
    let count = 0;
    const spawnFn = vi.fn((_ws: string): IdeHostProcess => {
      const idx = ++count;
      return {
        pid: 9200 + idx,
        port: 49600 + idx,
        ready: Promise.resolve(),
        kill:
          idx === 1
            ? () =>
                new Promise<void>((r) => {
                  resolveKillA = r;
                })
            : vi.fn(),
      };
    });

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    await ctrl.ensureRunning("/tmp/repo-a");

    const pB1 = ctrl.ensureRunning("/tmp/repo-b");
    const hib = ctrl.hibernate();
    const pB2 = ctrl.ensureRunning("/tmp/repo-b");

    resolveKillA();
    await hib;
    const [res1, res2] = await Promise.all([pB1, pB2]);

    expect(res1.state).toBe("hibernated");
    expect(res2.state).toBe("ready");
    expect(res2.workspacePath).toBe("/tmp/repo-b");
    expect(spawnFn).toHaveBeenCalledTimes(2);
  });
});
