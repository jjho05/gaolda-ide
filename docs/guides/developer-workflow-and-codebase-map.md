# Gaolda IDE — Guía de Flujo de Desarrollo y Mapa "Dónde Tocar Qué"

Referencia rápida para desarrolladores, contribuidores y mantenedores. Responde en segundos: **¿en qué archivo vive X?, ¿cómo fluye una petición de punta a punta?, ¿cómo agrego una feature sin romper invariantes?**

---

## 1. Regla de Oro: Arquitectura de 3 Anillos

Antes de tocar una sola línea, respeta los límites entre anillos:

```text
Anillo 3 (UI / CLI / Shell)  ──▶  Anillo 2 (Contratos Zod)  ──▶  Anillo 1 (Daemon + Motores)
apps/desktop, app-ui,             packages/contracts             daemon, model-hub, orchestrator,
theia-ide, cli                                                   cursor-layer, agent-harness
```

- **Nunca** importes `better-sqlite3`, `fs` de estado (`~/.gaolda`) ni `child_process` directo desde `packages/app-ui`. Todo pasa por `daemonClient.ts` → JSON-RPC 2.0 / WebSocket (`/rpc` y `/ws`).
- **Nunca** cambies un contrato RPC solo de un lado: todo cambio de payload se actualiza primero en `packages/contracts`, luego en `packages/daemon`, y al final en `packages/app-ui` y `packages/cli`.
- **Nunca** agregues un listener extra con `client.onEvent` sin considerar el bus central de `App.tsx` (las pruebas unitarias de UI inyectan un único subscriber limpio en `App.tsx`).

---

## 2. Mapa Rápido: "Si quiero cambiar X, ¿dónde toco?"

### UI, Modos, Atajos y Apariencia (`packages/app-ui`)
| Qué quieres modificar | Archivo(s) exacto(s) | Invariante crítica a no romper |
|---|---|---|
| Modos (`IDE + Agents` / `Solo IDE` / `Agents`), atajos globales, estado maestro y suscripción WS | `packages/app-ui/src/App.tsx` | **Zero-Unmount**: ocultar iframes con `.gaolda-pane--hidden`, nunca desmontarlos al cambiar de modo. Usar `⌘⌥` / `Ctrl+Alt` sin colisiones con Theia. |
| Barra superior, pills de modo, botón `⌘⇧P`, `⌘⌥K`, pill de worktree activo | `packages/app-ui/src/components/TopBar.tsx` | Mantener accesibilidad (`aria-label`, `title`) y compatibilidad con modo enfoque. |
| Paleta de comandos (`⌘⇧P`) | `packages/app-ui/src/components/CommandPalette.tsx` + acciones en `App.tsx` | Navegación completa por teclado (`↑/↓/Enter/Escape`). |
| Vista IDE + Right Tool Rail (5 paneles) | `packages/app-ui/src/components/LazyIdeFrame.tsx` | Respetar `allowAgentDock` (false en `Solo IDE`) e hidratación perezosa. |
| Vista dedicada Modo Agents | `packages/app-ui/src/components/ModeAppView.tsx` | Pill de contexto (`activeModelCtxSize`) viene por props desde `App.tsx`. |
| Multi-Terminal Deck (`@xterm/xterm`, splits `1x1`/`2x1`/`2x2`, lanzador CLIs, Shared Bus) | `packages/app-ui/src/components/MultiTerminalDeck.tsx` | Limpiar listeners/addons al cerrar panel; no usar `role="group"` en `<div>` (usar `<fieldset>` por Biome a11y). |
| Edición Inline (`⌘⌥K`) y Composer (`⌘⌥I`) | `packages/app-ui/src/components/CursorOverlay.tsx` | Leer contexto sincronizado del editor (`cursor.getEditorContext`), soportar `Escape`, **Cancel** y **Apply All**. |
| Model Hub, Setup 1-clic, Semáforo RAM y Cloud APIs | `packages/app-ui/src/components/ModelHubView.tsx` | Nunca mostrar ni pedir API keys por logs/RPC plano; bloquear cargas rojas sin `confirmOversize`. |
| Ajustes Unificados (Esencial / Avanzado, buscador, inputs numéricos) | `packages/app-ui/src/components/SettingsView.tsx` | Usar `NumericSettingInput` para permitir borrar y reescribir sin saltar a `0`/`NaN`. |
| Asistente de Primera Apertura + Importer Multi-IDE | `packages/app-ui/src/components/OnboardingWizard.tsx` | Debe funcionar 100% sin Ollama ni API keys (ruta Setup Local 1-clic). |
| Spec Graph (Navegador / DAG SVG) | `packages/app-ui/src/components/SpecGraphView.tsx` | Sincronización bidireccional con `.gaolda/specs/*.md`. |
| Vista Previa Web (Live + CDP DevTools) | `packages/app-ui/src/components/BrowserPreviewPanel.tsx` | Restringir iframe a loopback (`127.0.0.1` / `localhost`). |
| Trust Grant, MCP (`args`/`envKeys`), Skills y `.vsix` | `packages/app-ui/src/components/TrustMcpSkillsView.tsx` | Respetar Trust Grant y Modo Offline. |
| Worktrees Fleet | `packages/app-ui/src/components/WorktreeFleetPanel.tsx` | Mostrar errores estructurados (`DIRTY_WORKING_TREE`, `MERGE_CONFLICT`, etc.). |
| Traducciones ES / EN | `packages/app-ui/src/i18n/messages.ts` | Mantener paridad estricta de llaves entre `es` y `en` (TypeScript strict). |
| Tokens CSS (Dark / Light) | `packages/app-ui/src/styles/gaolda-tokens.css` | Mantener contraste WCAG en ambos temas (`gaolda-dark` y `gaolda-light`). |
| Cliente HTTP / WS del frontend | `packages/app-ui/src/services/daemonClient.ts` | Pausar polling HTTP cuando WS esté abierto; usar brackets en IPv6. |

