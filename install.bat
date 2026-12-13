@echo off
title TMM - Install Dependencies
echo.
echo Installing all dependencies for TMM Research Chat Application...
echo.

echo [1/2] Installing backend dependencies...
cd backend
call npm install
if errorlevel 1 (
    echo ERROR: Backend install failed.
    pause
    exit /b 1
)
cd ..

echo.
echo [2/2] Installing frontend dependencies...
cd frontend
call npm install
if errorlevel 1 (
    echo ERROR: Frontend install failed.
    pause
    exit /b 1
)
cd ..

echo.
echo Setting up .env file...
if not exist "backend\.env" (
    copy "backend\.env.example" "backend\.env" >nul
    echo Created backend\.env from template.
    echo IMPORTANT: Edit backend\.env to add your API keys!
) else (
    echo backend\.env already exists - not overwritten.
)

echo.
echo ==========================================
echo   Installation complete!
echo   Next steps:
echo   1. Edit backend\.env to add your API keys
echo   2. Run start.bat to launch the application
echo ==========================================
echo.
pause

