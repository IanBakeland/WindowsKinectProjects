// ─── Debug overlay (D) ──────────────────────────────────────────────────────
// A transparent 2D canvas over the WebGPU canvas. Per person: an arrow showing which way and how fast they
// walk (the wind), and a ring that fills while they stand still (the gather).
import { CFG } from './config.js';

const overlay = document.getElementById('overlay'), ctx = overlay.getContext('2d');
const COLORS = ['#4fc3f7', '#ffb74d', '#81c784', '#f06292', '#ba68c8', '#fff176', '#ffffff', '#ffffff'];
let cleared = true;

export function drawOverlay(field, people) {
  if (!CFG.debug) {
    if (!cleared) { ctx.clearRect(0, 0, innerWidth, innerHeight); cleared = true; }
    return;
  }
  cleared = false;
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
    ctx.fillText(`${i === 6 ? 'mouse' : 'P' + (i + 1)}  ${s.speed.toFixed(2)} m/s  ${s.gather > 0 ? 'gather' : s.wind > 0.5 ? 'wind' : ''}`, x - r, y + r + 16);
    // wind arrow: 1 m/s on the wall = 1 m on the wall
    arrow(x, y, x + s.vx * pxPerM, y, s.wind);
  });
  ctx.globalAlpha = 1;
}

function arrow(x0, y0, x1, y1, strength) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 4) return;
  const a = Math.atan2(y1 - y0, x1 - x0), head = Math.min(14, len * 0.4);
  ctx.globalAlpha *= 0.4 + 0.6 * strength;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  ctx.lineTo(x1 - head * Math.cos(a - 0.45), y1 - head * Math.sin(a - 0.45));
  ctx.moveTo(x1, y1); ctx.lineTo(x1 - head * Math.cos(a + 0.45), y1 - head * Math.sin(a + 0.45));
  ctx.stroke();
}

// Drawn at device resolution (max 2×) so lines stay sharp on high-DPI screens.
export function resizeOverlay() {
  const dpr = Math.min(2, devicePixelRatio);
  overlay.width = innerWidth * dpr; overlay.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
