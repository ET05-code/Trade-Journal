@echo off
rem Gets the newest version. Your data folder is never touched.
cd /d "%~dp0"
git pull --ff-only
pause
