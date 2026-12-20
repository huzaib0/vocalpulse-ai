@echo off
title Build VocalPulseAI.apk (Android)
cd /d "%~dp0"
echo Syncing frontend build into Android project...
call npx cap sync android
if errorlevel 1 goto :err
cd android
echo Building debug APK with Gradle...
call gradlew.bat assembleDebug
if errorlevel 1 goto :err
copy /Y "app\build\outputs\apk\debug\app-debug.apk" "..\VocalPulseAI.apk"
echo.
echo SUCCESS! Your Android APK is ready at:
echo %~dp0VocalPulseAI.apk
pause
exit /b 0
:err
echo.
echo Build failed. Make sure Java JDK 17+ and Android SDK (ANDROID_HOME) are installed.
pause
exit /b 1
