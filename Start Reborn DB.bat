@echo off
title Reborn DB
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)

echo Checking for new units, items and art...
node sync.js
if errorlevel 1 echo Could not update right now ^(offline?^). Starting with the data you already have.

echo.
netstat -ano | findstr /R /C:":5173 .*LISTENING" >nul
if not errorlevel 1 (
  echo Port 5173 is already in use by another copy of Reborn DB, which may be showing old data.
  echo Close that window or server first, then run this again.
  pause
  exit /b 1
)
echo Opening http://localhost:5173  -  close this window to stop Reborn DB.
start "" http://localhost:5173
node serve.js 5173
pause
