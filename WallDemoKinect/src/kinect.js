// ─── Kinect v2 input ────────────────────────────────────────────────────────
// Where people are (one point per body, up to 6) and, for the debug view, a small infrared image, from the
// Kinect Bridge (kinect-bridge/, Windows). Received through Electron (preload: window.kinectBridge), or
// straight over a WebSocket in a browser (?kinect=ws://host:8181).
// ?kinect=sim (or Shift+K) plays simulated people instead, to test everything without a Kinect.
// ?kinect=camera finds people in a webcam image instead (camera.js, MediaPipe).
// Message format: see "Bridge messages" in README.md. The simulator below must send the same messages.

export function createKinect(params) {
  const k = {
    status: 'off',       // connecting · connected · no-bridge · off
    available: false,    // a Kinect is plugged into the bridge
    error: null,         // e.g. the Kinect runtime is not installed
    bodies: [],          // [{ slot, id, p: [x, y, z] (m, camera space), uv: [u, v] (0..1 in the IR image) | null }]
    t: 0,                // sensor timestamp of the last frame (s)
    ir: null,            // { w, h, data: Uint8Array } infrared brightness per pixel, only while the debug view asks
    lastFrame: 0, fps: 0,
    sim: false,
  };
  let frames = 0, fpsT = performance.now(), wantPreview = false, send = () => {}, simTimer = null;

  function handle(m) {
    if (k.sim && !m.sim) return;   // while simulating, ignore the real bridge
    if (m.type === 'hello') {
      k.available = !!m.available; k.error = m.error || null;
    } else if (m.type === 'frame') {
      k.available = m.available !== false;
      k.bodies = m.bodies || [];
      k.t = m.t;
      const now = performance.now();
      k.lastFrame = now;
      frames++;
      if (now - fpsT > 1000) { k.fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
    } else if (m.type === 'ir') {
      // the simulator hands over its pixels directly; the bridge sends base64
      let data = m.pixels;
      if (!data) {
        const bin = atob(m.data);
        data = k.ir && k.ir.data.length === bin.length ? k.ir.data : new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      }
      k.ir = { w: m.w, h: m.h, data };
    }
  }
  const parse = text => { try { handle(JSON.parse(text)); } catch (_) {} };

  const param = params.get('kinect') || '';
  if (param === 'camera') {
    // loaded only here: MediaPipe is ~15 MB of WebAssembly that a Kinect wall never needs
    k.status = 'starting the camera…';
    import('./camera.js').then(m => m.startCamera(handle)).then(sendToCamera => {
      k.status = 'camera';
      send = sendToCamera;
      if (wantPreview) send({ cmd: 'preview', on: true });
    }).catch(err => { console.error(err); k.status = `camera failed: ${err.message}`; });
  } else if (window.kinectBridge) {
    // Electron: main.js starts the bridge and relays it
    window.kinectBridge.onMessage(parse);
    window.kinectBridge.onStatus(s => { k.status = s.status; });
    window.kinectBridge.getStatus().then(s => { if (k.status === 'off') k.status = s.status; }).catch(() => {});
    send = cmd => window.kinectBridge.send(cmd);
  } else if (param.startsWith('ws')) {
    // browser: straight to a bridge (start-bridge-for-other-computer.bat on the Kinect PC)
    let ws = null;
    const connect = () => {
      k.status = 'connecting';
      ws = new WebSocket(param);
      ws.onopen = () => { k.status = 'connected'; if (wantPreview) ws.send(JSON.stringify({ cmd: 'preview', on: true })); };
      ws.onmessage = e => parse(e.data);
      ws.onclose = () => { k.status = 'connecting'; setTimeout(connect, 2000); };
    };
    connect();
    send = cmd => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(cmd)); };
  } else {
    k.status = 'no-bridge';
  }

  k.fresh = now => now - k.lastFrame < 500;
  // the bridge only reads and sends the infrared image while someone looks at the debug view
  k.setPreview = on => {
    if (on === wantPreview) return;
    wantPreview = on;
    if (!on) k.ir = null;
    send({ cmd: 'preview', on });
  };
  k.simulate = on => {
    k.sim = on;
    clearInterval(simTimer);
    k.bodies = []; k.ir = null; k.lastFrame = 0;
    if (on) {
      k.available = true; k.error = null;
      const t0 = performance.now();
      let n = 0;
      simTimer = setInterval(() => {
        const t = (performance.now() - t0) / 1000;
        handle(simFrame(t));
        if (wantPreview && n++ % 3 === 0) handle(simIr(k.bodies));   // ~10 per second, like the bridge
      }, 1000 / 30);
    }
  };
  if (param === 'sim') k.simulate(true);
  return k;
}

