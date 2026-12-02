# Gaolda IDE — Documento de Diseño Arquitectónico (v1.1 · Implementado M1–M5)

> **Producto:** **Gaolda IDE** (`gaolda` CLI)  
> **Identidad Oficial:** *Cámara Abierta* (Paleta *Esmeralda → Teal Oceánico*) — ver [gaolda-brand-identity.md](./gaolda-brand-identity.md)  
> **Equipo:** 3 ingenieros (1 macOS, 1 Linux, 1 Windows — QA nativo y CI en las 3 plataformas)  
> **Estado:** Hitos 1, 2, 3, 4 y 5 implementados y verificados en `main` (CI verde en macOS, Linux y Windows)  
> **Licencia del proyecto:** MIT o Apache-2.0 *(100% compatible con EPL-2.0 / MIT / Apache-2.0; cero código copiado de repos AGPL/GPL/SUL)*

---

## 1. Intención y el "Por Qué"

**Gaolda IDE** resuelve la fragmentación actual del desarrollo asistido por IA unificando en una sola aplicación multiplataforma de bajo consumo lo que hoy obliga a abrir 4 herramientas separadas:
1. Un **IDE completo con extensiones reales de VS Code (Open VSX)**, LSP, DAP, Git y terminal.
2. **Edición asistida diaria estilo Cursor** (`Tab FIM`, `Inline Edit Cmd/Ctrl+K`, Composer con `@context`).
3. Un **Local Model Hub estilo LM Studio** para buscar, evaluar en hardware, descargar y correr modelos GGUF 100% offline.
4. Un **Centro de Control Multi-Agente estilo Antigravity** capaz de dirigir flotas en `git worktrees` sobre múltiples repositorios mezclando modelos locales, APIs cloud y CLIs externos (`Claude Code`, `OpenCode`, `Codex`, `Pi`, `Gemini CLI`).

### Metas (Goals)
- **Alcance completo ("todo o nada") para la Feria:** Los 4 subsistemas centrales (IDE + Open VSX, Local Model Hub, Edición Cursor + Multi-Agentes con todos los CLIs, y Modo App + Spec Graph dual + Browser Preview) deben compilar, correr en vivo y funcionar de punta a punta sin botones muertos ni stubs.
- **Optimizado para hardware modesto (equipos de 8 GB RAM):** Arquitectura *Resource-Aware* con perfiles automáticos (`Eco`, `Balanced`, `Performance`), *Lazy IDE Boot*, hibernación de Extension Host y offloading a Ollama en LAN.
- **Resiliencia 100% offline en la Feria:** Una vez pre-cargados el runtime local, los modelos GGUF y las extensiones (o importados desde USB), todo el flujo crítico (IDE, extensiones, Tab FIM, `Cmd+K`, multi-agentes locales y Spec Graph) funciona sin Wi-Fi.
- **Privacidad auditable:** Local-first por defecto, cero cuentas obligatorias, secretos en el Keychain del SO y chequeo anti-telemetría en CI.

### No-Metas explícitas de v1 (Diferidas a extensiones / fases posteriores)
- Desarrollo embebido/IoT (`PlatformIO`), grabador E2E tipo `Selenium IDE`, canvas visual tipo Figma (`Onlook`), apps móviles nativas (iOS/Android) y cloud multi-tenant (tipo Gitpod/Ona). *(La arquitectura de 3 anillos deja el contrato abierto para sumar cualquiera de ellos sin reescribir el núcleo).*

### Anti-Metas (Criterios de Fracaso)
1. **Vaporware:** Cualquier pantalla o acción visible que no ejecute trabajo real sobre Git, modelos o extensiones.
2. **Congelamiento u OOM en laptops de 8 GB RAM:** Superar los techos propios de RAM de Gaolda o permitir cargas locales sin control que tumben el sistema operativo.
3. **Caída en vivo si falla el Wi-Fi de la Feria.**
4. **Atraparse manteniendo un fork de `microsoft/vscode`.**

---

## 2. Enfoques Evaluados y Decisión Arquitectónica

