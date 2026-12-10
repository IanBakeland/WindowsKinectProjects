// ─── Debug overlay (D) ──────────────────────────────────────────────────────
// On the wall: per person an arrow showing which way and how fast they walk (the wind), and a ring that
// fills while they stand still (the gather).
// Bottom right: what the Kinect sees, as its infrared image, with every tracked person marked and an arrow
// of their movement over the floor (sideways = sideways, toward the sensor = down).
import { AMBIENT_SLOT, CFG, MOUSE_SLOT } from './config.js';

const overlay = document.getElementById('overlay'), ctx = overlay.getContext('2d');
const kview = document.getElementById('kpreview'), kctx = kview.getContext('2d');
const COLORS = ['#4fc3f7', '#ffb74d', '#81c784', '#f06292', '#ba68c8', '#fff176', '#ffffff', '#ffffff'];
let cleared = true, irImage = null;
const irSmall = document.createElement('canvas');   // the IR image at its own size, scaled up when drawn

export function drawOverlay(field, people, kinect) {
  kinect.setPreview(CFG.debug);   // the bridge only reads and sends infrared while someone looks
  if (!CFG.debug) {
    if (!cleared) { ctx.clearRect(0, 0, innerWidth, innerHeight); kview.style.display = 'none'; cleared = true; }
    return;
  }
  cleared = false;
  drawWall(field, people);
  drawKinectView(people, kinect);
}

function drawWall(field, people) {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  ctx.font = '12px ui-monospace, Menlo, monospace';
  ctx.lineWidth = 2;
  const pxPerM = innerWidth / field.wall.x;
  people.slots.forEach((s, i) => {
    if (!s.seen && s.gather < 0.01 && s.wind < 0.01) return;
    const [x, y] = field.toScreen(s.x, s.y);
    ctx.strokeStyle = ctx.fillStyle = COLORS[i];
    ctx.globalAlpha = s.seen ? 1 : 0.4;
    // gather ring: the shape's radius, the arc fills with the gather strength
    const r = CFG.people.gatherRadius * pxPerM;
    ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + s.gather * Math.PI * 2); ctx.stroke();
    ctx.fillText(`${label(i)}  ${s.speed.toFixed(2)} m/s  ${state(s)}`, x - r, y + r + 16);
    // wind arrow: 1 m/s on the wall = 1 m on the wall
    arrow(ctx, x, y, x + s.vx * pxPerM, y, 0.4 + 0.6 * s.wind);
  });
  ctx.globalAlpha = 1;
}

function drawKinectView(people, kinect) {
  const W = kview.width, H = kview.height, mirror = CFG.kinect.mirror;
  kview.style.display = 'block';
  kctx.fillStyle = '#101014'; kctx.fillRect(0, 0, W, H);
  const ir = kinect.ir;
  if (ir) {   // brightness → grey pixels, scaled up
    if (!irImage || irImage.width !== ir.w || irImage.height !== ir.h) {
      irImage = new ImageData(ir.w, ir.h);
      irSmall.width = ir.w; irSmall.height = ir.h;   // setting a canvas' size clears it: only when it changes
    }
    const px = irImage.data;
    for (let i = 0; i < ir.data.length; i++) {
      const v = ir.data[i], o = i * 4;
      px[o] = px[o + 1] = px[o + 2] = v; px[o + 3] = 255;
    }
    irSmall.getContext('2d').putImageData(irImage, 0, 0);
    kctx.save();
    if (mirror) { kctx.translate(W, 0); kctx.scale(-1, 1); }
    kctx.drawImage(irSmall, 0, 0, W, H);
    kctx.restore();
  }
  kctx.font = '13px ui-monospace, Menlo, monospace';
  kctx.lineWidth = 3;
  const pxPerMps = 70;   // arrow length per m/s of walking speed
  for (const b of kinect.bodies) {
    if (!b.uv) continue;
    const s = people.slots[b.slot], x = (mirror ? 1 - b.uv[0] : b.uv[0]) * W, y = b.uv[1] * H;
    kctx.strokeStyle = kctx.fillStyle = COLORS[b.slot];
    kctx.beginPath(); kctx.arc(x, y, 7, 0, Math.PI * 2); kctx.stroke();
    // floor movement: sideways as on the wall; walking toward the sensor (z shrinks) points down
    if (s) arrow(kctx, x, y, x + (mirror ? -1 : 1) * s.vfx * pxPerMps, y - s.vfz * pxPerMps, 1);
    kctx.fillText(`${label(b.slot)} ${b.p[2].toFixed(1)} m  ${s ? s.speed.toFixed(2) + ' m/s ' + state(s) : ''}`, x + 12, y - 12);
  }
  kctx.fillStyle = '#c9c3b3';
  const source = kinect.sim ? 'SIMULATOR · infrared' : kinect.status === 'camera' ? 'webcam' : 'Kinect infrared';
  kctx.fillText(kinect.sim ? source : `${source} · ${kinect.fps.toFixed(0)} fps`, 10, H - 10);
  if (!ir) kctx.fillText('waiting for the infrared image…', 10, 20);
}

const label = i => (i === MOUSE_SLOT ? 'mouse' : i === AMBIENT_SLOT ? 'ambient' : 'P' + (i + 1));
const state = s => (s.gather > 0 ? 'gather' : s.wind > 0.5 ? 'wind' : '');

function arrow(c, x0, y0, x1, y1, alpha) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 4) return;
  const a = Math.atan2(y1 - y0, x1 - x0), head = Math.min(14, len * 0.4);
  c.globalAlpha *= alpha;
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1);
  c.lineTo(x1 - head * Math.cos(a - 0.45), y1 - head * Math.sin(a - 0.45));
  c.moveTo(x1, y1); c.lineTo(x1 - head * Math.cos(a + 0.45), y1 - head * Math.sin(a + 0.45));
  c.stroke();
  c.globalAlpha = 1;
}

// Drawn at device resolution (max 2×) so lines stay sharp on high-DPI screens.
export function resizeOverlay() {
  const dpr = Math.min(2, devicePixelRatio);
  overlay.width = innerWidth * dpr; overlay.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
