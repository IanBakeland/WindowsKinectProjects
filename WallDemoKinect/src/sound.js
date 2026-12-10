// ─── Sound: a drone for the room, and a voice per person that follows them ──
// The synthesis of the Data Web sound tool (data-web-sound-tool/index.html, from the first prototype); its exported
// preset is ../sound.json, so a new sound is a new export from the tool. Web Audio only, no sound files.
//   drone  a breathing chord whose voices drift slowly around the room; it opens up (brighter) the more people
//          walk and stand in front of the wall (the tool's "collective memory")
//   air    per person: soft noise placed where they are on the wall, swelling and rising while they walk, so a
//          passer-by is heard moving from left to right or back (stereo speakers or headphones)
//   tone   per person: a quiet note for the part of the wall they are at (the scale runs from left to right, so
//          walking past glides through it), louder while they stand and their material forms
//   bell   when a material starts to form (also the ambient visitor's), from where it forms
// The listener stands in front of the middle of the wall; the wall's width maps to ±3 m, as in the tool.
import { AMBIENT_SLOT, MAX_PEOPLE } from './config.js';

const Z = -2.2;        // m: the wall in front of the listener
const SPAN = 3;        // m: the wall's half width as heard
const TOOL_WALL = 13;  // the tool's pad is a 13-unit wide wall: distances are scaled to it, so its values sound the same
// The tool's air answers a hand's speed (in its units per second). A walker is slow next to a flicking hand, so a
// walker (people.js wind, 0..1) counts as a hand moving this fast: walking past is heard as clearly as stirring.
const WALK_SPEED = 6;
// The tool balanced one hand against the drone. A passer-by must stand out of it to be followed by ear (measured:
// with the tool's levels a walker sat ~15 dB under the drone): their air gets this gain, their sound also goes
// straight to the master (in the reverb alone it loses where it comes from), and the drone dips while someone
// walks, as a room quietens when something passes. Together a walker is ~8 dB above the room, ~7 dB louder on
// their side. The tone keeps the tool's level: it is meant to be quiet.
const AIR_GAIN = 4;
const DUCK = 0.5;      // drone level while someone walks (1 = no dip)
// HRTF (as in the tool) gives the drifting drone its room, but for a person it hardly pans: at the air's low
// pitches (350–900 Hz) HRTF moves sound mostly by timing, which speakers in a room lose. Equal-power panning moves
// it by level, so a passer-by is clearly heard going from one side to the other on any speakers or headphones.
const PERSON_PANNING = 'equalpower';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// 'D2 A2 F#3 Bb3 110' → frequencies in Hz, or null if anything is not a valid note (as in the tool)
export function parseNotes(text) {
  const parts = String(text ?? '').trim().split(/[\s,]+/);
  if (!parts[0] || parts.length > 12) return null;
  const out = [];
  for (const s of parts) {
    const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(s);
    const f = m
      ? 440 * 2 ** ((NOTE[m[1].toUpperCase()] + (m[2] === '#') - (m[2] === 'b') + (+m[3] + 1) * 12 - 69) / 12)
      : Number(s);
    if (!(f >= 20 && f <= 8000)) return null;
    out.push(f);
  }
  return out;
}

const makePanner = (ctx, model = 'HRTF') => new PannerNode(ctx, { panningModel: model, distanceModel: 'inverse', refDistance: 1, rolloffFactor: 0.8 });
function setPos(pan, x, y, z, t) {
  pan.positionX.setTargetAtTime(x, t, 0.12); pan.positionY.setTargetAtTime(y, t, 0.12); pan.positionZ.setTargetAtTime(z, t, 0.12);
}

