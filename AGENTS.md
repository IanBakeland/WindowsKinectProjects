# AGENTS.md

Instructions for AI coding agents (and new developers) working in this repository. Read [README.md](README.md) for the full picture and [DESIGN.md](DESIGN.md) before any visual change.

## What this is

Kinect v2 prototypes for *Data Web*, an interactive particle wall for ARCHITECT@WORK (student project, DEVINE).
- `WallDemoKinect/` is **the product**: an Electron app (JS, Three.js, GLSL) plus `kinect-bridge/`, a C# program that reads the Kinect and streams JSON over a WebSocket.
- `experiments/` holds **research tools** (C#/WPF). They are kept as a record of what was tested. Do not merge them into the wall and do not delete them.

## Stack and hard constraints

| Area | Constraint | Why |
| :--- | :--- | :--- |
| C# (bridge, experiments) | **C# 5 only**: no `$"..."`, `?.`, `nameof`, `=>` members, `out var`, tuples | Built by `csc.exe` from .NET Framework 4 (`build.bat`), so no Visual Studio is needed. `LangVersion` 5 in the `.csproj` files enforces it. |
| C# | Windows x64, Kinect for Windows SDK 2.0 (`%KINECTSDK20_DIR%`) | The SDK only exists for Windows on Intel/AMD. |
| Wall JS | Native ES modules with an import map, **no bundler, no framework** | Nothing to build; runs offline. |
| Wall dependencies | `three` and MediaPipe are **vendored** in `WallDemoKinect/vendor/`; npm only has `electron` and `electron-builder` | Must run offline at a trade fair. Do not add CDN URLs or runtime npm packages. |
| Electron | 35 (out of support). Upgrade only together with a test on the Kinect PC | The app runs unattended; untested upgrades are a risk. |
| Shaders | GLSL ES 1.0 through Three.js; uniform array sizes are compile-time (`MAX_HANDS`, material count) | WebGL requirement. |
| Line endings | `.bat` and `.txt` are **CRLF** (`.gitattributes`); `.cs` are UTF-8 with BOM | `cmd.exe` misreads LF batch files. Preserve the BOM and endings when editing. |

## Architecture (short)

```
KinectBridge.exe (C#) ──ws://127.0.0.1:8181──▶ main.js (Electron) ──IPC──▶ page: index.html + src/*.js
```

- **`main.js`**: `app://` file serving, starting and restarting the bridge, watchdog layers 2 and 3 (heartbeat, crash events, seamless window swap, GPU fallback n=448→256).
- **`preload.js`**: the only API the page gets. Keep the surface minimal; never expose Node.js.
- **`src/app.js`**: entry point and main loop: `updateHands → updateMemory → renderWeb → updateCards → updateSound → drawOverlay → updateStats → frameRendered`.
- **One module per concern**: `config` (all tuning), `palette`, `materials`, `scene` + `shaders` (GPU simulation), `hands` (all inputs → 12 hand slots), `kinect` (bridge client + simulator), `cards`, `sound`, `overlay`, `swatch`, `watchdog`, `ui`, `util`.

## Commands

```bash
cd WallDemoKinect
npm install
npm start                  # real Kinect (Windows: starts kinect-bridge/bin/KinectBridge.exe)
npm run start:kinect-sim   # simulated people, any OS
npm test                   # smoke test: launches Electron, needs a GPU/desktop session
npm run dist:win           # Windows installer (build the bridge first)
npm run dist:mac           # macOS arm64 dmg
```

Windows only (double-click, or run from `cmd`):
- `WallDemoKinect\kinect-bridge\build.bat`
- `experiments\<tool>\build.bat` then `start.bat`
- `experiments\KinectTouchWall\test.bat` (TouchDetector self-check, no Kinect needed)

## Rules for changes

1. **Run `npm test` after every change to the wall.** For changes to input, cards or the watchdog, also run `npm run start:kinect-sim` and try them: **D** debug view, **Shift+W** simulated freeze, both themes (**T**).
2. **Keep the bridge and the simulator in sync.** The JSON message format (`hello`, `frame`, `preview`) is documented in `WallDemoKinect/README.md` (*Bridge messages*); keep that section up to date too. A change in `Bridge.cs` needs the same change in the simulator, and the reverse.
3. **Do not reorder `rand()` calls** in `scene.js`. The layout is seeded, and the order is part of the design.
4. **Changing the number of materials** changes shader sizes and invalidates saved memory. That is expected, but say so in the commit.
5. **Do not change the watchdog's saved state format** (`aaw_wall_watchdog_state_v1` in localStorage) without a migration. Installations would lose their collective memory.
6. **No allocations in the render loop.** Reuse vectors and arrays (see the scratch vectors in `hands.js` and `overlay.js`). Measure before claiming a speed-up.
7. **Kinect frames:** always `AcquireFrame()` in a `using` block and return quickly, or the runtime stops delivering frames. Handle `null` frames and `IsAvailable == false`. The sensor can be unplugged at any time.
8. **Visual identity:** colours come from `LC` in `palette.js`; motion stays slow and continuous. See DESIGN.md.
9. **No secrets exist in this repo, and none should be added.** There are no API keys or `.env` files. Do not commit `bin/`, `obj/`, `dist/`, `node_modules/` or `.vs/`.
10. **Comments explain *why*** (hardware quirks, workarounds, non-obvious math), in short, plain English. UI text visible to staff in the C# tools is Dutch; the wall's UI and all code comments are English.

## Git

- Conventional commits (`feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`) with a scope where useful: `wall`, `bridge`, `touchwall`, `explorer`.
- Small commits; each should leave the app working.
- Never rewrite history or force-push.

## What cannot be tested without hardware

- Everything that touches `Microsoft.Kinect.dll` needs Windows with a Kinect v2 attached. Use the simulator for the wall's side.
- `npm test` needs a display and GPU. It will not run on a headless CI machine without a virtual display.
- When a change cannot be tested, say so in the commit message and the final report. Do not claim it works.
