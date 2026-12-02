<p align="center">
  <img src="./assets/brand/gaolda-banner-official.svg" alt="Gaolda IDE — Entorno de Desarrollo Agéntico Local-First y de Modo Dual" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/jjho05/gaolda-ide/actions/workflows/ci.yml">
    <img src="https://github.com/jjho05/gaolda-ide/actions/workflows/ci.yml/badge.svg" alt="CI macOS / Linux / Windows" />
  </a>
  <img src="https://img.shields.io/badge/OS-macOS%20%7C%20Linux%20%7C%20Windows-0ea5e9" alt="Plataformas soportadas" />
  <img src="https://img.shields.io/badge/Telemetr%C3%ADa-0%25%20Local--First-10b981" alt="Cero telemetría" />
  <img src="https://img.shields.io/badge/Licencia-MIT%20%7C%20Apache--2.0-6366f1" alt="Licencia MIT o Apache-2.0" />
</p>

# Gaolda IDE

**Entorno de desarrollo agéntico local-first y de modo dual** para **macOS, Linux y Windows**.

Gaolda IDE combina un **editor completo compatible con VS Code** (**Modo IDE**, construido sobre Eclipse Theia + Open VSX) con una **superficie dedicada a agentes y orquestación multi-repositorio** (**Modo Agentes**), todo respaldado por un daemon persistente y autenticado (`gaolda-daemon`), una CLI headless (`gaolda`), gestión inteligente de RAM (`Eco / Balanced / Performance`) y **cero telemetría**.

> **Diseñado para correr fluido incluso en laptops de 8 GB de RAM y 100% sin internet.** Cuando el modo Offline está activo, toda salida de red externa falla de forma cerrada (*fail-closed*) y el IDE funciona con modelos locales GGUF, extensiones `.vsix` locales y previsualización web estrictamente en `loopback`.

---

## Tabla de contenidos

