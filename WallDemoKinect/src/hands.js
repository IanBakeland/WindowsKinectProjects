// ─── Hands: Kinect skeletons, webcam (MediaPipe) or the mouse ───────────────
// Every input ends up in the same 12 "hand slots". The GPU simulation only sees hand slots, so it does not
// care whether a hand comes from a Kinect skeleton, a webcam or the mouse:
//   slots 2b and 2b+1 : left and right hand of the person in Kinect body slot b (0–5); they stay that person's
//   any free slot     : webcam hands (MediaPipe, max 2), matched by distance so swarms don't jump between hands
//   slot 0            : the mouse, only while no real hand is visible
// Raw input is smoothed (lerp towards a target) before it reaches the simulation, because both the Kinect and
// MediaPipe jitter by a few centimetres per frame.
import * as THREE from 'three';
import { CFG, MAX_HANDS, params } from './config.js';
import { view, simUniforms, canvas } from './scene.js';
import { createKinect, J } from './kinect.js';
import { ui, setMsg } from './ui.js';
import { clamp } from './util.js';

export const hands = Array.from({ length: MAX_HANDS }, () => ({
  active: false, pos: new THREE.Vector3(), target: new THREE.Vector3(), vel: new THREE.Vector3(),
  pinch: 0, pinchT: 0,          // grab amount 0..1, smoothed towards pinchT
  seen: 0, landmarks: null,     // last time seen (ms; 0 = the mouse) · MediaPipe landmarks for the debug view
  kinect: false, kState: 'open',
  // the material card this hand holds open (cards.js)
  open: false, node: null, cardX: 0, cardY: 0, anchorX: 0, anchorY: 0,
}));

export const kinect = createKinect(params);

// ─── Mouse ──────────────────────────────────────────────────────────────────
export const mouse = { x: 0, y: 0, inside: false, down: false };
canvas.addEventListener('pointermove', e => {
  mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true; ui.hint.style.opacity = 0;
});
canvas.addEventListener('pointerleave', () => { mouse.inside = false; mouse.down = false; });
canvas.addEventListener('pointerdown', () => { mouse.down = true; });
window.addEventListener('pointerup', () => { mouse.down = false; });

// ─── Webcam hand tracking (MediaPipe Hand Landmarker, runs offline from vendor/) ─
export const video = document.getElementById('video');
const MP = new URL('./vendor/mediapipe', location.href).href;
const MODEL = new URL('./vendor/models/hand_landmarker.task', location.href).href;
export const track = { on: false, starting: false, stream: null, landmarker: null, lastVT: -1, found: 0, kinectPeople: 0, kinectFound: 0 };

export async function toggleTracking() {
  if (track.starting) return;
  if (track.on) {
    track.stream.getTracks().forEach(t => t.stop());
    track.on = false; ui.camBtn.textContent = 'Start hand tracking';
    hands.forEach(h => { h.active = false; h.landmarks = null; });
    return;
  }
  track.starting = true;
  setMsg('Starting camera and loading the hand model…');
  try {
    // the model (~8 MB + ~9 MB WASM) is only loaded the first time, then reused
    const [stream, landmarker] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }),
      track.landmarker || (async () => {
        const vision = await import(`${MP}/vision_bundle.mjs`);
        const fileset = await vision.FilesetResolver.forVisionTasks(`${MP}/wasm`);
        return vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' },
          runningMode: 'VIDEO', numHands: 2,
        });
      })(),
    ]);
    track.landmarker = landmarker; track.stream = stream;
    video.srcObject = stream;
    await video.play();
    track.on = true; ui.camBtn.textContent = 'Stop hand tracking';
    setMsg('Hold a hand up to the camera.');
    setTimeout(() => setMsg(''), 4000);
  } catch (err) {
    setMsg(`Hand tracking unavailable (${err.name || 'error'}: ${err.message}). ` +
      'Open the page via a local server and allow the camera.');
  }
  track.starting = false;
}

// MediaPipe landmarks (0..1 in the camera image) → world position and pinch amount.
// landmark 0 = wrist, 4 = thumb tip, 8 = index tip, 5/9/13/17 = knuckles
function handFromLandmarks(lm) {
  const palm = [0, 5, 9, 13, 17].reduce((a, i) => ({ x: a.x + lm[i].x / 5, y: a.y + lm[i].y / 5 }), { x: 0, y: 0 });
  const dist = (a, b) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
  const size = dist(0, 9);   // wrist to middle knuckle: the hand's size in the image, i.e. how close it is
  const nx = CFG.mirror ? 1 - palm.x : palm.x;
  return {
    pos: new THREE.Vector3(
      (nx - 0.5) * 2 * view.halfW * CFG.handReach,
      (0.5 - palm.y) * 2 * view.halfH * CFG.handReach,
      clamp((size - 0.17) * 14, -2, 2)),       // closer to the camera = deeper into the cloud
    // thumb–index distance relative to hand size, so a pinch reads the same near and far from the camera
    pinch: 1 - clamp((dist(4, 8) / size - 0.25) / 0.55, 0, 1),
  };
}

// ─── Kinect ─────────────────────────────────────────────────────────────────
// Kinect joint (camera space, metres) → world position on the wall.
function kinectToWorld(b, hand, shoulder, reach) {
  const k = CFG.kinect, top = b.joints[J.SpineShoulder][1];
  // the Kinect's x grows to its left = the visitor's right, so unmirrored it matches the screen
  const nx = k.mapping === 'personal' ? (hand[0] - shoulder[0]) / k.reachW : hand[0] / (k.wallWidth / 2);
  const ny = (hand[1] - (top - 0.15)) / k.reachH;   // relative to the person's own shoulders: tall and short alike
  return new THREE.Vector3(
    clamp((CFG.mirror ? 1 : -1) * nx, -1.1, 1.1) * view.halfW,
    clamp(ny, -1.1, 1.1) * view.halfH,
    clamp((reach - 0.25) * 6, -2, 2));                // reaching toward the screen = deeper into the cloud
}

