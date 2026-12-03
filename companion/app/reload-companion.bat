@echo off
setlocal
cd /d "%~dp0"

set "MODE=%~1"
if "%MODE%"=="" set "MODE=all"
if /i "%MODE%"=="images" goto images
if /i "%MODE%"=="all" goto preflight
if /i "%MODE%"=="chat" goto preflight
if /i "%MODE%"=="dsh" goto preflight
echo Usage: reload-companion.bat [all^|chat^|dsh^|images]
exit /b 2

:preflight
"%~dp0..\..\node\node.exe" "%~dp0maintain-chat-patch.mjs" check
if errorlevel 1 goto failed
if /i "%MODE%"=="all" goto all
if /i "%MODE%"=="chat" goto chat
goto dsh

:images
echo Reload images only. Other running services are kept.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-companion-services.ps1" -ImagesOnly
if errorlevel 1 goto failed
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-updated-services.ps1" -ImagesOnly
if errorlevel 1 goto failed
goto done

:all
echo Reload DSH, Qzone, images and proactive. QQ and memory are kept.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-companion-services.ps1" -CompanionOnly
if errorlevel 1 goto failed
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-updated-services.ps1"
if errorlevel 1 goto failed
goto done

:chat
echo Reload DSH and proactive. QQ, images, Qzone and memory are kept.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-companion-services.ps1" -ChatOnly
if errorlevel 1 goto failed
call "%~dp0start-companion.bat"
if errorlevel 1 goto failed
goto done

:dsh
echo Reload DSH only. Other running services are kept.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-companion-services.ps1" -DshOnly
if errorlevel 1 goto failed
call "%~dp0start-companion.bat"
if errorlevel 1 goto failed

:done
echo Launcher finished. Ask Codex to verify the new processes.
pause
exit /b 0

:failed
echo Reload did not complete. Tell Codex the error shown above.
pause
exit /b 1
