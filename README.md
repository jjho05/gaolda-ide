<p align="center">
  <img src="./assets/brand/gaolda-banner-official.svg" alt="Gaolda IDE — Entorno de Desarrollo Agéntico Local-First de 3 Modos" width="100%" />
</p>

<p align="center">
  <strong>Entorno de Desarrollo Agéntico Local-First, Offline-Ready y de 3 Modos sin Desmontaje</strong><br />
  <em>Un editor completo compatible con VS Code + Multi-Terminal PTY real + orquestación multi-agente, multi-modelo y multi-repositorio diseñado para volar incluso en laptops de 8 GB de RAM.</em>
</p>

<p align="center">
  <a href="https://github.com/jjho05/gaolda-ide/actions/workflows/ci.yml">
    <img src="https://github.com/jjho05/gaolda-ide/actions/workflows/ci.yml/badge.svg" alt="CI Multi-OS (macOS / Linux / Windows)" />
  </a>
  <img src="https://img.shields.io/badge/Plataformas-macOS%20%7C%20Linux%20%7C%20Windows-0ea5e9" alt="macOS, Linux y Windows" />
  <img src="https://img.shields.io/badge/Shell-Tauri%20v2%20%2B%20Rust%20PTY%20%2B%20React%20%2B%20Theia%201.77-38bdf8" alt="Stack principal" />
  <img src="https://img.shields.io/badge/Protocolo-97%20RPCs%20JSON--RPC%202.0%20%2B%20WS-8b5cf6" alt="97 RPCs JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Chaos%20QA-18%2F18%20Escenarios-f59e0b" alt="Chaos QA 18 de 18" />
  <img src="https://img.shields.io/badge/Telemetr%C3%ADa-0%25%20Local--First-10b981" alt="Cero telemetría" />
  <img src="https://img.shields.io/badge/Licencia-MIT%20%7C%20Apache--2.0-6366f1" alt="Licencia MIT o Apache-2.0" />
</p>

<p align="center">
  <a href="#por-qué-gaolda-ide">Por qué Gaolda</a> ·
  <a href="#capacidades-en-detalle">Capacidades</a> ·
  <a href="#arquitectura-de-3-anillos-desacoplados">Arquitectura</a> ·
  <a href="#seguridad-privacidad-y-modo-offline">Seguridad & Offline</a> ·
  <a href="#inicio-rápido-y-desarrollo-local">Inicio rápido</a> ·
  <a href="#cli-headless-gaolda">CLI Headless</a> ·
  <a href="#empaquetado-standalone-multi-os">Releases</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

## Descargar e instalar

