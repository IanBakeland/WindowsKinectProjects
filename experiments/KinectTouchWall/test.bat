@echo off
rem Builds and runs the TouchDetector self-check. No Kinect and no Kinect SDK needed: it simulates
rem a slanted wall and a finger. Uses the C# compiler that comes with Windows, like build.bat.
setlocal
cd /d "%~dp0"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" goto nocsc
if not exist bin mkdir bin
"%CSC%" /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 /out:bin\TouchDetectorTests.exe src\TouchDetector.cs tests\TouchDetectorTests.cs
if errorlevel 1 goto end
bin\TouchDetectorTests.exe
goto end
:nocsc
echo [FOUT] De C#-compiler van Windows is niet gevonden: %CSC%
:end
pause
