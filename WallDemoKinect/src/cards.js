// ─── Materials meet hands: collective memory and material cards ─────────────
// Collective memory: a material near a hand warms up ("heat") and slowly builds memory (0..1) that never fades
// by itself. Remembered materials glow and grow in the particle shader. The watchdog saves memory and open
// counts, so they survive restarts (R resets them).
// Cards: closing a hand (or pinching / holding the mouse) near a material opens its card next to that hand.
import { CFG } from './config.js';
import { CATEGORIES, PARTNER } from './materials.js';
import { nodes, pointsMat } from './scene.js';
import { hands } from './hands.js';
import { toScreen } from './overlay.js';
import { chime } from './sound.js';
import { swatch } from './swatch.js';
import { clamp } from './util.js';

export function updateMemory(dt) {
  for (const n of nodes) {
    let near = false;
    for (const h of hands) if (h.active && Math.hypot(h.pos.x - n.pos.x, h.pos.y - n.pos.y) < CFG.handRadius * 0.8) near = true;
    n.heat = clamp(n.heat + (near ? 2 : -0.7) * dt, 0, 1);
    n.mem = Math.min(1, n.mem + n.heat * CFG.memoryRate * dt);
  }
  const mem = pointsMat.uniforms.uMem.value;   // written in place: no new array every frame
  for (let i = 0; i < nodes.length; i++) mem[i] = nodes[i].mem;
}

// one card per hand, so two people (or two hands) can open materials side by side
const cards = hands.map(() => {
  const el = document.createElement('div');
  el.className = 'card';
  el.innerHTML = '<img alt=""><div class="body"><div class="cat"></div><h2></h2><p></p>' +
    '<div class="meta"><span class="partner"></span><span class="opens"></span></div></div>';
  document.body.appendChild(el);
  return el;
});

export function openCard(i, n) {
  const el = cards[i], c = CATEGORIES[n.cat];
  el.querySelector('img').src = n.image || swatch(n);
  el.querySelector('.cat').textContent = c.name;
  el.querySelector('.cat').style.color = c.color;
  el.querySelector('h2').textContent = n.name;
  el.querySelector('p').textContent = n.desc;
  el.querySelector('.partner').textContent = PARTNER;
  el.querySelector('.opens').textContent = `opened ${n.opens}×`;
  el.classList.add('show');
  chime(n);
}

export function updateCards() {
  hands.forEach((h, i) => {
    const el = cards[i];
    // hysteresis so a half-open pinch doesn't flicker the card
    const want = h.active && (h.open ? h.pinch > 0.35 : h.pinch > 0.65);
    if (want && !h.open) {
      let best = null, bd = CFG.pickDist;
      for (const n of nodes) {
        const d = Math.hypot(h.pos.x - n.pos.x, h.pos.y - n.pos.y);
        if (d < bd) { bd = d; best = n; }
      }
      if (best) {
        h.open = true; h.node = best;
        best.opens++;
        best.mem = Math.min(1, best.mem + 0.15);   // opening counts extra for the collective memory
        const [hx, hy] = toScreen(h.pos);
        h.cardX = hx; h.cardY = hy;
        openCard(i, best);
      }
    } else if (!want && h.open) {
      h.open = false; h.node = null;
      el.classList.remove('show');
    }
    if (!h.open) return;
    // the card floats next to the hand, flipping sides near the right edge
    const [hx, hy] = toScreen(h.pos), w = 280, ht = el.offsetHeight;
    const right = hx + 40 + w < innerWidth - 16;
    const x = right ? hx + 40 : hx - 40 - w;
    const y = clamp(hy - ht / 2, 16, innerHeight - ht - 16);
    h.cardX += (x - h.cardX) * 0.25; h.cardY += (y - h.cardY) * 0.25;
    el.style.transform = `translate(${h.cardX}px, ${h.cardY}px)`;
    h.anchorX = right ? h.cardX : h.cardX + w;
    h.anchorY = h.cardY + 85;
  });
}