| Sistema | Descarga directa | Desde el ZIP del repositorio |
|---|---|---|
| **Windows** (x64 / ARM64) | `.exe` o `.msi` en [Releases](https://github.com/jjho05/gaolda-ide/releases) | Doble clic en `INSTALAR-Windows.bat` |
| **macOS** (Apple Silicon / Intel) | `.dmg` en [Releases](https://github.com/jjho05/gaolda-ide/releases) | Clic derecho → Abrir en `INSTALAR-Mac.command` |
| **Linux** (x64 / ARM64) | `.deb`, `.rpm` o `.AppImage` en [Releases](https://github.com/jjho05/gaolda-ide/releases) | `bash INSTALAR-Linux.sh` |

Los instaladores de un clic detectan tu sistema, descargan la versión más reciente y la instalan. Guía completa, primera apertura y compilación desde el código: **[INSTALAR.md](INSTALAR.md)**.

---

## Tabla de contenidos

1. [¿Por qué Gaolda IDE?](#por-qué-gaolda-ide)
2. [Capacidades en detalle](#capacidades-en-detalle)
   - [Workbench de 3 Modos Zero-Unmount + Right Tool Rail + Command Palette](#1-workbench-de-3-modos-zero-unmount--right-tool-rail--command-palette)
   - [Model Hub Local, Setup 1-Clic (Zero-Ollama), Compactación Automática y Hybrid Router](#2-model-hub-local-setup-1-clic-zero-ollama-compactación-automática-y-hybrid-router)
   - [Cursor Layer (`⌘⌥K`, `⌘⌥I`, `Tab`) con Rollback Automático y Anti-SSRF](#3-cursor-layer-k-i-tab-con-rollback-automático-y-anti-ssrf)
   - [Multi-Terminal PTY Real (Rust), 7 CLIs + Harnesses, Worktrees Seguros y Bus Inter-Agente](#4-multi-terminal-pty-real-rust-7-clis--harnesses-worktrees-seguros-y-bus-inter-agente)
   - [Dual Spec Graph con Ejecución Real de Workers (`.gaolda/specs/*.md`)](#5-dual-spec-graph-con-ejecución-real-de-workers-gaoldaspecsmd)
   - [Browser Preview On-Demand (Live + CDP sin Electron)](#6-browser-preview-on-demand-live--cdp-sin-electron)
   - [Trust Grant, MCP Completo (`tools/call` + SSE), Skills, VSIX Offline y Onboarding Multi-IDE](#7-trust-grant-mcp-completo-toolscall--sse-skills-vsix-offline-y-onboarding-multi-ide)
3. [Arquitectura de 3 Anillos Desacoplados](#arquitectura-de-3-anillos-desacoplados)
   - [Superficie de Protocolo (97 métodos JSON-RPC 2.0)](#superficie-de-protocolo-97-métodos-json-rpc-20)
   - [Persistencia SQLite (Modo WAL + 5 Migraciones Versionadas)](#persistencia-sqlite-modo-wal--5-migraciones-versionadas)
4. [Seguridad, Privacidad y Modo Offline](#seguridad-privacidad-y-modo-offline)
5. [Presupuestos de RAM, Hardware Profiler y Ciclo de Vida Nativo](#presupuestos-de-ram-hardware-profiler-y-ciclo-de-vida-nativo)
6. [Atajos de teclado](#atajos-de-teclado)
7. [Inicio rápido y desarrollo local](#inicio-rápido-y-desarrollo-local)
8. [CLI Headless (`gaolda`)](#cli-headless-gaolda)
9. [Empaquetado Standalone Multi-OS](#empaquetado-standalone-multi-os)
10. [Calidad, Pruebas, Chaos QA (`C01`–`C18`) y Estrés de 8 GB](#calidad-pruebas-chaos-qa-c01c18-y-estrés-de-8-gb)
11. [Mapa del Monorepo](#mapa-del-monorepo)
12. [Estado del Proyecto y Roadmap Cumplido](#estado-del-proyecto-y-roadmap-cumplido)
13. [Documentación Técnica y Gobernanza](#documentación-técnica-y-gobernanza)
14. [Licencia](#licencia)

---

## ¿Por qué Gaolda IDE?

La mayoría de los IDEs con IA obligan a elegir entre extremos incómodos: o cargas un fork monolítico de Electron que consume >1.5 GB de RAM solo por abrir una carpeta y depende 100% de servidores propietarios en la nube, o trabajas en una terminal desconectada sin editor, sin previsualización visual ni control de repositorios.

**Gaolda IDE** propone una arquitectura distinta desde la raíz:

| Dimensión | IDEs agénticos tradicionales | Enfoque de Gaolda IDE |
|---|---|---|
| **Shell de escritorio** | Electron pesado con múltiples instancias de Chromium | **Tauri v2 (Rust + WebView nativo del SO)** + PTY nativo (`portable-pty`) + single-instance y limpieza de huérfanos |
| **Modos de trabajo** | Un layout fijo que destruye estado al cambiar | **3 modos instantáneos (`IDE + Agents` / `Solo IDE` / `Agents`)** sin desmontar iframes + hibernación real (`0 MB`) |
| **IA local sin fricción** | Exigen instalar Ollama o compilar binarios a mano | **Setup Local 1-Clic (Zero-Ollama)**: descarga `llama-server` + GGUF óptimo + **compactación automática** en contextos chicos |
| **Consumo en equipos de 8 GB** | Frecuente swapping o congelamiento al abrir editor + IA | **Hardware Profiler (`Eco / Balanced / Performance`)** + semáforo de RAM + auto-unload de modelos inactivos |
| **Trabajo sin internet** | Se bloquea o falla parcialmente sin nube | **Modo Offline *fail-closed*** real: GGUF locales, `.vsix` locales, preview loopback y bloqueo estricto de salidas externas |
| **Agentes y Multi-CLI** | Un único agente cerrado | Runtime embebido + **Multi-Terminal Deck PTY (`1x1`/`2x1`/`2x2`)** para **Claude Code, Codex, Gemini CLI, OpenCode, Aider, `agy` y Shell** + **Git Worktrees** |
| **Privacidad y telemetría** | Analítica activa o opt-out opaco | **0% telemetría por construcción**, auditado automáticamente en CI en cada commit |
| **Control desde terminal** | Limitado o inexistente | **CLI headless `gaolda`** de primera clase con salida `--json` conectada al mismo daemon |

---

## Capacidades en detalle

### 1. Workbench de 3 Modos Zero-Unmount + Right Tool Rail + Command Palette

Gaolda separa con precisión el trabajo de edición profunda de la orquestación agéntica multi-repositorio, permitiendo intercalar vistas en milisegundos **sin recargar ni perder estado**:

- **IDE + Agents (`⌘⌥1`)**: Editor completo basado en **19 módulos de Eclipse Theia 1.77** (`@theia/monaco`, `@theia/editor`, `@theia/navigator`, `@theia/file-search`, `@theia/search-in-workspace`, `@theia/scm`, `@theia/terminal`, `@theia/markers`, `@theia/output`, `@theia/outline-view`, `@theia/debug`, `@theia/task`, `@theia/timeline`, `@theia/plugin-ext-vscode`, `@theia/vsx-registry`, entre otros) + extensión nativa **`gaolda-fim`** junto al panel lateral acoplable.
- **Solo IDE (`⌘⌥2`)**: Experiencia 100% enfocada en el editor puro sin dock de agentes ni distracciones, ideal para editar código o ahorrar memoria.
- **Modo Agents (`⌘⌥3`)**: Superficie full-bleed dedicada a sesiones agénticas con modo enfoque colapsable (`⌘⌥B`), selector rápido de repositorio, medidor de contexto en vivo (`Ctx · Auto-compact`) y limpieza de sesiones (`agent.clearSessions`).
- **Zero-Unmount & Persistencia (`remember`)**: Cambiar entre modos oculta/muestra los paneles mediante `.gaolda-pane--hidden` sin desmontar iframes ni cortar streams en curso; el modo de inicio (`ide` / `ide-only` / `app` / `remember`), proyecto activo, sidebar y ancho del dock persisten entre reinicios.
- **Command Palette (`⌘⇧P`)**: Acceso rápido por teclado a modos, proyectos, paneles, edición IA, temas, modo offline, hibernación y ajustes.
- **Right Tool Rail (`38 px`)**: Rail vertical de 5 herramientas en el borde derecho con panel redimensionable (`280 px – 680 px`):
  - **Agentes (`⌘⌥L`)**: Chat agéntico acoplado junto al editor con `DSH_HOME` aislado por proyecto.
  - **Multi-Terminal Deck (`⌘⌥J`)**: Terminales PTY reales con `@xterm/xterm`, splits `1x1`/`2x1`/`2x2` y lanzador en 1 clic de CLIs.
  - **Vista previa web (`⌘⌥P`)**: Navegador embebido en vivo + drawer DevTools (CDP).
  - **Grafo de specs (`⌘⌥G`)**: Planificación visual y ejecución DAG sobre `.gaolda/specs/*.md`.
  - **Worktrees (`⌘⌥W`)**: Flota de ramas y árboles de trabajo Git aislados.
- **Ajustes Unificados Esencial / Avanzado (`⌘,`)**: Controles frecuentes siempre visibles y opciones técnicas colapsables con buscador instantáneo, temas **Gaolda Dark** / **Gaolda Light** sincronizados con Theia e idioma **Español (`es`) / Inglés (`en`)** en vivo.

---

### 2. Model Hub Local, Setup 1-Clic (Zero-Ollama), Compactación Automática y Hybrid Router

El módulo `@gaolda/model-hub` unifica inferencia local sin configuración previa, descubrimiento LAN y APIs Cloud bajo un mismo techo:

- **Setup Local en 1 Clic (Zero-Ollama)**: Desde el asistente inicial o el Model Hub, un usuario sin Ollama ni API keys puede activar IA local con un botón: Gaolda detecta la RAM disponible, descarga e instala `llama-server` + el modelo GGUF óptimo para su hardware y lo deja listo para usar.
- **Compactación Automática Proporcional al Contexto Local**: Los modelos locales con ventanas chicas (4K–16K tokens) ya no colapsan en proyectos reales. `computeCompactionPolicyForContext` ajusta dinámicamente los umbrales de compactación y retención de historial del agente en función del `ctxSize` real del modelo activo, con indicador visible en la barra superior (`Ctx 8K · Auto-compact`).

#### Catálogo GGUF curado e integrado
| ID del modelo | Modelo | Cuantización | Uso recomendado |
|---|---|---|---|
| `qwen2.5-coder-1.5b-instruct-q4_k_m` | **Qwen2.5-Coder 1.5B Instruct** | `Q4_K_M` | Autocompletado FIM ultrarrápido y equipos **Eco (8 GB)** |
| `qwen2.5-coder-3b-instruct-q4_k_m` | **Qwen2.5-Coder 3B Instruct** | `Q4_K_M` | Edición rápida (`⌘⌥K`) y chat ligero en **8–16 GB** |
| `qwen2.5-coder-7b-instruct-q4_k_m` | **Qwen2.5-Coder 7B Instruct** | `Q4_K_M` | Equilibrio diario para código y refactors en **16 GB** |
| `deepseek-coder-v2-lite-instruct-q4_k_m` | **DeepSeek-Coder-V2-Lite Instruct** | `Q4_K_M` | Razonamiento de código y contexto amplio |
| `qwen2.5-coder-14b-instruct-q4_k_m` | **Qwen2.5-Coder 14B Instruct** | `Q4_K_M` | Arquitectura y agentes locales en **32 GB** |
| `qwen2.5-coder-32b-instruct-q4_k_m` | **Qwen2.5-Coder 32B Instruct** | `Q4_K_M` | Máxima capacidad local en estaciones de trabajo |

- **Semáforo inteligente de RAM (`ram-budget.ts`) & Auto-Unload**: Estima el consumo real (pesos + KV-cache según `ctxSize`) antes de cargar (**Verde / Amarillo / Rojo**), exige confirmación explícita en cargas rojas (`confirmOversize`) y descarga automáticamente `llama-server` tras inactividad para liberar memoria.
- **Descargas resumibles, preflight de disco e importación USB**: Búsqueda en **Hugging Face**, preflight de espacio libre (`statfs`), reanudación HTTP `Range` (`206 Partial Content`) ante cortes de red, verificación **SHA-256**, cancelación limpia e importación offline de `.gguf` desde disco/USB (`--copy` o `--no-copy`).
- **Ollama / LM Studio y Cloud seguro**: Detección automática de nodos locales/LAN y proveedores Cloud (incluido preset **Gemini `/v1beta`**, OpenAI, Anthropic, OpenRouter) con almacenamiento de llaves en el **Keychain del SO** (`keychain-store.ts`).
- **Hybrid Router & Prompt Caching**: Asigna modelos por rol (`autocomplete`, `fast_edit`, `architect`, `agent`), estima tokens por turno (`router.estimateTurnTokens`) y soporta Prompt Caching.

---

### 3. Cursor Layer (`⌘⌥K`, `⌘⌥I`, `Tab`) con Rollback Automático y Anti-SSRF

El paquete `@gaolda/cursor-layer` junto con la extensión integrada `packages/theia-ide/src/gaolda-fim` ofrecen edición asistida profunda con protecciones contra fallos en archivos reales:

- **Tab FIM nativo (`cursor.fim`)**: Registrado sobre `registerInlineCompletionItemProvider` en Monaco con `documentId`, prefijo/sufijo acotado y limpieza automática de fences Markdown.
- **Puente de contexto del editor (`cursor.setEditorContext` / `cursor.getEditorContext`)**: `gaolda-fim` sincroniza automáticamente archivo activo y selección hacia `CursorOverlay`, además de hidratar `@terminal` con el historial reciente del deck.
- **Edición Inline (`⌘⌥K`) y Composer multi-archivo (`⌘⌥I`)**: Overlay flotante con prefill automático del editor, autocompletado de archivos (`projects.listFiles` asíncrono con tope 20K), vista previa de diff, botones **Cancel / Apply All** y cierre con `Escape`.
- **Resiliencia en documentos gigantes y Rollback Automático**:
  - Detecta bases obsoletas (`STALE_FILE_BASE`) si el archivo cambió o fue movido mientras pensaba la IA (cero archivos fantasma).
  - Cambia automáticamente a un algoritmo de diff en bloque O(m+n) cuando la matriz LCS supera 4M celdas (documentos de >10 MB / 50K líneas sin OOM).
  - Guarda snapshots pre-escritura en `.gaolda/rollback/` (rotación automática hasta 25 snapshots) antes de aplicar cambios.
- **Context Resolver acotado + Anti-SSRF estricto**: Lectura acotada en disco (`readBoundedTextFile`) y validación DNS/IP/redirecciones en menciones `@url` que bloquea `169.254.169.254`, rangos RFC1918, `::1`, `fc00::/7` y `metadata.google.internal`.

---

### 4. Multi-Terminal PTY Real (Rust), 7 CLIs + Harnesses, Worktrees Seguros y Bus Inter-Agente

Gaolda convierte la consola multi-agente en un espacio nativo de primera clase:

- **Multi-Terminal Deck (`MultiTerminalDeck.tsx`)**:
  - Renderizado con `@xterm/xterm` + `@xterm/addon-fit` + `@xterm/addon-web-links` + `@xterm/addon-search`.
  - Layouts intercambiables **`1x1` / `2x1` / `2x2`**, barra de lanzamiento en 1 clic de CLIs auto-detectados, toggle **Rama aislada (Worktree)**, acciones rápidas de **Diff / Abrir en IDE / Merge** y drawer integrado del **Shared Bus**.
- **PTY nativo en Rust + POSIX PTY Bridge**:
  - Backend nativo `portable-pty` en [`apps/desktop/src-tauri/src/pty.rs`](apps/desktop/src-tauri/src/pty.rs) con buffer circular, `resize` real y cierre limpio en `RunEvent::Exit`.
  - Bridge POSIX PTY en `@gaolda/orchestrator` con `TIOCSWINSZ`/`SIGWINCH` y escalado limpio `SIGTERM` → `SIGKILL` sobre árboles de procesos nietos al cancelar sesiones.
- **7 CLIs integrados + Harnesses globales**:
  - Descubre y opera **Claude Code**, **Codex**, **Gemini CLI**, **OpenCode**, **Aider**, **Antigravity CLI (`agy`)** y **Shell interactivo (`shell`)**.
  - Soporta harnesses globales del usuario en `~/.gaolda/harnesses/*.json` y overrides por repositorio en `.gaolda/harnesses/*.json` (solo con Trust Grant activo).
  - Política estricta de entorno (`envAllowlist` + inyección segura de secretos desde Keychain + purga automática de llaves cloud en Modo Offline).
- **Multi-Repo Git Worktree Manager endurecido (`worktree-manager.ts`)**:
  - Aislamiento bajo `.gaolda/worktrees/<taskId>` (con exclusión automática en `.git/info/exclude` y rechazo de path traversal).
  - Errores tipados `WorktreeGitError` (`NOT_A_GIT_REPO`, `NO_COMMITS`, `DIRTY_WORKING_TREE`, `MERGE_CONFLICT`): bloquea merges si la rama principal tiene cambios sin guardar y ejecuta rollback automático (`git merge --abort` / `git reset --merge`) si surge un conflicto.
  - Promoción directa al IDE (`worktrees.promoteToIde`) con pill visual para regresar a `main` en 1 clic.
- **Bus inter-agente compartido (`<repoRoot>/.gaolda/bus/`)**: Canal persistente compartido entre la rama principal y todos los worktrees para coordinar handoffs y artefactos (`bus.publish`, `bus.list`).

---

### 5. Dual Spec Graph con Ejecución Real de Workers (`.gaolda/specs/*.md`)

Inspirado en flujos *Spec-Driven Development*, cada especificación es un archivo Markdown estándar con frontmatter YAML versionable en Git dentro de `.gaolda/specs/`:

- **Sincronización bidireccional**: Editar el `.md` en el editor actualiza el grafo; editar título, estado o contenido en el panel actualiza el archivo al instante (`specs.readNode`, `specs.updateNode`).
- **Dos modos de operación**: **Navegador** progresivo (con generador de plan inicial de 3 specs) y **DAG ejecutable** con ordenamiento topológico **Kahn + detección de ciclos DFS**.
- **Despacho real de workers en worktrees (`specs.dispatchReady`)**: Crea worktrees aislados respetando el límite del perfil de hardware (**Eco: 1**, **Balanced: 2**, **Performance: 4**), lanza un worker CLI real dentro de cada worktree, persiste `cli_session_id`, transiciona automáticamente `"running"` → `"review"`/`"failed"` y publica eventos `spec.completed`/`spec.failed` en `.gaolda/bus/`.

---

### 6. Browser Preview On-Demand (Live + CDP sin Electron)

En lugar de incrustar otro navegador Chromium de ~300 MB dentro de la aplicación, Gaolda combina dos capas ligeras:

1. **Vista previa embebida en vivo**: Barra de navegación (`↻`, URL, `Live`, alternancia `Desktop / 390px`) con **detección automática de puertos locales activos** (`browser.detectPorts`) e `<iframe>` restringido estrictamente a `loopback` (`http://127.0.0.1:*` / `http://localhost:*`).
2. **DevTools CDP On-Demand**: Descubre navegadores instalados en el sistema (**Chrome, Edge, Brave, Chromium**) y los controla bajo demanda por **Chrome DevTools Protocol** sobre loopback: navegación, capturas de pantalla, **Consola**, **Red**, **DOM Snapshot** y bloqueo *fail-closed* de orígenes externos en Modo Offline.

---

### 7. Trust Grant, MCP Completo (`tools/call` + SSE), Skills, VSIX Offline y Onboarding Multi-IDE

- **Repository Trust Grant (`trust-grant.ts`)**: Antes de ejecutar servidores MCP de proyecto, cargar overrides `.gaolda/harnesses/*.json` o inyectar skills de repositorio, Gaolda exige aprobación explícita (`trust.grant` / `trust.revoke` / `trust.status`).
- **MCP Manager completo (`mcp-manager.ts`)**: Handshake completo (`initialize` → `notifications/initialized` → `tools/list` y ejecución real `mcp.callTool`), soporte de transporte `stdio` (con `args`, `envKeys` y limpieza por grupo de procesos) y **SSE** (`event: endpoint`), bloqueo automático de URLs remotas en Modo Offline e importación desde otros IDEs (`mcp.importConfigs`).
- **Skills e inyección limpia a DSH**: Descubre `SKILL.md` por proyecto e inyecta solo los skills aprobados y servidores MCP habilitados sin contaminar el contexto con miles de archivos globales.
- **Aislamiento de configuraciones**: `THEIA_CONFIG_DIR` aislado en `~/.gaolda/theia-config` (sin pisar instalaciones globales de Theia) y `DSH_HOME` aislado por proyecto.
- **Extensiones `.vsix` 100% offline (`vsix-installer.ts`)**: Instalación, listado y remoción local con normalización de IDs VSIX.
- **Asistente de Primera Apertura + Importer Multi-IDE**: Detecta instalaciones de **Antigravity, VS Code, Cursor y Windsurf** e importa configuraciones, temas, atajos, extensiones y MCPs en un clic, incluyendo ruta rápida de **Setup Local 1-Clic**.

---

## Arquitectura de 3 Anillos Desacoplados

Gaolda está estructurado en **3 anillos estrictamente desacoplados**: ninguna superficie de UI accede directo a SQLite ni al filesystem de estado; toda comunicación cruza el contrato tipado del **Anillo 2**.

```mermaid
flowchart LR
  subgraph R3["Anillo 3 · Superficies de Usuario"]
    DT["apps/desktop<br/>Shell nativo Tauri v2 (Rust)<br/>portable-pty · Single-Instance · Lifecycle"]
    UI["@gaolda/app-ui<br/>React 19 + Vite · 3 Modos Zero-Unmount<br/>Multi-Terminal Deck · Command Palette"]
    TH["@gaolda/theia-ide<br/>Eclipse Theia 1.77 (19 módulos)<br/>Extensión gaolda-fim + Editor Context"]
    CLI["@gaolda/cli<br/>CLI Headless gaolda<br/>Salida humana y --json"]
  end

  subgraph R2["Anillo 2 · Contratos Congelados"]
    CT["@gaolda/contracts<br/>Esquemas Zod estrictos<br/>JSON-RPC 2.0 + Eventos WebSocket<br/>97 métodos tipados por projectId"]
  end

  subgraph R1["Anillo 1 · Motor Local Persistente"]
    DM["@gaolda/daemon<br/>HTTP/WS 127.0.0.1 · Bearer 256-bit<br/>LoopbackAuthBridge · SQLite WAL (5 mig.)<br/>Hardware Profiler · Onboarding"]
    MH["@gaolda/model-hub<br/>GGUF · 1-Click llama-server · Range + statfs<br/>Ollama/LM Studio · Keychain · Hybrid Router"]
    OR["@gaolda/orchestrator<br/>Git Worktrees · 7 CLIs + POSIX PTY · Bus<br/>Dual Spec Graph · Browser CDP<br/>Trust Grant · MCP (stdio/SSE) · Skills"]
    CL["@gaolda/cursor-layer<br/>Tab FIM · Inline Edit · Composer<br/>Rollback Snapshots · Anti-SSRF · VSIX"]
    AH["@gaolda/agent-harness<br/>Runtime embebido de agentes<br/>Compactación proporcional · DSH_HOME aislado"]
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

### Superficie de Protocolo (97 métodos JSON-RPC 2.0)

Todos los contratos viven validados con Zod en [`packages/contracts/src/rpc.ts`](packages/contracts/src/rpc.ts) (los parámetros inválidos devuelven `-32602 INVALID_PARAMS`) y soportan streaming en tiempo real sobre WebSocket (`/ws` autenticado vía `Sec-WebSocket-Protocol`):

| Namespace | Métodos | Propósito |
|---|---|---|
| `daemon.*` | `status`, `shutdown` | Salud del motor local y apagado ordenado de todos los procesos hijos |
| `hardware.*` | `snapshot`, `setProfile` | Detección de RAM/CPU y perfiles `eco` / `balanced` / `performance` |
| `settings.*` | `get`, `set` | Idioma, tema, modo de inicio (`remember`), modo offline, dock/sidebar y último proyecto |
| `editorSettings.*` | `get`, `set` | Preferencias estilo VS Code sincronizadas con Theia (`~/.gaolda/theia-config`) |
| `projects.*` | `list`, `register`, `remove`, `listFiles` | Registro multi-repo e indexación asíncrona de archivos (tope 20K) |
| `ide.*` | `status`, `ensure`, `hibernate` | Hidratación perezosa, retargeting de workspace e hibernación del editor |
| `agent.*` | `status`, `ensure`, `hibernate`, `clearSessions` | Ciclo de vida del runtime de agentes, `DSH_HOME` por proyecto y limpieza de sesiones |
| `models.*` | `catalog`, `list`, `searchHf`, `download`, `cancelDownload`, `importLocal`, `estimateRam`, `load`, `unload`, `remove`, `activeStatus`, `runtimeStatus`, `runtimeCatalog`, `installRuntime`, `importRuntime` | Ciclo completo de modelos GGUF, Setup 1-clic y `llama-server` |
| `providers.*` | `discover`, `list`, `save`, `deleteKey`, `test` | Descubrimiento Ollama/LM Studio y proveedores Cloud con Keychain |
| `router.*` | `getConfig`, `setConfig`, `estimateTurnTokens` | Configuración del Hybrid Router por rol y Prompt Caching |
| `cursor.*` | `fim`, `resolveContext`, `inlineEdit`, `applyInlineEdit`, `composer`, `applyComposerChange`, `setEditorContext`, `getEditorContext` | Tab FIM, contexto sincronizado con el editor, `⌘⌥K`, `⌘⌥I` y rollbacks |
| `worktrees.*` | `list`, `create`, `diff`, `runTests`, `promoteToIde`, `merge`, `discard` | Orquestación Git multi-repo segura en worktrees aislados |
| `clis.*` & `bus.*` | `discover`, `start`, `sessions`, `logs`, `sendInput`, `resize`, `stop` · `publish`, `list` | 7 CLIs + harnesses globales/repo, PTY real y bus `.gaolda/bus/` |
| `specs.*` | `load`, `create`, `readNode`, `updateNode`, `setMode`, `dispatchReady` | Dual Spec Graph (Navegador + DAG topológico con workers reales) |
| `browser.*` | `discover`, `status`, `detectPorts`, `launch`, `navigate`, `screenshot`, `domSnapshot`, `console`, `network`, `stop` | Browser Preview On-Demand sobre CDP loopback |
| `trust.*`, `mcp.*`, `skills.*`, `extensions.*` | `grant/revoke/status` · `list/save/remove/importConfigs/listTools/callTool` · `list` · `listVsix/installVsix/removeVsix` | Confianza de repo, MCP completo (`stdio`/SSE), skills y `.vsix` offline |
| `onboarding.*` | `discover`, `import` | Detección e importación desde Antigravity, VS Code, Cursor y Windsurf |

### Persistencia SQLite (Modo WAL + 5 Migraciones Versionadas)

`gaolda-daemon` almacena su estado en `~/.gaolda/gaolda.db` usando `better-sqlite3` en modo **WAL** con migraciones transaccionales idempotentes (`packages/daemon/src/db.ts`):

1. `001_initial_projects_and_settings` — Registro de proyectos, preferencias de UI y ajustes de editor.
2. `002_model_hub` — Modelos locales GGUF, proveedores Cloud, configuración del Hybrid Router y descargas.
3. `003_milestone3_trust_worktrees_mcp_clis_vsix` — Trust Grants, worktrees activos, servidores MCP, sesiones de CLIs y `.vsix`.
4. `004_milestone4_spec_graph_and_browser` — Metadatos de Spec Graph, modo por repositorio y estado persistido de Browser Preview.
5. `005_foreign_keys_and_worktree_reuse` — Integridad referencial con `ON DELETE CASCADE` y reutilización limpia de worktrees al eliminar o recrear proyectos.

---

## Seguridad, Privacidad y Modo Offline

| Garantía | Implementación verificable |
|---|---|
| **Aislamiento estrictamente local** | El daemon escucha únicamente en `127.0.0.1` (puerto efímero) y rechaza cualquier host que no sea loopback (`validate_loopback_host`). |
| **Autenticación por sesión + `embedSecret`** | Token Bearer aleatorio de **256 bits** (`0600`) en `~/.gaolda/run/daemon.json`, lista blanca estricta de orígenes (incluidos `tauri.localhost`) y `LoopbackAuthBridge` con secreto por lanzamiento para iframes embebidos. |
| **Secretos fuera de texto plano** | Las API keys se guardan en el **Keychain nativo del SO** (`keychain-store.ts`), nunca se devuelven por RPC ni aparecen en logs, y los CLIs reciben solo variables declaradas en `envAllowlist`. |
| **Anti-SSRF y Protección de Archivos** | Bloqueo DNS/IP/redirecciones a redes privadas y endpoints de metadatos cloud (`169.254.169.254`, `RFC1918`, `::1`, `fc00::/7`), rechazo de path traversal, detección `STALE_FILE_BASE` y snapshots automáticos en `.gaolda/rollback/`. |
| **Modo Offline Fail-Closed** | Bloquea descargas de Hugging Face, llamadas a proveedores Cloud, URLs MCP remotas, navegación CDP a hosts externos, auto-actualizaciones y purga llaves cloud de subprocesos CLI. |
| **Trust Grant obligatorio** | MCPs de proyecto, skills locales y overrides `.gaolda/harnesses/*.json` no se ejecutan ni se inyectan sin concesión explícita de confianza. |
| **Cero Telemetría (Auditado en CI)** | `pnpm audit:telemetry` escanea el código fuente y falla el pipeline si detecta cualquier SDK o endpoint de telemetría. |
| **Higiene de licencias (Auditado en CI)** | `pnpm audit:licenses` valida todo el árbol de dependencias restringiéndolo a licencias permisivas / weak-copyleft (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `EPL-2.0`). |

---

## Presupuestos de RAM, Hardware Profiler y Ciclo de Vida Nativo

El Hardware Profiler detecta automáticamente la memoria del sistema y aplica techos estrictos de RAM y concurrencia:

| Perfil | Equipo objetivo | Presupuesto Modo Agents | Presupuesto Modo IDE | Workers DAG máx. |
|---|---|---|---|---|
| **Eco** | 8 GB RAM | 150 MiB objetivo · **200 MiB máx.** | 420 MiB objetivo · **600 MiB máx.** | `1` |
| **Balanced** | 16 GB RAM | 220 MiB objetivo · **320 MiB máx.** | 650 MiB objetivo · **900 MiB máx.** | `2` |
| **Performance** | 32+ GB RAM | 320 MiB objetivo · **480 MiB máx.** | 1024 MiB objetivo · **1536 MiB máx.** | `4` |

### Ciclo de vida limpio en escritorio (`apps/desktop/src-tauri`)
- **Single-Instance & Reaping de huérfanos (Rust)**: `tauri-plugin-single-instance` enfoca la ventana existente si abres Gaolda dos veces; al arrancar verifica la salud del PID en `daemon.json` y limpia procesos/locks colgados de crashes previos.
- **Hidratación perezosa e hibernación real**: Si abres Gaolda sin carpeta o en Modo Agents, Theia **no se inicia** (`0 MB`); puedes hibernar el IDE (`ide.hibernate`) o los agentes (`agent.hibernate`) en cualquier momento y despertarlos en 1 clic.
- **Cierre nativo en macOS**: Pulsar **`×`** oculta la ventana en el Dock manteniendo `gaolda-daemon` caliente; pulsar **`⌘Q`** o **Dock → Salir** ejecuta `daemon.shutdown` + cierre de PTYs nativos deteniendo daemon, editor, agentes, browser CDP y `llama-server` (**0 procesos huérfanos, 0 MB de RAM**).
- **Cierre nativo en Linux y Windows**: Al cerrar la ventana se dispara `RunEvent::Exit` → cierre de PTYs y `daemon.shutdown`.

---

## Atajos de teclado

Todos los atajos globales de Gaolda usan combinaciones **`⌘⌥` / `Ctrl+Alt`** libres de colisiones con Eclipse Theia, Monaco y el sistema operativo:

| Atajo (macOS) | Atajo (Windows / Linux) | Acción |
|---|---|---|
| `⌘⇧P` | `Ctrl+Shift+P` | Abrir **Command Palette** |
| `⌘⌥1` | `Ctrl+Alt+1` | Cambiar a **IDE + Agents** |
| `⌘⌥2` | `Ctrl+Alt+2` | Cambiar a **Solo IDE** |
| `⌘⌥3` | `Ctrl+Alt+3` | Cambiar a **Modo Agents** |
| `⌘⌥B` | `Ctrl+Alt+B` | Alternar barra lateral / Modo enfoque |
| `⌘⌥L` | `Ctrl+Alt+L` | Mostrar u ocultar panel de **Agentes** |
| `⌘⌥J` | `Ctrl+Alt+J` | Abrir **Multi-Terminal Deck (PTY)** |
| `⌘⌥P` | `Ctrl+Alt+P` | Abrir **Vista previa web (Live + CDP)** |
| `⌘⌥G` | `Ctrl+Alt+G` | Abrir **Grafo de Specs** |
| `⌘⌥W` | `Ctrl+Alt+W` | Abrir **Flota de Worktrees** |
| `⌘⌥K` | `Ctrl+Alt+K` | Abrir **Edición Inline** (`CursorOverlay`) |
| `⌘⌥I` | `Ctrl+Alt+I` | Abrir **Composer multi-archivo** (`CursorOverlay`) |
| `⌘⌥M` | `Ctrl+Alt+M` | Abrir **Model Hub & API Keys** |
| `⌘,` | `Ctrl+,` | Abrir o cerrar **Ajustes unificados** |
| `⌘O` | `Ctrl+O` | Abrir carpeta / registrar repositorio |
| `⌘Q` | `Alt+F4` / `Ctrl+Q` | Salir completamente y apagar `gaolda-daemon` |

---

## Inicio rápido y desarrollo local

### Requisitos previos
- **Node.js 22+ / 24 LTS** (runtime único para daemon, CLI y backend de Theia)
- **pnpm 10+** (`corepack enable`)
- **Rust (`rustup` / `cargo`)** — requerido para compilar o ejecutar `apps/desktop` (Tauri v2 + `portable-pty`)

### Clonar, compilar y ejecutar

```bash
# 1. Clonar el repositorio
git clone https://github.com/jjho05/gaolda-ide.git
cd gaolda-ide

# 2. Instalar dependencias de todo el monorepo
pnpm install

# 3. Compilar todos los paquetes (contracts, daemon, model-hub, orchestrator, cursor-layer, theia-ide, app-ui, cli)
pnpm build

# 4. Ejecutar la aplicación de escritorio en modo desarrollo (Tauri v2)
pnpm --filter @gaolda/desktop exec tauri dev
```

### Compilar la app standalone local en macOS (`.app`)

```bash
pnpm build
pnpm run release:stage -- --target=aarch64-apple-darwin
pnpm --filter @gaolda/desktop exec tauri build --bundles app --config src-tauri/tauri.standalone.conf.json
open "apps/desktop/src-tauri/target/release/bundle/macos/Gaolda IDE.app"
```

### Variables de entorno opcionales

| Variable | Descripción |
|---|---|
| `GAOLDA_RUN_DIR` | Sobrescribe el directorio de discovery `daemon.json` (por defecto `~/.gaolda/run`). |
| `GAOLDA_NODE_BIN` | Fuerza una ruta explícita al binario de Node.js usada por el shell de escritorio. |
| `GAOLDA_DAEMON_BIN` | Fuerza un ejecutable personalizado para lanzar `gaolda-daemon`. |

---

## CLI Headless (`gaolda`)

La CLI `@gaolda/cli` habla con el mismo `gaolda-daemon` que la interfaz gráfica (con timeouts adaptativos de 60s–600s para descargas/cargas pesadas y soporte IPv6 loopback) y ofrece `--json` en cada comando:

<details open>
<summary><strong>Daemon, Hardware y Proyectos</strong></summary>

```bash
gaolda daemon start [--json]
gaolda status [--json]
gaolda hardware [--profile eco|balanced|performance] [--json]
gaolda projects list [--json]
gaolda projects add <ruta> [--name <nombre>] [--json]
gaolda projects remove <projectId> [--json]
gaolda daemon stop [--json]
```

</details>

<details>
<summary><strong>Model Hub, GGUF y Proveedores</strong></summary>

```bash
gaolda models catalog [--json]
gaolda models list [--json]
gaolda models search <consulta> [--limit <n>] [--json]
gaolda models pull <catalogId|url> [--sha256 <hex>] [--name <nombre>] [--json]
gaolda models import <ruta.gguf> [--name <nombre>] [--copy|--no-copy] [--json]
gaolda models load <modelId> [--ctx <n>] [--confirm-oversize] [--json]
gaolda models status [--json]
gaolda models unload [--json]
gaolda providers discover [--lan <url>] [--json]
gaolda providers list [--json]
```

</details>

<details>
<summary><strong>Worktrees, 7 CLIs, Trust Grant, MCP, Skills y VSIX</strong></summary>

```bash
gaolda trust status|grant|revoke <projectId> [--json]
gaolda worktrees list [projectId] [--json]
gaolda worktrees create <projectId> <taskId> [--json]
gaolda worktrees promote <worktreeId> [--json]
gaolda worktrees merge|discard <worktreeId> [--json]
gaolda agents clis|sessions [projectId] [--json]
gaolda mcp list|import [projectId] [--json]
gaolda skills list [projectId] [--json]
gaolda extensions list|install-vsix [<ruta.vsix>] [--json]
```

</details>

<details>
<summary><strong>Dual Spec Graph y Browser Preview (CDP)</strong></summary>

```bash
gaolda specs list <projectId> [--json]
gaolda specs create <projectId> <specId> "<título>" [--json]
gaolda specs mode <projectId> navigator|dag [--json]
gaolda specs dispatch <projectId> [--json]

gaolda browser discover [--json]
gaolda browser ports [--json]
gaolda browser status [--json]
gaolda browser launch [http://127.0.0.1:5173/] [--json]
gaolda browser navigate <url> [--json]
gaolda browser stop [--json]
```

</details>

---

## Empaquetado Standalone Multi-OS

El pipeline de distribución ([`.github/workflows/release.yml`](.github/workflows/release.yml) + [`scripts/prepare-standalone-bundle.mjs`](scripts/prepare-standalone-bundle.mjs) + [`apps/desktop/src-tauri/tauri.standalone.conf.json`](apps/desktop/src-tauri/tauri.standalone.conf.json)) genera instaladores autocontenidos para los tres sistemas operativos sin exigir Node.js preinstalado al usuario final:

- **Staging verificado (`pnpm run release:stage`)**:
  - Empaqueta un binario autocontenido de **Node.js** (`gaolda-node`) validando en macOS con `otool -L` que **no** sea un stub enlazado dinámicamente a `@rpath/libnode.*.dylib` ni dependa de Homebrew.
  - Despliega dependencias de producción del daemon mediante `pnpm --filter @gaolda/daemon deploy --prod --legacy` junto con los bundles compilados de `theia-ide` y `app-ui`.
- **Artefactos generados por plataforma**:
  - **macOS (Apple Silicon y Intel)**: `.dmg` y `.app`
  - **Linux (`x86_64` y `aarch64`)**: `.AppImage` y `.deb`
  - **Windows (`x86_64` y `aarch64`)**: `.msi` y `.exe` (NSIS)
- **Auto-actualizaciones firmadas**: `tauri-plugin-updater` lee `latest.json` de GitHub Releases (deshabilitado automáticamente en Modo Offline).

```bash
# Verificar el staging standalone sin construir instaladores
pnpm run release:stage -- --check
```

> **Notas de primera apertura en builds sin firma comercial de SO:**
> - **macOS**: Clic derecho → **Abrir**, o ejecutar `xattr -cr "/Applications/Gaolda IDE.app"`.
> - **Linux**: `chmod +x Gaolda-IDE*.AppImage && ./Gaolda-IDE*.AppImage` (o `sudo apt install ./gaolda-ide*.deb`).
> - **Windows**: En SmartScreen hacer clic en **Más información → Ejecutar de todas formas**.

---

## Calidad, Pruebas, Chaos QA (`C01`–`C18`) y Estrés de 8 GB

El repositorio se valida en paralelo en **macOS, Linux y Windows** en cada push a `main` ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): **18 tareas de pruebas TS/JS**, **19 pruebas unitarias en Rust/Tauri**, **18 escenarios adversarios de Chaos QA (`C01`–`C18`)** y la **suite de estrés offline de 8 GB**:

```bash
# Auditorías obligatorias de gobernanza
pnpm audit:telemetry     # Verifica 0 violaciones de telemetría
pnpm audit:licenses      # Verifica cumplimiento estricto de licencias

# Calidad de código, tipado y compilación
pnpm lint                # Biome (formato, lint y accesibilidad WCAG)
pnpm typecheck           # TypeScript strict en los 10 paquetes
pnpm build               # Compilación completa (incluye Eclipse Theia + Vite)

# Pruebas completas (JS/TS + Rust/Tauri)
pnpm test                # Scripts + Vitest en todo el monorepo (18/18 suites)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml  # 19/19 tests Rust (PTY, lifecycle, single-instance)

# Validación adversaria y presupuestos de RAM 8 GB
pnpm run qa:chaos        # 18 escenarios extremos C01–C18 (big docs, SIGKILL, SSRF, conflictos Git, cortes de red, contextos chicos)
pnpm run bench:ram       # Mide consumo RSS real del daemon y superficies
pnpm run stress:8gb      # Suite de estrés offline 8 GB RAM
```

---

## Mapa del Monorepo

```text
Gaolda-IDE/
├── apps/
│   └── desktop/                  # Shell nativo Tauri v2 (Rust): menús OS, portable-pty, single-instance, lifecycle
├── packages/
│   ├── agent-harness/            # Runtime embebido de agentes con compactación proporcional y DSH_HOME por proyecto
│   ├── app-ui/                   # Interfaz 3-Modos Zero-Unmount React 19 + Vite (Multi-Terminal Deck, Command Palette)
│   ├── cli/                      # CLI headless `gaolda` con salida humana y `--json`
│   ├── contracts/                # Contratos Zod congelados y protocolo de 97 métodos JSON-RPC 2.0
│   ├── cursor-layer/             # Motor Tab FIM, Inline Edit, Composer, Rollback snapshots, Anti-SSRF y VSIX offline
│   ├── daemon/                   # `gaolda-daemon`: HTTP/WS 127.0.0.1, Bearer 256-bit, LoopbackAuthBridge, SQLite WAL (5 mig.)
│   ├── model-hub/                # Catálogo GGUF, Setup 1-clic llama-server, Range/statfs, Ollama/LM Studio, Keychain, Router
│   ├── orchestrator/             # Git Worktrees seguros, 7 CLIs + POSIX PTY, Bus, Spec Graph workers, Browser CDP, MCP, Skills
│   └── theia-ide/                # Editor Eclipse Theia 1.77 (19 módulos) + extensión nativa `gaolda-fim`
├── scripts/                      # Auditorías (telemetría/licencias), bench RAM, stress 8 GB, Chaos QA C01–C18, staging standalone
├── assets/brand/                 # Identidad visual "Cámara Abierta" (banner, marks, lockups, favicons)
├── docs/                         # Especificaciones de arquitectura, identidad de marca, planes M1–M5 y QA
└── .github/                      # CI 3-OS (`ci.yml`), release multi-OS (`release.yml`) y plantillas de comunidad
```

---

## Estado del Proyecto y Roadmap Cumplido

- [x] **Milestone 0 & 1 — Fundación**: Daemon loopback autenticado, SQLite WAL, CLI headless, Hardware Profiler, shell Tauri v2 + React, Eclipse Theia con hidratación perezosa e hibernación, auditorías de telemetría y licencias.
- [x] **Milestone 2 — Model Hub & Hybrid Router**: Catálogo GGUF con semáforo de RAM, Hugging Face + SHA-256, importación USB offline, `llama-server`, descubrimiento Ollama/LM Studio, Keychain del SO y Hybrid Router.
- [x] **Milestone 3 — Cursor Layer, Worktrees & CLIs**: Tab FIM, `⌘⌥K` / `⌘⌥I`, Multi-Repo Git Worktrees con promoción al IDE, adaptador multi-CLI + bus `.gaolda/bus/`, Repository Trust Grant, MCP Manager, Skills y `.vsix` offline.
- [x] **Milestone 4 — Dual Spec Graph, Browser Preview & Standalone Release**: Specs bidireccionales `.gaolda/specs/*.md` con DAG Kahn/DFS, Browser Preview CDP On-Demand, suite de estrés offline 8 GB y staging standalone multi-OS.
- [x] **Milestone 5 — Daily-Driver Polish & CI 3-OS**: 19 módulos Theia 1.77, plugin `gaolda-fim`, wizard de primera apertura + importador multi-IDE, Right Tool Rail, Browser Preview interactivo y ciclo de vida nativo macOS/Linux/Windows.
- [x] **Sprints 1–4 — Auditoría Exhaustiva (P0/P1/P2), Multi-Terminal PTY y Chaos QA (`C01`–`C18`)**: Endurecimiento de seguridad (`LoopbackAuthBridge`, Anti-SSRF, rollbacks automáticos, Git conflict auto-abort), 3 modos zero-unmount + Command Palette + atajos sin colisiones, Setup Local 1-clic sin Ollama + compactación proporcional de contexto, backend PTY nativo en Rust (`portable-pty`) + Multi-Terminal Deck + 7 CLIs (`+ agy, shell`) + harnesses globales, MCP `tools/call` + SSE, workers reales en Spec Graph y suite automatizada de 18 escenarios adversarios (`pnpm run qa:chaos`).

---

## Documentación Técnica y Gobernanza

- **Manual Maestro de QA y Release Sign-Off**: [`docs/qa/qa-master-playbook.md`](docs/qa/qa-master-playbook.md)
- **Guía de Desarrollo y Mapa "Dónde Tocar Qué"**: [`docs/guides/developer-workflow-and-codebase-map.md`](docs/guides/developer-workflow-and-codebase-map.md)
- **Guía Práctica de Flujos de Trabajo (Usuario)**: [`docs/guides/user-workflows-guide.md`](docs/guides/user-workflows-guide.md)
- **Historial de cambios**: [`CHANGELOG.md`](CHANGELOG.md)
- **Guía de contribución**: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- **Política de seguridad**: [`SECURITY.md`](SECURITY.md)
- **Especificación de Arquitectura**: [`docs/superpowers/specs/gaolda-ide-architecture-design.md`](docs/superpowers/specs/gaolda-ide-architecture-design.md)
- **Manual de Identidad Visual (v3.0 — *Cámara Abierta*)**: [`docs/superpowers/specs/gaolda-brand-identity.md`](docs/superpowers/specs/gaolda-brand-identity.md)
- **Planes de Implementación (M1–M5)**: [`docs/superpowers/plans/`](docs/superpowers/plans/)
- **Checklist Histórico Fase 0 (Exit Gate Multi-OS)**: [`docs/qa/milestone-1-cross-os-checklist.md`](docs/qa/milestone-1-cross-os-checklist.md)

---

## Licencia

Doble licencia bajo **[MIT](LICENSE-MIT)** o **[Apache-2.0](LICENSE-APACHE)**, a tu elección. Todas las dependencias de terceros están estrictamente limitadas a licencias permisivas y weak-copyleft (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `EPL-2.0`) y verificadas automáticamente en CI.
