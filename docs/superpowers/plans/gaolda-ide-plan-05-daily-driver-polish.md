# Gaolda IDE — Plan 05: Pulido Daily-Driver, UX Zero-Clutter, Lifecycle Nativo y CI 3-OS Verde (Hito 5)

> **Estado:** ✅ **Completado y fusionado en `main` (`ae91963` → `16bf08b`).**  
> **Especificación:** [`gaolda-ide-architecture-design.md`](../specs/gaolda-ide-architecture-design.md) · **Manual de Marca:** [`gaolda-brand-identity.md`](../specs/gaolda-brand-identity.md)

**Objetivo:** Llevar **Gaolda IDE** de un prototipo funcional completo a un **entorno de uso diario (Daily-Driver RC1)** pulido en los tres sistemas operativos: completar la suite de módulos esenciales de Eclipse Theia 1.77, integrar autocompletado nativo Tab FIM (`gaolda-fim`), incorporar asistente de primera apertura con importador multi-IDE, rediseñar el workbench hacia una UX sin ruido visual (*Zero-Clutter Right Tool Rail*), optimizar la velocidad del chat agéntico, implementar el ciclo de vida nativo de cierre/salida en macOS/Linux/Windows, blindar el empaquetado standalone y lograr **CI 3/3 en verde** (macOS, Linux y Windows).

---

## Alcance y Entregables Principales

### 1. Editor IDE Completo + Extensión Nativa Tab FIM (`packages/theia-ide`)
- Composición ampliada a **19 módulos oficiales de Eclipse Theia 1.77**: se incorporaron `@theia/file-search` (`⌘P`), `@theia/search-in-workspace` (`⇧⌘F`), `@theia/markers`, `@theia/output`, `@theia/outline-view`, `@theia/debug`, `@theia/task` y `@theia/timeline`.
- **Plugin nativo `gaolda-fim`** (`packages/theia-ide/src/gaolda-fim/`, copiado en build a `lib/plugins/gaolda-fim`): conecta `registerInlineCompletionItemProvider` de Monaco directamente con el RPC `cursor.fim` del daemon.
- Puente seguro de cookie `SameSite=Strict` para iframes WebView en Tauri y unificación de tema oscuro/claro sin barras duplicadas.

### 2. Asistente de Primera Apertura e Importador Multi-IDE (`packages/daemon`, `packages/app-ui`)
- **Onboarding Wizard de 4 pasos** (`OnboardingWizard.tsx`): selección de idioma/tema/perfil, detección automática e importación desde **Antigravity, VS Code, Cursor y Windsurf** (`onboarding.discover`, `onboarding.import`), selección de carpeta inicial y confirmación de estado listo.
- Aislamiento estricto de `homeDir` en `onboarding-importer.ts` frente a variables de entorno del host (`APPDATA` / `XDG_CONFIG_HOME`) para pruebas reproducibles en Windows y Linux.
- Persistencia de `lastActiveProjectId` y `workspaceClosed` en `UiPreferencesSchema` + flujo limpio de *Cerrar carpeta* volviendo a la pantalla de inicio con carpetas recientes.

### 3. Rediseño UX Zero-Clutter: Right Tool Rail, Browser Embebido y Spec Graph Progresivo (`packages/app-ui`)
- **Right Tool Rail (`38 px`)**: Barra vertical de 4 íconos en el extremo derecho del IDE (`💬 Agentes`, `🌐 Vista previa web`, `◇ Grafo de specs`, `⎇ Worktrees`) con toggle de colapso al re-clicar el ícono activo, panel redimensionable (`280–680 px`, persistido en `localStorage`) y header limpio de `32 px` con acciones discretas (`🔑 API Keys`, `🗑 Limpiar chats`, `× Ocultar`).
- **TopBar minimalista**: Chip compacto `⌘K` (con autocompletado de archivos vía `projects.listFiles` y badge del modelo activo en `CursorOverlay.tsx`), íconos limpios en Modo Agentes, botón `×` sutil de cerrar carpeta y acceso directo **`API Keys`** + puntos de estado en el `StatusBar`.
- **Browser Preview como navegador embebido real**: 1 sola barra de dirección (`↻`, URL, `Live`, `Desktop / 390px`, `DevTools`), chips de puertos locales (`● :3000`, `● :5173`), `<iframe>` interactivo de altura completa para `localhost:*` y drawer colapsable **DevTools (CDP)**.
- **Spec Graph progresivo estilo Kiro**: Toolbar limpia `[ Navegador | DAG ]` + `[ + Nueva spec ]` (formulario desplegable bajo demanda), botón **+ Starter Plan (3 specs)** en estado vacío, canvas SVG interactivo, editor Markdown inline (`specs.updateNode`) y botón `Copy Prompt`.
- **Catálogo de Runtimes 1-clic en Model Hub**: Nuevo RPC `models.runtimeCatalog` + instalador directo de `llama-server` desde la UI.
- **Ajustes ordenados**: Separación clara de categorías en `Editor`, `Gaolda` y `Herramientas`.

