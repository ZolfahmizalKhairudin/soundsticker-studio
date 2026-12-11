@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
where ffmpeg >nul 2>nul || (echo FFmpeg is not installed. Run: winget install Gyan.FFmpeg  then open a new window. & pause & exit /b 1)
if not exist node_modules (echo Installing packages... & call npm install)
npm start
pause
