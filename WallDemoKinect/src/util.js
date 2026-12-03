// Small helpers shared by several modules.

// Seeded pseudo-random generator (mulberry32). Math.random() would give a different web on every start;
// a fixed seed keeps the layout identical across launches and watchdog restarts.
export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
