@echo off
title Calc3D Studio App + API
cd /d "%~dp0"
echo Iniciando servidor Calc3D Studio...
start "" http://localhost:3030
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py
) else (
  node server.js
)
pause
