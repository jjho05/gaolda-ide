import fs from "node:fs";
import path from "node:path";

/**
 * Exact Cordis plugin IDs disabled in Gaolda's DeepSeek Harness (`dsh`) runtime
 * to guarantee zero outbound telemetry, zero mandatory cloud accounts, lean RAM
 * on 8 GB Eco laptops, and pure Gaolda branding.
 */
export const GAOLDA_DISABLED_DSH_PLUGINS = [
  "otel",
  "session-telemetry-otel",
  "desktop-product-telemetry",
  "product-analytics",
  "session-log-deepseek",
  "plugin-package-inventory-deepseek",
  "deepseek-account",
  "llm-deepseek",
  "llm-deepseek-account",
  "ui-settings-account",
  "ui-account-notifications",
  "ui-brand-official",
  "ui-plugin-manager",
  "ui-schedule",
  "ui-goal",
  "ui-settings-web-search",
  "message-feedback",
  "ui-message-feedback",
  "command-feedback",
  "web-search-deepseek",
  "web-deepseek-api",
  "office-kit",
  "skill-office",
  "tool-office",
  "client-hmr",
  // First-turn token trim & zero unsolicited new-chat suggestions
  // Note: goal/goal-round-driver stay enabled because dsh-web-app presets
  // (standard, ptc, cordis) mount command-goal and tool-goal requiring `goals`.
  "session-title-llm",
  "tool-plugin-manager",
  "cordis-inspect-providers",
  "schedule",
  "cordis-host-runner",
  "cordis-client-runner",
  "harness-dev-context",
] as const;

export const DSH_WELCOME_NOTICE_VERSION = "2026-09-28.1";

const POSIX_ENV_VAR_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: Guard YAML and URL values against control-character injection.
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const IPV4_LOOPBACK_REGEX =
  /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_MAPPED_LOOPBACK_HEX_REGEX = /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/;
const SAFE_YAML_KEY_REGEX = /^[A-Za-z0-9_.-]+$/;

export type DshWireApi =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";

export interface DshProviderModelEntry {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: Array<"text" | "image">;
}

/**
 * Secret-free provider route declaration consumed by `@deepseek-ai/dsh-llm-pi-ai`.
 * Cloud API keys MUST be passed exclusively via `apiKeyEnv` + child process environment variables.
 */
export interface DshProviderRoute {
  id: string;
  displayName?: string;
  api?: DshWireApi;
  baseUrl: string;
  apiKeyEnv?: string;
  cacheRetention?: "none" | "short" | "long";
  defaultContextWindow?: number;
  defaultMaxTokens?: number;
  headers?: Record<string, string>;
  models: DshProviderModelEntry[];
}

export interface DshDefaultAgentModel {
  provider: string;
  model: string;
}

export interface CompactionPolicySizing {
  headroomTokens: number;
  maxTokens: number;
  thresholdRatio: number;
  retainRatio: number;
}

/**
 * Computes safe proportional `compaction-basic` thresholds for any context window size
 * (from 4K/8K/16K local GGUFs up to 200K+ cloud models) so DSH never throws
 * `TargetPressureConfigError` / `MODEL_SWITCH_COMPACTION_FAILED`.
 */
export function computeCompactionPolicyForContext(contextWindow: number): CompactionPolicySizing {
  const safeCtx =
    Number.isFinite(contextWindow) && contextWindow > 0 ? Math.trunc(contextWindow) : 16384;
  if (safeCtx >= 65_536) {
    const headroomTokens = Math.min(8192, Math.floor(safeCtx * 0.12));
    return {
      headroomTokens,
      maxTokens: Math.min(4096, headroomTokens),
      thresholdRatio: 0.78,
      retainRatio: 0.16,
    };
  }
  const headroomTokens = Math.max(512, Math.min(3072, Math.floor(safeCtx * 0.2)));
  const maxTokens = Math.max(512, Math.min(2048, headroomTokens));
  return {
    headroomTokens,
    maxTokens,
    thresholdRatio: 0.75,
    retainRatio: 0.18,
  };
}

