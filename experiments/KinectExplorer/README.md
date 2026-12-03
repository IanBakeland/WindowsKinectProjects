# KinectExplorer

A test window for the Kinect v2 that shows everything the sensor and its SDK can do, each feature with its own checkbox:

- colour camera (1920 × 1080), depth, infrared and long-exposure infrared
- skeletons of up to 6 people (25 joints each), hand states (open, fist, lasso), lean and tracking quality
- body index (who is where in the depth image)
- face tracking (when the face files of the SDK are present)
- audio direction from the microphone array
- joint names, orientations and coordinates in metres, with an optional CSV export of the joints
- frame rates and a status line, to check that the Kinect is connected properly

## Build and run

1. Install the Kinect for Windows SDK 2.0 and plug in the Kinect.
2. Double-click `build.bat` (once). It builds `bin\KinectExplorer.exe` and copies the Kinect files next to it.
3. Double-click `start.bat`.

`KinectExplorer.csproj` is optional: it opens the same code in Visual Studio.

## Files

- `src/MainWindow.cs`: the window, all readers and the drawing of each view
- `src/FaceTracker.cs`: face tracking. `build.bat` compiles it in (`/define:FACE`) only when the SDK's face files are found; otherwise a stub is built and the checkbox does nothing
- `src/App.cs`: entry point
- `LEESMIJ.txt`: setup notes (Dutch)

## Status and limits

Research tool, kept as the record of which Kinect features were tested for the wall; not part of the installation.
- Windows x64 + Kinect v2 only. C# 5 (built with the C# compiler that comes with Windows; see the root README for why).
- The skeleton overlay is rebuilt from new WPF shapes (with a drop shadow on each label) every body frame. That is simple, but it gets slow with all overlays on; fine for a test tool, not a pattern to copy into the wall.
- No automated tests: it is an interactive viewer, tested by hand with a Kinect.
