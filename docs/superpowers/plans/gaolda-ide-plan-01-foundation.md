# Gaolda IDE — Plan 01: Foundation, Contracts, Persistent Daemon & Dual-Mode Shell (Milestone 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ])` syntax for tracking.

**Goal:** Deliver a working, cross-platform **Gaolda IDE Milestone 1** build (macOS/Linux/Windows) with frozen Ring 2 typed contracts, a persistent authenticated `gaolda-daemon`, `gaolda` CLI, Hardware Profiler (`Eco/Balanced/Performance`), multi-repo SQLite registry, Eclipse Theia + Open VSX with the official *Cámara Abierta* theme, a Tauri v2 dual-mode shell (`Modo App ↔ Modo IDE`) featuring Single-Flight Lazy IDE Boot, and the executable Phase 0 Cross-OS Exit Gate kit for the Linux & Windows QA teammates.

**Architecture:** Three decoupled rings inside a `pnpm + Turborepo` monorepo sharing a **single private Node.js runtime** (zero Node+Bun duplication). Ring 1 (`packages/daemon`) runs persistently with `0600` discovery & 256-bit Bearer auth; Ring 2 (`packages/contracts`) defines strict Zod/JSON-RPC 2.0 schemas scoped by `projectId`; Ring 3 (`apps/desktop` Tauri v2 + `packages/app-ui` React + `packages/theia-ide` lazy-loaded `@theia/browser`) starts light in *Modo App* and hydrates/hibernates Theia on demand.

**Tech Stack:** TypeScript 5.x (`strict: true`), Node.js 24 LTS, `pnpm` + `Turborepo`, `Biome`, `Zod`, `ws`, `better-sqlite3`, `Eclipse Theia` (`@theia/browser`, `@theia/editor`, `@theia/terminal`, `@theia/plugin-ext-vscode`), `React 19` + `Vite`, `Tauri v2` (Rust), `Vitest`.

**Spec:** [gaolda-ide-architecture-design.md](gaolda-ide-architecture-design.md) · **Brand System:** [gaolda-brand-identity.md](gaolda-brand-identity.md)

**Target Project Directory:** `./gaolda-ide`

---

## Master Sub-Plan Roadmap (4 Independent Milestones)

Because Gaolda IDE spans 4 distinct subsystems — and Milestone 1 contains the **binary Phase 0 Exit Gate (Tauri v2 vs. Lazy Electron on Linux/Windows)** — implementation is split into **4 sequential, independently shippable plans**:

| Plan | Milestone | Deliverable | QA Gate |
|---|---|---|---|
| **Plan 01 (This Document)** | **Milestone 1 · Foundation & Exit Gate** | Monorepo, `packages/contracts`, persistent `gaolda-daemon` + `gaolda` CLI, Hardware Profiler, Multi-Repo SQLite, Theia + Open VSX + *Cámara Abierta* theme, Tauri v2 Dual-Mode Lazy Boot, CI telemetry gate | Phase 0 Exit Gate on macOS, Linux (WebKitGTK) & Windows (WebView2) → locks Tauri vs. Lazy Electron |
| **Plan 02** *(authored right after Plan 01 QA Gate)* | **Milestone 2 · Local Model Hub & Hybrid Router** | On-demand `llama-server` downloader (Metal/CUDA/Vulkan/CPU + SHA-256 + USB side-loader), Hugging Face GGUF search + RAM traffic light, Ollama/LM Studio (local + LAN) auto-detect, OS Keychain API keys, Eco FIFO local inference queue | Offline 8 GB RAM local inference benchmark on all 3 OSes |
| **Plan 03** *(after Plan 02)* | **Milestone 3 · Cursor Layer, Multi-Repo Worktrees & All 5 CLIs** | Tab FIM (`/infill` + fast API), Inline Edit `Cmd/Ctrl+K`, Composer `@context` + `oh-my-pi` Rust AST/grep, worktree orchestrator + promote-to-hot-IDE, Plano A native agents + Plano B declarative 2-layer adapters (`claude`, `opencode`, `codex`, `pi`, `gemini`), MCP + importer, `SKILL.md`, Trust Grant | Full offline Tab FIM + `Cmd+K` + multi-agent worktree smoke test |
| **Plan 04** *(after Plan 03)* | **Milestone 4 · Dual Spec Graph, Browser CDP & Feria Hardening** | Markdown Spec Graph (Navigator + Executable DAG state machine + bidirectional sync), `.gaolda/bus/` cross-session coordination, Browser Preview (Playwright/CDP on system Chrome/Edge), 8 GB stress suite, full offline Feria drill, `.dmg` / `.AppImage` / `.deb` / `.msi` builds | Full end-to-end Feria rehearsal (no Wi-Fi) on all 3 OSes |

---

## Global Constraints

