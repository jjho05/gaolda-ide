# Gaolda IDE — Milestone 3: Cursor Layer, Multi-Repo Worktrees & All 5 CLIs Implementation Plan

> **For agentic workers:** Execute task-by-task using TDD, strict TypeScript, zero telemetry, MIT/Apache-2.0/EPL-2.0 dependencies only, and 100% pure Gaolda IDE product copy in all user-facing strings.

**Goal:** Deliver Milestone 3 of **Gaolda IDE** on branch `feat/milestone-3-cursor-worktrees-clis`:
1. **Repository Trust Grant** (SHA-256 hash-pinned approval gating repo MCPs, hooks, and executable `SKILL.md` scripts).
2. **Multi-Repo Git Worktree Orchestrator** (`.gaolda/worktrees/<task-id>` excluded via `.git/info/exclude`, consolidated diff viewer, isolated test runner, Merge/Squash/PR/Discard, and **Promote to Hot IDE** with Top Bar worktree indicator).
3. **MCP Manager + Multi-IDE Importer + `SKILL.md` Loader** (`stdio` & `http`/`sse` MCP configs, importer for Claude/Cursor/VS Code configs, `SKILL.md` discovery & frontmatter parsing, gated by Trust Grant).
4. **Declarative 2-Layer Adapter for All 5 External CLIs** (`claude`, `opencode`, `codex`, `pi`, `gemini` + `.gaolda/harnesses/*.json` profiles): Layer 1 structured JSON-stream Turn Cards + `--resume`, Layer 2 universal interactive PTY (`node-pty` / ConPTY fallback) + `.gaolda/bus/` shared mailbox.
5. **Cursor Editing Layer + Offline `.vsix` Installer** (Tab FIM `/infill` + fast API with 150–250ms debounce & `AbortController`, Inline Edit `Cmd/Ctrl+K` with hunk-level Accept/Reject/Iterate, Composer `@context` (`@file`, `@folder`, `@symbol`, `@git`, `@terminal`, `@docs`, `@web`) with offline enforcement, and Zip-Slip-safe local `.vsix` installer).
6. **Full Daemon Ring 2 RPC/WS Wiring, `gaolda` CLI Subcommands & Responsive Gaolda UI** (zero leaked third-party engine names or internal codenames).

**Spec:** [docs/superpowers/specs/gaolda-ide-architecture-design.md](../specs/gaolda-ide-architecture-design.md) (Sections 4.2, 4.5, 4.6, 5, 6).

---

## Global Constraints

- **Node.js ≥ 24, pnpm 10+, TypeScript `strict: true`, Biome clean:** `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm audit:telemetry`, `pnpm audit:licenses` MUST pass with 0 errors across macOS, Linux, and Windows.
- **Zero shell injection:** All `git`, CLI, MCP `stdio`, and process-tree commands MUST use `execFile`/`spawn` with explicit argument arrays (`shell: false`).
- **License & Privacy hygiene:** Zero new non-MIT/Apache-2.0/EPL-2.0 dependencies; zero telemetry; Offline Mode blocks `@web`, remote `@docs`, remote MCP HTTP/SSE, and cloud FIM/InlineEdit/Composer routes cleanly before opening sockets.
- **Cross-OS Windows resilience:** Use `import.meta.dirname` (never `URL.pathname`), `fs.rmSync(..., { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })` in tests, `process.kill(-pid)` + `ESRCH` polling on POSIX and `taskkill /pid <pid> /T /F` on Windows, and `.gitattributes` LF line endings.
- **Pure Gaolda Branding:** Every user-facing string in `@gaolda/app-ui` (ES/EN) and host errors MUST pass the anti-brand-leak test in `app-ui.test.tsx`.

---

## Review Focus (Pinned Failure Modes)

1. **Trust Grant bypass or stale-hash drift:** Modifying `.mcp.json`, `.gaolda/harnesses/*.json`, or a repo `SKILL.md` script after granting trust MUST change the SHA-256 fingerprint and immediately block execution until re-approved.
2. **Worktree path escape & dirty/stale cleanup:** Task IDs with `../` or shell metacharacters MUST be rejected; `.git/info/exclude` MUST exclude `.gaolda/worktrees` idempotently without dirtying `git status`; discarding or daemon shutdown MUST clean up child processes cleanly with zero zombies.
3. **Zip-Slip & corrupt `.vsix` offline install:** A `.vsix` archive containing `../../evil` entries or missing valid `extension/package.json` MUST be rejected before writing outside the managed plugins directory.
4. **FIM single-flight cancellation & Inline Edit stale-base guard:** Rapid typing MUST abort superseded FIM requests via `AbortController`; applying an Inline Edit hunk when the target file changed since preview MUST reject instead of silently corrupting user edits.
5. **CLI adapter secret & process-tree safety:** External CLIs run inside their assigned worktree cwd, never leak cloud API keys when `offlineMode: true`, parse malformed JSON lines safely into raw logs without crashing Turn Cards, and terminate full process trees on `stop`.

