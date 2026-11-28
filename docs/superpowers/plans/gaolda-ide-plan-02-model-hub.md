# Gaolda IDE — Milestone 2: Local Model Hub, Hybrid Router & Adaptive UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Gaolda IDE's production Local Model Hub (`llama-server` on-demand + Hugging Face GGUF search + SHA-256 verified downloads + USB offline import + RAM-fit traffic light), Hybrid Model Router (Ollama/LM Studio local & LAN auto-discovery + OS Keychain cloud API vault + Prompt/KV Cache & token budget controls synced to DeepSeek Harness), CLI `gaolda models` commands, and monitor-adaptive responsive sizing across Tauri v2 and `@gaolda/app-ui`.

**Architecture:** Ring 1 gains a dedicated `@gaolda/model-hub` workspace package (pure TypeScript + injectable I/O, MIT-only dependencies, zero telemetry) orchestrated by `@gaolda/daemon` over frozen Ring 2 JSON-RPC + WebSocket contracts (`@gaolda/contracts`). Local `llama-server` runs lazily on `127.0.0.1:<ephemeralPort>` with Eco single-slot FIFO queuing and idle auto-unload; cloud API keys live exclusively in the host OS Keychain (`macOS Keychain`, `Linux Secret Service`, `Windows DPAPI/Credential Manager`) and never touch SQLite or JSON configs. DeepSeek Harness (`@gaolda/agent-harness`) receives live local/cloud route declarations with Prompt Caching enabled, and the desktop shell adapts dynamically to each monitor's available work area instead of fixed default dimensions.

**Tech Stack:** TypeScript 5.8 (`strict: true`), Node.js 24+, pnpm 10 + Turborepo, Zod 3, `better-sqlite3` (WAL), Vitest, Rust + Tauri v2 (`tauri::Monitor`), React 19 + CSS `@container` / `clamp()` / Grid, Biome.

**Spec:** [docs/superpowers/specs/gaolda-ide-architecture-design.md](../specs/gaolda-ide-architecture-design.md) (Sections 4.1, 4.3, 4.4, 5, 6).

---

## Global Constraints

- **Node.js ≥ 24, pnpm 10+, TypeScript `strict: true`, Biome clean:** `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm audit:telemetry`, `pnpm audit:licenses`, and `cargo test` must all pass with 0 errors.
- **License hygiene (MIT / Apache-2.0 / EPL-2.0 only):** Zero GPL/AGPL/SUL dependencies or copied code; `pnpm audit:licenses` must remain at 0 violations.
- **Zero telemetry & strict loopback:** All local inference servers (`llama-server`), daemon RPC/WS, and DSH gateways bind exclusively to `127.0.0.1`. Zero outbound analytics SDKs; `pnpm audit:telemetry` must remain at 0 violations.
- **Secret isolation:** Cloud API keys MUST be stored in the OS Keychain (never plaintext in SQLite, `settings.json`, or `gaolda-dsh.patch.yml`, and never returned verbatim over JSON-RPC — only `hasApiKey: boolean` + masked suffix).
- **100% Offline resilience (Modo Feria):** When `offlineMode === true`, Hugging Face search, remote downloads, and cloud LLM routing MUST fail closed with an actionable localized error while USB `.gguf` / `llama-server` import, local `llama-server`, and loopback Ollama/LM Studio continue working without Wi-Fi.
- **Adaptive sizing (zero hardcoded screen sizes):** Tauri window startup MUST scale proportionally to the primary monitor's available work area (never hardcoded `1320x840`), and `@gaolda/app-ui` layouts MUST use fluid CSS (`clamp()`, `minmax()`, `@container`, responsive breakpoints) tested across `1280×720`, `1440×900`, and `1920×1080`.
- **Exact RAM fit formula (Spec §4.4):** $\text{RAM}_{\text{est}} = \lceil \text{sizeBytes} \times 1.15 + \text{kvCacheBytes}(\text{ctxTokens}) \rceil$; **Green** $\le 55\%$ free RAM, **Yellow** $55\text{–}75\%$ (suggests `ctx <= 8192`), **Red** $> 75\%$ (blocks load unless `confirmOversize: true` is passed explicitly).