| Enfoque | Resumen | Trade-offs | Decisión |
|---|---|---|---|
| **1A (Elegido):** `Eclipse Theia` (`@theia/browser` + `@theia/ai-*`) dentro de **`Tauri v2`** + Daemon persistente (`Node.js` + core Rust N-API) | Compone paquetes oficiales de Theia + Open VSX en el WebView nativo del SO (sin empaquetar Chromium), acoplado por contrato tipado a un daemon persistente. | Instalador autocontenido ~70–95 MB (vs ~220+ MB Electron), ahorra 150–300 MB de RAM y habilita *Lazy IDE Boot* real. Riesgo acotado: diferencias de WebView2/WebKitGTK con extensiones `.vsix` que usen Webviews complejos. | **ELEGIDO**, protegido con **Spike Gate en Fase 0** y fallback granular a 1B. |
| **1B (Fallback):** Cascarón **Electron delgado con arranque perezoso (*Lazy Electron Shell*)** + Theia + mismo Daemon | Misma arquitectura de 3 anillos; puede activarse globalmente o **solo en el SO que falle** (ej. Electron en Linux si solo WebKitGTK falla, manteniendo Tauri en macOS y Windows). | Consistencia total Chromium; incrementa el instalador ~150 MB y la RAM base ~120–200 MB (techos ajustados a `≤ 240 MB` App / `≤ 550 MB` IDE). | **FALLBACK CONTROLADO** tras el Spike Gate. |
| **2 (Descartado):** Shell React/Electron + OpenVSCode/Theia en paralelo | Doble runtime Chromium/Node. | Duplica RAM (~1–1.6 GB) y fragmenta atajos/diffs. | **DESCARTADO** |
| **3 (Descartado):** Fork de `Code-OSS` (`VSCodium` / `microsoft/vscode`) | Modificación directa del core de VS Code. | Compilación pesada (16–32 GB RAM) y carga inviable de rebase para un equipo de 3 personas. | **DESCARTADO** |

### Exit Gate Técnico Obligatorio (Fase 0 — Máximo 1 Semana, Probado en los 3 SO del Equipo)
Antes de construir features de negocio sobre Tauri v2, los 3 integrantes validan simultáneamente en **macOS (WKWebView), Windows (WebView2) y Linux (WebKitGTK)**:
1. `@theia/browser` + editor Monaco a 60 fps con atajos nativos (`Cmd/Ctrl+S`, `Cmd/Ctrl+K`, `Cmd/Ctrl+P`, portapapeles).
2. Instalación y ejecución real de **5 extensiones `.vsix` de Open VSX**: TypeScript/ESLint, Python (LSP), tema visual, Git Graph/GitLens y **2 extensiones con VS Code Webviews complejos** (ej. Markdown Preview Enhanced / REST Client).
3. Terminal integrada (`node-pty` / ConPTY / xterm.js) con ANSI, resize y colores.
4. Bridge nativo Tauri IPC (menús de SO, diálogos de carpeta, drag-and-drop).
5. Benchmark de RAM propio de Gaolda (ver definición exacta en Sección 4.1).

**Regla determinista del Gate:**
- Si los criterios **1–3 fallan en algún SO** sin corrección limpia en ≤ 3 días → se activa el **Plan B (*Lazy Electron Shell*)** para ese SO (o para todos si falla en >1 SO), manteniendo intactos los Anillos 1 y 2 y toda la UI React.
- Si los criterios **1–3 pasan** pero se excede el criterio **5 (RAM)** → se perfila y optimiza Tauri/Theia (no se salta a Electron, ya que Electron no reduce el consumo de RAM frente a Tauri).

---

## 3. Arquitectura de los 3 Anillos Desacoplados

