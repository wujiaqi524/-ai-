@echo off
chcp 65001 >nul
title daily-report
"E:\node.exe" "E:\NimuQDock-dsh\companion\app\daily-report.mjs"
echo.
echo ==== report finished, window can be closed ====
pause
