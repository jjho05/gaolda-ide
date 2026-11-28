<p align="center">
  <img src="./assets/brand/gaolda-banner-official.svg" alt="Gaolda IDE — Dual-Mode Agentic IDE" width="100%" />
</p>

# Gaolda IDE

**Local-First, Dual-Mode Agentic Development Environment** for macOS, Linux, and Windows.

Gaolda IDE separates lightweight multi-repo agent orchestration (**Modo App**) from a full VS Code-compatible editing experience (**Modo IDE**, built on composed Eclipse Theia + Open VSX), backed by a persistent authenticated daemon (`gaolda-daemon`), headless `gaolda` CLI, Hardware Profiler (`Eco / Balanced / Performance`), and zero-telemetry design.

## Architecture (3 Decoupled Rings)

| Ring | Package(s) | Responsibility |
|---|---|---|
| **Ring 1 · Core Engine** | `packages/daemon` | Persistent background daemon (`127.0.0.1`, 256-bit Bearer, `0600` discovery), SQLite multi-repo registry, Hardware Profiler |
| **Ring 2 · Contracts** | `packages/contracts` | Frozen Zod schemas and JSON-RPC 2.0 wire protocol scoped by `projectId` |
| **Ring 3 · Surfaces** | `packages/cli`, `packages/app-ui`, `packages/theia-ide`, `apps/desktop` | Headless CLI, React dual-mode shell, lazy-hydrated Eclipse Theia + Open VSX, Tauri v2 desktop wrapper |

## Development Requirements

- **Node.js 24 LTS** (single JS runtime across daemon, CLI, and Theia backend)
- **pnpm 10+**
- **Rust (`rustup` / `cargo`)** — required only to build `apps/desktop` (Tauri v2)

## Common Commands

```bash
pnpm install
pnpm audit:telemetry
pnpm audit:licenses
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Cross-OS QA & Packaging Scope

### Milestone 1 Phase 0 Exit Gate QA (Source Build + Tauri Dev)

Run the dual-mode desktop shell from source on macOS, Linux, and Windows (see [`docs/qa/milestone-1-cross-os-checklist.md`](docs/qa/milestone-1-cross-os-checklist.md)):

```bash
pnpm install
pnpm build
pnpm --filter @gaolda/desktop exec tauri dev
```

### Prebuilt Installers & Milestone 4 Standalone Packaging

- **Standalone zero-Node installers** (bundling private Node.js 24 via `bundle.externalBin` plus `packages/daemon` and `packages/theia-ide` via `bundle.resources`) are scheduled for **Milestone 4 (`Plan 04`)**.
- Until Milestone 4 lands, `.github/workflows/release.yml` is gated to manual `workflow_dispatch` and produces **unsigned preview shell artifacts** that still require **Node.js 24 LTS** and a built workspace (or `GAOLDA_DAEMON_BIN` / running `gaolda daemon start`) on the host machine.
- Unsigned preview shell first-run notes:
  - **macOS (`.dmg`)**: If Gatekeeper warns about an unsigned app, right-click → **Open** or run `xattr -cr "/Applications/Gaolda IDE.app"`.
  - **Linux (`.AppImage` / `.deb`)**: Run `chmod +x Gaolda-IDE*.AppImage && ./Gaolda-IDE*.AppImage` (or `sudo apt install ./gaolda-ide*.deb`).
  - **Windows (`.msi` / `.exe`)**: In Windows Defender SmartScreen, click **More info → Run anyway**.

## Documentation

- Architecture Design Spec: [`docs/superpowers/specs/gaolda-ide-architecture-design.md`](docs/superpowers/specs/gaolda-ide-architecture-design.md)
- Brand Manual (v3.0 — *Cámara Abierta*): [`docs/superpowers/specs/gaolda-brand-identity.md`](docs/superpowers/specs/gaolda-brand-identity.md)
- Milestone 1 Plan: [`docs/superpowers/plans/gaolda-ide-plan-01-foundation.md`](docs/superpowers/plans/gaolda-ide-plan-01-foundation.md)

## License

Dual-licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE). Third-party dependencies are strictly restricted to permissive / weak-copyleft licenses (MIT, Apache-2.0, BSD, ISC, EPL-2.0) and verified in CI.