```mermaid
flowchart TB
    subgraph RING3["Anillo 3 · Clientes UI (apps/desktop · Tauri v2 [o Lazy Electron] + apps/cli · gaolda)"]
        TOP["Top Bar: [ IDE ] [ Agents ] [ Model Hub ] · Repo Switcher · Perfil Eco/Perf"]
        APP["Modo App · Agent Manager Multi-Repo (React ligero)<br/>Flotas Multi-Repo · Worktrees · Spec Graph (Mapa/DAG) · Artefactos"]
        HUB["Local Model Hub (React)<br/>Catálogo + HF GGUF · Semáforo RAM · Descargas SHA-256 · USB Import"]
        IDE["Modo IDE · Eclipse Theia (Lazy-Loaded)<br/>Monaco · Open VSX · LSP/DAP · Tab FIM · Inline Cmd+K · Worktree Switch"]
        BRW["Browser Preview On-Demand<br/>Playwright/CDP sobre Chrome/Edge del sistema · Consola/Red/DOM"]
        CLIAPP["gaolda CLI (Headless Client + Launcher)<br/>gaolda . · agents · models · dag · status"]
    end

    subgraph RING2["Anillo 2 · The Wire (packages/contracts)"]
        RPC["JSON-RPC 2.0 + WebSocket Stream (Project-Scoped)<br/>Unix Socket / Named Pipe o 127.0.0.1 + Token Bearer (0600)<br/>Hydrate-then-Stream · Trust Policy · Event Bus"]
    end

    subgraph RING1["Anillo 1 · gaolda-daemon Persistente (packages/daemon · Node.js único + Rust N-API)"]
        HW["Resource-Aware Engine<br/>Hardware Profiler · Colas Eco/Perf · Extension Hibernation"]
        ORCH["Multi-Repo Orchestrator & DAG State Machine<br/>Worktrees · Spec Graph DAG · Cross-Session Bus (.gaolda/bus)"]
        NAT["Plano A · Agentes Nativos (oh-my-pi / pi-natives MIT)<br/>AST / Grep / Diff / VFS Rust · MCP · SKILL.md · @context"]
        EXT["Plano B · Adaptador Universal de CLIs (2 Capas)<br/>ACP/JSON-Stream + PTY/ConPTY · Claude · OpenCode · Codex · Pi · Gemini"]
        LLM["Hybrid Model Router<br/>llama-server (MIT, on-demand) · Ollama/LM Studio (Local/LAN) · APIs Cloud"]
        DB["Persistencia Local-First<br/>SQLite (projectId-scoped) + Archivos planos (.gaolda/specs, skills)"]
    end

    APP <--> RPC
    HUB <--> RPC
    IDE <--> RPC
    BRW <--> RPC
    CLIAPP <--> RPC
    RPC <--> HW
    RPC <--> ORCH
    ORCH --> NAT
    ORCH --> EXT
    NAT --> LLM
    HW -.->|"Regula concurrencia, LSP y auto-unload"| ORCH
    HW -.->|"Regula slots locales y KV cache"| LLM
    ORCH --> DB
```

### Decisiones de Empaquetado y Runtime Único *(Propuesta del Arquitecto)*
- **Un solo runtime JS embebido (`Node.js` privado):** Dado que el Extension Host de Eclipse Theia requiere obligatoriamente Node.js, `gaolda-daemon` corre sobre el **mismo binario privado de Node.js** empaquetado como sidecar de Tauri (evitando duplicar Node + Bun y dos ecosistemas de ABIs nativos). Las capacidades de alto rendimiento en Rust (`AST / ripgrep / diff / VFS`) se consumen mediante bindings **N-API** (`@oh-my-pi/pi-natives` o crates N-API compatibles con Node).
- **Tamaño realista del instalador:** Autocontenido en **~70–95 MB** (incluye Tauri v2 + Node.js privado + Theia compuesto + UI React + assets Gaolda); `llama-server` (~30–80 MB según GPU) se descarga bajo demanda al activar el Model Hub o se importa desde carpeta/USB.
- **Modelo Offline (*Warm-Cache Offline* + Side-Loader USB):** El usuario/equipo prepara el entorno en línea (o carga un paquete local `.gguf` + `llama-server` + `.vsix` desde USB), y a partir de ahí **el 100% de la operación es offline sin degradación**.

---

## 4. Diseño Detallado de Subsistemas

### 4.1. Resource-Aware Engine y Cuotas Reales de Memoria
Al iniciar `gaolda-daemon`, el **Hardware Profiler** detecta RAM total/libre, CPU y acelerador GPU (Metal, CUDA, Vulkan o CPU AVX2/NEON) y selecciona automáticamente un perfil:

