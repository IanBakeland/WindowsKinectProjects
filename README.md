# Data Web · Kinect v2 prototypes

Prototypes and test tools made with a **Microsoft Kinect v2 (Xbox One)** for *Data Web*, an interactive installation concept for ARCHITECT@WORK Kortrijk 2027. Student project, bachelor DEVINE, Group 19.

> All material names and descriptions in the demos are placeholder content, not real products or partners. The Kinect only measures distance and body joints; nothing is recorded or stored (except the optional CSV export in KinectExplorer, which you start yourself).

---

## 1. Project overview

**What is it?** *Data Web* shows architectural materials as a living cloud of about 200,000 particles on a large wall. Visitors walking past can reach into the cloud with their hands. The particles swirl around their hands, and closing a hand near a material opens a card with information about it. Materials that many people touched glow brighter: the wall builds up a *collective memory* of the day.

**What problem does it address?** At a trade fair, visitors walk past hundreds of stands and rarely stop for a screen. *Data Web* turns browsing materials into a playful, physical, shared experience that works for several people at once, without touching a screen, without an app and without instructions.

**What is in this repository?**

| Folder | What it is | Status |
| :--- | :--- | :--- |
| [`WallDemoKinect/`](WallDemoKinect) | **The prototype.** The *Data Web* wall as an Electron app, plus a small C# *Kinect Bridge* that streams up to 6 skeletons to it. Also works with a webcam or the mouse. | Main deliverable |
| [`experiments/KinectExplorer/`](experiments/KinectExplorer) | Test tool that shows everything the Kinect can do (colour, depth, infrared, skeletons, hand states, face, audio direction), each feature switchable. Used to decide which Kinect features the wall can rely on. | Research tool |
| [`experiments/KinectTouchWall/`](experiments/KinectTouchWall) | Experiment: turn any wall or table into a touch surface using only the depth camera. Tests whether "touching the projection" is a viable alternative to mid-air gestures. | Research tool |

---

## 2. Technology stack

| Technology | Used in | What it does and why |
| :--- | :--- | :--- |
| **Kinect v2** (hardware) | all | Depth camera (512 × 424, 0.5–4.5 m), colour camera (1920 × 1080), infrared and a 4-microphone array. Its runtime tracks up to **6 people with 25 joints each** and recognises open / closed / "lasso" hands, without markers or wearables. That is exactly what a multi-visitor wall needs. |
| **Kinect for Windows SDK 2.0** | all C# code | Microsoft's driver, runtime and libraries (`Microsoft.Kinect.dll`, `Microsoft.Kinect.Face.dll`). Free, but Windows-only. |
| **C# 5 on .NET Framework 4** | `kinect-bridge/`, both experiments | Language for everything that talks to the Kinect. See [why C# and not C++](#why-c-and-not-c) below. |
| **WPF** | both experiments | Windows' built-in UI framework: windows, sliders, checkboxes and fast bitmap drawing for the camera images. Comes with .NET, nothing to install. |
| **JavaScript (ES modules)** | the wall | The wall's interaction logic. Native browser modules: no bundler, no build step. |
| **Three.js 0.160** | the wall | WebGL library for the particles. Its `GPUComputationRenderer` runs the particle physics on the graphics card. |
| **GLSL shaders** | the wall | Small programs that run on the GPU: the fluid simulation (curl noise) and the drawing of each particle. |
| **MediaPipe Tasks Vision 0.10.14** | the wall | Google's hand-tracking model for an ordinary webcam. Fallback when no Kinect is present (for example on a Mac). |
| **Web Audio API** | the wall | Spatial ambient sound generated live (no sound files). |
| **Electron 35** | the wall | Packages the web page as a desktop app (Windows installer, macOS dmg), gives full-screen kiosk control, keeps the screen awake and can start the Kinect Bridge. |
| **electron-builder** | the wall | Builds the installers (`npm run dist:win`). |

Three.js, MediaPipe and the hand model are copied into `WallDemoKinect/vendor/` so the wall runs **fully offline**. Trade-fair Wi-Fi is unreliable, and a CDN outage must not blank the wall.

### Why C# and not C++?