- **Operating Systems:** macOS (arm64/x64), Linux (x64/arm64), Windows (x64); single builder (Jesús on macOS), 2 QA testers (Linux & Windows).
- **Single JS Runtime:** Both Eclipse Theia backend/Extension Host and `gaolda-daemon` MUST run on Node.js 24 LTS (no Bun runtime dependency in packaged desktop output).
- **License Hygiene:** Project licensed MIT/Apache-2.0; dependencies strictly MIT / Apache-2.0 / EPL-2.0; **0 lines copied** from AGPL-3.0, GPL-3.0, or SUL-1.0 repositories.
- **Privacy / Zero Telemetry:** No accounts, no analytics SDKs, no undeclared outbound network calls; enforced in CI by `scripts/audit-telemetry.mjs`.
- **Daemon Security:** Bind strictly to `127.0.0.1` ephemeral port (or user Unix socket / Windows Named Pipe), require a 256-bit per-start Bearer token persisted in `~/.gaolda/run/daemon.json` with `0600` permissions (`0700` dir), and reject untrusted WebSocket `Origin` headers.
- **RAM Targets (Gaolda's own processes only — excluding loaded GGUF weights and user-installed LSPs):** `Eco` profile targets **≤ 150 MB** in *Modo App* (hard ceiling 200 MB) and **≤ 420 MB** in *Modo IDE* (hard ceiling 600 MB); Plan B Lazy Electron ceilings `≤ 240 MB / ≤ 550 MB`.
- **Brand Fidelity:** Official *Cámara Abierta* vector masters (`assets/brand/*.svg`), *Esmeralda → Teal Oceánico* gradients (`#6EE7B7 → #10B981 → #0F766E` + `#7DD3FC → #06B6D4 → #0369A1`), surfaces `#091212` / `#0F1A1A` (dark) and `#F4F3EF` / `#FFFFFF` (light), `Plus Jakarta Sans` + `JetBrains Mono`; zero neon glows or vibe-coding pills.
- **Code Quality:** TypeScript `strict: true`, zero unjustified `any`, zero `// TODO` stubs or dead buttons in shipped views.

---

## Review Focus

The 5 failure modes most likely to bite users or QA testers that happy-path tests miss — each is pinned to a concrete automated test in its owning task:

1. **Stale `daemon.json` after `SIGKILL` or power loss:** Starting `gaolda` CLI or Desktop when `~/.gaolda/run/daemon.json` points to a dead PID must detect the stale lock, clean it atomically, boot a new daemon, and never hang or crash. *(Pinned in Task 3)*
2. **Unauthorized localhost / Cross-Origin WebSocket hijack:** A local webpage or rogue process attempting to connect to `gaolda-daemon` without the exact 256-bit Bearer token or with an external `Origin` header (`https://evil.example`) must be rejected with `401` / `403` before WS upgrade. *(Pinned in Task 3)*
3. **Cross-OS paths with spaces, accents, and Windows backslashes:** Registering `C:\Users\José\Mi Proyecto` or `/tmp/proyecto con espacios` must normalize canonically, derive a deterministic `projectId`, and round-trip identically through SQLite and JSON-RPC. *(Pinned in Task 2 & Task 4)*
4. **Rapid `App ↔ IDE ↔ App` mode toggling mid-hydration:** Clicking `[ IDE ]` twice or returning to `[ Agents ]` while Theia is mid-boot must deduplicate via single-flight promise and terminate orphan child processes cleanly with zero zombie leaks. *(Pinned in Task 6)*
5. **Missing or loose `~/.gaolda/run` permissions / unwritable home dir:** On POSIX, daemon must enforce `0700` on `~/.gaolda/run` and `0600` on `daemon.json`, and fail loudly with a typed error (never falling back to unauthenticated mode) when the directory cannot be secured. *(Pinned in Task 3)*

---

## File Structure Map

```text
gaolda-ide/
├── package.json                          # Root workspace scripts (dev, build, test, lint, audit:telemetry)
├── pnpm-workspace.yaml                   # Workspaces: packages/*, apps/*
├── turbo.json                            # Turborepo task pipeline (build, typecheck, test, lint)
├── tsconfig.base.json                    # Shared strict TS config (strict: true, ESM/NodeNext)
├── biome.json                            # Shared lint & format rules
├── scripts/
│   ├── audit-telemetry.mjs               # CI gate: fails on forbidden analytics SDKs/endpoints
│   ├── audit-licenses.mjs                # CI gate: flags AGPL/GPL/SUL in dependency manifests
│   └── bench-ram.mjs                     # Cross-OS RSS sampler (Gaolda PIDs only) for Exit Gate #5
├── assets/brand/                         # 10 official SVG masters copied from Brand Manual v3.0
├── docs/
│   ├── superpowers/specs/                # Copy of gaolda-ide-architecture-design.md & brand manual
│   └── qa/milestone-1-cross-os-checklist.md  # Executable QA & Phase 0 Exit Gate protocol for Linux/Win
├── packages/
│   ├── contracts/                        # Ring 2: Typed JSON-RPC 2.0 wire & domain schemas (Zod)
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── rpc.ts                    # JsonRpcRequest, JsonRpcResponse, JsonRpcEvent, ErrorCodes
│   │   │   ├── project.ts                # ProjectSchema, normalizeRepoPath, deriveProjectId
│   │   │   ├── hardware.ts               # HardwareSnapshotSchema, ResourceProfileSchema (eco|balanced|performance)
│   │   │   ├── daemon.ts                 # DaemonDiscoverySchema, DaemonStatusSchema, IdeModeSchema
│   │   │   └── index.ts
│   │   └── tests/contracts.test.ts
│   ├── daemon/                           # Ring 1: Persistent user-level background daemon (Node 24)
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── auth.ts                   # 256-bit Bearer generation, 0700/0600 discovery file, stale-PID check
│   │   │   ├── hardware-profiler.ts      # Cross-OS RAM/CPU/GPU probe + Eco/Balanced/Performance classifier
│   │   │   ├── db.ts                     # SQLite init (better-sqlite3) + versioned migrations (projects, kv)
│   │   │   ├── project-registry.ts       # Multi-repo CRUD scoped by projectId
│   │   │   ├── server.ts                 # HTTP/WS localhost server + Origin/Bearer guard + JSON-RPC router
│   │   │   ├── lifecycle.ts              # startDaemon, stopDaemon, ensureDaemonRunning
│   │   │   └── index.ts                  # Executable entrypoint (gaolda-daemon)
│   │   └── tests/
│   │       ├── auth.test.ts
│   │       ├── hardware-profiler.test.ts
│   │       ├── project-registry.test.ts
│   │       └── server.test.ts
│   ├── cli/                              # Ring 3 headless client: `gaolda` CLI
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── client.ts                 # Typed RPC client reading ~/.gaolda/run/daemon.json
│   │   │   ├── commands.ts               # status, hardware, projects, daemon start|stop, open
│   │   │   └── index.ts                  # CLI bin entrypoint (`gaolda`)
│   │   └── tests/cli.test.ts
│   ├── theia-ide/                        # Ring 3 IDE core: Composed Eclipse Theia browser app + Open VSX
│   │   ├── package.json                  # Composed @theia/* packages + Open VSX registry URL
│   │   ├── src/
│   │   │   ├── gaolda-theme/             # Official Cámara Abierta Dark/Light Theia color theme extension
│   │   │   └── lazy-host-controller.ts   # Single-flight spawn/hibernate/retarget controller for Theia backend
│   │   └── tests/lazy-host-controller.test.ts
│   └── app-ui/                           # Ring 3 React UI: Top Bar, Modo App, Live Hardware Hub & Lazy IDE View
│       ├── package.json
│       ├── index.html
│       ├── vite.config.ts
│       ├── src/
│       │   ├── styles/gaolda-tokens.css  # Exact CSS tokens from Brand Manual v3.0
│       │   ├── services/daemonClient.ts  # Browser WS JSON-RPC client (hydrate-then-stream)
│       │   ├── components/TopBar.tsx     # [ IDE ] [ Agents ] [ Model Hub ] + Repo selector + Eco RAM badge
│       │   ├── components/ModeAppView.tsx # Multi-repo workspace registry & agent fleet canvas (M1 live data)
│       │   ├── components/HardwareHubView.tsx # Live Hardware Profiler + Profile switcher (M2 Model Hub shell)
│       │   ├── components/LazyIdeFrame.tsx    # Lazy-mounted Theia iframe/webview with hydration status
│       │   ├── App.tsx
│       │   └── main.tsx
│       └── tests/app-ui.test.tsx
└── apps/
    └── desktop/                          # Tauri v2 native desktop wrapper (macOS / Linux / Windows)
        ├── package.json
        └── src-tauri/
            ├── Cargo.toml
            ├── tauri.conf.json           # App identifier com.gaolda.ide, window chrome, icons, CSP
            └── src/
                ├── main.rs               # Tauri v2 bootstrap, native menu, daemon ensure, IPC commands
                └── commands.rs           # get_daemon_connection, pick_folder_dialog, ensure_ide_host, hibernate_ide_host
```

---

## Tasks

### Task 1: Monorepo Bootstrap, Brand Assets Import & CI Privacy/License Audit Gates

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `.gitignore`
- Create: `scripts/audit-telemetry.mjs`, `scripts/audit-licenses.mjs`
- Create: `scripts/__tests__/audits.test.mjs`
- Copy: 10 official SVG masters → `assets/brand/` and specs → `docs/superpowers/specs/`

**Interfaces:**
- Produces: Workspace tooling (`pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:telemetry`, `pnpm audit:licenses`), `auditTelemetry(rootDir: string): AuditResult` and `auditLicenses(rootDir: string): AuditResult` where `AuditResult = { ok: boolean; violations: Array<{ file: string; reason: string }> }`.

- [ ] **Step 1: Initialize git repo & root monorepo config files**

Create `./gaolda-ide` with `git init`, `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `turbo.json` (`build`, `typecheck`, `test`, `lint`), `tsconfig.base.json` (`strict: true`, `target: "ES2023"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`), `biome.json`, and root `package.json` with scripts `build`, `typecheck`, `test`, `lint`, `audit:telemetry`, `audit:licenses`. Copy all 10 SVG masters from `./gaolda-*.svg` into `assets/brand/` and specs into `docs/superpowers/specs/`.

- [ ] **Step 2: Write failing tests for CI telemetry & license audit scripts**

```js
// scripts/__tests__/audits.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { auditTelemetry } from "../audit-telemetry.mjs";
import { auditLicenses } from "../audit-licenses.mjs";

test("auditTelemetry flags forbidden analytics SDK in package.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-tel-"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ dependencies: { "posthog-js": "^1.0.0" } }));
  const res = auditTelemetry(dir);
  assert.equal(res.ok, false);
  assert.match(res.violations[0].reason, /posthog/i);
});

