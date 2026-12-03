@echo off
setlocal
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set HF_HUB_OFFLINE=1
set TRANSFORMERS_OFFLINE=1
"%~dp0env\python.exe" "%~dp0preview.py" %*
if errorlevel 1 pause
