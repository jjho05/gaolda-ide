# Gaolda IDE: instalador de un clic para Windows.
# Descarga el instalador mas reciente desde GitHub Releases y lo ejecuta.
#
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\install\install-windows.ps1 [-DryRun] [-Msi]
#   -DryRun  Solo muestra que archivo se descargaria, sin descargar ni instalar.
#   -Msi     Usa el instalador .msi en lugar del .exe.
# Variables opcionales:
#   GAOLDA_REPO           Repositorio owner/nombre (por defecto jjho05/gaolda-ide).
#   GAOLDA_RELEASES_FILE  Ruta a un JSON local de releases (para pruebas sin internet).

param(
  [switch]$DryRun,
  [switch]$Msi
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:GAOLDA_REPO) { $env:GAOLDA_REPO } else { "jjho05/gaolda-ide" }
$ReleasesPage = "https://github.com/$Repo/releases"

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Stop-WithHelp([string]$Text) {
  Write-Host ""
  Write-Host "ERROR: $Text" -ForegroundColor Red
  Write-Host "Puedes descargar el instalador a mano en: $ReleasesPage"
  Write-Host "O compilar desde el codigo fuente siguiendo INSTALAR.md."
  exit 1
}

Write-Host ""
Write-Host "  Gaolda IDE - Instalador para Windows" -ForegroundColor White
Write-Host ""

# 1. Arquitectura del equipo
$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($arch -eq "ARM64") {
  $archPattern = "(arm64|aarch64)"
  $archLabel = "ARM64"
} else {
  $archPattern = "(x64|amd64|x86_64)"
  $archLabel = "x64"
}
Write-Step "Equipo detectado: Windows $archLabel"

# 2. Lista de releases publicadas (la mas reciente primero, incluye pre-releases)
Write-Step "Buscando la version mas reciente en $ReleasesPage"
try {
  if ($env:GAOLDA_RELEASES_FILE) {
    $releases = Get-Content -Raw -Encoding UTF8 $env:GAOLDA_RELEASES_FILE | ConvertFrom-Json
  } else {
    $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases?per_page=20" `
      -Headers @{ "User-Agent" = "gaolda-installer"; "Accept" = "application/vnd.github+json" }
  }
} catch {
  Stop-WithHelp "No se pudo consultar GitHub. Revisa tu conexion a internet. Detalle: $($_.Exception.Message)"
}

$extension = if ($Msi) { "\.msi$" } else { "-setup\.exe$" }
$asset = $null
$release = $null
foreach ($r in @($releases)) {
  if ($r.draft) { continue }
  $asset = @($r.assets) | Where-Object { $_.name -match $extension -and $_.name -match $archPattern } | Select-Object -First 1
  if (-not $asset -and -not $Msi) {
    # Si no hay .exe para esta arquitectura, intenta con el .msi
    $asset = @($r.assets) | Where-Object { $_.name -match "\.msi$" -and $_.name -match $archPattern } | Select-Object -First 1
  }
  if ($asset) { $release = $r; break }
}

if (-not $asset) {
  Stop-WithHelp "Todavia no hay un instalador publicado para Windows $archLabel."
}

Write-Step "Version encontrada: $($release.tag_name)"
Write-Step "Archivo: $($asset.name)"

if ($DryRun) {
  Write-Host ""
  Write-Host "[Prueba] Se descargaria: $($asset.browser_download_url)"
  exit 0
}

# 3. Descarga
$dest = Join-Path $env:TEMP $asset.name
Write-Step "Descargando (puede tardar unos minutos)..."
try {
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $dest -UseBasicParsing `
    -Headers @{ "User-Agent" = "gaolda-installer" }
} catch {
  Stop-WithHelp "La descarga fallo. Detalle: $($_.Exception.Message)"
}

# 4. Instalacion: se abre el asistente normal de Windows
Write-Step "Abriendo el instalador. Sigue los pasos en pantalla."
Write-Host "    Si aparece SmartScreen: 'Mas informacion' -> 'Ejecutar de todas formas'." -ForegroundColor Yellow
if ($dest -match "\.msi$") {
  $p = Start-Process -FilePath "msiexec.exe" -ArgumentList "/i `"$dest`"" -Wait -PassThru
} else {
  $p = Start-Process -FilePath $dest -Wait -PassThru
}

if ($p.ExitCode -ne 0) {
  Stop-WithHelp "El instalador termino con el codigo $($p.ExitCode)."
}

Write-Host ""
Write-Host "Listo: Gaolda IDE quedo instalado. Buscalo en el menu Inicio como 'Gaolda IDE'." -ForegroundColor Green
