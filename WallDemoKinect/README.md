# WallDemoKinect: the Data Web wall

The *Data Web* wall shows architectural materials as a living cloud of about 200,000 particles (Three.js, simulated on the GPU) that people move with their hands. It is packaged as an **Electron** app for Windows and macOS, with a watchdog that replaces the view without a blank screen if WebGL stalls or crashes.

With a **Kinect v2**, up to 6 people (12 hands) can play at once. A raised hand stirs the cloud; a fist, or pushing towards the screen, gathers the particles and opens the nearest material's card. The mouse and an ordinary webcam (MediaPipe hand tracking) work as fallbacks.

Project overview, architecture and the reasons behind the choices: [../README.md](../README.md). Visual rules: [../DESIGN.md](../DESIGN.md).

## Run

```bash
npm install
npm start                  # with the Kinect (Windows: the app starts kinect-bridge/bin/KinectBridge.exe itself)
npm run start:kinect-sim   # simulated people, no Kinect needed (any OS)
npm test                   # smoke test (opens a window for a few seconds)
```

On the Windows PC with the Kinect, build the bridge once first: double-click `kinect-bridge\build.bat` (needs the [Kinect for Windows SDK 2.0](https://www.microsoft.com/en-us/download/details.aspx?id=44561); no Visual Studio needed).

| Flag | Effect |
| :--- | :--- |
| `--kinect-sim` | start with the Kinect simulator on |
| `--kinect-host=<ip>` | use a bridge on another PC (also the `KINECT_HOST` environment variable) |
| `--kinect-port=<port>` | bridge port (default 8181) |
| `--no-kinect` | do not start or connect to the bridge |

The page also runs in a plain browser for design work. URL parameters: `?n=256` (fewer particles), `?theme=light`, `?kinect=sim|off|ws://host:8181`. Without Electron there is no watchdog layer 2/3 and no automatic bridge start.

## Controls

| Input | What happens |
| :--- | :--- |
| Raise a hand (above the hip) | the hand stirs the cloud; hanging hands do not count, so passers-by do not disturb it |
| Fist (or "lasso", two fingers) | particles gather around the hand and the nearest material's card opens |
| Push a hand towards the screen | the same as a fist; works at a distance, where the Kinect sees fists less well |
| Webcam pinch / mouse button held | open the nearest material |
| **F** / **F11** | full screen (**Esc** leaves it) |
| **H** | hide / show the info panel |
| **T** | dark (*noir d'ivoire*) / light (*blanc ivoire*) theme |
| **S** | spatial sound on / off |
| **C** | webcam hand tracking on / off |
| **K** | Kinect on / off |
| **Shift+K** | Kinect simulator on / off |
| **L** | Kinect mapping: *wall* (your hands appear where you stand) / *personal* (each person steers the whole screen) |
| **G** | Kinect grab: fist + push / fist only / push only |
| **D** | debug view: webcam image, or what the Kinect sees (silhouettes, skeletons, hand states, sound direction, face, floor) |
| **M** | mirror the input |
| **R** | reset the collective memory |
| **Shift+W** | simulate a frozen render loop (tests the watchdog) |

The theme, mirror, debug view, panel visibility, webcam and Kinect settings, and the collective memory survive restarts.

## Settings

All tuning values are in [`src/config.js`](src/config.js) (`CFG`): particle count, fluid behaviour, hand radius, smoothing, and the Kinect zone (`CFG.kinect.wallWidth`, `reachW`, `reachH`, `pushStart`, `pushFull`). Most can be tried live in DevTools (Ctrl+Shift+I): `dataWeb.CFG.kinect.wallWidth = 4`, `dataWeb.uniforms.uFlow.value = 0.8`.

The materials are placeholders in [`src/materials.js`](src/materials.js). Each item is `[name, description, optional image URL]`; without an image a procedural swatch is drawn.

## Kinect

- **Hardware:** Windows 10/11 on Intel or AMD, USB 3.0 (no hub), DirectX 11 GPU, Kinect v2 with the *Kinect Adapter for Windows*. It does not work on a Mac, in a virtual machine or on Windows on ARM, so there is no ARM installer.
- **Check:** SDK Browser v2.0 → *Kinect Configuration Verifier*. Then start the app and press **D**: the panel's `kinect` line shows how many people and hands are tracked.
- **Kinect on another PC** (for example the wall on a Mac): on the Windows PC with the Kinect run `kinect-bridge\start-bridge-for-other-computer.bat` (it shows the IP address). Then start the app with `--kinect-host=<that IP>`, e.g. `open -a "Data Web Wall Demo" --args --kinect-host=192.168.1.20`.
- **Face tracking** only works when `Microsoft.Kinect.Face.dll`, `Kinect20.Face.dll` and the `NuiDatabase` folder are next to `KinectBridge.exe`. `build.bat` copies them from the SDK. Everything else works without them.
- **Failure handling:**
  - Sensor unplugged: the panel shows "no Kinect plugged in", and replugging works without a restart.
  - SDK missing: "Kinect runtime missing".
  - Bridge crashed: `main.js` restarts it.
  - In all three cases the mouse and webcam keep working.

### Bridge messages

`KinectBridge.exe` (C#, `kinect-bridge/src/`) sends JSON text messages over a WebSocket (`ws://127.0.0.1:8181`, or all network interfaces with `--remote`). **The simulator in `src/kinect.js` produces the same messages, so a change here must be made in both places.**

```jsonc
// on connect and when the sensor appears or disappears
{ "type": "hello", "version": 1, "available": true, "face": true, "error": null, "id": "<sensor id>" }

// every body frame (~30 per second)
{ "type": "frame", "t": 12.345, "available": true,
  "floor": [a, b, c, d],                                    // floor plane (the SDK's FloorClipPlane)
  "audio": { "angle": 0.1, "confidence": 0.8, "level": 0.002, "speaker": "<body id>" | null },
  "bodies": [{
    "slot": 0, "id": "<tracking id>",
    "joints": [[x, y, z, state, u, v], ...],                // 25 joints: metres (camera space), 0/1/2 =
                                                            // not tracked/inferred/tracked, u,v in the depth image (0..1)
    "handLeft": "open|closed|lasso|unknown|nottracked", "handLeftConfident": true,
    "handRight": "...", "handRightConfident": true,
    "lean": [x, y], "leanTracked": true, "clipped": "" | "Left, Bottom", "restricted": false,
    "face": null | { "pitch": 0, "yaw": 0, "roll": 0, "happy": "no", ... }
  }] }

// only while a client asked for it (debug view), at most 10 per second
{ "type": "preview", "w": 128, "h": 106, "data": "<base64: body index per pixel, 255 = nobody>" }
```

The page sends one command: `{"cmd":"preview","on":true|false}`.

## Watchdog: never a blank screen

| Layer | Where | Detects | Action |
| :--- | :--- | :--- | :--- |
| 1 | `src/watchdog.js` (checks every second) | WebGL context lost or not created, GPU simulation failed, no frame for 3.5 s, under 3 fps for 8 s, JS heap above 88 % | saves the state to localStorage every second, asks `main.js` for a restart |
| 2 | `main.js` (checks every 1.5 s) | no heartbeat for 6.5 s, `render-process-gone`, `unresponsive`, failed load, GPU process gone | starts layer 3. After 2 consecutive GPU failures it drops from n=448 (200k particles) to n=256 (65k) |
| 3 | `main.js` + `preload.js` | (restart requested) | Prepares a hidden window at the same position and full-screen state. The new window restores the saved state and reports its first rendered frames, then it is shown on top and the old window is closed. The old window keeps showing its last image until then. |

Also in `main.js`:
- The display is kept awake (`powerSaveBlocker`).
- Background throttling is disabled.
- The webcam permission is granted without a pop-up.
- Closing the window on purpose quits the app.

Test it with **Shift+W**, or in DevTools with `dataWeb.simulateCrash('freeze')` or `dataWeb.simulateCrash('context-lost')`. The panel then shows `watchdog  active (1× recovered)`.

The saved state lives in localStorage under `aaw_wall_watchdog_state_v1`. It holds memory and open counts per material, the theme, mirror, debug view, panel, webcam and Kinect settings (the restart count travels in the window URL). Memory is only restored when the number of materials is unchanged.

## Build installers

```bash
npm run dist:win   # Windows x64 NSIS installer; includes kinect-bridge/bin, so run build.bat first
npm run dist:mac   # macOS Apple Silicon .dmg (not signed: right-click → Open the first time)
```

Output: `dist/`.

## Third-party code in `vendor/`

- [Three.js](https://github.com/mrdoob/three.js) 0.160.0, MIT License
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.14 and the hand landmarker model, Apache License 2.0
