@echo off
title TMM Research Chat Application
echo.
echo ==========================================
echo   TMM Research Chat Application
echo ==========================================
echo.

REM Check if .env exists in backend
if not exist "backend\.env" (
    echo Creating backend\.env from template...
    copy "backend\.env.example" "backend\.env" >nul
    echo.
    echo [!] IMPORTANT: Edit backend\.env and add your API keys before using AI features.
    echo     File location: %CD%\backend\.env
    echo.
)

REM Check if node_modules exist
if not exist "backend\node_modules" (
    echo Installing backend dependencies...
    cd backend
    npm install
    cd ..
    echo.
)

if not exist "frontend\node_modules" (
    echo Installing frontend dependencies...
    cd frontend
    npm install
    cd ..
    echo.
)

echo Starting backend server on http://localhost:3001 ...
start "TMM Backend" cmd /k "cd /d "%CD%\backend" && npm run dev"

echo Waiting for backend to start...
timeout /t 4 /nobreak >nul

echo Starting frontend on http://localhost:3000 ...
start "TMM Frontend" cmd /k "cd /d "%CD%\frontend" && npm start"

echo.
echo ==========================================
echo   Application is starting...
echo   Backend:  http://localhost:3001
echo   Frontend: http://localhost:3000
echo.
echo   The browser will open automatically.
echo   Close this window to stop watching.
echo ==========================================
echo.
pause