| Perfil | Condición | Cuota RAM Gaolda* (Modo App / Modo IDE) | Inferencia Local | Concurrencia Agentes | Extension Host / LSP |
|---|---|---|---|---|---|
| **Eco** | ≤ 8 GB RAM o sin GPU dedicada | **≤ 150 MB** / **≤ 420 MB** *(techo duro 200/600; Plan B Electron: 240/550)* | **1 slot local** (cola FIFO); recomienda `1.5B–4B Q4_K_M`; auto-descarga de RAM tras `N` min inactivo | 1 local + hasta 3 cloud/CLI en paralelo | **Lazy Boot** (hiberna al pasar a Modo App); solo **1 worktree caliente** con LSP |
| **Balanced** | 16 GB RAM | ≤ 180 MB / ≤ 550 MB | `7B–8B Q4` + FIM `1.5B` (o swap rápido) | Hasta 4–6 paralelos | Hibernación opcional tras 10 min |
| **Performance** | ≥ 32 GB RAM / GPU ≥ 12 GB VRAM | ≤ 220 MB / ≤ 750 MB | `14B–32B` + FIM residente simultáneo | Hasta 8+ paralelos | Residente + Browser Preview persistente |

*\*Definición exacta de medición de RAM (decisión del arquitecto):* Las cuotas miden la suma RSS de **los procesos propios de Gaolda** (shell Tauri/Electron + `gaolda-daemon` + backend Theia + Extension Host en reposo). **Excluyen** pesos GGUF cargados en `llama-server` (controlados por el semáforo de memoria del Model Hub) y LSPs pesados instalados por el usuario (`rust-analyzer`, `pyright`, etc.), los cuales se acotan manteniendo **un solo worktree caliente** con LSP activo.

### 4.2. Modelo de Workspaces Multi-Repo y Conmutación de Worktrees en Modo IDE
*(Confirmado por el equipo: ambos comportamientos activos en v1).*
1. **Orquestación Multi-Repo en una sola ventana:** Todas las entidades del Anillo 2 (`Session`, `Worktree`, `SpecNode`, `TrustGrant`, `McpConfig`) llevan clave `projectId`. En **Modo App**, la barra lateral agrupa flotas activas de múltiples repositorios simultáneamente.
2. **Worktree-a-IDE sin fricción:** Cada tarjeta de agente en un `git worktree` (`.gaolda/worktrees/<task-id>`, excluido vía `.git/info/exclude`) ofrece dos flujos:
   - **Revisión ligera en Modo App:** ver diff consolidado, comentar líneas para re-instruir al agente, correr tests y hacer *Merge / Squash / PR (`gh`) / Descartar* sin despertar Theia.
   - **Abrir en Modo IDE ("Promover a Worktree Caliente"):** el usuario puede abrir cualquier worktree de un agente directamente dentro de **Modo IDE** como workspace activo con LSP/DAP/Monaco completos (re-apuntando el workspace de Theia al path del worktree y mostrando un indicador visible del branch/worktree activo en la Top Bar).
3. **Agentes en Background sin LSP duplicados *(decisión del arquitecto)*:** Mientras un worktree corre en segundo plano, sus agentes nativos utilizan el core Rust compartido (`AST / grep / diff` + ejecución de tests en terminal) sin levantar LSPs duplicados, protegiendo la RAM de equipos de 8 GB.

### 4.3. Ciclo de Vida del Daemon Persistente y CLI `gaolda`
*(Confirmado por el equipo: servicio persistente en segundo plano).*
- **Supervisión persistente:** `gaolda-daemon` corre como proceso de usuario desacoplado de la ventana GUI. Cerrar la ventana de Gaolda IDE **NO mata** los worktrees en ejecución ni las descargas activas; la ventana simplemente se desconecta del WebSocket y al reabrirse re-hidrata el estado vivo (*Hydrate-then-Stream*).
- **Auto-ahorro en reposo:** Si no hay ventanas conectadas ni agentes ejecutándose durante el periodo configurado en perfil Eco (ej. 10 min), el daemon descarga automáticamente los pesos de `llama-server` de RAM manteniendo el servicio ligero (< 45 MB) listo para responder.
- **Descubrimiento y autenticación segura:** Al iniciar, el daemon escribe `~/.gaolda/run/daemon.json` con permisos estrictos **`0600`** (ACL de usuario en Windows) conteniendo PID, endpoint (`Unix Domain Socket` en macOS/Linux; `Named Pipe` o `127.0.0.1:<puerto-efímero>` en Windows) y token Bearer aleatorio de 256 bits.
- **CLI `gaolda` completo:** Funciona como lanzador (`gaolda .`, `gaolda --mode=app`) **y** cliente headless sobre el mismo Anillo 2 (`gaolda status`, `gaolda agents list|logs|stop`, `gaolda models list|pull|load|unload`, `gaolda dag run|status`, `gaolda daemon stop`).

