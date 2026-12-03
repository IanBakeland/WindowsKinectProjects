// ─── People: Kinect bodies → wind and gather ────────────────────────────────
// Each person (Kinect body slot, or the mouse) owns one slot. Per slot this tracks where the person is on
// the wall and how fast they move over the floor, and turns that into the two things the shader reads:
//   wind   0..1  walking past: particles around the person are dragged along with them
//   gather 0..1  standing still for a moment: the material under them assembles into a shape
// Pure logic, no DOM or three.js, so test/people.test.mjs runs it in Node.
import { MAX_PEOPLE } from './config.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createPeople(cfg) {
  const slots = Array.from({ length: MAX_PEOPLE }, () => ({
    seen: false,          // in view this frame
    t: -1,                // timestamp of the last sample (s), -1 = no previous sample
    fx: 0, fz: 0,         // floor position (m): across the room, distance from the sensor
    vfx: 0, vfz: 0,       // smoothed floor velocity (m/s)
    vx: 0,                // vfx scaled to the wall (m/s)
    speed: 0,             // |floor velocity|
    x: 0, y: 0,           // position on the wall (m), trails the person by cfg.people.follow
    still: 0,             // seconds standing still
    wind: 0, gather: 0,   // 0..1, eased
  }));

  // samples: [{ slot, t, x, z }] · x = metres across the room (+ = the wall's right), z = metres from the
  // sensor, t = sensor timestamp (s). A slot without a sample this frame is someone who left.
  // dt = render frame time (s), wallWidth = the wall's width (m).
  function update(dt, samples, wallWidth) {
    const p = cfg.people, scale = wallWidth / cfg.kinect.width;
    for (const s of slots) s.seen = false;
    for (const smp of samples) {
      const s = slots[smp.slot];
      if (!s) continue;
      s.seen = true;
      const st = smp.t - s.t;
      // Velocity only from a new sensor frame (the Kinect sends 30, the screen draws 60+) and never across a gap.
      if (s.t >= 0 && st > 0 && st < 0.5) {
        const k = 1 - Math.exp(-st / p.velocitySmooth);
        s.vfx += ((smp.x - s.fx) / st - s.vfx) * k;
        s.vfz += ((smp.z - s.fz) / st - s.vfz) * k;
      } else if (st !== 0) { s.vfx = 0; s.vfz = 0; }
      if (st !== 0) { s.fx = smp.x; s.fz = smp.z; s.t = smp.t; }
    }
    for (const s of slots) {
      if (!s.seen) { s.t = -1; s.still = 0; s.speed = 0; s.vfx = 0; s.vfz = 0; }
      else s.speed = Math.hypot(s.vfx, s.vfz);   // walking toward the wall also counts as moving
      s.vx = s.vfx * scale;                        // sideways speed on the wall (m/s): the wind's direction
      const tx = s.fx * scale, empty = s.wind < 0.01 && s.gather < 0.01;
      // a new person in an empty slot appears where they are instead of sliding over from the last one
      if (s.seen && empty) s.x = tx;
      else if (s.seen) s.x += (tx - s.x) * (1 - Math.exp(-dt / p.follow));
      s.y = p.gatherY;
      s.still = s.seen && s.speed < p.stillSpeed ? s.still + dt : 0;
      const windT = s.seen ? smooth(p.walkMin, p.walkFull, s.speed) : 0;
      s.wind += (windT - s.wind) * (1 - Math.exp(-dt / 0.3));
      s.gather = s.seen && s.still > p.stillDelay
        ? Math.min(1, s.gather + dt / p.attack)
        : Math.max(0, s.gather - dt / p.release);
    }
  }

  return { slots, update };
}
