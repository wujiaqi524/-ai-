@echo off
setlocal
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set HF_HOME=%~dp0cache
set HF_HUB_OFFLINE=1
set TRANSFORMERS_OFFLINE=1
"%~dp0env\python.exe" "%~dp0preflight.py"
if errorlevel 1 (
  pause
  exit /b 1
)
"%~dp0env\Scripts\qwen-tts-demo.exe" "%~dp0models\qwen3-tts-0.6b-customvoice" --ip 127.0.0.1 --port 9530 --no-flash-attn --concurrency 1
if errorlevel 1 pause
