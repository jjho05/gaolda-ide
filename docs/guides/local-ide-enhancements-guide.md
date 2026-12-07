# Guía de Integración — Mejoras de Edición Real, Diagnósticos, Terminal a Color y Sincronización Live en Gaolda IDE

Esta guía documenta las mejoras personalizadas agregadas sobre la rama `main` (base `02eb4db`) para que cualquier colaborador o mantenedor sepa **qué hace cada función**, **en qué archivos vive** y **cómo integrarla o compilarla** sin romper los invariantes del IDE ni las actualizaciones de Sprints 1–4.

---

## 1. Resumen de las Mejoras Agregadas

| Función | Problema que resuelve | Archivos principales |
|---|---|---|
| **Proxy local con edición forzada (`local-tool-proxy`)** | Modelos locales pequeños (`qwen2.5-coder:7b` en Ollama) respondían saludos usando herramientas erróneas, ponían `@` en rutas (`@hola.py`), usaban alias (`path`, `old_text`, `text`) o decían *"El archivo ha sido actualizado"* sin llamar a `edit`/`write`. | `packages/agent-harness/src/local-tool-proxy.ts`, `packages/agent-harness/src/lazy-agent-host-controller.ts`, `packages/agent-harness/src/index.ts` |
| **Sincronización automática de carpeta en Agents** | Al seleccionar una carpeta en el IDE, Agents podía quedarse en `default-workspace` o en una sesión previa. | `packages/agent-harness/src/gaolda-plugin.ts`, `packages/app-ui/src/components/LazyIdeFrame.tsx`, `packages/app-ui/src/components/ModeAppView.tsx` |
| **Botón Copiar funcional dentro de Agents/IDE** | Los `<iframe>` de distinto origen bloqueaban `navigator.clipboard.writeText(...)` en WebView. | `packages/agent-harness/src/gaolda-plugin.ts`, `packages/app-ui/src/App.tsx`, `packages/app-ui/src/components/LazyIdeFrame.tsx`, `packages/app-ui/src/components/ModeAppView.tsx` |
| **Diagnóstico de errores por lenguaje (subrayado rojo)** | El editor no marcaba errores de sintaxis/símbolos sin conexión (por ejemplo `System` en `.py`). | `packages/theia-ide/src/gaolda-fim/diagnostics.js`, `packages/theia-ide/src/gaolda-fim/extension.js`, `packages/theia-ide/src/gaolda-theme/gaolda-dark-color-theme.json` |
| **Terminal con colores ANSI y PowerShell** | La terminal en Windows abría `cmd.exe` sin variables de color, ocultando los colores de tracebacks Python 3.13+ y PowerShell. | `packages/theia-ide/src/gaolda-fim/extension.js`, `packages/daemon/src/editor-settings.ts`, `packages/theia-ide/package.json` |
| **Punto *dirty* `●`, `Ctrl+S` y recarga live en disco** | Theia en target browser tenía `files.autoSave = "afterDelay"`, guardando cada cambio al segundo, y `MonacoEditorModel.doSync()` ignoraba escrituras externas del agente cuando la pestaña tenía cambios sin guardar (`●`). | `packages/daemon/src/editor-settings.ts`, `packages/theia-ide/package.json`, `packages/theia-ide/src/loopback-auth-bridge.ts`, `packages/theia-ide/src/gaolda-fim/extension.js`, `packages/app-ui/src/App.tsx` |

---

## 2. Detalle Técnico y Puntos de Cuidado al Fusionar

### A. Proxy de herramientas para Ollama (`packages/agent-harness/src/local-tool-proxy.ts`)
- Se activa automáticamente en `lazy-agent-host-controller.ts` para rutas loopback de Ollama (`isLocalOllamaRoute`).
- Filtra herramientas multi-agente/scheduler que confunden a modelos 5B–8B (`filterLocalNoisyTools`).
- Evita ejecutar herramientas en saludos simples (`isConversationalGreetingOnly`) y rompe bucles repetitivos (`hasRepeatedToolCallLoop`).
- Normaliza argumentos (`normalizeToolCallArgsObject` y `normalizeNativeToolCallsList`): limpia el prefijo `@` en `file_path`/`path` y traduce alias (`path` → `file_path`, `old_text`/`old` → `old_string`, `new_text`/`new` → `new_string`, `text`/`code` → `content`).
- Si el usuario pidió editar/guardar (`"corrige..."`, `"si guardalo"`) o el modelo afirma haber actualizado un archivo sin haber ejecutado ningún `edit`/`write` válido (`needsFileMutationToolRetry`), reintenta automáticamente con `tool_choice: "required"` (con fallback sin `tool_choice` si el servidor responde HTTP 400/422).
- **Nota de compatibilidad:** Se combina directamente con `reasoning: "off"` de `gaolda-dsh-patch.ts` para obtener respuestas rápidas y ediciones reales.

### B. Sincronización de workspace y portapapeles (`gaolda-plugin.ts` + `app-ui`)
- En `gaolda-plugin.ts`:
  - `syncActiveWorkspaceInRegistry` registra `GAOLDA_WORKSPACE_PATH`, elimina placeholders `default-workspace` sin sesiones y mueve la carpeta activa al principio de la lista.
  - En el `<script>` inyectado se incluye `syncHeroWorkspace()` y el puente de portapapeles (`legacyExecCopy` sincrónico + `window.parent.postMessage({ type: "gaolda:clipboard-write", text }, targetOrigin)`).
  - **Invariante de seguridad:** Respeta `resolveParentTargetOrigin()` (orígenes `tauri://localhost`, `tauri.localhost`, `localhost`, `127.0.0.1`) tanto para atajos como para mensajes de portapapeles.