### Shell Desktop Rust / Tauri (`apps/desktop/src-tauri`)
| Qué quieres modificar | Archivo(s) exacto(s) | Invariante crítica a no romper |
|---|---|---|
| Arranque Tauri, menús nativos OS, `single-instance`, `RunEvent::Exit` | `apps/desktop/src-tauri/src/lib.rs` | En macOS `×` oculta; `⌘Q` / `RunEvent::Exit` mata PTYs nativos y ejecuta `daemon.shutdown`. |
| Gestión del daemon, verificación PID+TCP, limpieza de huérfanos, resolución Node | `apps/desktop/src-tauri/src/commands.rs` | Validar siempre loopback; en standalone priorizar sidecar `gaolda-node` sin depender de Homebrew. |
| PTY nativo multi-OS (`portable-pty`) | `apps/desktop/src-tauri/src/pty.rs` | Limitar buffer circular (256 KB), sanitizar `cols`/`rows`, liberar procesos en `kill_all_ptys`. |
| Configuración Tauri, CSP y Auto-Updater | `apps/desktop/src-tauri/tauri.conf.json`, `tauri.standalone.conf.json`, `tauri.updater.conf.json` | Mantener CSP estricta (`127.0.0.1` / `localhost`) y auto-updater apagado en Modo Offline. |

### Daemon, Contratos, SQLite y Seguridad (`packages/contracts`, `packages/daemon`)
| Qué quieres modificar | Archivo(s) exacto(s) | Invariante crítica a no romper |
|---|---|---|
| Esquemas Zod y catálogo de 97 métodos RPC | `packages/contracts/src/rpc.ts` y módulos temáticos en `packages/contracts/src/` | Todo método nuevo debe quedar en `RPC_METHODS` con esquema estricto de entrada/salida. |
| Servidor HTTP/WS del daemon, router RPC, `projects.listFiles`, guardas de workspace | `packages/daemon/src/server.ts` | Mapear `ZodError` → `-32602`; `projects.listFiles` asíncrono con tope 20K; rechazar directorios borrados (`C11`). |
| Autenticación Bearer 256-bit y orígenes permitidos | `packages/daemon/src/auth.ts` | Mantener `tauri.localhost` en allowlist; archivo `daemon.json` con `0600`. |
| SQLite WAL y migraciones versionadas (`001`–`005`) | `packages/daemon/src/db.ts` | Nunca editar una migración ya publicada; agrega siempre `version: N+1` idempotente y con `ON DELETE CASCADE`. |
| Preferencias UI y aislamiento `THEIA_CONFIG_DIR` | `packages/daemon/src/editor-settings.ts`, `packages/daemon/src/server.ts` | Parseo *fail-closed* de `ui_preferences` (si se corrompe, preservar `offlineMode: true`); Theia escribe en `~/.gaolda/theia-config`. |
| Handlers de Model Hub / M3 / M4 | `packages/daemon/src/{model-hub-handlers,milestone3-handlers,milestone4-handlers}.ts` | Validar `offlineMode` antes de cualquier salida a red y Trust Grant antes de ejecutar código de repo. |
| Arranque seguro, lock single-instance y probe TCP | `packages/daemon/src/lifecycle.ts` | Verificar `probeTcpListening`, no confiar solo en PID reciclado (`C09`). |

