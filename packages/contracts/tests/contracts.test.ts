import { describe, expect, it } from "vitest";
import {
  DaemonDiscoverySchema,
  DaemonStatusSchema,
  GpuBackendSchema,
  HardwareSnapshotSchema,
  IdeHostStatusSchema,
  IdeModeSchema,
  JsonRpcErrorSchema,
  JsonRpcRequestSchema,
  JsonRpcSuccessSchema,
  LocaleSchema,
  ProjectSchema,
  ResourceProfileSchema,
  RpcMethodSchema,
  StartupModeSchema,
  ThemeSchema,
  UiPreferencesPatchSchema,
  UiPreferencesSchema,
  deriveProjectId,
  normalizeRepoPath,
} from "../src/index.js";

const VALID_TOKEN_64_HEX = "a".repeat(64);
const SHORT_32_CHAR_TOKEN = "b".repeat(32);

describe("contracts: cross-OS path normalization & projectId", () => {
  it("normalizes Windows backslashes, trailing slashes, spaces, and accents deterministically", () => {
    const a = normalizeRepoPath("C:\\Users\\José\\Mi Proyecto\\");
    const b = normalizeRepoPath("C:/Users/José/Mi Proyecto");
    expect(a).toBe("C:/Users/José/Mi Proyecto");
    expect(deriveProjectId(a)).toBe(deriveProjectId(b));
    expect(deriveProjectId(a)).toMatch(/^[a-f0-9]{16}$/);
  });

  it("NFC-normalizes decomposed Unicode accents so NFD and NFC yield identical IDs", () => {
    const nfd = normalizeRepoPath("/Users/Jose\u0301/Proyecto/");
    const nfc = normalizeRepoPath("/Users/Jos\u00e9/Proyecto");
    expect(nfd).toBe(nfc);
    expect(deriveProjectId(nfd)).toBe(deriveProjectId(nfc));
  });

  it("collapses duplicate non-UNC slashes while preserving root '/', drive root 'C:/', and UNC '//server/share'", () => {
    expect(normalizeRepoPath("///")).toBe("/");
    expect(normalizeRepoPath("/")).toBe("/");
    expect(normalizeRepoPath("C:\\\\")).toBe("C:/");
    expect(normalizeRepoPath("C:///Users//dev///repo//")).toBe("C:/Users/dev/repo");
    expect(normalizeRepoPath("\\\\server\\share\\folder\\\\")).toBe("//server/share/folder");
  });

  it("collapses '.' and '..' segments across POSIX, Windows drive, UNC, and relative paths while preserving roots and NFC accents", () => {
    expect(normalizeRepoPath("/tmp/a/../b")).toBe("/tmp/b");
    expect(normalizeRepoPath("/tmp/./a/b/../")).toBe("/tmp/a");
    expect(normalizeRepoPath("/tmp/..")).toBe("/");
    expect(normalizeRepoPath("/../../tmp")).toBe("/tmp");

    expect(normalizeRepoPath("C:/Users/José/../Proyecto")).toBe("C:/Users/Proyecto");
    expect(normalizeRepoPath("C:\\Users\\Jose\u0301\\..\\Proyecto\\")).toBe("C:/Users/Proyecto");
    expect(normalizeRepoPath("C:\\Users\\Jose\u0301\\.\\Proyecto\\")).toBe(
      "C:/Users/Jos\u00e9/Proyecto",
    );
    expect(normalizeRepoPath("C:/../..")).toBe("C:/");

    expect(normalizeRepoPath("//server/share/a/../b")).toBe("//server/share/b");
    expect(normalizeRepoPath("\\\\server\\share\\.\\a\\..\\")).toBe("//server/share");
    expect(normalizeRepoPath("//server/share/../../x")).toBe("//server/share/x");

    expect(normalizeRepoPath("a/./b/../c")).toBe("a/c");
    expect(deriveProjectId(normalizeRepoPath("/tmp/a/../b"))).toBe(
      deriveProjectId(normalizeRepoPath("/tmp/b")),
    );
  });

  it("validates ProjectSchema with deterministic 16-hex id", () => {
    const path = normalizeRepoPath("/tmp/gaolda-repo/");
    const id = deriveProjectId(path);
    const project = ProjectSchema.parse({
      id,
      name: "gaolda-repo",
      path,
    });
    expect(project.id).toBe(id);
    expect(project.lastOpenedAt).toBeNull();
  });
});

