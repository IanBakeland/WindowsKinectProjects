// ─── Sound: calm, spatial ambience that follows the hands ───────────────────
// Everything is generated live with Web Audio, no sound files. Off by default (S or the button); browsers
// only allow audio after a user gesture, and an exhibition hall may not want sound at all.
//   - a drone of an open D chord, its voices slowly drifting around the listener (HRTF 3D panning)
//   - per hand: filtered noise ("air") that swells when you stir, and a soft tone for the nearest material
//   - a bell when a material opens, placed where the material is
// D major pentatonic: each category has its own note, so moving through the web is audible, and any
// combination of notes sounds consonant.
import { CFG } from './config.js';
import { nodes, view } from './scene.js';
import { hands } from './hands.js';
import { ui } from './ui.js';
import { clamp } from './util.js';

const SCALE = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25];
const PAD = [73.42, 110.0, 146.83, 185.0, 220.0, 329.63];   // open D chord for the drone
export const sound = { ctx: null, on: false, master: null, bus: null, padFilter: null, pads: [], voices: [] };

const makePanner = ctx => new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1, rolloffFactor: 0.8 });
function setPos(p, [x, y, z], t, immediate = false) {
  if (!p.positionX) { p.setPosition(x, y, z); return; }
  for (const [param, v] of [[p.positionX, x], [p.positionY, y], [p.positionZ, z]]) {
    if (immediate) param.value = v; else param.setTargetAtTime(v, t, 0.12);
  }
}
// world position → metres around the listener (who faces the screen)
const toAudio = v => [v.x / view.halfW * 3, v.y / view.halfH * 1.2, -2.2 + v.z * 0.6];

function initSound() {
  const ctx = new AudioContext();
  sound.ctx = ctx;
  const comp = ctx.createDynamicsCompressor();
  comp.connect(ctx.destination);
  const master = new GainNode(ctx, { gain: 0 });
  master.connect(comp);

  // long, soft reverb from a generated impulse response
  const len = ctx.sampleRate * 6, ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.5);
  }
  const bus = ctx.createGain();
  bus.connect(new GainNode(ctx, { gain: 0.45 })).connect(master);
  bus.connect(new ConvolverNode(ctx, { buffer: ir })).connect(new GainNode(ctx, { gain: 0.7 })).connect(master);
  sound.master = master; sound.bus = bus;

  // drone: breathing voices that slowly drift around the room
  const padFilter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 650, Q: 0.4 });
  padFilter.connect(bus);
  sound.padFilter = padFilter;
  const filterLfo = new OscillatorNode(ctx, { frequency: 1 / 40 });
  filterLfo.connect(new GainNode(ctx, { gain: 180 })).connect(padFilter.frequency);
  filterLfo.start();
  PAD.forEach((f, i) => {
    const g = new GainNode(ctx, { gain: 0.05 }), pan = makePanner(ctx);
    g.connect(pan).connect(padFilter);
    for (const [type, detune, level] of [['sine', -4, 1], ['triangle', 5, 0.35]]) {
      const o = new OscillatorNode(ctx, { type, frequency: f, detune });
      o.connect(new GainNode(ctx, { gain: level })).connect(g);
      o.start();
    }
    const lfo = new OscillatorNode(ctx, { frequency: 1 / (12 + Math.random() * 16) });
    lfo.connect(new GainNode(ctx, { gain: 0.035 })).connect(g.gain);
    lfo.start();
    sound.pads.push({ pan, angle: Math.random() * Math.PI * 2, speed: (0.03 + Math.random() * 0.05) * (i % 2 ? 1 : -1),
      r: 2 + Math.random() * 2, y: (Math.random() - 0.5) * 1.5 });
  });

  // soft pink noise for the swarm's "air"
  const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), nd = nb.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < nd.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    nd[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12;
  }
  // one voice per hand: air that swells when you stir, plus a quiet tone for the nearest material
  sound.voices = hands.map(() => {
    const pan = makePanner(ctx);
    pan.connect(bus);
    const noise = new AudioBufferSourceNode(ctx, { buffer: nb, loop: true });
    const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 500, Q: 0.8 });
    const air = new GainNode(ctx, { gain: 0 });
    noise.connect(bp).connect(air).connect(pan);
    noise.start(0, Math.random() * 3);
    const tone = new OscillatorNode(ctx, { type: 'sine', frequency: SCALE[0] });
    const toneGain = new GainNode(ctx, { gain: 0 });
    tone.connect(toneGain).connect(pan);
    tone.start();
    return { pan, bp, air, tone, toneGain };
  });
}

export async function toggleSound() {
  if (!sound.ctx) initSound();
  const ctx = sound.ctx, t = ctx.currentTime;
  sound.on = !sound.on;
  sound.master.gain.cancelScheduledValues(t);
  if (sound.on) { await ctx.resume(); sound.master.gain.setTargetAtTime(CFG.volume, ctx.currentTime, 1.2); }
  else sound.master.gain.setTargetAtTime(0, t, 0.4);
  ui.soundBtn.textContent = sound.on ? 'Sound off' : 'Sound on';
}

export function updateSound() {
  if (!sound.on) return;
  const t = sound.ctx.currentTime;
  for (const p of sound.pads) {
    p.angle += p.speed / 60;
    setPos(p.pan, [Math.cos(p.angle) * p.r, p.y, Math.sin(p.angle) * p.r], t);
  }
  // the more the web remembers, the warmer and more open the drone
  const avgMem = nodes.reduce((a, n) => a + n.mem, 0) / nodes.length;
  sound.padFilter.frequency.setTargetAtTime(600 + avgMem * 900, t, 2);
  hands.forEach((h, i) => {
    const v = sound.voices[i], speed = h.vel.length();
    if (h.active) setPos(v.pan, toAudio(h.pos), t);
    v.air.gain.setTargetAtTime(h.active ? 0.02 + Math.min(0.25, speed * 0.04) : 0, t, 0.25);
    v.bp.frequency.setTargetAtTime(350 + Math.min(2600, speed * 260), t, 0.2);
    let best = nodes[0], bd = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(h.pos.x - n.pos.x, h.pos.y - n.pos.y);
      if (d < bd) { bd = d; best = n; }
    }
    v.tone.frequency.setTargetAtTime(SCALE[best.cat], t, 0.6);
    v.toneGain.gain.setTargetAtTime(h.active ? 0.01 + 0.025 * (1 - clamp(bd / 2, 0, 1)) + 0.015 * h.pinch : 0, t, 0.4);
  });
}

// soft bell when a material opens, placed where the material is
export function chime(n) {
  if (!sound.on) return;
  const ctx = sound.ctx, t = ctx.currentTime, f = SCALE[n.cat] * 2;
  const pan = makePanner(ctx);
  setPos(pan, toAudio(n.pos), t, true);
  pan.connect(sound.bus);
  [[1, 0.08], [2.01, 0.03], [3.0, 0.012]].forEach(([m, a], k) => {
    const o = new OscillatorNode(ctx, { frequency: f * m }), g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5 - k);
    o.connect(g).connect(pan);
    o.start(t); o.stop(t + 4);
  });
}