### Motores de Dominio (`model-hub`, `orchestrator`, `cursor-layer`, `agent-harness`, `theia-ide`)
| Qué quieres modificar | Archivo(s) exacto(s) | Invariante crítica a no romper |
|---|---|---|
| Catálogo GGUF y Setup 1-clic | `packages/model-hub/src/catalog.ts`, `ram-budget.ts` | Mantener metadatos exactos de tamaño/cuantización para que el semáforo de RAM no mienta. |
| Descargas HF con `Range` (206), SHA-256 y `statfs` | `packages/model-hub/src/downloader.ts`, `runtime-archive.ts` | Verificar espacio libre antes de descargar; no dejar `.part` corruptos como `.gguf`. |
| Controlador `llama-server` y auto-unload | `packages/model-hub/src/llama-server-controller.ts` | Matar limpiamente el proceso en `unload`, inactividad y `shutdown`. |
| Keychain del SO y descubrimiento Ollama/LM Studio | `packages/model-hub/src/keychain-store.ts`, `provider-discovery.ts` | Nunca devolver secretos en texto plano por RPC; Gemini preset en `/v1beta`. |
| Hybrid Router por rol | `packages/model-hub/src/hybrid-router.ts` | Soportar degradación limpia a local cuando `offlineMode === true`. |
| 7 CLIs integrados, harnesses globales, POSIX PTY y teardown | `packages/orchestrator/src/cli-adapter.ts` | No usar `.unref()` en timers de teardown (`C04`); respetar `envAllowlist` y escalar `SIGTERM` → `SIGKILL` en nietos. |
| Git Worktrees y merge seguro | `packages/orchestrator/src/worktree-manager.ts` | Pre-chequear `DIRTY_WORKING_TREE`; rollback automático en `MERGE_CONFLICT`; usar `.git/info/exclude`. |
| MCP (`stdio` + SSE + `tools/call`) | `packages/orchestrator/src/mcp-manager.ts` | Bloquear MCPs remotos en Modo Offline; matar por grupo de procesos. |
| Spec Graph (Kahn + DFS) y workers reales | `packages/orchestrator/src/spec-graph.ts`, `packages/daemon/src/milestone4-handlers.ts` | Respetar concurrencia del perfil (`Eco: 1`, `Balanced: 2`, `Performance: 4`). |
| Browser Preview CDP | `packages/orchestrator/src/browser-preview.ts` | Cero Chromium embebido; bloquear hosts no-loopback en Modo Offline. |
| Tab FIM, Inline Edit, Composer y Rollbacks | `packages/cursor-layer/src/{fim-engine,inline-edit,composer}.ts` | Validar SHA-256 (`STALE_FILE_BASE`), fallback O(m+n) si LCS > 4M celdas, escribir snapshot en `.gaolda/rollback/` (máx 25). |
| Context Resolver (`@file`, `@url`, `@terminal`) y Anti-SSRF | `packages/cursor-layer/src/context-resolver.ts` | Bloquear `169.254.169.254`, RFC1918, `::1`, `fc00::/7`, `metadata.google.internal` y redirecciones privadas. |
| Compactación local proporcional y `DSH_HOME` | `packages/agent-harness/src/{gaolda-dsh-patch,lazy-agent-host-controller}.ts` | Calcular política con `computeCompactionPolicyForContext(ctxSize)`; aislar `DSH_HOME` por proyecto. |
| Theia `gaolda-fim` y `LoopbackAuthBridge` | `packages/theia-ide/src/{gaolda-fim/extension.js,loopback-auth-bridge.ts,lazy-host-controller.ts}` | Exigir `embedSecret` por lanzamiento (`403` sin token); mantener sincronización de contexto del editor. |

