@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Установка Бобочон POS (Моноблок)

set "SRC=%~dp0"
set "TARGET=%LOCALAPPDATA%\Programs\BobojonPOS"
set "EXE=%TARGET%\Bobojon.exe"
set "ZIP_URL=https://bobojon-koujikin.mia0.amvera.tech/downloads/Bobojon-POS-Terminal-win64.zip"
set "TMP_ZIP=%TEMP%\Bobojon-POS-Terminal-win64.zip"
set "TMP_DIR=%TEMP%\BobojonPOS-Extract"

echo.
echo ========================================================
echo   Бобочон POS — установка программы для моноблока
echo ========================================================
echo.

taskkill /F /IM "Bobojon.exe" >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"

if exist "%SRC%Bobojon.exe" (
  echo Копирование файлов программы моноблока в %TARGET% ...
  robocopy "%SRC%." "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
) else if exist "%SRC%Bobojon-win32-x64\Bobojon.exe" (
  echo Копирование файлов программы моноблока в %TARGET% ...
  robocopy "%SRC%Bobojon-win32-x64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
) else if exist "%SRC%win-unpacked\Bobojon.exe" (
  echo Копирование файлов программы моноблока в %TARGET% ...
  robocopy "%SRC%win-unpacked" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
) else (
  echo Скачивание программы моноблока Бобочон POS с сервера...
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri '%ZIP_URL%' -OutFile '%TMP_ZIP%'; if (Test-Path '%TMP_DIR%') { Remove-Item -Recurse -Force '%TMP_DIR%' }; Expand-Archive -Path '%TMP_ZIP%' -DestinationPath '%TMP_DIR%' -Force"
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

netsh advfirewall firewall add rule name="Bobojon POS Server 3851" dir=in action=allow protocol=TCP localport=3851 >nul 2>&1

echo Создание ярлыков «Бобочон POS» на Рабочем столе и в меню «Пуск»...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$paths = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')); " ^
  "foreach ($dir in $paths) { " ^
  "  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }; " ^
  "  $lnk = $ws.CreateShortcut((Join-Path $dir 'Бобочон POS.lnk')); " ^
  "  $lnk.TargetPath = '%EXE%'; " ^
  "  $lnk.WorkingDirectory = '%TARGET%'; " ^
  "  $lnk.IconLocation = '%EXE%,0'; " ^
  "  $lnk.Description = 'Бобочон POS — касса и склад моноблока'; " ^
  "  $lnk.Save() " ^
  "}"

echo.
echo Готово! Запускаем Бобочон POS...
start "" "%EXE%"
exit /b 0
