import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AgentHostProcess,
  GAOLDA_DISABLED_DSH_PLUGINS,
  LazyAgentHostController,
  buildGaoldaDshPatchYaml,
  extractDshAuthCookiePair,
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
    expect(onlineYaml).toContain("- id: ui-creation-recommendations\n  disabled: true");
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
});
