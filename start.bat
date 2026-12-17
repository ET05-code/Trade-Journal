@echo off
title Trade Journal
cd /d "%~dp0"
set "PY="
py -3 -c "" >nul 2>&1
if not errorlevel 1 set "PY=py -3"
if not defined PY (
  python -c "" >nul 2>&1
  if not errorlevel 1 set "PY=python"
)
if not defined PY (
  echo Python 3 was not found.
  echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
  pause
  exit /b 1
)
%PY% server.py %*
if errorlevel 1 pause
