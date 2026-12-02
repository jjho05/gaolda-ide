# Gaolda IDE — Plan 03: Capa Cursor, Worktrees Multi-Repo y los 5 CLIs (Hito 3)

> **Estado:** ✅ **Completado y fusionado en `main`.**  
> **Especificación:** [`gaolda-ide-architecture-design.md`](../specs/gaolda-ide-architecture-design.md) (§4.2, §4.5, §4.6, §5, §6)

**Objetivo:** Entregar el **Hito 3 de Gaolda IDE** con seis capacidades integradas de punta a punta:
1. **Repository Trust Grant**: Aprobación fijada por huella **SHA-256** que protege MCPs de proyecto, hooks, harnesses personalizados y scripts ejecutables dentro de `SKILL.md`.
2. **Orquestador Multi-Repo de Git Worktrees**: Aislamiento en `.gaolda/worktrees/<task-id>` excluido vía `.git/info/exclude`, visor de diff consolidado, ejecutor aislado de pruebas, **Merge / Squash / Discard** y **Promoción a IDE Caliente** con indicador visible en el TopBar.
3. **MCP Manager + Importador Multi-IDE + Cargador de `SKILL.md`**: Registro `stdio` y `http`/`sse`, importador desde configuraciones de Claude/Cursor/VS Code, descubrimiento de skills y parseo de frontmatter protegidos por Trust Grant.
4. **Adaptador Declarativo en 2 Capas para los 5 CLIs Externos**: Soporte unificado para `claude`, `opencode`, `codex`, `pi` y `gemini` + perfiles `.gaolda/harnesses/*.json`: Capa 1 de *Turn Cards* estructurados desde NDJSON + `--resume`, Capa 2 de PTY interactivo universal y buzón compartido `.gaolda/bus/`.
5. **Capa de Edición Cursor + Instalador Offline de `.vsix`**: Tab FIM (`/infill` + fallback chat rápido con debounce `150–250 ms` y `AbortController`), Inline Edit `Cmd/Ctrl+K` con aceptar/rechazar por hunk y verificación de hash base, Composer `@context` (`@file`, `@folder`, `@symbol`, `@git`, `@terminal`, `@docs`, `@web`) con bloqueo offline e instalador local `.vsix` protegido contra Zip-Slip.
6. **Cableado completo RPC/WS en Daemon, Subcomandos CLI `gaolda` y UI Responsiva** con 100% copy puro de marca Gaolda (cero fugas de nombres internos de motores).

---

## Restricciones Globales

- **Calidad multi-SO:** `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm audit:telemetry` y `pnpm audit:licenses` con 0 errores en macOS, Linux y Windows.
- **Cero inyección de shell:** Todas las ejecuciones de `git`, CLIs externos, MCP `stdio` y terminación de árboles de procesos usan `execFile`/`spawn` con arreglos explícitos de argumentos (`shell: false`).
- **Privacidad y Modo Offline:** Cero dependencias no permisivas, cero telemetría; el Modo Offline bloquea `@web`, `@docs` remotos, MCP HTTP/SSE remotos y rutas Cloud de FIM/InlineEdit/Composer antes de abrir sockets.
- **Resiliencia en Windows:** Uso de `import.meta.dirname` (nunca `URL.pathname`), `fs.rmSync` con reintentos en tests, `process.kill(-pid)` + sondeo `ESRCH` en POSIX y `taskkill /pid <pid> /T /F` en Windows, más finales de línea LF en `.gitattributes`.
- **Marca pura Gaolda:** Toda cadena visible al usuario (ES/EN) pasa la prueba anti-fuga de marca en `app-ui.test.tsx`.

---

## Foco de Revisión (Modos de Fallo Fijados con Tests)

1. **Evación de Trust Grant o deriva de hash:** Modificar `.mcp.json`, `.gaolda/harnesses/*.json` o un script de `SKILL.md` tras aprobar el repo debe cambiar la huella SHA-256 y bloquear inmediatamente la ejecución hasta nueva aprobación.
2. **Escape de ruta en Worktrees y limpieza de procesos:** Los `taskId` con `../` o metacaracteres deben rechazarse; `.git/info/exclude` debe excluir `.gaolda/worktrees` de forma idempotente sin ensuciar `git status`; descartar o apagar el daemon limpia todos los hijos sin zombis.
3. **Zip-Slip y `.vsix` corruptos:** Un archivo `.vsix` con entradas `../../evil` o sin `extension/package.json` válido debe rechazarse antes de escribir fuera del directorio administrado de plugins.
4. **Cancelación single-flight en FIM y guarda de archivo modificado en Inline Edit:** Escribir rápido debe cancelar solicitudes FIM previas vía `AbortController`; aplicar un hunk cuando el archivo cambió desde la vista previa debe rechazarse sin corromper ediciones del usuario.
5. **Seguridad de secretos y árbol de procesos en CLIs externos:** Cada CLI corre dentro del `cwd` de su worktree, purga variables de API keys cloud cuando `offlineMode: true`, deriva líneas JSON malformadas al log crudo sin tumbar las Turn Cards y termina el árbol completo de procesos en `stop`.

---

