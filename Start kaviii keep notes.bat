@echo off
setlocal
cd /d "%~dp0"
set "PORT=4173"

rem --- Use Node when it is available ---------------------------------------
where node >nul 2>nul
if not errorlevel 1 (
  start "kaviii keep notes server" cmd /c "node server.js"
  timeout /t 1 /nobreak >nul
  start "" "http://localhost:%PORT%"
  exit /b 0
)

rem --- Otherwise use the tiny bundled .NET server -------------------------
if not exist "KeeplyServer.exe" (
  set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
  if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
  if exist "%CSC%" (
    "%CSC%" /nologo /target:exe /out:KeeplyServer.exe KeeplyServer.cs
  )
)

if exist "KeeplyServer.exe" (
  start "kaviii keep notes server" KeeplyServer.exe "%CD%" %PORT%
  timeout /t 1 /nobreak >nul
  start "" "http://localhost:%PORT%"
  exit /b 0
)

echo The local server could not be created.
echo Opening kaviii keep notes directly instead. Your notes are still saved in this browser.
start "" "index.html"
