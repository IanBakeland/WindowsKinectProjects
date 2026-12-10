// Which material appears at each standing person (Material Reveal); a "hand" here is a person who
// gathers (network.js). Ported from TouchWall (src/wall/materials.js), a port of
// /project1/particle_field/script_reveal (Particle_Web_Final).
//
// The moment a hand arrives, a material whose colours match the web under that hand is
// locked (the material of the nearest particle form gets a head start; same forms and photo
// cycle as makeForm() in shaders/particles.wgsl). It stays for as long as that hand stays, so
// the image does not switch while you look at it.
//
// A material is anchored where it formed: it does not follow the hand. When a hand moves on
// to another part of the wall, the material it leaves behind stays put and flows back into
// the web there, and a new one forms at the new spot in its own slot. Materials live in
// reveal.hands slots (the reveal shader splits its particles over them); a slot is not tied to a
// hand. When the hand leaves, the material keeps its photo for Release Time, so its particles
// can flow back into the web instead of vanishing with the person.
//
// Plain logic without three.js, so it runs (and is tested) in Node too.

export const hashU = (v) => {
  let x = v >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
};

// rnd(i, salt, seed) of particles.wgsl
const rnd = (i, salt, seedU) =>
  hashU((Math.imul(i, 0x9e3779b9) ^ hashU(salt + Math.imul(seedU, 0x85ebca6b))) >>> 0) / 4294967295;

const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

const TAU = 6.28318530718;

const MOVE_ON = 0.5;        // hand further than this x material size from it = another spot
const LEAVE_FADE = 0.6;     // seconds a left-behind material takes to let go (like lifting the hand)

// The web's form k at flow time t: centre (m), shape, the photo it shows (pid), the next
// one (pidB), the crossfade phase (ph) and its photo sequence (seq, step). Must match
// makeForm() in particles.wgsl.
// field = config.field, wall = visible wall {x, y} (m), nPhotos = photo count
export function webForm(k, t, field, wall, nPhotos) {
  const seedU = Math.floor(field.seed * 7919) >>> 0;
  const n = Math.max(1, Math.min(8, Math.floor(field.blobs)));
  const slot = (k + 0.5) / n - 0.5;
  const jx = (rnd(k, 12, seedU) - 0.5) * 0.5 / n;
  const bx = (slot + jx) * wall.x;
  const by = (rnd(k, 13, seedU) - 0.5) * wall.y * 0.7;
  const fx = 0.07 + 0.08 * rnd(k, 20, seedU);
  const fy = 0.07 + 0.08 * rnd(k, 21, seedU);
  const phx = rnd(k, 22, seedU) * TAU;
  const phy = rnd(k, 23, seedU) * TAU;
  const cx = bx + field.drift * Math.sin(t * fx + phx);
  const cy = by + field.drift * 0.6 * Math.sin(t * fy + phy);
  const r = field.blobSizeMin + (field.blobSizeMax - field.blobSizeMin) * rnd(k, 11, seedU);
  const a = rnd(k, 14, seedU) * TAU + t * (rnd(k, 24, seedU) - 0.5) * 0.08;
  const breathe = 1 + 0.08 * Math.sin(t * 0.21 + phx * 1.7);
  const stx = (1 + 0.6 * rnd(k, 15, seedU)) * breathe;
  const sty = (0.65 + 0.35 * rnd(k, 16, seedU)) * breathe;
  const offs = hashU(seedU + 3) % nPhotos;
  const cyc = t / Math.max(field.imageCycle, 1) + rnd(k, 25, seedU);
  const step = Math.floor(cyc);
  const seq = k * 7 + offs;
  return {
    c: [cx, cy], r, a, stx, sty, step, seq,
    ph: cyc - step,
    pid: (seq + step * 3) % nPhotos,
    pidB: (seq + (step + 1) * 3) % nPhotos,
  };
}

const formCount = (field) => Math.max(1, Math.min(8, Math.floor(field.blobs)));

