// Connections between people on the wall (Two-person Connection).
// Ported from TouchWall (src/wall/links.js), a port of /project1/particle_field/script_connect
// (Particle_Web_Final). A "hand" is a person who has a material (materials.js).
//
// Every hand forms its own material. Whenever two hands that each hold a material are
// closer than Connect Distance, a flowing bridge of web particles grows between them
// (drawn in particles.wgsl). Any nearby pair can link, so with three or four visitors a
// loose web of connections appears. A link grows in over Connect Grow while both hands stay
// near each other, and dissolves over Connect Fade when one leaves or they move apart.
//
// Left out: the link age, energy and material ids that only fed geo_connect, which is
// computed but not rendered in TouchDesigner (see TouchWall's DESIGN.md "Differences").
//
// Plain logic without three.js, so it runs (and is tested) in Node too.

export const MAX_LINKS = 4; // must match MAX_LINKS in shaders/particles.wgsl

const newLink = () => ({ a: -1, b: -1, pids: [-1, -1], str: 0, pos: [0, 0, 0, 0] });

// A hand that holds a material and has not left.
export const isHeld = (h) => h.pid >= 0 && h.s > 0.3 && h.rel <= 0;

export function createLinks() {
  let links = Array.from({ length: MAX_LINKS }, newLink);

  // hands = materials.js output, cfg = config.connect. Returns MAX_LINKS x
  // { pos: [x1, y1, x2, y2], str 0..1 }.
  return function update(dt, hands, cfg) {
    const dist = Math.max(cfg.distance, 0.1);
    const grow = Math.max(cfg.grow, 0.1);
    const fade = Math.max(cfg.fade, 0.1);
    const held = cfg.on ? hands.map((h, i) => (isHeld(h) ? i : -1)).filter((i) => i >= 0) : [];
    const gap = (i, j) => Math.hypot(hands[i].x - hands[j].x, hands[i].y - hands[j].y);

    // which existing links still hold (a little hysteresis on the distance)
    const alive = links.map((L) => held.includes(L.a) && held.includes(L.b) && gap(L.a, L.b) < dist * 1.2
      && hands[L.a].pid === L.pids[0] && hands[L.b].pid === L.pids[1]);

    // new links: nearby pairs that are not linked yet, closest first
    const key = (i, j) => `${Math.min(i, j)},${Math.max(i, j)}`;
    const taken = new Set(links.filter((L) => L.str > 0).map((L) => key(L.a, L.b)));
    const cands = [];
    held.forEach((i, ii) => held.slice(ii + 1).forEach((j) => {
      if (gap(i, j) < dist && !taken.has(key(i, j))) cands.push([gap(i, j), i, j]);
    }));
    cands.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    for (const [, i, j] of cands) {
      const k = links.findIndex((L, n) => L.str <= 0 && !alive[n]);
      if (k < 0) break;
      const [a, b] = hands[i].x <= hands[j].x ? [i, j] : [j, i]; // left hand first
      links[k] = { ...newLink(), a, b, pids: [hands[a].pid, hands[b].pid] };
      alive[k] = true;
    }

    links = links.map((L, k) => {
      L.str = alive[k] ? Math.min(1, L.str + dt / grow) : Math.max(0, L.str - dt / fade);
      if (L.a >= 0 && (alive[k] || L.str > 0)) L.pos = [hands[L.a].x, hands[L.a].y, hands[L.b].x, hands[L.b].y];
      return L.str <= 0 && !alive[k] ? newLink() : L;
    });
    return links;
  };
}
