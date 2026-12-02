<p align="center">
  <img src="./assets/brand/gaolda-banner-official.svg" alt="Gaolda IDE — Entorno de Desarrollo Agéntico Local-First y de Modo Dual" width="100%" />
</p>

<p align="center">
  <strong>Entorno de Desarrollo Agéntico Local-First, Offline-Ready y de Modo Dual</strong><br />
  <em>Un editor completo compatible con VS Code + un centro de orquestación multi-agente, multi-modelo y multi-repositorio diseñado para volar incluso en laptops de 8 GB de RAM.</em>
</p>

<p align="center">
  <a href="https://github.com/jjho05/gaolda-ide/actions/workflows/ci.yml">
    <img src="https://github.com/jjho05/gaolda-ide/actions/workflows/ci.yml/badge.svg" alt="CI Multi-OS (macOS / Linux / Windows)" />
  </a>
  <img src="https://img.shields.io/badge/Plataformas-macOS%20%7C%20Linux%20%7C%20Windows-0ea5e9" alt="macOS, Linux y Windows" />
  <img src="https://img.shields.io/badge/Shell-Tauri%20v2%20%2B%20React%20%2B%20Theia%201.77-38bdf8" alt="Stack principal" />
  <img src="https://img.shields.io/badge/Protocolo-92%20RPCs%20JSON--RPC%202.0%20%2B%20WS-8b5cf6" alt="92 RPCs JSON-RPC 2.0" />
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
  <a href="#empaquetado-standalone-multi-os">Releases</a>
</p>

---

## Tabla de contenidos