// Position of (x, y) in form F's own frame, in units of its size.
function local(F, x, y) {
  const vx = x - F.c[0];
  const vy = y - F.c[1];
  return [
    (Math.cos(F.a) * vx + Math.sin(F.a) * vy) / (F.stx * F.r),
    (-Math.sin(F.a) * vx + Math.cos(F.a) * vy) / (F.sty * F.r),
  ];
}

// _nearestPid: the photo shown by the particle form nearest to (x, y), skipping materials
// that another hand already shows (exclude). ctx = { field, wall, time, library }.
export function nearestPid(x, y, exclude, { field, wall, time, library }) {
  const nPhotos = Math.max(library.photos.length, 1);
  const found = [];
  for (let k = 0; k < formCount(field); k++) {
    const F = webForm(k, time, field, wall, nPhotos);
    const [lx, ly] = local(F, x, y);
    found.push({ d: lx * lx + ly * ly, pid: smooth(0.55, 1, F.ph) > 0.5 ? F.pidB : F.pid });
  }
  found.sort((p, q) => p.d - q.d);
  // a material that no other hand shows right now: nearest form first
  const free = found.find((f) => !exclude.has(f.pid));
  if (free) return free.pid;
  // all taken: a neighbour from the same group as the nearest form
  const pid = found[0].pid;
  const g = library.groups[library.photos[pid].groupId];
  const count = Math.max(g.count, 1);
  for (let s = 1; s < count; s++) {
    const cand = g.start + ((pid - g.start + s) % count);
    if (!exclude.has(cand)) return cand;
  }
  return pid;
}

const SIGMA = 0.42;      // particles.wgsl
const PHOTO_SPAN = 0.9;  // particles.wgsl

// Every photo the forms show at (x, y): { pid, w (its form's weight there, 0..1, times its
// share of the form while the form crossfades to its next photo), colour (0..1 rgb it shows
// there) }. Mirrors makeForm(), formPid(), the form weights and photoCol() of particles.wgsl.
// ctx = { field, wall, time, library, look } (look: photo thumbnails from library.js)
export function formsAt(x, y, { field, wall, time, library, look }) {
  const nPhotos = Math.max(library.photos.length, 1);
  const forms = [];
  for (let k = 0; k < formCount(field); k++) {
    const F = webForm(k, time, field, wall, nPhotos);
    const [lx, ly] = local(F, x, y);
    // crossfade: this share of the form's particles already shows the next photo, in
    // regions that drift with a noise field (formPid()), so count both photos by share
    const next = smooth(0.55, 1, F.ph);
    const d = (lx * lx + ly * ly) / (SIGMA * SIGMA);
    for (const [pid, share] of [[F.pid, 1 - next], [F.pidB, next]]) {
      if (share > 0) forms.push({ pid, share, d, lx, ly });
    }
  }
  const dMin = Math.min(...forms.map((f) => f.d));
  return forms.map(({ pid, share, d, lx, ly }) => ({
    pid,
    w: Math.exp(-0.5 * (d - dMin)) * share,
    colour: look ? shownColour(look, pid, lx, ly, field.photoBackground ?? 1) : [1, 1, 1],
  }));
}

// _webColour: the colour a visitor sees in the web around (x, y), as (mean rgb, saturation,
// brightness), weighted to the bright spots. TD averages the graded web image within
// `radius`; here the same forms are evaluated on the CPU (formsAt()) at a few points of that
// disc, so no image has to be read back from the GPU. null = nothing lit there.
export function webColour(x, y, ctx, radius = 0.45) {
  const pts = [[0, 0]];
  for (let k = 0; k < 8; k++) pts.push([Math.cos(k * TAU / 8) * radius * 0.6, Math.sin(k * TAU / 8) * radius * 0.6]);
  const sum = [0, 0, 0];
  let sat = 0;
  let lumSum = 0;
  let wSum = 0;
  for (const [ox, oy] of pts) {
    const forms = formsAt(x + ox, y + oy, ctx);
    const fw = forms.reduce((s, f) => s + f.w, 0) || 1;
    const col = [0, 1, 2].map((i) => forms.reduce((s, f) => s + f.w * f.colour[i], 0) / fw);
    const lum = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2];
    const w = Math.max(lum, 0) ** 2;
    for (let i = 0; i < 3; i++) sum[i] += col[i] * w;
    sat += (Math.max(...col) - Math.min(...col)) * w;
    lumSum += lum * w;
    wSum += w;
  }
  if (wSum < 1e-4) return null;
  return { rgb: sum.map((v) => v / wSum), sat: sat / wSum, lum: lumSum / wSum };
}

