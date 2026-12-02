# Gaolda IDE — Plan 04: Dual Spec Graph, Browser Preview On-Demand, Estrés 8 GB y Empaquetado Standalone (Hito 4)

> **Estado:** ✅ **Completado y fusionado en `main` (`931ff82`).**  
> **Especificación:** [`gaolda-ide-architecture-design.md`](../specs/gaolda-ide-architecture-design.md) (§4.6, §5, §6)

**Objetivo:** Completar el **Hito 4 de Gaolda IDE** integrando el motor bidireccional de especificaciones (**Dual Spec Graph**), la inspección web sin Electron (**Browser Preview On-Demand sobre CDP**), la suite automatizada de estrés offline para equipos de **8 GB de RAM** y el pipeline determinista de **empaquetado standalone multi-OS** (`.dmg`, `.AppImage`, `.deb`, `.msi`, `.exe`).

---

## Restricciones Globales

- **Cero Chromium empaquetado:** Browser Preview descubre navegadores ya instalados en el SO (Chrome, Edge, Brave, Chromium) → **0 MB** añadidos al instalador y **0 MB de RAM** en reposo.
- **Modo Offline Fail-Closed:** En `offlineMode: true`, `browser.launch` y `browser.navigate` permiten estrictamente hosts `loopback` (`127.0.0.1`, `localhost`, `::1`) y rechazan cualquier origen externo antes de navegar.
- **Fuente única de verdad en Markdown:** Todo nodo del Spec Graph vive en `.gaolda/specs/<id>.md` con frontmatter YAML versionable en Git; las escrituras desde la UI preservan el cuerpo Markdown íntegro.
- **Concurrencia regulada por hardware:** El despacho automático de nodos en modo DAG ejecutable respeta los límites de workers paralelos del perfil activo (`Eco: 1`, `Balanced: 2`, `Performance: 4`).

---

## Foco de Revisión (Modos de Fallo Fijados con Tests)

1. **Dependencias circulares en Spec Graph:** Un ciclo `A → B → A` debe detectarse mediante ordenamiento topológico de **Kahn + DFS**, reportarse en `cyclePaths`, marcarse en los nodos (`inCycle: true`) y bloquear `specs.dispatchReady`.
2. **Escritura bidireccional sin pérdida de contenido:** Actualizar estado o dependencias desde RPC/UI no debe borrar ni corromper el cuerpo Markdown existente del archivo `.gaolda/specs/<id>.md`.
3. **Procesos huérfanos en Browser CDP:** Detener la vista previa (`browser.stop`) o apagar `gaolda-daemon` debe terminar limpiamente el árbol de procesos del navegador headless (`shell: false`, sin procesos zombis).
4. **Regresiones de RAM en perfil Eco 8 GB Offline:** La suite `pnpm run stress:8gb` debe completar 9/9 verificaciones en modo 100% offline manteniéndose muy por debajo del techo de RAM de Eco (~109 MiB RSS).

---

## Mapa de Estructura de Archivos (Hito 4)

```text
packages/contracts/
  src/milestone4.ts                        # Esquemas Zod: SpecGraph y BrowserPreview CDP
  src/rpc.ts                               # 15 nuevos métodos RPC (`specs.*` y `browser.*`)

packages/orchestrator/
  src/spec-graph.ts                        # Parser YAML bidireccional, Kahn/DFS, despacho a worktrees
  src/browser-preview.ts                   # Descubrimiento de navegadores del SO, CDP loopback, puertos locales
  tests/milestone4-spec-and-browser.test.ts

packages/daemon/
  src/db.ts                                # Migración 004_milestone4_spec_graph_and_browser
  src/milestone4-handlers.ts               # Handlers RPC/WS y teardown limpio del navegador
  tests/milestone4-rpc.test.ts

packages/cli/
  src/commands.ts                          # Subcomandos `gaolda specs ...` y `gaolda browser ...`

packages/app-ui/
  src/components/SpecGraphView.tsx         # Vista Navegador + DAG ejecutable, creación y despacho
  src/components/BrowserPreviewPanel.tsx   # Descubrimiento de navegadores, puertos locales, URL, captura y Consola/Red/DOM

scripts/
  stress-8gb-offline.mjs                   # Suite automatizada de estrés offline para 8 GB RAM (`pnpm run stress:8gb`)
  prepare-standalone-bundle.mjs            # Staging determinista multi-OS para instaladores autocontenidos
  __tests__/stress-and-packaging.test.mjs

.github/workflows/
  release.yml                              # Pipeline de instaladores standalone (.dmg, .AppImage, .deb, .msi, .exe)
```

---

## Tareas (Completadas)

### Tarea 1: Contratos Hito 4 y Migración SQLite `004`
- [x] Crear `packages/contracts/src/milestone4.ts` y registrar los 15 métodos RPC (`specs.*` y `browser.*`) en `rpc.ts`.
- [x] Implementar migración `004_milestone4_spec_graph_and_browser` (`spec_graph_plans`, `spec_graph_runs`) en `packages/daemon/src/db.ts`.

### Tarea 2: Motor Dual Spec Graph (`packages/orchestrator/src/spec-graph.ts`)
- [x] Implementar parseo y escritura bidireccional de frontmatter YAML en `.gaolda/specs/*.md` preservando el cuerpo Markdown.
- [x] Implementar ordenamiento topológico (Kahn), detección de ciclos (DFS) y despacho paralelo a worktrees acotado por perfil de hardware.

### Tarea 3: Browser Preview On-Demand (`packages/orchestrator/src/browser-preview.ts`)
- [x] Implementar descubrimiento multi-SO de Chrome, Edge, Brave y Chromium, arranque headless sobre `127.0.0.1`, guardia loopback en Modo Offline, captura de pantalla, buffers circulares de consola/red, snapshot del DOM y detección de puertos `localhost:*`.

### Tarea 4: Handlers Daemon, CLI `gaolda specs|browser` y Paneles UI
- [x] Cablear `milestone4-handlers.ts` en `server.ts` con eventos WebSocket y limpieza al cerrar.
- [x] Añadir subcomandos `gaolda specs` y `gaolda browser` en `packages/cli` y componentes `SpecGraphView.tsx` + `BrowserPreviewPanel.tsx` con i18n completo ES/EN.

### Tarea 5: Suite de Estrés Offline 8 GB y Empaquetado Standalone Multi-OS
- [x] Implementar `scripts/stress-8gb-offline.mjs` (9/9 PASS, ~109 MiB RSS) y `scripts/prepare-standalone-bundle.mjs`.
- [x] Actualizar `.github/workflows/release.yml` para generar instaladores standalone en macOS, Linux y Windows.
- [x] Verificar gate completo (`pnpm lint`, `pnpm typecheck`, `pnpm test`, `cargo test`, `pnpm audit:telemetry`, `pnpm audit:licenses`, `pnpm run stress:8gb`).
