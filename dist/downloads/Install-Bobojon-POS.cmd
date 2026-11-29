@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Бобочон POS — Программа для кассового Моноблока (2 экрана)

set "SRC=%~dp0"
set "BASE_DIR=%PUBLIC%"
if "%BASE_DIR%"=="" set "BASE_DIR=%LOCALAPPDATA%\Programs"
set "TARGET=%BASE_DIR%\BobojonPOS"
set "EXE=%TARGET%\Bobojon.exe"
set "GH_URL_V110=https://github.com/Koujikin711/bobojon/releases/download/v1.1.0/Bobojon-POS-Terminal-win64.zip"
set "GH_URL_V100=https://github.com/Koujikin711/bobojon/releases/download/v1.0.0/Bobojon-POS-Terminal-win64.zip"
set "ZIP_URL=https://bobojon-koujikin.mia0.amvera.tech/downloads/Bobojon-POS-Terminal-win64.zip"
set "PATCH_URL=https://bobojon-koujikin.mia0.amvera.tech/downloads/Bobojon-App-Update.zip"
set "TMP_ZIP=%BASE_DIR%\Bobojon-POS-Terminal-win64.zip"
set "TMP_PATCH=%BASE_DIR%\Bobojon-App-Update.zip"

echo.
echo ====================================================================
echo   Бобочон POS — запуск и установка программы для Моноблока (2 экрана)
echo ====================================================================
echo.

taskkill /F /IM "Bobojon.exe" >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"

if exist "%EXE%" if exist "%TARGET%\icudtl.dat" goto :apply_patch
if exist "%SRC%Bobojon.exe" if exist "%SRC%icudtl.dat" goto :copy_from_src
if exist "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\Bobojon.exe" if exist "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\icudtl.dat" goto :copy_from_dl1
if exist "%LOCALAPPDATA%\Programs\BobojonPOS\Bobojon.exe" if exist "%LOCALAPPDATA%\Programs\BobojonPOS\icudtl.dat" goto :copy_from_localapp
if exist "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64.zip" goto :use_dl_zip1
goto :download_zip

:copy_from_src
if exist "%SRC%resources\app.asar" (
  del /f /q "%TMP_PATCH%" >nul 2>&1
  curl.exe -fsSL --connect-timeout 8 -o "%TMP_PATCH%" "%PATCH_URL%" >nul 2>&1
  if exist "%TMP_PATCH%" (
    del /f /q "%SRC%resources\app.asar" >nul 2>&1
    tar.exe -xf "%TMP_PATCH%" -C "%SRC%." >nul 2>&1
  )
)
> "%SRC%resources\app-mode.json" echo {"appMode":"monoblock"}
if exist "%SRC%resources\app\electron" > "%SRC%resources\app\electron\app-mode.json" echo {"appMode":"monoblock"}
echo Открываем Бобочон POS...
start "" "%SRC%Bobojon.exe" --monoblock
robocopy "%SRC%." "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :apply_patch_silent

:copy_from_dl1
if exist "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\resources\app.asar" (
  del /f /q "%TMP_PATCH%" >nul 2>&1
  curl.exe -fsSL --connect-timeout 8 -o "%TMP_PATCH%" "%PATCH_URL%" >nul 2>&1
  if exist "%TMP_PATCH%" (
    del /f /q "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\resources\app.asar" >nul 2>&1
    tar.exe -xf "%TMP_PATCH%" -C "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64" >nul 2>&1
  )
)
> "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\resources\app-mode.json" echo {"appMode":"monoblock"}
if exist "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\resources\app\electron" > "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\resources\app\electron\app-mode.json" echo {"appMode":"monoblock"}
echo Открываем Бобочон POS...
start "" "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64\Bobojon.exe" --monoblock
robocopy "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :apply_patch_silent

:copy_from_localapp
robocopy "%LOCALAPPDATA%\Programs\BobojonPOS" "%TARGET%" /E /NFL /NDL /NJH /NJS /NC /NS >nul
goto :apply_patch

:use_dl_zip1
echo Найден архив в Загрузках, распаковываем...
copy /y "%USERPROFILE%\Downloads\Bobojon-POS-Terminal-win64.zip" "%TMP_ZIP%" >nul 2>&1
if exist "%TMP_ZIP%" goto :extract_zip
goto :download_zip

