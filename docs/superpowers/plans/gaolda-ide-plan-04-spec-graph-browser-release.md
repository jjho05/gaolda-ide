# Gaolda IDE — Plan 04: Milestone 4 (Dual Spec Graph, Browser Preview On-Demand, 8 GB Stress & Standalone Packaging)

> **Branch:** `feat/milestone-4-spec-graph-browser-release`
> **Source Spec:** `docs/superpowers/specs/gaolda-ide-architecture-design.md` (§4.6, §5, §6)

## Scope & Deliverables

1. **Ring 2 Contracts & SQLite `004` (`packages/contracts`, `packages/daemon`):**
   - `packages/contracts/src/milestone4.ts`: Zod schemas for Dual Spec Graph (`SpecNode`, `SpecGraphEdge`, `SpecGraphSnapshot`, `SpecGraphMode`, `SpecNodeStatus`, `SpecGraphRun`) and Browser Preview On-Demand (`BrowserCandidate`, `BrowserPreviewStatus`, `BrowserConsoleEntry`, `BrowserNetworkEntry`, `BrowserDomSnapshot`, `BrowserScreenshot`).
   - `packages/contracts/src/rpc.ts`: register 15 new M4 JSON-RPC methods (`specs.*` and `browser.*`).
   - `packages/daemon/src/db.ts`: migration `004_milestone4_spec_graph_and_browser` (`spec_graph_plans`, `spec_graph_runs`).

2. **Dual Spec Graph Engine (`packages/orchestrator/src/spec-graph.ts`):**
   - Single source of truth in `.gaolda/specs/*.md` YAML frontmatter (`id`, `title`, `depends_on`, `status`, `mode`, `agent_profile`, `worktree`).
   - Bidirectional Markdown writeback preserving body content verbatim.
   - Topological sort + Kahn/DFS cycle detection (`cyclePaths`), dependency gating, and profile-aware concurrency (`eco: 1`, `balanced: 3`, `performance: 8`) for Executable DAG dispatch into isolated worktrees.

3. **Browser Preview On-Demand (`packages/orchestrator/src/browser-preview.ts`):**
   - Zero bundled Chromium (0 MB installer bloat, 0 MB RAM at rest); discovers system Chrome, Edge, Brave, and Chromium across macOS, Linux, and Windows.
   - Launches headless CDP session strictly on `127.0.0.1` (`shell: false`, full process-tree cleanup on `stop()`).
   - Native CDP client supporting `navigate` (fail-closed loopback-only in Offline Mode), `screenshot`, `console` ring buffer, `network` ring buffer, `domSnapshot`, and `localhost:*` dev port auto-detection.

4. **Daemon RPCs, CLI & App UI (`packages/daemon`, `packages/cli`, `packages/app-ui`):**
   - `packages/daemon/src/milestone4-handlers.ts` wired into `server.ts` with WS event broadcasts and clean `stop()` browser teardown.
   - CLI subcommands: `gaolda specs ...` and `gaolda browser ...`.
   - `SpecGraphView.tsx` (Navigator + Executable DAG mode switch, visual dependency graph, bidirectional node creation/updates, ready-node dispatch) and `BrowserPreviewPanel.tsx` (system browser discovery, detected `localhost:*` chips, URL bar, screenshot preview, Console/Network/DOM tabs, Stop button) with full ES/EN i18n and zero brand leaks.

5. **8 GB RAM Stress Suite, Offline Rehearsal & Standalone Release Packaging (`scripts/`, `.github/workflows/release.yml`):**
   - `scripts/stress-8gb-offline.mjs` + `scripts/__tests__/stress-and-packaging.test.mjs`: automated 8 GB Eco profile stress & 100% offline rehearsal.
   - `scripts/prepare-standalone-bundle.mjs`: deterministic cross-OS standalone bundle staging helper.
   - Upgraded `.github/workflows/release.yml` for Milestone 4 standalone multi-OS installers (`.dmg`, `.AppImage`, `.deb`, `.msi`).

## Verification Gate

- `pnpm format` & `pnpm lint` (0 errors)
- `pnpm typecheck` (all packages)
- `pnpm test` (all packages + scripts)
- `cargo test` (`apps/desktop/src-tauri`)
- `pnpm audit:telemetry` & `pnpm audit:licenses` (0 violations)
- `pnpm run stress:8gb` (pass)