- [Capacidades principales](#capacidades-principales)
- [Arquitectura (3 Anillos Desacoplados)](#arquitectura-3-anillos-desacoplados)
- [Atajos de teclado y flujo diario](#atajos-de-teclado-y-flujo-diario)
- [Inicio rápido (desde código fuente)](#inicio-rápido-desde-código-fuente)
- [CLI Headless (`gaolda`)](#cli-headless-gaolda)
- [Ciclo de vida nativo y consumo de RAM](#ciclo-de-vida-nativo-y-consumo-de-ram)
- [Empaquetado e instaladores multi-OS](#empaquetado-e-instaladores-multi-os)
- [Auditorías, pruebas y stress de 8 GB](#auditorías-pruebas-y-stress-de-8-gb)
- [Estructura del monorepo](#estructura-del-monorepo)
- [Documentación técnica](#documentación-técnica)
- [Licencia](#licencia)

---

## Capacidades principales

### 1. Workbench Dual-Mode + Right Tool Rail (Zero-Clutter UX)
- **Modo IDE (`⌘E`)**: Editor completo sobre Eclipse Theia con búsqueda rápida de archivos (`⌘P`), búsqueda global (`⇧⌘F`), diagnósticos, terminal, debug, tareas, outline, timeline y extensiones compatibles con Open VSX / `.vsix` offline.
- **Modo Agentes (`⌘E`)**: Superficie full-bleed para conversar y orquestar agentes sobre tus repositorios, con modo enfoque (`⌘B`) y limpieza rápida de sesiones (`agent.clearSessions`).
- **Right Tool Rail (`38px`)**: Barra lateral derecha estilo JetBrains/Zed con 4 herramientas a un clic (y panel redimensionable):
  - **Agentes (`⌘L`)**: Chat agéntico acoplado junto al código.
  - **Vista previa web**: Navegador embebido en vivo para servidores locales (`localhost:*`) con detección automática de puertos, alternancia `Desktop / 390px` y drawer desplegable **DevTools (CDP)** con captura de pantalla, consola, red y snapshot del DOM usando Chrome, Edge, Brave o Chromium del sistema (0 MB extra de Electron).
  - **Grafo de specs (Dual Spec Graph)**: Archivos `.gaolda/specs/*.md` con frontmatter YAML bidireccional, modo **Navegador** o **DAG ejecutable** con detección de ciclos, editor Markdown inline, copia rápida de prompts y despacho a worktrees con tope por perfil de hardware.
  - **Worktrees**: Flota multi-repositorio de Git worktrees aislados con diff, ejecución de tests, promoción directa al IDE y squash-merge seguro.

### 2. Model Hub Local, Hybrid Router y Tab FIM Autocomplete
- **Modelos locales GGUF (`llama-server`)**: Catálogo curado, búsqueda en Hugging Face, descarga con progreso en vivo y verificación SHA-256, importación offline desde USB/disco, instalador de runtime en 1 clic y **semáforo de RAM** que bloquea cargas rojas hasta confirmación explícita.
- **Descubrimiento automático local/LAN**: Detecta instancias de **Ollama** y **LM Studio** locales o en red local.
- **Proveedores Cloud + Keychain del SO**: Soporte para llaves API (OpenAI, Anthropic, DeepSeek, Google, OpenRouter y endpoints compatibles con OpenAI) guardadas de forma segura sin exponer secretos en texto plano ni eco en logs.
- **Hybrid Router & Prompt Caching**: Enrutamiento por rol de tarea (`autocomplete`, `fast_edit`, `architect`, `agent`) con soporte de caché de prompts.
- **Tab FIM nativo**: Plugin integrado (`gaolda-fim`) que conecta Monaco Inline Completions con `cursor.fim`.

### 3. Cursor Layer (`⌘K` / `⌘I`), 5 CLIs, Trust Grant, MCP y Skills
- **Edición rápida y Composer (`⌘K` / `⌘I`)**: Overlay rápido con autocompletado de archivos del repositorio (`projects.listFiles`), badge del modelo activo, generación de parches unificados y aplicación directa.
- **Adaptador declarativo para 5 CLIs**: Descubrimiento y ejecución estructurada de agentes externos (**Claude Code, Codex, Gemini CLI, OpenCode y Aider**) + bus inter-agente en `.gaolda/bus/` y depuración automática de llaves cloud en modo Offline.
- **Seguridad por repositorio (Trust Grant)**: Los servidores MCP de proyecto, skills locales y hooks quedan bloqueados hasta otorgar confianza explícita al repositorio.
- **Asistente de primera apertura e importador**: Wizard de 4 pasos que detecta e importa configuraciones, temas, keybindings, extensiones y MCPs desde **Antigravity, VS Code, Cursor y Windsurf**.

---

## Arquitectura (3 Anillos Desacoplados)

```mermaid
flowchart LR
  subgraph R3["Anillo 3 · Superficies"]
    UI["@gaolda/app-ui<br/>React + Vite"]
    DT["apps/desktop<br/>Tauri v2 (macOS/Linux/Win)"]
    TH["@gaolda/theia-ide<br/>Eclipse Theia + gaolda-fim"]
    CLI["@gaolda/cli<br/>CLI headless gaolda"]
  end

  subgraph R2["Anillo 2 · Contratos"]
    CT["@gaolda/contracts<br/>Zod + JSON-RPC 2.0 + WS"]
  end

  subgraph R1["Anillo 1 · Motor Local"]
    DM["@gaolda/daemon<br/>127.0.0.1 · Bearer 256-bit · SQLite"]
    MH["@gaolda/model-hub<br/>GGUF · llama-server · Hybrid Router"]
    OR["@gaolda/orchestrator<br/>Worktrees · 5 CLIs · Specs · CDP · MCP"]
    CL["@gaolda/cursor-layer<br/>FIM · Cmd+K · Composer"]
    AH["@gaolda/agent-harness<br/>Runtime embebido de agentes"]
  end

  DT --> UI
  UI --> CT
  CLI --> CT
  TH --> CT
  CT --> DM
  DM --> MH
  DM --> OR
  DM --> CL
  DM --> AH
```

| Anillo | Paquete(s) | Responsabilidad |
|---|---|---|
| **Anillo 1 · Motor** | `@gaolda/daemon`, `@gaolda/model-hub`, `@gaolda/orchestrator`, `@gaolda/cursor-layer`, `@gaolda/agent-harness` | Daemon loopback (`127.0.0.1`, token Bearer de 256 bits, `daemon.json` con permisos `0600`), SQLite multi-repo, Hardware Profiler, modelos GGUF/Cloud, worktrees, 5 CLIs, Spec Graph, Browser CDP, MCP/Skills y harness de agentes. |
| **Anillo 2 · Contratos** | `@gaolda/contracts` | Esquemas Zod congelados, tipos compartidos y protocolo JSON-RPC 2.0 + WebSocket por `projectId`. |
| **Anillo 3 · Superficies** | `@gaolda/app-ui`, `@gaolda/theia-ide`, `@gaolda/cli`, `apps/desktop` | Shell dual-mode en React, editor Theia con hidratación perezosa e hibernación, CLI headless y wrapper nativo en Tauri v2. |

---

## Atajos de teclado y flujo diario

| Atajo (macOS / Win-Linux) | Acción |
|---|---|
| `⌘E` / `Ctrl+E` | Alternar entre **Modo IDE** y **Modo Agentes** |
| `⌘L` / `Ctrl+L` | Mostrar u ocultar el panel lateral derecho (Agentes / Preview / Specs / Worktrees) |
| `⌘K` / `Ctrl+K` | Abrir **Edición rápida (Inline Edit)** |
| `⌘I` / `Ctrl+I` | Abrir **Composer** multi-archivo |
| `⌘B` / `Ctrl+B` | Alternar barra lateral / modo enfoque |
| `⌘,` / `Ctrl+,` | Abrir **Ajustes unificados** (Editor, Modelos/API Keys, Agentes, Rendimiento, Privacidad) |
| `⌘O` / `Ctrl+O` | Abrir carpeta / registrar repositorio |
| `⌘P` / `⇧⌘F` | Búsqueda rápida de archivos / búsqueda global en el workspace (dentro del IDE) |

---

## Inicio rápido (desde código fuente)

### Requisitos de desarrollo
- **Node.js 22+ / 24 LTS** (runtime único para daemon, CLI y backend de Theia)
- **pnpm 10+** (`corepack enable`)
- **Rust (`rustup` / `cargo`)** — necesario únicamente para compilar la app de escritorio (`apps/desktop`, Tauri v2)

### Instalación y ejecución

```bash
# 1. Instalar dependencias del monorepo
pnpm install

# 2. Compilar todos los paquetes
pnpm build

# 3. Ejecutar la app de escritorio en modo desarrollo (Tauri v2)
pnpm --filter @gaolda/desktop exec tauri dev
```

### Compilar el paquete `.app` local en macOS

```bash
pnpm build
pnpm --filter @gaolda/desktop exec tauri build --bundles app
open "apps/desktop/src-tauri/target/release/bundle/macos/Gaolda IDE.app"
```

---

## CLI Headless (`gaolda`)

Todo el motor de Gaolda puede operarse desde la terminal o automatizarse en scripts con `--json`:

```bash
# Daemon y hardware
gaolda daemon start
gaolda status --json
gaolda hardware --profile eco|balanced|performance
gaolda daemon stop

# Proyectos (multi-repo)
gaolda projects list
gaolda projects add /ruta/al/proyecto --name mi-app
gaolda projects remove <id>

# Model Hub y proveedores
gaolda models catalog
gaolda models search qwen --limit 10
gaolda models pull <catalogId|url> [--sha256 <hex>]
gaolda models import ./modelo.gguf --no-copy
gaolda models load <id> [--ctx 4096]
gaolda models status
gaolda models unload
gaolda providers discover [--lan http://192.168.1.50:11434]
gaolda providers list

# Worktrees, 5 CLIs, Trust, MCP, Skills y VSIX
gaolda trust status|grant|revoke <projectId>
gaolda worktrees list [projectId]
gaolda worktrees create <projectId> <taskId>
gaolda worktrees promote <worktreeId>
gaolda worktrees merge|discard <worktreeId>
gaolda agents clis|sessions [projectId]
gaolda mcp list|import [projectId]
gaolda skills list [projectId]
gaolda extensions list|install-vsix [<ruta.vsix>]

# Dual Spec Graph y Browser Preview CDP
gaolda specs list <projectId>
gaolda specs create <projectId> <id> "<título>"
gaolda specs mode <projectId> navigator|dag
gaolda specs dispatch <projectId>
gaolda browser discover|ports|status
gaolda browser launch http://127.0.0.1:5173/
gaolda browser navigate http://127.0.0.1:3000/
gaolda browser stop
```

---

## Ciclo de vida nativo y consumo de RAM

Gaolda está diseñado con presupuestos estrictos de memoria y ciclo de vida predecible:

| Perfil | Objetivo Modo Agentes | Techo duro Agentes | Objetivo Modo IDE | Techo duro IDE |
|---|---|---|---|---|
| **Eco** (8 GB RAM) | ~150 MiB | 200 MiB | ~420 MiB | 600 MiB |
| **Balanced** (16 GB RAM) | ~220 MiB | 320 MiB | ~650 MiB | 900 MiB |
| **Performance** (32+ GB) | ~320 MiB | 480 MiB | ~1024 MiB | 1536 MiB |

- **Hidratación perezosa e hibernación real**: El backend del editor solo arranca cuando abres un repositorio en Modo IDE, y puedes hibernarlo en cualquier momento (`ide.hibernate` / `agent.hibernate`) para liberar toda su RAM al instante.
- **Comportamiento nativo al cerrar**:
  - En **macOS**, pulsar el botón rojo **`×`** oculta la ventana en el Dock manteniendo el daemon caliente para reabrir instantáneamente; pulsar **`⌘Q`** o **Dock → Salir** ejecuta `daemon.shutdown` y apaga todos los procesos hijos (**0 procesos, 0 MB de RAM**).
  - En **Linux y Windows**, cerrar la aplicación dispara igualmente `daemon.shutdown` al salir.

---

## Empaquetado e instaladores multi-OS

El repositorio incluye empaquetado standalone automatizado mediante [`scripts/prepare-standalone-bundle.mjs`](scripts/prepare-standalone-bundle.mjs), [`apps/desktop/src-tauri/tauri.standalone.conf.json`](apps/desktop/src-tauri/tauri.standalone.conf.json) y [`.github/workflows/release.yml`](.github/workflows/release.yml) para generar instaladores en los 3 sistemas operativos:

- **macOS**: `.dmg` y `.app` (verificando con `otool -L` que el binario de Node incrustado sea autocontenido y nunca un stub dinámico de Homebrew).
- **Linux**: `.AppImage` y `.deb`.
- **Windows**: `.msi` y `.exe` (NSIS).

```bash
# Validar staging standalone sin empaquetar
pnpm run release:stage -- --check
```

> **Notas para builds preview sin firma comercial:**
> - **macOS**: Clic derecho → **Abrir** o `xattr -cr "/Applications/Gaolda IDE.app"`.
> - **Linux**: `chmod +x Gaolda-IDE*.AppImage && ./Gaolda-IDE*.AppImage` (o `sudo apt install ./gaolda-ide*.deb`).
> - **Windows**: En SmartScreen, clic en **Más información → Ejecutar de todas formas**.

---

## Auditorías, pruebas y stress de 8 GB

CI ejecuta la matriz completa en **macOS, Linux y Windows** en cada push y PR:

```bash
pnpm audit:telemetry   # Verifica cero endpoints o SDKs de telemetría
pnpm audit:licenses    # Verifica solo licencias permisivas / weak-copyleft
pnpm lint              # Biome (formato + lint + accesibilidad)
pnpm typecheck         # TypeScript estricto en todo el monorepo
pnpm test              # Tests de scripts + Vitest en todos los paquetes
pnpm bench:ram         # Benchmark de consumo de memoria
pnpm stress:8gb        # Suite de estrés offline para equipos de 8 GB RAM
```

---

## Estructura del monorepo

```text
Gaolda-IDE/
├── apps/
│   └── desktop/               # Shell nativo Tauri v2 (Rust), menús OS y lifecycle
├── packages/
│   ├── agent-harness/         # Runtime embebido de agentes con parche limpio Gaolda
│   ├── app-ui/                # Interfaz dual-mode React + Vite (ES / EN, Dark / Light)
│   ├── cli/                   # CLI headless `gaolda` con salida humana y `--json`
│   ├── contracts/             # Esquemas Zod y protocolo JSON-RPC 2.0 / WebSocket
│   ├── cursor-layer/          # Tab FIM, Cmd+K inline edit y Composer multi-archivo
│   ├── daemon/                # `gaolda-daemon` (HTTP/WS loopback, SQLite, auth, onboarding)
│   ├── model-hub/             # Catálogo GGUF, Hugging Face, llama-server, Ollama/LM Studio, Router
│   ├── orchestrator/          # Git Worktrees, 5 CLIs, Spec Graph, Browser CDP, Trust/MCP/Skills
│   └── theia-ide/             # Editor compuesto Eclipse Theia + extensión `gaolda-fim`
├── scripts/                   # Auditorías (telemetría/licencias), bench RAM, stress 8 GB, staging
├── assets/brand/              # Identidad visual "Cámara Abierta" (SVGs e íconos)
└── docs/                      # Especificaciones de arquitectura, identidad, planes y QA
```

---

## Documentación técnica

- **Especificación de arquitectura**: [`docs/superpowers/specs/gaolda-ide-architecture-design.md`](docs/superpowers/specs/gaolda-ide-architecture-design.md)
- **Manual de marca (v3.0 — *Cámara Abierta*)**: [`docs/superpowers/specs/gaolda-brand-identity.md`](docs/superpowers/specs/gaolda-brand-identity.md)
- **Plan 01 — Fundación & Dual-Mode**: [`docs/superpowers/plans/gaolda-ide-plan-01-foundation.md`](docs/superpowers/plans/gaolda-ide-plan-01-foundation.md)
- **Plan 02 — Model Hub & Hybrid Router**: [`docs/superpowers/plans/gaolda-ide-plan-02-model-hub.md`](docs/superpowers/plans/gaolda-ide-plan-02-model-hub.md)
- **Plan 03 — Cursor Layer, Worktrees & 5 CLIs**: [`docs/superpowers/plans/gaolda-ide-plan-03-cursor-worktrees-clis.md`](docs/superpowers/plans/gaolda-ide-plan-03-cursor-worktrees-clis.md)
- **Plan 04 — Spec Graph, Browser Preview & Release**: [`docs/superpowers/plans/gaolda-ide-plan-04-spec-graph-browser-release.md`](docs/superpowers/plans/gaolda-ide-plan-04-spec-graph-browser-release.md)
- **Checklist QA Multi-OS**: [`docs/qa/milestone-1-cross-os-checklist.md`](docs/qa/milestone-1-cross-os-checklist.md)

---

## Licencia

Doble licencia bajo **[MIT](LICENSE-MIT)** o **[Apache-2.0](LICENSE-APACHE)**, a tu elección. Todas las dependencias de terceros están restringidas a licencias permisivas / weak-copyleft (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `EPL-2.0`) y auditadas automáticamente en CI.
