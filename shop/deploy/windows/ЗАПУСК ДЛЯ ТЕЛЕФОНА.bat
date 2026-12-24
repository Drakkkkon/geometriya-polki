@echo off
chcp 65001 >nul
cd /d "%~dp0shop"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
set HOST=0.0.0.0
"%NODE%" scripts\setup.js || goto err
echo.
echo На телефоне в той же сети Wi-Fi откройте один из адресов:
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do for /f "tokens=1" %%b in ("%%a") do echo   http://%%b:8080
echo.
"%NODE%" server.js
:err
pause
