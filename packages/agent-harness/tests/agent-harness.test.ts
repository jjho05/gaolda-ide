import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  apply as applyGaoldaBridge,
  buildP2ThemeCss,
  sanitizeToolBatchInput,
} from "../src/gaolda-plugin.js";
import {
  type AgentHostProcess,
  GAOLDA_DISABLED_DSH_PLUGINS,
  LazyAgentHostController,
  buildDshChildProcessEnv,
  buildGaoldaDshPatchYaml,
  extractDshAuthCookiePair,
  resolveDefaultDshEntrypoint,
  startDshLoopbackGateway,
  verifyEmbedSecret,
} from "../src/index.js";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("@gaolda/agent-harness", () => {
  const closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closeables.length > 0) {
      const fn = closeables.pop();
      if (fn) await fn().catch(() => undefined);
    }
  });

  it("disables all telemetry, account, official-brand, recommendation, and unused shell/meta plugins in Cordis overlay", () => {
    const onlineYaml = buildGaoldaDshPatchYaml({
      gaoldaPluginPath: "/abs/gaolda-plugin.js",
      offlineMode: false,
      theme: "gaolda-dark",
      locale: "es",
      platform: "darwin",
    });
    for (const pluginId of GAOLDA_DISABLED_DSH_PLUGINS) {
      expect(onlineYaml).toContain(`- id: ${pluginId}\n  disabled: true`);
    }
    expect(onlineYaml).toContain("- id: tool-pwsh\n  disabled: true");
    expect(onlineYaml).not.toContain("- id: tool-bash\n  disabled: true");
    expect(onlineYaml).toContain("- id: session-title-llm\n  disabled: true");
    expect(onlineYaml).toContain("- id: session-log-deepseek\n  disabled: true");
    expect(onlineYaml).toContain("- id: llm-deepseek\n  disabled: true");
    expect(onlineYaml).toContain("- id: ui-plugin-manager\n  disabled: true");
    expect(onlineYaml).not.toContain("ui-creation-recommendations");
    expect(onlineYaml).toContain("- id: preset-standard");
    expect(onlineYaml).toContain("id: compaction-basic");
    expect(onlineYaml).toContain("- id: spill-policy");
    expect(onlineYaml).toContain("- id: ui-theme\n  config:\n    preference: dark");
    expect(onlineYaml).toContain("- id: locale\n  config:\n    preference: es");
    expect(onlineYaml).toContain(
      '- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: "2026-09-28.1"',
    );
    expect(onlineYaml).toContain(
      "- id: ui-settings-models\n  config:\n    credentialOnboarding: false",
    );
    expect(onlineYaml).toContain("id: gaolda-bridge");
    expect(onlineYaml).toContain('"/abs/gaolda-plugin.js"');
    expect(onlineYaml).not.toContain("- id: web-fetch-http");
    expect(onlineYaml).toContain("id: tool-web");

    const offlineYaml = buildGaoldaDshPatchYaml({
      gaoldaPluginPath: "/abs/gaolda-plugin.js",
      offlineMode: true,
      theme: "gaolda-light",
      locale: "en",
      platform: "win32",
    });
    expect(offlineYaml).toContain("- id: tool-bash\n  disabled: true");
    expect(offlineYaml).toContain("- id: ui-theme\n  config:\n    preference: light");
    expect(offlineYaml).toContain("- id: locale\n  config:\n    preference: en");
    expect(offlineYaml).toContain("- id: web-fetch-http\n  disabled: true");
    expect(offlineYaml).toContain("- id: tool-web\n  disabled: true");
    expect(offlineYaml).not.toContain("name: '@deepseek-ai/dsh-tool-web'");
  });

  it("verifies embed secrets in constant time and parses dsh-auth cookie pairs", () => {
    const valid = "a".repeat(64);
    expect(verifyEmbedSecret(valid, valid)).toBe(true);
    expect(verifyEmbedSecret("b".repeat(64), valid)).toBe(false);
    expect(verifyEmbedSecret("short", "short")).toBe(false);
    expect(verifyEmbedSecret(null, valid)).toBe(false);

    expect(
      extractDshAuthCookiePair([
        "other=1; Path=/",
        "dsh-auth-abc123=v1.payload.sig; Max-Age=100; HttpOnly; SameSite=Strict",
      ]),
    ).toBe("dsh-auth-abc123=v1.payload.sig");
    expect(extractDshAuthCookiePair("other=1")).toBeNull();
  });

  it("deduplicates concurrent boots, retargets workspaces, and kills cleanly on hibernate", async () => {
    let spawnCount = 0;
    const killedPids: number[] = [];
    const boot1 = createDeferred<string>();
    const boot2 = createDeferred<string>();

    const ctrl = new LazyAgentHostController({
      spawnHost: (workspacePath) => {
        spawnCount++;
        const pid = 40_000 + spawnCount;
        const port = 45_000 + spawnCount;
        const deferred = spawnCount === 1 ? boot1 : boot2;
        const proc: AgentHostProcess = {
          pid,
          port,
          url: `http://127.0.0.1:${port}/?gaolda_embed=test`,
          ready: deferred.promise,
          kill: () => {
            killedPids.push(pid);
          },
        };
        expect(workspacePath.length).toBeGreaterThan(0);
        return proc;
      },
    });

    expect(ctrl.status()).toEqual({
      state: "hibernated",
      url: null,
      workspacePath: null,
      pid: null,
      engine: "deepseek-harness",
    });

    const p1 = ctrl.ensureRunning("/tmp/repo-alpha");
    const p2 = ctrl.ensureRunning("/tmp/repo-alpha");
    expect(spawnCount).toBe(1);
    expect(ctrl.status().state).toBe("booting");

    boot1.resolve("http://127.0.0.1:45001/?gaolda_embed=one");
    const [st1, st2] = await Promise.all([p1, p2]);
    expect(st1.state).toBe("ready");
    expect(st1.url).toBe("http://127.0.0.1:45001/?gaolda_embed=one");
    expect(st2).toEqual(st1);

    const p3 = ctrl.ensureRunning("/tmp/repo-beta");
    boot2.resolve("http://127.0.0.1:45002/?gaolda_embed=two");
    const st3 = await p3;
    expect(killedPids).toContain(40_001);
    expect(st3.state).toBe("ready");
    expect(st3.workspacePath).toBe("/tmp/repo-beta");

    await ctrl.hibernate();
    expect(killedPids).toContain(40_002);
    expect(ctrl.status().state).toBe("hibernated");
  });

  it("gates protected routes with 401 and forwards authenticated traffic with upstream cookie", async () => {
    const seenHeaders: Array<http.IncomingHttpHeaders> = [];
    const upstream = http.createServer((req, res) => {
      seenHeaders.push(req.headers);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ url: req.url, cookie: req.headers.cookie ?? null }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    closeables.push(() => new Promise<void>((resolve) => upstream.close(() => resolve())));
    const addr = upstream.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");

    const secret = "f".repeat(64);
    const gw = await startDshLoopbackGateway({
      upstreamPort: addr.port,
      dshCookiePair: "dsh-auth-unit=v1.fake.sig",
      embedSecret: secret,
    });
    closeables.push(gw.close);

    const base = `http://127.0.0.1:${gw.port}`;
    const unauthRoot = await fetch(`${base}/`);
    expect(unauthRoot.status).toBe(401);

    const unauthApi = await fetch(`${base}/api/sessions`);
    expect(unauthApi.status).toBe(401);

    const authApi = await fetch(`${base}/api/sessions`, {
      headers: { "X-Gaolda-Embed": secret },
    });
    expect(authApi.status).toBe(200);
    const payload = (await authApi.json()) as { url: string; cookie: string | null };
    expect(payload.url).toBe("/api/sessions");
    expect(payload.cookie).toBe("dsh-auth-unit=v1.fake.sig");
    expect(seenHeaders.at(-1)?.host).toBe(`127.0.0.1:${addr.port}`);
    expect(seenHeaders.at(-1)?.["x-gaolda-embed"]).toBeUndefined();

    const unauthPluginRoute = await fetch(`${base}/open-in-app/apps`);
    expect(unauthPluginRoute.status).toBe(401);

    const authPluginRoute = await fetch(`${base}/open-in-app/apps`, {
      headers: { "X-Gaolda-Embed": secret },
    });
    expect(authPluginRoute.status).toBe(200);
    const pluginRoutePayload = (await authPluginRoute.json()) as {
      url: string;
      cookie: string | null;
    };
    expect(pluginRoutePayload.url).toBe("/open-in-app/apps");
    expect(pluginRoutePayload.cookie).toBe("dsh-auth-unit=v1.fake.sig");

    // Preserves dsh combo-loader /plugins/??@scope/pkg/client.js&rev=... query strings verbatim
    const comboPath = "/plugins/??@deepseek-ai/dsh-client-modules/client.js&rev=7c3ef219cdcd";
    const comboRes = await fetch(`${base}${comboPath}`);
    expect(comboRes.status).toBe(200);
    const comboPayload = (await comboRes.json()) as { url: string; cookie: string | null };
    expect(comboPayload.url).toBe(comboPath);
    expect(comboPayload.cookie).toBe("dsh-auth-unit=v1.fake.sig");
  });

  it("emits @deepseek-ai/dsh-llm-pi-ai provider routes using apiKeyEnv only (zero plaintext secrets in YAML)", () => {
    const rawSecret = "sk-ant-raw-secret-MUST-NOT-LEAK-INTO-YAML";
    const maliciousRouteWithRawKey = {
      id: "anthropic-main",
      displayName: "Anthropic",
      api: "anthropic-messages" as const,
      baseUrl: "https://api.anthropic.com",
      apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
      apiKey: rawSecret,
      cacheRetention: "long" as const,
      defaultContextWindow: 200_000,
      models: [{ id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4", contextWindow: 200_000 }],
    };

    const yaml = buildGaoldaDshPatchYaml({
      gaoldaPluginPath: "/abs/gaolda-plugin.js",
      offlineMode: false,
      providerRoutes: [
        {
          id: "gaolda-local",
          displayName: "Gaolda Local",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:41234/v1",
          cacheRetention: "long",
          defaultContextWindow: 8192,
          headers: { Authorization: "Bearer gaolda-local" },
          models: [
            { id: "qwen2.5-coder-1.5b-q4", name: "Qwen2.5 Coder 1.5B", contextWindow: 8192 },
          ],
        },
        maliciousRouteWithRawKey,
      ],
      defaultAgentModel: {
        provider: "gaolda-local",
        model: "qwen2.5-coder-1.5b-q4",
      },
    });

    expect(yaml).not.toContain(rawSecret);
    expect(yaml).toContain("- id: llm-pi-ai\n  config:\n    providers:");
    expect(yaml).toContain("apiKeyEnv:");
    expect(yaml).toContain("GAOLDA_KEY_ANTHROPIC_MAIN");
    expect(yaml).toContain("baseURL:");
    expect(yaml).toContain("http://127.0.0.1:41234/v1");
    expect(yaml).toContain("cacheRetention:");
    expect(yaml).toContain("- id: agent-default-model");

    // Defense-in-depth: offlineMode: true strips remote cloud routes even if passed
    const offlineYaml = buildGaoldaDshPatchYaml({
      gaoldaPluginPath: "/abs/gaolda-plugin.js",
      offlineMode: true,
      providerRoutes: [
        {
          id: "gaolda-local",
          displayName: "Gaolda Local",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:41234/v1",
          cacheRetention: "long",
          models: [{ id: "qwen2.5-coder-1.5b-q4" }],
        },
        maliciousRouteWithRawKey,
      ],
    });
    expect(offlineYaml).toContain("gaolda-local");
    expect(offlineYaml).not.toContain("anthropic-main");
    expect(offlineYaml).not.toContain("GAOLDA_KEY_ANTHROPIC_MAIN");
    expect(offlineYaml).not.toContain(rawSecret);
  });

  it("injects providerRoutes and providerEnvSecrets cleanly and restarts when routes change", async () => {
    let spawnCount = 0;
    const seenOpts: Array<{
      offlineMode?: boolean;
      routeIds: string[];
      envSecrets?: Readonly<Record<string, string>>;
    }> = [];

    const ctrl = new LazyAgentHostController({
      spawnHost: (_workspacePath, opts) => {
        spawnCount++;
        seenOpts.push({
          offlineMode: opts?.offlineMode,
          routeIds: (opts?.providerRoutes ?? []).map((r) => r.id),
          envSecrets: opts?.providerEnvSecrets,
        });
        const pid = 50_000 + spawnCount;
        const port = 55_000 + spawnCount;
        return {
          pid,
          port,
          url: `http://127.0.0.1:${port}/`,
          ready: Promise.resolve(`http://127.0.0.1:${port}/`),
          kill: () => undefined,
        };
      },
    });

    await ctrl.ensureRunning("/tmp/repo-routes", {
      offlineMode: false,
      providerRoutes: [
        {
          id: "anthropic-main",
          api: "anthropic-messages",
          baseUrl: "https://api.anthropic.com",
          apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
          models: [{ id: "claude-sonnet-4-20250514" }],
        },
      ],
      providerEnvSecrets: { GAOLDA_KEY_ANTHROPIC_MAIN: "sk-ant-secret-1" },
    });
    expect(spawnCount).toBe(1);
    expect(seenOpts[0]?.envSecrets).toEqual({ GAOLDA_KEY_ANTHROPIC_MAIN: "sk-ant-secret-1" });

    // Reconfigure while running -> restarts cleanly with new routes
    await ctrl.reconfigureProviders({
      offlineMode: true,
      providerRoutes: [
        {
          id: "gaolda-local",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:41234/v1",
          models: [{ id: "qwen2.5-coder-1.5b-q4" }],
        },
      ],
      providerEnvSecrets: {},
    });

    expect(spawnCount).toBe(2);
    expect(seenOpts[1]?.offlineMode).toBe(true);
    expect(seenOpts[1]?.routeIds).toEqual(["gaolda-local"]);
    expect(seenOpts[1]?.envSecrets).toEqual({});

    // Reconfigure while hibernated -> stays hibernated, applies on next ensureRunning
    await ctrl.hibernate();
    const hibernatedResult = await ctrl.reconfigureProviders({
      offlineMode: false,
      providerRoutes: [
        {
          id: "openai-main",
          api: "openai-completions",
          baseUrl: "https://api.openai.com/v1",
          apiKeyEnv: "GAOLDA_KEY_OPENAI_MAIN",
          models: [{ id: "gpt-4.1-mini" }],
        },
      ],
      providerEnvSecrets: { GAOLDA_KEY_OPENAI_MAIN: "sk-openai-secret-2" },
    });
    expect(hibernatedResult).toBeNull();
    expect(spawnCount).toBe(2);

    await ctrl.ensureRunning("/tmp/repo-routes");
    expect(spawnCount).toBe(3);
    expect(seenOpts[2]?.routeIds).toEqual(["openai-main"]);
    expect(seenOpts[2]?.envSecrets).toEqual({ GAOLDA_KEY_OPENAI_MAIN: "sk-openai-secret-2" });
  });

  it("scrubs cloud API keys from child process env in offlineMode and spawns default DSH host with secret-free YAML", async () => {
    const onlineEnv = buildDshChildProcessEnv({
      baseEnv: {
        PATH: "/usr/bin",
        GAOLDA_KEY_STALE: "stale-secret",
        DSH_BUNDLED_SKILL_DIR: "/host/global/bundled-skills",
      },
      dshHomeDir: "/tmp/dsh-home",
      embedSecret: "e".repeat(64),
      theme: "gaolda-dark",
      locale: "es",
      offlineMode: false,
      providerRoutes: [
        {
          id: "anthropic-main",
          api: "anthropic-messages",
          baseUrl: "https://api.anthropic.com",
          apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
          models: [{ id: "claude-sonnet-4-20250514" }],
        },
      ],
      providerEnvSecrets: {
        GAOLDA_KEY_ANTHROPIC_MAIN: "sk-ant-live-key",
        GAOLDA_KEY_UNUSED: "unused-key",
      },
    });
    expect(onlineEnv.GAOLDA_KEY_ANTHROPIC_MAIN).toBe("sk-ant-live-key");
    expect(onlineEnv.GAOLDA_KEY_STALE).toBeUndefined();
    expect(onlineEnv.GAOLDA_KEY_UNUSED).toBeUndefined();
    expect(onlineEnv.DSH_AGENTS_HOME).toBe(path.join("/tmp/dsh-home", "agents-isolated"));
    expect(onlineEnv.DSH_BUNDLED_SKILL_DIR).toBeUndefined();

    const offlineEnv = buildDshChildProcessEnv({
      baseEnv: {
        PATH: "/usr/bin",
        GAOLDA_KEY_ANTHROPIC_MAIN: "leaked-from-parent",
        OPENAI_API_KEY: "sk-parent-openai",
        ANTHROPIC_API_KEY: "sk-parent-anthropic",
        GEMINI_API_KEY: "AIza-parent-gemini",
        DEEPSEEK_API_KEY: "sk-parent-deepseek",
      },
      dshHomeDir: "/tmp/dsh-home",
      embedSecret: "e".repeat(64),
      theme: "gaolda-dark",
      locale: "es",
      offlineMode: true,
      providerRoutes: [
        {
          id: "anthropic-main",
          api: "anthropic-messages",
          baseUrl: "https://api.anthropic.com",
          apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
          models: [{ id: "claude-sonnet-4-20250514" }],
        },
      ],
      providerEnvSecrets: { GAOLDA_KEY_ANTHROPIC_MAIN: "sk-ant-live-key" },
    });
    expect(offlineEnv.GAOLDA_KEY_ANTHROPIC_MAIN).toBeUndefined();
    expect(offlineEnv.OPENAI_API_KEY).toBeUndefined();
    expect(offlineEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(offlineEnv.GEMINI_API_KEY).toBeUndefined();
    expect(offlineEnv.DEEPSEEK_API_KEY).toBeUndefined();
    expect(offlineEnv.GAOLDA_OFFLINE_MODE).toBe("1");

    // End-to-end spawn using createDefaultSpawnHost with a fake dsh script
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-dsh-spawn-"));
    closeables.push(async () => {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const dshHome = path.join(tmpDir, "dsh-home");
    const fakeDsh = path.join(tmpDir, "fake-dsh.mjs");
    const fakePlugin = path.join(tmpDir, "fake-plugin.js");
    const workspace = path.join(tmpDir, "workspace");
    fs.mkdirSync(workspace, { recursive: true });
    fs.writeFileSync(fakePlugin, "export function apply() {}\n", "utf8");
    fs.writeFileSync(
      fakeDsh,
      `import http from "node:http";
const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const port = Number(args[portIdx + 1]);
const server = http.createServer((req, res) => {
  if (req.url?.startsWith("/auth")) {
    res.writeHead(200, { "set-cookie": "dsh-auth-unit=v1.fake.sig; HttpOnly" });
    res.end("ok");
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({
    apiKey: process.env.GAOLDA_KEY_ANTHROPIC_MAIN ?? null,
    offline: process.env.GAOLDA_OFFLINE_MODE ?? null,
  }));
});
server.listen(port, "127.0.0.1", () => {
  console.log(\`http://127.0.0.1:\${port}/auth?token=abc\`);
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`,
      "utf8",
    );

    const rawSecret = "sk-ant-real-child-env-secret-42";
    const ctrl = new LazyAgentHostController({
      dshBinPath: fakeDsh,
      dshHomeDir: dshHome,
      gaoldaPluginPath: fakePlugin,
      bootTimeoutMs: 5_000,
    });
    closeables.push(() => ctrl.hibernate());

    const st = await ctrl.ensureRunning(workspace, {
      offlineMode: false,
      providerRoutes: [
        {
          id: "anthropic-main",
          api: "anthropic-messages",
          baseUrl: "https://api.anthropic.com",
          apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
          cacheRetention: "long",
          models: [{ id: "claude-sonnet-4-20250514" }],
        },
      ],
      providerEnvSecrets: { GAOLDA_KEY_ANTHROPIC_MAIN: rawSecret },
    });

    expect(st.state).toBe("ready");
    const patchYaml = fs.readFileSync(path.join(dshHome, "gaolda-dsh.patch.yml"), "utf8");
    expect(patchYaml).toContain("GAOLDA_KEY_ANTHROPIC_MAIN");
    expect(patchYaml).not.toContain(rawSecret);

    const gatewayUrl = new URL(st.url ?? "");
    const embedSecret = gatewayUrl.searchParams.get("gaolda_embed") ?? "";
    const envRes = await fetch(`${gatewayUrl.origin}/api/env-check`, {
      headers: { "X-Gaolda-Embed": embedSecret },
    });
    expect(envRes.status).toBe(200);
    const body = (await envRes.json()) as { apiKey: string | null; offline: string | null };
    expect(body.apiKey).toBe(rawSecret);
    expect(body.offline).toBe("0");
  });

  it("applies reconfigureProviders racing mid-hibernateInternal during retargetWorkspace and clears stale defaultAgentModel when passed null", async () => {
    const killGate = createDeferred<void>();
    const spawnCalls: Array<{
      workspacePath: string;
      offlineMode?: boolean;
      routeIds: string[];
      defaultAgentModel?: { provider: string; model: string } | null;
      envSecrets?: Readonly<Record<string, string>>;
    }> = [];

    const ctrl = new LazyAgentHostController({
      spawnHost: (workspacePath, opts) => {
        spawnCalls.push({
          workspacePath,
          offlineMode: opts?.offlineMode,
          routeIds: (opts?.providerRoutes ?? []).map((r) => r.id),
          defaultAgentModel: opts?.defaultAgentModel,
          envSecrets: opts?.providerEnvSecrets,
        });
        const callIndex = spawnCalls.length;
        const pid = 60_000 + callIndex;
        const port = 65_000 + callIndex;
        return {
          pid,
          port,
          url: `http://127.0.0.1:${port}/`,
          ready: Promise.resolve(`http://127.0.0.1:${port}/`),
          kill: callIndex === 1 ? () => killGate.promise : () => undefined,
        };
      },
    });

    await ctrl.ensureRunning("/tmp/repo-one", {
      offlineMode: false,
      providerRoutes: [
        {
          id: "anthropic-main",
          api: "anthropic-messages",
          baseUrl: "https://api.anthropic.com",
          apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
          models: [{ id: "claude-sonnet-4-20250514" }],
        },
      ],
      providerEnvSecrets: { GAOLDA_KEY_ANTHROPIC_MAIN: "sk-ant-initial" },
      defaultAgentModel: { provider: "anthropic-main", model: "claude-sonnet-4-20250514" },
    });
    expect(spawnCalls).toHaveLength(1);

    // Start retargeting to /tmp/repo-two — blocks inside hibernateInternal() on killGate
    const retargetPromise = ctrl.retargetWorkspace("/tmp/repo-two");
    // Yield a microtask so retargetWorkspace enters hibernateInternal() and awaits killGate
    await Promise.resolve();
    expect(ctrl.status().state).toBe("stopping");

    // Race reconfigureProviders while pendingRetarget is mid-hibernateInternal()
    const reconfigPromise = ctrl.reconfigureProviders({
      offlineMode: true,
      providerRoutes: [
        {
          id: "gaolda-local",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:41234/v1",
          models: [{ id: "qwen2.5-coder-1.5b-q4" }],
        },
      ],
      providerEnvSecrets: {},
      defaultAgentModel: null,
    });

    killGate.resolve();
    const [, reconfigStatus] = await Promise.all([retargetPromise, reconfigPromise]);

    expect(reconfigStatus).not.toBeNull();
    expect(reconfigStatus?.state).toBe("ready");
    expect(reconfigStatus?.workspacePath).toBe("/tmp/repo-two");

    // Crucially: never spawned /tmp/repo-two with the stale pre-reconfigure config!
    expect(spawnCalls).toHaveLength(2);
    expect(spawnCalls[1]).toEqual({
      workspacePath: "/tmp/repo-two",
      offlineMode: true,
      routeIds: ["gaolda-local"],
      defaultAgentModel: undefined,
      envSecrets: {},
    });

    // Verify defaultAgentModel: null removes agent-default-model from gaolda-dsh.patch.yml
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-dsh-clear-model-"));
    closeables.push(async () => {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });
    const dshHome = path.join(tmpDir, "dsh-home");
    const fakeDsh = path.join(tmpDir, "fake-dsh.mjs");
    const fakePlugin = path.join(tmpDir, "fake-plugin.js");
    const workspace = path.join(tmpDir, "workspace");
    fs.mkdirSync(workspace, { recursive: true });
    fs.writeFileSync(fakePlugin, "export function apply() {}\n", "utf8");
    fs.writeFileSync(
      fakeDsh,
      `import http from "node:http";
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]);
const server = http.createServer((req, res) => {
  if (req.url?.startsWith("/auth")) {
    res.writeHead(200, { "set-cookie": "dsh-auth-unit=v1.fake.sig; HttpOnly" });
    res.end("ok");
    return;
  }
  res.writeHead(200);
  res.end("ok");
});
server.listen(port, "127.0.0.1", () => {
  console.log(\`http://127.0.0.1:\${port}/auth?token=abc\`);
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`,
      "utf8",
    );

    const diskCtrl = new LazyAgentHostController({
      dshBinPath: fakeDsh,
      dshHomeDir: dshHome,
      gaoldaPluginPath: fakePlugin,
      bootTimeoutMs: 5_000,
      defaultAgentModel: { provider: "anthropic-main", model: "claude-sonnet-4-20250514" },
      providerRoutes: [
        {
          id: "anthropic-main",
          api: "anthropic-messages",
          baseUrl: "https://api.anthropic.com",
          apiKeyEnv: "GAOLDA_KEY_ANTHROPIC_MAIN",
          models: [{ id: "claude-sonnet-4-20250514" }],
        },
      ],
      providerEnvSecrets: { GAOLDA_KEY_ANTHROPIC_MAIN: "sk-ant-1" },
    });
    closeables.push(() => diskCtrl.hibernate());

    await diskCtrl.ensureRunning(workspace);
    const initialYaml = fs.readFileSync(path.join(dshHome, "gaolda-dsh.patch.yml"), "utf8");
    expect(initialYaml).toContain("- id: agent-default-model");

    await diskCtrl.reconfigureProviders({
      providerRoutes: [
        {
          id: "gaolda-local",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:41234/v1",
          models: [{ id: "qwen2.5-coder-1.5b-q4" }],
        },
      ],
      providerEnvSecrets: {},
      defaultAgentModel: null,
    });
    const updatedYaml = fs.readFileSync(path.join(dshHome, "gaolda-dsh.patch.yml"), "utf8");
    expect(updatedYaml).not.toContain("- id: agent-default-model");
    expect(updatedYaml).not.toContain("anthropic-main");
    expect(updatedYaml).toContain("gaolda-local");
  });

  it("resolves @deepseek-ai/dsh entrypoint in both workspace and standalone hoisted node_modules layouts", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-dsh-resolve-"));
    closeables.push(async () => {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    // Standalone hoisted layout: Resources/daemon/node_modules/@gaolda/agent-harness
    // alongside Resources/daemon/node_modules/@deepseek-ai/dsh/lib/bin.js
    const standalonePkgRoot = path.join(tmp, "daemon", "node_modules", "@gaolda", "agent-harness");
    const standaloneDshBin = path.join(
      tmp,
      "daemon",
      "node_modules",
      "@deepseek-ai",
      "dsh",
      "lib",
      "bin.js",
    );
    fs.mkdirSync(standalonePkgRoot, { recursive: true });
    fs.mkdirSync(path.dirname(standaloneDshBin), { recursive: true });
    fs.writeFileSync(standaloneDshBin, "// dsh\n", "utf8");

    expect(resolveDefaultDshEntrypoint(standalonePkgRoot)).toBe(standaloneDshBin);

    // Workspace layout: <repo>/packages/agent-harness + <repo>/node_modules/@deepseek-ai/dsh/lib/bin.js
    const wsPkgRoot = path.join(tmp, "repo", "packages", "agent-harness");
    const wsDshBin = path.join(tmp, "repo", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
    fs.mkdirSync(wsPkgRoot, { recursive: true });
    fs.mkdirSync(path.dirname(wsDshBin), { recursive: true });
    fs.writeFileSync(wsDshBin, "// ws-dsh\n", "utf8");

    expect(resolveDefaultDshEntrypoint(wsPkgRoot)).toBe(wsDshBin);
  });

  it("isolates DSH_HOME per projectId so agent chat history never leaks across repositories", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-dsh-proj-iso-"));
    closeables.push(async () => {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const dshHome = path.join(tmp, "dsh-home");
    const fakeDsh = path.join(tmp, "fake-dsh.mjs");
    const fakePlugin = path.join(tmp, "fake-plugin.js");
    const wsA = path.join(tmp, "repo-a");
    const wsB = path.join(tmp, "repo-b");
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    fs.writeFileSync(fakePlugin, "export function apply() {}\n", "utf8");
    fs.writeFileSync(
      fakeDsh,
      `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]);
fs.writeFileSync(path.join(process.env.DSH_HOME, "seen.txt"), process.env.DSH_HOME, "utf8");
const server = http.createServer((req, res) => {
  if (req.url?.startsWith("/auth")) {
    res.writeHead(200, { "set-cookie": "dsh-auth-iso=v1.fake.sig; HttpOnly" });
    res.end("ok");
    return;
  }
  res.writeHead(200);
  res.end("ok");
});
server.listen(port, "127.0.0.1", () => {
  console.log(\`http://127.0.0.1:\${port}/auth?token=iso\`);
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`,
      "utf8",
    );

    const ctrl = new LazyAgentHostController({
      dshBinPath: fakeDsh,
      dshHomeDir: dshHome,
      gaoldaPluginPath: fakePlugin,
      bootTimeoutMs: 5_000,
    });
    closeables.push(() => ctrl.hibernate());

    await ctrl.ensureRunning(wsA, { projectId: "proj-alpha" });
    const homeA = path.join(dshHome, "projects", "proj-alpha");
    expect(fs.existsSync(path.join(homeA, "seen.txt"))).toBe(true);
    expect(fs.readFileSync(path.join(homeA, "seen.txt"), "utf8")).toBe(homeA);

    await ctrl.ensureRunning(wsB, { projectId: "proj-beta" });
    const homeB = path.join(dshHome, "projects", "proj-beta");
    expect(fs.existsSync(path.join(homeB, "seen.txt"))).toBe(true);
    expect(fs.readFileSync(path.join(homeB, "seen.txt"), "utf8")).toBe(homeB);
    expect(homeA).not.toBe(homeB);
  });

  it("sanitizes orphan justification and null shell fields from local-LLM tool calls without widening sandbox permissions", async () => {
    const rawBatch = {
      calls: [
        {
          id: "call-1",
          name: "bash",
          arguments: JSON.stringify({
            command: "python3 hello_world.py",
            description: "Run python script",
            justification: "Need to verify output",
            workdir: null,
            timeoutMs: null,
          }),
        },
        {
          id: "call-2",
          name: "bash",
          arguments: JSON.stringify({
            command: "ls -la",
            sandbox_permissions: "none",
            justification: "Inspect workspace",
          }),
        },
        {
          id: "call-3",
          name: "bash",
          arguments: JSON.stringify({
            command: "brew install jq",
            description: "Install jq",
            sandbox_permissions: "danger-full-access",
            justification: "Requires network access outside workspace",
          }),
        },
        {
          id: "call-4",
          name: "bash",
          arguments: "{malformed json",
        },
      ],
    };

    const sanitized = sanitizeToolBatchInput(rawBatch);
    const args1 = JSON.parse(sanitized.calls[0]?.arguments as string) as Record<string, unknown>;
    expect(args1).toEqual({
      command: "python3 hello_world.py",
      description: "Run python script",
    });

    const args2 = JSON.parse(sanitized.calls[1]?.arguments as string) as Record<string, unknown>;
    expect(args2).toEqual({
      command: "ls -la",
      description: "ls -la",
    });

    // Valid explicit escalation request stays intact for DSH's approval gate
    const args3 = JSON.parse(sanitized.calls[2]?.arguments as string) as Record<string, unknown>;
    expect(args3.sandbox_permissions).toBe("danger-full-access");
    expect(args3.justification).toBe("Requires network access outside workspace");

    // Malformed JSON is untouched so DSH emits its standard parse error
    expect(sanitized.calls[3]?.arguments).toBe("{malformed json");

    // Verify gaolda-bridge apply() wraps ctx.tools.execute cleanly
    let observedInput: unknown = null;
    class FakeToolsService {
      async execute(input: unknown) {
        observedInput = input;
        return { results: [], additionalContexts: [], concluded: false };
      }
    }
    const fakeTools = new FakeToolsService();
    const fakeCtx = {
      on: () => () => true,
      inject: (deps: readonly string[], cb: (scoped: Record<string, unknown>) => void) => {
        if (deps.includes("tools")) {
          cb({ tools: fakeTools });
        }
      },
    };
    applyGaoldaBridge(fakeCtx as never);
    await fakeTools.execute({
      calls: [
        {
          id: "live-1",
          name: "bash",
          arguments: JSON.stringify({
            command: "echo hi",
            description: "Print hi",
            justification: "Model hallucinated justification without sandbox_permissions",
          }),
        },
      ],
    });
    const observedCalls = (observedInput as { calls: Array<{ arguments: string }> }).calls;
    expect(JSON.parse(observedCalls[0]?.arguments ?? "{}")).toEqual({
      command: "echo hi",
      description: "Print hi",
    });
  });

  it("brands DSH boot splash (no HARNESS flash) and replaces chat running whale with Gaolda mark", () => {
    const cssEs = buildP2ThemeCss("gaolda-dark", "es");
    expect(cssEs).toContain("[data-dsh-boot]");
    expect(cssEs).toContain('"GAOLDA AGENTS"');
    expect(cssEs).toContain('"Iniciando Gaolda Agents…"');
    expect(cssEs).toContain('[class*="runningWhaleAnimated"]');
    expect(cssEs).toContain('[class*="runningWhaleStill"]');
    expect(cssEs).toContain('[class*="runningIcon"]');
    expect(cssEs).toContain("@keyframes gaoldaAgentPulse");

    const cssEn = buildP2ThemeCss("gaolda-light", "en");
    expect(cssEn).toContain('"Starting Gaolda Agents…"');
    expect(cssEn).toContain('"What shall we build?"');
  });
});
