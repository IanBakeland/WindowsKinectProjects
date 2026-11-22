# WallDemoKinect

The *Data Web* wall: architectural materials as a living cloud of about 200,000 particles (Three.js, simulated on the GPU) that people move with their hands. Packaged as an **Electron** app for Windows and macOS, with a watchdog that restarts the view without a blank screen if WebGL stalls.

With a **Kinect v2**, up to 6 people (12 hands) can play at once: a raised hand stirs the cloud, a fist (or pushing towards the screen) gathers the particles and opens the nearest material's card. The mouse and a normal webcam (MediaPipe hand tracking) still work as a fallback.

## How it fits together

- `kinect-bridge/`: a small C# program (`KinectBridge.exe`) that reads the Kinect (skeletons, hand states, face, audio direction, floor) and sends it as JSON over a local WebSocket (`ws://127.0.0.1:8181`).
- `main.js`: the Electron app. On Windows it starts the bridge by itself and restarts it if it stops. Also the watchdog.
- `kinect.js`: connects to the bridge and turns hands into hands in the particle cloud. Includes a simulator (Shift+K) to test without a Kinect.
- `index.html`: the particle web, cards, sound and in-page watchdog.
- `vendor/`: Three.js, MediaPipe Tasks Vision and its hand model, bundled so the app works offline.

## Build and run

On the Windows PC with the Kinect (with the Kinect for Windows SDK 2.0 installed):

1. `kinect-bridge\build.bat`: builds `kinect-bridge\bin\KinectBridge.exe` and copies the Kinect files next to it.
2. `npm install`, then `npm start` to run, or `npm run dist:win` for an installer.

Without a Kinect (also on a Mac): `npm install`, then `npm run start:kinect-sim`.

The Kinect can also sit on another PC than the screen: run `kinect-bridge\start-bridge-for-other-computer.bat` there and start the app with `--kinect-host=<IP of that PC>`.

Full documentation, controls and watchdog details: [DOCUMENTATIE.md](DOCUMENTATIE.md) (Dutch).

## Third-party code in `vendor/`

- [Three.js](https://github.com/mrdoob/three.js) 0.160.0, MIT License
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.14 and the hand landmarker model, Apache License 2.0
