import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  apply as applyGaoldaBridge,
  buildEmbedBootstrapScript,
  buildP2ThemeCss,
  sanitizeToolBatchInput,
} from "../src/gaolda-plugin.js";
import {
  type AgentHostProcess,
  GAOLDA_DISABLED_DSH_PLUGINS,
  LazyAgentHostController,
  buildDshChildProcessEnv,
  buildGaoldaDshPatchYaml,
  classifyRequiredToolRetry,
  extractDshAuthCookiePair,
  extractInlineToolCalls,
  extractLocalToolMessageContext,
  filterLocalNoisyTools,
  hasRepeatedToolCallLoop,
  isConversationalGreetingOnly,
  isLocalOllamaRoute,
  needsFileMutationToolRetry,
  normalizeToolCallArgsObject,
  resolveDefaultDshEntrypoint,
  startDshLoopbackGateway,
  startLocalToolProxy,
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

  it("filters noisy subagent tools and promotes Ollama inline JSON tool calls to OpenAI tool_calls", async () => {
    expect(
      isLocalOllamaRoute({
        id: "ollama-local",
        api: "openai-completions",
        baseUrl: "http://127.0.0.1:11434/v1",
        models: [{ id: "qwen2.5-coder:7b" }],
      }),
    ).toBe(true);
    expect(
      isLocalOllamaRoute({
        id: "deepseek-cloud",
        api: "openai-completions",
        baseUrl: "https://api.deepseek.com/v1",
        models: [{ id: "deepseek-chat" }],
      }),
    ).toBe(false);

    const filtered = filterLocalNoisyTools([
      { type: "function", function: { name: "read" } },
      { type: "function", function: { name: "write" } },
      { type: "function", function: { name: "edit" } },
      { type: "function", function: { name: "glob" } },
      { type: "function", function: { name: "pwsh" } },
      { type: "function", function: { name: "send_message" } },
      { type: "function", function: { name: "list_agents" } },
      { type: "function", function: { name: "wait_agent" } },
      { type: "function", function: { name: "working_directory" } },
      { type: "function", function: { name: "skill" } },
      { type: "function", function: { name: "subagent" } },
      { type: "function", function: { name: "todo_write" } },
      { type: "function", function: { name: "schedule_create" } },
      { type: "function", function: { name: "team_task_create" } },
    ]) as Array<{ function: { name: string } }>;
    expect(filtered.map((t) => t.function.name)).toEqual(["read", "write", "edit", "glob", "pwsh"]);

    expect(isConversationalGreetingOnly([{ role: "user", content: "Hola" }])).toBe(true);
    expect(
      isConversationalGreetingOnly([
        { role: "user", content: "<runtime-context>cwd=C:\\proj</runtime-context>\nBuenos días!" },
      ]),
    ).toBe(true);
    expect(
      isConversationalGreetingOnly([
        { role: "user", content: "Hola" },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\ncwd=C:\\proj",
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "<system-reminder>\nA skill is a reusable set of task-specific instructions.\ndsh-doc\n</system-reminder>",
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Time sampled while preparing turn 1, step 1: 2026-12-06T16:27:00",
            },
          ],
        },
      ]),
    ).toBe(true);
    expect(
      isConversationalGreetingOnly([{ role: "user", content: "Revisa hola.py y corrígelo" }]),
    ).toBe(false);
    expect(
      isConversationalGreetingOnly([{ role: "user", content: "Hola, lee package.json" }]),
    ).toBe(false);

    expect(
      hasRepeatedToolCallLoop([
        { role: "user", content: "hola" },
        {
          role: "assistant",
          tool_calls: [{ function: { name: "read", arguments: '{"file_path":"a.py"}' } }],
        },
        { role: "tool", content: "x" },
        {
          role: "assistant",
          tool_calls: [{ function: { name: "read", arguments: '{"file_path":"a.py"}' } }],
        },
        { role: "tool", content: "x" },
      ]),
    ).toBe(true);
    expect(
      hasRepeatedToolCallLoop([
        { role: "user", content: "hola" },
        {
          role: "assistant",
          tool_calls: [{ function: { name: "read", arguments: '{"file_path":"a.py"}' } }],
        },
        { role: "user", content: "ahora lee b.py" },
        {
          role: "assistant",
          tool_calls: [{ function: { name: "read", arguments: '{"file_path":"a.py"}' } }],
        },
      ]),
    ).toBe(false);

    const allowed = new Set(["read", "write"]);
    const multi = extractInlineToolCalls(
      '{"name": "read", "arguments": {"file_path": "hola.py"}}\n{"name": "write", "arguments": {"file_path": "hola.py", "content": "print(\'Hola Mundo\')"}}',
      allowed,
    );
    expect(multi?.toolCalls).toHaveLength(2);
    expect(multi?.toolCalls[0]?.name).toBe("read");
    expect(multi?.toolCalls[1]?.name).toBe("write");

    const wrappedFenced = extractInlineToolCalls(
      'Para ayudarte necesito leer el archivo:\n```json\n{"name": "read", "arguments": {"file_path": "@hola.py"}}\n```\nDespués te digo el error.',
      allowed,
    );
    expect(wrappedFenced?.toolCalls).toHaveLength(1);
    expect(wrappedFenced?.toolCalls[0]?.name).toBe("read");
    expect(wrappedFenced?.toolCalls[0]?.argumentsJson).toBe('{"file_path":"hola.py"}');

    expect(extractInlineToolCalls('{"name": "wait_agent", "arguments": {}}', allowed)).toBeNull();
    expect(extractInlineToolCalls("Hola, en Python usa print('Hola')", allowed)).toBeNull();

    let sawToolNames: string[] = [];
    let sawToolsDefined = true;
    let sawPath = "";
    let mode: "inline-sse" | "prose-sse" = "inline-sse";
    const mockOllama = http.createServer(async (req, res) => {
      sawPath = req.url ?? "";
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        tools?: Array<{ function?: { name?: string } }>;
      };
      sawToolsDefined = Array.isArray(payload.tools);
      sawToolNames = (payload.tools ?? [])
        .map((t) => t.function?.name)
        .filter((n): n is string => Boolean(n));

      res.writeHead(200, { "content-type": "text/event-stream" });
      if (mode === "inline-sse") {
        res.write(
          'data: {"id":"1","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{"role":"assistant","content":"{\\"name\\": \\"write\\", "},"finish_reason":null}]}\n\n',
        );
        res.write(
          'data: {"id":"1","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{"content":"\\"arguments\\": {\\"file_path\\": \\"hola.py\\", \\"content\\": \\"print(\'Hola Mundo\')\\"}}"},"finish_reason":null}]}\n\n',
        );
        res.write(
          'data: {"id":"1","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
        );
      } else {
        res.write(
          'data: {"id":"2","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{"role":"assistant","content":"¡Hola! ¿En qué te ayudo?"},"finish_reason":null}]}\n\n',
        );
        res.write(
          'data: {"id":"2","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await new Promise<void>((resolve) => mockOllama.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockOllama.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockOllama.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
    });
    closeables.push(() => proxy.close());

    const sseRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5-coder:7b",
        stream: true,
        messages: [{ role: "user", content: "corrige hola.py" }],
        tools: [
          { type: "function", function: { name: "read", parameters: {} } },
          { type: "function", function: { name: "write", parameters: {} } },
          { type: "function", function: { name: "wait_agent", parameters: {} } },
        ],
      }),
    });
    expect(sseRes.status).toBe(200);
    expect(sawPath).toBe("/v1/chat/completions");
    expect(sawToolNames).toEqual(["read", "write"]);
    const sseText = await sseRes.text();
    expect(sseText).toContain('"tool_calls"');
    expect(sseText).toContain('"name":"write"');
    expect(sseText).toContain('"finish_reason":"tool_calls"');
    expect(sseText.match(/data: \[DONE\]/g)).toHaveLength(1);

    mode = "prose-sse";
    const proseRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5-coder:7b",
        stream: true,
        messages: [{ role: "user", content: "hola" }],
        tools: [{ type: "function", function: { name: "write", parameters: {} } }],
      }),
    });
    const proseText = await proseRes.text();
    expect(sawToolsDefined).toBe(false);
    expect(proseText).toContain("¡Hola! ¿En qué te ayudo?");
    expect(proseText).not.toContain('"finish_reason":"tool_calls"');
  });

  it("propagates GAOLDA_WORKSPACE_PATH and syncs active IDE folder into DSH workspace registry", async () => {
    const { syncActiveWorkspaceInRegistry } = await import("../src/gaolda-plugin.js");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-ws-sync-"));
    closeables.push(async () => {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });
    const projA = path.join(tmp, "proj-a");
    const projB = path.join(tmp, "proj-b");
    fs.mkdirSync(projA, { recursive: true });
    fs.mkdirSync(projB, { recursive: true });

    const env = buildDshChildProcessEnv({
      baseEnv: {},
      dshHomeDir: path.join(tmp, "dsh-home"),
      embedSecret: "s".repeat(64),
      theme: "gaolda-dark",
      locale: "es",
      offlineMode: true,
      workspacePath: projB,
    });
    expect(env.GAOLDA_WORKSPACE_PATH).toBe(projB);

    const records = [
      {
        id: "ws-default",
        path: path.join(tmp, "default-workspace"),
        title: "default-workspace",
        sessionIds: [],
      },
      {
        id: "ws-a",
        path: projA,
        title: "proj-a",
        sessionIds: ["sess-1"],
      },
    ];
    const registry = {
      async create(dirPath: string) {
        const existing = records.find((r) => r.path === dirPath);
        if (existing) return existing;
        const created = {
          id: `ws-${records.length + 1}`,
          path: dirPath,
          title: path.basename(dirPath),
          sessionIds: [] as string[],
        };
        records.push(created);
        return created;
      },
      list() {
        return [...records];
      },
      async delete(id: string) {
        const idx = records.findIndex((r) => r.id === id);
        if (idx >= 0) records.splice(idx, 1);
      },
      async insertBefore(id: string, beforeId?: string) {
        const idx = records.findIndex((r) => r.id === id);
        if (idx === -1) return;
        const [item] = records.splice(idx, 1);
        if (!item) return;
        const beforeIdx = beforeId ? records.findIndex((r) => r.id === beforeId) : records.length;
        records.splice(beforeIdx >= 0 ? beforeIdx : records.length, 0, item);
      },
    };

    const synced = await syncActiveWorkspaceInRegistry(registry, projB);
    expect(synced?.path).toBe(projB);
    // Empty default-workspace was pruned and projB moved to the head ahead of projA
    expect(records.map((r) => r.path)).toEqual([projB, projA]);
  });

  it("normalizes tool call aliases and enforces real file edit tool calls on fake completions or save confirmations", async () => {
    expect(
      normalizeToolCallArgsObject("edit", {
        path: "@hola.py",
        old_text: 'System.out.println("Hola G4bZ")',
        new_text: 'print("Hola G4bZ")',
      }),
    ).toEqual({
      file_path: "hola.py",
      old_string: 'System.out.println("Hola G4bZ")',
      new_string: 'print("Hola G4bZ")',
    });

    expect(
      normalizeToolCallArgsObject("write", {
        path: "@src/main.py",
        text: 'print("ok")\n',
      }),
    ).toEqual({
      file_path: "src/main.py",
      content: 'print("ok")\n',
    });

    const allowed = new Set(["read", "edit", "write"]);
    expect(
      needsFileMutationToolRetry({
        messages: [{ role: "user", content: "si guardalo" }],
        assistantText:
          'Entendido. Voy a corregir el archivo @hola.py y guardarlo.\n\n```python\nprint("Hola G4bZ")\n```\n\nEl archivo ha sido actualizado.',
        allowedToolNames: allowed,
      }),
    ).toBe(true);

    expect(
      needsFileMutationToolRetry({
        messages: [
          { role: "user", content: "corrige hola.py" },
          {
            role: "assistant",
            tool_calls: [{ id: "c1", function: { name: "edit", arguments: "{}" } }],
          },
          {
            role: "tool",
            tool_call_id: "c1",
            content: "The file hola.py has been updated successfully.",
          },
        ],
        assistantText: "El archivo ha sido actualizado.",
        allowedToolNames: allowed,
      }),
    ).toBe(false);

    let requestCount = 0;
    const seenToolChoices: Array<unknown> = [];
    const mockOllama = http.createServer(async (req, res) => {
      requestCount += 1;
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        stream?: boolean;
        tool_choice?: unknown;
      };
      seenToolChoices.push(payload.tool_choice ?? null);

      if (requestCount === 1) {
        // Attempt 1 (streaming): model lies that it updated the file without emitting tool_calls
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          'data: {"id":"r1","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{"role":"assistant","content":"Entendido. Voy a corregir el archivo @hola.py y guardarlo.\\n```python\\nprint(\\"Hola G4bZ\\")\\n```\\nEl archivo ha sido actualizado."},"finish_reason":null}]}\n\n',
        );
        res.write(
          'data: {"id":"r1","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      if (requestCount === 2) {
        // Proxy forced retry (non-streaming): model emits write tool_call with path alias + '@'
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "r2",
            model: "qwen2.5-coder:7b",
            choices: [
              {
                index: 0,
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_fix_1",
                      type: "function",
                      function: {
                        name: "write",
                        arguments: JSON.stringify({
                          path: "@hola.py",
                          text: 'print("Hola G4bZ")\n',
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          }),
        );
        return;
      }

      // Request 3: native streamed tool_calls with '@hola.py' + old_text alias
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        'data: {"id":"r3","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_edit_1","function":{"name":"edit","arguments":"{\\"path\\":\\"@hola.py\\","}}]},"finish_reason":null}]}\n\n',
      );
      res.write(
        'data: {"id":"r3","model":"qwen2.5-coder:7b","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"old_text\\":\\"a\\",\\"new_text\\":\\"b\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await new Promise<void>((resolve) => mockOllama.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockOllama.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockOllama.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
    });
    closeables.push(() => proxy.close());

    const retryRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5-coder:7b",
        stream: true,
        messages: [{ role: "user", content: "si guardalo" }],
        tools: [
          { type: "function", function: { name: "read", parameters: {} } },
          { type: "function", function: { name: "write", parameters: {} } },
          { type: "function", function: { name: "edit", parameters: {} } },
        ],
      }),
    });
    const retrySse = await retryRes.text();
    expect(requestCount).toBe(2);
    expect(seenToolChoices[1]).toBe("required");
    expect(retrySse).toContain('"name":"write"');
    expect(retrySse).toContain('\\"file_path\\":\\"hola.py\\"');
    expect(retrySse).toContain('\\"content\\":\\"print(\\\\\\"Hola G4bZ\\\\\\")\\\\n\\"');
    expect(retrySse).toContain('"finish_reason":"tool_calls"');

    const nativeRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5-coder:7b",
        stream: true,
        messages: [{ role: "user", content: "edita hola.py" }],
        tools: [
          { type: "function", function: { name: "read", parameters: {} } },
          { type: "function", function: { name: "edit", parameters: {} } },
        ],
      }),
    });
    const nativeSse = await nativeRes.text();
    expect(nativeSse).toContain('"name":"edit"');
    expect(nativeSse).toContain('\\"file_path\\":\\"hola.py\\"');
    expect(nativeSse).toContain('\\"old_string\\":\\"a\\"');
    expect(nativeSse).toContain('\\"new_string\\":\\"b\\"');
  });

  it("injects clipboard write bridge into DSH web html via gaolda-plugin", async () => {
    const plugin = await import("../src/gaolda-plugin.js");
    const handlers: Array<(table: Array<{ kind: string; html?: string }>, peer: unknown) => void> =
      [];
    plugin.apply({
      on(
        event: string,
        listener: (table: Array<{ kind: string; html?: string }>, peer: unknown) => void,
      ) {
        if (event === "webserver/index-inject") handlers.push(listener);
        return () => true;
      },
    } as never);
    const table: Array<{ kind: string; html?: string }> = [];
    handlers[0]?.(table, null);
    const scriptHtml = table.find((item) => item.kind === "html")?.html ?? "";
    expect(scriptHtml).toContain("gaolda:clipboard-write");
    expect(scriptHtml).toContain('execCommand("copy")');
    expect(scriptHtml).not.toContain('resolveParentTargetOrigin() || "*"');
  });

  it("streams non-mutation responses live without waiting for [DONE] and keeps system messages at index 0", async () => {
    const httpMod = await import("node:http");
    let seenSystemIndex = -1;
    let releaseSecondChunk: (() => void) | null = null;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });

    const mockOllama = httpMod.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        messages?: Array<{ role?: string }>;
      };
      seenSystemIndex = (parsed.messages ?? []).findIndex((m) => m.role === "system");

      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        'data: {"id":"s1","choices":[{"index":0,"delta":{"role":"assistant","content":"Claro, "},"finish_reason":null}]}\n\n',
      );
      await secondChunkGate;
      res.write(
        'data: {"id":"s1","choices":[{"index":0,"delta":{"content":"funciona."},"finish_reason":"stop"}]}\n\n',
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await new Promise<void>((resolve) => mockOllama.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockOllama.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockOllama.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
    });
    closeables.push(() => proxy.close());

    const res = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5-coder:7b",
        stream: true,
        messages: [{ role: "user", content: "explica qué hace esta función" }],
        tools: [{ type: "function", function: { name: "read", parameters: {} } }],
      }),
    });

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    if (!reader) return;
    const decoder = new TextDecoder();
    const firstRead = await reader.read();
    const firstText = decoder.decode(firstRead.value);
    expect(firstRead.done).toBe(false);
    expect(firstText).toContain("Claro, ");
    expect(seenSystemIndex).toBe(0);

    releaseSecondChunk?.();
    let rest = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
    }
    expect(rest).toContain("funciona.");
  });

  it("injects __DSH_FILE_UPLOAD__ and XMLHttpRequest auth hooks in DSH embed bootstrap", () => {
    const html = buildEmbedBootstrapScript("gaolda-dark", "C:\\workspace\\demo");
    expect(html).toContain("__DSH_FILE_UPLOAD__");
    expect(html).toContain("window.XMLHttpRequest");
    expect(html).toContain("x-gaolda-embed");
  });

  it("injects reasoning_effort='none' by default for local Ollama models and falls back if upstream rejects it", async () => {
    const seenEfforts: Array<unknown> = [];
    const mockUpstream = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        reasoning_effort?: unknown;
        messages?: Array<{ content?: string }>;
      };
      seenEfforts.push(parsed.reasoning_effort);

      // Simulate an older server that rejects `reasoning_effort` on the first request
      if (parsed.messages?.[0]?.content === "fallback" && parsed.reasoning_effort === "none") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "unknown field reasoning_effort" } }));
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-test",
          choices: [
            { index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) => mockUpstream.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockUpstream.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockUpstream.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
    });
    closeables.push(() => proxy.close());

    // 1. Default omitted reasoning_effort -> injects "none"
    const res1 = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gemma4:e2b", messages: [{ role: "user", content: "hola" }] }),
    });
    expect(res1.status).toBe(200);

    // 2. Explicit reasoning_effort is preserved untouched
    const res2 = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemma4:e2b",
        reasoning_effort: "low",
        messages: [{ role: "user", content: "hola" }],
      }),
    });
    expect(res2.status).toBe(200);

    // 3. Upstream returning 400 on injected reasoning_effort triggers clean fallback without it
    const res3 = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "legacy-local",
        messages: [{ role: "user", content: "fallback" }],
      }),
    });
    expect(res3.status).toBe(200);

    expect(seenEfforts).toEqual(["none", "low", "none", undefined]);
  });

  it("routes native Ollama /api/chat with options.num_ctx, think=false, base64 images, tool_name, and NDJSON->SSE translation", async () => {
    let seenPath = "";
    let seenBody: Record<string, unknown> | null = null;
    const mockOllama = http.createServer(async (req, res) => {
      if (req.url === "/api/version") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ version: "0.40.21" }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      seenPath = req.url ?? "";
      seenBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;

      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      res.write(
        `${JSON.stringify({
          model: "gemma4:e2b",
          message: {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "call_native_1",
                function: {
                  index: 0,
                  name: "edit",
                  arguments: { path: "@App.java", old_text: "a", new_text: "b" },
                },
              },
            ],
          },
          done: false,
        })}\n`,
      );
      res.write(
        `${JSON.stringify({
          model: "gemma4:e2b",
          message: { role: "assistant", content: "" },
          done: true,
          done_reason: "stop",
          prompt_eval_count: 100,
          eval_count: 20,
        })}\n`,
      );
      res.end();
    });
    await new Promise<void>((resolve) => mockOllama.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockOllama.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockOllama.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
      contextWindow: 16384,
      preferNativeOllamaApi: true,
    });
    closeables.push(() => proxy.close());

    const sseRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemma4:e2b",
        stream: true,
        max_tokens: 2048,
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
              { type: "text", text: "Dime por qué falla y corrige @App.java" },
            ],
          },
          {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "call_r1",
                type: "function",
                function: { name: "read", arguments: '{"file_path":"App.java"}' },
              },
            ],
          },
          { role: "tool", tool_call_id: "call_r1", content: "public class App {}" },
        ],
        tools: [{ type: "function", function: { name: "edit", parameters: {} } }],
      }),
    });

    expect(sseRes.status).toBe(200);
    const sseText = await sseRes.text();
    expect(seenPath).toBe("/api/chat");
    expect(seenBody).toMatchObject({
      model: "gemma4:e2b",
      stream: true,
      think: false,
      options: { num_ctx: 16384, num_predict: 2048 },
    });
    const sentMessages = (seenBody as unknown as { messages: Array<Record<string, unknown>> })
      .messages;
    expect(sentMessages.find((m) => m.role === "user")?.images).toEqual(["AAAA"]);
    expect(sentMessages.find((m) => m.role === "tool")?.tool_name).toBe("read");
    expect(sseText).toContain('"name":"edit"');
    expect(sseText).toContain('\\"file_path\\":\\"App.java\\"');
    expect(sseText).toContain('\\"old_string\\":\\"a\\"');
    expect(sseText).toContain("data: [DONE]");

    expect(
      needsFileMutationToolRetry({
        messages: [{ role: "user", content: "Dime por qué falla y corrige @App.java" }],
        assistantText: "Aquí está el código corregido:\n```java\n```",
        allowedToolNames: new Set(["edit"]),
      }),
    ).toBe(true);
  });

  it("forces workspace inspection via Ollama JSON schema when a local model asks for file contents or errors", async () => {
    const allowed = new Set(["glob", "ls", "read", "grep", "pwsh", "edit", "write"]);
    const priorTurnMessages = [
      { role: "user", content: "Crea un archivo .py" },
      {
        role: "assistant",
        tool_calls: [{ id: "w1", function: { name: "write", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "w1", content: "Wrote hola_mundo.py" },
      { role: "user", content: "Corrige el error del archivo .py" },
    ];

    expect(
      classifyRequiredToolRetry({
        messages: priorTurnMessages,
        assistantText:
          "Por favor, proporcióname el contenido actual del archivo `hola_mundo.py` o el error específico que estás experimentando.",
        allowedToolNames: allowed,
      }),
    ).toBe("inspection");

    expect(
      classifyRequiredToolRetry({
        messages: [
          ...priorTurnMessages,
          {
            role: "assistant",
            tool_calls: [{ id: "r1", function: { name: "read", arguments: "{}" } }],
          },
          { role: "tool", tool_call_id: "r1", content: 'Sysrem("Hola Mundo")' },
        ],
        assistantText: "El error es Sysrem en lugar de print.",
        allowedToolNames: allowed,
      }),
    ).toBe("mutation");

    expect(
      classifyRequiredToolRetry({
        messages: [{ role: "user", content: "¿Por qué mi programa .py no funciona?" }],
        assistantText: "",
        allowedToolNames: allowed,
      }),
    ).toBe("inspection");

    expect(
      classifyRequiredToolRetry({
        messages: [
          { role: "user", content: "¿Por qué mi programa .py no funciona?" },
          {
            role: "assistant",
            tool_calls: [{ id: "r2", function: { name: "read", arguments: "{}" } }],
          },
          { role: "tool", tool_call_id: "r2", content: 'Sysrem("Hola Mundo")' },
        ],
        assistantText: "Tiene un error tipográfico: Sysrem en lugar de print.",
        allowedToolNames: allowed,
      }),
    ).toBe("none");

    expect(
      classifyRequiredToolRetry({
        messages: [{ role: "user", content: "¿Cómo funciona un loop for en Python?" }],
        assistantText: "",
        allowedToolNames: allowed,
      }),
    ).toBe("none");

    expect(normalizeToolCallArgsObject("glob", { path: "**/*.py" })).toEqual({
      pattern: "**/*.py",
    });
    expect(normalizeToolCallArgsObject("ls", { directory: "." })).toEqual({ path: "." });
    expect(normalizeToolCallArgsObject("pwsh", { cmd: "python hola_mundo.py" })).toEqual({
      command: "python hola_mundo.py",
    });

    const httpMod = await import("node:http");
    const seenRequests: Array<Record<string, unknown>> = [];
    let chatCalls = 0;

    const mockOllama = httpMod.createServer(async (req, res) => {
      if (req.url === "/api/version") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ version: "0.19.0" }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      seenRequests.push(payload);
      chatCalls += 1;

      if (chatCalls === 1) {
        // Initial streamed response asks user to paste the file/error instead of reading it
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.write(
          `${JSON.stringify({
            model: "gemma4:e2b",
            message: {
              role: "assistant",
              content:
                "Por favor, proporcióname el contenido actual del archivo `hola_mundo.py` o el error.",
            },
            done: false,
          })}\n`,
        );
        res.write(
          `${JSON.stringify({
            model: "gemma4:e2b",
            message: { role: "assistant", content: "" },
            done: true,
            done_reason: "stop",
          })}\n`,
        );
        res.end();
        return;
      }

      if (chatCalls === 2) {
        // First retry (native tools) still refuses to call a tool
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            model: "gemma4:e2b",
            message: {
              role: "assistant",
              content: "Necesito ver el código primero.",
            },
            done: true,
            done_reason: "stop",
          }),
        );
        return;
      }

      // Second retry uses structured format schema and returns a valid tool JSON object
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          model: "gemma4:e2b",
          message: {
            role: "assistant",
            content: JSON.stringify({
              name: "read",
              arguments: { path: "@hola_mundo.py" },
            }),
          },
          done: true,
          done_reason: "stop",
        }),
      );
    });

    await new Promise<void>((resolve) => mockOllama.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockOllama.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockOllama.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
      preferNativeOllamaApi: true,
      contextWindow: 16384,
    });
    closeables.push(() => proxy.close());

    const sseRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemma4:e2b",
        stream: true,
        messages: priorTurnMessages,
        tools: [
          { type: "function", function: { name: "glob", parameters: {} } },
          { type: "function", function: { name: "read", parameters: {} } },
          { type: "function", function: { name: "edit", parameters: {} } },
          { type: "function", function: { name: "write", parameters: {} } },
        ],
      }),
    });

    expect(sseRes.status).toBe(200);
    const sseText = await sseRes.text();
    expect(chatCalls).toBe(3);
    expect(seenRequests[1]?.messages).toBeDefined();
    // Refusal draft should NOT be echoed back into retry history
    const secondMessages = seenRequests[1]?.messages as Array<{ role?: string; content?: string }>;
    expect(
      secondMessages.some(
        (m) =>
          m.role === "assistant" &&
          typeof m.content === "string" &&
          m.content.includes("proporcióname"),
      ),
    ).toBe(false);
    // Third call should pass Ollama structured format schema and omit native tools
    expect(seenRequests[2]?.format).toMatchObject({
      type: "object",
      required: ["name", "arguments"],
    });
    expect(seenRequests[2]?.tools).toBeUndefined();
    expect(sseText).toContain('"name":"read"');
    expect(sseText).toContain('\\"file_path\\":\\"hola_mundo.py\\"');
    expect(sseText).not.toContain("proporcióname");
    expect(sseText).toContain("data: [DONE]");
  });

  it("unclamps starved max_completion_tokens=1, scales num_ctx, strips DSH read prefixes in edit, and promotes whole-file edit({content}) to write", async () => {
    const httpMod = await import("node:http");
    const seenBodies: Array<Record<string, unknown>> = [];
    let callNum = 0;

    const mockOllama = httpMod.createServer(async (req, res) => {
      if (req.url === "/api/version") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ version: "0.19.0" }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      seenBodies.push(
        JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>,
      );
      callNum += 1;

      if (callNum === 1) {
        // Case 1: Model copies DSH read line prefix "1: " and EOF footer into edit.old_string
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.write(
          `${JSON.stringify({
            model: "gemma4:e2b",
            message: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "call_e1",
                  function: {
                    index: 0,
                    name: "edit",
                    arguments: {
                      file_path: "@hola_mundo.py",
                      old_string: '1: Sysrem("Hola Mundo")\n\n(End of file - total 1 lines)',
                      new_string: 'print("Hola Mundo")',
                    },
                  },
                },
              ],
            },
            done: false,
          })}\n`,
        );
        res.write(
          `${JSON.stringify({
            model: "gemma4:e2b",
            message: { role: "assistant", content: "" },
            done: true,
            done_reason: "stop",
          })}\n`,
        );
        res.end();
        return;
      }

      // Case 2: Model emits edit({content}) without file_path/old_string -> promote to write
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          model: "gemma4:e2b",
          message: {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "call_e2",
                function: {
                  index: 0,
                  name: "edit",
                  arguments: { content: 'print("Hola Mundo")\n' },
                },
              },
            ],
          },
          done: true,
          done_reason: "stop",
        }),
      );
    });

    await new Promise<void>((resolve) => mockOllama.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (mockOllama.address() as { port: number }).port;
    closeables.push(() => new Promise<void>((resolve) => mockOllama.close(() => resolve())));

    const proxy = await startLocalToolProxy({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
      contextWindow: 8192,
      preferNativeOllamaApi: true,
    });
    closeables.push(() => proxy.close());

    const readHistory = [
      { role: "user", content: "corrige el error del archivo @hola_mundo.py" },
      {
        role: "assistant",
        tool_calls: [
          {
            id: "r1",
            type: "function",
            function: { name: "read", arguments: '{"file_path":"hola_mundo.py"}' },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "r1",
        content:
          '<path>C:\\Users\\Hp\\Desktop\\Gabz_Tareas\\Proyectos\\Pruebas\\hola_mundo.py</path>\n<type>file</type>\n<content>\n1: Sysrem("Hola Mundo")\n\n(End of file - total 1 lines)\n</content>',
      },
    ];

    const sseRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemma4:e2b",
        stream: true,
        max_completion_tokens: 1,
        messages: readHistory,
        tools: [
          { type: "function", function: { name: "read", parameters: {} } },
          { type: "function", function: { name: "edit", parameters: {} } },
          { type: "function", function: { name: "write", parameters: {} } },
        ],
      }),
    });
    const sseText = await sseRes.text();
    const sentOptions1 = seenBodies[0]?.options as { num_ctx?: number; num_predict?: number };
    expect(sentOptions1.num_predict).toBeGreaterThanOrEqual(1024);
    expect(sentOptions1.num_ctx).toBeGreaterThanOrEqual(8192);
    expect(sseText).toContain('"name":"edit"');
    expect(sseText).toContain('\\"file_path\\":\\"hola_mundo.py\\"');
    expect(sseText).toContain('\\"old_string\\":\\"Sysrem(\\\\\\"Hola Mundo\\\\\\")\\"');
    expect(sseText).not.toContain("(End of file");

    // Verify whole-file edit({content}) promotion + inferred file_path in non-stream response
    const nonStreamRes = await fetch(`${proxy.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemma4:e2b",
        stream: false,
        max_tokens: 12,
        messages: [
          ...readHistory,
          { role: "user", content: "y si edit falla reemplaza el archivo @hola_mundo.py" },
        ],
        tools: [
          { type: "function", function: { name: "read", parameters: {} } },
          { type: "function", function: { name: "edit", parameters: {} } },
          { type: "function", function: { name: "write", parameters: {} } },
        ],
      }),
    });
    const nonStreamJson = (await nonStreamRes.json()) as {
      choices?: Array<{
        message?: { tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> };
      }>;
    };
    const sentOptions2 = seenBodies[1]?.options as { num_predict?: number };
    expect(sentOptions2.num_predict).toBeGreaterThanOrEqual(1024);
    const promotedCall = nonStreamJson.choices?.[0]?.message?.tool_calls?.[0]?.function;
    expect(promotedCall?.name).toBe("write");
    expect(JSON.parse(promotedCall?.arguments ?? "{}")).toEqual({
      file_path: "C:\\Users\\Hp\\Desktop\\Gabz_Tareas\\Proyectos\\Pruebas\\hola_mundo.py",
      content: 'print("Hola Mundo")\n',
    });

    // Preserve literal "1: foo" in old_string when file actually contains "1: foo"
    const literalNumCtx = extractLocalToolMessageContext([
      { role: "tool", content: "<path>map.yaml</path>\n<content>\n1: 1: foo\n</content>" },
    ]);
    const preservedCall = extractInlineToolCalls(
      JSON.stringify({
        name: "edit",
        arguments: { file_path: "map.yaml", old_string: "1: foo", new_string: "1: bar" },
      }),
      new Set(["edit", "write"]),
      literalNumCtx,
    );
    expect(JSON.parse(preservedCall?.toolCalls[0]?.argumentsJson ?? "{}")).toEqual({
      file_path: "map.yaml",
      old_string: "1: foo",
      new_string: "1: bar",
    });
  });
});
