@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Бобочон POS — Программа для кассового Моноблока (2 экрана)

set "SRC=%~dp0"
set "BASE_DIR=%PUBLIC%"
if "%BASE_DIR%"=="" set "BASE_DIR=%LOCALAPPDATA%\Programs"
set "TARGET=%BASE_DIR%\BobojonPOS"
set "EXE=%TARGET%\Bobojon.exe"
set "GH_URL=https://github.com/Koujikin711/bobojon/releases/download/v1.2.0/Bobojon-POS-Terminal-win64.zip"
set "GH_URL_FALLBACK=https://github.com/Koujikin711/bobojon/releases/download/v1.1.0/Bobojon-POS-Terminal-win64.zip"
set "ZIP_URL=https://bobojon-koujikin.mia0.amvera.tech/downloads/Bobojon-POS-Terminal-win64.zip"
set "TMP_ZIP=%BASE_DIR%\Bobojon-POS-Terminal-win64.zip"

echo.
echo ====================================================================
echo   Бобочон POS — запуск и установка программы для Моноблока (2 экрана)
echo ====================================================================
echo.

if exist "%SRC%Bobojon.exe" if exist "%SRC%icudtl.dat" goto :run_in_place
if exist "%SRC%Bobojon-win32-x64\Bobojon.exe" if exist "%SRC%Bobojon-win32-x64\icudtl.dat" goto :copy_sub1
if exist "%SRC%win-unpacked\Bobojon.exe" if exist "%SRC%win-unpacked\icudtl.dat" goto :copy_sub2

if not exist "%TARGET%" mkdir "%TARGET%"
if exist "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64.zip" goto :use_local_downloads_zip
goto :download_zip

:run_in_place
if not exist "%SRC%resources" mkdir "%SRC%resources"
> "%SRC%resources\app-mode.json" echo {"appMode":"monoblock"}
echo Включаем расширенный режим двух экранов Windows (Extend)...
start "" /B "%SystemRoot%\System32\DisplaySwitch.exe" /extend >nul 2>&1
echo Запускаем Бобочон POS (Моноблок)...
start "" "%SRC%Bobojon.exe" --monoblock
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $t = '%SRC%'; $e = '%SRC%Bobojon.exe'; $dirs = @([Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')); foreach ($d in $dirs) { try { if ($d -and (Test-Path $d)) { $lnk = $ws.CreateShortcut((Join-Path $d 'Бобочон POS.lnk')); $lnk.TargetPath = $e; $lnk.Arguments = '--monoblock'; $lnk.WorkingDirectory = $t; $lnk.IconLocation = $e + ',0'; $lnk.Save() } } catch {} }" >nul 2>&1
exit /b 0

:copy_sub1
taskkill /F /IM "Bobojon.exe" >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"
echo Копирование файлов программы в "%TARGET%" ...
robocopy "%SRC%Bobojon-win32-x64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :check_installed

:copy_sub2
taskkill /F /IM "Bobojon.exe" >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"
echo Копирование файлов программы в "%TARGET%" ...
robocopy "%SRC%win-unpacked" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :check_installed

:use_local_downloads_zip
taskkill /F /IM "Bobojon.exe" >nul 2>&1
copy /y "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64.zip" "%TMP_ZIP%" >nul 2>&1
if exist "%TMP_ZIP%" goto :extract_zip
goto :download_zip

:download_zip
taskkill /F /IM "Bobojon.exe" >nul 2>&1
echo [1/3] Скачивание программы Бобочон POS для Моноблока (~85 МБ)...
echo Пожалуйста, подождите 10-30 секунд, идёт загрузка...
del /f /q "%TMP_ZIP%" >nul 2>&1

where curl.exe >nul 2>&1
if errorlevel 1 goto :download_ps

curl.exe -fL --retry 3 --connect-timeout 15 -o "%TMP_ZIP%" "%GH_URL%"
if exist "%TMP_ZIP%" goto :extract_zip

curl.exe -fL --retry 3 --connect-timeout 15 -o "%TMP_ZIP%" "%GH_URL_FALLBACK%"
if exist "%TMP_ZIP%" goto :extract_zip

curl.exe -fL --retry 3 --connect-timeout 15 -o "%TMP_ZIP%" "%ZIP_URL%"
if exist "%TMP_ZIP%" goto :extract_zip

:download_ps
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $ProgressPreference = 'SilentlyContinue'; try { Invoke-WebRequest -Uri '%GH_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing } catch { try { Invoke-WebRequest -Uri '%GH_URL_FALLBACK%' -OutFile '%TMP_ZIP%' -UseBasicParsing } catch { Invoke-WebRequest -Uri '%ZIP_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing } }"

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
> "%TARGET%\resources\app-mode.json" echo {"appMode":"monoblock"}

echo.
echo [3/3] Включаем режим двух экранов Windows (Extend), запускаем Бобочон POS (Моноблок) и создаём ярлык...
start "" /B "%SystemRoot%\System32\DisplaySwitch.exe" /extend >nul 2>&1
start "" "%EXE%" --monoblock

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $t = '%TARGET%'; $e = '%EXE%'; $dirs = @([Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')); foreach ($d in $dirs) { try { if ($d -and (Test-Path $d)) { $lnk = $ws.CreateShortcut((Join-Path $d 'Бобочон POS.lnk')); $lnk.TargetPath = $e; $lnk.Arguments = '--monoblock'; $lnk.WorkingDirectory = $t; $lnk.IconLocation = $e + ',0'; $lnk.Save() } } catch {} }" >nul 2>&1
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
