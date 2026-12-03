# KinectTouchWall

Draw with your fingers on a wall or table, seen by the Kinect v2's depth camera. A test of how well "touch" works with a depth camera, without a touchscreen. Only a finger that actually touches the wall draws; a finger the Kinect sees just above the wall does not.

How it works:

1. **Capture the wall**: with nobody in view, the Kinect measures the empty wall for 2 seconds and fits a flat plane through it (robustly, so furniture or a stray arm is ignored). The panel shows how far away the wall is, how slanted the Kinect is and how flat the wall is.
2. **Click the 4 corners** of the drawing area in the Kinect's **colour image** on the PC. The corners are mapped onto the wall in the depth image, so the drawing lines up with the wall or a projection.
3. **Draw**: every pixel's height is measured straight out from the wall plane (mm), so a slanted Kinect does not make a finger look further away than it is. Finger-sized blobs are followed over time, and a finger only draws when its lowest part is within a few mm of the wall (7 mm by default, adjustable). Each finger keeps its own line and colour.

Also included: buttons for full screen (F11) and hiding the panel (H), a separate window for a projector, a screenshot button and a target test that measures how many cm a tap lands off target.

## Build and run

1. Install the Kinect for Windows SDK 2.0 and plug in the Kinect.
2. Point the Kinect at the wall or table, 0.8 to 1.5 m away, preferably at an angle from above.
3. Double-click `build.bat` (once), then `start.bat`.

## Files

- `src/TouchDetector.cs`: wall plane, heights and touch detection (no Kinect types, so it can be tested without a Kinect)
- `src/MainWindow.cs`: the window, corner clicking in the colour image, the drawing and settings
- `src/App.cs`: entry point
- `LEESMIJ.txt`: setup and tuning notes (Dutch)

Tested with a simulated slanted wall and fingers; with a real Kinect the touch threshold may need tuning (the panel shows each finger's distance to the wall).
