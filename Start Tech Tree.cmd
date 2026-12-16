@echo off
setlocal
title Stellaris Tech Tree Viewer
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.13 or newer, then try again.
  pause
  exit /b 1
)
node server.mjs --open
if errorlevel 1 pause