:download_zip
echo [1/3] Скачивание программы Бобочон POS для Моноблока...
echo Пожалуйста, подождите 10-30 секунд, идёт загрузка...
del /f /q "%TMP_ZIP%" >nul 2>&1

where curl.exe >nul 2>&1
if errorlevel 1 goto :download_ps

curl.exe -fL --retry 2 --connect-timeout 10 -o "%TMP_ZIP%" "%GH_URL_V110%"
if exist "%TMP_ZIP%" goto :extract_zip

curl.exe -fL --retry 2 --connect-timeout 10 -o "%TMP_ZIP%" "%GH_URL_V100%"
if exist "%TMP_ZIP%" goto :extract_zip

curl.exe -fL --retry 2 --connect-timeout 10 -o "%TMP_ZIP%" "%ZIP_URL%"
if exist "%TMP_ZIP%" goto :extract_zip

:download_ps
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $ProgressPreference = 'SilentlyContinue'; try { Invoke-WebRequest -Uri '%GH_URL_V110%' -OutFile '%TMP_ZIP%' -UseBasicParsing } catch { try { Invoke-WebRequest -Uri '%GH_URL_V100%' -OutFile '%TMP_ZIP%' -UseBasicParsing } catch { Invoke-WebRequest -Uri '%ZIP_URL%' -OutFile '%TMP_ZIP%' -UseBasicParsing } }"

:extract_zip
if not exist "%TMP_ZIP%" goto :err_download

echo [2/3] Распаковка программы в "%TARGET%" ...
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

:apply_patch
if not exist "%TARGET%\resources" mkdir "%TARGET%\resources"
del /f /q "%TMP_PATCH%" >nul 2>&1
where curl.exe >nul 2>&1
if errorlevel 1 goto :patch_ps
curl.exe -fsSL --connect-timeout 8 -o "%TMP_PATCH%" "%PATCH_URL%"
goto :extract_patch

:patch_ps
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $ProgressPreference = 'SilentlyContinue'; try { Invoke-WebRequest -Uri '%PATCH_URL%' -OutFile '%TMP_PATCH%' -UseBasicParsing } catch {}"

:extract_patch
if not exist "%TMP_PATCH%" goto :configure_and_run
del /f /q "%TARGET%\resources\app.asar" >nul 2>&1
where tar.exe >nul 2>&1
if errorlevel 1 goto :extract_patch_ps
tar.exe -xf "%TMP_PATCH%" -C "%TARGET%" >nul 2>&1
del /f /q "%TMP_PATCH%" >nul 2>&1
goto :configure_and_run

:extract_patch_ps
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference = 'SilentlyContinue'; Expand-Archive -Path '%TMP_PATCH%' -DestinationPath '%TARGET%' -Force" >nul 2>&1
del /f /q "%TMP_PATCH%" >nul 2>&1

:configure_and_run
if not exist "%TARGET%\resources" mkdir "%TARGET%\resources"
> "%TARGET%\resources\app-mode.json" echo {"appMode":"monoblock"}
if exist "%TARGET%\resources\app\electron" > "%TARGET%\resources\app\electron\app-mode.json" echo {"appMode":"monoblock"}

echo.
echo [3/3] Открываем Бобочон POS (Моноблок) и создаём ярлык «Бобочон POS» на Рабочем столе...
start "" "%EXE%" --monoblock
goto :create_shortcuts

:apply_patch_silent
if exist "%TMP_PATCH%" (
  del /f /q "%TARGET%\resources\app.asar" >nul 2>&1
  tar.exe -xf "%TMP_PATCH%" -C "%TARGET%" >nul 2>&1
  del /f /q "%TMP_PATCH%" >nul 2>&1
)
if not exist "%TARGET%\resources" mkdir "%TARGET%\resources"
> "%TARGET%\resources\app-mode.json" echo {"appMode":"monoblock"}
if exist "%TARGET%\resources\app\electron" > "%TARGET%\resources\app\electron\app-mode.json" echo {"appMode":"monoblock"}

:create_shortcuts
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
