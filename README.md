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

## Cross-OS QA Releases (Unsigned Builds)

Tagged releases (`v*.*.*`) automatically build native installers via GitHub Actions (`.github/workflows/release.yml`):

- **macOS (`.dmg`)**: If Gatekeeper warns about an unsigned app, right-click → **Open** or run:
  ```bash
  xattr -cr "/Applications/Gaolda IDE.app"
  ```
- **Linux (`.AppImage` / `.deb`)**:
  ```bash
  chmod +x Gaolda-IDE*.AppImage && ./Gaolda-IDE*.AppImage
  ```
- **Windows (`.msi` / `.exe`)**: In Windows Defender SmartScreen, click **More info → Run anyway**.

## Documentation

- Architecture Design Spec: [`docs/superpowers/specs/gaolda-ide-architecture-design.md`](docs/superpowers/specs/gaolda-ide-architecture-design.md)
- Brand Manual (v3.0 — *Cámara Abierta*): [`docs/superpowers/specs/gaolda-brand-identity.md`](docs/superpowers/specs/gaolda-brand-identity.md)
- Milestone 1 Plan: [`docs/superpowers/plans/gaolda-ide-plan-01-foundation.md`](docs/superpowers/plans/gaolda-ide-plan-01-foundation.md)

## License

Dual-licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE). Third-party dependencies are strictly restricted to permissive / weak-copyleft licenses (MIT, Apache-2.0, BSD, ISC, EPL-2.0) and verified in CI.
