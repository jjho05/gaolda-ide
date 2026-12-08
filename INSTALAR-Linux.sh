#!/usr/bin/env bash
# Gaolda IDE - instalador para Linux.
# Descarga la version mas reciente desde GitHub Releases.
#
# Uso:  bash INSTALAR-Linux.sh            (AppImage en tu usuario, sin sudo)
#       bash INSTALAR-Linux.sh --deb      (paquete .deb con apt, pide sudo; Ubuntu/Debian)
#       bash INSTALAR-Linux.sh --dry-run  (solo muestra que se descargaria)
# Variables opcionales:
#   GAOLDA_REPO           Repositorio owner/nombre (por defecto jjho05/gaolda-ide).
#   GAOLDA_RELEASES_FILE  Ruta a un JSON local de releases (para pruebas sin internet).
#   GAOLDA_ARCH           Forzar arquitectura: x86_64 o aarch64 (para pruebas).

set -euo pipefail

REPO="${GAOLDA_REPO:-jjho05/gaolda-ide}"
RELEASES_PAGE="https://github.com/${REPO}/releases"
MODE="appimage"
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --deb) MODE="deb" ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "Opcion desconocida: $arg"; exit 2 ;;
  esac
done

step() { printf '\033[36m==> %s\033[0m\n' "$1"; }
fail() {
  printf '\n\033[31mERROR: %s\033[0m\n' "$1"
  echo "Puedes descargar el instalador a mano en: ${RELEASES_PAGE}"
  echo "O compilar desde el codigo fuente siguiendo INSTALAR.md."
  exit 1
}

echo
echo "  Gaolda IDE - Instalador para Linux"
echo

# 1. Arquitectura
ARCH="${GAOLDA_ARCH:-$(uname -m)}"
case "$ARCH" in
  x86_64|amd64)  PATTERN='(amd64|x86_64|x64)'; LABEL="x64" ;;
  aarch64|arm64) PATTERN='(aarch64|arm64)'; LABEL="ARM64" ;;
  *) fail "Arquitectura no soportada: $ARCH" ;;
esac
if [ "$MODE" = "deb" ]; then EXT='\.deb$'; else EXT='\.AppImage$'; fi
step "Equipo detectado: Linux ${LABEL} (formato: ${MODE})"

command -v curl >/dev/null 2>&1 || fail "Necesitas curl. Instalalo con: sudo apt install curl"

# 2. Releases publicadas (la mas reciente primero)
step "Buscando la version mas reciente en ${RELEASES_PAGE}"
if [ -n "${GAOLDA_RELEASES_FILE:-}" ]; then
  JSON="$(cat "$GAOLDA_RELEASES_FILE")"
else
  JSON="$(curl -fsSL -H 'User-Agent: gaolda-installer' "https://api.github.com/repos/${REPO}/releases?per_page=20")" \
    || fail "No se pudo consultar GitHub. Revisa tu conexion a internet."
fi

URL="$(printf '%s' "$JSON" | grep -oE '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' \
  | sed -E 's/.*"(https[^"]+)"$/\1/' | grep -iE "${PATTERN}[^/]*${EXT}" | head -n 1 || true)"
[ -n "$URL" ] || fail "Todavia no hay un instalador ${MODE} publicado para Linux ${LABEL}."

FILE="$(basename "$URL")"
step "Archivo: ${FILE}"

if [ "$DRY_RUN" = 1 ]; then
  echo
  echo "[Prueba] Se descargaria: ${URL}"
  exit 0
fi

# 3. Descarga
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
step "Descargando (puede tardar unos minutos)..."
curl -fL --progress-bar -H 'User-Agent: gaolda-installer' -o "$TMP/$FILE" "$URL" || fail "La descarga fallo."

# 4. Instalacion
if [ "$MODE" = "deb" ]; then
  command -v apt-get >/dev/null 2>&1 || fail "El modo --deb necesita apt (Ubuntu/Debian). Usa el modo AppImage."
  step "Instalando el paquete .deb (se pedira tu contrasena)..."
  sudo apt-get install -y "$TMP/$FILE" || fail "apt no pudo instalar el paquete."
  echo
  printf '\033[32mListo: Gaolda IDE quedo instalado. Buscalo en tu menu de aplicaciones.\033[0m\n'
  exit 0
fi

APP_DIR="$HOME/.local/share/gaolda-ide"
BIN_DIR="$HOME/.local/bin"
mkdir -p "$APP_DIR" "$BIN_DIR" "$HOME/.local/share/applications"
install -m 755 "$TMP/$FILE" "$APP_DIR/Gaolda-IDE.AppImage"
ln -sf "$APP_DIR/Gaolda-IDE.AppImage" "$BIN_DIR/gaolda-ide"

cat > "$HOME/.local/share/applications/gaolda-ide.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Gaolda IDE
Comment=Entorno de desarrollo agentico local-first
Exec=$APP_DIR/Gaolda-IDE.AppImage %F
Terminal=false
Categories=Development;IDE;
DESKTOP

echo
printf '\033[32mListo: Gaolda IDE quedo instalado en %s.\033[0m\n' "$APP_DIR"
echo "Abrelo desde tu menu de aplicaciones o con el comando: gaolda-ide"
echo "Si no abre, instala FUSE 2 (Ubuntu 22.04+: sudo apt install libfuse2) o usa: bash INSTALAR-Linux.sh --deb"
step "Abriendo Gaolda IDE..."
nohup "$APP_DIR/Gaolda-IDE.AppImage" >/dev/null 2>&1 &