// ─── Simulator: people walking past, some stopping in front of the wall ─────
// Camera space as the Kinect: metres, x to the sensor's left (= the right of someone facing the wall),
// y up, z away from the sensor. u, v as in its (mirrored) depth/infrared image.
const FX = 365, CX = 256, CY = 212;   // approximate depth camera intrinsics of the Kinect v2
const EDGE = 2.4, PERIOD = 26;         // they appear at ±EDGE m; each repeats its walk every PERIOD s
const PEOPLE = [
  { dir: 1, z: 2.4, stopX: -0.5, stand: 7, speed: 1.1, offset: 0 },
  { dir: -1, z: 3.1, stopX: 1.0, stand: 5, speed: 1.3, offset: 11 },
  { dir: 1, z: 1.9, stopX: null, stand: 0, speed: 1.6, offset: 18 },   // never stops: pure wind
];

// x of person p at time t, or null while out of view
function simX(p, t) {
  const tau = (t + p.offset) % PERIOD, start = -EDGE * p.dir;
  const walkIn = p.stopX === null ? Infinity : (p.stopX - start) * p.dir / p.speed;
  if (tau < walkIn) return start + p.dir * p.speed * tau;
  if (tau < walkIn + p.stand) return p.stopX + 0.02 * Math.sin(tau * 1.7);   // standing still sways a little
  const x = start + p.dir * p.speed * (tau - p.stand);
  return Math.abs(x) > EDGE ? null : x;
}

function simFrame(t) {
  const bodies = [];
  PEOPLE.forEach((p, slot) => {
    const x = simX(p, t);
    if (x === null || Math.abs(x) > EDGE) return;
    const jitter = 0.006 * Math.sin(t * 37 + slot * 5);   // the Kinect's joint noise is about a centimetre
    const z = p.z + jitter, y = 0.15;
    bodies.push({ slot, id: String(72057594037927001 + slot), p: [x + jitter, y, z], uv: [(CX + FX * x / z) / 512, (CY - FX * y / z) / 424] });
  });
  return { type: 'frame', sim: true, t, available: true, bodies };
}

// A rough infrared image: a dim room, the floor brighter toward the sensor, people as bright figures
// (near objects reflect more of the Kinect's own infrared light).
const IR_W = 256, IR_H = 212;
let irPixels = null;
function simIr(bodies) {
  irPixels = irPixels || new Uint8Array(IR_W * IR_H);
  for (let y = 0; y < IR_H; y++) {
    const base = y > IR_H * 0.55 ? 30 + (y - IR_H * 0.55) * 0.5 : 22;
    irPixels.fill(base, y * IR_W, (y + 1) * IR_W);
  }
  for (const b of bodies) {
    const cx = b.uv[0] * IR_W, cy = b.uv[1] * IR_H, s = 95 / b.p[2], light = Math.min(255, 420 / b.p[2]);
    // torso + legs as an ellipse, the head as a circle above it
    for (let y = Math.floor(cy - 1.1 * s); y < cy + 1.3 * s; y++) for (let x = Math.floor(cx - 0.5 * s); x < cx + 0.5 * s; x++) {
      if (x < 0 || x >= IR_W || y < 0 || y >= IR_H) continue;
      const body = ((x - cx) / (0.22 * s)) ** 2 + ((y - cy - 0.15 * s) / (1.1 * s)) ** 2 < 1;
      const head = (x - cx) ** 2 + (y - cy + 0.95 * s) ** 2 < (0.13 * s) ** 2;
      if (body || head) irPixels[y * IR_W + x] = light;
    }
  }
  return { type: 'ir', sim: true, w: IR_W, h: IR_H, pixels: irPixels };
}