The Kinect SDK 2.0 offers three ways to program the sensor: a **native C++ API** (`Kinect.h`, COM-style interfaces such as `IKinectSensor`), a **managed .NET API** (`Microsoft.Kinect.dll`, for C#) and a WinRT API for Windows Store apps. We chose **C#**:

- **Same features.** Everything we need (bodies, hand states, depth, infrared, colour, audio beam, face) exists in the managed API. The expensive work, skeleton tracking, runs inside Microsoft's Kinect runtime anyway, so C++ would not track people any faster.
- **Simpler and safer code.** No manual `Release()` of COM objects and no pointer bugs. The garbage collector cleans up, and the SDK's frame objects are released with a `using` block.
- **No Visual Studio needed.** C# is compiled by `csc.exe`, which ships with every Windows 10/11 PC as part of .NET Framework 4. Our `build.bat` files use it, so anyone can rebuild a tool on the exhibition PC by double-clicking. A C++ build needs Visual Studio and the Windows SDK (several GB).
- **Fast UI.** WPF gives windows, sliders and bitmap drawing for the test tools with very little code.
- **Most official SDK samples are C#**, which made learning the SDK quicker.

The trade-off: `csc.exe` from .NET Framework only understands **C# 5** (2012). The code therefore avoids newer syntax (`$"..."`, `?.`, `nameof`, expression-bodied members). The `.csproj` files pin `LangVersion` 5 so Visual Studio enforces the same rule.

**Why not use the Kinect directly from JavaScript?** There are Node.js add-ons for the Kinect v2, but they are native modules that must be recompiled for every Electron version (needing Visual Studio build tools) and they are no longer maintained. A separate bridge program is more robust:

- If the Kinect or its driver crashes, the wall keeps running.
- Electron can be updated without touching any Kinect code.
- The bridge can even run on a different PC than the wall (see below).

### How the connection to the Kinect works

```
Kinect v2 ──USB 3──▶ Kinect runtime (KinectService, installed with the SDK)
   (with the            │  does the skeleton tracking on the GPU, shares the sensor with every program
   Windows adapter)     ▼
                  Microsoft.Kinect.dll  ◀── our C# code references this assembly
```

1. **Hardware.** The Kinect v2 connects through the *Kinect Adapter for Windows* (power supply + USB 3.0). It needs a real Intel/AMD Windows PC with a USB 3 controller and a DirectX 11 GPU. It does not work on a Mac, in a virtual machine or on Windows on ARM.
2. **Runtime.** Installing the SDK installs the driver and the *Kinect runtime*. The runtime talks to the sensor over USB and does the body tracking. Programs only receive the results.
3. **Library.** The SDK installer sets the environment variable `KINECTSDK20_DIR` (usually `C:\Program Files\Microsoft SDKs\Kinect\v2.0_1409\`). Each `build.bat` compiles against `%KINECTSDK20_DIR%Assemblies\Microsoft.Kinect.dll` and copies that DLL next to the `.exe`. For face tracking it also copies `Microsoft.Kinect.Face.dll`, the native `Kinect20.Face.dll` and the `NuiDatabase` folder (the face models).
4. **Code.** The same pattern is used in all three programs (see `WallDemoKinect/kinect-bridge/src/Bridge.cs`):

   ```csharp
   KinectSensor sensor = KinectSensor.GetDefault();           // connect to the runtime
   BodyFrameReader reader = sensor.BodyFrameSource.OpenReader();
   reader.FrameArrived += OnBody;                              // called ~30× per second
   sensor.Open();                                              // start the streams

   void OnBody(object s, BodyFrameArrivedEventArgs e) {
       using (BodyFrame f = e.FrameReference.AcquireFrame()) { // dispose quickly, or no new frames arrive
           if (f == null) return;
           f.GetAndRefreshBodyData(bodies);                    // 6 Body objects, 25 joints each
       }
   }
   ```

   - `GetDefault()` also succeeds with no sensor plugged in. `sensor.IsAvailable` and the `IsAvailableChanged` event tell whether a Kinect is really there, so it can be plugged in later.
   - `CoordinateMapper` converts between camera space (metres), the depth image and the colour image.
5. **To the wall.** `KinectBridge.exe` turns every body frame into JSON and sends it over a WebSocket on `ws://127.0.0.1:8181`. The Electron app relays those messages to the page.

---

## 3. Architecture overview

The wall prototype consists of three processes:

```
┌──────────────────────────┐  JSON over WebSocket   ┌──────────────────────────┐   IPC    ┌────────────────────────────┐
│ KinectBridge.exe (C#)    │  ws://127.0.0.1:8181   │ Electron main (main.js)  │ ───────▶ │ Wall page (index.html+src/)│
│ reads the Kinect SDK:    │ ─────────────────────▶ │ - starts/restarts bridge │          │ - input → 12 hand slots    │
│ bodies, hands, face,     │                        │ - serves files (app://)  │ ◀─────── │ - GPU particle simulation  │
│ audio, floor, silhouette │ ◀── {"cmd":"preview"}  │ - watchdog (layers 2, 3) │ heartbeat│ - cards, sound, overlay    │
└──────────────────────────┘                        └──────────────────────────┘          │ - watchdog (layer 1)       │
        Windows only                                       Windows / macOS                └────────────────────────────┘
```

- **Kinect Bridge** (`WallDemoKinect/kinect-bridge/`): a console program with a tiny built-in WebSocket server (no admin rights needed). It only reads the sensor and sends data; it knows nothing about particles.
- **Electron main process** (`main.js`): keeps the installation alive. It starts the bridge on Windows (and restarts it if it stops), relays its messages, and runs the outer watchdog. The page has no Node.js access: `preload.js` exposes a few named functions only.
- **The page** (`index.html` + `src/`): every frame it reads all input into the same 12 "hand slots" (Kinect, webcam or mouse), updates the collective memory, runs one GPU simulation step and draws the particles. Then it updates the cards, the sound and the 2D overlay.

**Never a blank screen.** A wall that runs all day will eventually hit a GPU driver reset or a frozen page. Three layers handle that:

1. **In the page** (`src/watchdog.js`): detects WebGL context loss, a stalled render loop (> 3.5 s), sustained < 3 fps and a nearly full JS heap. It saves the state (collective memory, theme, Kinect settings) every second.
2. **In Electron** (`main.js`): watches the page's heartbeat (timeout 6.5 s) and Chromium crash events (`render-process-gone`, `unresponsive`, GPU process gone). After repeated GPU failures it falls back from about 200k to 65k particles.
3. **Seamless swap**: a replacement window loads hidden, restores the saved state and is only shown on top once it has drawn its first frames. Then the old window is removed.

**Kinect on another computer.** Because the bridge speaks plain WebSocket, the wall can run on a Mac while the Kinect is plugged into a Windows PC on the same network (`start-bridge-for-other-computer.bat` + `--kinect-host=<ip>`).

**Simulator.** `src/kinect.js` can generate the bridge's messages itself (people walking past, waving, grabbing). The whole wall can be developed and tested without a Kinect.

---

## 4. Project structure

```
.
├── README.md                 this file
├── AGENTS.md                 rules and context for AI coding agents (and new developers)
├── DESIGN.md                 visual and interaction design guidelines
├── WallDemoKinect/           THE PROTOTYPE
│   ├── main.js               Electron main process: file serving, watchdog, Kinect Bridge
│   ├── preload.js            the only bridge between page and Electron (watchdog + Kinect messages)
│   ├── index.html            markup only (panel, canvases)
│   ├── styles.css            page styles (panel, cards, themes)
│   ├── src/                  the wall's logic, one ES module per concern
│   │   ├── app.js            entry point: keyboard, info panel, main loop
│   │   ├── config.js         all tuning values (CFG) and URL parameters
│   │   ├── palette.js        Le Corbusier colours and the dark/light themes
│   │   ├── materials.js      the (placeholder) materials and categories
│   │   ├── scene.js          WebGL renderer, material layout, GPU particle simulation
│   │   ├── shaders.js        GLSL: fluid simulation and particle drawing
│   │   ├── hands.js          Kinect / webcam / mouse → 12 hand slots
│   │   ├── kinect.js         connection to the Kinect Bridge + the simulator
│   │   ├── cards.js          collective memory and material cards
│   │   ├── swatch.js         procedural placeholder images for the cards
│   │   ├── sound.js          generative spatial sound (Web Audio)
│   │   ├── overlay.js        2D overlay: hand rings, leader lines, debug views
│   │   ├── watchdog.js       in-page watchdog and state saving
│   │   ├── ui.js             references to the panel's HTML elements
│   │   └── util.js           seeded random, clamp
│   ├── kinect-bridge/        C# Kinect Bridge (Bridge.cs, Server.cs, FaceReader.cs) + build.bat
│   ├── scripts/smoke-test.js automated start-up test (npm test)
│   └── vendor/               Three.js, MediaPipe and the hand model, for offline use
└── experiments/
    ├── KinectExplorer/       C#/WPF: every Kinect feature, switchable (MainWindow.cs, FaceTracker.cs)
    └── KinectTouchWall/      C#/WPF: depth-camera touch surface
        ├── src/TouchDetector.cs   the algorithm, without Kinect types (testable)
        └── tests/                 self-check for TouchDetector (test.bat)
```

**Where does new code go?**
- A new visual effect goes in `scene.js` / `shaders.js`; tuning values go in `config.js`.
- A new input source fills hand slots in `hands.js`.
- New data from the Kinect: add it to `Bridge.cs` **and** to the simulator in `kinect.js`.
- Real material content replaces `materials.js` (images via the third item of each entry).
- A new experiment gets its own folder in `experiments/`.

---

## 5. Installation

### Prerequisites

| For | You need |
| :--- | :--- |
| Running the wall (any computer) | [Node.js](https://nodejs.org) 20 or newer and npm |
| Using a Kinect | A Windows 10/11 PC with an Intel or AMD processor, USB 3.0 and a DirectX 11 GPU · the Kinect v2 + *Kinect Adapter for Windows* · the free [Kinect for Windows SDK 2.0](https://www.microsoft.com/en-us/download/details.aspx?id=44561) (restart after installing) |
| Building the C# programs | Nothing extra: `build.bat` uses the C# compiler that is part of Windows (.NET Framework 4.8) |

Check the Kinect once with **SDK Browser v2.0 → Kinect Configuration Verifier**: everything should be green or yellow. Plug the Kinect directly into a blue USB 3 port (no hub). Turn off "USB selective suspend" in Windows' power options so the Kinect does not drop out.

### Installing the wall

```bash
cd WallDemoKinect
npm install
```

No environment files or API keys are needed. Settings are command-line flags (see below) and the values in `src/config.js`.

### Building the Kinect Bridge (Windows, once)

Double-click `WallDemoKinect\kinect-bridge\build.bat`. It creates `kinect-bridge\bin\KinectBridge.exe` and copies the Kinect and face-tracking files next to it.

---

## 6. Running the project

### The wall

```bash
cd WallDemoKinect
npm start                  # with the Kinect (on Windows the app starts the bridge itself)
npm run start:kinect-sim   # without a Kinect: simulated people (works on any OS)
```

| Flag | Effect |
| :--- | :--- |
| `--kinect-sim` | start with the Kinect simulator on (also: Shift+K in the app) |
| `--kinect-host=192.168.1.20` | use a Kinect Bridge on another PC (run `kinect-bridge\start-bridge-for-other-computer.bat` there) |
| `--kinect-port=8181` | other bridge port |
| `--no-kinect` | do not start or connect to the bridge |

Keyboard controls are listed in the app's panel and in [WallDemoKinect/README.md](WallDemoKinect/README.md). Press **D** to see what the Kinect sees, **H** to hide the panel and **F** for full screen.

### The experiments (Windows + Kinect)

In `experiments/KinectExplorer/` or `experiments/KinectTouchWall/`: double-click `build.bat` once, then `start.bat`. Each folder has a Dutch step-by-step guide (`LEESMIJ.txt`).

---

## 7. Build and deployment

```bash
cd WallDemoKinect
npm run dist:win    # Windows x64 installer (NSIS), includes kinect-bridge/bin → build the bridge first
npm run dist:mac    # macOS Apple Silicon .dmg (no Kinect on Mac: webcam, mouse or a remote bridge)
```

Installers appear in `WallDemoKinect/dist/`.

**On the exhibition PC:**
1. Install the Kinect SDK 2.0 (or the Kinect Runtime 2.0) and restart.
2. Run the installer and start *Data Web Wall Demo*. The bridge starts with it.
3. Press **F** for full screen and **H** to hide the panel.
4. The app keeps the display awake. Closing the window quits it.

The macOS build is not signed with a paid Apple certificate. On first launch, right-click the app → *Open*.

---

## 8. Technical decisions

| Decision | Why | Alternatives considered |
| :--- | :--- | :--- |
| **Kinect v2** as the sensor | Tracks 6 full bodies at 30 fps with hand states, at the 1–4 m distance of people walking past a wall. Affordable second-hand, mature SDK. | **Webcam + MediaPipe**: kept as fallback, but no depth, max ~2 hands reliably, sensitive to lighting. **Azure Kinect / Orbbec**: newer, but more expensive and not available to the team. **Touch screen**: one person at a time, and only up close. |
| **Separate C# bridge** instead of Kinect code inside Electron | Isolation (a Kinect crash does not stop the wall), no native Node add-ons to rebuild per Electron version, wall can run on any OS. | Node add-on for the Kinect (unmaintained, needs C++ build tools). |
| **C# 5 + `build.bat`** | Builds on any Windows PC without installing Visual Studio. See [Why C# and not C++](#why-c-and-not-c). | C++ (more complex, needs Visual Studio), newer C# (needs the .NET SDK). |
| **Web technology + Electron** for the wall | WebGL gives GPU particles with little code. The same page runs in a browser on a Mac for design work. Electron adds kiosk control and a watchdog. | Unity / TouchDesigner (heavier, licences), plain browser (no crash recovery, no bridge start). |
| **GPU simulation** (`GPUComputationRenderer`) | 200,000 particles at 60+ fps is impossible on the CPU in JavaScript. | Fewer particles on the CPU (less "living" effect). |
| **Hand slots** (12, shared by all inputs) | The simulation does not care where a hand comes from: Kinect, webcam and mouse are interchangeable, and the simulator tests the same code path. | Separate code per input. |
| **Fist *or* push to grab** | At 3–4 m the Kinect recognises fists poorly, but it does see how far a hand is in front of the shoulder. | Fist only (unreliable at distance). |
| **Hands must be raised** above the hip | People just walking by do not disturb the cloud. | Every tracked hand counts (noisy). |
| **Hand height relative to the person's own shoulders** | Tall and short visitors, children and wheelchair users reach the whole wall equally. | Absolute height (only adults of average height reach the top). |
| **Everything offline** (`vendor/`, `app://`) | Trade-fair networks are unreliable. A custom `app://` scheme serves files without a local web server, so there are no firewall prompts. | CDN (fails offline), local HTTP server (firewall prompt, extra process). |
| **No bundler or framework** for the wall | Native ES modules are enough for ~1,600 lines. Nothing to build, nothing to configure. | Vite / React (extra tooling, no benefit here). |

### Limitations and known challenges

- **The Kinect v2 is discontinued** and Windows-only. The architecture limits the dependency to one small program (the bridge), so a newer depth sensor would only need a new bridge that sends the same JSON.
- **Electron 35 is out of support.** It works, but should be upgraded before a long-term deployment (see [Development notes](#10-development-notes)).
- **Glass and mirrors** reflect the Kinect's infrared light and confuse the depth image. The venue's corridor has mirrors: test on site.
- **Two Kinects** close to each other can interfere.
- **Face tracking** needs good light, and only works when the face files are next to the `.exe`.

---

## 9. Testing

| Test | How to run | What it checks |
| :--- | :--- | :--- |
| Wall smoke test | `cd WallDemoKinect && npm test` | Starts the real app with the Kinect simulator, waits for the first rendered frame, fails on any error in the log. Needs a desktop with a GPU. |
| TouchDetector self-check | Windows: double-click `experiments/KinectTouchWall/test.bat` | Wall-plane fitting, hover vs. touch, lift-off and the corner mapping, on a simulated slanted wall. No Kinect needed. |
| Kinect without hardware | `npm run start:kinect-sim`, press **D** | Simulated people walk, wave, grab and push; the debug view shows their skeletons. |
| Watchdog | **Shift+W** in the app | Freezes the render loop on purpose; a new window should take over without a blank screen. |

**What has been tested during the refactoring** (macOS, Apple M4, Electron 35, Kinect simulator):
- Start-up, theme, sound, panel, Kinect mapping and grab modes, opening a card with the mouse, memory reset.
- Watchdog recovery after a freeze (Shift+W) and after a renderer crash.
- The low-fps restart.
- Closing the window quits the app.
- The particle layout is bit-for-bit identical before and after the code was split into modules (checksum of the layout texture).

**Performance**, measured with Chrome DevTools Protocol on the same machine:

| | Before | After |
| :--- | :--- | :--- |
| Frame rate | 160 fps (display limit) | 160 fps |
| JavaScript time per frame | ~0.2 ms | ~0.2 ms (no measurable change) |
| Memory allocated per frame, normal view | 13.3 KB | 10.2 KB (−24 %) |
| Memory allocated per frame, Kinect debug view | 40.7 KB | 13.1 KB (−68 %) |
| `node_modules` size | 408 MB | 352 MB |

**Known limitations of the testing:**
- **Not tested with a real Kinect during this refactoring:** the work was done on a Mac. The Kinect integration was tested with the simulator, which sends the same messages as the bridge.
- **The C# code was not compiled during this refactoring** (no C# compiler on macOS). The C# changes are comments, a build-script comment and the new self-check. Run `build.bat` and `test.bat` on Windows to confirm.
- There are no automated tests for the WPF windows. They are interactive tools, tested by hand with the Kinect.

---

## 10. Development notes

**Important implementation details**
- **Seeded randomness.** The particle layout comes from a seeded random generator (`util.js`). The order of the random calls in `scene.js` is part of the layout: moving them changes the web.
- **Material count.** The number of materials is compiled into the particle shader. Saved collective memory is only restored when that number is unchanged.
- **Simulator stays in sync.** The bridge's JSON format (`hello`, `frame`, `preview`) is described in [WallDemoKinect/README.md](WallDemoKinect/README.md#bridge-messages) and must stay identical in `Bridge.cs` and the simulator in `src/kinect.js`.
- **Live tuning.** Most values can be changed from the DevTools console (Ctrl+Shift+I): `dataWeb.CFG`, `dataWeb.uniforms.uFlow.value = 1`.

**Known issues**
- Electron 35 no longer receives security updates. Upgrading should be low-risk (the app uses only standard APIs), but must be tested on the Kinect PC.
- When the debug view is open, the app asks the bridge for a silhouette image 10× per second. Close the debug view (D) during the exhibition.
- KinectExplorer redraws its overlay with new WPF shapes each body frame. That is fine for a test tool, but slow with all options on.

**Future improvements**
- Real material data and photos from ARCHITECT@WORK (replace `src/materials.js`).
- Official Le Corbusier colour values instead of the estimates in `src/palette.js`.
- On-site calibration of `CFG.kinect.wallWidth` and the push distances with real visitors.
- If touch on the wall is wanted, merge the KinectTouchWall algorithm into the bridge.

---

## 11. Additional documentation

- [AGENTS.md](AGENTS.md): conventions, constraints and rules for anyone (human or AI) changing the code.
- [DESIGN.md](DESIGN.md): colours, typography, layout, interaction and motion guidelines.
- [WallDemoKinect/README.md](WallDemoKinect/README.md): the wall in detail: controls, settings, watchdog, message format.
- [experiments/KinectExplorer/README.md](experiments/KinectExplorer/README.md) and [experiments/KinectTouchWall/README.md](experiments/KinectTouchWall/README.md), with Dutch setup guides in each folder's `LEESMIJ.txt`.

### Third-party code

- [Three.js](https://github.com/mrdoob/three.js) 0.160.0, MIT License
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.14 and the hand landmarker model, Apache License 2.0
- Simplex noise in `shaders.js`: Ashima Arts / Stefan Gustavson, MIT License
- Kinect for Windows SDK 2.0: Microsoft, not included in this repository
