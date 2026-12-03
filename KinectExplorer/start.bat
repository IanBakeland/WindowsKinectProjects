@echo off
rem Starts the Kinect Explorer (build it first with build.bat).
cd /d "%~dp0"
if not exist bin\KinectExplorer.exe (
  echo Het programma is nog niet gebouwd. Dubbelklik eerst op build.bat.
  pause
  exit /b 1
)
start "" "bin\KinectExplorer.exe"