### 4.4. Local Model Hub (Estilo LM Studio Integrado)
- **Sidecar `llama-server` (`llama.cpp`, MIT):** Descargado bajo demanda en `~/.gaolda/runtimes/` según SO + GPU (Metal / CUDA / Vulkan / CPU) con verificación **SHA-256** (más botón *"Importar binario/GGUF local"* para preparación offline vía USB). Expone `/v1/chat/completions` y `/infill` (FIM).
- **Catálogo curado + búsqueda Hugging Face (GGUF):** Filtra cuantizaciones (`Q4_K_M`, `Q5_K_M`, `Q8_0`) y calcula antes de descargar:
  $$\text{RAM}_{\text{est}} \approx \text{TamañoGGUF} \times 1.15 + \text{KV\_Cache}(\text{ctx})$$
  - **Verde:** $\le 55\%$ de RAM libre · **Amarillo:** $55\text{–}75\%$ (sugiere `ctx ≤ 8k`) · **Rojo:** $> 75\%$ (requiere confirmación explícita o nodo Ollama en LAN).
- **Telemetría y Ecosistema:** Carga/descarga en 1 clic, `tok/s`, RAM ocupada y autodetección de **Ollama (`:11434`)** y **LM Studio (`:1234`)** locales o en red LAN.

### 4.5. Capa de Edición Cursor + Compatibilidad VS Code
- **Tab Autocomplete (FIM / Next-Edit Prediction):** Debounce `150–250 ms` + `AbortController`, enrutable independientemente (modelo local `1.5B–3B` `/infill` o API rápida).
- **Inline Edit (`Cmd/Ctrl + K`):** Selección → instrucción → diff inline rojo/verde con *Aceptar / Rechazar / Iterar* por bloque.
- **Composer con `@context`:** `@file`, `@folder`, `@symbol`, `@git`, `@terminal`, `@docs`, `@web` acelerados por búsqueda/AST en Rust (embeddings locales opcionales solo en Balanced/Performance).
- **Extensiones `.vsix` (Open VSX):** Registro Open VSX + instalación local desde archivo `.vsix` (para modo offline).

### 4.6. Orquestador Multi-Agente, Todos los CLIs y Spec Graph Dual
- **Plano A — Agentes Nativos (`oh-my-pi` / `pi-agent-core` MIT):** Multi-modelo por rol (ej. Planificador cloud + Implementador local + Verificador), herramientas nativas con aprobación, MCP (stdio + HTTP/SSE + importador de configs de Claude/Cursor/VS Code) y `SKILL.md` portables.
- **Plano B — Adaptador Universal para TODOS los CLIs Externos:**
  Para soportar **`Claude Code`, `OpenCode`, `Codex`, `Pi` y `Gemini CLI`** (y cualquier CLI futuro) con un equipo de 3 personas sin mantener 5 motores separados, se implementa una **arquitectura declarativa de 2 capas**:
  1. **Capa de Protocolo Estructurado (ACP / JSON-stream):** Los perfiles declarativos (`.gaolda/harnesses/*.json`) mapean flags de salida estructurada y `--resume` para los CLIs compatibles, mostrando **Turn Cards limpias + pestaña de log crudo en vivo**.
  2. **Capa PTY Universal (`node-pty` / ConPTY):** Garantiza ejecución interactiva cruda 100% fiel para cualquiera de los 5 CLIs (y cambio a terminal interactiva en vivo).
  - *Frontera de seguridad y coordinación (decisión del arquitecto):* El **Trust Grant** de Gaolda gobierna agentes nativos, MCPs y skills propios; los CLIs externos conservan su modelo nativo de permisos dentro del worktree asignado y coordinan resultados/mensajes con agentes nativos a través de un buzón compartido en disco (`.gaolda/bus/`).
