@echo off
chcp 65001 >nul
cd /d "%~dp0shop"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
if not exist "node_modules" call npm install
"%NODE%" scripts\setup.js || goto err
start "" http://localhost:8080
"%NODE%" server.js
:err
pause
