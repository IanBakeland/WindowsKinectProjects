// ─── Hand data: people → what the WebGPU field's shaders read per person ────
// Ported from TouchWall (src/wall/network.js). There a "hand" was a touch on the wall; here it is a person
// who stands still (people.js gather > 0). Walkers make no material, only a wake.
//
// Everything reaches the GPU through one small float texture, read with textureLoad(), one column per slot:
//   row 0  material k = (x, y, strength, photo id or -1)   where it formed (materials.js)
//   row 1  material k = (age (s), seconds since the person left, 0, 0)
//   row 2  person k   = (vx, vy (m/s), wind 0..1, wake radius (m))   the wake in sim.wgsl
//   row 3  link k     = (x1, y1, x2, y2)                    a bridge between two people (links.js)
//   row 4  link k     = (strength, 0, 0, 0)
import * as THREE from 'three/webgpu';
import { CFG, MAX_PEOPLE } from './config.js';
import { createMaterials, matchPid } from './materials.js';
import { createLinks } from './links.js';

const ROWS = 5;
const NO_MATERIAL = { x: 0, y: 0, s: 0, pid: -1, age: 0, rel: 0 };

// library = library.js loadLibrary(), look = the photo thumbnails (library.js loadTextures())
export function createNetwork({ library, look }) {
  const data = new Float32Array(MAX_PEOPLE * ROWS * 4);
  const texture = new THREE.DataTexture(data, MAX_PEOPLE, ROWS, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;   // exact values, no filtering
  texture.needsUpdate = true;

  const materials = createMaterials(Math.min(CFG.reveal.hands, MAX_PEOPLE));
  const links = createLinks();
  const set = (row, col, a, b, c, d) => { const i = (row * MAX_PEOPLE + col) * 4; data[i] = a; data[i + 1] = b; data[i + 2] = c; data[i + 3] = d; };
  // reused every frame: no allocation for the people themselves
  const pool = Array.from({ length: MAX_PEOPLE }, (_, k) => ({ key: k, x: 0, y: 0, s: 0 }));
  const hands = [];
  const matCfg = { releaseTime: 0, size: 0 };
  const pick = { field: CFG.field, wall: null, time: 0, library, look, colours: library.colours };
  // a new material: one whose colours match the web where the person stands
  const choose = (x, y, inUse) => matchPid(x, y, inUse, pick);

  return {
    texture,
    // people = people.js slots, now = wall clock (s), time = flow time, wall = visible wall {x, y} (m)
    update(dt, now, time, people, wall) {
      hands.length = 0;
      for (let k = 0; k < MAX_PEOPLE; k++) {
        const p = people[k], h = pool[k];
        if (p.gather <= 0) continue;
        h.x = p.x; h.y = p.y; h.s = p.gather;
        hands.push(h);
      }
      matCfg.releaseTime = CFG.reveal.release;
      matCfg.size = Math.min(CFG.reveal.size, Math.min(wall.x, wall.y) * 0.95);
      pick.field = CFG.field; pick.wall = wall; pick.time = time;
      // ponytail: materials() and links() are TouchWall's logic as it is, and allocate a few small arrays per
      // frame (8 slots at most); rewrite them allocation-free if the GC ever shows up in a profile
      const mats = materials(hands, now, dt, matCfg, choose);
      const bridges = links(dt, mats, CFG.connect);

      for (let k = 0; k < MAX_PEOPLE; k++) {
        const m = mats[k] || NO_MATERIAL, p = people[k];
        set(0, k, m.x, m.y, m.s, m.pid);
        set(1, k, m.age, m.rel, 0, 0);
        set(2, k, p.vx, 0, p.wind, CFG.physics.wakeRadius);
      }
      for (let k = 0; k < bridges.length; k++) {
        const L = bridges[k];
        set(3, k, L.pos[0], L.pos[1], L.pos[2], L.pos[3]);
        set(4, k, L.str, 0, 0, 0);
      }
      texture.needsUpdate = true;
    },
  };
}
