# Gaolda IDE — Plan 01: Fundación, Contratos, Daemon Persistente y Shell Dual-Mode (Hito 1)

> **Estado:** ✅ **Completado y fusionado en `main`.**  
> **Especificación:** [`gaolda-ide-architecture-design.md`](../specs/gaolda-ide-architecture-design.md) · **Identidad Visual:** [`gaolda-brand-identity.md`](../specs/gaolda-brand-identity.md)

**Objetivo:** Entregar una compilación funcional y multiplataforma del **Hito 1 de Gaolda IDE** (macOS / Linux / Windows) con contratos tipados congelados en el Anillo 2, un `gaolda-daemon` persistente y autenticado, la CLI headless `gaolda`, Hardware Profiler (`Eco / Balanced / Performance`), registro multi-repo en SQLite, Eclipse Theia + Open VSX con el tema oficial *Cámara Abierta*, shell de escritorio dual-mode en Tauri v2 (`Modo App ↔ Modo IDE`) con arranque perezoso single-flight (*Lazy IDE Boot*) y el kit ejecutable del Phase 0 Cross-OS Exit Gate para QA en Linux y Windows.

**Arquitectura:** Tres anillos desacoplados dentro de un monorepo `pnpm + Turborepo` compartiendo un **único runtime privado de Node.js** (cero duplicación Node + Bun). El Anillo 1 (`packages/daemon`) corre de forma persistente con discovery `0600` y autenticación Bearer de 256 bits; el Anillo 2 (`packages/contracts`) define esquemas estrictos Zod / JSON-RPC 2.0 acotados por `projectId`; el Anillo 3 (`apps/desktop` Tauri v2 + `packages/app-ui` React + `packages/theia-ide` bajo demanda) arranca ligero y hidrata o hiberna Theia según se requiera.

**Stack técnico:** TypeScript 5.x (`strict: true`), Node.js 24 LTS, `pnpm` + `Turborepo`, `Biome`, `Zod`, `ws`, `better-sqlite3`, `Eclipse Theia`, `React 19` + `Vite`, `Tauri v2` (Rust), `Vitest`.

---

## Hoja de Ruta Maestra (5 Hitos Independientes)

| Plan | Hito | Entregables principales | Gate de verificación |
|---|---|---|---|
| **Plan 01 (Este documento)** | **Hito 1 · Fundación y Exit Gate** | Monorepo, `packages/contracts`, `gaolda-daemon` persistente + CLI `gaolda`, Hardware Profiler, SQLite multi-repo, Theia + Open VSX + tema *Cámara Abierta*, Tauri v2 Dual-Mode Lazy Boot, gates CI de telemetría y licencias | Exit Gate Fase 0 en macOS (WKWebView), Linux (WebKitGTK) y Windows (WebView2) |
| **[Plan 02](./gaolda-ide-plan-02-model-hub.md)** | **Hito 2 · Local Model Hub y Hybrid Router** | `llama-server` bajo demanda (Metal/CUDA/Vulkan/CPU + SHA-256 + importador USB), búsqueda HF GGUF + semáforo de RAM, autodetección Ollama/LM Studio (local + LAN), Keychain del SO para APIs Cloud, cola FIFO Eco y ventanas adaptativas | Benchmark offline de inferencia local en 8 GB RAM en los 3 SO |
| **[Plan 03](./gaolda-ide-plan-03-cursor-worktrees-clis.md)** | **Hito 3 · Capa Cursor, Worktrees Multi-Repo y 5 CLIs** | Tab FIM (`/infill` + API rápida), Inline Edit `Cmd/Ctrl+K`, Composer `@context`, orquestador de worktrees + promoción a IDE caliente, adaptador declarativo en 2 capas (`claude`, `opencode`, `codex`, `pi`, `gemini`), MCP + importador, `SKILL.md`, Trust Grant y `.vsix` offline | Smoke test completo offline de Tab FIM + `⌘K` + flota de worktrees |
| **[Plan 04](./gaolda-ide-plan-04-spec-graph-browser-release.md)** | **Hito 4 · Spec Graph Dual, Browser CDP y Blindaje de Feria** | Spec Graph Markdown (Navegador + máquina de estados DAG ejecutable + sincronización bidireccional), bus `.gaolda/bus/`, Browser Preview CDP sobre Chrome/Edge/Brave del sistema, suite de estrés 8 GB (`stress:8gb`), empaquetado standalone `.dmg`/`.AppImage`/`.deb`/`.msi` | Simulacro de punta a punta 100% offline sin Wi-Fi |
| **[Plan 05](./gaolda-ide-plan-05-daily-driver-polish.md)** | **Hito 5 · Pulido Daily-Driver, UX Zero-Clutter y Release RC1** | 19 módulos Theia 1.77, plugin integrado `gaolda-fim`, wizard de primera apertura + importador multi-IDE, Right Tool Rail (`38 px`), Browser Preview en vivo + DevTools colapsable, Spec Graph progresivo, ciclo de vida nativo macOS (`×` al Dock / `⌘Q` apagado limpio) y CI verde en 3 SO | Matriz CI verde en macOS, Linux y Windows + verificación live |