---

## Review Focus

1. **Corrupted or tampered downloads / USB imports:** A truncated download, wrong SHA-256 digest, or non-GGUF file (invalid `"GGUF"` magic bytes) MUST abort, delete its `.part` file, and never register in SQLite or overwrite an existing healthy model.
2. **Offline Mode enforcement under every entrypoint:** With `offlineMode: true`, `models.searchHf`, `models.download`, `models.installRuntime`, and cloud `providers.test` / routing MUST fail closed before opening any outbound socket, while `models.importLocal`, `models.importRuntime`, and `models.load` succeed offline.
3. **Eco 8 GB OOM protection & concurrent load races:** Two concurrent `models.load` calls or loading a **Red** (`> 75%` free RAM) model without `confirmOversize: true` MUST serialize cleanly (single-flight) and reject unconfirmed Red loads; Eco profile MUST keep at most 1 active `llama-server` process and auto-unload after idle timeout.
4. **Keychain secret non-leakage & cross-OS error handling:** Saving an API key MUST NEVER write the raw key to `gaolda.db`, `gaolda-dsh.patch.yml`, or RPC responses; missing OS keyring tools (e.g., headless Linux CI without `secret-tool`) MUST fail cleanly or use an explicitly isolated owner-only (`0600`) fallback only when injected/configured for tests.
5. **Small-screen & ultrawide viewport fidelity:** At `1024×640` / `1280×720` (13" laptops) AND `1920×1080`+, the Model Hub, Settings, and TopBar MUST show zero horizontal clipping, zero wrapped button text inside fixed heights, and Tauri window startup MUST clamp cleanly inside small monitor work areas without spawning off-screen.

---

## File Structure Map

```text
packages/contracts/
  src/models.ts                      # Zod schemas: RAM fit, local models, runtime, downloads, discovery, cloud providers, router config
  src/rpc.ts                         # Extend RPC_METHODS with models.*, providers.*, router.*
  src/index.ts                       # Re-export models.ts
  tests/contracts.test.ts            # Unit tests for all new M2 schemas

packages/model-hub/                  # NEW workspace package (@gaolda/model-hub)
  package.json
  tsconfig.json
  src/index.ts                       # Public barrel exports
  src/ram-budget.ts                  # Exact 1.15x + KV cache estimator & Green/Yellow/Red classifier
  src/catalog.ts                     # Curated offline-safe GGUF catalog + Hugging Face GGUF search client
  src/downloader.ts                  # Streaming HTTP downloader with SHA-256 verification, AbortController & progress events
  src/usb-importer.ts                # Offline GGUF (magic header + SHA-256) & llama-server binary importer
  src/llama-server-controller.ts     # Single-flight llama-server process lifecycle, loopback bind, /health, tok/s & idle auto-unload
  src/provider-discovery.ts          # Non-blocking Ollama (:11434) & LM Studio (:1234) local + LAN prober
  src/keychain-store.ts              # Cross-OS Keychain adapter (macOS security, Linux secret-tool, Windows DPAPI) via execFile
  src/hybrid-router.ts               # Role-based router (chat/agent/fim), offline guard, prompt-cache policy & token budget estimator
  tests/ram-and-catalog.test.ts      # Tests for RAM fit math, curated catalog, HF search & offline block
  tests/download-and-import.test.ts  # Tests for SHA-256 streaming download, cancellation, corruption & USB GGUF/runtime import
  tests/llama-server.test.ts         # Tests for single-flight boot, Eco 1-slot guard, Red confirmation gate & idle auto-unload
  tests/providers-and-router.test.ts # Tests for Ollama/LM Studio discovery, Keychain isolation & hybrid router policy

packages/agent-harness/
  src/gaolda-dsh-patch.ts            # Accept optional provider routes (local llama-server/Ollama/LM Studio + cloud cacheRetention)
  src/lazy-agent-host-controller.ts  # Pass dynamic provider env / routes cleanly to DSH (never raw keys in YAML)

packages/daemon/
  package.json                       # Add "@gaolda/model-hub": "workspace:*"
  src/db.ts                          # Migration 002_model_hub (local_models, provider_configs)
  src/model-store.ts                 # SQLite persistence for local models, provider metadata & routing config
  src/server.ts                      # Wire models.*, providers.*, router.* RPCs, WS download/status broadcasts & llama teardown
  tests/model-hub-rpc.test.ts        # End-to-end daemon RPC + WS tests for Model Hub, discovery, keychain & offline gates

packages/cli/
  src/client.ts                      # Typed RpcMethodResultMap entries for models.*, providers.*, router.*
  src/commands.ts                    # `gaolda models list|catalog|search|pull|import|load|unload|status` & `gaolda providers discover|list`
  tests/cli.test.ts                  # CLI tests for new models/providers subcommands (--json & human output)

apps/desktop/src-tauri/
  tauri.conf.json                    # Remove rigid default size assumption (minWidth 720, minHeight 520, visible: false until sized)
  src/lib.rs                         # Monitor-adaptive window sizing (88% primary monitor work area, clamped & centered, then show)
  src/commands.rs                    # Pure unit-tested window sizing math helper + file picker for .gguf / runtime binaries
  tests/desktop-config.test.mjs      # Verify adaptive window config invariants

packages/app-ui/
  src/services/daemonClient.ts       # Typed M2 RPC/event bindings + file picker bridge
  src/components/ModelHubView.tsx    # Real Model Hub UI (Local GGUF, Discover/HF, Ollama/LM Studio, Cloud/Cache & Token Budget)
  src/components/SettingsView.tsx    # Mount ModelHubView in "modelos" section + responsive sidebar collapse
  src/i18n/messages.ts               # Complete ES + EN strings for Model Hub, RAM semaphore, USB import & Cache controls
  src/styles/gaolda-tokens.css       # Fluid responsive layout tokens (clamp, minmax, @container, narrow breakpoints)
  tests/app-ui.test.tsx              # UI tests for Model Hub flows, RAM Red confirmation, USB import & Cloud Keychain UI
```

---

## Tasks

### Task 1: Ring 2 Model Hub Contracts & SQLite Schema Migration (`002_model_hub`)

**Files:**
- Create: `packages/contracts/src/models.ts`
- Modify: `packages/contracts/src/rpc.ts:6-25`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/daemon/src/db.ts:53-79`
- Create: `packages/daemon/src/model-store.ts`
- Test: `packages/contracts/tests/contracts.test.ts`, `packages/daemon/tests/db.test.ts`

**Interfaces:**
- Produces (`@gaolda/contracts`):
  - `RamFitStatusSchema` (`"green" | "yellow" | "red"`), `RamEstimateSchema`, `LocalModelEntrySchema`, `CatalogModelEntrySchema`, `HfModelResultSchema`
  - `LlamaRuntimeStatusSchema`, `ActiveLocalModelStatusSchema`, `DownloadProgressEventSchema`
  - `ExternalProviderDiscoverySchema`, `CloudProviderKindSchema`, `CloudProviderConfigSchema`, `CloudProviderSaveParamsSchema`
  - `ModelRoutingConfigSchema`, `TurnTokenEstimateSchema`
  - Extended `RPC_METHODS` including `models.*`, `providers.*`, `router.*`
- Produces (`@gaolda/daemon`):
  - `ModelStore` class (`listModels()`, `getModel(id)`, `upsertModel(entry)`, `removeModel(id)`, `listProviders()`, `upsertProvider(cfg)`, `removeProvider(id)`, `getRoutingConfig()`, `setRoutingConfig(patch)`)

- [ ] **Step 1: Write failing contract & migration tests**
  In `packages/contracts/tests/contracts.test.ts`, assert parsing/rejection for `RamEstimateSchema`, `LocalModelEntrySchema`, `CloudProviderConfigSchema` (explicitly rejecting raw `apiKey` field in output schema via `.strict()`), `ModelRoutingConfigSchema`, and every new `RPC_METHODS` name. In `packages/daemon/tests/db.test.ts`, assert migration `002_model_hub` applies idempotently and `ModelStore` CRUD round-trips cleanly.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm --filter @gaolda/contracts --filter @gaolda/daemon test`
  Expected: FAIL (missing `models.ts` exports & migration `2`).

- [ ] **Step 3: Implement `packages/contracts/src/models.ts`, extend `rpc.ts` & `index.ts`, add migration `002_model_hub` in `db.ts`, and create `packages/daemon/src/model-store.ts`**
  Ensure `CloudProviderConfigSchema` never carries raw secrets (`hasApiKey: z.boolean()`, `keyHint: z.string().nullable()`). Persist routing defaults (`chatLightMode: true`, `autoUnloadMinutes: 10`, `contextTokenBudget: 8192` on Eco) cleanly in SQLite `settings`.

- [ ] **Step 4: Run tests & build**
  Run: `pnpm --filter @gaolda/contracts --filter @gaolda/daemon build && pnpm --filter @gaolda/contracts --filter @gaolda/daemon test`
  Expected: PASS (all contract & DB tests green).

- [ ] **Step 5: Commit**
  `git commit -m "feat(contracts,daemon): add Milestone 2 Model Hub schemas and SQLite 002 migration"`

---

### Task 2: `@gaolda/model-hub` — RAM Budget Estimator, Curated Catalog, HF GGUF Search, SHA-256 Downloader & USB Importer

**Files:**
- Create: `packages/model-hub/package.json`
- Create: `packages/model-hub/tsconfig.json`
- Create: `packages/model-hub/src/ram-budget.ts`
- Create: `packages/model-hub/src/catalog.ts`
- Create: `packages/model-hub/src/downloader.ts`
- Create: `packages/model-hub/src/usb-importer.ts`
- Create: `packages/model-hub/src/index.ts`
- Test: `packages/model-hub/tests/ram-and-catalog.test.ts`, `packages/model-hub/tests/download-and-import.test.ts`

**Interfaces:**
- Consumes: `@gaolda/contracts` schemas from Task 1.
- Produces (`@gaolda/model-hub`):
  - `estimateModelRam(opts: { ggufBytes: number; ctxTokens: number; freeRamBytes: number; profile: ResourceProfile }): RamEstimate`
  - `CURATED_GGUF_CATALOG: readonly CatalogModelEntry[]`
  - `searchHuggingFaceGguf(query: string, opts: { offlineMode: boolean; limit?: number; fetchImpl?: typeof fetch }): Promise<HfModelResult[]>`
  - `downloadVerifiedFile(opts: { url: string; destPath: string; expectedSha256?: string; offlineMode: boolean; signal?: AbortSignal; onProgress?: (p: DownloadProgressEvent) => void; fetchImpl?: typeof fetch }): Promise<{ path: string; sizeBytes: number; sha256: string }>`
  - `importLocalGguf(opts: { sourcePath: string; modelsDir: string; copyIntoManagedDir?: boolean; displayName?: string }): Promise<LocalModelEntry>`
  - `importLocalLlamaRuntime(opts: { sourcePath: string; runtimesDir: string; backend: GpuBackend }): Promise<LlamaRuntimeStatus>`

- [ ] **Step 1: Write failing tests (covering Review Focus #1 & #2)**
  - `ram-and-catalog.test.ts`: verify exact `1.15x + kvCache(ctx)` math; verify Green (`<= 55%`), Yellow (`55–75%`, `suggestedCtx: 8192`), Red (`> 75%`, `requiresConfirmation: true`); verify `searchHuggingFaceGguf` parses mock HF GGUF responses and rejects with `OfflineModeError` without calling `fetchImpl` when `offlineMode: true`.
  - `download-and-import.test.ts`: spin up local `http.createServer`; verify streaming progress callbacks, atomic `.part` rename on matching SHA-256, cleanup of `.part` on SHA-256 mismatch or `AbortController` cancel, offline refusal, and `importLocalGguf` accepting valid `"GGUF"` magic header while rejecting corrupted/non-GGUF files.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm --filter @gaolda/model-hub test`
  Expected: FAIL.

- [ ] **Step 3: Implement `ram-budget.ts`, `catalog.ts`, `downloader.ts`, `usb-importer.ts`, and `index.ts`**
  - `usb-importer.ts` checks first 4 bytes === `Buffer.from("GGUF", "ascii")`, computes streaming SHA-256, never mutates the user's USB source file, and validates executable permissions (`0o755` on POSIX) for imported `llama-server` binaries.

- [ ] **Step 4: Run tests & typecheck**
  Run: `pnpm --filter @gaolda/model-hub build && pnpm --filter @gaolda/model-hub test && pnpm --filter @gaolda/model-hub typecheck`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(model-hub): add RAM fit estimator, HF GGUF search, SHA-256 downloader, and USB importer"`

---

### Task 3: `LlamaServerController` (Single-Flight On-Demand `llama-server` + Eco Queue + Idle Auto-Unload)

**Files:**
- Create: `packages/model-hub/src/llama-server-controller.ts`
- Modify: `packages/model-hub/src/index.ts`
- Test: `packages/model-hub/tests/llama-server.test.ts`

**Interfaces:**
- Consumes: `estimateModelRam` (Task 2), `LocalModelEntry`, `ActiveLocalModelStatus`, `HardwareSnapshot`.
- Produces (`@gaolda/model-hub`):
  - `LlamaServerController` class:
    - `status(): ActiveLocalModelStatus`
    - `runtimeStatus(): LlamaRuntimeStatus`
    - `load(model: LocalModelEntry, opts: { hardware: HardwareSnapshot; ctxSize?: number; confirmOversize?: boolean }): Promise<ActiveLocalModelStatus>`
    - `unload(): Promise<void>`
    - `touchActivity(tokensPerSec?: number): void`
    - `dispose(): Promise<void>`

- [ ] **Step 1: Write failing tests (covering Review Focus #3)**
  - Test single-flight deduplication on concurrent `load()` for the same model; test unloading previous model before spawning next (strict 1-slot Eco rule); test rejecting Red-fit model when `confirmOversize` is false/omitted and succeeding when `confirmOversize: true`; test idle auto-unload timer releasing process cleanly after `idleUnloadMs`; test POSIX process-group / Windows `taskkill` teardown on `unload()` and `dispose()`.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm --filter @gaolda/model-hub test`
  Expected: FAIL.

- [ ] **Step 3: Implement `packages/model-hub/src/llama-server-controller.ts`**
  - Always bind `--host 127.0.0.1 --port <ephemeralPort> --ctx-size <ctx> -ngl <gpuLayers>` (with `-ngl 99` on `metal`/`cuda`/`vulkan`, `0` on `cpu`). Poll `/health` over `127.0.0.1` until `200 OK` with bounded boot timeout and zero zombie processes on abort/failure.

- [ ] **Step 4: Run tests & build**
  Run: `pnpm --filter @gaolda/model-hub build && pnpm --filter @gaolda/model-hub test`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(model-hub): add single-flight LlamaServerController with Eco OOM gate and idle auto-unload"`

---

### Task 4: Ollama/LM Studio Auto-Discovery, OS Keychain Secret Store, Hybrid Router & DeepSeek Harness Route Sync

**Files:**
- Create: `packages/model-hub/src/provider-discovery.ts`
- Create: `packages/model-hub/src/keychain-store.ts`
- Create: `packages/model-hub/src/hybrid-router.ts`
- Modify: `packages/model-hub/src/index.ts`
- Modify: `packages/agent-harness/src/gaolda-dsh-patch.ts`
- Modify: `packages/agent-harness/src/lazy-agent-host-controller.ts`
- Test: `packages/model-hub/tests/providers-and-router.test.ts`, `packages/agent-harness/tests/agent-harness.test.ts`

**Interfaces:**
- Consumes: `@gaolda/contracts`, `LlamaServerController` (Task 3).
- Produces (`@gaolda/model-hub`):
  - `discoverExternalProviders(opts: { lanHosts?: string[]; timeoutMs?: number; fetchImpl?: typeof fetch }): Promise<ExternalProviderDiscovery[]>`
  - `KeychainSecretStore` (`setSecret(account, secret)`, `getSecret(account)`, `deleteSecret(account)`, `hasSecret(account)`) with injectable runner (`execFile`) for macOS `security`, Linux `secret-tool`, and Windows PowerShell DPAPI.
  - `HybridModelRouter`:
    - `resolveRoute(role: "chat" | "agent" | "fim", opts: { offlineMode: boolean }): Promise<ResolvedModelRoute>`
    - `estimateTurnTokens(opts: { mode: "chat" | "agent"; promptText: string; activeToolCount: number; promptCacheEnabled: boolean }): TurnTokenEstimate`
    - `buildDshProviderRoutes(opts: { offlineMode: boolean }): Promise<{ providersYamlEntries: DshProviderRoute[]; envSecrets: Record<string, string> }>`
- Produces (`@gaolda/agent-harness`):
  - `GaoldaDshPatchOptions.providerRoutes?: DshProviderRoute[]` + `EnsureAgentHostOptions.providerRoutes` / `providerEnvSecrets` injected into `dsh` process env (`apiKeyEnv: GAOLDA_KEY_<PROVIDER>` — zero plaintext secrets ever written to `gaolda-dsh.patch.yml`!).

- [ ] **Step 1: Write failing tests (covering Review Focus #2 & #4)**
  - `providers-and-router.test.ts`: spin up mock loopback Ollama (`/api/tags`) and LM Studio (`/v1/models`) servers and verify auto-discovery + unreachable graceful skip; verify `KeychainSecretStore` invokes exact `execFile` args per OS (macOS/Linux/Windows) without shell interpolation; verify `HybridModelRouter` refuses cloud routes in `offlineMode: true`, prefers local `llama-server`/Ollama offline, sets `cacheRetention` when `promptCacheEnabled: true`, and computes lightweight Chat (~400 tok) vs Agent token estimates accurately.
  - `agent-harness.test.ts`: assert `buildGaoldaDshPatchYaml` emits `@deepseek-ai/dsh-llm-pi-ai` routes referencing `apiKeyEnv` ONLY (assert the actual secret string NEVER appears in the YAML!).

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm --filter @gaolda/model-hub --filter @gaolda/agent-harness test`
  Expected: FAIL.

- [ ] **Step 3: Implement `provider-discovery.ts`, `keychain-store.ts`, `hybrid-router.ts`, and update `gaolda-dsh-patch.ts` + `lazy-agent-host-controller.ts`**
  - Validate custom LAN host URLs strictly (`http://` or `https://` only, rejecting SSRF control chars/invalid schemes). Never log secret values.

- [ ] **Step 4: Run tests & audits**
  Run: `pnpm --filter @gaolda/model-hub --filter @gaolda/agent-harness build && pnpm --filter @gaolda/model-hub --filter @gaolda/agent-harness test && pnpm audit:telemetry && pnpm audit:licenses`
  Expected: PASS (0 violations).

- [ ] **Step 5: Commit**
  `git commit -m "feat(model-hub,agent-harness): add Ollama/LM Studio discovery, OS Keychain vault, Hybrid Router, and DSH route sync"`

---

### Task 5: Daemon Ring 2 RPC Integration & Headless `gaolda models` / `gaolda providers` CLI

**Files:**
- Modify: `packages/daemon/package.json`
- Modify: `packages/daemon/src/server.ts`
- Modify: `packages/cli/src/client.ts`
- Modify: `packages/cli/src/commands.ts`
- Test: `packages/daemon/tests/model-hub-rpc.test.ts`, `packages/cli/tests/cli.test.ts`

**Interfaces:**
- Consumes: `ModelStore` (Task 1), `@gaolda/model-hub` (Tasks 2–4).
- Produces:
  - Authenticated Ring 2 RPC handlers in `packages/daemon/src/server.ts` for all `models.*`, `providers.*`, `router.*` methods + WS broadcasts `models.downloadProgress` & `models.status`, plus `llamaController.dispose()` on daemon `stop()`.
  - CLI commands in `packages/cli/src/commands.ts`:
    - `gaolda models catalog [--json]`
    - `gaolda models list [--json]`
    - `gaolda models search <query> [--json]`
    - `gaolda models pull <catalogId|url> [--sha256 <hex>] [--json]`
    - `gaolda models import <path> [--name <name>] [--json]`
    - `gaolda models load <id> [--ctx <n>] [--confirm-oversize] [--json]`
    - `gaolda models unload [--json]`
    - `gaolda models status [--json]`
    - `gaolda providers discover [--lan <url>] [--json]`
    - `gaolda providers list [--json]`

- [ ] **Step 1: Write failing daemon RPC & CLI tests**
  - `model-hub-rpc.test.ts`: verify full authenticated RPC flows (`models.catalog`, `models.estimateRam`, `models.importLocal`, `models.load`/`unload`, `providers.discover`, `providers.save` verifying raw API key is NOT returned by `providers.list`, `router.getConfig`/`setConfig`, and offline refusal on `models.searchHf` when `settings.set({ offlineMode: true })`).
  - `cli.test.ts`: verify CLI parsing & JSON/text output for `models list`, `models catalog`, `models import`, `models load`, `models unload`, and `providers discover`.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm --filter @gaolda/daemon --filter @gaolda/cli test`
  Expected: FAIL.

- [ ] **Step 3: Wire handlers into `packages/daemon/src/server.ts` and implement CLI commands in `packages/cli/src/commands.ts` + `client.ts`**

- [ ] **Step 4: Run tests & build**
  Run: `pnpm --filter @gaolda/daemon --filter @gaolda/cli build && pnpm --filter @gaolda/daemon --filter @gaolda/cli test`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(daemon,cli): expose Model Hub, provider discovery, and hybrid router over Ring 2 RPC and CLI"`

---

### Task 6: Monitor-Adaptive Window Sizing (Tauri v2), Fluid Responsive CSS & Production Model Hub UI (`@gaolda/app-ui`)

**Files:**
- Modify: `apps/desktop/src-tauri/tauri.conf.json`
- Modify: `apps/desktop/src-tauri/src/lib.rs`
- Modify: `apps/desktop/src-tauri/src/commands.rs`
- Modify: `apps/desktop/tests/desktop-config.test.mjs`
- Create: `packages/app-ui/src/components/ModelHubView.tsx`
- Modify: `packages/app-ui/src/components/SettingsView.tsx`
- Modify: `packages/app-ui/src/services/daemonClient.ts`
- Modify: `packages/app-ui/src/i18n/messages.ts`
- Modify: `packages/app-ui/src/styles/gaolda-tokens.css`
- Test: `packages/app-ui/tests/app-ui.test.tsx`, `apps/desktop/src-tauri` (`cargo test`)

**Interfaces:**
- Consumes: Ring 2 `models.*`, `providers.*`, `router.*` RPCs & `models.downloadProgress` / `models.status` WS events (Task 5).
- Produces:
  - Pure Rust `compute_adaptive_window_size(monitor_w: u32, monitor_h: u32, scale_factor: f64) -> (f64, f64)` in `apps/desktop/src-tauri/src/commands.rs`: targets 88% of logical monitor width and 86% of logical height, clamped cleanly between `(720, 520)` and `(monitor_logical_w, monitor_logical_h)` so zero screens clip or look tiny; applied on startup before showing the main window (`visible: false` in `tauri.conf.json`, sized + centered + `show()` in `lib.rs`).
  - `pick_file_dialog(filters)` Tauri IPC command for selecting local `.gguf` files or `llama-server` binaries from USB/disk.
  - `ModelHubView` mounted inside Unified Settings (`⌘,` → `Modelos (Model Hub)`):
    - Fluid `@container` / `minmax()` / `clamp()` responsive grid (adapts seamlessly from 720px narrow panes to 2560px ultrawide without fixed `max-width` clipping!).
    - Sub-tabs: **Locales (GGUF)** (load/unload 1-click, `tok/s`, RAM badge, USB import button) · **Descubrir (Catálogo & HF)** (live search, RAM Fit traffic light Green/Yellow/Red, download progress + cancel, Red confirmation gate) · **Ollama / LM Studio** (auto-discover local + LAN URL input) · **APIs Cloud & Caché** (OS Keychain key input/delete/test, Prompt Cache toggle, Chat Ligero vs Agente budget & idle auto-unload minutes).

- [ ] **Step 1: Write failing Rust & React UI tests (covering Review Focus #5)**
  - Rust unit tests in `apps/desktop/src-tauri/src/commands.rs`: verify `compute_adaptive_window_size` on `1280×720@1.0`, `1440×900@2.0` (Retina MacBook Air), `1920×1080@1.0`, `3840×2160@2.0`, and tiny `800×600@1.0` screens never exceed logical monitor work area and respect minimum bounds.
  - React tests in `packages/app-ui/tests/app-ui.test.tsx`: verify `ModelHubView` renders real catalog with Green/Yellow/Red badges, requires confirmation before loading a Red-fit model, displays live download progress + cancel, imports a local `.gguf`, discovers Ollama/LM Studio, saves/deletes Cloud API key without echoing raw secret, and shows offline banner blocking HF/Cloud when `offlineMode: true`.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm --filter @gaolda/app-ui test && (cd apps/desktop/src-tauri && cargo test)`
  Expected: FAIL.

- [ ] **Step 3: Implement adaptive window sizing in Rust/`tauri.conf.json`, fluid CSS overhaul in `gaolda-tokens.css`, and `ModelHubView.tsx` wired into `SettingsView.tsx` + `messages.ts`**

- [ ] **Step 4: Run full monorepo verification + multi-viewport live Playwright visual audit (`1280×720`, `1440×900`, `1920×1080`)**
  Run:
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH"
  pnpm format && pnpm lint && pnpm build && pnpm typecheck && pnpm test && pnpm audit:telemetry && pnpm audit:licenses && (cd apps/desktop/src-tauri && cargo test)
  ```
  Plus capture & inspect live Chrome 2× screenshots of the Model Hub and Agents shell at `1280×720`, `1440×900`, and `1920×1080` confirming zero clipping, zero horizontal scroll, and pure P2 design quality.

- [ ] **Step 5: Commit**
  `git commit -m "feat(desktop,app-ui): ship adaptive monitor sizing, fluid responsive CSS, and Local Model Hub UI"`

---

## Self-Review Check (Completed)

1. **Spec coverage:** Every §4.4 requirement (`llama-server` on-demand + SHA-256 + USB import, HF GGUF search + `1.15x + KV` RAM traffic light, 1-click load/unload + `tok/s`, Ollama/LM Studio local & LAN auto-discovery, OS Keychain cloud keys, Eco single-slot + idle auto-unload, offline resilience) AND Jesús's adaptive monitor sizing + token/Prompt-Cache controls map 1:1 to Tasks 1–6.
2. **Step scan:** Every task has explicit files, exact interfaces, failing test criteria, verification commands, and atomic commits.
3. **Type consistency:** `RamEstimate`, `LocalModelEntry`, `LlamaRuntimeStatus`, `ActiveLocalModelStatus`, `ExternalProviderDiscovery`, `CloudProviderConfig`, and `ModelRoutingConfig` flow identically from Task 1 (`@gaolda/contracts`) through Tasks 2–5 (`@gaolda/model-hub`, `@gaolda/daemon`, `@gaolda/cli`) to Task 6 (`@gaolda/app-ui`).
4. **Review Focus coverage:** All 5 failure modes (SHA-256/GGUF corruption, offline fail-closed, Eco OOM/Red confirmation/single-flight, Keychain non-leakage, multi-resolution responsive sizing) have explicit test assertions pinned in Tasks 2–6.
5. **Proportion:** Concise task blueprints with exact interfaces and invariants — zero transcript bloat.
