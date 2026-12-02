# Hito 1 — Exit Gate Multi-SO (Fase 0) y Kit de QA

Esta lista de verificación define el **Exit Gate obligatorio de Fase 0** que valida la **arquitectura de 3 anillos** de Gaolda IDE en los tres motores WebView nativos de escritorio:

| Rol | Sistema Operativo | Motor WebView | Arquitectura Objetivo |
| :--- | :--- | :--- | :--- |
| **Jesús** | macOS (Apple Silicon / Intel) | WKWebView | Tauri v2 (`aarch64-apple-darwin` / `x86_64-apple-darwin`) |
| **QA Compañero 2** | Linux (Ubuntu / Debian / Fedora) | WebKitGTK (`webkit2gtk-4.1`) | Tauri v2 (`x86_64-unknown-linux-gnu`) |
| **QA Compañero 3** | Windows 10 / 11 (x64) | Edge WebView2 | Tauri v2 (`x86_64-pc-windows-msvc`) |

> **Regla del Exit Gate:** Los **5 Criterios** deben aprobarse en cada sistema operativo. Si alguno de los **Criterios 1–3** (Monaco 60 fps/portapapeles, 5 `.vsix` de Open VSX + 2 Webviews complejos, terminal `node-pty`/ConPTY) falla en un SO sin solución limpia en **≤ 3 días**, se activa el **Plan B (*Lazy Electron Shell*, ≤ 240 MB App / ≤ 550 MB IDE)** para ese SO (o de forma global) en la tabla de cierre. Los Anillos 1 y 2 (`@gaolda/contracts`, `@gaolda/daemon`, `@gaolda/cli`, `@gaolda/theia-ide`) y `@gaolda/app-ui` permanecen **100% intactos**.

---

## 0. Preparación: Ejecución desde Código Fuente (`tauri dev`)

### A. Pasos principales de QA (macOS / Linux / Windows)

Prerrequisitos en cada máquina de QA:
- **Node.js 24 LTS** + **pnpm 10+** + **Rust (`rustup` / `cargo`)**
- **Solo Linux:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`
- **Solo Windows:** Microsoft Edge WebView2 Runtime + Visual Studio C++ Build Tools

Ejecutar desde la raíz del repositorio en macOS, Linux o Windows:

```bash
# 1. Instalar dependencias y compilar todos los paquetes del monorepo
pnpm install
pnpm build

# 2. Lanzar el shell de escritorio dual-mode Tauri v2 desde código fuente
pnpm --filter @gaolda/desktop exec tauri dev
```

En una segunda terminal (con `tauri dev` corriendo), verificar el daemon del Anillo 2 y ejecutar el benchmark de RAM:

```bash
# 3. Verificar estado del daemon persistente
gaolda status
gaolda status --json

# 4. Medir RAM en Modo App (mantener Gaolda en [ Agentes ] / Modo App)
pnpm bench:ram -- --mode=app
pnpm bench:ram -- --mode=app --json

