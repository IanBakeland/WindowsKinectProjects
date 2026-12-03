// ─── Tuning ─────────────────────────────────────────────────────────────────
// Every number that shapes how the wall looks and reacts lives here.
// Live tuning from the DevTools console: window.dataWeb.CFG (most values apply on the next frame).
// URL parameters, set by main.js: ?points=400000 · ?restarts=N · ?kinect=sim|ws://host:8181

export const params = new URLSearchParams(location.search);

export const CFG = {
  points: Math.floor(+params.get('points')) || 400000,   // particles (main.js falls back to 150k after GPU errors)
  photoSize: 512,        // px per photo in the GPU texture array: 213 × 512² × 4 B ≈ 223 MB of GPU memory
  debug: false,          // D: infrared view + movement arrows

  // The particle field. Defaults copied from the TouchDesigner project AW_materiaalmuur.9.toe via
  // ThreeToTouchDesigner (src/shared/config.js there); see src/shaders/particles.wgsl for what each does.
  field: {
    wallWidth: 6.0,      // m; the wall's height follows the window's aspect ratio
    seed: 4,
    blobs: 5,            // number of drifting forms, each showing one product photo
    blobFraction: 0.93,  // share of particles in forms (the rest is the faint web)
    blobSizeMin: 0.95, blobSizeMax: 1.4,
    warp: 0.7, edgeDust: 0.8, webAlpha: 0.1,
    pointSize: 2.4,      // px at 1280 px wide
    flowSpeed: 1.0, drift: 0.45, shimmer: 0.3, turbulence: 0.8,
    depth: 0.15, depthFog: 0.1, shading: 0.7,
    imageCycle: 20,      // s per photo
    response: 1.0, damping: 1.0,   // the spring that moves every particle toward its target
    freeFraction: 0.25,  // share of gathered particles that float loosely around the shape
    vibrance: 0.6, contrast: 0.25, warmth: 0.04, exposure: 0.1,   // colour grade
  },

  // How people move the field (src/people.js computes this, the shader applies it)
  people: {
    gatherRadius: 1.0,   // m on the wall: size of the shape that forms in front of a standing person
    gatherY: -0.1,       // m on the wall (0 = middle): height where it forms
    stillSpeed: 0.15,    // m/s over the floor: slower than this counts as standing (body sway is ~0.05)
    stillDelay: 0.5,     // s of standing before the material starts to gather
    attack: 1.6,         // s to fully gather: slow enough to read as calm, not a burst
    release: 2.5,        // s to dissolve after the person moves on or leaves
    walkMin: 0.25, walkFull: 0.9,   // m/s: wind starts / is full (walking is ~1.2)
    windRadius: 1.8,     // m on the wall around the person (1.6× taller than wide)
    windDrag: 8,         // 1/s: how fast particles near a walker take on their speed
    windBoost: 2.6,      // particles near a walker move this many times the walker's speed: a wake you notice
    follow: 0.15,        // s: the shapes trail the person a little, never rigidly
    velocitySmooth: 0.25,   // s: smoothing of the Kinect's ~1 cm joint jitter before it becomes speed
  },

  // Kinect v2 placement. Calibrate on site: these depend on where the sensor sits.
  kinect: {
    width: 3.5,          // m across the room that span the whole wall (the Kinect sees ~3.5 m at 2.5 m distance)
    mirror: false,       // true if the sensor faces the other way (people move opposite on the wall)
  },
};

// Person slots: Kinect body slots 0–5, slot 6 = mouse (drag to test). The shader packs 8 slots into two
// mat4 uniforms per kind, so this must match MAX_PEOPLE in shaders/particles.wgsl.
export const MAX_PEOPLE = 8;
export const MOUSE_SLOT = 6;
