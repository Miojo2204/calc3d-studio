@echo off
title Calc3D Studio — App Desktop + Sync Privado
cd /d "%~dp0"
echo Iniciando Calc3D Studio Desktop (PC + Celular no Wi-Fi + Sync Privado GitHub)...
start /b python server.py
timeout /t 2 /nobreak >nul
where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app=http://localhost:3030
) else (
  start "" http://localhost:3030
)
echo.
echo App aberto! Mantenha esta janela aberta enquanto usa no PC ou no Celular.
pause >nul