export interface GaoldaDshPatchOptions {
  /** Absolute path to the compiled `@gaolda/agent-harness` bridge plugin (`dist/gaolda-plugin.js`). */
  gaoldaPluginPath: string;
  /** Whether Modo Feria 100% Offline is active (disables outbound HTTP fetch tool and non-loopback routes). */
  offlineMode?: boolean;
  /** Active Gaolda theme (`gaolda-dark` | `gaolda-light`) mapped onto DSH's `ui-theme`. */
  theme?: "gaolda-dark" | "gaolda-light";
  /** Active Gaolda UI locale (`es` | `en`) mapped onto DSH's `locale`. */
  locale?: "es" | "en";
  /** Target OS platform used to prune unused shell tool schemas (defaults to `process.platform`). */
  platform?: NodeJS.Platform;
  /** Secret-free provider routes written into `@deepseek-ai/dsh-llm-pi-ai` (`id: llm-pi-ai`). */
  providerRoutes?: readonly DshProviderRoute[];
  /** Optional default provider/model selection applied to `agent-default-model`. */
  defaultAgentModel?: DshDefaultAgentModel;
  /** Optional trusted directories containing portable `SKILL.md` folders to expose inside DSH. */
  customSkillDirs?: readonly string[];
}

function isLoopbackUrlString(rawUrl: string): boolean {
  if (CONTROL_CHAR_REGEX.test(rawUrl)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const host = parsed.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  return (
    host === "localhost" ||
    host === "::1" ||
    host === "::ffff:127.0.0.1" ||
    IPV4_LOOPBACK_REGEX.test(host) ||
    IPV6_MAPPED_LOOPBACK_HEX_REGEX.test(host)
  );
}

function assertSafeScalar(value: string, label: string): string {
  if (typeof value !== "string" || value.length === 0 || CONTROL_CHAR_REGEX.test(value)) {
    throw new RangeError(`${label} must be a non-empty string without control characters`);
  }
  return value;
}

function formatYamlKey(key: string, label: string): string {
  assertSafeScalar(key, label);
  return SAFE_YAML_KEY_REGEX.test(key) ? key : JSON.stringify(key);
}

function validateRouteUrl(rawUrl: string, routeId: string): string {
  assertSafeScalar(rawUrl, `providerRoutes[${routeId}].baseUrl`);
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw new RangeError(`Invalid baseUrl for provider route "${routeId}"`, { cause: err });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new RangeError(`Unsupported scheme "${parsed.protocol}" in provider route "${routeId}"`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError(`Embedded credentials are not allowed in provider route "${routeId}"`);
  }
  return rawUrl;
}

/**
 * Validates and filters provider routes, enforcing strict Modo Feria loopback isolation
 * whenever `offlineMode` is active.
 */
export function filterDshProviderRoutes(
  routes: readonly DshProviderRoute[] | undefined,
  offlineMode: boolean,
): DshProviderRoute[] {
  if (!routes || routes.length === 0) {
    return [];
  }

  const out: DshProviderRoute[] = [];
  for (const route of routes) {
    assertSafeScalar(route.id, "providerRoute.id");
    validateRouteUrl(route.baseUrl, route.id);
    if (route.apiKeyEnv !== undefined && !POSIX_ENV_VAR_REGEX.test(route.apiKeyEnv)) {
      throw new RangeError(
        `providerRoute "${route.id}" apiKeyEnv must be a POSIX env var name, received "${route.apiKeyEnv}"`,
      );
    }
    if (offlineMode && !isLoopbackUrlString(route.baseUrl)) {
      continue;
    }
    out.push(route);
  }
  return out;
}

function appendProviderRoutesYaml(lines: string[], routes: readonly DshProviderRoute[]): void {
  if (routes.length === 0) {
    return;
  }

  lines.push("- id: llm-pi-ai", "  config:", "    providers:");
  for (const route of routes) {
    lines.push(`      ${formatYamlKey(route.id, "providerRoute.id")}:`);
    if (route.displayName !== undefined) {
      lines.push(
        `        displayName: ${JSON.stringify(assertSafeScalar(route.displayName, "displayName"))}`,
      );
    }
    if (route.api !== undefined) {
      lines.push(`        api: ${JSON.stringify(assertSafeScalar(route.api, "api"))}`);
    }
    lines.push(`        baseURL: ${JSON.stringify(route.baseUrl)}`);
    if (route.apiKeyEnv !== undefined) {
      lines.push(`        apiKeyEnv: ${JSON.stringify(route.apiKeyEnv)}`);
    } else if (isLoopbackUrlString(route.baseUrl)) {
      // Local loopback models (Ollama / LM Studio / llama-server) default to fast non-thinking
      // responses so simple turns ("hola", quick edits) complete in seconds on 8-16 GB machines.
      lines.push('        reasoning: "off"');
    }
    if (route.cacheRetention !== undefined) {
      lines.push(`        cacheRetention: ${JSON.stringify(route.cacheRetention)}`);
    }
    if (route.defaultContextWindow !== undefined) {
      lines.push(`        defaultContextWindow: ${Math.trunc(route.defaultContextWindow)}`);
    }
    if (route.defaultMaxTokens !== undefined) {
      lines.push(`        defaultMaxTokens: ${Math.trunc(route.defaultMaxTokens)}`);
    }
    if (route.headers && Object.keys(route.headers).length > 0) {
      lines.push("        headers:");
      for (const [headerName, headerValue] of Object.entries(route.headers)) {
        lines.push(
          `          ${formatYamlKey(headerName, "headerName")}: ${JSON.stringify(assertSafeScalar(headerValue, `header[${headerName}]`))}`,
        );
      }
    }
    if (route.models.length > 0) {
      lines.push("        models:");
      for (const model of route.models) {
        lines.push(`          - id: ${JSON.stringify(assertSafeScalar(model.id, "model.id"))}`);
        if (model.name !== undefined) {
          lines.push(
            `            name: ${JSON.stringify(assertSafeScalar(model.name, "model.name"))}`,
          );
        }
        if (model.contextWindow !== undefined) {
          lines.push(`            contextWindow: ${Math.trunc(model.contextWindow)}`);
        }
        if (model.maxTokens !== undefined) {
          lines.push(`            maxTokens: ${Math.trunc(model.maxTokens)}`);
        }
        if (model.input && model.input.length > 0) {
          lines.push(
            `            input: [${model.input.map((v) => JSON.stringify(v)).join(", ")}]`,
          );
        }
      }
    }
  }
  lines.push("");
}

function appendPresetStandardYaml(
  lines: string[],
  opts: {
    targetPlatform: NodeJS.Platform;
    offlineMode: boolean;
    effectiveRoutes: readonly DshProviderRoute[];
    minContextWindow: number;
    customSkillDirs: readonly string[];
  },
): void {
  const defaultPolicy = computeCompactionPolicyForContext(opts.minContextWindow);
  const prunerThresholdChars = opts.minContextWindow <= 16_384 ? 4096 : 8192;
  const prunerHeadChars = opts.minContextWindow <= 16_384 ? 2048 : 4096;
  const prunerTailChars = opts.minContextWindow <= 16_384 ? 512 : 1024;
  const isWin = opts.targetPlatform === "win32";
  const isLocalOnly =
    opts.effectiveRoutes.length > 0 &&
    opts.effectiveRoutes.every((route) => !route.apiKeyEnv && isLoopbackUrlString(route.baseUrl));

  lines.push(
    "# Override DSH preset-standard cleanly so nested agent plugins respect Gaolda persona,",
    "# isolated skills, proportional local/cloud compaction, and strict Offline Mode.",
    "- id: preset-standard",
    "  config:",
    "    id: standard",
    "    order: 1",
    "    plugins:",
    "      - id: persona",
    "        name: '@deepseek-ai/dsh-persona'",
    "        config:",
    "          prefix: >-",
    "            You are Gaolda Agent, a fast, concise local-first software engineering assistant powered by the {{model}} model.",
    "      - id: agent-instructions",
    "        name: '@deepseek-ai/dsh-agent-instructions'",
    "        config:",
    "          maxBytes: 32768",
    "      - id: time-context",
    "        name: '@deepseek-ai/dsh-time-context'",
    "      - id: tool-bash",
    "        name: '@deepseek-ai/dsh-tool-bash'",
    `        disabled: ${isWin ? "true" : "false"}`,
    "      - id: tool-pwsh",
    "        name: '@deepseek-ai/dsh-tool-pwsh'",
    `        disabled: ${isWin ? "false" : "true"}`,
    "      - id: tool-fs",
    "        name: '@deepseek-ai/dsh-tool-fs'",
    "        config:",
    "          applyPatch: false",
    "      - id: tool-fs-search",
    "        name: '@deepseek-ai/dsh-tool-fs-search'",
    "        config:",
    "          sampleOverCapGlobResults: false",
  );
  if (!isLocalOnly) {
    lines.push("      - id: tool-jobs", "        name: '@deepseek-ai/dsh-tool-jobs'");
  }
  lines.push(
    "      - id: skill-filesystem",
    "        name: '@deepseek-ai/dsh-skill-filesystem'",
    "        config:",
    "          includeDefaultRoots: false",
  );
  if (opts.customSkillDirs.length === 0) {
    lines.push("          customSkillDirs: []");
  } else {
    lines.push("          customSkillDirs:");
    for (const dir of opts.customSkillDirs) {
      lines.push(`            - ${JSON.stringify(assertSafeScalar(dir, "customSkillDir"))}`);
    }
  }
  lines.push(
    "      - id: tool-skill",
    "        name: '@deepseek-ai/dsh-tool-skill'",
    "      - id: planning",
    "        name: cordis:group",
    "        group: true",
    "        isolate:",
    "          planMode: true",
    "        config:",
    "          - id: plan-mode",
    "            name: '@deepseek-ai/dsh-plan-mode'",
    "            config:",
    "              section: >-",
    "                You are in plan mode. Inspect the repository thoroughly with read-only tools, propose a concise step-by-step engineering plan covering exact files and verification steps, and call exit_plan_mode for user approval before modifying files or running mutating commands.",
    "      - id: compaction",
    "        name: cordis:group",
    "        group: true",
    "        isolate:",
    "          compaction: true",
    "          toolResultPruner: true",
    "        config:",
    "          - id: compaction-basic",
    "            name: '@deepseek-ai/dsh-compaction-basic'",
    "            config:",
    "              auto: true",
    `              thresholdRatio: ${defaultPolicy.thresholdRatio}`,
    `              headroomTokens: ${defaultPolicy.headroomTokens}`,
    `              maxTokens: ${defaultPolicy.maxTokens}`,
    `              retainRatio: ${defaultPolicy.retainRatio}`,
  );

  const modelPolicies: Array<{
    provider: string;
    model: string;
    sizing: CompactionPolicySizing;
  }> = [];
  for (const route of opts.effectiveRoutes) {
    for (const model of route.models) {
      const ctx =
        model.contextWindow ?? route.defaultContextWindow ?? (route.apiKeyEnv ? 128_000 : 16_384);
      modelPolicies.push({
        provider: route.id,
        model: model.id,
        sizing: computeCompactionPolicyForContext(ctx),
      });
    }
  }

  if (modelPolicies.length > 0) {
    lines.push("              modelPolicies:");
    for (const mp of modelPolicies) {
      lines.push(
        `                - provider: ${JSON.stringify(mp.provider)}`,
        `                  model: ${JSON.stringify(mp.model)}`,
        `                  thresholdRatio: ${mp.sizing.thresholdRatio}`,
        `                  headroomTokens: ${mp.sizing.headroomTokens}`,
        `                  maxTokens: ${mp.sizing.maxTokens}`,
        `                  retainRatio: ${mp.sizing.retainRatio}`,
      );
    }
  }

  lines.push(
    "          - id: command-compact",
    "            name: '@deepseek-ai/dsh-command-compact'",
    "          - id: tool-result-pruner",
    "            name: '@deepseek-ai/dsh-compaction-tool-result-pruner'",
    "            config:",
    `              thresholdChars: ${prunerThresholdChars}`,
    `              headChars: ${prunerHeadChars}`,
    `              tailChars: ${prunerTailChars}`,
  );

  if (!isLocalOnly) {
    lines.push(
      "      - id: delegation",
      "        name: cordis:group",
      "        group: true",
      "        isolate:",
      "          workflowEngine: true",
      "        config:",
      "          - id: tool-subagent-control",
      "            name: '@deepseek-ai/dsh-tool-subagent-control'",
      "            config:",
      "              interrupt: false",
      "          - id: tool-subagent",
      "            name: '@deepseek-ai/dsh-tool-subagent'",
      "            config:",
      "              provider: spawn",
      "              toolName: subagent",
      "              modelSelection: true",
      "              modelDiscovery: true",
      "          - id: tool-subagent-fork",
      "            name: '@deepseek-ai/dsh-tool-subagent'",
      "            config:",
      "              provider: fork",
      "              toolName: subagent_fork",
      "          - id: workflow-ptc",
      "            name: '@deepseek-ai/dsh-workflow-ptc'",
      "            config:",
      "              provider: spawn",
      "          - id: tool-workflow",
      "            name: '@deepseek-ai/dsh-tool-workflow'",
      "      - id: tool-ask-user",
      "        name: '@deepseek-ai/dsh-tool-ask-user'",
      "      - id: tool-todo",
      "        name: '@deepseek-ai/dsh-tool-todo'",
      "        config:",
      "          allowParallelInProgress: true",
    );

    if (!opts.offlineMode) {
      lines.push(
        "      - id: tool-web",
        "        name: '@deepseek-ai/dsh-tool-web'",
        "        config:",
        "          fetch: true",
        "          searchTimeoutMs: 60000",
      );
    }

    lines.push("      - id: present", "        name: '@deepseek-ai/dsh-tool-present'");
  }
  lines.push("");
}

/**
 * Builds the Cordis patch YAML overlay passed to `dsh --profile web --patch <file>`.
 * Disables every telemetry/analytics/account/official-brand/office plugin, overrides
 * `preset-standard` cleanly (eliminating shadowed top-level patches), sets proportional
 * `compaction-basic` and `spill-policy` budgets for 8K/16K/32K local & cloud models,
 * locks DSH's theme/locale/onboarding to Gaolda's native shell, mounts secret-free
 * `@deepseek-ai/dsh-llm-pi-ai` provider routes (`apiKeyEnv` only), and inserts Gaolda's bridge plugin.
 */
export function buildGaoldaDshPatchYaml(opts: GaoldaDshPatchOptions): string {
  const disabledIds: string[] = [...GAOLDA_DISABLED_DSH_PLUGINS];
  const targetPlatform = opts.platform ?? process.platform;
  if (targetPlatform === "win32") {
    disabledIds.push("tool-bash");
  } else {
    disabledIds.push("tool-pwsh");
  }
  if (opts.offlineMode) {
    disabledIds.push("web-fetch-http");
    disabledIds.push("tool-web");
  }

  const dshThemePref = opts.theme === "gaolda-light" ? "light" : "dark";
  const dshLocalePref = opts.locale === "en" ? "en" : "es";
  const effectiveRoutes = filterDshProviderRoutes(opts.providerRoutes, opts.offlineMode === true);

  const detectedWindows: number[] = [];
  for (const route of effectiveRoutes) {
    for (const model of route.models) {
      const ctx = model.contextWindow ?? route.defaultContextWindow;
      if (typeof ctx === "number" && ctx > 0) {
        detectedWindows.push(ctx);
      }
    }
  }
  const minContextWindow = detectedWindows.length > 0 ? Math.min(...detectedWindows) : 16_384;
  const maxInlineSpillTokens = Math.max(1024, Math.min(4000, Math.floor(minContextWindow * 0.25)));

  const lines: string[] = [
    "# Auto-generated by @gaolda/agent-harness — Gaolda zero-telemetry overlay",
    "- id: system-prompt",
    "  config:",
    "    personaPrefix: >-",
    "      You are Gaolda Agent, a fast, concise local-first software engineering assistant powered by the {{model}} model.",
    "",
    "# Prevent global ~/.agents/skills dump from bloating first-turn context on local/cloud models",
    "- id: skill-filesystem",
    "  config:",
    "    includeDefaultRoots: false",
    "    customSkillDirs: []",
    "",
    "# Bound inline tool outputs proportionally to the smallest active context window",
    "- id: spill-policy",
    "  config:",
    `    maxInlineTokens: ${maxInlineSpillTokens}`,
    "",
    "- id: ui-theme",
    "  config:",
    `    preference: ${dshThemePref}`,
    "",
    "- id: locale",
    "  config:",
    `    preference: ${dshLocalePref}`,
    "",
    "- id: ui-settings-general",
    "  config:",
    `    welcomeNoticeVersion: ${JSON.stringify(DSH_WELCOME_NOTICE_VERSION)}`,
    "",
    "- id: ui-settings-models",
    "  config:",
    "    credentialOnboarding: false",
    "",
  ];

  appendPresetStandardYaml(lines, {
    targetPlatform,
    offlineMode: opts.offlineMode === true,
    effectiveRoutes,
    minContextWindow,
    customSkillDirs: opts.customSkillDirs ?? [],
  });

  appendProviderRoutesYaml(lines, effectiveRoutes);

  if (opts.defaultAgentModel) {
    const allowedDefault =
      !opts.offlineMode || effectiveRoutes.some((r) => r.id === opts.defaultAgentModel?.provider);
    const fallbackRoute = effectiveRoutes[0];
    const resolvedDefault = allowedDefault
      ? opts.defaultAgentModel
      : fallbackRoute?.models[0]
        ? { provider: fallbackRoute.id, model: fallbackRoute.models[0].id }
        : null;

    if (resolvedDefault) {
      lines.push(
        "- id: agent-default-model",
        "  config:",
        `    provider: ${JSON.stringify(assertSafeScalar(resolvedDefault.provider, "defaultAgentModel.provider"))}`,
        `    model: ${JSON.stringify(assertSafeScalar(resolvedDefault.model, "defaultAgentModel.model"))}`,
        "",
      );
    }
  }

  for (const id of disabledIds) {
    lines.push(`- id: ${id}`, "  disabled: true");
  }

  lines.push(
    "",
    "- insert:",
    "    - id: gaolda-bridge",
    `      name: ${JSON.stringify(opts.gaoldaPluginPath)}`,
    "",
  );

  return `${lines.join("\n")}\n`;
}

/**
 * Writes the Gaolda Cordis patch YAML into `dshHomeDir` with private owner-only permissions.
 */
export function writeGaoldaDshPatchFile(dshHomeDir: string, opts: GaoldaDshPatchOptions): string {
  fs.mkdirSync(dshHomeDir, { recursive: true, mode: 0o700 });
  const patchPath = path.join(dshHomeDir, "gaolda-dsh.patch.yml");
  const content = buildGaoldaDshPatchYaml(opts);
  fs.writeFileSync(patchPath, content, { encoding: "utf8", mode: 0o600 });
  return patchPath;
}
