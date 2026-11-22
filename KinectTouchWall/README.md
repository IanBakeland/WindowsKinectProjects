# KinectTouchWall

Draw with your fingers on a wall or table, seen by the Kinect v2's depth camera. A test of how well "touch" works with a depth camera, without a touchscreen.

How it works:

1. **Capture the surface**: with nobody in view, the Kinect measures the empty wall for 2 seconds (distance and noise per pixel).
2. Per frame, a pixel a few mm to a few cm in front of the wall is a touch; a bit further out is hovering. Touch pixels are cleaned up, grouped into blobs and followed over time, so each finger keeps its own line and colour.
3. **Calibrate the 4 corners** (optional): touch 4 corners of your drawing area, so the drawing lines up with the wall or a projection.

Also included: a separate window for a projector, a screenshot button and a target test that measures how many cm a tap lands off target.

## Build and run

1. Install the Kinect for Windows SDK 2.0 and plug in the Kinect.
2. Point the Kinect at the wall or table, 0.8 to 1.5 m away, preferably at an angle from above.
3. Double-click `build.bat` (once), then `start.bat`.

## Files

- `src/TouchDetector.cs`: the touch detection (no Kinect types, so it can be tested without a Kinect)
- `src/MainWindow.cs`: the window, the drawing, calibration and settings
- `src/App.cs`: entry point
- `LEESMIJ.txt`: setup and tuning notes (Dutch)