## Mapa de Estructura de Archivos (Hito 3)

```text
packages/contracts/
  src/milestone3.ts                  # Esquemas Zod: TrustGrant, Worktrees, MCP, Skills, CLIs/TurnCards, Cursor, VSIX
  src/rpc.ts                         # Métodos RPC y eventos WS de Hito 3

packages/orchestrator/               # Paquete @gaolda/orchestrator
  src/trust-grant.ts                 # Huella canónica SHA-256 y validación de confianza
  src/worktree-manager.ts            # Ciclo de vida de worktrees Git, diff, tests, merge/squash/discard
  src/mcp-manager.ts                 # Registro MCP stdio/HTTP, guardia offline/SSRF, importador multi-IDE y probe tools/list
  src/skills-loader.ts               # Descubrimiento SKILL.md, frontmatter y detección de scripts bajo Trust Grant
  src/cli-adapter.ts                 # Adaptador 2 capas para claude/opencode/codex/pi/gemini + .gaolda/bus/

packages/cursor-layer/               # Paquete @gaolda/cursor-layer
  src/context-resolver.ts            # Resolvedor @file, @folder, @symbol, @git, @terminal, @docs, @web con tope de tokens
  src/fim-engine.ts                  # Tab FIM con debounce, AbortController, /infill + fallback chat y caché LRU
  src/inline-edit.ts                 # Diff por hunks Cmd/Ctrl+K y aplicación atómica con hash base
  src/composer.ts                    # Planificador Composer multi-archivo y aplicación/descarte por archivo
  src/vsix-installer.ts              # Validador ZIP `.vsix` offline con protección Zip-Slip

packages/daemon/
  src/db.ts                          # Migración 003_milestone3_trust_worktrees_mcp_clis_vsix
  src/milestone3-store.ts            # Almacén SQLite de entidades M3
  src/milestone3-handlers.ts         # Handlers RPC/WS y promoción de worktree a `ide.ensure`

packages/cli/
  src/commands.ts                    # `gaolda trust`, `worktrees`, `agents`, `mcp`, `skills`, `extensions`

packages/app-ui/
  src/components/TopBar.tsx               # Pill de worktree promovido y regreso rápido al repo principal
  src/components/WorktreeFleetPanel.tsx   # Revisor de diffs, Promover a IDE y ejecutor 5-CLI
  src/components/CursorOverlay.tsx        # Modal Cmd/Ctrl+K y Composer Cmd/Ctrl+I
  src/components/TrustMcpSkillsView.tsx   # Gestión de Trust Grant, MCP + Importador, Skills y `.vsix` offline
```

---

## Tareas (Completadas)

### Tarea 1: Contratos Hito 3 (`@gaolda/contracts`) y Migración SQLite (`003_milestone3`)
- [x] Implementar `packages/contracts/src/milestone3.ts`, extender `rpc.ts` e `index.ts`.
- [x] Agregar migración `003_milestone3_trust_worktrees_mcp_clis_vsix` en `db.ts` y `milestone3-store.ts` con pruebas de migración v2→v3.

### Tarea 2: `@gaolda/orchestrator` — Trust Grant y Multi-Repo Git Worktree Manager
- [x] Implementar `trust-grant.ts` y `worktree-manager.ts` cubriendo Focos de Revisión #1 y #2.
- [x] Verificar con `trust-and-skills.test.ts` y `worktree-manager.test.ts`.

### Tarea 3: `@gaolda/orchestrator` — MCP Manager (stdio/HTTP + Importador) y Cargador `SKILL.md`
- [x] Implementar `mcp-manager.ts` (CRUD, importación Claude/Cursor/VS Code, guardia Offline/SSRF, sondeo `tools/list`) y `skills-loader.ts`.

### Tarea 4: `@gaolda/orchestrator` — Adaptador Declarativo 2 Capas para 5 CLIs y `.gaolda/bus/`
- [x] Implementar `cli-adapter.ts` con autodetección de los 5 CLIs, overrides `.gaolda/harnesses/*.json`, Capa 1 NDJSON Turn Cards, Capa 2 PTY interactivo, depuración de API keys en offline y bus inter-agente (Foco de Revisión #5).
- [x] Validar con `mcp-and-cli-adapter.test.ts`.

### Tarea 5: `@gaolda/cursor-layer` — `@context`, Tab FIM, Inline Edit (`⌘K`), Composer y `.vsix` Offline
- [x] Implementar `context-resolver.ts`, `fim-engine.ts`, `inline-edit.ts`, `composer.ts` y `vsix-installer.ts` cubriendo Focos de Revisión #3 y #4.
- [x] Validar con `context-and-fim.test.ts` e `inline-composer-vsix.test.ts`.

### Tarea 6: Cableado Daemon RPC/WS, Subcomandos CLI `gaolda` y UI Responsiva Gaolda
- [x] Implementar `milestone3-handlers.ts`, extender `server.ts`, `packages/cli` y las vistas de `@gaolda/app-ui` con i18n completo ES/EN.
- [x] Validar suite completa end-to-end (`milestone3-rpc.test.ts`, `cli.test.ts`, `app-ui.test.tsx`) y auditorías de privacidad/licencias.
