// ─── Tuning ─────────────────────────────────────────────────────────────────
// Every number that shapes how the wall looks and reacts lives here.
// Live tuning from the DevTools console: window.dataWeb.CFG (most values apply on the next frame).
// URL parameters, set by main.js: ?points=400000 · ?restarts=N · ?kinect=sim|camera|ws://host:8181

export const params = new URLSearchParams(location.search);

export const CFG = {
  points: Math.floor(+params.get('points')) || 400000,   // particles (main.js falls back to 150k after GPU errors)
  photoSize: 512,        // px per photo in the GPU texture array: 213 × 512² × 4 B ≈ 223 MB of GPU memory
  debug: false,          // D: infrared view + movement arrows

  // The particle field (WebGPU): the web, the materials that form at a standing person, the bridges between
  // them and the bloom, ported from TouchWall (src/shared/config.js there), which ports the designer's
  // TouchDesigner project Particle_Web_Final. See src/shaders/particles.wgsl for what each value does.
  field: {
    wallWidth: 6.0,      // m; the wall's height follows the window's aspect ratio
    seed: 4,
    blobs: 6,            // number of drifting forms, each showing one product photo
    blobFraction: 0.88,  // share of particles in forms (the rest is the faint web)
    blobSizeMin: 1.2, blobSizeMax: 1.7,
    warp: 0.7, edgeDust: 0.8, webAlpha: 0.26,
    pointSize: 3.8,      // px at 1280 px wide
    flowSpeed: 1.0, drift: 0.45, shimmer: 0.3, turbulence: 0.8,
    depth: 0.15, depthFog: 0.1, shading: 0.7,
    imageCycle: 12,      // s per photo
    response: 1.0, damping: 0.65,   // the spring that moves every particle toward its target (< 1: a little overshoot)
    freeFraction: 0.4,   // share of gathered particles that float loosely around the shape
    edgeFray: 0.7,
    vibrance: 0.8, contrast: 0.25, warmth: 0.04, exposure: 0.1,   // colour grade
    bloom: 0.35,         // glow around bright particles
    photoBackground: 0.35,   // brightness of a photo's white studio background next to its product, so white products show
    photoContrast: 1,    // stretch each photo's product tones to the full range (0 = as is); applies on restart
    handRadius: 0.45,    // m: the web makes a little room around a standing person while their material forms
  },

  // Physics on top of the spring (WebGPU field)
  physics: {
    flow: 0.25,          // curl noise bends every path
    repulsion: 0.3,      // particles push out of crowded spots
    wake: 1.0,           // how strongly a walker drags the particles along
    wakeRadius: 0.9,     // m on the wall: spread of a walker's wake (TouchWall's hand: 0.45)
  },

  // The material that forms at a standing person: built from its own particles, with the product's
  // cut-out photo as the mould (src/shaders/reveal.wgsl)
  reveal: {
    pointsPerWeb: 1.2,   // its particles, as a share of `points` (400k → 480k, as in TouchWall)
    size: 1.7,           // m
    hands: 4,            // materials at the same time (max MAX_PEOPLE)
    lift: 0.3,           // above the person's gather point, as a share of the size
    relief: 0.06, tremble: 0.002, pointSize: 1.9,
    formTime: 2,         // s to form
    travel: 1,           // s one particle travels
    reach: 2.2,          // m into the web the particles come from
    release: 4.5,        // s to flow back into the web after the person left
    organic: 0.1, density: 0.05,
    backing: 0.6,        // darkening of the web behind the material
    volume: 0.9, volumeDepth: 0.25,   // shading from the depth maps (photos/depth)
  },

  // Two people who each have a material and stand closer than `distance` grow a bridge of particles between them
  connect: { on: true, grow: 3.5, fade: 3, distance: 7 },

  // The WebGL2 field (src/particles-webgl.js, GPUs without WebGPU): the previous field, unchanged. It has no
  // materials or bridges; a standing person gathers the web into a shape instead.
  webgl: {
    wallWidth: 6.0, seed: 4, blobs: 5, blobFraction: 0.93, blobSizeMin: 0.95, blobSizeMax: 1.4,
    warp: 0.7, edgeDust: 0.8, webAlpha: 0.1, pointSize: 2.4,
    flowSpeed: 1.0, drift: 0.45, shimmer: 0.3, turbulence: 0.8, depth: 0.15, depthFog: 0.1, shading: 0.7,
    imageCycle: 20, response: 1.0, damping: 1.0, freeFraction: 0.25,
    vibrance: 0.6, contrast: 0.25, warmth: 0.04, exposure: 0.1,
  },

  // How people move the field (src/people.js computes this, the shader applies it)
  people: {
    gatherRadius: 1.0,   // m on the wall: size of the gathered shape (WebGL2 field) and of the debug ring
    gatherY: -0.1,       // m on the wall (0 = middle): height where it forms
    stillSpeed: 0.15,    // m/s over the floor: slower than this counts as standing (body sway is ~0.05)
    stillDelay: 0.5,     // s of standing before the material starts to gather
    attack: 1.6,         // s to fully gather: slow enough to read as calm, not a burst
    release: 2.5,        // s to dissolve after the person moves on or leaves
    walkMin: 0.25, walkFull: 0.9,   // m/s: wind starts / is full (walking is ~1.2)
    windRadius: 1.8,     // WebGL2 field: m on the wall around the person (1.6× taller than wide)
    windDrag: 8,         // WebGL2 field: 1/s, how fast particles near a walker take on their speed
    windBoost: 2.6,      // WebGL2 field: particles near a walker move this many times the walker's speed
    follow: 0.15,        // s: the shapes trail the person a little, never rigidly
    velocitySmooth: 0.25,   // s: smoothing of the Kinect's ~1 cm joint jitter before it becomes speed
    // Nobody there: an invisible visitor stands still at a random spot now and then, so the wall forms a
    // material by itself, calmly (slot AMBIENT_SLOT)
    ambient: {
      gap: 5,            // s without anyone before the next one (also after the last person left)
      hold: 12,          // s it stays
      spread: 0.8,       // share of the wall's width it picks spots from
    },
  },

  // Kinect v2 placement. Calibrate on site: these depend on where the sensor sits.
  kinect: {
    width: 3.5,          // m across the room that span the whole wall (the Kinect sees ~3.5 m at 2.5 m distance)
    mirror: false,       // true if the sensor faces the other way (people move opposite on the wall)
  },
};

// Person slots: Kinect body slots 0–5, slot 6 = mouse (drag to test), slot 7 = the ambient visitor. The shaders
// pack 8 slots into two mat4 uniforms, so this must match MAX_TOUCHES in shaders/sim.wgsl (the WebGL2 shader
// gets it from particles-webgl.js).
export const MAX_PEOPLE = 8;
export const MOUSE_SLOT = 6;
export const AMBIENT_SLOT = 7;