---

## 3. Flujos Internos Clave (De Punta a Punta)

### Flujo 1 — Petición UI → Daemon → Persistencia / Evento WebSocket
1. Un componente en `packages/app-ui/src/components/*.tsx` llama `client.call("namespace.method", params)` en `packages/app-ui/src/services/daemonClient.ts`.
2. `daemonClient` envía `POST http://127.0.0.1:<port>/rpc` con `Authorization: Bearer <token>`.
3. `packages/daemon/src/server.ts` valida `Origin` y Bearer (`auth.ts`), despacha al handler y valida `params` con Zod (`packages/contracts`). Si falla Zod → responde `-32602`.
4. El handler delega a `@gaolda/model-hub`, `@gaolda/orchestrator`, `@gaolda/cursor-layer` o `@gaolda/agent-harness`, actualiza SQLite WAL (`db.ts`) si corresponde y emite eventos por WebSocket (`/ws`).
5. `App.tsx` recibe el evento WS en su único listener central y propaga estado actualizado por props.

### Flujo 2 — Multi-Terminal PTY con Worktree Aislado y Bus Compartido
1. En `MultiTerminalDeck.tsx`, el usuario activa **Rama aislada (Worktree)** y hace clic en un CLI (ej. `agy` o `opencode`).
2. Si el toggle está activo, llama `worktrees.create` → `worktree-manager.ts` crea `.gaolda/worktrees/<taskId>` y excluye `.gaolda/worktrees` en `.git/info/exclude`.
3. Llama `clis.start` con `cwd = worktree.path` y `busDir = <repoRoot>/.gaolda/bus`.
4. `cli-adapter.ts` resuelve el ejecutable (7 integrados o `~/.gaolda/harnesses/*.json`), filtra variables según `envAllowlist` + Keychain (y purga llaves cloud si `offlineMode === true`), y abre un PTY real (POSIX bridge o Tauri Rust `pty_spawn`).
5. La salida fluye por eventos WS (`cli.output`) a `@xterm/xterm`; al redimensionar llama `clis.resize` (`TIOCSWINSZ`/`SIGWINCH`).
6. Al cerrar sesión, `terminateChildTree` envía `SIGTERM` y escala a `SIGKILL` para que no queden procesos nietos huérfanos.

### Flujo 3 — Edición Asistida (`⌘⌥K` / `⌘⌥I`) con Rollback Seguro
1. En Theia, `gaolda-fim/extension.js` detecta archivo/selección activa y envía `cursor.setEditorContext` vía `LoopbackAuthBridge` (autenticado con `embedSecret`).
2. El usuario pulsa `⌘⌥K` → `CursorOverlay.tsx` consulta `cursor.getEditorContext` y pre-llena archivo y selección.
3. `cursor.inlineEdit` calcula el hash SHA-256 base del archivo, consulta al modelo del Hybrid Router y genera un diff (usando fallback O(m+n) si LCS > 4M celdas).
4. Al pulsar **Apply**, `cursor.applyInlineEdit` re-verifica el SHA-256 en disco:
   - Si el archivo cambió o fue movido → rechaza con `STALE_FILE_BASE` sin crear archivos fantasma.
   - Si coincide → guarda snapshot previo en `<repo>/.gaolda/rollback/` y aplica el cambio atómicamente.

---

## 4. Recetas Paso a Paso para Tareas Comunes

### Receta A — Agregar un nuevo método JSON-RPC 2.0
1. Define el nombre en `RPC_METHODS` y sus esquemas Zod de entrada/salida en `packages/contracts/src/rpc.ts` (y archivo de dominio correspondiente).
2. Registra el handler en `packages/daemon/src/` (`server.ts`, `model-hub-handlers.ts`, `milestone3-handlers.ts` o `milestone4-handlers.ts`) validando con el esquema Zod.
3. Si aplica a CLI, agrégalo en `packages/cli/src/commands.ts` (con soporte `--json`).
4. Consúmelo en `packages/app-ui` vía `client.call(...)`.
5. Añade pruebas en `packages/daemon/tests/` y `packages/cli/tests/`, y actualiza el conteo en `README.md`.

