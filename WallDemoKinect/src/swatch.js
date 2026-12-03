// ─── Placeholder material images ────────────────────────────────────────────
// Until A@W supplies real photos, each material gets a procedurally drawn texture that hints at its category
// (stone speckles, wood grain, brushed metal, glows, weave, fibres, cloudy surfaces). Drawn once per material
// on a 2D canvas, then cached as a JPEG data URL. Seeded per material, so a material always looks the same.
import * as THREE from 'three';
import { CATEGORIES } from './materials.js';
import { nodes } from './scene.js';
import { mulberry32 } from './util.js';

const swatchCache = new Map();

// called on a theme switch: category colours changed, so redraw the swatches on demand
export function clearSwatches() { swatchCache.clear(); }

export function swatch(n) {
  if (swatchCache.has(n)) return swatchCache.get(n);
  const W = 560, H = 340, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), r = mulberry32(nodes.indexOf(n) * 97 + 13);
  const base = CATEGORIES[n.cat].col;
  const tone = (l, a = 1) => {
    const c = base.clone().offsetHSL((r() - 0.5) * 0.04, (r() - 0.5) * 0.2, l);
    const o = c.getRGB({}, THREE.SRGBColorSpace);   // THREE.Color is linear internally
    return `rgba(${o.r * 255 | 0},${o.g * 255 | 0},${o.b * 255 | 0},${a})`;
  };
  g.fillStyle = tone(0.12); g.fillRect(0, 0, W, H);
  switch (n.cat) {
    case 0: {   // stone: speckles and veins
      for (let i = 0; i < 1400; i++) {
        const sz = r() < 0.92 ? 1 + r() * 3 : 4 + r() * 10;
        g.fillStyle = tone((r() - 0.5) * 0.5, 0.35 + r() * 0.5);
        g.beginPath(); g.ellipse(r() * W, r() * H, sz, sz * (0.6 + r() * 0.4), r() * 3, 0, 7); g.fill();
      }
      g.strokeStyle = tone(0.3, 0.35); g.lineWidth = 1.5;
      for (let k = 0; k < 3; k++) {
        g.beginPath(); g.moveTo(0, r() * H);
        g.bezierCurveTo(W * 0.3, r() * H, W * 0.6, r() * H, W, r() * H); g.stroke();
      }
      break;
    }
    case 1: {   // wood grain
      for (let y = -20; y < H + 20; y += 2) {
        g.strokeStyle = tone((r() - 0.5) * 0.12 - 0.02, 0.5); g.lineWidth = 1 + r() * 1.5;
        g.beginPath();
        for (let x = 0; x <= W; x += 20) {
          const yy = y + Math.sin(x * 0.01 + y * 0.05) * 6 + Math.sin(x * 0.003) * 10;
          x ? g.lineTo(x, yy) : g.moveTo(x, yy);
        }
        g.stroke();
      }
      break;
    }
    case 2: {   // metal: brushed, sometimes perforated
      const gr = g.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, tone(0.15)); gr.addColorStop(0.5, tone(-0.05)); gr.addColorStop(1, tone(0.1));
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 500; i++) {
        const y = r() * H;
        g.strokeStyle = tone((r() - 0.5) * 0.2, 0.15);
        g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + (r() - 0.5) * 4); g.stroke();
      }
      if (n.name.includes('Perforated')) {
        g.fillStyle = 'rgba(30,15,12,.75)';
        for (let y = 12, row = 0; y < H; y += 22, row++)
          for (let x = 12 + (row % 2) * 11; x < W; x += 22) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
      }
      break;
    }
    case 3: {   // glass & light: soft glows and light bands
      for (let i = 0; i < 14; i++) {
        const x = r() * W, y = r() * H, rad = 60 + r() * 160;
        const rg = g.createRadialGradient(x, y, 0, x, y, rad);
        rg.addColorStop(0, tone(0.3, 0.55)); rg.addColorStop(1, tone(0.3, 0));
        g.fillStyle = rg; g.fillRect(0, 0, W, H);
      }
      g.fillStyle = 'rgba(255,255,255,.35)';
      for (let i = 0; i < 4; i++) g.fillRect(0, r() * H, W, 2 + r() * 3);
      break;
    }
    case 4: {   // textile weave
      for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) {
        const over = (x / 6 + y / 6) % 2;
        g.fillStyle = tone(over ? 0.06 : -0.06, 0.9);
        g.fillRect(x, y, over ? 6 : 5, over ? 5 : 6);
      }
      break;
    }
    case 5: {   // bio-based fibres
      for (let i = 0; i < 900; i++) {
        const x = r() * W, y = r() * H, a = r() * Math.PI, l = 8 + r() * 40;
        g.strokeStyle = tone((r() - 0.5) * 0.35, 0.4); g.lineWidth = 0.6 + r() * 1.4;
        g.beginPath(); g.moveTo(x, y);
        g.quadraticCurveTo(x + Math.cos(a + 1) * l * 0.5, y + Math.sin(a + 1) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
        g.stroke();
      }
      break;
    }
    default: {  // smooth surfaces: cloudy
      for (let i = 0; i < 220; i++) {
        const x = r() * W, y = r() * H, rad = 20 + r() * 90, l = (r() - 0.5) * 0.16;
        const rg = g.createRadialGradient(x, y, 0, x, y, rad);
        rg.addColorStop(0, tone(l, 0.25)); rg.addColorStop(1, tone(l, 0));
        g.fillStyle = rg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
    }
  }
  const url = cv.toDataURL('image/jpeg', 0.85);
  swatchCache.set(n, url);
  return url;
}
