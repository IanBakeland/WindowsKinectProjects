# WallDemoKinect: the Data Web wall

The *Data Web* wall is a field of 400,000 particles that form slowly drifting clouds of A@W product photos (three.js WebGPU, simulated on the GPU). It is the particle system of TouchWall (the designer's TouchDesigner project *Particle_Web_Final*), without its touch input, phones and words. A **Kinect v2** sees the people in front of it:
- **walking past**, the particles move with them in a wake;
- **standing still**, a material (a product cut out of its photo) is built in front of them from another 480,000 particles; it flows back into the web when they walk on. Two people with a material grow a bridge of particles between them.
- **nobody there**, an invisible visitor stands still at a random spot now and then, so the wall forms a material by itself.

A soft soundscape goes with it (`src/sound.js`, settings in `sound.json`): a breathing drone, and per person a sound that moves with them, so a passer-by is heard going from left to right.

It is packaged as an **Electron** app for Windows and macOS, with a watchdog that replaces the view without a blank screen if the GPU or the page fails. Without a Kinect, a simulator or the mouse stands in for people.

Project overview, architecture and the reasons behind the choices: [../README.md](../README.md). Look and interaction values: [../DESIGN.md](../DESIGN.md).

## Run

```bash
npm install
npm start                  # in your browser, people from the webcam: http://localhost:8080 (any OS, needs WebGPU)
npm run app                # the app with the Kinect (Windows: it starts kinect-bridge/bin/KinectBridge.exe itself)
npm run start:kinect-sim   # the app with simulated people, no Kinect needed (any OS)
npm run start:camera       # the app with people from the webcam (MediaPipe; macOS asks for camera access once)
npm test                   # wind/gather and note logic tests + smoke test (opens a window for a few seconds)
```

On the Windows PC with the Kinect, build the bridge once first: double-click `kinect-bridge\build.bat` (needs the [Kinect for Windows SDK 2.0](https://www.microsoft.com/en-us/download/details.aspx?id=44561); no Visual Studio needed). A GPU with WebGPU (DirectX 12) gets the full field; older GPUs without it (such as the Intel HD 4000) get a simpler field in WebGL2 automatically (`src/particles-webgl.js`: the previous field, with wind and a gathered shape but no materials, bridges or bloom), with fewer particles: `--points=60000` runs at ~28 fps on an HD 4000. The panel shows which one runs (`particles 60k · WebGL2`).

| Flag | Effect |
| :--- | :--- |
| `--kinect-sim` | start with the Kinect simulator on |
| `--camera` | find people in the webcam image instead of the Kinect (`src/camera.js`) |
| `--kinect-host=<ip>` | use a bridge on another PC (also the `KINECT_HOST` environment variable) |
| `--kinect-port=<port>` | bridge port (default 8181) |
| `--no-kinect` | do not start or connect to the bridge |
| `--points=<n>` | number of particles (default 400000); lower it for a slower GPU |
| `--webgl` | use the WebGL2 field even where WebGPU works (to test that path) |

**In a browser** (`npm start`, `scripts/serve.js`): serves this folder on `http://localhost:8080` (only to this computer) and opens `?kinect=camera` in the default browser. It needs WebGPU: Chrome, Edge, or Safari 26 (the WebGL2 field otherwise). localhost counts as secure, so the browser allows the camera; it asks once. A browser plays no sound before a click or key press, so the panel says `sound click or press a key` until then. `npm start -- --port=8081` for another port, `--no-open` to not open a browser. URL parameters: `?points=150000`, `?kinect=sim|camera|ws://host:8181`, `?gl=webgl`. Without Electron there is no watchdog layer 2/3 and no automatic bridge start, and a hidden tab stops drawing.

## Controls

| Input | What happens |
| :--- | :--- |
| Walk past the Kinect | wind: the particles around you move with you |
| Stand still (about a second) | a material forms in front of you, in colours that match the web there; it flows back when you walk on |
| Drag with the mouse | acts as one more person: moving is wind, holding still is gather (only while the button is held) |
| **D** | debug view: the Kinect's infrared image with a movement arrow per person, gather rings and wind arrows on the wall |
| **S** | sound on / off (in a browser, the first click or key starts it) |
| **H** | hide / show the info panel |
| **F** / **F11** | full screen (**Esc** leaves it) |
| **Shift+K** | Kinect simulator on / off |
| **Shift+W** | simulate a frozen render loop (tests the watchdog) |

The debug view, panel visibility and simulator survive watchdog restarts.

## Settings

All tuning values are in [`src/config.js`](src/config.js) (`CFG`):
- `CFG.field`: the image (the TouchDesigner parameters: forms, warp, turbulence, point size, grade, bloom).
- `CFG.physics`, `CFG.reveal`, `CFG.connect`: the wake, the materials and the bridges between people (WebGPU).
- `CFG.webgl`: the image of the WebGL2 field.
- `CFG.people`: when someone counts as walking or standing, and the ambient visitor (`ambient`). See DESIGN.md §4.
- `CFG.kinect.width`: metres of floor that span the whole wall; `CFG.kinect.mirror` flips left and right.
- [`sound.json`](sound.json): the sound, exported from the Data Web sound tool (`data-web-sound-tool/index.html`); replace the file with a new export. How people play it (panning, loudness of a walker) is in `src/sound.js`.

All can be changed live in DevTools (Ctrl+Shift+I): `dataWeb.CFG.kinect.width = 4`, `dataWeb.CFG.physics.wake = 2`, `dataWeb.CFG.field.blobs = 3`. Only the particle count (`--points`) and `photoContrast` need a restart.

The photos are in [`photos/`](photos) with `photos.csv` (`id,file,…`), `groups.csv`, `colors.csv` (each product's own colour, to match a material to the web) and per photo a cut-out (`cutout/NNN.webp`, the mould of its material) and a depth map (`depth/NNN.webp`, its volume shading), all from TouchWall. `src/library.js` loads them for the WebGPU field, `src/photos.js` the photos for the WebGL2 field.

### Sound

`src/sound.js` is the synthesis of the sound tool (Web Audio, no sound files), driven by `people.js`:
- **Drone**: the tool's breathing chord, drifting around the room. It gets brighter the more people walk and stand (the tool's *collective memory*) and dips while someone walks, so the passer-by stands out.
- **Air**, per person: soft noise at their place on the wall that swells and rises while they walk. It is panned by level (equal-power), not HRTF as in the tool: at its low pitches HRTF pans by timing, which speakers lose. A walker is about 7 dB louder on their side, so they are heard going from left to right.
- **Tone**, per person: a quiet note for the part of the wall they are at (`scaleNotes` from left to right), louder while their material forms.
- **Bell**, from where a material starts to form (also the one the wall forms by itself).

The ambient visitor is silent apart from its bell. Electron plays sound at once (`autoplay-policy` in `main.js`); stereo speakers left and right of the wall give the left-to-right effect.

### Webcam instead of a Kinect

`--camera` runs MediaPipe's object detector (EfficientDet-Lite0, in a worker so the wall keeps its frame rate) on the webcam and sends the same messages as the bridge, about 8 per second. A webcam has no depth: only movement across the image counts, the whole image spans `CFG.kinect.width` metres, and walking toward the camera does not count as moving. **D** shows the camera image (grey, mirrored like the Kinect's) with every person found. Meant for testing on a laptop, not for the installation.

## Kinect

- **Hardware:** Windows 10/11 on Intel or AMD, USB 3.0 (no hub), DirectX 11 GPU, Kinect v2 with the *Kinect Adapter for Windows*. It does not work on a Mac, in a virtual machine or on Windows on ARM.
- **Check:** SDK Browser v2.0 → *Kinect Configuration Verifier*. Then start the app and press **D**: you should see the infrared image and a circle on every person.
- **Calibrate:** walk from one edge of the Kinect's view to the other with **D** on. Your marker on the wall (label and arrow) should cross the whole wall; if not, change `CFG.kinect.width`. If it moves the wrong way, set `CFG.kinect.mirror = true`. If a shape forms too high or low, change `CFG.people.gatherY`.
- **Kinect on another PC** (for example the wall on a Mac): on the Windows PC run `kinect-bridge\start-bridge-for-other-computer.bat` (it shows the IP address), then start the app with `--kinect-host=<that IP>`, e.g. `open -a "Data Web Wall Demo" --args --kinect-host=192.168.1.20`.
- **Failure handling:**
  - Sensor unplugged: the panel shows "no Kinect plugged in", and replugging works without a restart.
  - SDK missing: "Kinect runtime missing".
  - Bridge crashed: `main.js` restarts it.
  - In all three cases the particles keep moving and the mouse keeps working.

### Bridge messages

`KinectBridge.exe` (C#, `kinect-bridge/src/`) sends JSON text messages over a WebSocket (`ws://127.0.0.1:8181`, or all network interfaces with `--remote`). **The simulator in `src/kinect.js` produces the same messages, so a change here must be made in both places.**

```jsonc
// on connect and when the sensor appears or disappears
{ "type": "hello", "version": 2, "available": true, "error": null, "id": "<sensor id>" }

// every Kinect frame (30 per second), only while a client is connected
{ "type": "frame", "t": 12.3456,            // the sensor's own clock (s): walking speeds are computed from it
  "available": true,
  "bodies": [{
    "slot": 0, "id": "<track id>",          // slot 0-5 stays the same while the bridge follows that person
    "p": [x, y, z],                          // camera space (m): x to the sensor's left, y up, z out
    "uv": [u, v] | null                      // the same point in the depth/infrared image (0..1)
  }] }

// only while a client asked for it (debug view), at most 10 per second
{ "type": "ir", "w": 256, "h": 212, "data": "<base64: infrared brightness per pixel, 0-255>" }
```

The page sends one command: `{"cmd":"preview","on":true|false}`.

A person is in `bodies` from their first frames in view, also from the side or half out of the picture: the bridge finds them in the depth image (`DepthPeople.cs`: everything clearly in front of the empty room, seen from above). The Kinect's skeleton tracking needs about a second of someone facing it; once it locks on, its SpineMid takes over the same slot, and the difference fades out over 0.4 s so the wall sees no jump. While only the depth image has someone, `p` is the centre of their visible part. The empty room is learnt by itself (the farthest depth seen per pixel); something placed in the room becomes part of it after 30 s. Check the tracking without a Kinect: `kinect-bridge\bin\KinectBridge.exe --selftest`.

## Watchdog: never a blank screen

| Layer | Where | Detects | Action |
| :--- | :--- | :--- | :--- |
| 1 | `src/watchdog.js` (checks every second, from the first frame on) | WebGPU device lost or the field failed to start, no frame for 3.5 s, under 3 fps for 8 s, JS heap above 88 % | saves the state to localStorage every second, asks `main.js` for a restart |
| 2 | `main.js` (checks every 1.5 s) | no heartbeat for 6.5 s, `render-process-gone`, `unresponsive`, failed load, GPU process gone | starts layer 3. After 2 consecutive GPU failures it drops from 400k to 150k particles |
| 3 | `main.js` + `preload.js` | (restart requested) | Prepares a hidden window at the same position and full-screen state. The new window restores the saved state and reports its first rendered frames, then it is shown on top and the old window is closed. The old window keeps showing its last image until then. |

Also in `main.js`:
- The display is kept awake (`powerSaveBlocker`).
- Background throttling is disabled.
- The page gets no camera, microphone or other permissions (only full screen; the camera too with `--camera`).
- Closing the window on purpose quits the app.

Test it with **Shift+W**, or `dataWeb.simulateCrash()` in DevTools. The panel then shows `watchdog  active (1× recovered)`.

The saved state lives in localStorage under `aaw_wall_state_v2`: the moment in the flow (so the new window continues the same motion), debug view, panel and simulator. The restart count travels in the window URL. The old `aaw_wall_watchdog_state_v1` (memory of the previous material web) is removed on start.

## Build installers

```bash
npm run dist:win          # Windows x64 NSIS installer; includes kinect-bridge/bin, so run build.bat first
npm run dist:win:lowend   # the same with 100k particles instead of 400k, for weak GPUs (--points still overrides it)
npm run dist:mac          # macOS Apple Silicon .dmg (not signed: right-click → Open the first time)
npm run dist:all          # all three
```

Output: `dist/`.

## Third-party code in `vendor/`

- [Three.js](https://github.com/mrdoob/three.js) r187 (`three.webgpu.js`, `three.tsl.js`, `three.core.js`, `addons/tsl/display/GaussianBlurNode.js` for the bloom), MIT License
- [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.3.0 (`vendor/mediapipe/`: `vision_bundle.mjs`, the module build of its WebAssembly, and the `efficientdet_lite0.tflite` model), Apache License 2.0; only loaded with `--camera`
