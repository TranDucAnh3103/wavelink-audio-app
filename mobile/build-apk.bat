@echo off
set "JAVA_HOME=C:\Program Files\Java\jdk-21.0.10"
set "ANDROID_HOME=%USERPROFILE%\AppData\Local\Android\Sdk"
set "PATH=%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%ANDROID_HOME%\emulator;%PATH%"

echo ===================================================
echo [1/3] Preparing WaveLink Mobile Standalone Release...
echo ===================================================

cd /d "%~dp0"

if not exist "build" (
    mkdir "build"
)

del /f /q "build\*.apk" 2>nul
del /f /q "android\app\build\outputs\apk\debug\*.apk" 2>nul
del /f /q "android\app\build\outputs\apk\release\*.apk" 2>nul

echo ===================================================
echo [2/3] Compiling Release APKs with Gradle...
echo ===================================================
cd android
call gradlew.bat assembleRelease --no-daemon
cd ..

echo ===================================================
echo [3/3] Exporting 2 Release APKs to mobile\build\...
echo ===================================================
if exist "android\app\build\outputs\apk\release\app-arm64-v8a-release.apk" (
    copy /Y "android\app\build\outputs\apk\release\app-arm64-v8a-release.apk" "build\wave-link-release_arm64-v8a.apk"
)
if exist "android\app\build\outputs\apk\release\app-universal-release.apk" (
    copy /Y "android\app\build\outputs\apk\release\app-universal-release.apk" "build\wave-link-release_allCPU.apk"
)

del /f /q "android\app\build\outputs\apk\release\*.apk" 2>nul

echo ===================================================
echo [SUCCESS] WaveLink Mobile APKs are Ready in mobile\build\!
echo - build\wave-link-release_arm64-v8a.apk
echo - build\wave-link-release_allCPU.apk
echo ===================================================