1. [¿Por qué Gaolda IDE?](#por-qué-gaolda-ide)
2. [Capacidades en detalle](#capacidades-en-detalle)
   - [Workbench Dual-Mode + Right Tool Rail](#1-workbench-dual-mode--right-tool-rail-zero-clutter-ux)
   - [Model Hub Local, Semáforo de RAM y Hybrid Router](#2-model-hub-local-semáforo-de-ram-y-hybrid-router)
   - [Cursor Layer & Tab FIM Autocomplete](#3-cursor-layer--tab-fim-autocomplete-k-i-tab)
   - [Orquestación Multi-Repo: Worktrees Git, 5 CLIs y Bus Inter-Agente](#4-orquestación-multi-repo-worktrees-git-5-clis-y-bus-inter-agente)
   - [Dual Spec Graph (`.gaolda/specs/*.md`)](#5-dual-spec-graph-gaoldaspecsmd)
   - [Browser Preview On-Demand (Live + CDP sin Electron)](#6-browser-preview-on-demand-live--cdp-sin-electron)
   - [Trust Grant, MCP, Skills, VSIX Offline y Onboarding Multi-IDE](#7-trust-grant-mcp-skills-vsix-offline-y-onboarding-multi-ide)
3. [Arquitectura de 3 Anillos Desacoplados](#arquitectura-de-3-anillos-desacoplados)
   - [Superficie de Protocolo (92 métodos JSON-RPC 2.0)](#superficie-de-protocolo-92-métodos-json-rpc-20)
   - [Persistencia SQLite (Modo WAL + 4 Migraciones Versionadas)](#persistencia-sqlite-modo-wal--4-migraciones-versionadas)
4. [Seguridad, Privacidad y Modo Offline](#seguridad-privacidad-y-modo-offline)
5. [Presupuestos de RAM, Hardware Profiler y Ciclo de Vida Nativo](#presupuestos-de-ram-hardware-profiler-y-ciclo-de-vida-nativo)
6. [Atajos de teclado](#atajos-de-teclado)
7. [Inicio rápido y desarrollo local](#inicio-rápido-y-desarrollo-local)
8. [CLI Headless (`gaolda`)](#cli-headless-gaolda)
9. [Empaquetado Standalone Multi-OS](#empaquetado-standalone-multi-os)
10. [Calidad, Pruebas, Benchmarks y Suite de Estrés de 8 GB](#calidad-pruebas-benchmarks-y-suite-de-estrés-de-8-gb)
11. [Mapa del Monorepo](#mapa-del-monorepo)
12. [Estado del Proyecto y Roadmap Cumplido](#estado-del-proyecto-y-roadmap-cumplido)
13. [Documentación Técnica](#documentación-técnica)
14. [Licencia](#licencia)

---

## ¿Por qué Gaolda IDE?

La mayoría de los IDEs con IA actuales obligan a elegir entre extremos incómodos: o cargas un fork monolítico de Electron que consume >1.5 GB de RAM solo por abrir una carpeta y depende 100% de servidores propietarios en la nube, o trabajas en una terminal desconectada sin editor, sin previsualización visual ni control de repositorios.

**Gaolda IDE** propone una arquitectura distinta desde la raíz:

| Dimensión | IDEs agénticos tradicionales | Enfoque de Gaolda IDE |
|---|---|---|
| **Shell de escritorio** | Electron pesado con múltiples instancias de Chromium | **Tauri v2 (Rust + WebView nativo del SO)** + hidratación perezosa del editor |
| **Consumo en equipos de 8 GB** | Frecuente swapping o congelamiento al abrir editor + IA | **Hardware Profiler (`Eco / Balanced / Performance`)** + hibernación real de IDE y agentes (`0 MB` al hibernar) |
| **Trabajo sin internet** | Se bloquea o falla parcialmente sin nube | **Modo Offline *fail-closed*** real: GGUF locales, `.vsix` locales, preview loopback y bloqueo estricto de salidas externas |
| **Ecosistema de modelos** | Atado a una suscripción o proveedor | **Agnóstico**: GGUF local (`llama-server`), **Ollama / LM Studio** (local o LAN) y **APIs Cloud** con Keychain del SO + **Hybrid Router** |
| **Agentes y CLIs** | Un único agente cerrado | Runtime de agentes embebido + adaptador declarativo para **Claude Code, Codex, Gemini CLI, OpenCode y Aider** + **Git Worktrees** |
| **Privacidad y telemetría** | Analítica activa o opt-out opaco | **0% telemetría por construcción**, auditado automáticamente en CI en cada commit |
| **Control desde terminal** | Limitado o inexistente | **CLI headless `gaolda`** de primera clase con salida `--json` conectada al mismo daemon |

---

## Capacidades en detalle

### 1. Workbench Dual-Mode + Right Tool Rail (Zero-Clutter UX)

Gaolda separa con precisión quirúrgica el trabajo de edición profunda de la orquestación agéntica multi-repositorio:

- **Modo IDE (`⌘E`)**: Editor completo basado en **19 módulos de Eclipse Theia 1.77** (`@theia/monaco`, `@theia/editor`, `@theia/navigator`, `@theia/file-search`, `@theia/search-in-workspace`, `@theia/scm`, `@theia/terminal`, `@theia/markers`, `@theia/output`, `@theia/outline-view`, `@theia/debug`, `@theia/task`, `@theia/timeline`, `@theia/plugin-ext-vscode`, `@theia/vsx-registry`, entre otros) más el plugin nativo **`gaolda-fim`**.
- **Modo Agentes (`⌘E`)**: Superficie full-bleed dedicada a sesiones agénticas con modo enfoque colapsable (`⌘B`), selector rápido de repositorio, acceso en 1 clic a **API Keys** y limpieza de sesiones guardadas (`agent.clearSessions`).
- **Right Tool Rail (`38 px`)**: Inspirado en JetBrains, Zed y Cursor, mueve las herramientas auxiliares fuera de barras saturadas hacia un rail vertical de 4 íconos en el borde derecho con panel redimensionable (`280 px – 680 px`, ancho persistido en `localStorage`):
  - **Agentes (`⌘L`)**: Chat agéntico acoplado junto al editor con header limpio de `32 px`.
  - **Vista previa web**: Navegador embebido en vivo + drawer DevTools (CDP).
  - **Grafo de specs**: Planificación visual y ejecución DAG sobre `.gaolda/specs/*.md`.
  - **Worktrees**: Flota de ramas y árboles de trabajo Git aislados.
- **Identidad visual *Cámara Abierta***: Temas calibrados **Gaolda Dark** y **Gaolda Light**, sincronizados con el tema interno del editor, localización completa en **Español (`es`) e Inglés (`en`)** en vivo, menús nativos del sistema operativo (`Archivo / Editar / Ver / Ventana`) y barra de estado inferior con indicadores de salud en tiempo real y acceso directo a **API Keys**.

---

### 2. Model Hub Local, Semáforo de RAM y Hybrid Router

El módulo `@gaolda/model-hub` unifica inferencia local, descubrimiento LAN y APIs en la nube bajo un mismo techo:

#### Catálogo GGUF curado e integrado
| ID del modelo | Modelo | Cuantización | Uso recomendado |
|---|---|---|---|
| `qwen2.5-coder-1.5b-instruct-q4_k_m` | **Qwen2.5-Coder 1.5B Instruct** | `Q4_K_M` | Autocompletado FIM ultrarrápido y equipos **Eco (8 GB)** |
| `qwen2.5-coder-3b-instruct-q4_k_m` | **Qwen2.5-Coder 3B Instruct** | `Q4_K_M` | Edición rápida (`⌘K`) y chat ligero en **8–16 GB** |
| `qwen2.5-coder-7b-instruct-q4_k_m` | **Qwen2.5-Coder 7B Instruct** | `Q4_K_M` | Equilibrio diario para código y refactors en **16 GB** |
| `deepseek-coder-v2-lite-instruct-q4_k_m` | **DeepSeek-Coder-V2-Lite Instruct** | `Q4_K_M` | Razonamiento de código y contexto amplio |
| `qwen2.5-coder-14b-instruct-q4_k_m` | **Qwen2.5-Coder 14B Instruct** | `Q4_K_M` | Arquitectura y agentes locales en **32 GB** |
| `qwen2.5-coder-32b-instruct-q4_k_m` | **Qwen2.5-Coder 32B Instruct** | `Q4_K_M` | Máxima capacidad local en estaciones de trabajo |

- **Semáforo inteligente de RAM (`ram-budget.ts`)**: Antes de cargar un GGUF estima el consumo real (pesos + KV-cache según `ctxSize`) y clasifica el ajuste en **Verde / Amarillo / Rojo**, bloqueando cargas rojas hasta confirmación explícita (`confirmOversize`).
- **Descargas verificadas e importación offline USB**: Búsqueda directa en **Hugging Face**, descargas con progreso en tiempo real vía WebSocket, cancelación limpia (`DOWNLOAD_CANCELLED`), verificación **SHA-256** e importación sin internet de archivos `.gguf` desde disco o USB (`--copy` o `--no-copy`).
- **Gestión de `llama-server` en 1 clic**: Catálogo multi-plataforma de runtimes (`models.runtimeCatalog`), instalación directa (`models.installRuntime`) o importación manual del binario (`models.importRuntime`), más métricas reales de `tokens/seg`.
- **Descubrimiento local/LAN y Cloud seguro**: Detección automática de nodos **Ollama** y **LM Studio** (locales o por URL LAN) y configuración de proveedores Cloud con almacenamiento seguro de llaves en el **Keychain del sistema operativo** (`keychain-store.ts`), sin devolver ni registrar jamás el secreto en claro.
- **Hybrid Router & Prompt Caching**: Asigna modelos y estrategias por rol (`autocomplete`, `fast_edit`, `architect`, `agent`), estima tokens por turno (`router.estimateTurnTokens`) y permite activar/desactivar caching de prompts.

---

### 3. Cursor Layer & Tab FIM Autocomplete (`⌘K`, `⌘I`, `Tab`)

El paquete `@gaolda/cursor-layer` junto con la extensión integrada `packages/theia-ide/src/gaolda-fim` ofrecen experiencia moderna de edición asistida sin salir del IDE:

- **Tab FIM nativo (`cursor.fim`)**: Registrado sobre `registerInlineCompletionItemProvider` en Monaco, enviando prefijo/sufijo del archivo actual al modelo configurado con baja latencia.
- **Edición rápida inline (`⌘K` — `cursor.inlineEdit` / `cursor.applyInlineEdit`)**: Overlay flotante accesible desde cualquier vista con **badge del modelo activo** y **autocompletado de archivos del repositorio** (`projects.listFiles`), vista previa de diff y aplicación directa.
- **Composer multi-archivo (`⌘I` — `cursor.composer` / `cursor.applyComposerChange`)**: Resolución automática de contexto multi-archivo (`cursor.resolveContext`) y aplicación controlada de cambios propuestos archivo por archivo.

---

### 4. Orquestación Multi-Repo: Worktrees Git, 5 CLIs y Bus Inter-Agente

El paquete `@gaolda/orchestrator` permite paralelizar tareas reales sin contaminar tu rama principal:

- **Multi-Repo Git Worktree Manager (`worktree-manager.ts`)**:
  - Crea worktrees aislados bajo `.gaolda/worktrees/<taskId>` rechazando cualquier path traversal en `taskId`.
  - Agrega `.gaolda/worktrees` a `.git/info/exclude` automáticamente (cero suciedad en el `.gitignore` del proyecto).
  - Calcula diffs reales (`worktrees.diff`), ejecuta la suite de pruebas aislada (`worktrees.runTests`), **promueve el worktree directo al IDE** (`worktrees.promoteToIde`, mostrando un pill visual en el TopBar para volver a `main` en 1 clic) y permite **squash-merge** limpio o descarte completo (`worktrees.merge` / `worktrees.discard`).
- **Adaptador declarativo en 2 capas para los 5 CLIs (`cli-adapter.ts`)**:
  - Descubre y opera **Claude Code**, **Codex**, **Gemini CLI**, **OpenCode** y **Aider**.
  - **Capa 1 (Estructurada)**: Parseo seguro de flujos NDJSON hacia *Turn Cards* legibles en la UI.
  - **Capa 2 (Interactiva)**: Envío de entrada estándar, redimensionado y detención controlada (`clis.sendInput`, `clis.resize`, `clis.stop`).
  - Soporta overrides declarativos por repositorio en `.gaolda/harnesses/*.json` (únicamente en repositorios con Trust Grant activo) y depura automáticamente variables de API keys cloud del entorno hijo cuando el **Modo Offline** está encendido.
- **Bus inter-agente (`.gaolda/bus/`)**: Canal persistente por proyecto (`bus.publish`, `bus.list`) para coordinar handoffs y artefactos entre múltiples agentes o CLIs.

---

### 5. Dual Spec Graph (`.gaolda/specs/*.md`)

Inspirado en flujos *Spec-Driven Development* (como Kiro), cada especificación es un archivo Markdown estándar con frontmatter YAML versionable en Git dentro de `.gaolda/specs/`:

- **Sincronización bidireccional**: Editar el archivo en el editor actualiza el grafo; editar título, estado o Markdown desde el panel actualiza el archivo `.md` al instante (`specs.updateNode`).
- **Dos modos de operación**:
  - **Navegador**: Vista limpia y progresiva para crear, inspeccionar y editar specs sin fricción (incluye creación en 1 clic de un **Plan inicial de 3 specs** cuando el repo está vacío).
  - **DAG ejecutable**: Validación topológica mediante **algoritmo de Kahn + detección de ciclos DFS** (marca en rojo los nodos en ciclo y bloquea el despacho si hay dependencias circulares).
- **Canvas SVG interactivo + Editor Markdown inline**: Haz clic en cualquier nodo del grafo o tarjeta para editar el Markdown, cambiar su estado (`pending`, `ready`, `running`, `review`, `done`, `failed`, `blocked`) o copiar un prompt listo para pegar al agente.
- **Despacho paralelo consciente del hardware (`specs.dispatchReady`)**: Despacha automáticamente specs desbloqueadas a worktrees respetando el límite de workers paralelos del perfil activo (**Eco: 1**, **Balanced: 2**, **Performance: 4**).

---

### 6. Browser Preview On-Demand (Live + CDP sin Electron)

En lugar de incrustar otro navegador Chromium de ~300 MB dentro de la aplicación, Gaolda combina dos capas ligeras:

1. **Vista previa embebida en vivo**: Barra estilo navegador (`↻`, URL, `Live`, alternancia `Desktop / 390px`) con **detección automática de puertos locales activos** (`browser.detectPorts`) e `<iframe>` interactivo de altura completa restringido estrictamente a URLs `loopback` (`http://127.0.0.1:*` / `http://localhost:*`).
2. **DevTools CDP On-Demand**: Drawer colapsable que descubre navegadores ya instalados en tu máquina (**Google Chrome, Microsoft Edge, Brave, Chromium**) y los controla bajo demanda por **Chrome DevTools Protocol** sobre `loopback`:
   - Navegación (`browser.launch`, `browser.navigate`, `browser.stop`).
   - Captura de pantalla en vivo (`browser.screenshot`).
   - Inspección de **Consola** (`browser.console`), **Red** (`browser.network`) y **Snapshot del DOM** (`browser.domSnapshot`).
   - Bloqueo fail-closed de orígenes externos en Modo Offline.

---

### 7. Trust Grant, MCP, Skills, VSIX Offline y Onboarding Multi-IDE

- **Repository Trust Grant (`trust-grant.ts`)**: Antes de ejecutar servidores MCP definidos en un proyecto, cargar harnesses personalizados (`.gaolda/harnesses/*.json`) o scripts de repositorio, Gaolda exige concesión explícita de confianza (`trust.grant` / `trust.revoke` / `trust.status`).
- **MCP Manager (`mcp-manager.ts`)**: Alta/baja de servidores MCP locales (`stdio`) y remotos, sondeo real de `tools/list`, bloqueo automático de URLs MCP remotas en Modo Offline e importación desde otros IDEs (`mcp.importConfigs`).
- **Skills limpias y sin contaminación de contexto (`skills-loader.ts` + `gaolda-dsh-patch.ts`)**: Descubrimiento de `SKILL.md` por proyecto sin volcar miles de skills globales dentro de cada prompt del chat, manteniendo respuestas rápidas y contexto enfocado.
- **Extensiones `.vsix` 100% offline (`vsix-installer.ts`)**: Instala, lista y elimina paquetes `.vsix` locales sin depender de conexión al marketplace.
- **Asistente de Primera Apertura (4 pasos) + Importer (`onboarding-importer.ts`)**: En el primer arranque detecta instalaciones existentes de **Antigravity, VS Code, Cursor y Windsurf** y permite importar configuraciones de editor, temas, atajos, extensiones y MCPs en un clic, además de elegir idioma, tema, perfil de hardware y carpeta inicial.

---

## Arquitectura de 3 Anillos Desacoplados

Gaolda está estructurado en **3 anillos estrictamente desacoplados**: ninguna superficie de UI accede directo a SQLite ni al filesystem de estado; toda comunicación cruza el contrato tipado del **Anillo 2**.

```mermaid
flowchart LR
  subgraph R3["Anillo 3 · Superficies de Usuario"]
    DT["apps/desktop<br/>Shell nativo Tauri v2 (Rust)<br/>Menús OS · Lifecycle · Diálogos"]
    UI["@gaolda/app-ui<br/>React 19 + Vite<br/>Dual-Mode · Right Rail · Settings"]
    TH["@gaolda/theia-ide<br/>Eclipse Theia 1.77 + Open VSX<br/>Extensión gaolda-fim"]
    CLI["@gaolda/cli<br/>CLI Headless gaolda<br/>Salida humana y --json"]
  end

  subgraph R2["Anillo 2 · Contratos Congelados"]
    CT["@gaolda/contracts<br/>Esquemas Zod estrictos<br/>JSON-RPC 2.0 + Eventos WebSocket<br/>92 métodos tipados por projectId"]
  end

  subgraph R1["Anillo 1 · Motor Local Persistente"]
    DM["@gaolda/daemon<br/>HTTP/WS 127.0.0.1 · Bearer 256-bit<br/>SQLite WAL (4 migraciones)<br/>Hardware Profiler · Onboarding"]
    MH["@gaolda/model-hub<br/>GGUF · llama-server · HF · USB<br/>Ollama/LM Studio · Keychain · Router"]
    OR["@gaolda/orchestrator<br/>Git Worktrees · 5 CLIs · Bus<br/>Dual Spec Graph · Browser CDP<br/>Trust Grant · MCP · Skills"]
    CL["@gaolda/cursor-layer<br/>Tab FIM · Cmd+K · Composer<br/>Context Resolver · VSIX Offline"]
    AH["@gaolda/agent-harness<br/>Runtime embebido de agentes<br/>Parche limpio sin dev-context"]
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

### Superficie de Protocolo (92 métodos JSON-RPC 2.0)

Todos los contratos viven validados en [`packages/contracts/src/rpc.ts`](packages/contracts/src/rpc.ts) y soportan streaming en tiempo real sobre WebSocket (`/ws` autenticado vía `Sec-WebSocket-Protocol`):

| Namespace | Métodos | Propósito |
|---|---|---|
| `daemon.*` | `status`, `shutdown` | Salud del motor local y apagado ordenado de todos los procesos hijos |
| `hardware.*` | `snapshot`, `setProfile` | Detección de RAM/CPU y perfiles `eco` / `balanced` / `performance` |
| `settings.*` | `get`, `set` | Idioma, tema, modo de inicio, modo offline, onboarding y último proyecto activo |
| `editorSettings.*` | `get`, `set` | Preferencias reales estilo VS Code sincronizadas con Theia (`settings.json`) |
| `projects.*` | `list`, `register`, `remove`, `listFiles` | Registro multi-repo e indexación rápida de archivos para `⌘K` |
| `ide.*` | `status`, `ensure`, `hibernate` | Hidratación perezosa, retargeting de workspace e hibernación del editor |
| `agent.*` | `status`, `ensure`, `hibernate`, `clearSessions` | Ciclo de vida del runtime de agentes embebido y limpieza de chats |
| `models.*` | `catalog`, `list`, `searchHf`, `download`, `cancelDownload`, `importLocal`, `estimateRam`, `load`, `unload`, `remove`, `activeStatus`, `runtimeStatus`, `runtimeCatalog`, `installRuntime`, `importRuntime` | Ciclo completo de modelos locales GGUF y runtime `llama-server` |
| `providers.*` | `discover`, `list`, `save`, `deleteKey`, `test` | Descubrimiento Ollama/LM Studio y proveedores Cloud con Keychain |
| `router.*` | `getConfig`, `setConfig`, `estimateTurnTokens` | Configuración del Hybrid Router y Prompt Caching |
| `cursor.*` | `fim`, `inlineEdit`, `applyInlineEdit`, `composer`, `applyComposerChange`, `resolveContext` | Autocompletado FIM, edición `⌘K` y Composer `⌘I` |
| `worktrees.*` | `list`, `create`, `diff`, `runTests`, `promoteToIde`, `merge`, `discard` | Orquestación Git multi-repo en worktrees aislados |
| `clis.*` & `bus.*` | `discover`, `start`, `sessions`, `logs`, `sendInput`, `resize`, `stop` · `publish`, `list` | Adaptador declarativo de 5 CLIs y bus inter-agente `.gaolda/bus/` |
| `specs.*` | `load`, `create`, `updateNode`, `setMode`, `dispatchReady` | Dual Spec Graph (Navegador + DAG topológico ejecutable) |
| `browser.*` | `discover`, `status`, `detectPorts`, `launch`, `navigate`, `screenshot`, `domSnapshot`, `console`, `network`, `stop` | Browser Preview On-Demand sobre CDP loopback |
| `trust.*`, `mcp.*`, `skills.*`, `extensions.*` | `grant/revoke/status` · `list/save/remove/listTools/importConfigs` · `list` · `listVsix/installVsix/removeVsix` | Confianza de repositorio, servidores MCP, skills locales y `.vsix` offline |
| `onboarding.*` | `discover`, `import` | Detección e importación desde Antigravity, VS Code, Cursor y Windsurf |

### Persistencia SQLite (Modo WAL + 4 Migraciones Versionadas)

`gaolda-daemon` almacena su estado en `~/.gaolda/gaolda.db` usando `better-sqlite3` en modo **WAL** con migraciones transaccionales idempotentes (`packages/daemon/src/db.ts`):

1. `001_initial_projects_and_settings` — Registro de proyectos, preferencias de UI y ajustes de editor.
2. `002_model_hub` — Modelos locales GGUF, proveedores Cloud, configuración del Hybrid Router y estado de descargas.
3. `003_milestone3_trust_worktrees_mcp_clis_vsix` — Trust Grants, worktrees activos, servidores MCP, sesiones de CLIs y registro `.vsix`.
4. `004_milestone4_spec_graph_and_browser` — Metadatos de Spec Graph, modo por repositorio y estado persistido de Browser Preview.

---

## Seguridad, Privacidad y Modo Offline

| Garantía | Implementación verificable |
|---|---|
| **Aislamiento estrictamente local** | El daemon escucha únicamente en `127.0.0.1` (puerto efímero) y rechaza cualquier host que no sea loopback (`validate_loopback_host`). |
| **Autenticación por sesión** | Token Bearer aleatorio de **256 bits** escrito en `~/.gaolda/run/daemon.json` con permisos estrictos `0600` (solo el usuario propietario). |
| **Secretos fuera de texto plano** | Las API keys de proveedores Cloud se guardan vía Keychain nativo del SO (`keychain-store.ts`), nunca se devuelven por RPC ni aparecen en respuestas de UI/logs. |
| **Modo Offline Fail-Closed** | Bloquea descargas de Hugging Face, llamadas a proveedores Cloud, URLs MCP remotas, navegación CDP a hosts externos y purga llaves cloud de subprocesos CLI. |
| **Trust Grant obligatorio** | MCPs de proyecto y overrides de `.gaolda/harnesses/*.json` no se ejecutan ni se leen mientras el repositorio no esté explícitamente aprobado. |
| **Cero Telemetría (Auditado en CI)** | `pnpm audit:telemetry` escanea el código fuente y falla el pipeline si detecta cualquier SDK o endpoint de telemetría. |
| **Higiene de licencias (Auditado en CI)** | `pnpm audit:licenses` valida el árbol completo de dependencias restringiéndolo a licencias permisivas / weak-copyleft (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `EPL-2.0`). |

---

## Presupuestos de RAM, Hardware Profiler y Ciclo de Vida Nativo

El Hardware Profiler detecta automáticamente la memoria del sistema y aplica techos estrictos de RAM y concurrencia:

| Perfil | Equipo objetivo | Presupuesto Modo Agentes | Presupuesto Modo IDE | Workers DAG máx. |
|---|---|---|---|---|
| **Eco** | 8 GB RAM | 150 MiB objetivo · **200 MiB máx.** | 420 MiB objetivo · **600 MiB máx.** | `1` |
| **Balanced** | 16 GB RAM | 220 MiB objetivo · **320 MiB máx.** | 650 MiB objetivo · **900 MiB máx.** | `2` |
| **Performance** | 32+ GB RAM | 320 MiB objetivo · **480 MiB máx.** | 1024 MiB objetivo · **1536 MiB máx.** | `4` |

### Ciclo de vida limpio en escritorio (`apps/desktop/src-tauri`)
- **Hidratación perezosa**: Si abres Gaolda sin carpeta o en Modo Agentes, el backend del editor Theia **no se inicia** (`0 MB` de editor).
- **Hibernación bajo demanda**: Puedes hibernar el editor (`ide.hibernate`) o el motor de agentes (`agent.hibernate`) en cualquier momento y despertarlos en 1 clic.
- **Cierre nativo en macOS (estilo Antigravity)**:
  - Pulsar el botón rojo **`×`** oculta la ventana en el Dock manteniendo `gaolda-daemon` caliente para reabrir al instante al hacer clic en el ícono del Dock.
  - Pulsar **`⌘Q`** o **Dock → Salir** ejecuta `daemon.shutdown` autenticado, deteniendo daemon, editor, agentes, browser CDP y `llama-server` (**0 procesos huérfanos, 0 MB de RAM**).
- **Cierre nativo en Linux y Windows**: Al cerrar la aplicación se dispara `RunEvent::Exit` → `daemon.shutdown` limpiando todos los subprocesos.

---

## Atajos de teclado

| Atajo (macOS) | Atajo (Windows / Linux) | Acción |
|---|---|---|
| `⌘E` | `Ctrl+E` | Alternar entre **Modo IDE** y **Modo Agentes** |
| `⌘L` | `Ctrl+L` | Mostrar u ocultar el panel lateral derecho (Agentes / Preview / Specs / Worktrees) |
| `⌘K` | `Ctrl+K` | Abrir **Edición rápida (Inline Edit)** |
| `⌘I` | `Ctrl+I` | Abrir **Composer** multi-archivo |
| `⌘B` | `Ctrl+B` | Alternar barra lateral / Modo enfoque |
| `⌘,` | `Ctrl+,` | Abrir o cerrar **Ajustes unificados** |
| `⌘O` | `Ctrl+O` | Abrir carpeta / registrar repositorio |
| `⌘P` | `Ctrl+P` | Búsqueda rápida de archivos (dentro del editor) |
| `⇧⌘F` | `Ctrl+Shift+F` | Búsqueda global en el workspace (dentro del editor) |
| `⌘Q` | `Alt+F4` / `Ctrl+Q` | Salir completamente y apagar `gaolda-daemon` |

---

## Inicio rápido y desarrollo local

### Requisitos previos
- **Node.js 22+ / 24 LTS** (runtime único para daemon, CLI y backend de Theia)
- **pnpm 10+** (`corepack enable`)
- **Rust (`rustup` / `cargo`)** — requerido únicamente para compilar o ejecutar `apps/desktop` (Tauri v2)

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

### Compilar la app nativa local en macOS (`.app`)

```bash
pnpm build
pnpm --filter @gaolda/desktop exec tauri build --bundles app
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

La CLI `@gaolda/cli` habla con el mismo `gaolda-daemon` que la interfaz gráfica y soporta `--json` en cada comando para integración con scripts, CI o agentes externos:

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
<summary><strong>Worktrees, 5 CLIs, Trust Grant, MCP, Skills y VSIX</strong></summary>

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
  - Empaqueta un binario autocontenido de **Node.js 24** (`gaolda-node`) validando en macOS con `otool -L` que **no** sea un stub enlazado dinámicamente a `@rpath/libnode.*.dylib` (evitando `SIGABRT` en máquinas limpias).
  - Despliega dependencias de producción del daemon mediante `pnpm --filter @gaolda/daemon deploy --prod --legacy` junto con los bundles compilados de `theia-ide` y `app-ui`.
- **Artefactos generados por plataforma**:
  - **macOS (Apple Silicon / Intel)**: `.dmg` y `.app`
  - **Linux (`x86_64`)**: `.AppImage` y `.deb`
  - **Windows (`x86_64`)**: `.msi` y `.exe` (NSIS)

```bash
# Verificar el staging standalone sin construir instaladores
pnpm run release:stage -- --check
```

> **Notas de primera apertura en builds preview sin firma comercial:**
> - **macOS**: Clic derecho → **Abrir**, o ejecutar `xattr -cr "/Applications/Gaolda IDE.app"`.
> - **Linux**: `chmod +x Gaolda-IDE*.AppImage && ./Gaolda-IDE*.AppImage` (o `sudo apt install ./gaolda-ide*.deb`).
> - **Windows**: En SmartScreen hacer clic en **Más información → Ejecutar de todas formas**.

---

## Calidad, Pruebas, Benchmarks y Suite de Estrés de 8 GB

El repositorio cuenta con **30 suites automatizadas en TypeScript/Node + 13 pruebas unitarias en Rust/Tauri**, ejecutadas en paralelo en **macOS, Linux y Windows** en cada push a `main` ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)):

```bash
# Auditorías obligatorias de gobernanza
pnpm audit:telemetry     # Verifica 0 violaciones de telemetría
pnpm audit:licenses      # Verifica cumplimiento estricto de licencias

# Calidad de código y tipado
pnpm lint                # Biome (formato, lint y accesibilidad WCAG)
pnpm typecheck           # TypeScript strict en los 9 paquetes

# Pruebas completas (JS/TS + Rust/Tauri)
pnpm test                # Scripts + Vitest en todo el monorepo
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml

# Benchmarks y validación offline para equipos de 8 GB RAM
pnpm bench:ram           # Mide consumo RSS real del daemon y superficies
pnpm stress:8gb          # Suite de estrés offline 8 GB (9/9 checks, ~109 MiB RSS)
```

---

## Mapa del Monorepo

```text
Gaolda-IDE/
├── apps/
│   └── desktop/                  # Shell nativo Tauri v2 (Rust): menús OS, lifecycle, RPC TCP loopback
├── packages/
│   ├── agent-harness/            # Runtime embebido de agentes con parche limpio Gaolda
│   ├── app-ui/                   # Interfaz Dual-Mode React 19 + Vite (Right Tool Rail, ES/EN, Dark/Light)
│   ├── cli/                      # CLI headless `gaolda` con salida humana y `--json`
│   ├── contracts/                # Contratos Zod congelados y protocolo de 92 métodos JSON-RPC 2.0
│   ├── cursor-layer/             # Motor Tab FIM, Cmd+K inline edit, Composer, Context Resolver y VSIX offline
│   ├── daemon/                   # `gaolda-daemon`: HTTP/WS 127.0.0.1, Bearer 256-bit, SQLite WAL, Onboarding
│   ├── model-hub/                # Catálogo GGUF, HF, SHA-256, USB, llama-server, Ollama/LM Studio, Keychain, Router
│   ├── orchestrator/             # Git Worktrees, 5 CLIs, Bus inter-agente, Dual Spec Graph, Browser CDP, Trust, MCP, Skills
│   └── theia-ide/                # Editor Eclipse Theia 1.77 (19 módulos) + extensión nativa `gaolda-fim`
├── scripts/                      # Auditorías (telemetría/licencias), bench RAM, stress 8 GB, staging standalone
├── assets/brand/                 # Identidad visual "Cámara Abierta" (banner, marks, lockups, favicons)
├── docs/                         # Especificaciones de arquitectura, identidad de marca, planes M1–M5 y QA
└── .github/workflows/            # CI 3-OS (`ci.yml`) y empaquetado standalone multi-OS (`release.yml`)
```

---

## Estado del Proyecto y Roadmap Cumplido

- [x] **Milestone 0 & 1 — Fundación Dual-Mode**: Daemon loopback autenticado, SQLite WAL, CLI headless, Hardware Profiler, shell Tauri v2 + React, Eclipse Theia con hidratación perezosa e hibernación, auditorías de telemetría y licencias.
- [x] **Milestone 2 — Model Hub & Hybrid Router**: Catálogo GGUF con semáforo de RAM, búsqueda/descarga Hugging Face + SHA-256, importación USB offline, controlador `llama-server`, descubrimiento Ollama/LM Studio, Keychain del SO y Hybrid Router con Prompt Caching.
- [x] **Milestone 3 — Cursor Layer, Worktrees & 5 CLIs**: Tab FIM, `⌘K` / `⌘I`, Multi-Repo Git Worktrees con promoción al IDE, adaptador declarativo de 5 CLIs + bus `.gaolda/bus/`, Repository Trust Grant, MCP Manager, Skills y `.vsix` offline.
- [x] **Milestone 4 — Dual Spec Graph, Browser Preview & Standalone Release**: Specs bidireccionales `.gaolda/specs/*.md` con DAG Kahn/DFS, Browser Preview CDP On-Demand, suite de estrés offline 8 GB (`stress:8gb`) y staging standalone multi-OS.
- [x] **Milestone 5 — Daily-Driver Polish, UX Zero-Clutter & CI 3-OS Verde**: 19 módulos Theia 1.77, plugin `gaolda-fim` integrado, wizard de primera apertura + importador multi-IDE, Right Tool Rail (`38 px`), Browser Preview interactivo en vivo, Spec Graph progresivo, ciclo de vida nativo macOS (`×` al Dock / `⌘Q` apagado limpio) y CI verde en macOS, Linux y Windows.

---

## Documentación Técnica

- **Especificación de Arquitectura**: [`docs/superpowers/specs/gaolda-ide-architecture-design.md`](docs/superpowers/specs/gaolda-ide-architecture-design.md)
- **Manual de Identidad Visual (v3.0 — *Cámara Abierta*)**: [`docs/superpowers/specs/gaolda-brand-identity.md`](docs/superpowers/specs/gaolda-brand-identity.md)
- **Plan 01 — Fundación & Modo Dual**: [`docs/superpowers/plans/gaolda-ide-plan-01-foundation.md`](docs/superpowers/plans/gaolda-ide-plan-01-foundation.md)
- **Plan 02 — Model Hub & Hybrid Router**: [`docs/superpowers/plans/gaolda-ide-plan-02-model-hub.md`](docs/superpowers/plans/gaolda-ide-plan-02-model-hub.md)
- **Plan 03 — Cursor Layer, Worktrees & 5 CLIs**: [`docs/superpowers/plans/gaolda-ide-plan-03-cursor-worktrees-clis.md`](docs/superpowers/plans/gaolda-ide-plan-03-cursor-worktrees-clis.md)
- **Plan 04 — Dual Spec Graph, Browser Preview & Release**: [`docs/superpowers/plans/gaolda-ide-plan-04-spec-graph-browser-release.md`](docs/superpowers/plans/gaolda-ide-plan-04-spec-graph-browser-release.md)
- **Plan 05 — Pulido Daily-Driver, UX Zero-Clutter & CI 3-OS**: [`docs/superpowers/plans/gaolda-ide-plan-05-daily-driver-polish.md`](docs/superpowers/plans/gaolda-ide-plan-05-daily-driver-polish.md)
- **Checklist QA Multi-OS**: [`docs/qa/milestone-1-cross-os-checklist.md`](docs/qa/milestone-1-cross-os-checklist.md)

---

## Licencia

Doble licencia bajo **[MIT](LICENSE-MIT)** o **[Apache-2.0](LICENSE-APACHE)**, a tu elección. Todas las dependencias de terceros están estrictamente limitadas a licencias permisivas y weak-copyleft (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `EPL-2.0`) y verificadas automáticamente en CI.
