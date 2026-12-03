// ─── Kinect v2 input ────────────────────────────────────────────────────────
// Bodies (25 joints, up to 6 people), hand states, faces, audio direction, the floor and a small silhouette
// image from the Kinect Bridge (kinect-bridge/, Windows). Received through Electron (preload:
// window.kinectBridge), or straight over a WebSocket in a browser (?kinect=ws://host:8181).
// ?kinect=sim (or Shift+K) plays simulated people instead, to test everything without a Kinect.

export const JOINTS = ['SpineBase', 'SpineMid', 'Neck', 'Head', 'ShoulderLeft', 'ElbowLeft', 'WristLeft', 'HandLeft',
  'ShoulderRight', 'ElbowRight', 'WristRight', 'HandRight', 'HipLeft', 'KneeLeft', 'AnkleLeft', 'FootLeft',
  'HipRight', 'KneeRight', 'AnkleRight', 'FootRight', 'SpineShoulder', 'HandTipLeft', 'ThumbLeft', 'HandTipRight', 'ThumbRight'];
export const J = Object.fromEntries(JOINTS.map((n, i) => [n, i]));
export const BONES = [
  ['Head', 'Neck'], ['Neck', 'SpineShoulder'], ['SpineShoulder', 'SpineMid'], ['SpineMid', 'SpineBase'],
  ['SpineShoulder', 'ShoulderLeft'], ['ShoulderLeft', 'ElbowLeft'], ['ElbowLeft', 'WristLeft'], ['WristLeft', 'HandLeft'], ['HandLeft', 'HandTipLeft'], ['WristLeft', 'ThumbLeft'],
  ['SpineShoulder', 'ShoulderRight'], ['ShoulderRight', 'ElbowRight'], ['ElbowRight', 'WristRight'], ['WristRight', 'HandRight'], ['HandRight', 'HandTipRight'], ['WristRight', 'ThumbRight'],
  ['SpineBase', 'HipLeft'], ['HipLeft', 'KneeLeft'], ['KneeLeft', 'AnkleLeft'], ['AnkleLeft', 'FootLeft'],
  ['SpineBase', 'HipRight'], ['HipRight', 'KneeRight'], ['KneeRight', 'AnkleRight'], ['AnkleRight', 'FootRight'],
].map(([a, b]) => [J[a], J[b]]);

export function createKinect(params) {
  const k = {
    source: 'none',      // electron · websocket · sim · none
    status: 'off',       // connecting · connected · no-bridge · off
    detail: '',
    available: false,    // a Kinect is plugged into the bridge
    face: false,         // the bridge has face tracking
    error: null,         // e.g. the Kinect runtime is not installed
    bodies: [],          // [{ slot, id, joints: [[x, y, z, state, u, v] × 25], handLeft, handRight, ..., face }]
    audio: null, floor: null,
    preview: null,       // { w, h, data: Uint8Array } person index per pixel (255 = nobody)
    lastFrame: 0, fps: 0,
    t: 0,                // timestamp of the last frame (s), for walking speeds
    sim: false,
  };
  let frames = 0, fpsT = performance.now(), wantPreview = false, send = () => {}, simTimer = null;

  function handle(m) {
    if (k.sim && !m.sim) return;   // while simulating, ignore the real bridge
    if (m.type === 'hello') {
      k.available = !!m.available; k.face = !!m.face; k.error = m.error || null;
    } else if (m.type === 'frame') {
      k.available = m.available !== false;
      k.bodies = m.bodies || [];
      k.audio = m.audio || null;
      k.floor = m.floor && m.floor[3] ? m.floor : null;   // w = camera height above the floor, 0 = no floor found
      k.t = m.t;
      k.lastFrame = performance.now();
      frames++;
      const now = performance.now();
      if (now - fpsT > 1000) { k.fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
    } else if (m.type === 'preview') {
      const bin = atob(m.data), data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      k.preview = { w: m.w, h: m.h, data };
    }
  }
  const parse = text => { try { handle(JSON.parse(text)); } catch (_) {} };

  const param = params.get('kinect') || '';
  if (window.kinectBridge) {
    // Electron: main.js starts the bridge and relays it
    k.source = 'electron';
    window.kinectBridge.onMessage(parse);
    window.kinectBridge.onStatus(s => { k.status = s.status; k.detail = s.detail || ''; });
    window.kinectBridge.getStatus().then(s => { if (k.status === 'off') { k.status = s.status; k.detail = s.detail || ''; } }).catch(() => {});
    send = cmd => window.kinectBridge.send(cmd);
  } else if (param.startsWith('ws')) {
    // browser: straight to a bridge (start-bridge-for-other-computer.bat on the Kinect PC)
    k.source = 'websocket';
    let ws = null;
    const connect = () => {
      k.status = 'connecting'; k.detail = param;
      ws = new WebSocket(param);
      ws.onopen = () => { k.status = 'connected'; if (wantPreview) ws.send(JSON.stringify({ cmd: 'preview', on: true })); };
      ws.onmessage = e => parse(e.data);
      ws.onclose = () => { k.status = 'connecting'; setTimeout(connect, 2000); };
    };
    connect();
    send = cmd => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(cmd)); };
  } else {
    k.status = 'no-bridge';
    k.detail = 'open via the app on Windows, or add ?kinect=ws://<ip>:8181';
  }

  k.fresh = now => now - k.lastFrame < 500;
  k.setPreview = on => {
    if (on === wantPreview) return;
    wantPreview = on;
    send({ cmd: 'preview', on });
  };
  k.simulate = on => {
    k.sim = on;
    clearInterval(simTimer);
    k.bodies = []; k.preview = null; k.lastFrame = 0;
    if (on) {
      k.available = true; k.face = true; k.error = null;
      const t0 = performance.now();
      simTimer = setInterval(() => { for (const m of simulate((performance.now() - t0) / 1000, wantPreview)) handle(m); }, 33);
    }
  };
  if (param === 'sim') k.simulate(true);
  return k;
}