test("auditLicenses flags AGPL-3.0 and SUL-1.0 manifests", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-lic-"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "bad", license: "AGPL-3.0" }));
  const res = auditLicenses(dir);
  assert.equal(res.ok, false);
  assert.match(res.violations[0].reason, /AGPL-3.0/);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test scripts/__tests__/audits.test.mjs`  
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `audit-telemetry.mjs` / `audit-licenses.mjs`).

- [ ] **Step 4: Implement `scripts/audit-telemetry.mjs` and `scripts/audit-licenses.mjs`**

Implement `auditTelemetry(rootDir)` scanning `package.json` manifests and source files (excluding `node_modules`/`.git`) for forbidden analytics packages/domains (`posthog`, `mixpanel`, `amplitude`, `segment`, `@sentry`, `google-analytics`, `telemetry.vscode`) and `auditLicenses(rootDir)` scanning workspace `package.json` licenses against denied SPDX identifiers (`AGPL`, `GPL`, `SUL-1.0`, `SSPL`, `BSL`). When invoked as CLI, exit `1` on any violation.

- [ ] **Step 5: Run tests and repo-level audits to verify pass**

Run: `node --test scripts/__tests__/audits.test.mjs && pnpm audit:telemetry && pnpm audit:licenses`  
Expected: All tests PASS and both audits exit `0`.

- [ ] **Step 6: Commit**

```bash
git add . && git commit -m "chore: bootstrap gaolda-ide monorepo, brand assets, and CI telemetry/license gates"
```

---

### Task 2: Ring 2 Typed Contracts (`packages/contracts`)

**Files:**
- Create: `packages/contracts/package.json`, `packages/contracts/tsconfig.json`
- Create: `packages/contracts/src/rpc.ts`, `packages/contracts/src/project.ts`, `packages/contracts/src/hardware.ts`, `packages/contracts/src/daemon.ts`, `packages/contracts/src/index.ts`
- Test: `packages/contracts/tests/contracts.test.ts`

**Interfaces:**
- Produces:
  - `normalizeRepoPath(rawPath: string): string`
  - `deriveProjectId(normalizedPath: string): string` (deterministic 16-hex SHA-256 prefix)
  - `ProjectSchema`, `type Project = z.infer<typeof ProjectSchema>`
  - `ResourceProfileSchema` (`"eco" | "balanced" | "performance"`), `GpuBackendSchema` (`"metal" | "cuda" | "vulkan" | "cpu"`), `HardwareSnapshotSchema`, `type HardwareSnapshot`
  - `IdeModeSchema` (`"app" | "ide" | "model-hub"`), `DaemonDiscoverySchema` (`{ pid, port, host, token, startedAt, protocolVersion }`), `DaemonStatusSchema`
  - `JsonRpcRequestSchema`, `JsonRpcSuccessSchema`, `JsonRpcErrorSchema`, `RpcMethod` union (`"daemon.status" | "daemon.shutdown" | "hardware.snapshot" | "hardware.setProfile" | "projects.list" | "projects.register" | "projects.remove" | "ide.status" | "ide.ensure" | "ide.hibernate"`)

- [ ] **Step 1: Write failing unit tests (including Review Focus #3 cross-OS path normalization)**

```ts
// packages/contracts/tests/contracts.test.ts
import { describe, expect, it } from "vitest";
import {
  DaemonDiscoverySchema,
  HardwareSnapshotSchema,
  JsonRpcRequestSchema,
  deriveProjectId,
  normalizeRepoPath,
} from "../src/index.js";

describe("contracts: cross-OS path normalization & projectId", () => {
  it("normalizes Windows backslashes, trailing slashes, spaces, and accents deterministically", () => {
    const a = normalizeRepoPath("C:\\Users\\José\\Mi Proyecto\\");
    const b = normalizeRepoPath("C:/Users/José/Mi Proyecto");
    expect(a).toBe("C:/Users/José/Mi Proyecto");
    expect(deriveProjectId(a)).toBe(deriveProjectId(b));
    expect(deriveProjectId(a)).toMatch(/^[a-f0-9]{16}$/);
  });

  it("validates DaemonDiscovery and rejects weak tokens (<32 chars)", () => {
    expect(() =>
      DaemonDiscoverySchema.parse({
        pid: 1234, host: "127.0.0.1", port: 44123, token: "short", startedAt: "2026-11-27T00:00:00Z", protocolVersion: "1.0",
      }),
    ).toThrow();
  });

  it("validates HardwareSnapshot eco/balanced/performance profiles and JSON-RPC 2.0 requests", () => {
    const hw = HardwareSnapshotSchema.parse({
      totalRamMb: 8192, freeRamMb: 4200, cpuCores: 8, gpuBackend: "metal",
      recommendedProfile: "eco", activeProfile: "eco",
      ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 },
    });
    expect(hw.recommendedProfile).toBe("eco");
    expect(JsonRpcRequestSchema.parse({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }).method).toBe("daemon.status");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @gaolda/contracts test`  
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `rpc.ts`, `project.ts`, `hardware.ts`, `daemon.ts`, and `index.ts`**

Use `zod` for all schemas; `normalizeRepoPath` converts `\` to `/`, collapses duplicate non-UNC slashes, trims trailing slashes (preserving `/` or `C:/`), and NFC-normalizes Unicode accents; `deriveProjectId` returns `createHash("sha256").update(normalizedPath).digest("hex").slice(0, 16)`. Enforce `token.min(64)` (256-bit hex) on `DaemonDiscoverySchema`.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `pnpm --filter @gaolda/contracts test && pnpm --filter @gaolda/contracts typecheck`  
Expected: PASS, 0 TS errors.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts && git commit -m "feat(contracts): add Ring 2 JSON-RPC, project, hardware, and daemon schemas"
```

---

### Task 3: Persistent `gaolda-daemon` Security, Discovery & JSON-RPC WebSocket Server

**Files:**
- Create: `packages/daemon/package.json`, `packages/daemon/tsconfig.json`
- Create: `packages/daemon/src/auth.ts`, `packages/daemon/src/server.ts`, `packages/daemon/src/lifecycle.ts`, `packages/daemon/src/index.ts`
- Test: `packages/daemon/tests/auth.test.ts`, `packages/daemon/tests/server.test.ts`

**Interfaces:**
- Consumes: `@gaolda/contracts` (`DaemonDiscoverySchema`, `JsonRpcRequestSchema`, `JsonRpcSuccessSchema`, `JsonRpcErrorSchema`)
- Produces:
  - `generateBearerToken(): string` (64 hex chars via `crypto.randomBytes(32)`)
  - `writeDiscoveryFile(runDir: string, info: DaemonDiscovery): Promise<string>` (creates `runDir` with mode `0o700`, writes `daemon.json` atomically via temp+rename with mode `0o600`)
  - `readValidDiscovery(runDir: string, isPidAlive?: (pid: number) => boolean): Promise<DaemonDiscovery | null>` (auto-cleans stale lock if PID dead)
  - `createDaemonServer(opts: DaemonServerOptions): DaemonServer` (`start(): Promise<DaemonDiscovery>`, `stop(): Promise<void>`, `registerMethod(method, handler)`, `broadcastEvent(event)`)

- [ ] **Step 1: Write failing tests pinning Review Focus #1 (stale lockfile), #2 (401/403 auth & origin hijack), and #5 (`0700`/`0600` permissions)**

```ts
// packages/daemon/tests/auth.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateBearerToken, readValidDiscovery, writeDiscoveryFile } from "../src/auth.js";

describe("daemon auth & discovery (Review Focus #1 & #5)", () => {
  it("enforces 0700 dir and 0600 file permissions on POSIX", async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-run-"));
    const runDir = path.join(base, "run");
    const file = await writeDiscoveryFile(runDir, {
      pid: process.pid, host: "127.0.0.1", port: 41000, token: generateBearerToken(),
      startedAt: new Date().toISOString(), protocolVersion: "1.0",
    });
    if (process.platform !== "win32") {
      expect(fs.statSync(runDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it("detects dead PID in stale daemon.json, removes it, and returns null", async () => {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-stale-"));
    const file = await writeDiscoveryFile(runDir, {
      pid: 999999, host: "127.0.0.1", port: 41001, token: generateBearerToken(),
      startedAt: new Date().toISOString(), protocolVersion: "1.0",
    });
    const res = await readValidDiscovery(runDir, () => false);
    expect(res).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });
});
```

```ts
// packages/daemon/tests/server.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { createDaemonServer } from "../src/server.js";

describe("daemon server auth & origin guard (Review Focus #2)", () => {
  let srv: ReturnType<typeof createDaemonServer> | null = null;
  afterEach(async () => { await srv?.stop(); srv = null; });

  it("rejects HTTP/WS connections missing Bearer token (401) or with untrusted Origin (403)", async () => {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-srv-"));
    srv = createDaemonServer({ runDir, allowedOrigins: ["tauri://localhost", "http://localhost"] });
    const info = await srv.start();

    const noAuth = await fetch(`http://${info.host}:${info.port}/rpc`, { method: "POST", body: "{}" });
    expect(noAuth.status).toBe(401);

    const badOrigin = await fetch(`http://${info.host}:${info.port}/rpc`, {
      method: "POST",
      headers: { Authorization: `Bearer ${info.token}`, Origin: "https://evil.example" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "daemon.status", params: {} }),
    });
    expect(badOrigin.status).toBe(403);

    const wsErr = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`, { headers: { Origin: "https://evil.example" } });
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    });
    expect([401, 403]).toContain(wsErr);
  });

  it("answers daemon.status over authenticated WebSocket JSON-RPC", async () => {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-srv-ok-"));
    srv = createDaemonServer({ runDir, allowedOrigins: ["tauri://localhost", "http://localhost"] });
    const info = await srv.start();

    const reply = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      ws.on("open", () => ws.send(JSON.stringify({ jsonrpc: "2.0", id: "42", method: "daemon.status", params: {} })));
      ws.on("message", (buf) => { ws.close(); resolve(JSON.parse(buf.toString())); });
      ws.on("error", reject);
    });
    expect(reply.id).toBe("42");
    expect((reply.result as Record<string, unknown>).pid).toBe(process.pid);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @gaolda/daemon test`  
Expected: FAIL (missing modules).

- [ ] **Step 3: Implement `auth.ts`, `server.ts`, `lifecycle.ts`, and `index.ts`**

Bind strictly to `127.0.0.1` port `0` (ephemeral OS-assigned port); validate Bearer token with `crypto.timingSafeEqual`; allow missing `Origin` (CLI/non-browser clients) or exact prefix match against `allowedOrigins` (`tauri://localhost`, `http://localhost`, `http://127.0.0.1`). In `lifecycle.ts`, implement `ensureDaemonRunning(runDir)` spawning detached `gaolda-daemon` child process and polling `readValidDiscovery` up to 3s.

- [ ] **Step 4: Run tests and verify pass**

Run: `pnpm --filter @gaolda/daemon test && pnpm --filter @gaolda/daemon typecheck`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon && git commit -m "feat(daemon): add authenticated persistent JSON-RPC daemon with stale-lock recovery"
```

---

### Task 4: Hardware Profiler & Multi-Repo SQLite Project Registry

**Files:**
- Create: `packages/daemon/src/hardware-profiler.ts`, `packages/daemon/src/db.ts`, `packages/daemon/src/project-registry.ts`
- Modify: `packages/daemon/src/server.ts` (wire `hardware.snapshot`, `hardware.setProfile`, `projects.list|register|remove`)
- Test: `packages/daemon/tests/hardware-profiler.test.ts`, `packages/daemon/tests/project-registry.test.ts`

**Interfaces:**
- Consumes: `@gaolda/contracts` (`HardwareSnapshot`, `ResourceProfile`, `Project`, `normalizeRepoPath`, `deriveProjectId`)
- Produces:
  - `classifyProfile(totalRamMb: number, gpuBackend: GpuBackend): ResourceProfile` (`≤ 8192` or no GPU+`< 12288` → `"eco"`, `< 28672` → `"balanced"`, `≥ 28672` → `"performance"`)
  - `probeHardware(overrides?: Partial<HardwareProbeIO>): Promise<HardwareSnapshot>`
  - `openGaoldaDb(dbPath: string): GaoldaDb` (SQLite WAL mode, migrations table, `projects` + `settings` tables)
  - `ProjectRegistry` (`register(rawPath: string, name?: string): Project`, `list(): Project[]`, `getById(id: string): Project | null`, `remove(id: string): boolean`)

- [ ] **Step 1: Write failing tests for Hardware Profiler tiers and Multi-Repo SQLite Registry (including Review Focus #3)**

```ts
// packages/daemon/tests/hardware-profiler.test.ts
import { describe, expect, it } from "vitest";
import { classifyProfile, probeHardware } from "../src/hardware-profiler.js";

describe("Hardware Profiler", () => {
  it("classifies 8GB RAM laptops into eco with exact 150/420 MB targets", async () => {
    expect(classifyProfile(8192, "cpu")).toBe("eco");
    expect(classifyProfile(16384, "metal")).toBe("balanced");
    expect(classifyProfile(32768, "cuda")).toBe("performance");

    const snap = await probeHardware({ totalRamMb: 8192, freeRamMb: 4000, cpuCores: 8, gpuBackend: "cpu" });
    expect(snap.recommendedProfile).toBe("eco");
    expect(snap.ramCapsMb).toEqual({ appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 });
  });
});
```

```ts
// packages/daemon/tests/project-registry.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openGaoldaDb } from "../src/db.js";
import { ProjectRegistry } from "../src/project-registry.js";

describe("Multi-Repo ProjectRegistry (Review Focus #3)", () => {
  it("persists multiple repos, deduplicates Windows/POSIX variants, and survives reopen", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-db-"));
    const dbPath = path.join(tmp, "gaolda.sqlite");
    const db1 = openGaoldaDb(dbPath);
    const reg1 = new ProjectRegistry(db1);

    const p1 = reg1.register("C:\\Users\\José\\Mi Proyecto\\");
    const p1Dup = reg1.register("C:/Users/José/Mi Proyecto");
    const p2 = reg1.register("/tmp/repo-b", "Repo B");
    expect(p1.id).toBe(p1Dup.id);
    expect(reg1.list()).toHaveLength(2);
    db1.close();

    const db2 = openGaoldaDb(dbPath);
    const reg2 = new ProjectRegistry(db2);
    expect(reg2.getById(p1.id)?.path).toBe("C:/Users/José/Mi Proyecto");
    expect(reg2.getById(p2.id)?.name).toBe("Repo B");
    db2.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @gaolda/daemon test`  
Expected: FAIL.

- [ ] **Step 3: Implement `hardware-profiler.ts`, `db.ts`, `project-registry.ts`, and wire RPC handlers in `server.ts`**

Detect GPU non-blockingly (`darwin` arm64 → `"metal"`, `nvidia-smi` in PATH → `"cuda"`, `vulkaninfo` → `"vulkan"`, fallback `"cpu"` with 1500ms command timeout). Persist `activeProfile` override in `settings` SQLite table so user profile choice survives daemon restarts.

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @gaolda/daemon test && pnpm --filter @gaolda/daemon typecheck`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/daemon && git commit -m "feat(daemon): add Hardware Profiler and multi-repo SQLite ProjectRegistry"
```

---

### Task 5: Headless `gaolda` CLI (`packages/cli`)

**Files:**
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`
- Create: `packages/cli/src/client.ts`, `packages/cli/src/commands.ts`, `packages/cli/src/index.ts`
- Test: `packages/cli/tests/cli.test.ts`

**Interfaces:**
- Consumes: `@gaolda/contracts`, `@gaolda/daemon` (`ensureDaemonRunning`, `readValidDiscovery`)
- Produces:
  - `GaoldaRpcClient` (`call<M>(method, params)`, `close()`)
  - `runCli(argv: string[], deps?: CliDeps): Promise<{ exitCode: number; stdout: string; stderr: string }>` supporting `status`, `hardware [--profile eco|balanced|performance]`, `projects list|add <path>|remove <id>`, `daemon start|stop`, and `--json` output flag.

- [ ] **Step 1: Write failing tests for CLI commands against live ephemeral daemon**

```ts
// packages/cli/tests/cli.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDaemonServer } from "@gaolda/daemon";
import { runCli } from "../src/commands.js";

describe("gaolda CLI headless commands", () => {
  let srv: ReturnType<typeof createDaemonServer> | null = null;
  afterEach(async () => { await srv?.stop(); srv = null; });

  it("queries status, registers and lists projects, and switches hardware profile via --json", async () => {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-cli-"));
    srv = createDaemonServer({ runDir, dbPath: path.join(runDir, "gaolda.sqlite") });
    await srv.start();

    const st = await runCli(["status", "--json"], { runDir });
    expect(st.exitCode).toBe(0);
    expect(JSON.parse(st.stdout).pid).toBe(process.pid);

    const add = await runCli(["projects", "add", "/tmp/demo-app", "--json"], { runDir });
    expect(add.exitCode).toBe(0);
    const list = await runCli(["projects", "list", "--json"], { runDir });
    expect(JSON.parse(list.stdout)).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @gaolda/cli test`  
Expected: FAIL.

- [ ] **Step 3: Implement `client.ts`, `commands.ts`, and `index.ts`**

Connect via HTTP POST `/rpc` (or WS) using `readValidDiscovery(runDir)` with Bearer token; clean formatted tables for humans and strict JSON with `--json`; semantic exit codes (`0` OK, `1` error, `2` usage).

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @gaolda/cli test && pnpm --filter @gaolda/cli typecheck`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/cli && git commit -m "feat(cli): implement gaolda headless CLI over Ring 2 JSON-RPC"
```

---

### Task 6: Eclipse Theia Browser App + Official Brand Theme + Single-Flight Lazy IDE Controller (`packages/theia-ide`)

**Files:**
- Create: `packages/theia-ide/package.json` (composed `@theia/core`, `@theia/editor`, `@theia/monaco`, `@theia/navigator`, `@theia/terminal`, `@theia/git`, `@theia/plugin-ext`, `@theia/plugin-ext-vscode`, `@theia/vsx-registry`, `@theia/ai-core` pointing `ovsxRouterConfig` to `https://open-vsx.org`)
- Create: `packages/theia-ide/src/gaolda-theme/gaolda-dark-color-theme.json`, `packages/theia-ide/src/gaolda-theme/gaolda-light-color-theme.json`, `packages/theia-ide/src/gaolda-theme/package.json`
- Create: `packages/theia-ide/src/lazy-host-controller.ts`
- Modify: `packages/daemon/src/server.ts` (wire `ide.status`, `ide.ensure`, `ide.hibernate`)
- Test: `packages/theia-ide/tests/lazy-host-controller.test.ts`

**Interfaces:**
- Consumes: `@gaolda/contracts` (`IdeHostStatus`)
- Produces:
  - `LazyIdeHostController` (`ensureRunning(workspacePath: string): Promise<IdeHostStatus>`, `hibernate(): Promise<void>`, `retargetWorkspace(workspacePath: string): Promise<IdeHostStatus>`, `status(): IdeHostStatus`) — guarantees single-flight concurrent boot deduplication and clean child-process teardown!
  - Built-in Theia theme extension (`Gaolda Dark` `#091212`/`#10B981`/`#06B6D4` + `Gaolda Light` `#F4F3EF`/`#0F766E`/`#0369A1`).

- [ ] **Step 1: Write failing tests for Single-Flight Lazy IDE Boot & Hibernation (pinning Review Focus #4)**

```ts
// packages/theia-ide/tests/lazy-host-controller.test.ts
import { describe, expect, it, vi } from "vitest";
import { LazyIdeHostController } from "../src/lazy-host-controller.js";

describe("LazyIdeHostController (Review Focus #4)", () => {
  it("deduplicates concurrent ensureRunning calls and cleans up child if hibernated mid-boot", async () => {
    let resolveBoot!: () => void;
    const kill = vi.fn();
    const spawnFn = vi.fn(() => ({
      pid: 5555,
      port: 49200,
      ready: new Promise<void>((r) => { resolveBoot = r; }),
      kill,
    }));

    const ctrl = new LazyIdeHostController({ spawnHost: spawnFn });
    const p1 = ctrl.ensureRunning("/tmp/repo-a");
    const p2 = ctrl.ensureRunning("/tmp/repo-a");
    expect(spawnFn).toHaveBeenCalledTimes(1);

    // User switches back to Modo App mid-boot
    const hib = ctrl.hibernate();
    resolveBoot();
    await hib;
    await Promise.allSettled([p1, p2]);

    expect(kill).toHaveBeenCalledTimes(1);
    expect(ctrl.status().state).toBe("hibernated");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @gaolda/theia-ide test`  
Expected: FAIL.

- [ ] **Step 3: Implement `LazyIdeHostController`, composed Theia `package.json`, and Gaolda Color Theme extension**

`LazyIdeHostController` uses an explicit finite state machine (`hibernated | booting | ready | stopping`) with monotonic `epoch` counter so any `hibernate()` issued during `booting` invalidates the in-flight boot and kills the child process immediately on resolve/spawn. Configure Theia build (`theia build --mode production`) outputting into `packages/theia-ide/lib/backend/main.js` and `lib/frontend/` with Open VSX enabled and telemetry disabled.

- [ ] **Step 4: Run unit test + Theia production build check**

Run: `pnpm --filter @gaolda/theia-ide test && pnpm --filter @gaolda/theia-ide build`  
Expected: PASS and `packages/theia-ide/lib/backend/main.js` builds cleanly.

- [ ] **Step 5: Commit**

```bash
git add packages/theia-ide packages/daemon && git commit -m "feat(theia-ide): compose Eclipse Theia browser app with Open VSX, Gaolda theme, and lazy host controller"
```

---

### Task 7: Dual-Mode Desktop Shell (`packages/app-ui` + `apps/desktop` Tauri v2)

**Files:**
- Create: `packages/app-ui/` (`package.json`, `index.html`, `vite.config.ts`, `src/styles/gaolda-tokens.css`, `src/services/daemonClient.ts`, `src/components/TopBar.tsx`, `src/components/ModeAppView.tsx`, `src/components/HardwareHubView.tsx`, `src/components/LazyIdeFrame.tsx`, `src/App.tsx`, `src/main.tsx`)
- Create: `apps/desktop/package.json`, `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/src/main.rs`, `apps/desktop/src-tauri/src/commands.rs`
- Test: `packages/app-ui/tests/app-ui.test.tsx`

**Interfaces:**
- Consumes: `@gaolda/contracts`, `assets/brand/gaolda-mark-color.svg` & `gaolda-icon-color.svg`, Tauri IPC commands (`get_daemon_connection`, `pick_folder_dialog`)
- Produces: Desktop app launching directly into lightweight **Modo App** (multi-repo list, add/remove repo via native dialog, quick launch to **Modo IDE** with Lazy Boot + Hibernate button, **Model Hub** live Hardware Profiler + Eco/Balanced/Performance profile switcher — zero dead buttons!).

- [ ] **Step 1: Write failing UI tests verifying Lazy IDE Boot on tab switch and Multi-Repo registration**

```tsx
// packages/app-ui/tests/app-ui.test.tsx
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";

describe("Gaolda Dual-Mode Shell", () => {
  it("starts in Modo App without booting Theia, and triggers ide.ensure only when switching to IDE", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "hardware.snapshot") {
        return { totalRamMb: 8192, freeRamMb: 4200, cpuCores: 8, gpuBackend: "metal", recommendedProfile: "eco", activeProfile: "eco", ramCapsMb: { appTarget: 150, appHardMax: 200, ideTarget: 420, ideHardMax: 600 } };
      }
      if (method === "projects.list") return [{ id: "abc1234567890def", name: "demo", path: "/tmp/demo", addedAt: "2026-11-27T00:00:00Z" }];
      if (method === "ide.status") return { state: "hibernated", url: null };
      if (method === "ide.ensure") return { state: "ready", url: "http://127.0.0.1:49200" };
      return {};
    });

    render(<App client={{ call, onEvent: () => () => {} }} />);
    await waitFor(() => expect(screen.getByText(/Eco · 8 GB/i)).toBeTruthy());
    expect(call).not.toHaveBeenCalledWith("ide.ensure", expect.anything());

    fireEvent.click(screen.getByRole("tab", { name: /^IDE$/i }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("ide.ensure", { projectId: "abc1234567890def" }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @gaolda/app-ui test`  
Expected: FAIL.

- [ ] **Step 3: Implement `packages/app-ui` with official Brand Manual v3.0 tokens and `apps/desktop` Tauri v2 wrapper**

Apply exact CSS tokens (`#091212` / `#0F1A1A` dark, `#F4F3EF` light, *Cámara Abierta* SVG emblem in TopBar, clean segmented `[ IDE | Agents | Model Hub ]` switcher, live Hardware Profile pill, native folder picker via `tauri-plugin-dialog`). In `apps/desktop/src-tauri/src/main.rs`, ensure `gaolda-daemon` is running on launch, pass connection info via `get_daemon_connection` IPC command (never exposing Bearer token in URL query params!), and wire app icons generated from `assets/brand/gaolda-icon-color.svg`.

- [ ] **Step 4: Run UI tests, TS check, and Tauri Rust check**

Run: `pnpm --filter @gaolda/app-ui test && pnpm typecheck && (cd apps/desktop/src-tauri && cargo check)`  
Expected: All PASS with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add packages/app-ui apps/desktop && git commit -m "feat(desktop): build Tauri v2 dual-mode shell with lazy IDE hydration and Gaolda brand UI"
```

---

### Task 8: Phase 0 Cross-OS Exit Gate Harness & Linux/Windows Teammate QA Handoff Kit

**Files:**
- Create: `scripts/bench-ram.mjs` (samples RSS across macOS `ps`, Linux `/proc`, Windows `tasklist/powershell` filtered strictly to Gaolda PIDs vs. user LSP PIDs, outputting JSON + Pass/Fail against `150/200 MB` App and `420/600 MB` IDE thresholds)
- Create: `docs/qa/milestone-1-cross-os-checklist.md` (step-by-step reproducible test script for Jesús on macOS + Teammates 2 & 3 on Linux & Windows covering all 5 Phase 0 Exit Gate criteria + the 5 exact Open VSX `.vsix` extensions + binary Tauri-vs-Lazy-Electron decision table)
- Test: `scripts/__tests__/bench-ram.test.mjs`

**Interfaces:**
- Produces: `pnpm bench:ram --mode=app|ide`, `docs/qa/milestone-1-cross-os-checklist.md`.

- [ ] **Step 1: Write failing test for `bench-ram.mjs` parser & threshold evaluator**

```js
// scripts/__tests__/bench-ram.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateRamBudget } from "../bench-ram.mjs";

test("evaluateRamBudget enforces Eco 150/200 MB App and 420/600 MB IDE limits", () => {
  assert.equal(evaluateRamBudget("app", 138).status, "pass");
  assert.equal(evaluateRamBudget("app", 180).status, "warn");
  assert.equal(evaluateRamBudget("app", 215).status, "fail");
  assert.equal(evaluateRamBudget("ide", 390).status, "pass");
  assert.equal(evaluateRamBudget("ide", 620).status, "fail");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/__tests__/bench-ram.test.mjs`  
Expected: FAIL.

- [ ] **Step 3: Implement `scripts/bench-ram.mjs` and `docs/qa/milestone-1-cross-os-checklist.md`**

Include exact verification commands and copy-paste bug report template for the Linux (WebKitGTK) and Windows (WebView2) QA teammates covering: (1) 60fps Monaco + native shortcuts + clipboard, (2) 5 Open VSX `.vsix` extensions including 2 complex Webviews (Markdown Preview Enhanced + REST Client), (3) `node-pty`/ConPTY terminal ANSI/resize, (4) native folder dialog & menus, (5) `pnpm bench:ram` output, plus explicit Sign-Off table deciding Tauri v2 vs. Plan B Lazy Electron per OS before starting Plan 02.

- [ ] **Step 4: Run full Milestone 1 verification suite**

Run: `pnpm test && pnpm typecheck && pnpm lint && pnpm audit:telemetry && pnpm audit:licenses && node --test scripts/__tests__/*.test.mjs`  
Expected: 100% PASS, zero warnings/violations.

- [ ] **Step 5: Commit**

```bash
git add scripts docs/qa && git commit -m "chore(qa): add cross-OS RAM benchmark harness and Milestone 1 Exit Gate QA kit"
```

---

## Self-Review Check (Completed)

- **Spec coverage (Milestone 1):** Monorepo + CI privacy/license gates (Task 1), Ring 2 typed contracts + multi-repo path normalization (Task 2), persistent `0600` Bearer-authenticated `gaolda-daemon` + stale-PID recovery (Task 3), Hardware Profiler + SQLite registry (Task 4), `gaolda` headless CLI (Task 5), composed Eclipse Theia + Open VSX + *Cámara Abierta* theme + single-flight Lazy IDE Boot (Task 6), Tauri v2 dual-mode shell (Task 7), and Phase 0 Cross-OS Exit Gate + Linux/Windows QA Handoff Kit (Task 8). Milestones 2–4 mapped cleanly in the Master Sub-Plan Roadmap to unlock immediately after the Phase 0 OS gate locks Tauri vs. Lazy Electron.
- **Type & signature consistency:** Verified `normalizeRepoPath`, `deriveProjectId`, `DaemonDiscoverySchema`, `HardwareSnapshotSchema`, `LazyIdeHostController.ensureRunning/hibernate`, and `ide.ensure|ide.hibernate|ide.status` match identically across Tasks 2–7.
- **Review Focus coverage:** All 5 failure modes pinned to concrete unit tests in Tasks 2, 3, 4, and 6.