# 5. Cambiar a Modo [ IDE ], abrir un repo de prueba y medir RAM en Modo IDE
pnpm bench:ram -- --mode=ide
pnpm bench:ram -- --mode=ide --json
```

> **Nota:** Si `gaolda` no está enlazado globalmente en `$PATH`, invócalo vía `node packages/cli/dist/index.js daemon start` y `node packages/cli/dist/index.js status`. En macOS, si `nvm`/`fnm` no están en `/usr/bin:/bin`, puedes definir `GAOLDA_NODE_BIN`; por defecto Gaolda resuelve automáticamente `/opt/homebrew/bin/node` y `/usr/local/bin/node`.

---

### B. Instaladores Precompilados de GitHub Releases

Los instaladores standalone multi-OS (`.dmg`, `.AppImage`, `.deb`, `.msi`, `.exe`) se construyen mediante `.github/workflows/release.yml` + `scripts/prepare-standalone-bundle.mjs` + `apps/desktop/src-tauri/tauri.standalone.conf.json`. Para builds preview sin firma comercial:

- **macOS (`.dmg` / `.app`)**: Quitar cuarentena de Gatekeeper antes de abrir:
  ```bash
  xattr -cr "/Applications/Gaolda IDE.app"
  open "/Applications/Gaolda IDE.app"
  ```
- **Linux (`.AppImage` / `.deb`)**:
  ```bash
  chmod +x Gaolda-IDE-*.AppImage && ./Gaolda-IDE-*.AppImage
  # o: sudo dpkg -i gaolda-ide_*.deb && sudo apt-get install -f
  ```
- **Windows (`.msi` / `.exe`)**:
  ```powershell
  Unblock-File .\Gaolda-IDE-*.msi
  ```
  Cuando **Windows Defender SmartScreen** muestre *"Windows protegió tu PC"*, haz clic en **Más información** → **Ejecutar de todas formas**.

---

## 1. Criterios del Exit Gate de Fase 0 (Validar los 5 por SO)

### Criterio 1 — Editor Monaco a 60 fps, Atajos Nativos y Portapapeles

- [ ] **Edición fluida a 60 fps:** Abrir un archivo `.ts` o `.rs` de más de 1,000 líneas en modo `[ IDE ]`; escribir rápido y hacer scroll continuo con trackpad/rueda sin caídas de cuadros ni lag de entrada.
- [ ] **Atajos nativos de teclado:** Confirmar que `Cmd/Ctrl+C`, `Cmd/Ctrl+V`, `Cmd/Ctrl+X`, `Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z` (o `Ctrl+Y`), `Cmd/Ctrl+S`, `Cmd/Ctrl+P` y `Cmd/Ctrl+Shift+P` se disparan dentro de Monaco (sin ser absorbidos por el shell externo).
- [ ] **Portapapeles bidireccional del SO:** Copiar texto desde una app externa (navegador/notas) y pegar en Monaco; luego copiar desde Monaco y pegar de vuelta en la app externa y en la terminal integrada.

**Notas / Observaciones:** `___________________________________________________________`

---

### Criterio 2 — 5 Extensiones `.vsix` Exactas de Open VSX (Incluyendo 2 Webviews Complejos)

Instalar y activar las **5 extensiones exactas** desde Open VSX (o desde `.vsix` offline) dentro de modo `[ IDE ]`:

| # | ID de Extensión | Categoría | Paso de verificación | Estado |
| :-: | :--- | :--- | :--- | :---: |
| 1 | `esbenp.prettier-vscode` | Formateador | Ejecutar *Format Document* en un archivo `.ts` / `.json` desordenado; el formato se aplica limpiamente. | `[ ] Pass  [ ] Fail` |
| 2 | `dbaeumer.vscode-eslint` | Linter | Abrir un `.ts` con un error de lint intencional; aparecen subrayados y diagnóstico en el panel Problems. | `[ ] Pass  [ ] Fail` |
| 3 | `mhutchie.git-graph` | UI de Git | Abrir *Git Graph: View Git Graph*; el grafo de commits renderiza y hacer clic en un commit abre su diff. | `[ ] Pass  [ ] Fail` |
| 4 | `shd101wyy.markdown-preview-enhanced` | **Webview #1** | Abrir un `.md` con encabezados, bloques de código y tablas → *Open Preview to the Side*. Renderiza sin panel en blanco ni errores CSP y actualiza en vivo al escribir. | `[ ] Pass  [ ] Fail` |
| 5 | `humao.rest-client` | **Webview #2** | Crear `test.http` con `GET https://httpbin.org/get` → clic en *Send Request*. El panel Webview muestra código de estado, headers y cuerpo JSON limpiamente. | `[ ] Pass  [ ] Fail` |

**Notas / Observaciones:** `___________________________________________________________`

---

### Criterio 3 — Terminal `node-pty` / ConPTY: Colores ANSI, UTF-8 y Reflow al Redimensionar

