@echo off
title Reborn DB - make a share zip
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
echo Updating data first so your friend gets the newest units...
node sync.js
echo.
node make-share-zip.js
if not errorlevel 1 explorer "%~dp0share"
pause
