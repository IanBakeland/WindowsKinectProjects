# Data Web · Kinect v2 prototypes

Prototypes and test tools made with a **Microsoft Kinect v2 (Xbox One)** for *Data Web*, an interactive installation concept for ARCHITECT@WORK Kortrijk 2027. Student project, bachelor DEVINE, Group 19.

> The Kinect only measures where people are; nothing is recorded or stored (except the optional CSV export in KinectExplorer, which you start yourself). The product photos are A@W exhibitor material, used here for the prototype.

---

## 1. Project overview

**What is it?** *Data Web* is a large wall of **400,000 particles** that form slowly drifting clouds of A@W product photos. The wall reacts to the people in front of it, seen by a Kinect v2:
- **Walking past**, the particles move with you, like the wind you make.
- **Standing still**, a material (a product cut out of its photo) is built from particles in front of you, so the product shows clearly. While nobody is there, the wall forms one by itself now and then.
- Walk on, and the shape dissolves back into the flow.

**What problem does it address?** At a trade fair, visitors walk past hundreds of stands and rarely stop for a screen. *Data Web* reacts to what people already do (walking, stopping), so it needs no app, no touch, no gesture and no instructions. Up to six people can play at once, at any height.

**Where does it come from?** The particle look is the TouchDesigner wall `AW_materiaalmuur.9.toe`, ported to the web in the sibling project *ThreeToTouchDesigner* (WebGPU, touch + phone zones). This repository takes that particle field, removes touch, phones and QR codes, and drives it with the Kinect instead.

**What is in this repository?**

| Folder | What it is | Status |
| :--- | :--- | :--- |
| [`WallDemoKinect/`](WallDemoKinect) | **The prototype.** The wall as an Electron app, plus a small C# *Kinect Bridge* that streams where people are. | Main deliverable |
| [`experiments/KinectExplorer/`](experiments/KinectExplorer) | Test tool that shows everything the Kinect can do (colour, depth, infrared, skeletons, hand states, face, audio direction), each feature switchable. Used to decide which Kinect features the wall can rely on. | Research tool |
| [`experiments/KinectTouchWall/`](experiments/KinectTouchWall) | Experiment: turn any wall or table into a touch surface with only the depth camera. Tested whether "touching the projection" could replace mid-air gestures. | Research tool |

Earlier versions of the wall (a web of material clusters with hand tracking, material cards, a collective memory and sound) are in the Git history up to commit `3005315`.

---

## 2. Technology stack

| Technology | Used in | What it does and why |
| :--- | :--- | :--- |
| **Kinect v2** (hardware) | all | Depth + infrared camera (512 × 424, 0.5–4.5 m, 70° wide). Its runtime tracks up to **6 people** with 25 joints, without markers. The wall uses one joint per person. |
| **Kinect for Windows SDK 2.0** | all C# code | Microsoft's driver, runtime and `Microsoft.Kinect.dll`. Free, Windows-only. |
| **C# 5 on .NET Framework 4** | `kinect-bridge/`, experiments | Everything that talks to the Kinect. See [why C# and not C++](#why-c-and-not-c). |
| **WPF** | experiments | Windows' built-in UI framework for the test tools. |
| **JavaScript (ES modules)** | the wall | The wall's logic. Native browser modules: no bundler, no build step. |
| **Three.js r187, WebGPU build** (`three/webgpu`, `three/tsl`) | the wall | Renderer, camera, storage buffers, sprites and the post-processing pipeline. Its `wgslFn()` runs our hand-written WGSL as it is. |
| **WGSL** (WebGPU shading language) | the wall | All particle maths on the GPU: the photo forms, the gather shapes, the wind, the spring physics, the folds, the sprite and the colour grade (`src/shaders/`). |
| **WebGPU** | the wall | Compute shaders and storage buffers: 400k particles are updated every frame without ever leaving the GPU. WebGL has no compute shaders. |
| **Electron 35** | the wall | Packages the page as a desktop app (Windows installer, macOS dmg): full-screen kiosk control, keeps the screen awake, starts the Kinect Bridge, runs the watchdog. Electron 35 is Chromium 134, which has WebGPU on by default. |
| **electron-builder** | the wall | Builds the installers (`npm run dist:win`). |
| **Node.js test runner** (`node:test`) | the wall | Logic test of the wind/gather rules, built into Node: no test framework to install. |

