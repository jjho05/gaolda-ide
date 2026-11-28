# Milestone 1 — Phase 0 Cross-OS Exit Gate & QA Handoff Kit

This checklist is the **mandatory Phase 0 Exit Gate** before unlocking **Plan 02 (Agent Manager & AI Runtime)**. It validates Gaolda IDE's **3-Ring architecture** across all three target desktop webview engines:

| Role | Operating System | WebView Engine | Target Architecture |
| :--- | :--- | :--- | :--- |
| **Jesús** | macOS (Apple Silicon / Intel) | WKWebView | Tauri v2 (`aarch64-apple-darwin` / `x86_64-apple-darwin`) |
| **QA Teammate 2** | Linux (Ubuntu / Debian / Fedora) | WebKitGTK (`webkit2gtk-4.1`) | Tauri v2 (`x86_64-unknown-linux-gnu`) |
| **QA Teammate 3** | Windows 10 / 11 (x64) | Edge WebView2 | Tauri v2 (`x86_64-pc-windows-msvc`) |

> **Exit Gate Rule:** All **5 Criteria** must pass on each OS. If **Criteria 1–3** (Monaco 60fps/clipboard, 5 Open VSX `.vsix` + 2 complex Webviews, `node-pty`/ConPTY terminal) fail on an OS without a clean fix achievable in **≤ 3 days**, activate **Plan B (*Lazy Electron Shell*, ≤ 240 MB App / ≤ 550 MB IDE)** for that OS (or globally) in the Sign-Off Table below. Rings 1 & 2 (`@gaolda/contracts`, `@gaolda/daemon`, `@gaolda/cli`, `@gaolda/theia-ide`) and `@gaolda/app-ui` remain **100% untouched**.

---

## 0. Setup: Milestone 1 Phase 0 Exit Gate (Source Build + Tauri Dev)

> **Scope Note (Milestone 1 vs. Milestone 4):** Standalone zero-Node installers (bundling private Node.js 24 via `bundle.externalBin` and `daemon` / `theia-ide` via `bundle.resources`) belong to **Milestone 4 (`Plan 04`)**. For **Milestone 1 Phase 0 Exit Gate QA**, all macOS, Linux, and Windows testers MUST use the **Source Build + Tauri Dev** workflow below—do NOT download a prebuilt `.AppImage`/`.msi`/`.dmg` preview shell expecting standalone zero-Node boot in Milestone 1.

### A. Primary Milestone 1 QA Run Steps (macOS / Linux / Windows)

Prerequisites on each QA machine:
- **Node.js 24 LTS** + **pnpm 10+** + **Rust (`rustup` / `cargo`)**
- **Linux only:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`
- **Windows only:** Microsoft Edge WebView2 Runtime + Visual Studio C++ Build Tools

Run from the repository root on macOS, Linux, or Windows:

```bash
# 1. Install dependencies and build all workspace packages
pnpm install
pnpm build

# 2. Launch the Tauri v2 dual-mode desktop shell from source
pnpm --filter @gaolda/desktop exec tauri dev
```

In a second terminal (while `tauri dev` is running), verify the Ring 2 daemon CLI and run the RAM benchmark:

```bash
# 3. Verify the Ring 2 persistent daemon status
gaolda status
gaolda status --json

# 4. Benchmark RAM in App Mode (keep Gaolda in [ Agents ] / App mode)
pnpm bench:ram -- --mode=app
pnpm bench:ram -- --mode=app --json

