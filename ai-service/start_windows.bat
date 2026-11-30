@echo off
cd /d "%~dp0"

if not exist .venv\Scripts\python.exe (
    py -3 -m venv .venv
    if errorlevel 1 goto fail
)

.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto fail

if not exist .env (
    copy .env.example .env
    echo Please configure .env before starting.
    pause
    exit /b 1
)

.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
pause
exit /b 0

:fail
echo Setup failed. Please check Python installation.
pause
exit /b 1
