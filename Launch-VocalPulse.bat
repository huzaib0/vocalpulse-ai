@echo off
title VocalPulse AI - Human Voice Studio
cd /d "%~dp0"
echo Starting VocalPulse AI on http://127.0.0.1:8010 ...
start "" http://127.0.0.1:8010
"C:\Users\HUZAIB\AppData\Local\Python\bin\python.exe" -m uvicorn backend.app:app --host 0.0.0.0 --port 8010
pause