// Fills the hand slots of every tracked person. Returns how many hands are active.
function kinectHands(now, used) {
  track.kinectPeople = 0;
  if (!CFG.kinect.use || !kinect.fresh(now)) return 0;
  let n = 0;
  for (const b of kinect.bodies) {
    track.kinectPeople++;
    for (const side of [0, 1]) {
      const slot = b.slot * 2 + side;
      if (slot >= MAX_HANDS) continue;
      const hand = b.joints[side ? J.HandRight : J.HandLeft], shoulder = b.joints[side ? J.ShoulderRight : J.ShoulderLeft];
      if (!hand || hand[3] === 0) continue;                                              // not tracked
      if (CFG.kinect.raise && hand[1] < b.joints[J.SpineBase][1] + 0.12) continue;      // hanging down
      const reach = shoulder[2] - hand[2];
      const pos = kinectToWorld(b, hand, shoulder, reach);
      const h = hands[slot];
      if (!h.active) { h.pos.copy(pos); h.vel.set(0, 0, 0); h.kState = 'open'; }
      const state = side ? b.handRight : b.handLeft;
      // The Kinect often reports 'unknown' for a frame or two (hand turned, fingers hidden); keeping the last
      // known state stops a held fist from flickering open and closing the card.
      if (state === 'open' || state === 'closed' || state === 'lasso') h.kState = state;
      const fist = h.kState === 'closed' || h.kState === 'lasso' ? 1 : 0;
      // Pushing toward the screen also grabs: at 3–4 m the Kinect cannot see fists reliably, but it does
      // see how far a hand is in front of the shoulder.
      const push = clamp((reach - CFG.kinect.pushStart) / (CFG.kinect.pushFull - CFG.kinect.pushStart), 0, 1);
      h.pinchT = CFG.kinect.grab === 'fist' ? fist : CFG.kinect.grab === 'push' ? push : Math.max(fist, push);
      h.active = true; h.target.copy(pos); h.seen = now; h.landmarks = null; h.kinect = true;
      used[slot] = true;
      n++;
    }
  }
  return n;
}

// ─── Per frame: read all inputs, smooth them and hand them to the GPU ───────
// Scratch vectors, reused every frame: allocating new ones for 12 slots at 60-160 fps creates thousands of
// short-lived objects per second, and their garbage collection pauses show up as hitches on a 24/7 wall.
const prevPos = new THREE.Vector3(), frameVel = new THREE.Vector3(), ZERO = new THREE.Vector3();

export function updateHands(dt, now) {
  let detected = [];
  const used = new Array(MAX_HANDS).fill(false);
  track.kinectFound = kinectHands(now, used);
  // only run MediaPipe when the camera delivered a new frame (the camera is 30 fps, the screen often 60+)
  if (track.on && video.readyState >= 2 && video.currentTime !== track.lastVT) {
    track.lastVT = video.currentTime;
    const res = track.landmarker.detectForVideo(video, now);
    detected = (res.landmarks || []).map(lm => ({ ...handFromLandmarks(lm), lm }));
    // match detections to hand slots by distance so swarms don't jump between hands (Kinect slots stay theirs)
    for (const d of detected) {
      let bi = -1, bd = Infinity;
      hands.forEach((h, i) => {
        if (used[i]) return;
        const dd = h.active && !h.kinect ? h.target.distanceTo(d.pos) : 1e3 + i;
        if (dd < bd) { bd = dd; bi = i; }
      });
      if (bi < 0) break;
      used[bi] = true;
      const h = hands[bi];
      if (!h.active) { h.pos.copy(d.pos); h.vel.set(0, 0, 0); }
      h.active = true; h.target.copy(d.pos); h.pinchT = d.pinch; h.seen = now; h.landmarks = d.lm; h.kinect = false;
    }
  }
  // a hand not seen for 300 ms is gone (short enough to feel instant, long enough to bridge dropped frames)
  track.found = hands.filter(h => h.active && now - h.seen < 300).length;
  for (const h of hands) if (h.active && now - h.seen > 300 && h.seen > 0) { h.active = false; h.landmarks = null; h.kinect = false; }

  // the mouse is a hand whenever no real hand is visible
  if (!track.found) {
    const h = hands[0];
    if (mouse.inside) {
      const t = new THREE.Vector3((mouse.x / innerWidth - 0.5) * 2 * view.halfW, (0.5 - mouse.y / innerHeight) * 2 * view.halfH, 0);
      if (!h.active) { h.pos.copy(t); h.vel.set(0, 0, 0); }
      h.active = true; h.seen = 0; h.target.copy(t); h.pinchT = mouse.down ? 1 : 0;
    } else if (h.seen === 0) h.active = false;
  }

  hands.forEach((h, i) => {
    prevPos.copy(h.pos);
    // frame-rate independent smoothing: the same feel at 30, 60 or 160 fps
    h.pos.lerp(h.target, 1 - Math.pow(1 - CFG.handSmooth, dt * 60));
    h.pinch += (h.pinchT - h.pinch) * Math.min(1, dt * 10);
    frameVel.subVectors(h.pos, prevPos).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 12);
    h.vel.lerp(frameVel, 0.3);
    simUniforms.uHand.value[i].set(h.pos.x, h.pos.y, h.pos.z, h.active ? 1 : 0);
    simUniforms.uHandVel.value[i].copy(h.active ? h.vel : ZERO);
    simUniforms.uPinch.value[i] = h.pinch;
  });
}