---

## File Structure Map

```text
packages/contracts/
  src/milestone3.ts                  # Zod schemas: TrustGrant, Worktrees, MCP, Skills, CLIs/TurnCards, Cursor FIM/InlineEdit/Composer, VSIX
  src/rpc.ts                         # Extend RPC_METHODS & WS events for M3
  src/index.ts                       # Re-export milestone3.ts
  tests/contracts.test.ts            # Unit tests for all M3 schemas

packages/orchestrator/               # NEW workspace package (@gaolda/orchestrator)
  package.json
  tsconfig.json
  src/index.ts
  src/trust-grant.ts                 # Canonical SHA-256 repo trust fingerprinting & enforcement
  src/worktree-manager.ts            # Multi-repo git worktree lifecycle, diff, tests, merge/squash/pr/discard
  src/mcp-manager.ts                 # MCP stdio/HTTP registry, offline/SSRF guard, multi-IDE config importer & tool probe
  src/skills-loader.ts               # SKILL.md discovery, frontmatter parser & trust-gated script detection
  src/cli-adapter.ts                 # Declarative 2-layer adapter for claude/opencode/codex/pi/gemini + .gaolda/bus/
  tests/trust-and-skills.test.ts
  tests/worktree-manager.test.ts
  tests/mcp-and-cli-adapter.test.ts

packages/cursor-layer/               # NEW workspace package (@gaolda/cursor-layer)
  package.json
  tsconfig.json
  src/index.ts
  src/context-resolver.ts            # @file, @folder, @symbol, @git, @terminal, @docs, @web resolver with token cap & offline guard
  src/fim-engine.ts                  # Debounced single-flight Tab FIM (/infill + fast chat-FIM fallback + LRU cache)
  src/inline-edit.ts                 # Cmd/Ctrl+K hunk diff generator, block Accept/Reject/Iterate & atomic base-hash apply
  src/composer.ts                    # @context Composer multi-file edit planner & per-file apply/discard
  src/vsix-installer.ts              # Offline .vsix ZIP validator, Zip-Slip guard & managed plugin installer
  tests/context-and-fim.test.ts
  tests/inline-composer-vsix.test.ts

packages/daemon/
  package.json                       # Add "@gaolda/orchestrator" & "@gaolda/cursor-layer"
  src/db.ts                          # Migration 003_milestone3 (trust_grants, worktrees, mcp_servers, cli_sessions, installed_vsix)
  src/milestone3-store.ts            # SQLite store for M3 entities
  src/milestone3-handlers.ts         # Ring 2 JSON-RPC & WS streaming handlers + Promote Worktree to IDE integration
  src/server.ts                      # Wire M3 handlers, worktree-aware ide.ensure, and graceful teardown
  tests/milestone3-rpc.test.ts       # End-to-end daemon RPC + WS tests for M3

packages/cli/
  src/client.ts                      # Typed RpcMethodResultMap entries for M3 RPCs
  src/commands.ts                    # `gaolda worktrees`, `gaolda agents`, `gaolda mcp`, `gaolda skills`, `gaolda trust`, `gaolda extensions`
  tests/cli.test.ts                  # CLI tests for M3 subcommands

packages/app-ui/
  src/services/daemonClient.ts       # Typed M3 RPC + WS event bindings
  src/components/TopBar.tsx          # Active promoted worktree branch indicator + quick return button
  src/components/WorktreeFleetPanel.tsx   # Multi-repo Worktrees diff reviewer, Promote-to-IDE & 5-CLI Turn Cards / PTY runner
  src/components/CursorOverlay.tsx        # Cmd/Ctrl+K Inline Edit hunk modal & Cmd/Ctrl+I Composer @context drawer
  src/components/TrustMcpSkillsView.tsx   # Settings panel for Trust Grant, MCPs + Importer, SKILL.md catalog & Offline .vsix installer
  src/components/SettingsView.tsx         # Wire MCP/Skills/Extensions/Trust tabs
  src/App.tsx                             # Wire Cmd+K / Cmd+I shortcuts, worktree promotion & Fleet panel
  src/i18n/messages.ts                    # Pure Gaolda ES + EN strings for all M3 views
  src/styles/gaolda-tokens.css            # Fluid responsive styles for M3 panels/modals
  tests/app-ui.test.tsx                   # Full UI tests for Worktrees, 5 CLIs, Trust/MCP/Skills, Cmd+K, Composer & VSIX
```

