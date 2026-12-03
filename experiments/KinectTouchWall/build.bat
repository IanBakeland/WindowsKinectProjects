@echo off
rem Builds KinectTouchWall.exe with the C# compiler that comes with Windows. No Visual Studio needed.
rem Needs: Kinect for Windows SDK 2.0 installed.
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
"%CSC%" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:bin\KinectTouchWall.exe /lib:"%FW%\WPF" /r:PresentationFramework.dll /r:PresentationCore.dll /r:WindowsBase.dll /r:System.Xaml.dll /r:"%KINECT%" src\*.cs
if errorlevel 1 goto failed
copy /y "%KINECT%" bin\ >nul
echo Klaar. Start het programma met start.bat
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