### 4. Rendimiento del Chat Agéntico y Limpieza de Contexto (`packages/agent-harness`, `packages/daemon`)
- Desactivación de plugins de desarrollo y fondo innecesarios en `gaolda-dsh-patch.ts` (`harness-dev-context`, `schedule`, `goal`, `goal-round-driver`, `command-goal`, `cordis-host-runner`, `cordis-client-runner`) y aislamiento de `skill-filesystem` (`includeDefaultRoots: false`, `customSkillDirs: []`) para evitar el volcado masivo de miles de skills globales del sistema en cada prompt y eliminar latencias > 3 min y fugas de `runtime-context`.
- Nuevo RPC `agent.clearSessions` cableado en `contracts`, `daemon`, `cli` y `app-ui` para borrar historiales guardados en 1 clic.

### 5. Ciclo de Vida Nativo de Escritorio y Hardening Standalone (`apps/desktop`, `scripts/`)
- **Menús nativos del SO** en `apps/desktop/src-tauri/src/lib.rs` (`Archivo / Editar / Ver / Ventana`) e íconos macOS HIG con transparencia real (sin fondo blanco).
- **Ciclo de vida macOS tipo Antigravity (`df81b5d`)**:
  - Botón rojo **`×`** (`WindowEvent::CloseRequested`): oculta la ventana al Dock (`api.prevent_close()`, `window.hide()`) manteniendo el daemon caliente; clic en el Dock (`RunEvent::Reopen`) restaura al instante.
  - **`⌘Q` / Dock → Salir** (`RunEvent::Exit`): ejecuta `commands::shutdown_daemon_if_running()` (RPC autenticado `daemon.shutdown` con timeout de 2.5 s + verificación de salida de PID) dejando **0 procesos y 0 MB de RAM** en macOS, Linux y Windows.
- **Blindaje de empaquetado standalone (`06c572c`)**:
  - `scripts/prepare-standalone-bundle.mjs` incorpora `checkSelfContainedNodeBinary` (usando `otool -L` en macOS para rechazar stubs dinámicos de Homebrew que enlazan `@rpath/libnode.*.dylib` y provocan `SIGABRT`) y despliega dependencias productivas del daemon con `pnpm --filter @gaolda/daemon deploy --prod --legacy`.
  - Configuración dedicada `apps/desktop/src-tauri/tauri.standalone.conf.json` para instaladores CI frente a `tauri.conf.json` para desarrollo/builds locales.

### 6. Estabilización CI 3-OS (macOS, Linux y Windows en Verde)
- `0471507`: Aislamiento de `homeDir` en `onboarding-importer.ts` y márgenes de timeout en loopback/spawn (`providers-and-router.test.ts`, `server.test.ts`).
- `ebb0238`: Corrección de carrera en `useEffect` de `OnboardingWizard.tsx` al reiniciar el paso al cerrar el modal.
- `acf337d`: Ajuste de `--testTimeout=20000` en 7 paquetes con subprocesos/DOM para runners de Windows y exclusión de Windows Defender sobre el workspace en `.github/workflows/ci.yml`.

---

## Tareas (Completadas)

- [x] **Tarea 1 — Theia 1.77 Full Modules + Extensión `gaolda-fim`:** Incorporar 8 módulos faltantes, empaquetar `gaolda-fim` y verificar compilación de `@gaolda/theia-ide`.
- [x] **Tarea 2 — Onboarding Wizard + Importer Multi-IDE + Persistencia de Workspace:** Implementar detección/importación de Antigravity, VS Code, Cursor y Windsurf, `projects.listFiles`, `models.runtimeCatalog`, `lastActiveProjectId` y `workspaceClosed`.
- [x] **Tarea 3 — Optimización del Harness de Agentes y `agent.clearSessions`:** Deshabilitar `harness-dev-context`, aislar `skill-filesystem`, añadir `agent.clearSessions` y limpiar copy.
- [x] **Tarea 4 — Rediseño UX Zero-Clutter:** Construir Right Tool Rail (`38 px`), TopBar compacto, Browser Preview en vivo + drawer DevTools colapsable, Spec Graph SVG progresivo + editor inline, y StatusBar con indicadores y `API Keys`.
- [x] **Tarea 5 — Ciclo de Vida Nativo y Hardening Standalone:** Implementar hide-on-close + `RunEvent::Exit` → `daemon.shutdown` en Rust (`cargo test` 13/13), validación `otool -L` + `pnpm deploy --prod` en `prepare-standalone-bundle.mjs` y `tauri.standalone.conf.json`.
- [x] **Tarea 6 — Verificación CI 3-OS Verde:** Resolver timeouts y diferencias de entorno en Windows/macOS/Linux logrando 3/3 jobs en verde en GitHub Actions (`pnpm audit:telemetry`, `pnpm audit:licenses`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `cargo test`).
