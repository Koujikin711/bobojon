@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Установка Бобочон (Ноутбук владельца / ПК Windows)

set "SRC=%~dp0"
set "TARGET=%LOCALAPPDATA%\Programs\Bobojon"
set "EXE=%TARGET%\Bobojon.exe"
set "ZIP_URL=https://bobojon-koujikin.mia0.amvera.tech/downloads/Bobojon-Windows-Laptop-win64.zip"
set "GH_URL=https://github.com/Koujikin711/bobojon/releases/latest/download/Bobojon-Windows-Laptop-win64.zip"
set "TMP_ZIP=%TEMP%\Bobojon-Windows-Laptop-win64.zip"
set "TMP_DIR=%TEMP%\BobojonLaptop-Extract"

echo.
echo ====================================================================
echo   Бобочон — установка программы для Ноутбука владельца (Windows)
echo ====================================================================
echo.

taskkill /F /IM "Bobojon.exe" >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"

if exist "%SRC%Bobojon.exe" (
  echo Копирование файлов программы в %TARGET% ...
  robocopy "%SRC%." "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
) else if exist "%SRC%Bobojon-win32-x64\Bobojon.exe" (
  echo Копирование файлов программы в %TARGET% ...
  robocopy "%SRC%Bobojon-win32-x64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
) else if exist "%SRC%win-unpacked\Bobojon.exe" (
  echo Копирование файлов программы в %TARGET% ...
  robocopy "%SRC%win-unpacked" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
) else (
  echo Скачивание программы Бобочон для Ноутбука владельца...
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ProgressPreference = 'SilentlyContinue'; try { Invoke-WebRequest -Uri '%ZIP_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing } catch { Invoke-WebRequest -Uri '%GH_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing }; if (Test-Path '%TMP_DIR%') { Remove-Item -Recurse -Force '%TMP_DIR%' }; Expand-Archive -Path '%TMP_ZIP%' -DestinationPath '%TMP_DIR%' -Force"
  if exist "%TMP_DIR%\Bobojon.exe" (
    robocopy "%TMP_DIR%" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
  ) else if exist "%TMP_DIR%\Bobojon-win32-x64\Bobojon.exe" (
    robocopy "%TMP_DIR%\Bobojon-win32-x64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
  )
)

if not exist "%EXE%" (
  echo ОШИБКА: не удалось установить %EXE%.
  pause
  exit /b 1
)

if not exist "%TARGET%\resources" mkdir "%TARGET%\resources"
> "%TARGET%\resources\app-mode.json" echo {"appMode":"laptop"}

netsh advfirewall firewall add rule name="Bobojon Server 3851" dir=in action=allow protocol=TCP localport=3851 >nul 2>&1

echo Создание ярлыков «Бобочон» на Рабочем столе и в меню «Пуск»...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$paths = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')); " ^
  "foreach ($dir in $paths) { " ^
  "  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }; " ^
  "  $lnk = $ws.CreateShortcut((Join-Path $dir 'Бобочон.lnk')); " ^
  "  $lnk.TargetPath = '%EXE%'; " ^
  "  $lnk.Arguments = '--laptop'; " ^
  "  $lnk.WorkingDirectory = '%TARGET%'; " ^
  "  $lnk.IconLocation = '%EXE%,0'; " ^
  "  $lnk.Description = 'Бобочон — Программа для ноутбука владельца (сервер в фоне)'; " ^
  "  $lnk.Save() " ^
  "}"

echo.
echo Готово! Запускаем Бобочон (Ноутбук владельца)...
start "" "%EXE%" --laptop
exit /b 0