---

## Restricciones Globales

- **Sistemas operativos:** macOS (`arm64`/`x64`), Linux (`x64`/`arm64`), Windows (`x64`).
- **Runtime JS único:** Tanto el backend/Extension Host de Eclipse Theia como `gaolda-daemon` corren sobre Node.js 24 LTS (cero dependencia de Bun en distribución).
- **Higiene de licencias:** Proyecto bajo doble licencia MIT / Apache-2.0; dependencias restringidas estrictamente a MIT / Apache-2.0 / BSD / ISC / EPL-2.0; **0 líneas copiadas** de repositorios AGPL-3.0, GPL-3.0 o SUL-1.0.
- **Privacidad y Cero Telemetría:** Sin cuentas obligatorias, sin SDKs de analítica ni llamadas salientes no declaradas; validado automáticamente en CI por `scripts/audit-telemetry.mjs`.
- **Seguridad del Daemon:** Escucha exclusivamente en `127.0.0.1` con puerto efímero, exige token Bearer de 256 bits por sesión guardado en `~/.gaolda/run/daemon.json` con permisos `0600` (directorio `0700`) y rechaza cabeceras `Origin` no confiables antes del upgrade WebSocket.
- **Presupuestos de RAM (solo procesos propios de Gaolda):** Perfil `Eco` apunta a **≤ 150 MB** en *Modo App* (techo duro 200 MB) y **≤ 420 MB** en *Modo IDE* (techo duro 600 MB).
- **Fidelidad de marca:** Maestros vectoriales oficiales *Cámara Abierta* (`assets/brand/*.svg`), paleta *Esmeralda → Teal Oceánico*, superficies `#091212` / `#0F1A1A` (dark) y `#F4F3EF` / `#FFFFFF` (light), `Plus Jakarta Sans` + `JetBrains Mono`.
- **Calidad de código:** TypeScript `strict: true`, cero `any` injustificados, cero stubs `// TODO` ni botones muertos.

---

## Foco de Revisión (Modos de Fallo Fijados con Tests)

1. **`daemon.json` obsoleto tras `SIGKILL` o corte de energía:** Al iniciar `gaolda` CLI o Desktop cuando `~/.gaolda/run/daemon.json` apunta a un PID muerto, debe detectarse el lock obsoleto, limpiarse atómicamente y arrancar un daemon nuevo sin colgarse. *(Fijado en Tarea 3)*
2. **Secuestro localhost / Cross-Origin WebSocket:** Cualquier página web local o proceso sin el token Bearer exacto de 256 bits o con `Origin` externo (`https://evil.example`) debe rechazarse con `401` / `403` antes del upgrade WS. *(Fijado en Tarea 3)*
3. **Rutas multi-SO con espacios, acentos y barras invertidas de Windows:** Registrar `C:\Users\José\Mi Proyecto` o `/tmp/proyecto con espacios` debe normalizarse canónicamente, derivar un `projectId` determinista y persistir idénticamente en SQLite y JSON-RPC. *(Fijado en Tareas 2 y 4)*
4. **Alternancia rápida `App ↔ IDE ↔ App` a mitad de hidratación:** Pulsar `[ IDE ]` dos veces o volver a `[ Agentes ]` mientras Theia arranca debe deduplicarse vía promesa single-flight y terminar procesos hijos limpiamente sin zombis. *(Fijado en Tarea 6)*
5. **Permisos inseguros en `~/.gaolda/run`:** En POSIX, el daemon debe aplicar `0700` en `~/.gaolda/run` y `0600` en `daemon.json`, fallando de forma explícita y nunca degradando a modo sin autenticación. *(Fijado en Tarea 3)*

---

## Mapa de Estructura de Archivos (Hito 1)

```text
gaolda-ide/
├── package.json                              # Scripts raíz (build, test, typecheck, lint, audit:telemetry, audit:licenses, bench:ram)
├── pnpm-workspace.yaml                       # Workspaces: packages/*, apps/*
├── turbo.json                                # Pipeline Turborepo
├── tsconfig.base.json                        # Configuración TS strict compartida (ESM/NodeNext)
├── biome.json                                # Reglas compartidas de lint y formato
├── scripts/
│   ├── audit-telemetry.mjs                   # Gate CI anti-telemetría
│   ├── audit-licenses.mjs                    # Gate CI de licencias permisivas
│   └── bench-ram.mjs                         # Muestreador RSS multi-SO (solo PIDs propios de Gaolda)
├── assets/brand/                             # 10 maestros SVG oficiales del Manual de Marca v3.0
├── docs/
│   ├── superpowers/specs/                    # Especificación arquitectónica y Manual de Marca
│   └── qa/milestone-1-cross-os-checklist.md  # Protocolo QA & Exit Gate Fase 0 para macOS/Linux/Windows
├── packages/
│   ├── contracts/                            # Anillo 2: Esquemas Zod JSON-RPC 2.0, proyectos, hardware y daemon
│   ├── daemon/                               # Anillo 1: Daemon persistente (auth, hardware-profiler, db, project-registry, server, lifecycle)
│   ├── cli/                                  # Anillo 3: Cliente headless `gaolda`
│   ├── theia-ide/                            # Anillo 3: Eclipse Theia + tema Cámara Abierta + LazyIdeHostController
│   └── app-ui/                               # Anillo 3: Interfaz dual-mode React + Vite + tokens de diseño
└── apps/
    └── desktop/                              # Wrapper nativo Tauri v2 (Rust) para macOS, Linux y Windows
```

