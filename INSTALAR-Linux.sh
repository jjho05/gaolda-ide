#!/usr/bin/env bash
# Gaolda IDE - instalador para Linux.
# Descarga la version mas reciente desde GitHub Releases.
#
# Uso:  bash INSTALAR-Linux.sh             (automatico: AppImage sin sudo; si no hay, .deb o .rpm)
#       bash INSTALAR-Linux.sh --appimage  (solo AppImage en tu usuario, sin sudo)
#       bash INSTALAR-Linux.sh --deb       (paquete .deb con apt, pide sudo; Ubuntu/Debian)
#       bash INSTALAR-Linux.sh --rpm       (paquete .rpm con dnf/yum/zypper, pide sudo; Fedora/openSUSE)
#       bash INSTALAR-Linux.sh --dry-run   (solo muestra que se descargaria)
# Variables opcionales:
#   GAOLDA_REPO           Repositorio owner/nombre (por defecto jjho05/gaolda-ide).
#   GAOLDA_RELEASES_FILE  Ruta a un JSON local de releases (para pruebas sin internet).
#   GAOLDA_ARCH           Forzar arquitectura: x86_64 o aarch64 (para pruebas).
#   GAOLDA_PKG_MANAGER    Forzar gestor de paquetes: apt-get, dnf, yum o zypper (para pruebas).

set -euo pipefail

REPO="${GAOLDA_REPO:-jjho05/gaolda-ide}"
RELEASES_PAGE="https://github.com/${REPO}/releases"
MODE="auto"
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --appimage) MODE="appimage" ;;
    --deb) MODE="deb" ;;
    --rpm) MODE="rpm" ;;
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

# 1. Arquitectura y gestor de paquetes
ARCH="${GAOLDA_ARCH:-$(uname -m)}"
case "$ARCH" in
  x86_64|amd64)  PATTERN='(amd64|x86_64|x64)'; LABEL="x64" ;;
  aarch64|arm64) PATTERN='(aarch64|arm64)'; LABEL="ARM64" ;;
  *) fail "Arquitectura no soportada: $ARCH" ;;
esac

PM="${GAOLDA_PKG_MANAGER:-}"
if [ -z "$PM" ]; then
  for candidate in apt-get dnf zypper yum; do
    if command -v "$candidate" >/dev/null 2>&1; then PM="$candidate"; break; fi
  done
fi
step "Equipo detectado: Linux ${LABEL} (formato: ${MODE}${PM:+, gestor: ${PM}})"

command -v curl >/dev/null 2>&1 || fail "Necesitas curl. Instalalo con el gestor de paquetes de tu sistema."

# 2. Releases publicadas (la mas reciente primero)
step "Buscando la version mas reciente en ${RELEASES_PAGE}"
if [ -n "${GAOLDA_RELEASES_FILE:-}" ]; then
  JSON="$(cat "$GAOLDA_RELEASES_FILE")"
else
  JSON="$(curl -fsSL -H 'User-Agent: gaolda-installer' "https://api.github.com/repos/${REPO}/releases?per_page=20")" \
    || fail "No se pudo consultar GitHub. Revisa tu conexion a internet."
fi

ext_for() {
  case "$1" in
    appimage) echo '\.AppImage$' ;;
    deb) echo '\.deb$' ;;
    rpm) echo '\.rpm$' ;;
  esac
}
pick_url() {
  printf '%s' "$JSON" | grep -oE '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' \
    | sed -E 's/.*"(https[^"]+)"$/\1/' | grep -iE "${PATTERN}[^/]*$(ext_for "$1")" | head -n 1 || true
}

if [ "$MODE" = "auto" ]; then
  MODE="appimage"
  URL="$(pick_url appimage)"
  if [ -z "$URL" ]; then
    case "$PM" in
      apt-get) MODE="deb" ;;
      dnf|yum|zypper) MODE="rpm" ;;
    esac
    if [ "$MODE" != "appimage" ]; then
      step "No hay AppImage publicada; se usara el paquete .${MODE} de tu sistema."
      URL="$(pick_url "$MODE")"
    else
      fail "No hay AppImage publicada para Linux ${LABEL} y no se encontro apt, dnf, yum ni zypper para instalar el paquete .deb o .rpm."
    fi
  fi
else
  URL="$(pick_url "$MODE")"
fi
[ -n "$URL" ] || fail "Todavia no hay un instalador ${MODE} publicado para Linux ${LABEL}."

FILE="$(basename "$URL")"
step "Archivo: ${FILE}"

if [ "$DRY_RUN" = 1 ]; then
  echo
  echo "[Prueba] Se descargaria: ${URL}"
  exit 0
fi

# Comprobar el gestor de paquetes antes de descargar
case "$MODE" in
  deb) [ "$PM" = "apt-get" ] || fail "El paquete .deb necesita apt (Ubuntu/Debian). Prueba con --rpm o --appimage." ;;
  rpm) case "$PM" in dnf|yum|zypper) ;; *) fail "El paquete .rpm necesita dnf, yum o zypper (Fedora/openSUSE). Prueba con --deb o --appimage." ;; esac ;;
esac

# 3. Descarga
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
step "Descargando (puede tardar unos minutos)..."
curl -fL --progress-bar -H 'User-Agent: gaolda-installer' -o "$TMP/$FILE" "$URL" || fail "La descarga fallo."

# 4. Instalacion
if [ "$MODE" = "deb" ] || [ "$MODE" = "rpm" ]; then
  step "Instalando el paquete .${MODE} (se pedira tu contrasena)..."
  case "$PM" in
    apt-get) sudo apt-get install -y "$TMP/$FILE" ;;
    dnf|yum) sudo "$PM" install -y "$TMP/$FILE" ;;
    zypper) sudo zypper --non-interactive install --allow-unsigned-rpm "$TMP/$FILE" ;;
  esac || fail "${PM} no pudo instalar el paquete."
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
echo "Si no abre, instala FUSE 2 (Ubuntu 22.04+: sudo apt install libfuse2)"
echo "o usa el paquete de tu sistema: bash INSTALAR-Linux.sh --deb (Ubuntu/Debian) o --rpm (Fedora/openSUSE)"
step "Abriendo Gaolda IDE..."
nohup "$APP_DIR/Gaolda-IDE.AppImage" >/dev/null 2>&1 &