---

## Tasks

### Task 1: Ring 2 Milestone 3 Contracts (`@gaolda/contracts`) & SQLite Migration (`003_milestone3`)
- [ ] Write failing schema & DB migration tests (covering Trust Grant, Worktrees, MCP, Skills, CLI Turn Cards, Cursor FIM/InlineEdit/Composer, VSIX, and v2→v3 SQLite upgrade).
- [ ] Implement `packages/contracts/src/milestone3.ts`, extend `rpc.ts` & `index.ts`, add migration `003_milestone3` in `packages/daemon/src/db.ts` and `packages/daemon/src/milestone3-store.ts`.
- [ ] Run tests, build, typecheck, and commit.

### Task 2: `@gaolda/orchestrator` — Trust Grant & Multi-Repo Git Worktree Manager
- [ ] Write failing tests covering Review Focus #1 (SHA-256 trust drift) and #2 (`.git/info/exclude`, path traversal rejection, real git worktree create/diff/test/merge/squash/discard).
- [ ] Implement `packages/orchestrator` bootstrap, `trust-grant.ts`, and `worktree-manager.ts`.
- [ ] Run tests, build, typecheck, and commit.

### Task 3: `@gaolda/orchestrator` — MCP Manager (stdio/HTTP + Importer) & `SKILL.md` Loader
- [ ] Write failing tests covering MCP CRUD, multi-IDE import (Claude/Cursor/VS Code), Offline/SSRF guard, Trust Grant enforcement, `SKILL.md` frontmatter + script trust gating.
- [ ] Implement `mcp-manager.ts` and `skills-loader.ts`.
- [ ] Run tests, build, typecheck, and commit.

### Task 4: `@gaolda/orchestrator` — Declarative 2-Layer Adapter for All 5 CLIs & `.gaolda/bus/`
- [ ] Write failing tests covering Review Focus #5: PATH auto-detection for `claude`, `opencode`, `codex`, `pi`, `gemini`; `.gaolda/harnesses/*.json` overrides; Layer 1 JSON-stream Turn Card parsing + malformed-line resilience + `--resume`; Layer 2 PTY interactive input/resize + clean process-tree kill; `.gaolda/bus/` append-only messaging.
- [ ] Implement `cli-adapter.ts` and wire package exports.
- [ ] Run tests, build, typecheck, and commit.

### Task 5: `@gaolda/cursor-layer` — `@context`, Tab FIM, Inline Edit (`Cmd+K`), Composer & Offline `.vsix`
- [ ] Write failing tests covering Review Focus #3 (Zip-Slip & invalid `.vsix`) and #4 (FIM debounce + `AbortController` single-flight + `/infill` & chat fallback, Inline Edit hunk Accept/Reject/Iterate + stale-base hash guard, Composer `@file/@folder/@symbol/@git/@terminal/@docs/@web` + Offline blocking).
- [ ] Implement `packages/cursor-layer` (`context-resolver.ts`, `fim-engine.ts`, `inline-edit.ts`, `composer.ts`, `vsix-installer.ts`).
- [ ] Run tests, build, typecheck, and commit.

### Task 6: Daemon Ring 2 RPC/WS Wiring, `gaolda` CLI Subcommands & Responsive Gaolda UI
- [ ] Write failing end-to-end tests in `packages/daemon/tests/milestone3-rpc.test.ts`, `packages/cli/tests/cli.test.ts`, and `packages/app-ui/tests/app-ui.test.tsx`.
- [ ] Implement `packages/daemon/src/milestone3-handlers.ts`, wire into `server.ts` (including Promote Worktree to IDE in `ide.ensure`), extend `packages/cli`, and build the responsive Gaolda UI panels (`WorktreeFleetPanel`, `CursorOverlay`, `TrustMcpSkillsView`, `TopBar` worktree pill, ES/EN `messages.ts`).
- [ ] Run full monorepo verification (`pnpm format && pnpm lint && pnpm build && pnpm typecheck && pnpm test && pnpm audit:telemetry && pnpm audit:licenses`), fix any issues, and commit.