- [ ] **Shell interactivo:** Abrir la terminal integrada en modo `[ IDE ]` (`zsh`/`bash` en macOS/Linux, PowerShell/`cmd` en Windows) y confirmar respuesta inmediata del prompt.
- [ ] **Salida ANSI 256 / TrueColor:** Ejecutar:
  - POSIX: `printf '\e[38;2;255;120;0mTrueColor\e[0m \e[32mGreen\e[0m \e[1;34mBoldBlue\e[0m\n'`
  - PowerShell: `Write-Host "$([char]27)[38;2;255;120;0mTrueColor$([char]27)[0m $([char]27)[32mGreen$([char]27)[0m"`
- [ ] **UTF-8 y acentos:** Imprimir `"Gaolda IDE · José · αβγ · ┌──┐"` y confirmar que los glifos renderizan sin mojibake.
- [ ] **Reflow al redimensionar:** Arrastrar rápidamente el divisor de la terminal y el tamaño de la ventana; verificar que las líneas largas se reacomoden sin congelar el PTY ni imprimir secuencias de escape crudas.

**Notas / Observaciones:** `___________________________________________________________`

---

### Criterio 4 — Selector Nativo de Carpetas, Rutas con Acentos/Espacios, Menús Nativos y Toggle Rápido + Hibernación

- [ ] **Selector nativo de carpetas:** Disparar *Abrir carpeta* / *Agregar repositorio* desde `[ Agentes ]` y *Archivo → Abrir carpeta* desde `[ IDE ]`; confirmar que se abre el diálogo nativo del SO y registra la ruta seleccionada.
- [ ] **Rutas con espacios y acentos:** Registrar y abrir un workspace con espacios y caracteres acentuados:
  - **Windows:** `C:\Users\José\Mi Proyecto`
  - **macOS / Linux:** `/tmp/proyecto con espacios` (y `/tmp/Proyecto José`)
  - Verificar que `gaolda projects list --json` y el explorador `[ IDE ]` muestren la ruta normalizada sin duplicados ni errores al listar archivos.
- [ ] **Menús nativos y ciclo de vida de ventana:** Confirmar que los menús nativos y controles de ventana funcionan limpio; en macOS `×` oculta al Dock y `⌘Q` / Dock → Salir ejecuta `daemon.shutdown` dejando 0 procesos; en Linux y Windows cerrar la app apaga `gaolda-daemon`.
- [ ] **Alternancia rápida `App ↔ IDE ↔ App` + Hibernación:** Cambiar `[ Agentes ] → [ IDE ] → [ Agentes ]` **5 veces seguidas** y luego pulsar **Hibernar IDE**. Confirmar que `gaolda status --json` reporta `ideHost.state === "hibernated"` (`pid: null`), y que volver a `[ IDE ]` realiza un re-arranque limpio single-flight.

**Notas / Observaciones:** `___________________________________________________________`

---

### Criterio 5 — Mediciones RSS con `pnpm bench:ram` (Solo PIDs Propios de Gaolda)

Se miden **únicamente los procesos propios de Gaolda** (`gaolda-daemon`, `gaolda-desktop` / `Gaolda IDE`, backend `packages/theia-ide` y procesos WebView descendientes de Gaolda: `WebKitWebProcess`/`WebKitNetworkProcess`/`WebKitGPUProcess` en Linux, `msedgewebview2` en Windows, `WKWebView` / `com.apple.WebKit.*` en macOS). Los servidores LLM locales (`llama-server`, `ollama`, `lms`) y los servidores de lenguaje del usuario (`tsserver`, `rust-analyzer`, `pyright`, `clangd`, `gopls`, `jdtls`, `eslint_d`) se excluyen automáticamente y se reportan por separado.

> **Nota sobre `launchd` (`ppid=1`) en macOS:** Los helpers XPC de `WKWebView` son lanzados por `launchd` en lugar de ser hijos directos de `Gaolda IDE`. `bench-ram.mjs` los contabiliza automáticamente cuando sus argumentos referencian `com.gaolda.ide` o `Gaolda IDE`; si `ps` los omite, verifica las filas XPC de `Gaolda IDE` en **Monitor de Actividad → Memoria** y súmalas a la RSS medida.

#### Umbrales Perfil Eco en Tauri v2 (`--profile=eco`, por defecto)

