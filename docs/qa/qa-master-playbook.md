# Gaolda IDE — Manual Maestro de QA y Release Sign-Off

Guía operativa paso a paso para ingenieros de QA, testers multi-SO y mantenedores antes de aprobar un PR grande o publicar una release en **macOS (Apple Silicon / Intel)**, **Linux (WebKitGTK)** y **Windows (WebView2)**.

> Para el histórico del Exit Gate inicial de Fase 0 (Monaco 60 fps + 5 extensiones VSIX), consulta [`milestone-1-cross-os-checklist.md`](milestone-1-cross-os-checklist.md). Este documento cubre la **superficie completa del producto** (Milestones 0–5 + Sprints 1–4 + Chaos QA `C01`–`C18`).

---

## 1. Puerta Automatizada (Ejecutar SIEMPRE antes de probar a mano)

Si cualquiera de estos comandos falla, **detén la prueba manual** y abre un bug bloqueante (`P0`).

```bash
# 1. Gobernanza (0 violaciones obligatorias)
pnpm audit:telemetry
pnpm audit:licenses

# 2. Formato, lint y tipos estrictos (10 paquetes)
pnpm lint
pnpm typecheck

# 3. Compilación completa (incluye Eclipse Theia + Vite)
pnpm build

# 4. Pruebas unitarias e integración TS/JS (18 tareas)
pnpm test

# 5. Suite adversaria Extreme Chaos QA (18 escenarios C01–C18)
pnpm run qa:chaos

# 6. Suite de estrés offline 8 GB RAM
pnpm run stress:8gb

# 7. Pruebas nativas Rust / Tauri (19 pruebas: PTY, lifecycle, single-instance)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Verificación adicional de empaquetado standalone (solo en Release Candidate)

```bash
# Valida staging standalone sin construir instaladores completos
pnpm run release:stage -- --check

