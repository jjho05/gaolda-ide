@echo off
rem Gaolda IDE - doble clic para instalar en Windows.
rem Descarga el instalador mas reciente desde GitHub Releases y lo abre.
title Instalador de Gaolda IDE
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install\install-windows.ps1" %*
echo.
pause
