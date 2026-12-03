// ─── Overlay: 2D drawing on top of the particles ────────────────────────────
// A transparent 2D canvas over the WebGL canvas: leader lines from opened materials to their cards, a ring
// per active hand, and in debug mode (D) a preview of the webcam or of what the Kinect sees.
import { CFG } from './config.js';
import { THEMES } from './palette.js';
import { CATEGORIES } from './materials.js';
import * as THREE from 'three';
import { camera, view } from './scene.js';
import { hands, track, video, kinect } from './hands.js';
import { J, BONES } from './kinect.js';

const preview = document.getElementById('preview'), pctx = preview.getContext('2d');

const overlay = document.getElementById('overlay'), octx = overlay.getContext('2d');
const projected = new THREE.Vector3();   // reused: toScreen runs several times per frame
export function toScreen(v) {
  const p = projected.copy(v).project(camera);
  return [(p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight];
}
export function drawOverlay() {
  octx.clearRect(0, 0, innerWidth, innerHeight);
  octx.textBaseline = 'alphabetic';
  // leader line from an opened material to its card
  for (const h of hands) {
    if (!h.open) continue;
    const [x, y] = toScreen(h.node.pos);
    octx.strokeStyle = `rgba(${THEMES[CFG.theme].ink},.45)`;
    octx.lineWidth = 1;
    octx.beginPath(); octx.moveTo(x, y); octx.lineTo(h.anchorX, h.anchorY); octx.stroke();
    octx.fillStyle = CATEGORIES[h.node.cat].color;
    octx.beginPath(); octx.arc(x, y, 4, 0, Math.PI * 2); octx.fill();
  }
  const pxPerUnit = innerHeight / (2 * view.halfH);
  for (const h of hands) {
    if (!h.active) continue;
    const [x, y] = toScreen(h.pos);
    octx.strokeStyle = `rgba(${THEMES[CFG.theme].ink},${CFG.debug ? 0.5 : 0.18})`;
    octx.lineWidth = 1;
    octx.beginPath();
    octx.arc(x, y, (CFG.debug ? CFG.handRadius * pxPerUnit : 10 + (1 - h.pinch) * 8), 0, Math.PI * 2);
    octx.stroke();
  }

  const showKinect = CFG.debug && CFG.kinect.use && kinect.fresh(performance.now());
  kinect.setPreview(CFG.debug && CFG.kinect.use);   // the bridge only sends its silhouette image while someone looks
  kpreview.style.display = showKinect ? 'block' : 'none';
  if (showKinect) drawKinectView();
  preview.style.display = CFG.debug && track.on && !showKinect ? 'block' : 'none';
  if (CFG.debug && track.on && !showKinect) {
    pctx.save();
    if (CFG.mirror) { pctx.translate(240, 0); pctx.scale(-1, 1); }
    pctx.drawImage(video, 0, 0, 240, 180);
    pctx.fillStyle = '#ff7a3d';
    for (const h of hands) if (h.landmarks) for (const p of h.landmarks) pctx.fillRect(p.x * 240 - 2, p.y * 180 - 2, 4, 4);
    pctx.restore();
  }
}

// ─── Kinect debug view (D) ──────────────────────────────────────────────────
// Silhouettes, skeletons, hand states, sound direction, faces and the floor, as the bridge sends them.
// Joints carry u, v (0..1 in the Kinect's depth image), so they can be drawn without the Kinect SDK here.
const kpreview = document.getElementById('kpreview'), kctx = kpreview.getContext('2d');
const PERSON = ['#4fc3f7', '#ffb74d', '#81c784', '#f06292', '#ba68c8', '#fff176'];
const HAND_COLOR = { open: '#5fd36a', closed: '#ec4a3c', lasso: '#4a8cff' };
// the same colours as numbers, darkened for the silhouette image (parsed once, not per pixel per frame)
const PERSON_RGB = PERSON.map(hex => { const c = parseInt(hex.slice(1), 16); return [(c >> 16) * 0.45, ((c >> 8) & 255) * 0.45, (c & 255) * 0.45]; });
const NOBODY_RGB = [0x18, 0x18, 0x1e];
let kImage = null;
const kSmall = document.createElement('canvas');   // the silhouette at its own size, scaled up when drawn
function drawKinectView() {
  const W = kpreview.width, H = kpreview.height, fx = u => (CFG.mirror ? u : 1 - u) * W;
  kctx.fillStyle = '#101014'; kctx.fillRect(0, 0, W, H);
  const pv = kinect.preview;
  if (pv) {   // person index image → colours, scaled up
    if (!kImage || kImage.width !== pv.w) kImage = new ImageData(pv.w, pv.h);
    for (let i = 0; i < pv.data.length; i++) {
      const p = pv.data[i], rgb = p < 6 ? PERSON_RGB[p] : NOBODY_RGB;
      const x = i % pv.w, o = (Math.floor(i / pv.w) * pv.w + (CFG.mirror ? x : pv.w - 1 - x)) * 4;
      kImage.data[o] = rgb[0]; kImage.data[o + 1] = rgb[1]; kImage.data[o + 2] = rgb[2]; kImage.data[o + 3] = 255;
    }
    // setting a canvas' width reallocates and clears it, so only do that when the size really changes
    if (kSmall.width !== pv.w || kSmall.height !== pv.h) { kSmall.width = pv.w; kSmall.height = pv.h; }
    kSmall.getContext('2d').putImageData(kImage, 0, 0);
    kctx.imageSmoothingEnabled = false;
    kctx.drawImage(kSmall, 0, 0, W, H);
  }
  // sound: a line from the Kinect toward where it hears someone (stronger = more certain)
  const a = kinect.audio;
  if (a) {
    const ang = (CFG.mirror ? -1 : 1) * a.angle;
    kctx.strokeStyle = `rgba(255,255,255,${0.15 + 0.6 * a.confidence})`; kctx.lineWidth = 1 + 4 * a.confidence;
    kctx.beginPath(); kctx.moveTo(W / 2, H); kctx.lineTo(W / 2 + Math.sin(ang) * H * 0.5, H - Math.cos(ang) * H * 0.5); kctx.stroke();
  }
  kctx.font = '10px ui-monospace, Menlo, monospace';
  for (const b of kinect.bodies) {
    const col = PERSON[b.slot % 6], P = j => b.joints[j];
    kctx.strokeStyle = col; kctx.lineWidth = 2;
    for (const [x, y] of BONES) {
      const p = P(x), q = P(y);
      if (p[4] == null || q[4] == null || !p[3] || !q[3]) continue;
      kctx.setLineDash(p[3] === 2 && q[3] === 2 ? [] : [3, 3]);
      kctx.beginPath(); kctx.moveTo(fx(p[4]), p[5] * H); kctx.lineTo(fx(q[4]), q[5] * H); kctx.stroke();
    }
    kctx.setLineDash([]);
    for (const [j, state] of [[J.HandLeft, b.handLeft], [J.HandRight, b.handRight]]) {
      const p = P(j);
      if (p[4] == null || !HAND_COLOR[state]) continue;
      kctx.fillStyle = HAND_COLOR[state] + 'aa';
      kctx.beginPath(); kctx.arc(fx(p[4]), p[5] * H, 9, 0, Math.PI * 2); kctx.fill();
    }
    const head = P(J.Head);
    if (head[4] != null) {
      const f = b.face, x = fx(head[4]) - 34, y = Math.max(12, head[5] * H - 26);
      const talking = a && a.speaker === b.id;
      kctx.fillStyle = col;
      kctx.fillText(`${b.slot + 1}  ${head[2].toFixed(1)} m${talking ? '  speaks' : ''}${b.clipped ? '  edge ' + b.clipped : ''}`, x, y);
      if (f) kctx.fillText(`yaw ${f.yaw.toFixed(0)}°${f.engaged === 'yes' ? ' · looks' : ''}${f.happy === 'yes' ? ' · smiles' : ''}`, x, y + 12);
    }
  }
  kctx.fillStyle = '#c9c3b3';
  const fl = kinect.floor;
  kctx.fillText(kinect.sim ? 'SIMULATOR' : `Kinect · ${kinect.fps.toFixed(0)} fps`, 8, H - 21);
  if (fl) kctx.fillText(`floor: camera ${fl[3].toFixed(2)} m high, tilt ${(Math.atan2(fl[2], fl[1]) * 180 / Math.PI).toFixed(1)}°`, 8, H - 8);
}

// The overlay canvas is drawn at device resolution (max 2×) so lines stay sharp on high-DPI screens.
export function resizeOverlay() {
  const dpr = Math.min(2, devicePixelRatio);
  overlay.width = innerWidth * dpr; overlay.height = innerHeight * dpr;
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
