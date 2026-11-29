@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Бобочон — Программа для Ноутбука владельца (Windows)

set "SRC=%~dp0"
set "BASE_DIR=%PUBLIC%"
if "%BASE_DIR%"=="" set "BASE_DIR=%LOCALAPPDATA%\Programs"
set "TARGET=%BASE_DIR%\Bobojon"
set "EXE=%TARGET%\Bobojon.exe"
set "GH_URL=https://github.com/Koujikin711/bobojon/releases/download/v1.1.0/Bobojon-Windows-Laptop-win64.zip"
set "ZIP_URL=https://bobojon-koujikin.mia0.amvera.tech/downloads/Bobojon-Windows-Laptop-win64.zip"
set "TMP_ZIP=%BASE_DIR%\Bobojon-Windows-Laptop-win64.zip"

echo.
echo ====================================================================
echo   Бобочон — установка и запуск программы для Ноутбука владельца
echo ====================================================================
echo.

taskkill /F /IM "Bobojon.exe" >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"

if exist "%SRC%Bobojon.exe" goto :copy_root
if exist "%SRC%Bobojon-win32-x64\Bobojon.exe" goto :copy_sub1
if exist "%SRC%win-unpacked\Bobojon.exe" goto :copy_sub2
if exist "%EXE%" goto :configure_and_run
goto :download_zip

:copy_root
echo Копирование файлов программы в "%TARGET%" ...
robocopy "%SRC%." "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :check_installed

:copy_sub1
echo Копирование файлов программы в "%TARGET%" ...
robocopy "%SRC%Bobojon-win32-x64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :check_installed

:copy_sub2
echo Копирование файлов программы в "%TARGET%" ...
robocopy "%SRC%win-unpacked" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :check_installed

:download_zip
echo [1/3] Скачивание программы Бобочон для Ноутбука владельца (~125 МБ)...
echo Пожалуйста, подождите 10-30 секунд, идёт загрузка...
del /f /q "%TMP_ZIP%" >nul 2>&1

where curl.exe >nul 2>&1
if errorlevel 1 goto :download_ps

curl.exe -fL --retry 3 --connect-timeout 15 -o "%TMP_ZIP%" "%GH_URL%"
if exist "%TMP_ZIP%" goto :extract_zip

curl.exe -fL --retry 3 --connect-timeout 15 -o "%TMP_ZIP%" "%ZIP_URL%"
if exist "%TMP_ZIP%" goto :extract_zip

:download_ps
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $ProgressPreference = 'SilentlyContinue'; try { Invoke-WebRequest -Uri '%GH_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing } catch { Invoke-WebRequest -Uri '%ZIP_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing }"

:extract_zip
if not exist "%TMP_ZIP%" goto :err_download

echo.
echo [2/3] Распаковка файлов программы в "%TARGET%" ...
where tar.exe >nul 2>&1
if errorlevel 1 goto :extract_ps

tar.exe -xf "%TMP_ZIP%" -C "%TARGET%" >nul 2>&1
if exist "%EXE%" goto :check_installed

:extract_ps
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference = 'SilentlyContinue'; Expand-Archive -Path '%TMP_ZIP%' -DestinationPath '%TARGET%' -Force"

:check_installed
del /f /q "%TMP_ZIP%" >nul 2>&1
if exist "%TARGET%\Bobojon-win32-x64\Bobojon.exe" robocopy "%TARGET%\Bobojon-win32-x64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
if not exist "%EXE%" goto :err_install

:configure_and_run
if not exist "%TARGET%\resources" mkdir "%TARGET%\resources"
> "%TARGET%\resources\app-mode.json" echo {"appMode":"laptop"}

netsh advfirewall firewall add rule name="Bobojon Server 3851" dir=in action=allow protocol=TCP localport=3851 >nul 2>&1

echo [3/3] Создание ярлыка «Бобочон» на Рабочем столе...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $t = '%TARGET%'; $e = '%EXE%'; $dirs = @([Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')); foreach ($d in $dirs) { try { if ($d -and (Test-Path $d)) { $lnk = $ws.CreateShortcut((Join-Path $d 'Бобочон.lnk')); $lnk.TargetPath = $e; $lnk.Arguments = '--laptop'; $lnk.WorkingDirectory = $t; $lnk.IconLocation = $e + ',0'; $lnk.Save() } } catch {} }"

echo.
echo Готово! Запускаем Бобочон (Ноутбук владельца)...
start "" "%EXE%" --laptop
exit /b 0

:err_download
echo.
echo [ОШИБКА] Не удалось скачать архив программы с сервера.
echo Проверьте подключение к интернету и запустите файл ещё раз.
echo.
pause
exit /b 1

:err_install
echo.
echo [ОШИБКА] Не удалось распаковать "%EXE%".
echo Проверьте свободное место на диске и запустите файл ещё раз.
echo.
pause
exit /b 1