# 5. Switch to [ IDE ] Mode, open a test repo, then benchmark RAM in IDE Mode
pnpm bench:ram -- --mode=ide
pnpm bench:ram -- --mode=ide --json
```

> **Note:** If `gaolda` is not linked globally on `$PATH`, invoke it via `node packages/cli/dist/index.js daemon start` and `node packages/cli/dist/index.js status`. On macOS GUI/dev launches where `nvm`/`fnm` is absent from `/usr/bin:/bin`, `GAOLDA_NODE_BIN` can override Node detection if needed; otherwise Gaolda automatically resolves `/opt/homebrew/bin/node` and `/usr/local/bin/node`.

---

### B. Prebuilt GitHub Release Artifacts (Milestone 4 Standalone Target — Preview Shells Only in M1)

Prebuilt `.dmg` / `.AppImage` / `.deb` / `.msi` artifacts from `.github/workflows/release.yml` are **Milestone 1 Preview Shells only** until **Milestone 4 (`Plan 04`)** bundles private Node.js 24 (`bundle.externalBin`) and `daemon`/`theia-ide` (`bundle.resources`). They will NOT launch `gaolda-daemon` standalone without Node.js 24 + a built workspace (or running `gaolda daemon start` / setting `GAOLDA_DAEMON_BIN`).

If explicitly smoke-testing an unsigned Milestone 1 preview shell on a machine that already has Node 24 + built workspace:

- **macOS (`.dmg`)**: Clear Gatekeeper quarantine before launch:
  ```bash
  xattr -cr "/Applications/Gaolda IDE.app"
  open "/Applications/Gaolda IDE.app"
  ```
- **Linux (`.AppImage` / `.deb`)**:
  ```bash
  chmod +x Gaolda-IDE-*.AppImage && ./Gaolda-IDE-*.AppImage
  # or: sudo dpkg -i gaolda-ide_*.deb && sudo apt-get install -f
  ```
- **Windows (`.msi` / `.exe`)**:
  ```powershell
  Unblock-File .\Gaolda-IDE-*.msi
  ```
  When **Windows Defender SmartScreen** shows *"Windows protected your PC"*, click **More info** → **Run anyway**.

---

## 1. Phase 0 Exit Gate Criteria (Test All 5 Per OS)

### Criterion 1 — 60fps Monaco Editor, Native Shortcuts & Clipboard

- [ ] **Smooth 60fps editing:** Open a 1,000+ line `.ts` or `.rs` file in `[ IDE ]` mode; type rapidly and scroll continuously with trackpad/mouse wheel without frame drops or input lag.
- [ ] **Native keyboard shortcuts:** Verify `Cmd/Ctrl+C`, `Cmd/Ctrl+V`, `Cmd/Ctrl+X`, `Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z` (or `Ctrl+Y`), `Cmd/Ctrl+S`, `Cmd/Ctrl+P`, and `Cmd/Ctrl+Shift+P` trigger inside Monaco (not swallowed by the outer shell).
- [ ] **Bidirectional OS clipboard:** Copy text from an external app (browser/notes) and paste into Monaco, then copy from Monaco and paste back into the external app and into the integrated terminal.

**Notes / Observations:** `___________________________________________________________`

---

### Criterion 2 — 5 Exact Open VSX `.vsix` Extensions (Including 2 Complex Webviews)

Install and activate all **5 exact extensions** from the Open VSX Extensions view inside `[ IDE ]` mode:

| # | Extension ID | Category | Verification Step | Pass / Fail |
| :-: | :--- | :--- | :--- | :---: |
| 1 | `esbenp.prettier-vscode` | Formatter | Run *Format Document* on an unformatted `.ts` / `.json` file; formatting applies cleanly. | `[ ] Pass  [ ] Fail` |
| 2 | `dbaeumer.vscode-eslint` | Linter | Open a `.ts` file with an intentional lint error; squiggles and Problems panel diagnostic appear. | `[ ] Pass  [ ] Fail` |
| 3 | `mhutchie.git-graph` | Git UI | Open *Git Graph: View Git Graph*; commit graph renders and clicking a commit opens its diff. | `[ ] Pass  [ ] Fail` |
| 4 | `shd101wyy.markdown-preview-enhanced` | **Webview #1** | Open a `.md` file with headings, code blocks, and tables → *Open Preview to the Side*. Preview renders without blank panel or CSP errors and live-updates as you type. | `[ ] Pass  [ ] Fail` |
| 5 | `humao.rest-client` | **Webview #2** | Create `test.http` with `GET https://httpbin.org/get` → click *Send Request*. Response Webview pane renders status, headers, and JSON body cleanly. | `[ ] Pass  [ ] Fail` |

