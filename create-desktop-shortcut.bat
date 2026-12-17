@echo off
set "APP_DIR=%~dp0"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Trade Journal.lnk')); $s.TargetPath=Join-Path $env:APP_DIR 'start.bat'; $s.WorkingDirectory=$env:APP_DIR; $s.IconLocation=Join-Path $env:APP_DIR 'web\favicon.ico'; $s.Save()"
if errorlevel 1 (echo Could not create the shortcut.) else (echo Shortcut added to your desktop.)
pause
