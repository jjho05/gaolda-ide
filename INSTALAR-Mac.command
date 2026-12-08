#!/usr/bin/env bash
# Gaolda IDE - doble clic para instalar en macOS.
# Descarga el .dmg mas reciente desde GitHub Releases, copia la app a Aplicaciones y la abre.
#
# Uso:  bash INSTALAR-Mac.command [--dry-run]
# Variables opcionales:
#   GAOLDA_REPO           Repositorio owner/nombre (por defecto jjho05/gaolda-ide).
#   GAOLDA_RELEASES_FILE  Ruta a un JSON local de releases (para pruebas sin internet).
#   GAOLDA_ARCH           Forzar arquitectura: arm64 o x86_64 (para pruebas).

set -euo pipefail

REPO="${GAOLDA_REPO:-jjho05/gaolda-ide}"
RELEASES_PAGE="https://github.com/${REPO}/releases"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

step() { printf '\033[36m==> %s\033[0m\n' "$1"; }
fail() {
  printf '\n\033[31mERROR: %s\033[0m\n' "$1"
  echo "Puedes descargar el instalador a mano en: ${RELEASES_PAGE}"
  echo "O compilar desde el codigo fuente siguiendo INSTALAR.md."
  [ "$DRY_RUN" = 1 ] || { echo; read -r -p "Presiona Enter para cerrar..." _ || true; }
  exit 1
}

echo
echo "  Gaolda IDE - Instalador para macOS"
echo

# 1. Arquitectura (detecta Apple Silicon aunque la terminal corra con Rosetta)
ARCH="${GAOLDA_ARCH:-$(uname -m)}"
if [ -z "${GAOLDA_ARCH:-}" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
  ARCH="arm64"
fi
case "$ARCH" in
  arm64|aarch64) PATTERN='(aarch64|arm64)'; LABEL="Apple Silicon" ;;
  x86_64|amd64)  PATTERN='(x64|x86_64|amd64)'; LABEL="Intel" ;;
  *) fail "Arquitectura no soportada: $ARCH" ;;
esac
step "Equipo detectado: Mac ${LABEL}"

# 2. Releases publicadas (la mas reciente primero)
step "Buscando la version mas reciente en ${RELEASES_PAGE}"
if [ -n "${GAOLDA_RELEASES_FILE:-}" ]; then
  JSON="$(cat "$GAOLDA_RELEASES_FILE")"
else
  JSON="$(curl -fsSL -H 'User-Agent: gaolda-installer' "https://api.github.com/repos/${REPO}/releases?per_page=20")" \
    || fail "No se pudo consultar GitHub. Revisa tu conexion a internet."
fi

URL="$(printf '%s' "$JSON" | grep -oE '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' \
  | sed -E 's/.*"(https[^"]+)"$/\1/' | grep -iE "${PATTERN}[^/]*\.dmg$" | head -n 1 || true)"
[ -n "$URL" ] || fail "Todavia no hay un instalador publicado para Mac ${LABEL}."

FILE="$(basename "$URL")"
step "Archivo: ${FILE}"

if [ "$DRY_RUN" = 1 ]; then
  echo
  echo "[Prueba] Se descargaria: ${URL}"
  exit 0
fi

# 3. Descarga
TMP="$(mktemp -d)"
trap 'hdiutil detach "$TMP/mnt" -quiet >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
step "Descargando (puede tardar unos minutos)..."
curl -fL --progress-bar -H 'User-Agent: gaolda-installer' -o "$TMP/$FILE" "$URL" || fail "La descarga fallo."

# 4. Montar el .dmg y copiar la app
step "Instalando..."
mkdir -p "$TMP/mnt"
hdiutil attach "$TMP/$FILE" -nobrowse -quiet -mountpoint "$TMP/mnt" || fail "No se pudo abrir el archivo .dmg."
APP_SRC="$(find "$TMP/mnt" -maxdepth 1 -name '*.app' -print -quit)"
[ -n "$APP_SRC" ] || fail "El .dmg no contiene una aplicacion."
APP_NAME="$(basename "$APP_SRC")"

DEST_DIR="/Applications"
[ -w "$DEST_DIR" ] || { DEST_DIR="$HOME/Applications"; mkdir -p "$DEST_DIR"; }
rm -rf "${DEST_DIR:?}/$APP_NAME"
cp -R "$APP_SRC" "$DEST_DIR/"
hdiutil detach "$TMP/mnt" -quiet || true

# La app no esta firmada por Apple: se quita la marca de cuarentena para que abra.
xattr -cr "$DEST_DIR/$APP_NAME" 2>/dev/null || true

echo
printf '\033[32mListo: %s quedo instalado en %s.\033[0m\n' "$APP_NAME" "$DEST_DIR"
step "Abriendo Gaolda IDE..."
open "$DEST_DIR/$APP_NAME"
