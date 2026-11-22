@echo off
rem Starts the Kinect Bridge by hand (the Wall Demo app normally starts it by itself).
rem Add --remote to let another computer (e.g. a Mac running the demo) connect to this one.
cd /d "%~dp0"
bin\KinectBridge.exe %*
pause
