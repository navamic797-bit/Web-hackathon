@echo off
setlocal
cd /d "%~dp0"

if not exist "venv\Scripts\python.exe" (
    echo Creating Python virtual environment...
    python -m venv venv
    if errorlevel 1 (
        echo Failed to create virtual environment. Make sure Python 3 is installed.
        pause
        exit /b 1
    )
)

echo Installing dependencies...
"venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
    echo Failed to install requirements.
    pause
    exit /b 1
)

echo Checking demo data...
"venv\Scripts\python.exe" seed_data.py
if errorlevel 1 (
    echo Failed to seed database.
    pause
    exit /b 1
)

echo.
echo Starting Pulse Social Network at http://127.0.0.1:5000
echo Press CTRL+C to stop the server.
echo.
"venv\Scripts\python.exe" app.py
if errorlevel 1 (
    pause
)