Three.js and the photos are copied into `WallDemoKinect/` (`vendor/`, `photos/`), so the wall runs **fully offline**. Trade-fair Wi-Fi is unreliable, and a CDN outage must not blank the wall.

### Why C# and not C++?

The Kinect SDK 2.0 offers a **native C++ API** (`Kinect.h`, COM-style interfaces), a **managed .NET API** (`Microsoft.Kinect.dll`, for C#) and a WinRT API. We chose **C#**:

- **Same features, same speed where it counts.** Skeleton tracking runs inside Microsoft's Kinect runtime, so C++ would not track people any faster. The bridge only reads one joint per person, the depth image at a quarter of its resolution to find people early, and a small infrared image for the debug view.
- **Simpler and safer code.** No manual `Release()` of COM objects and no pointer bugs; frame objects are released with a `using` block.
- **No Visual Studio needed.** `csc.exe` ships with every Windows 10/11 PC as part of .NET Framework 4. The `build.bat` files use it, so anyone can rebuild on the exhibition PC by double-clicking.

The trade-off: that compiler only understands **C# 5** (2012). The code avoids newer syntax (`$"..."`, `?.`, `nameof`, `=>` members), and the `.csproj` files pin `LangVersion` 5 so Visual Studio enforces the same rule.

**Why not use the Kinect directly from JavaScript?** The Node.js add-ons for the Kinect v2 are unmaintained native modules that must be rebuilt for every Electron version. A separate bridge program is more robust: a Kinect or driver crash does not stop the wall, Electron can be updated without touching Kinect code, and the bridge can even run on another PC.

### How the connection to the Kinect works

```
Kinect v2 ──USB 3──▶ Kinect runtime (KinectService, installed with the SDK)
   (with the            │  does the body tracking, shares the sensor with every program
   Windows adapter)     ▼
                  Microsoft.Kinect.dll  ◀── KinectBridge.exe (C#) ──WebSocket──▶ the wall
```

1. **Hardware.** The Kinect v2 connects through the *Kinect Adapter for Windows* (power + USB 3.0). It needs a real Intel/AMD Windows PC with a USB 3 controller and a DirectX 11 GPU. It does not work on a Mac, in a virtual machine or on Windows on ARM.
2. **Runtime.** The SDK installs the driver and the *Kinect runtime*, which does the body tracking. Programs only receive the results.
3. **Code** (`WallDemoKinect/kinect-bridge/src/Bridge.cs`):
   ```csharp
   KinectSensor sensor = KinectSensor.GetDefault();           // connect to the runtime (works without a Kinect too)
   BodyFrameReader reader = sensor.BodyFrameSource.OpenReader();
   reader.FrameArrived += OnBody;                              // 30× per second
   sensor.Open();

   void OnBody(object s, BodyFrameArrivedEventArgs e) {
       using (BodyFrame f = e.FrameReference.AcquireFrame()) { // dispose quickly, or no new frames arrive
           if (f == null) return;
           f.GetAndRefreshBodyData(bodies);                    // refills the same 6 Body objects
           t = f.RelativeTime.TotalSeconds;                    // the sensor's own clock
       }
       // per person: SpineMid, or the depth image before the skeleton locks on → JSON → WebSocket
   }
   ```
4. **To the wall.** `KinectBridge.exe` sends JSON over `ws://127.0.0.1:8181`. Electron relays the messages to the page.

### What the bridge does for the Kinect v2

- **People from the first frame, also from the side.** Skeleton tracking needs about a second of someone facing the sensor, and often misses people walking past or half out of view. So the bridge also finds people in the depth image (`DepthPeople.cs`); the skeleton takes over the same slot once it has locked on.
- **One joint per person: SpineMid.** It is the steadiest joint while walking: hands and feet swing, and the head bobs.
- **The sensor's own clock** (`BodyFrame.RelativeTime`, exact 1/30 s steps) timestamps every frame. Walking speeds computed from it do not jitter with USB or thread timing.
- **Body frames are skipped** entirely while nothing is connected.
- **The infrared reader stays paused** (no events at all) until the debug view asks for it. Then it sends 10 images per second at 256 × 212, each pixel the average of 2 × 2 (which also halves the sensor noise).
- **No garbage per frame**: the JSON builder and the image buffers are reused.
- **Face tracking, audio and hand states are not used.** Earlier versions read them; they cost CPU and GPU on the Kinect PC, and the walking/standing interaction does not need them.

---

## 3. Architecture overview

```
┌──────────────────────────┐  JSON over WebSocket   ┌──────────────────────────┐   IPC    ┌─────────────────────────────────┐
│ KinectBridge.exe (C#)    │  ws://127.0.0.1:8181   │ Electron main (main.js)  │ ───────▶ │ Wall page (index.html + src/)   │
│ reads the Kinect SDK:    │ ─────────────────────▶ │ - starts/restarts bridge │          │ kinect.js  bodies (or simulator)│
│ one point per person,    │                        │ - serves files (app://)  │ ◀─────── │ people.js  → wind / gather      │
│ infrared image on demand │ ◀── {"cmd":"preview"}  │ - watchdog (layers 2, 3) │ heartbeat│ particles.js + shaders (WebGPU) │
└──────────────────────────┘                        └──────────────────────────┘          │ overlay.js debug · watchdog.js  │
        Windows only                                       Windows / macOS                └─────────────────────────────────┘
```

**Per frame**, `src/app.js`:
1. takes the latest Kinect bodies (and the mouse, while dragging) as *samples*: a slot, the sensor time, and the position on the floor;
2. `people.js` turns them into **person slots**: smoothed position on the wall, speed over the floor, and the two numbers the shader needs, `wind` and `gather` (0..1);
3. `particles.js` renders the fold texture, copies ~30 numbers and the person slots into uniforms, runs **one compute step for all 400k particles**, then draws them as sprites and applies the colour grade;
4. `overlay.js` draws the debug view (only when **D** is on);
5. the watchdog is told that a frame was drawn.

The particle state (position, velocity, colour) never leaves the GPU.

**Never a blank screen.** A wall that runs all day will eventually hit a GPU driver reset or a frozen page. Three layers handle that:
1. **In the page** (`src/watchdog.js`): WebGPU device lost or the field failed to start, a stalled render loop (> 3.5 s), sustained < 3 fps, a nearly full JS heap. It saves a little state (the moment in the flow, debug view, panel) every second.
2. **In Electron** (`main.js`): watches the page's heartbeat (6.5 s) and Chromium crash events. After two GPU failures it drops from 400k to 150k particles.
3. **Seamless swap**: a replacement window loads hidden, continues from the saved moment, and is only shown once it has drawn. Then the old window is removed.

**Simulator.** `src/kinect.js` can generate the bridge's messages itself: people walk past at 1.1–1.6 m/s, two of them stop for a while, plus a rough infrared image. The whole wall can be developed without a Kinect.

**Kinect on another computer.** The bridge speaks plain WebSocket, so the wall can run on a Mac while the Kinect is plugged into a Windows PC (`start-bridge-for-other-computer.bat` + `--kinect-host=<ip>`).

---

## 4. Project structure

```
.
├── README.md                 this file
├── AGENTS.md                 rules and context for AI coding agents (and new developers)
├── DESIGN.md                 the look, the interaction and the motion
├── WallDemoKinect/           THE PROTOTYPE
│   ├── main.js               Electron main process: file serving, watchdog layers 2-3, Kinect Bridge
│   ├── preload.js            the only bridge between page and Electron
│   ├── index.html            canvases, staff panel, import map
│   ├── styles.css            panel and debug view
│   ├── src/                  the wall's logic, one ES module per concern
│   │   ├── app.js            entry point: main loop, keys, mouse, info panel
│   │   ├── config.js         every tuning value (CFG) and URL parameter
│   │   ├── kinect.js         connection to the Kinect Bridge + the simulator
│   │   ├── camera.js         webcam instead of a Kinect (--camera); detector.worker.js runs MediaPipe
│   │   ├── sound.js          the soundscape: drone + a sound per person that moves with them (settings: ../sound.json)
│   │   ├── people.js         bodies → per-person wind and gather, the ambient visitor (pure logic, tested in Node)
│   │   ├── particles.js      WebGPU field (TouchWall's particle system): renderer, camera, one frame
│   │   ├── web.js, reveal.js the web and the materials: compute step + sprites (folds.js: fold light)
│   │   ├── network.js        people → hand data for the shaders (materials.js: which material, links.js: bridges)
│   │   ├── compositor.js     grade → materials over the web → bloom, and the density for the physics
│   │   ├── library.js        photos, cut-outs, depth maps and colours for the WebGPU field
│   │   ├── particles-webgl.js a simpler field in WebGL2 (the previous one), for GPUs without WebGPU
│   │   ├── photos.js         product photos → pixels for the WebGL2 field
│   │   ├── overlay.js        debug view: infrared image, movement arrows, gather rings
│   │   ├── watchdog.js       in-page watchdog and state saving
│   │   └── shaders/          WGSL: particles, sim, reveal, composite, density, glow, sprite, noise, folds, grade; gl/: the WebGL2 field
│   ├── photos/               213 product photos + photos.csv, groups.csv, colors.csv, cutout/, depth/
│   ├── kinect-bridge/        C# Kinect Bridge (Bridge.cs, Server.cs) + build.bat
│   ├── sound.json            the sound, exported from the Data Web sound tool
│   ├── test/                 people.test.mjs: wind/gather logic; sound.test.mjs: note names
│   ├── scripts/smoke-test.js starts the real app and checks it draws (npm test)
│   ├── scripts/serve.js      npm start: the page on localhost for a browser
│   ├── vendor/three/         three.js r187 (WebGPU build + the blur addon), for offline use
│   ├── vendor/mediapipe/     MediaPipe Tasks Vision + person detector model (--camera only)
│   └── vendor/three-webgl/   three.js r160 (WebGL build), for the WebGL2 field
└── experiments/
    ├── KinectExplorer/       C#/WPF: every Kinect feature, switchable
    └── KinectTouchWall/      C#/WPF: depth-camera touch surface (+ self-check in tests/)
```

**Where does new code go?**
- How people affect the field: the rules in `people.js` and `network.js`, the effect in `shaders/particles.wgsl`, `sim.wgsl` (wake) and `reveal.wgsl` (materials), the numbers in `config.js`.
- The look of the field: `shaders/particles.wgsl`, `composite.wgsl` and `CFG.field`.
- New data from the Kinect: add it to `Bridge.cs` **and** to the simulator in `kinect.js`, and document it in *Bridge messages* in `WallDemoKinect/README.md`.
- A new experiment gets its own folder in `experiments/`.

---

## 5. Installation

### Prerequisites

| For | You need |
| :--- | :--- |
| Running the wall (any computer) | [Node.js](https://nodejs.org) 20 or newer, and a GPU with WebGPU (any DirectX 12 GPU on Windows, any Apple Silicon Mac) |
| Using a Kinect | A Windows 10/11 PC with an Intel or AMD processor, USB 3.0 and a DirectX 11 GPU · the Kinect v2 + *Kinect Adapter for Windows* · the free [Kinect for Windows SDK 2.0](https://www.microsoft.com/en-us/download/details.aspx?id=44561) (restart after installing) |
| Building the C# programs | Nothing extra: `build.bat` uses the C# compiler that is part of Windows |

Check the Kinect once with **SDK Browser v2.0 → Kinect Configuration Verifier**. Plug it directly into a blue USB 3 port (no hub; Intel or Renesas USB controllers work best) and turn off "USB selective suspend" in Windows' power options, so the Kinect does not drop out.

### Placing the Kinect

- **Centred under (or above) the wall**, at about 0.8–1.0 m height, tilted so that people at 1.5–4 m are fully in view. Body tracking works from 0.5 to 4.5 m and is best between 1.5 and 3.5 m.
- **Width:** the Kinect sees about 70°, roughly 3.5 m across at 2.5 m distance. Set `CFG.kinect.width` to the width of floor that should span the whole wall, then walk from edge to edge with the debug view (**D**) on to check it.
- **Avoid** direct sunlight on the sensor or the floor, and mirrors or glass in view: they disturb the infrared light the Kinect works with. If people move the wrong way on the wall, set `CFG.kinect.mirror`.

### Installing the wall

```bash
cd WallDemoKinect
npm install
```

No environment files or API keys are needed.

### Building the Kinect Bridge (Windows, once)

Double-click `WallDemoKinect\kinect-bridge\build.bat`. It creates `kinect-bridge\bin\KinectBridge.exe` and copies `Microsoft.Kinect.dll` next to it.

---

## 6. Running the project

```bash
cd WallDemoKinect
npm start                  # in the browser with the webcam, http://localhost:8080 (any OS, needs WebGPU)
npm run app                # the app with the Kinect (on Windows the app starts the bridge itself)
npm run start:kinect-sim   # the app without a Kinect: simulated people (any OS)
```

| Flag | Effect |
| :--- | :--- |
| `--kinect-sim` | start with the Kinect simulator on (also: Shift+K) |
| `--kinect-host=192.168.1.20` | use a Kinect Bridge on another PC |
| `--kinect-port=8181` | other bridge port |
| `--no-kinect` | do not start or connect to the bridge |
| `--points=250000` | fewer particles, for a slower GPU (default 400000) |

Keys: **D** debug view (infrared + arrows), **S** sound on/off, **H** hide the panel, **F** full screen, **Shift+K** simulator, **Shift+W** test the watchdog. Drag with the mouse to act as a person. Details: [WallDemoKinect/README.md](WallDemoKinect/README.md).

The experiments (Windows + Kinect): in `experiments/KinectExplorer/` or `experiments/KinectTouchWall/`, double-click `build.bat` once, then `start.bat`. Each folder has a Dutch guide (`LEESMIJ.txt`).

---

## 7. Build and deployment

```bash
cd WallDemoKinect
npm run dist:win    # Windows x64 installer (NSIS), includes kinect-bridge/bin → build the bridge first
npm run dist:mac    # macOS Apple Silicon .dmg (no Kinect on Mac: simulator, mouse or a remote bridge)
```

Installers appear in `WallDemoKinect/dist/`.

**On the exhibition PC:**
1. Install the Kinect SDK 2.0 (or the Kinect Runtime 2.0) and restart.
2. Run the installer and start *Data Web Wall Demo*. The bridge starts with it.
3. Press **D** and calibrate (see *Placing the Kinect*), then **D** again, **F** for full screen and **H** to hide the panel.
4. If the frame rate in the panel is low, install the low-end build (`...-win-x64-lowend.exe`, 100k particles), or start the app with `--points=250000` (a shortcut with that argument).

The macOS build is not signed with a paid Apple certificate: right-click the app → *Open* the first time.

---

## 8. Technical decisions

| Decision | Why | Alternatives considered |
| :--- | :--- | :--- |
| **Walking and standing** instead of hand gestures | Passers-by already do it; no learning, no instructions, works for every body. Gestures (raise a hand, make a fist) must be discovered or explained; walking past cannot be done wrong. | Hand stirring + fist to open cards (previous version, in Git history), touch on the wall (KinectTouchWall), phones + QR codes (ThreeToTouchDesigner). |
| **One joint per person** (SpineMid) | Steadiest point while walking; all the interaction needs. Less data, less noise. | Full skeletons (25 joints × 6 people at 30 fps; unused). |
| **People from the depth image first, the skeleton after** (`DepthPeople.cs`) | Skeleton tracking needs about a second of someone facing the sensor and often never locks on to a walker seen from the side: exactly the people the wind is for. In the depth image they are there in the first frame. Pixels in front of the learnt empty room are projected onto the floor; seen from above, a whole body is one patch in any pose. The skeleton takes over the same slot once it locks on (steadier, and it separates people standing close together); the position difference fades out over 0.4 s, because a jump would read as a gust. | Skeletons only (late, misses the sides); depth only (two people close together merge into one); the Kinect's body index alone (it only marks people the skeleton tracking already has). |
| **Speed from the sensor's timestamps**, smoothed over 0.25 s | Kinect frames arrive unevenly over USB; the sensor clock does not. Smoothing removes the ~1 cm joint noise, so standing reads as standing. | Event arrival time (jittery speeds). |
| **Wind as drag toward the person's speed**, not a push | Particles take on the walker's speed and stop accelerating at that speed, like air being carried along. The existing spring pulls them home: a natural wake. | A force proportional to speed (particles overshoot and fly off). |
| **The ThreeToTouchDesigner field** (WebGPU, WGSL) | The design reference is the TouchDesigner wall; this port reproduces it line by line. Reusing it keeps one look across both projects. | Keeping the previous WebGL material web (a different look); TouchDesigner itself (licence, Windows/Mac machine with TD). |
| **WebGPU instead of WebGL** | Compute shaders and storage buffers: 400k particles with photo sampling per frame. | WebGL ping-pong textures (the previous version: 200k particles, simpler maths). |
| **A WebGL2 fallback of the same field** | The test PC's Intel HD 4000 (2012) has no DirectX 12 or Vulkan driver, so Chromium offers it no WebGPU at all; forcing WebGPU through its experimental Direct3D 11 mode only drew a black screen. WebGL2 runs on it, as the older WebGL wall already showed. So the field also exists as WebGL2 (`particles-webgl.js`, GLSL ports of the WGSL shaders, same maths and seeds), chosen automatically when WebGPU is missing. **WebGPU stays the target for the real installation**: compute shaders update the particles without a fragment pass per frame, storage buffers feed the sprites directly, and the photo sampling scales to 400k particles. The WebGL2 version needs three textures written per frame, has no compute, and is meant for old or weak GPUs (60k particles on the HD 4000). | Only WebGPU (black screen on older PCs); only WebGL2 (gives up the headroom of WebGPU on the exhibition PC); WebGPU in Chromium's CPU fallback (SwiftShader, far too slow). |
| **A low-end Windows build** (100k particles) | The particle count is the one setting that needs a restart, and staff should not edit shortcuts on site. A separate installer with the count baked in (`dist:win:lowend`) works on weak GPUs out of the box; `--points` still overrides it. 100k sits between the HD 4000's 60k and the watchdog's 150k fallback. | Only `--points` (needs a shortcut edit); detecting the GPU and choosing a count (unreliable: the adapter info says little about speed). |
| **WebGL2 after a failed WebGPU start** | Some drivers offer a WebGPU adapter that then fails to start the field. Restarting on WebGPU would fail the same way, so the watchdog restarts that window on WebGL2 until the app is restarted. A device lost while running (driver reset) stays on WebGPU: that is usually temporary. | Restarting on WebGPU forever (a black wall); WebGL2 for every GPU error (gives up WebGPU after one driver reset). |
| **Separate C# bridge** | Isolation (a Kinect crash does not stop the wall), no native Node add-ons, the wall runs on any OS. | Node add-on for the Kinect (unmaintained, needs C++ build tools). |
| **C# 5 + `build.bat`** | Builds on any Windows PC without Visual Studio. | C++ (more complex), newer C# (needs the .NET SDK). |
| **Everything offline** (`vendor/`, `photos/`, `app://`) | Trade-fair networks are unreliable; `app://` serves files without a local web server (no firewall prompt). | CDN, local HTTP server. |
| **No bundler or framework** | Native ES modules and an import map are enough; shaders are loaded with `fetch`. Nothing to build. | Vite (used by ThreeToTouchDesigner for `?raw` imports and its phone server, neither needed here). |
| **No GUI parameter panel** (lil-gui in ThreeToTouchDesigner) | One fewer dependency; `dataWeb.CFG` in DevTools covers live tuning for staff. | lil-gui. |

### Limitations and known challenges

- **GPU load.** The field is far heavier than the previous web. Measured on an Apple M4 (base GPU): ~33 fps at 400k particles with people present, ~44 fps at 150k, ~100 fps at 20k. About 40 % of the frame is drawing the sprites (fill rate), the rest is the compute shader. A desktop GPU in the Kinect PC is expected to be faster, but **this is not measured yet**; `--points` and the automatic 150k fallback are there for that.
- **WebGPU on the Kinect PC** depends on its GPU and driver (Windows needs DirectX 12). Without it the wall switches to its WebGL2 version (same field, GLSL ports of the shaders), which needs fewer particles: an Intel HD 4000 draws 60k at ~28 fps. The first start compiles the shaders for ~15 s on such a GPU; later starts use Chromium's shader cache.
- **The Kinect v2 is discontinued** and Windows-only. Only the bridge depends on it: a newer depth sensor needs a new bridge that sends the same JSON.
- **Tracking at the edges.** The depth image finds people from their second frame in view (one frame alone could be noise), also half out of the picture. While only the depth image has someone, their point is the centre of their visible part, so it lies a little off at the very edge until the skeleton takes over. People beyond ±`CFG.kinect.width`/2 across the room are past the wall's edge; widen it if the sides matter.
- **The empty room is learnt, not calibrated.** The bridge keeps the farthest depth seen per pixel. Something placed in the room becomes part of it after 30 s; someone standing untracked in one spot for 30 s would too (the skeleton normally has them long before).
- **Electron 35 is out of support.** Upgrade together with a test on the Kinect PC.
- **Glass, mirrors and sunlight** disturb the infrared light. Test on site.

---

## 9. Testing

| Test | How to run | What it checks |
| :--- | :--- | :--- |
| `npm test` (wall) | `cd WallDemoKinect && npm test` | 1. `test/people.test.mjs` (Node, no GPU): walking gives wind in the walking direction and no gather; standing with Kinect-like jitter gathers after the delay and dissolves when walking on; someone who leaves fades out, and a new person appears where they stand. 2. `scripts/smoke-test.js`: starts the real app with the simulator, waits for the first rendered frame, fails on any error in the log. Needs a desktop with a GPU. |
| TouchDetector self-check | Windows: `experiments/KinectTouchWall/test.bat` | The touch-wall algorithm on a simulated wall. No Kinect needed. |
| Kinect without hardware | `npm run start:kinect-sim`, press **D** | Simulated people walk and stop; the debug view shows the infrared image, arrows and gather rings. |
| Watchdog | **Shift+W** in the app | Freezes the render loop on purpose; a new window takes over without a blank screen. |

**Tested during this change** (macOS, Apple M4, Electron 35, simulator): start-up; photos load and the field renders; wind and gather with the simulator and the mouse; the debug view; freeze recovery (Shift+W: caught after 4 s, replacement window shown 0.5 s later); `--points`. The C# bridge **compiles as C# 5** against a stub of the Kinect API (dotnet, `LangVersion` 5).

**Measured** (same machine, Chrome DevTools Protocol, simulator):

| | Previous wall (WebGL, 200k) | This wall (WebGPU, 400k) |
| :--- | :--- | :--- |
| Frame rate | 113 fps | ~33 fps (150k: ~44 fps) |
| JS heap after start | 22 MB | 33 MB (256 MB before freeing the photo array after upload) |
| Start to first frame | 0.4 s | 0.7 s (213 photos + shader compile) |
| `vendor/` size | 26.7 MB (three, MediaPipe, hand model) | 3.7 MB (three) + 11 MB photos |

**Tested on Windows** (Windows 11, Intel HD 4000, real Kinect v2, Electron 35): the bridge builds with `build.bat` and delivers frames; the wall falls back to WebGL2 by itself and draws 60k particles at ~28 fps; gather with the simulator; `npm test` passes.

**TouchWall's particle system** (Dec 2026, macOS, Apple M-series, Electron 35): the WebGPU field with 400k + 480k particles runs at ~55 fps; materials form at the simulator's standing people and by themselves when nobody is there; walkers leave a wake; `--webgl` still draws the WebGL2 field. The webcam path was tested with a generated video stream (MediaPipe loads offline, ~8 results/s in its worker, the wall stays ~50 fps), **not yet with a real camera and real people**.

**Not tested:** WebGPU on a Windows GPU that has it (the exhibition PC; TouchWall's field needs more of the GPU than the previous one: 880k particles plus bloom), the Windows installer. Run `build.bat`, `npm run app` and the debug view on the Kinect PC before the event.

---

## 10. Development notes

- **Bridge and simulator stay in sync.** The message format (`hello`, `frame`, `ir`) is in [WallDemoKinect/README.md](WallDemoKinect/README.md#bridge-messages).
- **`MAX_PEOPLE`** (8: Kinect slots 0–5, mouse 6, ambient visitor 7) must match `MAX_TOUCHES` in `src/shaders/sim.wgsl`; the shaders pack 4 people per `mat4` uniform. In the WGSL files a "touch" or "hand" is a person (the names come from TouchWall).
- **WGSL files**: the main function must stay first in each file (`wgslFn` parses the first declaration).
- **Live tuning:** DevTools (Ctrl+Shift+I) → `dataWeb.CFG.people.windDrag = 4`, `dataWeb.CFG.field.blobs = 3`.
- **Saved state** lives in localStorage under `aaw_wall_state_v2`. The old `aaw_wall_watchdog_state_v1` (collective memory of the previous material web) is removed on start: that feature no longer exists.

**Future improvements**
- Measure the frame rate on the Kinect PC and set `--points` accordingly.
- Calibrate `CFG.kinect.width`, `gatherY` and the speed thresholds with real visitors.
- Show the gathered product's name (the photo's title is in `photos.csv`).

---

## 11. Additional documentation

- [AGENTS.md](AGENTS.md): conventions, constraints and rules for anyone (human or AI) changing the code.
- [DESIGN.md](DESIGN.md): the look, the interaction values, motion and accessibility.
- [WallDemoKinect/README.md](WallDemoKinect/README.md): the wall in detail: controls, settings, watchdog, message format.
- [experiments/KinectExplorer/README.md](experiments/KinectExplorer/README.md) and [experiments/KinectTouchWall/README.md](experiments/KinectTouchWall/README.md), with Dutch setup guides in `LEESMIJ.txt`.

### Third-party code

- [Three.js](https://github.com/mrdoob/three.js) r187, MIT License (`WallDemoKinect/vendor/three/LICENSE`)
- [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.3.0 + EfficientDet-Lite0, Apache License 2.0 (`WallDemoKinect/vendor/mediapipe/LICENSE`)
- Simplex noise in `noise.wgsl`: Ashima Arts / Stefan Gustavson, MIT License
- WebGPU particle shaders, cut-outs and depth maps: from TouchWall, a port of the TouchDesigner project `Particle_Web_Final.toe`; the WebGL2 field's shaders: from `AW_materiaalmuur.9.toe` via ThreeToTouchDesigner
- Kinect for Windows SDK 2.0: Microsoft, not included in this repository
