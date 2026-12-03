@echo off
setlocal
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
"%~dp0env\python.exe" -u "%~dp0breeze_voices.py" %*
if errorlevel 1 pause
