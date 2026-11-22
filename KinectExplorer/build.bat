@echo off
rem Builds KinectExplorer.exe with the C# compiler that comes with Windows. No Visual Studio needed.
rem Needs: Kinect for Windows SDK 2.0 installed.
setlocal
cd /d "%~dp0"

set "FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319"
set "CSC=%FW%\csc.exe"
if not defined KINECTSDK20_DIR set "KINECTSDK20_DIR=C:\Program Files\Microsoft SDKs\Kinect\v2.0_1409\"
set "KINECT=%KINECTSDK20_DIR%Assemblies\Microsoft.Kinect.dll"
set "FACEDIR=%KINECTSDK20_DIR%Redist\Face\x64"

if not exist "%CSC%" goto nocsc
if not exist "%KINECT%" goto nosdk
if not exist bin mkdir bin

set "FACEOPTS="
if exist "%FACEDIR%\Microsoft.Kinect.Face.dll" set FACEOPTS=/define:FACE /r:"%FACEDIR%\Microsoft.Kinect.Face.dll"

echo Bouwen...
"%CSC%" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:bin\KinectExplorer.exe /lib:"%FW%\WPF" /r:PresentationFramework.dll /r:PresentationCore.dll /r:WindowsBase.dll /r:System.Xaml.dll /r:"%KINECT%" %FACEOPTS% src\*.cs
if errorlevel 1 goto failed

copy /y "%KINECT%" bin\ >nul
if not defined FACEOPTS goto noface
copy /y "%FACEDIR%\*.dll" bin\ >nul
xcopy /e /i /y /q "%FACEDIR%\NuiDatabase" bin\NuiDatabase >nul
echo Klaar, met gezichtsherkenning.
goto done

:noface
echo Klaar, ZONDER gezichtsherkenning (Face-bestanden niet gevonden in %FACEDIR%).
goto done

:nocsc
echo [FOUT] De C#-compiler van Windows is niet gevonden: %CSC%
echo        Installeer .NET Framework 4.8 (zit standaard in Windows 10 en 11).
goto end

:nosdk
echo [FOUT] Kinect for Windows SDK 2.0 niet gevonden: %KINECT%
echo        Installeer eerst het SDK en herstart daarna de computer.
goto end

:failed
echo [FOUT] Bouwen mislukt. Stuur de foutmelding hierboven door.
goto end

:done
echo Start het programma met start.bat
:end
pause