// Loads ../sound.json. Nothing plays until start(): browsers only allow audio after a click or key press (Electron
// allows it at once, see main.js).
export async function createSound() {
  const res = await fetch(new URL('../sound.json', import.meta.url));
  if (!res.ok) throw new Error(`could not load sound.json (${res.status})`);
  const p = await res.json();
  const chord = parseNotes(p.padNotes), scale = parseNotes(p.scaleNotes);
  if (!chord || !scale) throw new Error('sound.json: padNotes or scaleNotes are not valid notes');

  let ctx = null, g = null, on = true;
  const prevGather = new Float32Array(MAX_PEOPLE);

  function build() {
    ctx = new AudioContext();
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    const master = new GainNode(ctx, { gain: 0 });
    master.connect(comp);

    // long, soft reverb from a generated impulse response (decaying white noise)
    const len = Math.round(ctx.sampleRate * p.reverbTime), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, p.reverbDecay);
    }
    const bus = ctx.createGain();
    bus.connect(new GainNode(ctx, { gain: p.dry })).connect(master);
    bus.connect(new ConvolverNode(ctx, { buffer: ir })).connect(new GainNode(ctx, { gain: p.wet })).connect(master);

    // drone: breathing voices that slowly drift around the room
    const padFilter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: p.filterFreq, Q: p.filterQ });
    const droneGain = new GainNode(ctx);
    padFilter.connect(droneGain).connect(bus);
    const sweep = new OscillatorNode(ctx, { frequency: 1 / p.sweepTime });
    sweep.connect(new GainNode(ctx, { gain: p.sweepDepth })).connect(padFilter.frequency);
    sweep.start();
    const bMin = Math.min(p.breathMin, p.breathMax), bMax = Math.max(p.breathMin, p.breathMax);
    const pads = chord.map((f, i) => {
      const gain = new GainNode(ctx, { gain: p.padLevel }), pan = makePanner(ctx);
      gain.connect(pan).connect(padFilter);
      for (const [type, detune, level] of [[p.padWave1, p.padDetune1, 1], [p.padWave2, p.padDetune2, p.padMix2]]) {
        const o = new OscillatorNode(ctx, { type, frequency: f, detune });
        o.connect(new GainNode(ctx, { gain: level })).connect(gain);
        o.start();
      }
      const breath = new OscillatorNode(ctx, { frequency: 1 / (bMin + Math.random() * (bMax - bMin)) });
      breath.connect(new GainNode(ctx, { gain: p.breathDepth })).connect(gain.gain);
      breath.start();
      return { pan, angle: Math.random() * Math.PI * 2, speed: (0.03 + Math.random() * 0.05) * (i % 2 ? 1 : -1) * p.driftSpeed,
        r: p.driftRadius * (1 + Math.random()), y: (Math.random() - 0.5) * 1.5 };
    });

    // soft pink noise (Paul Kellet's filter) for the air
    const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), nd = noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < nd.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      nd[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12;
    }
    // one voice per person slot: air + tone, both silent until someone is there
    const voices = Array.from({ length: MAX_PEOPLE }, () => {
      const pan = makePanner(ctx, PERSON_PANNING);
      pan.connect(bus);
      pan.connect(master);
      const src = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: p.airPitch, Q: p.airQ });
      const air = new GainNode(ctx, { gain: 0 });
      src.connect(bp).connect(air).connect(pan);
      src.start(0, Math.random() * 3);   // every voice at another spot in the loop, so they never sound in unison
      const tone = new OscillatorNode(ctx, { type: p.toneWave, frequency: scale[0] });
      const toneGain = new GainNode(ctx, { gain: 0 });
      tone.connect(toneGain).connect(pan);
      tone.start();
      return { pan, bp, air, tone, toneGain };
    });
    return { master, bus, padFilter, droneGain, pads, voices };
  }

  // a soft bell with two overtones, placed at (x, y) as heard
  function bell(f, x, y) {
    const t = ctx.currentTime, pan = makePanner(ctx, PERSON_PANNING);
    pan.positionX.value = x; pan.positionY.value = y; pan.positionZ.value = Z;
    pan.connect(g.bus);
    [[1, 1], [2.01, 0.375], [3.0, 0.15]].forEach(([m, a], k) => {
      const o = new OscillatorNode(ctx, { type: p.bellWave, frequency: f * m }), gain = new GainNode(ctx, { gain: 0 });
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(a * p.bellLevel, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + p.bellLength - k);
      o.connect(gain).connect(pan);
      o.start(t); o.stop(t + p.bellLength + 0.5);
    });
  }

  const fade = () => g.master.gain.setTargetAtTime(on ? p.volume : 0, ctx.currentTime, on ? 1.2 : 0.4);

  return {
    // 'off' (not started yet: waiting for a click), 'on' or 'muted'
    get state() { return !ctx || ctx.state !== 'running' ? 'off' : on ? 'on' : 'muted'; },
    start() {
      if (!ctx) { g = build(); fade(); }
      ctx.resume();
    },
    toggle() { on = !on; if (ctx) fade(); },

    // Every frame. people = people.js slots, wall = visible wall {x, y} (m).
    update(dt, people, wall) {
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      for (const d of g.pads) {
        d.angle += d.speed * dt;
        setPos(d.pan, Math.cos(d.angle) * d.r, d.y, Math.sin(d.angle) * d.r, t);
      }
      let activity = 0, walking = 0;
      for (let k = 0; k < MAX_PEOPLE; k++) {
        const s = people[k], v = g.voices[k];
        // the ambient visitor is not there: it only rings the bell of its material
        const heard = s.seen && k !== AMBIENT_SLOT;
        const x = s.x / (wall.x / 2) * SPAN, y = s.y / (wall.y / 2) * 1.2;
        const col = clamp(Math.floor((s.x / wall.x + 0.5) * scale.length), 0, scale.length - 1);
        if (s.gather > 0 && prevGather[k] === 0) bell(scale[col] * 2 ** p.bellOctave, x, y);
        prevGather[k] = s.gather;
        activity += Math.max(s.gather, s.wind);
        if (heard) walking = Math.max(walking, s.wind);

        if (heard) setPos(v.pan, x, y, Z, t);
        const speed = s.wind * WALK_SPEED;
        v.air.gain.setTargetAtTime(heard ? (p.airLevel + Math.min(0.25, speed * p.airSwell)) * AIR_GAIN : 0, t, 0.25);
        v.bp.frequency.setTargetAtTime(p.airPitch + Math.min(2600, speed * p.airSweep), t, 0.2);
        v.tone.frequency.setTargetAtTime(scale[col], t, p.toneGlide);
        // nearer the middle of a note's part of the wall = louder, as near a material in the tool
        const off = Math.abs(s.x - ((col + 0.5) / scale.length - 0.5) * wall.x) * TOOL_WALL / wall.x;
        const level = p.toneLevel + p.toneNear * (1 - clamp(off / 2, 0, 1)) + p.tonePinch * s.gather;
        v.toneGain.gain.setTargetAtTime(heard ? level : 0, t, 0.4);
      }
      g.droneGain.gain.setTargetAtTime(1 - (1 - DUCK) * walking, t, 0.8);
      g.padFilter.frequency.setTargetAtTime(p.filterFreq + Math.min(1, activity / 2) * p.memoryBright, t, 2);
    },
  };
}
