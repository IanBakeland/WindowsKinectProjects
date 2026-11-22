@echo off
rem Starts the Kinect Bridge so that the demo on ANOTHER computer can use this Kinect.
rem Windows asks once to allow it through the firewall: choose "private networks".
rem On the other computer, start the demo with --kinect-host=<IP address of this PC> (see LEESMIJ).
cd /d "%~dp0"
echo IP-adressen van deze pc:
ipconfig | findstr /i "IPv4"
echo.
bin\KinectBridge.exe --remote %*
pause
