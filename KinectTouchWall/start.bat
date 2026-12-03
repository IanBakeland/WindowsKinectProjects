@echo off
rem Starts the Kinect Touch Wall (build it first with build.bat).
cd /d "%~dp0"
if not exist bin\KinectTouchWall.exe (
  echo Het programma is nog niet gebouwd. Dubbelklik eerst op build.bat.
  pause
  exit /b 1
)
start "" "bin\KinectTouchWall.exe"
