@echo off
rem Start Persephone: double-click this file. The first time, it also installs Persephone
rem (a minute or so). It then opens Persephone in the browser. Leave this window open while
rem you use Persephone: the door button, at the top right, stops it and closes the window.
rem Anything after the name is passed on, e.g. "Start Persephone.bat" --port 8001
setlocal
title Persephone
cd /d "%~dp0" 2>nul
if errorlevel 1 goto bad_folder

where py >nul 2>nul
if errorlevel 1 goto no_python
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>nul
if errorlevel 1 goto old_python

if exist ".venv\Scripts\persephone.exe" goto run
echo Installing Persephone, only this first time. It takes a minute or so...
echo.
if exist ".venv\Scripts\python.exe" goto install
py -3 -m venv .venv
if errorlevel 1 goto failed
:install
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -e .
if errorlevel 1 goto failed
echo.
echo Persephone is installed.
echo.

:run
".venv\Scripts\persephone.exe" --open %*
if errorlevel 1 pause
exit /b

:bad_folder
echo Persephone can't start from this folder:
echo.
echo     %~dp0
echo.
echo On Windows it needs its own copy in a normal folder, such as your user folder: a
echo network folder, or one inside WSL (\\wsl.localhost), won't do. See "Windows" in the README.
echo.
pause
exit /b 1

:no_python
echo Persephone needs Python, which isn't installed. To install it, open PowerShell and run:
echo.
echo     winget install Python.Python.3.13
echo.
echo or download it from https://www.python.org/downloads/ and, in its installer, tick
echo "Add python.exe to PATH". Then double-click "Start Persephone.bat" again.
echo.
pause
exit /b 1

:old_python
echo Persephone needs Python 3.10 or newer. To install a newer one, open PowerShell and run:
echo.
echo     winget install Python.Python.3.13
echo.
echo Then double-click "Start Persephone.bat" again.
echo.
pause
exit /b 1

:failed
echo.
echo Persephone could not be installed: see the messages above. Check that you are connected
echo to the internet and double-click "Start Persephone.bat" again.
echo.
pause
exit /b 1
