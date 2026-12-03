@echo off
title Full startup - not a code reload
echo This starts missing services and skips services that are already running.
echo To reload updated chat and Qzone code, use reload-companion.bat.
powershell -NoProfile -ExecutionPolicy Bypass -File "E:\NimuQDock-dsh\companion\app\start-companion.ps1" %*