// _colourKey: hue as the share of each channel, and how colourful it is for its brightness
const colourKey = (rgb, sat, lum) => {
  const s = rgb[0] + rgb[1] + rgb[2] + 1e-4;
  return [[rgb[0] / s, rgb[1] / s, rgb[2] / s], sat / (lum + 0.05)];
};

// _matchPid: the material whose colours (colors.csv: the product's own colour) match the web
// where the hand is, so the particles that come to the hand carry that zone's colour. The
// material of the nearest web form gets a small head start; the pick is random among the few
// best matches so a zone does not always give the same product.
// ctx = { field, wall, time, library, look, colours, random }
export function matchPid(x, y, exclude, ctx) {
  const near = nearestPid(x, y, exclude, ctx);
  const web = ctx.look ? webColour(x, y, ctx) : null;
  if (!web || !ctx.colours?.length) return near;
  const [cw, kw] = colourKey(web.rgb, web.sat, web.lum);
  const scored = [];
  for (const c of ctx.colours) {
    if (exclude.has(c.id)) continue;
    const [cp, kp] = colourKey([c.r, c.g, c.b], c.sat, c.lum);
    let dist = (Math.abs(cw[0] - cp[0]) + Math.abs(cw[1] - cp[1]) + Math.abs(cw[2] - cp[2])) * 4 + Math.abs(kw - kp) * 0.3;
    if (c.id === near) dist -= 0.06;
    scored.push([dist, c.id]);
  }
  if (!scored.length) return near;
  scored.sort((a, b) => a[0] - b[0]);
  const best = scored.slice(0, 4);
  const wts = best.map(([d]) => 1 / (0.02 + d - best[0][0]));
  let r = (ctx.random ?? Math.random)() * wts.reduce((a, b) => a + b, 0);
  for (let i = 0; i < best.length; i++) if ((r -= wts[i]) <= 0) return best[i][1];
  return best[best.length - 1][1];
}

// photoCol() of particles.wgsl on the thumbnails: the photo across the form (mirrored
// beyond its edge), white studio background looked past towards the centre and dimmed, the
// background next to the product dimmed to `bg` (cut-out alpha).
function shownColour(look, pid, lx, ly, bg) {
  const mirror = (u) => 1 - Math.abs(1 - (((u % 2) + 2) % 2));
  let u = mirror(0.5 + lx / (2 * PHOTO_SPAN));
  let v = mirror(0.5 + ly / (2 * PHOTO_SPAN));
  let c = texel(look, look.photos, pid, u, v);
  for (let k = 0; k < 2 && isBlank(c); k++) {
    u = 0.5 + (u - 0.5) * 0.5;
    v = 0.5 + (v - 0.5) * 0.5;
    c = texel(look, look.photos, pid, u, v);
  }
  const alpha = texel(look, look.cuts, pid, u, v)[3];
  const dim = (isBlank(c) ? 0.45 : 1) * (bg + (1 - bg) * alpha);
  return c.slice(0, 3).map((ch) => ch * dim);
}

// pixel of thumbnail `layer` at (u, v), v up (as photo() in particles.wgsl), 0..1 rgba
function texel({ size }, thumbs, layer, u, v) {
  const tx = Math.min(Math.floor(u * size), size - 1);
  const ty = Math.min(Math.floor((1 - v) * size), size - 1);
  const j = ((layer * size + ty) * size + tx) * 4;
  return [thumbs[j] / 255, thumbs[j + 1] / 255, thumbs[j + 2] / 255, thumbs[j + 3] / 255];
}

const isBlank = (c) => {
  const mx = Math.max(c[0], c[1], c[2]);
  return mx >= 0.86 && mx - Math.min(c[0], c[1], c[2]) <= 0.09;
};