**Notes / Observations:** `___________________________________________________________`

---

### Criterion 3 — `node-pty` / ConPTY Terminal ANSI Colors, UTF-8 & Resize Reflow

- [ ] **Interactive shell:** Open the integrated terminal in `[ IDE ]` mode (`zsh`/`bash` on macOS/Linux, PowerShell/`cmd` on Windows) and verify prompt responsiveness.
- [ ] **ANSI 256 / TrueColor output:** Run:
  - POSIX: `printf '\e[38;2;255;120;0mTrueColor\e[0m \e[32mGreen\e[0m \e[1;34mBoldBlue\e[0m\n'`
  - PowerShell: `Write-Host "$([char]27)[38;2;255;120;0mTrueColor$([char]27)[0m $([char]27)[32mGreen$([char]27)[0m"`
- [ ] **UTF-8 & accents:** Output `"Gaolda IDE · José · αβγ · ┌──┐"` and confirm glyphs render without mojibake.
- [ ] **Resize reflow:** Drag-resize the terminal split and outer window rapidly back and forth; verify long wrapped lines reflow cleanly and the PTY does not freeze or emit raw escape garbage.

**Notes / Observations:** `___________________________________________________________`

---

### Criterion 4 — Native Folder Picker, Accented/Spaced Paths, Native Menus & Rapid Mode Toggle + Hibernate

- [ ] **Native folder picker dialog:** Trigger *Open Folder* / *Register Project* from `[ App ]` mode and *File → Open Folder* from `[ IDE ]` mode; verify the native OS file dialog opens and returns the selected path.
- [ ] **Paths with spaces & accents:** Register and open a workspace containing spaces and accented characters:
  - **Windows:** `C:\Users\José\Mi Proyecto`
  - **macOS / Linux:** `/tmp/proyecto con espacios` (and `/tmp/Proyecto José`)
  - Verify `gaolda projects list --json` and `[ IDE ]` explorer show the normalized path identically without duplicate project entries or broken file tree loading.
- [ ] **Native menus & window lifecycle:** Verify native top menu bar / window controls (minimize, maximize, quit) work cleanly without leaving orphaned `gaolda-daemon` or Theia processes when not intended.
- [ ] **Rapid `App ↔ IDE ↔ App` toggle + Hibernate:** Switch `[ App ] → [ IDE ] → [ App ]` **5 times in rapid succession**, then trigger **Hibernate IDE**. Confirm `gaolda status --json` reports `ideHost.state === "hibernated"` (`pid: null`), and switching back to `[ IDE ]` performs a clean single-flight relaunch.

**Notes / Observations:** `___________________________________________________________`

---

### Criterion 5 — `pnpm bench:ram` RSS Measurements (Gaolda Own PIDs Only)

Measure **only Gaolda's own processes** (`gaolda-daemon`, `gaolda-desktop` / `Gaolda IDE`, `packages/theia-ide` backend, and Gaolda-descendant WebView helpers: Linux `WebKitWebProcess` / `WebKitNetworkProcess` / `WebKitGPUProcess`, Windows `msedgewebview2`, macOS `WKWebView` / `com.apple.WebKit.{WebContent,Networking,GPU}`). Local LLM servers (`llama-server`, `ollama`, `lms`) and user language servers (`tsserver`, `rust-analyzer`, `pyright`, `clangd`, `gopls`, `jdtls`, `eslint_d`) are automatically excluded and reported separately.

> **macOS `launchd` (`ppid=1`) Caveat:** On macOS, `WKWebView` XPC helpers (`com.apple.WebKit.WebContent`, `com.apple.WebKit.Networking`, `com.apple.WebKit.GPU`) are launched by `launchd` (`ppid=1`) rather than as direct children of `Gaolda IDE`. `bench-ram.mjs` counts them automatically when their command arguments reference `com.gaolda.ide` or `Gaolda IDE`; if `ps` omits those identifiers, verify the `Gaolda IDE` WebContent/Networking/GPU XPC rows in **Activity Monitor → Memory** and add them to your measured RSS.