# En macOS, sobre el .app instalado: verificar que gaolda-node NO enlace a Homebrew ni @rpath/libnode
otool -L "/Applications/Gaolda IDE.app/Contents/MacOS/gaolda-node"
```

**Resultado esperado de `otool -L`:** solo librerías del sistema (`/System/Library/Frameworks/...`, `/usr/lib/libc++.1.dylib`, `/usr/lib/libSystem.B.dylib`). Cualquier referencia a `/opt/homebrew/` o `@rpath/libnode` es un **P0 bloqueante**.

---

## 2. Preparación de Entorno de Pruebas (Sin dañar tus datos reales)

- **Estado persistente real del usuario:** vive en `~/.gaolda/` (`gaolda.db`, `run/daemon.json`, `models/`, `runtimes/`, `harnesses/`, `theia-config/`).
- **Nunca borres `~/.gaolda/`** en una máquina de uso diario sin respaldo previo.
- **Para pruebas aisladas de daemon/CLI** sin tocar tu instancia activa, exporta un directorio temporal:
  ```bash
  export GAOLDA_RUN_DIR="$(mktemp -d /tmp/gaolda-qa-run.XXXXXX)"
  ```
- **Repositorios de prueba recomendados antes de empezar:**
  1. `repo-normal`: repositorio Git real con ≥ 2 commits, archivos `.ts`/`.md` y tests ejecutables.
  2. `repo-sin-git`: carpeta normal con archivos pero **sin** `.git`.
  3. `repo-0-commits`: carpeta con `git init` pero sin commits.
  4. `repo-unicode`: repositorio Git en ruta con espacios, acentos y emoji (ej. `/tmp/Proyecto José 🚀`).
  5. `big-file.log`: archivo de >10 MB (≥ 50,000 líneas) dentro de `repo-normal`.

---

## 3. Matriz de Pruebas Manuales (Qué tocar, Qué esperar, Qué es un Bug)

### Bloque A — Arranque Virgen, Onboarding y Setup Local 1-Clic (Zero-Ollama)

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| A1 | Abrir Gaolda IDE sin Ollama corriendo y sin API keys configuradas. | Abre el **Asistente de Primera Apertura** sin errores de red ni crashes. | Pantalla blanca, spinner infinito o error *"Connection refused 11434"*. |
| A2 | Probar la detección de IDEs previos (VS Code, Cursor, Windsurf, Antigravity). | Lista solo los IDEs presentes y permite elegir qué importar (o omitir). | Crashea si no existe ningún otro IDE instalado. |
| A3 | Pulsar el botón de **Setup Local en 1 Clic** (en Onboarding o en **Ajustes → Modelos**). | Detecta RAM del equipo, propone el modelo GGUF acorde al perfil (`Eco`/`Balanced`/`Performance`), descarga `llama-server` + GGUF con barra de progreso y lo deja listo. | Pide ejecutar comandos en terminal o instalar Ollama manualmente. |
| A4 | Elegir idioma (`ES` / `EN`), tema (**Gaolda Dark** / **Gaolda Light**) y modo de inicio (`Recordar último modo`). | La UI y Theia cambian al instante sin recargar la ventana; al cerrar y reabrir se respeta todo. | Textos sin traducir, contraste roto en tema claro o reseteo al reiniciar. |

---

### Bloque B — 3 Modos Zero-Unmount, Command Palette, Ajustes e Hibernación

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| B1 | Con `repo-normal` abierto en **IDE + Agents (`⌘⌥1`)**, escribir texto sin guardar en Theia y abrir un chat en el panel lateral. | Ambos funcionan en paralelo. | Al escribir en Monaco se disparan atajos de Gaolda. |
| B2 | Alternar 5 veces rápido entre **`⌘⌥1` (IDE + Agents)** → **`⌘⌥2` (Solo IDE)** → **`⌘⌥3` (Agents)** → **`⌘⌥1`**. | Cambio instantáneo **sin recargar Theia ni cortar el chat**; el texto sin guardar sigue intacto. | El iframe de Theia se recarga en blanco o se pierde el scroll/estado del chat. |
| B3 | Pulsar **`⌘⇧P`** (Command Palette) y buscar `offline`, `terminal`, `hibernar`, nombre de un proyecto. | Filtra al instante, responde a flechas + `Enter` y cierra con `Escape`. | Se abre la paleta interna de Theia bloqueando la de Gaolda o viceversa de forma rota. |
| B4 | Pulsar **`⌘,`** (Ajustes) → probar buscador con `"offline"`, `"pty"`, `"zzz-no-existe"`; expandir/colapsar **Avanzado**; borrar y reescribir un número en un campo numérico. | El buscador recorre Esencial + Avanzado, muestra empty state si no hay resultados, y el input numérico permite borrar completamente antes de escribir. | El input numérico revierte a `0` o `NaN` al borrar, o no busca en secciones colapsadas. |
| B5 | Pulsar **Hibernar IDE** y verificar `gaolda status --json`; luego volver a **`⌘⌥1`**. | `ideHost.state === "hibernated"` (`pid: null`), la RAM baja visiblemente y al volver despierta limpio en 1 clic. | El proceso Theia queda vivo en `ps`, o falla al re-hidratar. |

---

### Bloque C — Model Hub, Semáforo RAM, Descargas Resumibles, Cloud y Compactación Local

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| C1 | En **Ajustes → Modelos (`⌘⌥M`)**, seleccionar un modelo grande (ej. `14B` o `32B`) en una máquina de 8–16 GB. | El **Semáforo de RAM** lo marca en **Rojo** y bloquea la carga salvo confirmación explícita (`confirmOversize`). | Permite cargar un modelo que mata el sistema por OOM sin aviso. |
| C2 | Iniciar descarga de un GGUF y cancelar a mitad (o cortar Wi-Fi y reanudar). | Cancelación limpia sin archivos corruptos; al reanudar continúa con `HTTP 206 Range` y valida **SHA-256**. | Reinicia desde 0% tras corte de red o guarda un `.gguf` truncado. |
| C3 | Guardar una API key en **Proveedores Cloud** (ej. OpenAI, Anthropic o **Gemini**), recargar la UI y revisar `gaolda status --json` y `~/.gaolda/gaolda.db`. | La llave se guarda en el **Keychain del SO**; la UI solo muestra estado configurado, nunca el secreto en claro. Gemini usa `/v1beta`. | Aparece la API key en claro en SQLite, logs o respuestas RPC. |
| C4 | Cargar un modelo local con contexto chico (`4096` u `8192`) y revisar la barra superior en **Agentes**. | Aparece el pill en vivo (`Ctx 4K/8K · Auto-compact`) y conversaciones largas se compactan automáticamente sin saturar el prompt. | El primer mensaje devuelve `context length exceeded` o el pill muestra `undefined`. |
| C5 | Dejar `llama-server` inactivo o pulsar **Descargar (Unload)**. | El proceso `llama-server` se detiene y libera RAM/VRAM por completo. | `llama-server` queda residente ocupando GB de RAM tras unload. |

---

### Bloque D — Multi-Terminal Real PTY Deck (`⌘⌥J`), 7 CLIs, Worktrees y Bus Inter-Agente

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| D1 | Abrir **Multi-Terminal Deck (`⌘⌥J`)** y revisar la barra de lanzador en 1 clic. | Muestra los CLIs detectados automáticamente (`claude`, `codex`, `gemini`, `opencode`, `aider`, `agy`, `shell`) + cualquier perfil de `~/.gaolda/harnesses/*.json`. | No detecta `shell` o `agy` estando en `$PATH`. |
| D2 | Cambiar layout **`1x1` → `2x1` → `2x2`**, abrir `shell` y ejecutar `test -t 0 && echo TTY_OK` + programa interactivo (`vim`, `top` o `read x; echo $x`) + redimensionar el panel. | Imprime `TTY_OK`, responde a entrada interactiva, los colores ANSI/UTF-8 renderizan bien y el reflow al redimensionar no imprime secuencias rotas. | `test -t 0` falla (no es PTY real), no recibe teclado o se congela al redimensionar. |
| D3 | Activar toggle **Rama aislada (Worktree)** y lanzar un CLI (`shell` o `agy`) sobre `repo-normal`. | Crea worktree aislado en `.gaolda/worktrees/<taskId>`, añade exclusión a `.git/info/exclude` (sin ensuciar `.gitignore`) y corre el CLI dentro de ese directorio. | Modifica directamente la rama `main` o deja `.gaolda/worktrees` como archivo sin seguimiento en `git status`. |
| D4 | Editar un archivo dentro del worktree → pulsar **Diff** → **Abrir en IDE** → volver a `main` con el pill del TopBar → pulsar **Merge**. | Muestra diff real, el IDE cambia al worktree con pill visible, y el merge integra limpio. | Pierde referencia del repo principal o corrompe el worktree. |
| D5 | Dejar un archivo modificado sin commit en `main` e intentar **Merge** de un worktree; luego provocar un conflicto real en la misma línea e intentar **Merge**. | El primero se bloquea con `DIRTY_WORKING_TREE`; el segundo falla con `MERGE_CONFLICT` y hace rollback automático dejando `main` 100% limpio (`git status` vacío). | Sobrescribe cambios locales o deja marcadores `<<<<<<<` sin abortar. |
| D6 | Matar/cerrar una terminal con un proceso hijo + nieto (ej. `sh -c "sleep 60 & wait"`). | La sesión pasa a `"interrupted"` y `ps` confirma **0 procesos `sleep 60` huérfanos**. | Quedan procesos nietos colgados en segundo plano. |
| D7 | Publicar un evento en el **Shared Bus** desde un worktree y abrir el drawer del Bus en otro panel. | Ambos worktrees leen y escriben sobre `<repoRoot>/.gaolda/bus/`. | Cada worktree crea un bus desconectado. |

---

### Bloque E — Cursor Layer (`⌘⌥K`, `⌘⌥I`, `Tab` FIM), Contexto del Editor y Rollbacks

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| E1 | Seleccionar 10 líneas en Theia y pulsar **`⌘⌥K`** (Edición Inline). | `CursorOverlay` se abre pre-llenado con el archivo activo y la selección; muestra diff y botones **Cancel / Apply**; cierra con `Escape`. | Se abre vacío sin conocer qué archivo está abierto en Theia. |
| E2 | Aplicar una edición con `⌘⌥K` o **Apply All** en `⌘⌥I` (Composer) y revisar `<repo>/.gaolda/rollback/`. | Se aplica el cambio exacto y se guarda un snapshot previo en `.gaolda/rollback/` (máximo 25 snapshots rotativos). | Sobrescribe sin respaldo o corrompe líneas tras múltiples hunks `+`. |
| E3 | Generar una propuesta de edición, **modificar o renombrar el archivo en Theia antes de pulsar Apply**, y luego pulsar **Apply**. | Bloqueado con error `STALE_FILE_BASE`; si se renombró, **no recrea el archivo fantasma** en la ruta vieja. | Pisa los cambios manuales o vuelve a crear el archivo movido. |
| E4 | Referenciar `@file:big-file.log` (>10 MB) o `@url:http://169.254.169.254/latest/meta-data/` en Composer (`⌘⌥I`). | `big-file.log` se lee de forma acotada sin congelar ni OOM; `@url` a IP privada/metadatos se bloquea por **Anti-SSRF**. | Cuelga el daemon por RAM o realiza petición a red interna. |
| E5 | Escribir código en Theia con un modelo FIM activo y esperar sugerencia inline (`Tab`). | Aparece texto fantasma limpio (sin bloques ```` ``` ```` Markdown) y aceptar con `Tab` inserta correctamente. | Inserta fences de Markdown o sugerencias de otro archivo abierto. |

---

### Bloque F — Dual Spec Graph (`⌘⌥G`) y Browser Preview On-Demand (`⌘⌥P`)

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| F1 | Abrir **Grafo de Specs (`⌘⌥G`)** en repo vacío → crear plan inicial de 3 specs → editar un `.md` en `.gaolda/specs/` desde Theia. | El grafo refleja el cambio al instante; editar en el panel actualiza el archivo `.md` en disco. | Desincronización entre disco y canvas SVG. |
| F2 | Cambiar a modo **DAG**, crear una dependencia circular (`A → B → A`) e intentar despachar. | Detecta el ciclo (DFS), marca nodos en rojo y bloquea el despacho. | Entra en bucle infinito o despacha nodos en ciclo. |
| F3 | Quitar el ciclo y pulsar **Despachar listas (`specs.dispatchReady`)**. | Respeta concurrencia del perfil (`Eco: 1`, `Balanced: 2`, `Performance: 4`), lanza worker CLI real en worktree, actualiza estado y publica al bus. | Solo cambia el estado en UI sin lanzar proceso real. |
| F4 | Levantar un servidor local (`http://127.0.0.1:5173`) y abrir **Vista previa web (`⌘⌥P`)**. | Detecta el puerto local, carga el iframe `Desktop / 390px` y el drawer DevTools CDP (Consola, Red, Screenshot, DOM Snapshot) funciona bajo demanda. | Abre Chromium en segundo plano sin pedirlo o permite URLs externas en Modo Offline. |

---

### Bloque G — Trust Grant, MCP, Skills, VSIX Offline y Modo Offline *Fail-Closed*

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| G1 | Abrir un repo nuevo con `.gaolda/harnesses/custom.json` y un servidor MCP definido en proyecto **sin otorgar Trust Grant**. | Gaolda bloquea su ejecución y solicita aprobación explícita. | Ejecuta comandos del repositorio automáticamente al abrir carpeta (**P0 Seguridad**). |
| G2 | Otorgar **Trust Grant**, configurar un servidor MCP `stdio` (con `args` y `envKeys`) o `SSE`, listar herramientas (`tools/list`) y ejecutar una (`mcp.callTool`). | Handshake completo (`initialize` → `notifications/initialized`), lista y ejecuta herramientas; al apagar elimina todo el grupo de procesos. | Falla handshake o deja procesos MCP zombies. |
| G3 | Activar **Modo Offline** (desde StatusBar, Command Palette o Ajustes). | Bloquea: búsqueda/descarga HF, llamadas Cloud, MCPs remotos, navegación CDP externa, auto-updater y purga API keys de subprocesos CLI. Siguen funcionando: GGUF local, `.vsix` local, Theia, worktrees, PTY local y preview `127.0.0.1`. | Cualquier fuga de red saliente en Modo Offline (**P0**). |
| G4 | Instalar un `.vsix` local desde **Ajustes → MCP, Skills y Extensiones** estando en Modo Offline. | Se instala, aparece normalizado en minúsculas y puede eliminarse limpiamente. | Falla pidiendo internet o duplica entradas por mayúsculas/minúsculas. |

---

### Bloque H — Ciclo de Vida del SO, Single-Instance y Cero Procesos Huérfanos

| # | Dónde tocar / Qué hacer | Resultado esperado (PASS) | Señal de fallo (BUG) |
|---|---|---|---|
| H1 | Con Gaolda abierto, intentar lanzar una segunda instancia de `/Applications/Gaolda IDE.app` (o ejecutable en Linux/Windows). | `tauri-plugin-single-instance` enfoca la ventana existente sin abrir una segunda app ni duplicar el daemon. | Se abren dos ventanas o falla el lock del daemon. |
| H2 | **macOS:** pulsar botón rojo `×` → clic en ícono del Dock → luego pulsar **`⌘Q`**. | `×` oculta y reabre instantáneo; **`⌘Q`** apaga todo (`gaolda-daemon`, Theia, DSH, `llama-server`, PTYs, CDP). | Quedan procesos tras `⌘Q`. |
| H3 | **Linux / Windows:** cerrar ventana principal. | `RunEvent::Exit` ejecuta `daemon.shutdown` y cierra todos los PTYs y procesos hijos. | Procesos huérfanos en Task Manager / `ps`. |
| H4 | Verificar limpieza real tras cerrar completamente: | **0 procesos** propios activos. | Cualquier proceso `gaolda` / `theia` / `llama-server` vivo. |

Comandos rápidos de verificación de procesos huérfanos:
```bash
# macOS / Linux
pgrep -afil "gaolda|theia-ide|llama-server" || echo "CLEAN: 0 procesos huérfanos"

# Windows (PowerShell)
Get-Process | Where-Object { $_.ProcessName -match "gaolda|llama-server" }
```

---

## 4. Referencia Rápida — 18 Escenarios de Chaos QA (`pnpm run qa:chaos`)

Estos son los 18 escenarios adversarios verificados automáticamente en [`scripts/chaos-qa-suite.mjs`](../../scripts/chaos-qa-suite.mjs). En QA manual de release, se recomienda reproducir al menos **C01, C02, C04, C05, C08, C13, C16 y C18** en vivo sobre el instalador final:

| ID | Escenario Adversario | Qué protege |
|---|---|---|
| `C01` | Big Doc (>10 MB / 50K líneas) bounded read & non-OOM diff | Lectura acotada + fallback O(m+n) (>4M celdas LCS) |
| `C02` | Concurrent IDE + AI edit optimistic SHA-256 lock & rollback | `STALE_FILE_BASE` + snapshot automático `.gaolda/rollback/` |
| `C03` | File moved/deleted mid-flight never recreates phantom file | Cero archivos fantasma tras mover/borrar |
| `C04` | Cancel background CLI + dirty-tree merge guard + conflict auto-abort | Teardown PTY con nietos + `DIRTY_WORKING_TREE` + `MERGE_CONFLICT` |
| `C05` | Zero Ollama / Zero API Keys 1-click catalog ready | Arranque limpio 100% sin Ollama ni claves |
| `C06` | Interrupted GGUF download resumes via HTTP 206 Range & SHA-256 | Reanudación de descarga ante corte TCP |
| `C07` | Disk full preflight rejects oversized download cleanly | Preflight `statfs` antes de llenar el disco |
| `C08` | SIGKILL crash recovery reconciles stuck CLI/Spec runs & stale lock | Recuperación tras cierre abrupto (`kill -9`) |
| `C09` | Recycled live PID with closed TCP port defeated cleanly | Sonda TCP real en loopback (no solo `kill -0`) |
| `C10` | Single-instance lock & 5x concurrent single-flight spawn | Cero condiciones de carrera al abrir rápido |
| `C11` | Deleted workspace directory detected cleanly on ide/agent ensure | Error claro si borraron la carpeta del proyecto |
| `C12` | Non-Git & 0-commit repos return structured `WorktreeGitError` | Mensajes accionables sin stacktraces crudos |
| `C13` | Unicode + Emoji + Spaces path works end-to-end with Git Worktrees | Rutas tipo `Proyecto José 🚀` sin fallos |
| `C14` | Corrupted `ui_preferences` preserves `offlineMode=true` (fail-closed) | Privacidad nunca se relaja si se corrompe JSON |
| `C15` | Tokenless local attack on `LoopbackAuthBridge` rejected with 403 | Secreto `embedSecret` por sesión contra RCE local |
| `C16` | Strict Offline Mode + Anti-SSRF (`169.254.169.254`) + `localhost.evil.com` | Bloqueo de SSRF y bypasses de hostname |
| `C17` | Zod `-32602` + Editor Context Bridge + Proportional Local Compaction | Contratos estrictos, puente de editor y compactación 4K–16K |
| `C18` | 3 parallel real PTY terminals across 3 worktrees + Shared Bus | Orquestación paralela multi-agente real |

---

## 5. Severidad, Triage y Recolección de Evidencia

### Criterios de severidad
- **P0 (Bloqueante de Release):** Fuga de telemetría/red en Modo Offline, bypass de Trust Grant o autenticación, pérdida/corrupción de código del usuario, RCE/SSRF, crash al abrir, procesos huérfanos críticos, fallo en `otool -L` o en cualquier gate de la Sección 1.
- **P1 (Crítico — arreglar antes de release pública):** Funcionalidad principal rota (PTY sin resize, worktree merge fallando en caso normal, Model Hub no descarga/carga, `⌘⌥K`/`⌘⌥I` no aplica, RAM supera techo duro Eco).
- **P2 (Menor / Pulido):** Detalles visuales, textos i18n menores, edge cases no destructivos con workaround claro.

### Paquete mínimo de evidencia para abrir un Issue
Usa [`.github/ISSUE_TEMPLATE/bug_report.yml`](../../.github/ISSUE_TEMPLATE/bug_report.yml) (o `qa-cross-os-bug.yml` para hallazgos específicos de SO) e incluye:

```bash
# 1. Estado del daemon y hosts
gaolda status --json

# 2. Consumo real de RAM (en Modo Agents y en Modo IDE)
pnpm run bench:ram -- --mode=app --json
pnpm run bench:ram -- --mode=ide --json

# 3. Revisar procesos activos
pgrep -afil "gaolda|theia-ide|llama-server"
```

> **IMPORTANTE:** Nunca pegues `~/.gaolda/run/daemon.json` completo (contiene el Bearer token de sesión) ni API keys en un Issue público.

---

## 6. Tabla de Sign-Off de Release

| Plataforma | Tester | Gates Auto (Sec. 1) | Bloques A–D | Bloques E–H | RAM Eco App / IDE | Chaos Manual | Resultado | Fecha |
|---|---|---|---|---|---|---|---|---|
| **macOS Apple Silicon** | | `[ ] PASS [ ] FAIL` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ / ___ MB` | `[ ] P [ ] F` | `[ ] GO [ ] NO-GO` | |
| **macOS Intel** | | `[ ] PASS [ ] FAIL` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ / ___ MB` | `[ ] P [ ] F` | `[ ] GO [ ] NO-GO` | |
| **Linux x64 / ARM64** | | `[ ] PASS [ ] FAIL` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ / ___ MB` | `[ ] P [ ] F` | `[ ] GO [ ] NO-GO` | |
| **Windows x64 / ARM64** | | `[ ] PASS [ ] FAIL` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ / ___ MB` | `[ ] P [ ] F` | `[ ] GO [ ] NO-GO` | |
