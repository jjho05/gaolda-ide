# Instalar Gaolda IDE

Gaolda IDE funciona en **Windows, macOS y Linux**. Hay tres formas de instalarlo; la más rápida es la opción 1.

| Opción | Para quién | Qué necesitas |
|---|---|---|
| 1. Descargar el instalador | Cualquier persona | Solo un navegador |
| 2. Instalador de un clic desde el ZIP | Quien descargó el repositorio en ZIP | Internet |
| 3. Compilar desde el código | Desarrolladores | Node.js 22+, pnpm 10+ y Rust |

---

## Opción 1: descargar el instalador

Entra a **[Releases](https://github.com/jjho05/gaolda-ide/releases)** y descarga el archivo de tu sistema:

| Sistema | Archivo | Cómo instalar |
|---|---|---|
| Windows (x64 o ARM64) | `..._x64-setup.exe` o `.msi` | Doble clic y sigue el asistente |
| macOS Apple Silicon (M1, M2, M3, M4) | `..._aarch64.dmg` | Abre el `.dmg` y arrastra **Gaolda IDE** a **Aplicaciones** |
| macOS Intel | `..._x64.dmg` | Igual que el anterior |
| Linux (Ubuntu, Debian) | `..._amd64.deb` | `sudo apt install ./Gaolda*.deb` |
| Linux (Fedora, RHEL, openSUSE) | `...x86_64.rpm` | `sudo dnf install ./Gaolda*.rpm` |
| Linux (cualquier distribución) | `..._amd64.AppImage` (si está publicado) | `chmod +x Gaolda*.AppImage` y luego `./Gaolda*.AppImage` |

En equipos ARM con Linux, busca los archivos con `aarch64` o `arm64` en el nombre.

---

## Opción 2: instalador de un clic desde el ZIP

1. En la página del repositorio, haz clic en **Code → Download ZIP**.
2. Descomprime el ZIP.
3. Abre la carpeta y ejecuta el instalador de tu sistema:

| Sistema | Archivo | Cómo ejecutarlo |
|---|---|---|
| Windows | `INSTALAR-Windows.bat` | Doble clic |
| macOS | `INSTALAR-Mac.command` | Clic derecho → **Abrir** (la primera vez) |
| Linux | `INSTALAR-Linux.sh` | En una terminal: `bash INSTALAR-Linux.sh` |

El instalador detecta tu sistema y tu procesador, descarga la versión más reciente desde Releases, la instala y abre Gaolda IDE.

- **Linux:** por defecto instala la AppImage en tu usuario, sin `sudo`. Si no hay AppImage publicada, instala el paquete de tu sistema: `.deb` con apt o `.rpm` con dnf, yum o zypper (pide tu contraseña). Para elegir el formato, usa `--appimage`, `--deb` o `--rpm`.
- **Probar sin instalar nada:** agrega `--dry-run` (Mac y Linux) o `-DryRun` (Windows) para ver qué archivo se descargaría.

> El ZIP del repositorio contiene el código fuente, no la aplicación compilada. Por eso el instalador de un clic descarga la aplicación ya lista desde Releases. Si todavía no hay ninguna versión publicada, te lo indicará; en ese caso usa la opción 3.

---

## Opción 3: compilar desde el código

Requisitos: **Node.js 22 o superior**, **pnpm 10 o superior** (`corepack enable`) y **Rust** (`rustup`). En Linux también necesitas las dependencias de Tauri:

```bash
sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

```bash
pnpm install
pnpm build

# Abrir en modo desarrollo
pnpm --filter @gaolda/desktop exec tauri dev

# O generar el instalador de tu sistema
pnpm run release:stage
pnpm --filter @gaolda/desktop exec tauri build --config src-tauri/tauri.standalone.conf.json
```

Los instaladores generados quedan en `apps/desktop/src-tauri/target/release/bundle/`.

---

## Primera apertura (aplicación sin firma comercial)

Gaolda IDE todavía no está firmado con certificados de Apple ni de Microsoft, así que el sistema puede mostrar una advertencia la primera vez:

- **Windows:** en SmartScreen, haz clic en **Más información → Ejecutar de todas formas**.
- **macOS:** si dice que la app está dañada o que no se puede abrir, ejecuta `xattr -cr "/Applications/Gaolda IDE.app"` o haz clic derecho → **Abrir**. El instalador de un clic ya hace esto por ti.
- **Linux (AppImage):** si no abre, instala FUSE 2: `sudo apt install libfuse2` (Ubuntu 22.04 o superior).

---

## Para quienes mantienen el repositorio: publicar una versión

Los instaladores los compila GitHub Actions con el flujo [`release.yml`](.github/workflows/release.yml), para los 3 sistemas y 6 arquitecturas. Hay dos formas de lanzarlo:

- **Desde GitHub:** pestaña **Actions → Release Gaolda IDE → Run workflow**.
- **Con una etiqueta:** `git tag v0.1.0-alpha.1 && git push origin v0.1.0-alpha.1`.

Cuando termina, los archivos aparecen en Releases y los instaladores de un clic los encuentran solos.