| Modo | Comando | Objetivo (`pass`) | Techo duro (`warn`) | RSS Medida (MB) | RSS Excluida (MB) | Estado |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Modo App** | `pnpm bench:ram -- --mode=app` | ≤ 150 MB | ≤ 200 MB | `______ MB` | `______ MB` | `[ ] PASS  [ ] WARN  [ ] FAIL` |
| **Modo IDE** | `pnpm bench:ram -- --mode=ide` | ≤ 420 MB | ≤ 600 MB | `______ MB` | `______ MB` | `[ ] PASS  [ ] WARN  [ ] FAIL` |

#### Umbrales de Referencia Plan B Lazy Electron (`--profile=plan-b`, solo si se evalúa)

| Modo | Comando | Objetivo (`pass`) | Techo duro (`warn`) |
| :--- | :--- | :---: | :---: |
| **Modo App (Plan B)** | `pnpm bench:ram -- --mode=app --profile=plan-b` | ≤ 190 MB | ≤ 240 MB |
| **Modo IDE (Plan B)** | `pnpm bench:ram -- --mode=ide --profile=plan-b` | ≤ 480 MB | ≤ 550 MB |

---

## 2. Tabla de Cierre de Fase 0 y Decisión Binaria (Tauri v2 vs. Plan B Lazy Electron)

**Regla de decisión binaria:**
- **Mantener Tauri v2:** Los Criterios 1–3 pasan (o tienen fix verificado ≤ 3 días) Y el Criterio 5 no excede los techos duros en ese SO.
- **Activar Plan B (*Lazy Electron Shell*, ≤ 240 MB App / ≤ 550 MB IDE):** Algún fallo en los Criterios 1–3 carece de solución limpia ≤ 3 días en ese SO.

| SO / Motor WebView | Tester | Crit 1 (Monaco) | Crit 2 (5 VSIX + 2 Webviews) | Crit 3 (PTY) | Crit 4 (Diálogos / Toggle) | Crit 5 App RSS (MB) | Crit 5 IDE RSS (MB) | Decisión (`Tauri v2` / `Plan B Lazy Electron`) | Firma y Fecha |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **macOS · WKWebView** | Jesús | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ MB` | `___ MB` | `______________________` | `__________` |
| **Linux · WebKitGTK** | QA Compañero 2 | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ MB` | `___ MB` | `______________________` | `__________` |
| **Windows · WebView2** | QA Compañero 3 | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ MB` | `___ MB` | `______________________` | `__________` |

**Decisión Arquitectónica Final:** `[ ] Tauri v2 (Todos los SO)` · `[ ] Híbrido (Tauri v2 + Plan B en SO afectado)` · `[ ] Plan B Lazy Electron (Global)`

---

## 3. Plantilla de Reporte de Bugs de QA (Copiar y Pegar)

Usa esta plantilla directamente o abre un issue con [`.github/ISSUE_TEMPLATE/qa-cross-os-bug.yml`](../../.github/ISSUE_TEMPLATE/qa-cross-os-bug.yml) (`[QA][SO] <resumen breve>`):

```markdown
### Sistema Operativo
<!-- Elige uno: macOS (Apple Silicon / arm64) | macOS (Intel / x64) | Linux (Ubuntu / Debian) | Linux (Fedora / Arch / otro) | Windows 11 (x64) | Windows 10 (x64) -->
- 

### RAM Total y GPU
<!-- Ej. 8 GB RAM, Intel Iris Xe / Apple M1 / RTX 3060 -->
- 

### Modo afectado
<!-- Elige uno: Modo App (Agentes) | Modo IDE (Eclipse Theia) | Model Hub / Hardware Profiler | gaolda CLI / Daemon | Instalador / Empaquetado -->
- 

### Pasos para reproducir
1. Abrir Gaolda IDE...
2. Cambiar a [ IDE ]...
3. Resultado observado vs. esperado:

### Salida de `gaolda status --json` y `pnpm bench:ram` (si aplica)
```shell
# Pega aquí la salida de:
# gaolda status --json
# pnpm bench:ram -- --mode=app --json
# pnpm bench:ram -- --mode=ide --json
```
```
