# AGENTS.md

Instructions for AI coding agents (and new developers) working in this repository. Read [README.md](README.md) for the full picture and [DESIGN.md](DESIGN.md) before any visual change.

## What this is

Kinect v2 prototypes for *Data Web*, an interactive particle wall for ARCHITECT@WORK (student project, DEVINE). The wall is a field of A@W product photos made of 400k particles (TouchWall's particle system, a port of the TouchDesigner project *Particle_Web_Final*): people **walking past** leave a wake, people **standing still** get a material built from particles in front of them, and with nobody there the wall forms one by itself. No touch, no gestures, no phones, no text on the wall.
- `WallDemoKinect/` is **the product**: an Electron app (JS, three.js WebGPU, WGSL) plus `kinect-bridge/`, a C# program that reads the Kinect and streams JSON over a WebSocket.
- `experiments/` holds **research tools** (C#/WPF). They are kept as a record of what was tested. Do not merge them into the wall and do not delete them.

## Stack and hard constraints

| Area | Constraint | Why |
| :--- | :--- | :--- |
| C# (bridge, experiments) | **C# 5 only**: no `$"..."`, `?.`, `nameof`, `=>` members, `out var`, tuples | Built by `csc.exe` from .NET Framework 4 (`build.bat`), so no Visual Studio is needed. `LangVersion` 5 in the `.csproj` files enforces it. |
| C# | Windows x64, Kinect for Windows SDK 2.0 (`%KINECTSDK20_DIR%`) | The SDK only exists for Windows on Intel/AMD. |
| Wall JS | Native ES modules with an import map, **no bundler, no framework** | Nothing to build; runs offline. |
| Wall dependencies | `three` r187 (WebGPU build) is **vendored** in `WallDemoKinect/vendor/three/`, `three` r160 (WebGL build, for the WebGL2 fallback) in `WallDemoKinect/vendor/three-webgl/`, the photos (+ cut-outs, depth maps) in `WallDemoKinect/photos/`, MediaPipe (only for `--camera`) in `WallDemoKinect/vendor/mediapipe/`; npm only has `electron` and `electron-builder` | Must run offline at a trade fair. Do not add CDN URLs or runtime npm packages. |
| Electron | 35 (out of support, Chromium 134 with WebGPU). Upgrade only together with a test on the Kinect PC | The app runs unattended; untested upgrades are a risk. |
| Shaders | WGSL in `src/shaders/`, run through three's `wgslFn` / `wgsl`. The main function must be the **first** declaration in its file. `MAX_TOUCHES` (8) in `sim.wgsl` is compile-time and must match `MAX_PEOPLE` in `src/config.js` | `wgslFn` parses the first function; uniform sizes are fixed. |
| WebGL2 fallback | `src/particles-webgl.js` + `src/shaders/gl/` draw the **previous, simpler field** (wind and a gathered shape, no materials, bridges or bloom) on GPUs without WebGPU (e.g. Intel HD 4000: no DirectX 12). `app.js` picks it by itself; `--webgl` forces it. Keep it working; `noise`, `folds` and `grade` are shared maths with their WGSL files, so change those together | TouchWall's field needs WGSL compute; a WebGL2 port of it would be a project of its own. |
| Line endings | `.bat` and `.txt` are **CRLF** (`.gitattributes`); `.cs` are UTF-8 with BOM | `cmd.exe` misreads LF batch files. Preserve the BOM and endings when editing. |

## Architecture (short)

```
KinectBridge.exe (C#) ──ws://127.0.0.1:8181──▶ main.js (Electron) ──IPC──▶ page: index.html + src/*.js
```

- **`main.js`**: `app://` file serving, starting and restarting the bridge, watchdog layers 2 and 3 (heartbeat, crash events, seamless window swap, GPU fallback 400k→150k particles, `--points`).
- **`preload.js`**: the only API the page gets. Keep the surface minimal; never expose Node.js.
- **`src/app.js`**: entry point and main loop: Kinect bodies (+ mouse) → `people.update` → `field.render` + `sound.update` → `drawOverlay` → stats → `frameRendered`.
- **One module per concern**: `config` (all tuning), `kinect` (bridge client + simulator), `camera` + `detector.worker` (webcam people via MediaPipe, `--camera`), `people` (pure logic: speed, wind, gather, ambient visitor; tested in Node), `particles` (the WebGPU field: wires `web`, `reveal`, `network`, `compositor`, `library`, `folds`), `materials` + `links` (pure logic from TouchWall: which material, bridges), `particles-webgl` (the WebGL2 field), `photos` (photo pixels for WebGL2), `overlay` (debug view), `sound` (the soundscape from `sound.json`: drone + a panned sound per person), `watchdog`. Shaders: `particles.wgsl` (the web), `sim.wgsl` (shared physics, the wake), `reveal.wgsl` (materials), `composite`, `density`, `glow`, `sprite`, `noise`, `folds`, `grade`. They come from TouchWall, which ports TouchDesigner: keep names, constants and hash salts (`hashU`/`rnd` in `materials.js` must give the same numbers as `particles.wgsl`).

## Commands

```bash
cd WallDemoKinect
npm install
npm start                  # the page in the default browser on localhost:8080, webcam people (scripts/serve.js)
npm run app                # the Electron app with the real Kinect (Windows: starts kinect-bridge/bin/KinectBridge.exe)
npm run start:kinect-sim   # simulated people, any OS
npm test                   # people.js + sound.js logic tests (Node) + smoke test: launches Electron, needs a GPU/desktop session
npm run dist:win           # Windows installer (build the bridge first)
npm run dist:mac           # macOS arm64 dmg
```

Windows only (double-click, or run from `cmd`):
- `WallDemoKinect\kinect-bridge\build.bat`
- `experiments\<tool>\build.bat` then `start.bat`
- `experiments\KinectTouchWall\test.bat` (TouchDetector self-check, no Kinect needed)

## Rules for changes

1. **Run `npm test` after every change to the wall.** For changes to people, the shaders or the watchdog, also run `npm run start:kinect-sim` and try them: **D** debug view, **Shift+W** simulated freeze, mouse drag (wind and gather). `npm run start:camera` tests with a webcam.
2. **Keep the bridge, the simulator and `camera.js` in sync.** The JSON message format (`hello`, `frame`, `ir`) is documented in `WallDemoKinect/README.md` (*Bridge messages*); keep that section up to date too. A change in `Bridge.cs` needs the same change in the simulator and the webcam source, and the reverse.
3. **Keep `people.js` free of DOM and three.js**, so `test/people.test.mjs` can run it in Node. Logic changes there need a matching test.
4. **Do not reorder `rnd(id, salt, seed)` salts** in `particles.wgsl` without reason: the layout is seeded, and the salts are part of the design.
5. **Do not change the watchdog's saved state format** (`aaw_wall_state_v2` in localStorage) without a migration or a new key.
6. **No allocations in the render loop.** Reuse objects (the sample pool in `app.js`, uniforms written in place in `particles.js`). Measure before claiming a speed-up (fps over frames, not 1/dt; JS heap after `gc()`).
7. **Kinect frames:** always `AcquireFrame()` in a `using` block and return quickly, or the runtime stops delivering frames. Handle `null` frames and `IsAvailable == false`. The sensor can be unplugged at any time. Keep readers paused when nobody needs their data.
8. **Visual identity:** the only colours in the field come from the photos; motion stays slow and continuous. See DESIGN.md.
9. **No secrets exist in this repo, and none should be added.** There are no API keys or `.env` files. Do not commit `bin/`, `obj/`, `dist/`, `node_modules/` or `.vs/`.
10. **Comments explain *why*** (hardware quirks, workarounds, non-obvious math), in short, plain English. UI text visible to staff in the C# tools is Dutch; the wall's UI and all code comments are English.

## Git

- Conventional commits (`feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`) with a scope where useful: `wall`, `bridge`, `touchwall`, `explorer`.
- Small commits; each should leave the app working.
- Never rewrite history or force-push.

## What cannot be tested without hardware

- Everything that touches `Microsoft.Kinect.dll` needs Windows with a Kinect v2 attached. Use the simulator for the wall's side. On macOS/Linux the bridge can be type-checked as C# 5 with `dotnet` against a small stub of the Kinect API, but not run.
- `npm test` needs a display and GPU. It will not run on a headless CI machine without a virtual display.
- When a change cannot be tested, say so in the commit message and the final report. Do not claim it works.