- **Spec Graph Dual (Navegador Visual + Motor DAG Ejecutable):**
  *(Confirmado por el equipo: ambos modos seleccionables sobre la misma fuente de verdad).*
  - **Fuente única en Markdown (`.gaolda/specs/*.md`):** Cada archivo de especificación/tarea usa frontmatter YAML (`id`, `title`, `depends_on: [...]`, `status`, `mode`, `agent_profile`, `worktree`).
  - **Modo Navegador (Visual Explorer):** Renderiza el grafo de dependencias, estado de cada nodo y permite dar clic para abrir la spec, la sesión del agente o su diff.
  - **Modo DAG Ejecutable (Auto-Orchestration):** Un switch por plan activa la máquina de estados topológica en `gaolda-daemon`: valida ausencia de ciclos, bloquea nodos con dependencias sin aprobar, despacha automáticamente workers en worktrees al desbloquearse una dependencia (respetando la cola del perfil Eco/Balanced/Performance) y escribe los cambios de estado/aristas hechos en la UI de vuelta al frontmatter Markdown.
- **Browser Preview On-Demand *(decisión del arquitecto)*:**
  - En Tauri v2, Playwright/CDP se conecta al **Chrome / Edge / Brave / Chromium ya instalado en el SO** (con descarga on-demand solo si no hay ninguno), evitando añadir ~250 MB al instalador y manteniendo **0 MB de RAM en reposo**. Auto-detecta puertos `localhost:*` en terminal y expone consola, red, DOM y screencast/ventana adjunta al agente. *(En Plan B Electron aprovecha el Chromium integrado).*

---

## 5. Seguridad, Privacidad y Licencia

1. **Daemon local autenticado:** Socket/Pipe o `127.0.0.1` + token Bearer de 256 bits en archivo `0600`. Cero puertos DevTools abiertos sin autenticación.
2. **Repository Trust Grant:** Ningún repo recién abierto puede activar MCPs, hooks ni scripts de `SKILL.md` sin aprobación explícita (re-validada si cambia el hash).
3. **Secretos en Keychain del SO:** API keys en macOS Keychain, Windows Credential Manager y Linux Secret Service.
4. **Cero telemetría verificada en CI:** `scripts/audit-telemetry` falla el build si entra algún SDK de analítica.
5. **Higiene de licencias:** Solo dependencias **MIT / Apache-2.0 / EPL-2.0** (`eclipse-theia/theia`, `tauri`, `oh-my-pi`, `llama.cpp`). **0 líneas copiadas** de `oh-my-openagent` (SUL-1.0), `stagewise`/`icode`/`gitpod` (AGPL-3.0) o `zed` (GPL-3.0).

---

## 6. Operación del Equipo (1 Builder Principal + 2 QA Cross-OS) y Ruta de Hitos

> [!IMPORTANT]
> **Chequeo honesto de alcance y calendario:** Con **Jesús como desarrollador principal (macOS + Antigravity)** y **2 compañeros dedicados a pruebas en Linux y Windows, empaquetado, documentación y demo**, el proyecto se ejecuta en **rebanadas verticales secuenciales** (en vez de ramas paralelas que choquen) con **checkpoints de QA Cross-OS obligatorios** al cierre de cada hito. Al iniciar el cronograma, confirmaremos el **mes exacto del día 7** para calibrar el ritmo de entregas.

| Rol (SO) | Responsabilidad Principal | Checkpoint por Hito |
|---|---|---|
| **Builder Principal — Jesús (macOS)** | Arquitectura, código completo de Anillos 1, 2 y 3, pruebas automatizadas locales, build macOS (`.dmg`) y corrección de bugs reportados | Entrega release candidate + checklist ejecutable al cierre de cada hito |
| **QA & Validación — Compañero 2 (Linux)** | Pruebas de instalación, **Gate crítico WebKitGTK**, Vulkan/CPU en `llama-server`, pruebas de estrés en hardware modesto y validación `.AppImage`/`.deb` | Ejecuta checklist Linux, registra métricas de RAM y abre bugs reproducibles |
| **QA & Validación — Compañero 3 (Windows)** | Pruebas en **WebView2**, ConPTY (`node-pty` + CLIs), CUDA/Vulkan/CPU, Named Pipes/Keychain, pruebas offline y validación `.msi`/`.exe` + apoyo de stand/feria | Ejecuta checklist Windows, registra métricas de RAM y valida simulacro offline |

