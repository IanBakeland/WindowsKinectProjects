@echo off
rem Builds bin\KinectBridge.exe with the C# compiler that comes with Windows, against the Kinect SDK 2.0,
rem and copies Microsoft.Kinect.dll next to it. Run once before npm run app / npm run dist:win.
rem No Visual Studio needed.
setlocal
cd /d "%~dp0"

set "FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319"
set "CSC=%FW%\csc.exe"
if not defined KINECTSDK20_DIR set "KINECTSDK20_DIR=C:\Program Files\Microsoft SDKs\Kinect\v2.0_1409\"
set "KINECT=%KINECTSDK20_DIR%Assemblies\Microsoft.Kinect.dll"

if not exist "%CSC%" goto nocsc
if not exist "%KINECT%" goto nosdk
if not exist bin mkdir bin

echo Bouwen...
"%CSC%" /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 /out:bin\KinectBridge.exe /r:"%KINECT%" src\*.cs
if errorlevel 1 goto failed

copy /y "%KINECT%" bin\ >nul
echo Klaar: bin\KinectBridge.exe
goto end

:nocsc
echo [FOUT] De C#-compiler van Windows is niet gevonden: %CSC%
goto end
:nosdk
echo [FOUT] Kinect for Windows SDK 2.0 niet gevonden: %KINECT%
goto end
:failed
echo [FOUT] Bouwen mislukt. Stuur de foutmelding hierboven door.
:end
pause
