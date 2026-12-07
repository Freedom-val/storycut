@echo off
chcp 65001 >nul
title Local Story Editor
cd /d "%~dp0"

echo ============================================
echo   Local Story Editor
echo   URL: http://127.0.0.1:5180/
echo ============================================
echo.

set "NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"
set "VITE_JS=%~dp0node_modules\vite\bin\vite.js"

if not exist "%NODE_EXE%" goto :no_node
if not exist "%VITE_JS%" goto :no_deps

netstat -ano | findstr /c:"127.0.0.1:5180" | findstr /c:"LISTENING" >nul 2>&1
if not errorlevel 1 goto :already

echo Starting server ...
start "LocalStoryEditor-Server" /min "%NODE_EXE%" "%VITE_JS%" --host 127.0.0.1 --port 5180

rem ping is used instead of timeout: works in every console
ping -n 9 127.0.0.1 >nul

echo Opening browser ...
start "" "http://127.0.0.1:5180/"

echo.
echo  Done.
echo  Keep the minimized window "LocalStoryEditor-Server"
echo  open while working. Closing it stops the server.
echo.
pause
exit /b 0

:already
echo Server is already running. Opening browser only ...
start "" "http://127.0.0.1:5180/"
ping -n 3 127.0.0.1 >nul
exit /b 0

:no_node
echo [ERROR] Node runtime not found:
echo   %NODE_EXE%
echo Please edit NODE_EXE in this file.
echo.
pause
exit /b 1

:no_deps
echo [ERROR] Dependencies not installed.
echo Run in this folder first:  npm install
echo.
pause
exit /b 1