// ─── Simulator: people walking past, waving, grabbing and pushing ───────────
// Same message format as the bridge. Camera space as the Kinect: metres, x to the sensor's left, y up,
// z away from the sensor; u/v as in its (mirrored) depth image.
const FX = 365, CX = 256, CY = 212;   // approximate depth camera intrinsics of the Kinect v2
const PEOPLE = [
  { id: '72057594037927001', phase: 0, speed: 0.16, z: 2.2, wave: 1.1, height: 1.0 },
  { id: '72057594037927002', phase: 2.1, speed: 0.11, z: 2.8, wave: 0.8, height: 0.94 },
  { id: '72057594037927003', phase: 4.0, speed: 0.07, z: 3.3, wave: 0.6, height: 1.05 },
];

function simulate(t, wantPreview) {
  const bodies = [];
  PEOPLE.forEach((p, slot) => {
    // people come and go: each is in view for a while, then steps out
    if (Math.sin(t * 0.05 + p.phase * 1.7) < -0.55) return;
    const x = Math.sin(t * p.speed + p.phase) * 1.3, z = p.z + Math.sin(t * 0.2 + p.phase) * 0.3;
    const s = p.height, base = 0.95 * s - 0.6;   // y of the spine base (sensor at about 0.6 m)
    const pt = (dx, dy, dz = 0) => [x + dx * s, base + dy * s, z + dz];
    const j = new Array(25);
    j[J.SpineBase] = pt(0, 0); j[J.SpineMid] = pt(0, 0.3); j[J.SpineShoulder] = pt(0, 0.52);
    j[J.Neck] = pt(0, 0.6); j[J.Head] = pt(0, 0.75);
    j[J.ShoulderLeft] = pt(0.19, 0.5); j[J.ShoulderRight] = pt(-0.19, 0.5);   // the person faces the sensor: their left is the sensor's right
    j[J.HipLeft] = pt(0.09, -0.02); j[J.HipRight] = pt(-0.09, -0.02);
    const step = Math.sin(t * 4 * p.speed * 10);
    j[J.KneeLeft] = pt(0.1, -0.45, step * 0.08); j[J.KneeRight] = pt(-0.1, -0.45, -step * 0.08);
    j[J.AnkleLeft] = pt(0.1, -0.85, step * 0.12); j[J.AnkleRight] = pt(-0.1, -0.85, -step * 0.12);
    j[J.FootLeft] = pt(0.1, -0.9, step * 0.12 - 0.1); j[J.FootRight] = pt(-0.1, -0.9, -step * 0.12 - 0.1);
    // right arm: up and waving through the cloud; left arm: now and then reaches toward the screen (push)
    const w = t * p.wave + p.phase;
    const rh = pt(-0.32 - 0.25 * Math.sin(w), 0.62 + 0.25 * Math.cos(w * 0.7), -0.25 - 0.1 * Math.sin(w * 0.5));
    const reach = Math.max(0, Math.sin(t * 0.4 + p.phase)) ;
    const lh = reach > 0.2 ? pt(0.28, 0.45 + 0.1 * Math.sin(w), -0.2 - 0.35 * reach) : pt(0.25, 0.0);
    const arm = (sh, hand, el, wr, tip, th) => {
      j[el] = j[sh].map((v, i) => v + (hand[i] - v) * 0.5 + (i === 1 ? -0.08 : 0));
      j[wr] = j[sh].map((v, i) => v + (hand[i] - v) * 0.92);
      j[hand === rh ? J.HandRight : J.HandLeft] = hand;
      j[tip] = hand.map((v, i) => v + (i === 1 ? 0.08 : 0));
      j[th] = hand.map((v, i) => v + (i === 0 ? 0.04 : 0));
    };
    arm(J.ShoulderRight, rh, J.ElbowRight, J.WristRight, J.HandTipRight, J.ThumbRight);
    arm(J.ShoulderLeft, lh, J.ElbowLeft, J.WristLeft, J.HandTipLeft, J.ThumbLeft);
    const joints = j.map(([X, Y, Z]) => [X, Y, Z, 2, (CX + FX * X / Z) / 512, (CY - FX * Y / Z) / 424]);
    const grab = Math.sin(t * 0.9 + p.phase) > 0.3;
    bodies.push({
      slot, id: p.id, joints,
      handLeft: reach > 0.2 ? 'open' : 'unknown', handLeftConfident: true,
      handRight: grab ? 'closed' : (Math.sin(t * 0.3 + p.phase) > 0.7 ? 'lasso' : 'open'), handRightConfident: true,
      lean: [Math.sin(t * 0.3 + p.phase) * 0.2, 0.05], leanTracked: true,
      clipped: Math.abs(x) > 1.2 ? (x > 0 ? 'Right' : 'Left') : '', restricted: false,
      face: { pitch: Math.sin(t * 0.5 + p.phase) * 8, yaw: Math.sin(t * 0.35 + p.phase) * 30, roll: 0,
        happy: grab ? 'yes' : 'no', engaged: Math.abs(Math.sin(t * 0.35 + p.phase)) < 0.5 ? 'yes' : 'no',
        wearingGlasses: slot === 1 ? 'yes' : 'no', leftEyeClosed: 'no', rightEyeClosed: 'no',
        mouthOpen: 'no', mouthMoved: Math.sin(t * 3 + slot) > 0.6 ? 'yes' : 'no', lookingAway: 'no' },
    });
  });
  const speaker = bodies.length ? bodies[Math.floor(t / 4) % bodies.length] : null;
  const out = [{
    type: 'frame', sim: true, t, available: true, bodies,
    floor: [0, 0.99, -0.07, 0.62],
    audio: { angle: speaker ? -Math.atan2(speaker.joints[J.Head][0], speaker.joints[J.Head][2]) : 0, confidence: speaker ? 0.8 : 0.1,
      level: 0.004 + 0.01 * Math.abs(Math.sin(t * 2)), speaker: speaker ? speaker.id : null },
  }];
  // a coarse silhouette image (128 × 106), like the bridge's body index preview
  if (wantPreview && Math.round(t * 30) % 3 === 0) {
    const W = 128, H = 106, data = new Uint8Array(W * H).fill(255);
    for (const b of bodies) for (const [a, c] of BONES) for (let s = 0; s <= 1; s += 0.1) {
      const u = b.joints[a][4] + (b.joints[c][4] - b.joints[a][4]) * s, v = b.joints[a][5] + (b.joints[c][5] - b.joints[a][5]) * s;
      const px = Math.round(u * W), py = Math.round(v * H), r = Math.max(1, Math.round(5 / b.joints[a][2]));
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
        if (dx * dx + dy * dy <= r * r && px + dx >= 0 && px + dx < W && py + dy >= 0 && py + dy < H) data[(py + dy) * W + px + dx] = b.slot;
    }
    let bin = '';
    for (let i = 0; i < data.length; i++) bin += String.fromCharCode(data[i]);
    out.push({ type: 'preview', sim: true, w: W, h: H, data: btoa(bin) });
  }
  return out;
}