// The onCook of script_reveal. Returns update(), which gives per material slot
// { x, y (where it formed, fixed), s, pid (-1 = none), age (s since chosen), rel (s since the
// hand left or moved on, 0 = stays) }.
// count = material slots (CFG.reveal.hands, at most MAX_PEOPLE: the columns of the hand data)
export function createMaterials(count) {
  const slots = Array.from({ length: count }, () => ({
    pid: -1, x: 0, y: 0, since: 0, rel: -1, hand: null, s: 0, sRel: 0,
  }));
  const prevS = new Map(); // hand key -> last strength
  const down = new Map();  // hand key -> rising or holding (not fading)

  // hands = this frame's [{ key, x, y, s }] (a hand that is gone counts as lifted), now = wall clock (s), dt (s), cfg = { releaseTime, size },
  // choose(x, y, inUse) = the photo id a new hand at (x, y) shows
  return function update(hands, now, dt, { releaseTime, size }, choose) {
    const relTime = Math.max(releaseTime, 0.1);
    const list = [...hands];
    for (const key of prevS.keys()) {
      if (!list.some((h) => h.key === key)) list.push({ key, x: 0, y: 0, s: 0 });
    }
    // a hand is 'down' from the moment its strength rises until it starts to fall: a
    // fading hand (whose value may hold still for a frame) never starts a new material
    for (const h of list) {
      const p = prevS.get(h.key) ?? 0;
      if (h.s <= 0 || h.s < p - 1e-6) down.set(h.key, false);
      else if (h.s > p + 1e-6) down.set(h.key, true);
    }
    const release = (sl, fade) => {
      sl.hand = null;
      if (sl.rel < 0) [sl.rel, sl.sRel] = [now, fade ? sl.s : -1];
    };

    for (const h of list) {
      const p = prevS.get(h.key) ?? 0;
      let sl = slots.find((o) => o.hand === h.key && o.pid >= 0) ?? null;
      if (sl) {
        if (h.s <= 0 || h.s < p - 1e-6) {
          release(sl, false);                                 // hand lifted: it fades
          sl = null;
        } else if (Math.hypot(h.x - sl.x, h.y - sl.y) > size * MOVE_ON) {
          release(sl, true);                                  // moved on: this one stays and lets go
          sl = null;
        } else {
          sl.s = h.s;
          sl.rel = -1;
        }
      }
      if (!sl && down.get(h.key) && !slots.some((o) => o.hand === h.key)) {
        let free = slots.filter((o) => o.pid < 0);
        if (!free.length) { // all busy: take the one that has flowed back the furthest
          free = slots.filter((o) => o.hand === null && o.rel >= 0).sort((a, b) => a.rel - b.rel).slice(0, 1);
        }
        if (free.length) {
          const nw = free[0];
          const inUse = new Set(slots.filter((o) => o.pid >= 0 && o !== nw).map((o) => o.pid));
          Object.assign(nw, {
            pid: choose(h.x, h.y, inUse), x: h.x, y: h.y, since: now, rel: -1, hand: h.key, s: h.s, sRel: 0,
          });
        }
      }
      if (h.s > 0) prevS.set(h.key, h.s);
      else { prevS.delete(h.key); down.delete(h.key); }
    }

    // strength of materials no hand holds
    for (const sl of slots) {
      if (sl.pid < 0 || sl.hand !== null) continue;
      if (sl.sRel >= 0) sl.s = sl.sRel * Math.max(0, 1 - (now - sl.rel) / LEAVE_FADE); // left behind
      else sl.s = sl.s > 0 ? Math.max(0, sl.s - dt / LEAVE_FADE) : 0;                    // lifted
      if (sl.s <= 0 && now - sl.rel > relTime) [sl.pid, sl.rel] = [-1, -1];               // flowed back
    }

    return slots.map((sl) => (sl.pid >= 0
      ? { x: sl.x, y: sl.y, s: sl.s, pid: sl.pid, age: now - sl.since, rel: sl.rel >= 0 ? now - sl.rel : 0 }
      : { x: 0, y: 0, s: 0, pid: -1, age: 0, rel: 0 }));
  };
}