- En `LazyIdeFrame.tsx` y `ModeAppView.tsx`:
  - Todos los `<iframe>` de IDE y Agents llevan `allow="clipboard-read; clipboard-write"`.
  - Mantener `Zero-Unmount` (`.gaolda-pane--hidden`) de Sprint 2 al cambiar entre `IDE + Agents`, `Solo IDE` y `Modo Agents`.
- En `App.tsx`:
  - Escucha `gaolda:clipboard-write` solo desde los orígenes activos de `agentStatus.url` e `ideStatus.url`.
  - En `handleKeyDown` (bloque `!event.altKey`), reenvía `Ctrl+S` / `Cmd+S` como `{ type: "gaolda:command", command: "save" }` al `iframe.gaolda-ide-frame`.

### C. Diagnósticos offline, Terminal a color y Recarga Live (`packages/theia-ide/src/gaolda-fim/`)
- `diagnostics.js` (`analyzeDocumentText`):
  - **Python (`.py`)**: analiza sintaxis y variables no definidas vía `ast` usando `python`/`py` local (100% offline).
  - **JS/TS/JSX/TSX**: usa `ts.createSourceFile` (fallback a `vm.Script`).
  - **JSON**: valida con `JSON.parse`.
  - **C / C++ / Java / C# / Go / Rust / CSS / SCSS / SQL**: verifica delimitadores balanceados `() {} []`, cadenas y comentarios `/* ... */`.
- `extension.js`:
  - Registra `diagnosticCollection` (`"gaolda-diagnostics"`) con debounce de `220ms`.
  - Expone `resolveColoredTerminalOptions` (`PowerShell` `-NoLogo` en Windows + `PYTHON_COLORS=1`, `FORCE_COLOR=1`, `CLICOLOR_FORCE=1`, `TERM=xterm-256color`) usado por `gaolda.runActiveFile`, `gaolda.newTerminal` y `gaolda.openTerminal`, manteniendo además `buildRunCommandForFile` (14 lenguajes) y el puente `cursor.setEditorContext`.
  - Sincroniza documentos abiertos con disco (`evaluateDiskReloadAction` + `syncDocumentFromDiskIfChanged`): si solo editaste localmente, respeta el buffer y el punto `●`; si un agente externo modificó el archivo en disco, recarga el editor (incluso si estaba *dirty*) para mostrar el cambio en tiempo real.
- `gaolda-dark-color-theme.json`: añade tokens `list.errorForeground`, `list.warningForeground`, `problemsErrorIcon.foreground`, `problemsWarningIcon.foreground` y `problemsInfoIcon.foreground`.

### D. Guardado manual, punto *dirty* `●` y aislamiento de configuración
- `packages/daemon/src/editor-settings.ts` y `packages/theia-ide/package.json`:
  - Configuran `"files.autoSave": "off"` (si el usuario no eligió otro modo en Ajustes), perfil `PowerShell` y `drawBoldTextInBrightColors: true` dentro de `~/.gaolda/theia-config/settings.json` (respetando `$THEIA_CONFIG_DIR`).
- `packages/theia-ide/src/loopback-auth-bridge.ts`:
  - Mantiene la seguridad `embedSecret`, Webviews de extensiones y apertura OAuth externa, e inyecta `#gaolda-antigravity-polish` (colapsado limpio del panel derecho, indicador `.theia-mod-dirty` con `\ea71` `●` / `\ea76` `×` al pasar el cursor, y receptor `gaolda:command` para `save`).

---

## 3. Cómo Aplicar o Recompilar estos Cambios

1. **Instalar dependencias (si acabas de traer `main`):**
   ```bash
   pnpm install
   ```
2. **Compilar los paquetes actualizados:**
   ```bash
   pnpm --filter @gaolda/contracts build
   pnpm --filter @gaolda/cursor-layer build
   pnpm --filter @gaolda/model-hub build
   pnpm --filter @gaolda/orchestrator build
   pnpm --filter @gaolda/agent-harness build
   pnpm --filter @gaolda/daemon build
   pnpm --filter @gaolda/theia-ide run build:controller
   pnpm --filter @gaolda/theia-ide run build:plugins
   pnpm --filter @gaolda/app-ui build
   ```
3. **Ejecutar las verificaciones:**
   ```bash
   pnpm --filter @gaolda/agent-harness test
   pnpm --filter @gaolda/daemon test
   pnpm --filter @gaolda/app-ui test
   pnpm --filter @gaolda/theia-ide test
   pnpm audit:telemetry
   ```
4. **Reaplicar en otro repo o rama (cherry-pick limpio):**
   Como todos estos cambios quedaron encapsulados en un único commit sobre `origin/main`, basta con ejecutar:
   ```bash
   git fetch origin
   git cherry-pick <hash-del-commit>
   ```
   Si **Gaolda IDE** está abierto durante la compilación de plugins o controlador, ciérralo por completo y vuelve a abrirlo (sin necesidad de reconstruir el binario Tauri a menos que cambies `apps/desktop/src-tauri`).