### Receta B — Agregar una migración SQLite
1. Abre `packages/daemon/src/db.ts`.
2. **No edites** migraciones `1..5` ya publicadas.
3. Agrega la migración `version: 6` con SQL idempotente (`CREATE TABLE IF NOT EXISTS` o migración transaccional con tabla temporal) y claves foráneas con `ON DELETE CASCADE`.
4. Prueba migración desde base vacía y desde versión `5` existente en `packages/daemon/tests/`.

### Receta C — Agregar un CLI integrado o harness personalizado
- **Para uso personal (sin tocar código):** crea un archivo JSON en `~/.gaolda/harnesses/<mi-cli>.json` (ver plantilla en [`user-workflows-guide.md`](user-workflows-guide.md#personalizar-clis-con-harnesses-globales)).
- **Para integrarlo en el código base:** edita `BUILTIN_CLI_PROFILES` en `packages/orchestrator/src/cli-adapter.ts`, agrega el tipo en `packages/contracts/src/milestone3.ts` y actualiza las pruebas de descubrimiento en `packages/orchestrator/tests/`, `packages/daemon/tests/milestone3-rpc.test.ts` y `packages/cli/tests/cli.test.ts`.

### Receta D — Agregar un escenario nuevo a Chaos QA
1. Abre `scripts/chaos-qa-suite.mjs`.
2. Agrega un bloque `await scenario("C19", "<descripción clara>", async () => { ... })` usando directorios temporales bajo `root` (nunca `~/.gaolda`).
3. Ejecuta `pnpm build && pnpm run qa:chaos` y documéntalo en [`docs/qa/qa-master-playbook.md`](../qa/qa-master-playbook.md).

---

## 5. Diagnóstico Rápido de Problemas Comunes en Desarrollo

| Síntoma | Causa más frecuente | Cómo diagnosticar / resolver |
|---|---|---|
| `cargo test` falla en `tauri::generate_context!()` | Falta `packages/app-ui/dist` | Ejecuta `pnpm --filter @gaolda/app-ui build` (o `pnpm build`) antes de `cargo test`. |
| `pnpm run qa:chaos` falla con `ERR_MODULE_NOT_FOUND` | Paquetes sin compilar (`dist/` viejo o inexistente) | Ejecuta `pnpm build` antes de `pnpm run qa:chaos`. |
| Iframe de Theia en blanco o `403` | `embedSecret` desincronizado o origen no permitido | Revisa `packages/daemon/src/auth.ts` (`DEFAULT_ALLOWED_ORIGINS`) y `packages/theia-ide/src/loopback-auth-bridge.ts`. |
| `.app` en macOS crashea con `SIGABRT` en otra Mac | `gaolda-node` enlazado a Homebrew `@rpath/libnode` | Verifica `otool -L` y corre `pnpm run release:stage -- --node-bin=<node-oficial-autocontenido>`. |
| Biome marca error de a11y en UI | Uso de `role="group"` en `<div>` o botón sin `type="button"` | Usa `<fieldset>`/`<button type="button">` y corre `pnpm lint`. |
| Pruebas de `app-ui` fallan al agregar `client.onEvent` | El mock de test usa un único slot `bus.listener` | Sube la suscripción a `App.tsx` y pasa el dato derivado por props. |

---

## 6. Ciclo Diario de Trabajo Recomendado

```bash
# 1. Crear rama
git checkout -b feat/mi-cambio

# 2. Desarrollar y probar solo el paquete afectado (iteración rápida)
pnpm --filter @gaolda/daemon test
pnpm --filter @gaolda/app-ui test

# 3. Antes de commit / PR (verificación completa)
pnpm format
pnpm lint && pnpm typecheck && pnpm build
pnpm audit:telemetry && pnpm audit:licenses
pnpm test && pnpm run qa:chaos && pnpm run stress:8gb
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```