### Secuencia de 5 Hitos Integrados (Completados)
1. **Hito 1 · Contrato + Spike Gate + Cimientos Duales ([Plan 01](../plans/gaolda-ide-plan-01-foundation.md)):** `packages/contracts` congelado; Tauri v2 + Theia + Open VSX en los 3 SO; `gaolda-daemon` persistente + CLI base + Tema oficial *Cámara Abierta* + Lazy Boot del Modo App/IDE desde el inicio.
2. **Hito 2 · Local Model Hub + Router Híbrido + Hardware Profiler ([Plan 02](../plans/gaolda-ide-plan-02-model-hub.md)):** `llama-server` on-demand + importador USB + buscador HF GGUF con semáforo RAM + autodetección Ollama/LM Studio (local/LAN) + APIs cloud en Keychain + perfiles Eco/Balanced/Performance.
3. **Hito 3 · Capa Cursor + Flota Multi-Repo + Todos los CLIs ([Plan 03](../plans/gaolda-ide-plan-03-cursor-worktrees-clis.md)):** `Tab FIM`, `Cmd/Ctrl+K`, Composer `@context`, Open VSX offline, worktrees multi-repo con promoción a worktree caliente en Modo IDE, agentes nativos + adaptador declarativo 2-capas para `Claude Code`, `OpenCode`, `Codex`, `Pi` y `Gemini CLI` + MCP + `SKILL.md` + Trust Grant.
4. **Hito 4 · Spec Graph Dual + Browser Preview + Blindaje de Feria ([Plan 04](../plans/gaolda-ide-plan-04-spec-graph-browser-release.md)):** Spec Graph en modo Mapa + motor DAG ejecutable con sincronización Markdown, Cross-Session Messaging, Browser Preview CDP on-demand, pruebas de estrés en equipo de **8 GB RAM** (`stress:8gb`), simulacro **100% offline** y empaquetado standalone multiplataforma.
5. **Hito 5 · Pulido Daily-Driver, UX Zero-Clutter y Release RC1 ([Plan 05](../plans/gaolda-ide-plan-05-daily-driver-polish.md)):** 19 módulos completos de Eclipse Theia 1.77, plugin integrado `gaolda-fim`, wizard de primera apertura + importador multi-IDE, Right Tool Rail (`38 px`), Browser Preview interactivo en vivo + DevTools CDP colapsable, Spec Graph SVG progresivo, ciclo de vida nativo macOS (`×` al Dock / `⌘Q` apagado limpio), hardening standalone (`otool -L` + `pnpm deploy`) y CI verde en macOS, Linux y Windows.

---

## 7. Decisiones Dejadas al Builder (Etapa de Planificación)
- Herramienta exacta de monorepo (`pnpm + Turborepo`) y fijación de versiones exactas al inicializar el repositorio.
- Esquema físico de tablas SQLite locales, formato interno del bus `.gaolda/bus/`, librería visual del grafo (`@xyflow/react` + `dagre`) y suites de pruebas (Vitest + Playwright).
- Pipeline futuro de auto-actualización y firma oficial con certificados Apple Developer / Windows Code Signing post-feria.

---

## 8. Resumen de Decisiones Técnicas Tomadas por el Arquitecto (Para tu Verificación)

1. **Runtime único (`Node.js` privado):** Un solo runtime para Theia y `gaolda-daemon` (sin duplicar Node + Bun), con instalador autocontenido realista de **~70–95 MB** y `llama-server` bajo demanda.
2. **Offline = *Warm-Cache* + importador USB:** Preparación previa de modelos/`.vsix`/`llama-server` y operación 100% offline en vivo sin Wi-Fi.
3. **Medición exacta de RAM y Plan B granular:** Las cuotas miden los procesos propios de Gaolda (excluyendo pesos GGUF y LSPs pesados del usuario); si solo un SO (ej. Linux WebKitGTK) falla el Spike, el Plan B (*Lazy Electron Shell*) puede aplicarse solo a ese SO.
4. **Background worktrees sin LSP duplicados:** Los agentes de fondo usan el core Rust AST/grep + tests; solo el worktree activo en Modo IDE levanta LSP/DAP.
5. **CLIs externos con permisos propios:** El Trust Grant protege el plano nativo de Gaolda; los CLIs externos operan bajo sus permisos nativos dentro de su worktree y se coordinan vía `.gaolda/bus/`.
6. **Browser Preview sobre Chrome/Edge/Brave del sistema:** Vía Playwright/CDP sin empaquetar 250 MB de Chromium extra (descarga on-demand solo si no hay navegador Chromium instalado).
7. **Empaquetado de Feria sin certificados pagos:** Builds empaquetados locales/sin notarización paga para el día de la feria (firma oficial reservada para release público).