---

## Tareas (Completadas)

### Tarea 1: Bootstrap del Monorepo, Activos de Marca y Gates CI de Privacidad/Licencias
- [x] Inicializar repositorio git, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json` y `package.json` raíz; copiar los 10 maestros SVG en `assets/brand/` y specs en `docs/superpowers/specs/`.
- [x] Implementar y probar `scripts/audit-telemetry.mjs` y `scripts/audit-licenses.mjs` junto con `scripts/__tests__/audits.test.mjs`.
- [x] Verificar `pnpm audit:telemetry` y `pnpm audit:licenses` con 0 violaciones.

### Tarea 2: Contratos Tipados del Anillo 2 (`packages/contracts`)
- [x] Implementar `rpc.ts`, `project.ts` (`normalizeRepoPath` NFC + `deriveProjectId` SHA-256), `hardware.ts` (`eco | balanced | performance`) y `daemon.ts` (`DaemonDiscoverySchema` con token ≥ 64 hex).
- [x] Cubrir normalización multi-SO (Foco de Revisión #3) y validación estricta de contratos en `packages/contracts/tests/contracts.test.ts`.

### Tarea 3: `gaolda-daemon` Persistente — Seguridad, Discovery y Servidor JSON-RPC/WebSocket
- [x] Implementar `auth.ts` (token Bearer de 256 bits, directorio `0700`, archivo `0600` atómico y recuperación de PIDs muertos), `server.ts` (`127.0.0.1` efímero, `timingSafeEqual`, guardia `Origin`), `lifecycle.ts` e `index.ts`.
- [x] Cubrir Focos de Revisión #1, #2 y #5 en `auth.test.ts` y `server.test.ts`.

### Tarea 4: Hardware Profiler y Registro Multi-Repo en SQLite
- [x] Implementar `hardware-profiler.ts` (detección RAM/CPU/GPU `metal | cuda | vulkan | cpu` no bloqueante y clasificación automática de perfil), `db.ts` (SQLite WAL + migración `001`) y `project-registry.ts`.
- [x] Cablear RPCs `hardware.*` y `projects.*` en `server.ts` con pruebas unitarias en `hardware-profiler.test.ts` y `project-registry.test.ts`.

### Tarea 5: CLI Headless `gaolda` (`packages/cli`)
- [x] Implementar `GaoldaRpcClient` en `client.ts` y comandos `status`, `hardware`, `projects`, `daemon start|stop` con salida humana y `--json` en `commands.ts`.
- [x] Validar de punta a punta contra un daemon efímero en `packages/cli/tests/cli.test.ts`.

### Tarea 6: Eclipse Theia + Tema Oficial *Cámara Abierta* + Controlador Lazy (`packages/theia-ide`)
- [x] Componer Eclipse Theia con Open VSX (sin telemetría) y la extensión de temas `Gaolda Dark` y `Gaolda Light`.
- [x] Implementar `LazyIdeHostController` con máquina de estados (`hibernated | booting | ready | stopping`), contador de época monotónico, deduplicación single-flight e hibernación limpia (Foco de Revisión #4).

### Tarea 7: Shell de Escritorio Dual-Mode (`packages/app-ui` + `apps/desktop` Tauri v2)
- [x] Construir la shell React con TopBar, Modo App, LazyIdeFrame, StatusBar y tokens CSS del Manual de Marca v3.0.
- [x] Implementar wrapper Rust Tauri v2 (`lib.rs`, `commands.rs`, `tauri.conf.json`) con auto-arranque seguro de `gaolda-daemon` y diálogos nativos de carpeta.

### Tarea 8: Harness de Benchmark RAM y Kit de Exit Gate Cross-OS
- [x] Implementar `scripts/bench-ram.mjs` (muestreo RSS estricto de procesos Gaolda en macOS, Linux y Windows) + `scripts/__tests__/bench-ram.test.mjs`.
- [x] Entregar [`docs/qa/milestone-1-cross-os-checklist.md`](../../qa/milestone-1-cross-os-checklist.md) y verificar suite completa (`pnpm test && pnpm typecheck && pnpm lint && pnpm audit:telemetry && pnpm audit:licenses`).