describe("contracts: daemon discovery, status & IDE host status", () => {
  it("rejects short and 32-char tokens (<64 chars) on DaemonDiscoverySchema", () => {
    expect(() =>
      DaemonDiscoverySchema.parse({
        pid: 1234,
        host: "127.0.0.1",
        port: 44123,
        token: "short",
        startedAt: "2026-11-27T00:00:00Z",
        protocolVersion: "1.0",
      }),
    ).toThrow();

    expect(() =>
      DaemonDiscoverySchema.parse({
        pid: 1234,
        host: "127.0.0.1",
        port: 44123,
        token: SHORT_32_CHAR_TOKEN,
        startedAt: "2026-11-27T00:00:00Z",
        protocolVersion: "1.0",
      }),
    ).toThrow();
  });

  it("accepts a 64-hex token on DaemonDiscoverySchema", () => {
    const discovery = DaemonDiscoverySchema.parse({
      pid: 1234,
      host: "127.0.0.1",
      port: 44123,
      token: VALID_TOKEN_64_HEX,
      startedAt: "2026-11-27T00:00:00Z",
      protocolVersion: "1.0",
    });
    expect(discovery.token).toHaveLength(64);
    expect(discovery.port).toBe(44123);
  });

  it("validates IdeHostStatusSchema with default null workspacePath and pid", () => {
    const hibernated = IdeHostStatusSchema.parse({
      state: "hibernated",
      url: null,
    });
    expect(hibernated).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
    });

    const ready = IdeHostStatusSchema.parse({
      state: "ready",
      url: "http://127.0.0.1:45123",
      workspacePath: "/Users/dev/repo",
      pid: 9876,
    });
    expect(ready.state).toBe("ready");
    expect(ready.pid).toBe(9876);
  });

  it("validates IdeModeSchema and DaemonStatusSchema", () => {
    expect(IdeModeSchema.parse("app")).toBe("app");
    expect(IdeModeSchema.parse("ide")).toBe("ide");
    expect(IdeModeSchema.parse("model-hub")).toBe("model-hub");
    expect(() => IdeModeSchema.parse("unknown")).toThrow();

    const status = DaemonStatusSchema.parse({
      pid: 1234,
      startedAt: "2026-11-27T00:00:00Z",
      protocolVersion: "1.0",
      activeProfile: "eco",
      ideHost: {
        state: "booting",
        url: null,
      },
    });
    expect(status.mode).toBe("app");
    expect(status.ideHost?.workspacePath).toBeNull();
  });
});

describe("contracts: hardware & JSON-RPC 2.0", () => {
  it("validates HardwareSnapshot eco/balanced/performance profiles and GPU backends", () => {
    for (const profile of ["eco", "balanced", "performance"] as const) {
      expect(ResourceProfileSchema.parse(profile)).toBe(profile);
    }
    for (const gpu of ["metal", "cuda", "vulkan", "cpu"] as const) {
      expect(GpuBackendSchema.parse(gpu)).toBe(gpu);
    }

    const hw = HardwareSnapshotSchema.parse({
      totalRamMb: 8192,
      freeRamMb: 4200,
      cpuCores: 8,
      gpuBackend: "metal",
      recommendedProfile: "eco",
      activeProfile: "eco",
      ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
    });
    expect(hw.recommendedProfile).toBe("eco");
  });

  it("validates JSON-RPC 2.0 requests, methods, successes, and errors", () => {
    const methods = [
      "daemon.status",
      "daemon.shutdown",
      "hardware.snapshot",
      "hardware.setProfile",
      "projects.list",
      "projects.register",
      "projects.remove",
      "ide.status",
      "ide.ensure",
      "ide.hibernate",
      "settings.get",
      "settings.set",
    ] as const;

    for (const method of methods) {
      expect(RpcMethodSchema.parse(method)).toBe(method);
      const req = JsonRpcRequestSchema.parse({
        jsonrpc: "2.0",
        id: "1",
        method,
        params: {},
      });
      expect(req.method).toBe(method);
    }

    expect(() =>
      JsonRpcRequestSchema.parse({
        jsonrpc: "2.0",
        id: "1",
        method: "unknown.method",
        params: {},
      }),
    ).toThrow();

    const ok = JsonRpcSuccessSchema.parse({
      jsonrpc: "2.0",
      id: 42,
      result: { ok: true },
    });
    expect(ok.id).toBe(42);

    const err = JsonRpcErrorSchema.parse({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32601, message: "Method not found" },
    });
    expect(err.error.code).toBe(-32601);
  });
});

describe("contracts: UI preferences, locale, theme & startupMode (Paso 0.1)", () => {
  it("applies default UI preferences when parsed from an empty object", () => {
    expect(UiPreferencesSchema.parse({})).toEqual({
      locale: "es",
      theme: "gaolda-dark",
      startupMode: "ide",
      offlineMode: false,
    });
  });

  it("validates LocaleSchema, ThemeSchema, StartupModeSchema, and partial patches", () => {
    expect(LocaleSchema.parse("es")).toBe("es");
    expect(LocaleSchema.parse("en")).toBe("en");
    expect(ThemeSchema.parse("gaolda-dark")).toBe("gaolda-dark");
    expect(ThemeSchema.parse("gaolda-light")).toBe("gaolda-light");
    expect(StartupModeSchema.parse("ide")).toBe("ide");
    expect(StartupModeSchema.parse("app")).toBe("app");

    expect(
      UiPreferencesSchema.parse({
        locale: "en",
        theme: "gaolda-light",
        startupMode: "app",
        offlineMode: true,
      }),
    ).toEqual({
      locale: "en",
      theme: "gaolda-light",
      startupMode: "app",
      offlineMode: true,
    });

    expect(UiPreferencesPatchSchema.parse({ locale: "en" })).toEqual({ locale: "en" });
    expect(UiPreferencesPatchSchema.parse({ theme: "gaolda-light", offlineMode: true })).toEqual({
      theme: "gaolda-light",
      offlineMode: true,
    });
    expect(UiPreferencesPatchSchema.parse({})).toEqual({});
  });

  it("rejects invalid locale, theme, startupMode, types, and unknown keys", () => {
    expect(LocaleSchema.safeParse("fr").success).toBe(false);
    expect(ThemeSchema.safeParse("monokai").success).toBe(false);
    expect(StartupModeSchema.safeParse("model-hub").success).toBe(false);
    expect(UiPreferencesSchema.safeParse({ locale: "de" }).success).toBe(false);
    expect(UiPreferencesSchema.safeParse({ theme: "dark" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ locale: "pt" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ theme: "Gaolda Dark" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ offlineMode: "true" }).success).toBe(false);
    expect(UiPreferencesPatchSchema.safeParse({ unknownKey: "x" }).success).toBe(false);
  });
});