#### Tauri v2 Eco Profile Thresholds (`--profile=eco`, default)

| Mode | Command | Target (`pass`) | Hard Max (`warn` ceiling) | Measured RSS (MB) | Excluded RSS (MB) | Status |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **App Mode** | `pnpm bench:ram -- --mode=app` | ≤ 150 MB | ≤ 200 MB | `______ MB` | `______ MB` | `[ ] PASS  [ ] WARN  [ ] FAIL` |
| **IDE Mode** | `pnpm bench:ram -- --mode=ide` | ≤ 420 MB | ≤ 600 MB | `______ MB` | `______ MB` | `[ ] PASS  [ ] WARN  [ ] FAIL` |

#### Plan B Lazy Electron Reference Thresholds (`--profile=plan-b`, if evaluated)

| Mode | Command | Target (`pass`) | Hard Max (`warn` ceiling) |
| :--- | :--- | :---: | :---: |
| **App Mode (Plan B)** | `pnpm bench:ram -- --mode=app --profile=plan-b` | ≤ 190 MB | ≤ 240 MB |
| **IDE Mode (Plan B)** | `pnpm bench:ram -- --mode=ide --profile=plan-b` | ≤ 480 MB | ≤ 550 MB |

---

## 2. Phase 0 Sign-Off & Binary Decision Table (Tauri v2 vs. Plan B Lazy Electron)

**Binary Decision Rule (before starting Plan 02):**
- **Keep Tauri v2:** Criteria 1–3 pass (or have a verified ≤ 3-day fix) AND Criterion 5 does not exceed hard limits on the OS.
- **Activate Plan B (*Lazy Electron Shell*, ≤ 240 MB App / ≤ 550 MB IDE):** Any Criterion 1–3 failure lacks a clean ≤ 3-day fix on that OS. Record per-OS or global decision below.

| OS / WebView Engine | Tester | Crit 1 (Monaco) | Crit 2 (5 VSIX + 2 Webviews) | Crit 3 (PTY) | Crit 4 (Dialogs / Toggle) | Crit 5 App RSS (MB) | Crit 5 IDE RSS (MB) | Decision (`Tauri v2` / `Plan B Lazy Electron`) | Sign-Off & Date |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **macOS · WKWebView** | Jesús | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ MB` | `___ MB` | `______________________` | `__________` |
| **Linux · WebKitGTK** | QA Teammate 2 | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ MB` | `___ MB` | `______________________` | `__________` |
| **Windows · WebView2** | QA Teammate 3 | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `[ ] P [ ] F` | `___ MB` | `___ MB` | `______________________` | `__________` |

**Final Architecture Lock for Plan 02:** `[ ] Tauri v2 (All OS)` · `[ ] Hybrid (Tauri v2 + Plan B on affected OS)` · `[ ] Plan B Lazy Electron (Global)`

---

## 3. Copy-Paste QA Bug Report Template

Use this template directly or file via GitHub Issue template [`.github/ISSUE_TEMPLATE/qa-cross-os-bug.yml`](../../.github/ISSUE_TEMPLATE/qa-cross-os-bug.yml) (`[QA][OS] <short summary>`):

```markdown
### Sistema Operativo
<!-- Elige uno: macOS (Apple Silicon / arm64) | macOS (Intel / x64) | Linux (Ubuntu / Debian) | Linux (Fedora / Arch / otro) | Windows 11 (x64) | Windows 10 (x64) -->
- 

### RAM Total y GPU
<!-- Ej. 8 GB RAM, Intel Iris Xe / Apple M1 / RTX 3060 -->
- 

### Modo afectado
<!-- Elige uno: Modo App (Agent Manager) | Modo IDE (Eclipse Theia) | Model Hub / Hardware Profiler | gaolda CLI / Daemon | Instalador / Empaquetado -->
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
