# Changelog

Todos los cambios notables en **Gaolda IDE** se documentan en este archivo.
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto adhiere a [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Workbench de 3 Modos Zero-Unmount**: Modos `IDE + Agents` (`⌘⌥1`), `Solo IDE` (`⌘⌥2`) y `Modo Agents` (`⌘⌥3`) con cambio instantáneo sin desmontar iframes (`.gaolda-pane--hidden`), modo de inicio `remember`, persistencia de layout e hibernación real bajo demanda (`0 MB`).
- **Command Palette (`⌘⇧P`) y Atajos sin Colisiones**: Esquema global `⌘⌥` / `Ctrl+Alt` (`1/2/3/B/L/J/P/G/W/K/I/M`) libre de conflictos con Eclipse Theia y el sistema operativo, más ajustes unificados colapsables (**Esencial / Avanzado**) con buscador completo.
- **Setup Local en 1 Clic (Zero-Ollama)**: Instalación automática de `llama-server` + descarga del modelo GGUF adecuado al hardware directamente desde el Onboarding y el Model Hub, con preflight de disco (`statfs`), descargas resumibles HTTP `Range` (`206`) y verificación SHA-256.
- **Compactación Automática Proporcional al Contexto Local**: Ajuste dinámico de umbrales de compactación y retención en `@gaolda/agent-harness` según el `ctxSize` real del modelo local, con indicador en vivo (`Ctx · Auto-compact`) en la barra superior.
- **Multi-Terminal Real PTY Deck (`MultiTerminalDeck.tsx`)**:
  - Backend PTY nativo en Rust (`apps/desktop/src-tauri/src/pty.rs`) basado en `portable-pty` con buffer circular, `resize` real y cierre limpio en `RunEvent::Exit`.
  - Bridge POSIX PTY en `@gaolda/orchestrator` con `TIOCSWINSZ`/`SIGWINCH` y limpieza determinística de procesos nietos (`SIGTERM` → `SIGKILL`).
  - Splits `1x1` / `2x1` / `2x2` sobre `@xterm/xterm` (fit, search, web-links), toggle **Rama aislada (Worktree)**, acciones Diff / IDE / Merge y drawer del Shared Bus.
- **7 CLIs Integrados + Harnesses Globales**: Añadidos **Antigravity CLI (`agy`)** y **Shell interactivo (`shell`)** junto a Claude Code, Codex, Gemini CLI, OpenCode y Aider; soporte de perfiles globales en `~/.gaolda/harnesses/*.json`, `envAllowlist` estricto e inyección segura de secretos desde Keychain.
- **MCP Completo (`tools/call` + SSE) e Inyección de Skills**: Handshake MCP completo (`initialize` → `notifications/initialized` → `tools/list` / `mcp.callTool`), soporte de transporte SSE (`event: endpoint`), gestión de `args`/`envKeys` en UI e inyección de `SKILL.md` y MCPs aprobados al agente.
- **Ejecución Real de Workers en Spec Graph**: `specs.dispatchReady` crea worktrees aislados, lanza workers CLI reales, persiste `cli_session_id`, actualiza estados automáticamente y publica `spec.completed` / `spec.failed` en `<repoRoot>/.gaolda/bus/`.
- **Suite Automatizada Extreme Chaos QA (`pnpm run qa:chaos`)**: 18 escenarios adversarios (`C01`–`C18`) cubriendo documentos >10 MB / 50K líneas, cambios/renombres concurrentes (`STALE_FILE_BASE`), cancelación de CLIs, conflictos Git, arranque virgen sin Ollama, cortes TCP mid-download, `SIGKILL`, Anti-SSRF, rutas Unicode/emoji y contextos chicos.
- **Puente de Contexto del Editor y Rollbacks Automáticos**: RPCs `cursor.setEditorContext` / `cursor.getEditorContext`, sincronización desde `gaolda-fim`, hidratación de `@terminal` y snapshots automáticos pre-escritura en `.gaolda/rollback/` (rotación de 25 copias).
- **Documentación y Gobernanza Open Source**: `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md` y plantillas de Issues/PRs.

### Changed
- **Protocolo JSON-RPC 2.0**: Ampliado a **97 métodos** tipados con Zod en `@gaolda/contracts` y mapeo estricto `ZodError` → `-32602 INVALID_PARAMS`.
- **Persistencia SQLite WAL**: Migración `005_foreign_keys_and_worktree_reuse` con `ON DELETE CASCADE` y parseo *fail-closed* de `ui_preferences`.
- **Aislamiento de Configuración**: `THEIA_CONFIG_DIR` movido a `~/.gaolda/theia-config` y `DSH_HOME` aislado por proyecto.
- **Reducción del Bundle Desktop (~55 MiB)**: Removido `@theia/ai-core` redundante del build de Eclipse Theia (`19` módulos limpios).
- **CI / Release Pipelines**: Integrados `pnpm build`, `pnpm run qa:chaos`, `pnpm run stress:8gb` y `cargo test` (19 pruebas Rust) en `.github/workflows/ci.yml` y `release.yml`.

### Security
- **LoopbackAuthBridge (`embedSecret`)**: Secreto efímero por lanzamiento para autenticar superficies embebidas y lista blanca explícita de orígenes (`tauri.localhost`).
- **Anti-SSRF Estricto en Context Resolver**: Validación de IP, DNS y redirecciones en `@url` bloqueando `169.254.169.254`, RFC1918, `::1`, `fc00::/7` y `metadata.google.internal`.
- **Git Worktree Safety**: `WorktreeGitError` tipado (`NOT_A_GIT_REPO`, `NO_COMMITS`, `DIRTY_WORKING_TREE`, `MERGE_CONFLICT`) con rollback automático (`git merge --abort` / `git reset --merge`) en conflictos.
- **Single-Instance & Orphan Reaping (Rust)**: Verificación de PID en `daemon.json`, instancia única nativa (`tauri-plugin-single-instance`) y limpieza de subprocesos huérfanos tras crashes.

### Fixed
- **Documentos gigantes (>4M celdas LCS)**: Fallback O(m+n) en diff para evitar OOM en `inline-edit.ts` y `composer.ts`, más corrección de desplazamiento acumulado en hunks `+`.
- **Teardown de PTY con procesos nietos (`C04`)**: Eliminados timers `.unref()` prematuros en teardown para garantizar limpieza determinística y estado `"interrupted"`.
- **Tab FIM y Gemini Cloud**: Propagación de `documentId` + limpieza de fences Markdown en FIM y corrección del preset Gemini `/v1beta`.
- **Resiliencia del Daemon y Cliente**: `projects.listFiles` asíncrono con tope 20K, guarda de directorios eliminados (`C11`), normalización de IDs VSIX, pausa de polling HTTP cuando WebSocket está abierto, brackets IPv6 y timeouts largos (60s–600s) en CLI.

---

## [0.1.0-alpha.1] — Fundación y Milestones 0–5

- **Milestone 0 & 1**: Arquitectura de 3 anillos (`apps/desktop`, `@gaolda/contracts`, `@gaolda/daemon`), SQLite WAL, CLI headless `gaolda`, Hardware Profiler (`Eco / Balanced / Performance`), Eclipse Theia 1.77 con hidratación perezosa e hibernación, auditorías de telemetría (0%) y licencias.
- **Milestone 2**: Model Hub local con catálogo GGUF, semáforo de RAM, Hugging Face + SHA-256, importación USB offline, `llama-server`, descubrimiento Ollama/LM Studio, Keychain del SO y Hybrid Router.
- **Milestone 3**: Cursor Layer (Tab FIM, Inline Edit, Composer), Git Worktrees multi-repo, adaptador multi-CLI, bus `.gaolda/bus/`, Repository Trust Grant, MCP Manager, Skills y `.vsix` offline.
- **Milestone 4**: Dual Spec Graph (`.gaolda/specs/*.md` con DAG Kahn/DFS), Browser Preview On-Demand (Live + CDP loopback), suite de estrés offline 8 GB (`stress:8gb`) y staging standalone multi-OS.
- **Milestone 5**: Extensión `gaolda-fim`, asistente de primera apertura + importador multi-IDE, Right Tool Rail, identidad visual *Cámara Abierta* (Dark/Light, ES/EN) y CI 3-OS (macOS, Linux, Windows).
