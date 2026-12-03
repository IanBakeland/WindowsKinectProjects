// ─── Tuning ─────────────────────────────────────────────────────────────────
// Every number that shapes how the wall looks and reacts lives here, so it can be tuned in one place.
// CFG is also the live settings object: keys like T, M, K, L, G and D change it while the app runs,
// and the watchdog saves the relevant parts so they survive a restart (src/watchdog.js).
// Live tuning from the DevTools console: window.dataWeb.CFG / window.dataWeb.uniforms.

// URL parameters, set by main.js: ?n=448 (particle grid size), ?theme=dark|light, ?restarts=N, ?kinect=sim|off|ws://…
export const params = new URLSearchParams(location.search);

export const CFG = {
  size: +params.get('n') || 448,   // particles = size² ≈ 200k (?n=256 for slower machines)
  seed: 7,
  pointSize: 2.3,
  // fluid: the web slowly folds like fabric (fold), with turbulence on top (flow)
  fold: 1.1,            // how far the web folds away from its rest shape
  foldScale: 0.33,      // size of the folds (smaller = bigger folds)
  foldSpeed: 0.07,
  noiseScale: 0.35,     // size of the turbulence swirls
  noiseSpeed: 0.05,
  flow: 0.4,            // strength of the turbulence
  homeK: 3,             // pull back to the (folded) place in the web
  drag: 2.2,
  maxSpeed: 7,
  filamentShare: 0.25,  // share of particles on links between materials
  // hands
  handRadius: 1.3,      // world units: particles this close are picked up
  grab: 2.6,            // how fast particles attach per second
  release: 0.26,        // how fast they let go (≈ 4 s of following)
  followK: 7,
  stir: 2.0,            // hand motion pushes the fluid
  orbitOpen: 1.2, orbitPinch: 0.28,
  handReach: 1.25,      // camera edge → slightly beyond the screen edge
  handSmooth: 0.45,
  pickDist: 1.6,        // world units: how close a pinch must be to a material to open it
  // collective memory
  memoryRate: 0.05,
  // sound
  volume: 0.6,
  mirror: true,
  theme: params.get('theme') || 'dark',   // 'dark' or 'light' (?theme=light)
  debug: false,                           // D: camera / Kinect preview and hand radius rings
  // Kinect v2 (kinect.js): every tracked person's two hands act like the hands above
  kinect: {
    use: params.get('kinect') !== 'off',   // K
    mapping: 'wall',      // 'wall': your hands appear where you stand · 'personal': each person steers the whole screen (L)
    grab: 'both',         // 'fist' (closed hand or lasso) · 'push' (reach toward the screen) · 'both' (G)
    wallWidth: 3.2,       // metres across in front of the Kinect that span the screen ('wall')
    reachW: 0.55,         // metres of arm movement sideways that span the screen ('personal')
    reachH: 0.45,         // metres of arm movement up and down that span the screen
    raise: true,          // a hand only counts above the hip, so people just walking by don't stir the web
    pushStart: 0.38, pushFull: 0.5,   // metres from shoulder to hand (forward): push starts, push is a full grab
  },
};

// Hand slots: 6 people × 2 hands with the Kinect (the camera uses 2, the mouse 1).
// Fixed because GLSL uniform arrays need a size at compile time (see shaders.js).
export const MAX_HANDS = 12;
