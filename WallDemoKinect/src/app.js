// ─── Data Web wall: entry point ─────────────────────────────────────────────
// Loaded by index.html. Loads the photos, starts the GPU field and runs the main loop:
//   Kinect bodies (+ mouse) → people.js (wind / gather) → particles.js (GPU) + sound.js → debug overlay → watchdog
import { AMBIENT_SLOT, CFG, MAX_PEOPLE, MOUSE_SLOT, params } from './config.js';
import { loadPhotos } from './photos.js';
import { createPeople } from './people.js';
import { createKinect } from './kinect.js';
import { createSound } from './sound.js';
import { drawOverlay, resizeOverlay } from './overlay.js';
import { watchdog, loadState, startWatchdog, frameRendered, simulateCrash, triggerWatchdogRecovery } from './watchdog.js';

const canvas = document.getElementById('gl');
const ui = { panel: document.getElementById('panel'), stats: document.getElementById('stats'), msg: document.getElementById('msg') };
const setMsg = s => { ui.msg.textContent = s; };

const kinect = createKinect(params);
const people = createPeople(CFG);
let sound = null;   // null until sound.json is loaded, or if it could not be

// A watchdog restart continues where the old window stopped: same moment in the flow, same debug view.
const saved = loadState();
let time = saved.time || 0;
CFG.debug = !!saved.debug;
if (saved.panelHidden) ui.panel.classList.add('hidden');
if (saved.sim && !kinect.sim && params.get('kinect') !== 'off') kinect.simulate(true);
startWatchdog({ getState: () => ({ time, debug: CFG.debug, panelHidden: ui.panel.classList.contains('hidden'), sim: kinect.sim }) });

// ─── Mouse: drag on the wall to test without a Kinect (moving = wind, holding still = gather) ─
// Only while the button is down, so a cursor left on the wall screen never gathers material.
const mouse = { down: false, u: 0.5 };
canvas.addEventListener('pointerdown', e => { mouse.down = true; mouse.u = e.clientX / innerWidth; });
canvas.addEventListener('pointermove', e => { mouse.u = e.clientX / innerWidth; });
addEventListener('pointerup', () => { mouse.down = false; });
canvas.addEventListener('pointerleave', () => { mouse.down = false; });

// ─── Keyboard (F / F11 / Esc for fullscreen are handled by main.js) ─────────
addEventListener('keydown', e => {
  // a browser only allows audio after a click or key press (Electron at once): any key starts it, S mutes
  if (sound) {
    if (e.key.toLowerCase() === 's' && sound.state !== 'off') sound.toggle();
    sound.start();
  }
  if (e.key === 'W' && e.shiftKey) { setMsg('Simulating a frozen page: the watchdog will restart it…'); simulateCrash(); return; }
  if (e.key === 'K' && e.shiftKey) {
    kinect.simulate(!kinect.sim);
    setMsg(kinect.sim ? 'Kinect simulator on: people walk past and stop.' : 'Kinect simulator off.');
    return;
  }
  if (e.key.toLowerCase() === 'd') CFG.debug = !CFG.debug;
  if (e.key.toLowerCase() === 'h') ui.panel.classList.toggle('hidden');
});

init().catch(err => {
  console.error(err);
  setMsg(`Could not start: ${err.message}`);
  // Most likely the GPU (driver reset): let main.js restart it, after 2 GPU failures with fewer particles.
  // A WebGPU start that fails gets a different reason, so main.js restarts on WebGL2 instead.
  const reason = backend === 'webgpu' ? 'webgpu-init-failed' : 'gpu-init-failed';
  setTimeout(() => triggerWatchdogRecovery(`${reason}:${err.message}`), 3000);
});

// WebGPU when the GPU really has it, otherwise the WebGL2 version of the same field. Older GPUs (an Intel
// HD 4000 has no Direct3D 12 or Vulkan driver) get no WebGPU adapter, or only Chromium's CPU fallback,
// which is far too slow. ?gl=webgl (main.js: --webgl) forces WebGL2, to test that path anywhere.
let backend = null;
async function pickBackend() {
  if (params.get('gl') === 'webgl' || !navigator.gpu) return 'webgl';
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return 'webgl';
    return adapter.isFallbackAdapter || (adapter.info && adapter.info.isFallbackAdapter) ? 'webgl' : 'webgpu';
  } catch (_) { return 'webgl'; }
}

async function init() {
  setMsg('Loading photos…');
  backend = await pickBackend();
  // import only the chosen one: each loads its own three.js build. The WebGL2 field gets plain photo pixels;
  // the WebGPU field loads its photos, cut-outs and depth maps itself.
  const [photos, { createParticles }, loadedSound] = await Promise.all([
    backend === 'webgl' ? loadPhotos(CFG.photoSize) : null,
    import(backend === 'webgpu' ? './particles.js' : './particles-webgl.js'),
    // the wall runs without sound rather than not at all
    createSound().catch(err => { console.error('No sound:', err); return null; }),
  ]);
  sound = loadedSound;
  const field = await createParticles({
    canvas, photos,
    // the GPU was reset (driver update, sleep, crash): the device is gone, so start a fresh window
    onDeviceLost: info => triggerWatchdogRecovery(`webgpu-device-lost:${info && info.message}`),
  });
  setMsg('');
  window.dataWeb = { CFG, people, kinect, field, sound, simulateCrash };   // live tuning in the DevTools console
  if (sound) {
    sound.start();
    addEventListener('pointerdown', () => sound.start());
  }

  const resize = () => { field.resize(); resizeOverlay(); };
  addEventListener('resize', resize);
  resize();

  // Samples handed to people.js, reused every frame: no allocation in the render loop.
  const pool = Array.from({ length: MAX_PEOPLE }, () => ({ slot: 0, t: 0, x: 0, z: 0 }));
  const samples = [];
  let last = performance.now(), lastStats = 0, statFrames = 0;

  field.renderer.setAnimationLoop(() => {
    if (watchdog.simulatedFreeze) return;   // Shift+W: stop drawing so the watchdog has something to catch
    const now = performance.now();
    // Capped: after a hitch, one huge step would make the fades jump. The shader clamps its spring step further.
    const rawDt = (now - last) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    last = now;
    time = (time + dt * CFG.field.flowSpeed) % 10000;   // loops like TouchDesigner's speed_time; floats stay precise

    samples.length = 0;
    if (kinect.fresh(now)) {
      for (const b of kinect.bodies) {
        if (b.slot >= MOUSE_SLOT) continue;
        const s = pool[samples.length];
        // Kinect camera space: x grows to the sensor's left = the right of someone facing the wall
        s.slot = b.slot; s.t = kinect.t; s.x = (CFG.kinect.mirror ? -1 : 1) * b.p[0]; s.z = b.p[2];
        samples.push(s);
      }
    }
    if (mouse.down) {
      const s = pool[samples.length];
      s.slot = MOUSE_SLOT; s.t = now / 1000; s.x = (mouse.u - 0.5) * CFG.kinect.width; s.z = 2;
      samples.push(s);
    }
    people.update(dt, samples, field.wall.x);

    field.render(dt, time, people.slots);
    if (sound) sound.update(dt, people.slots, field.wall);
    drawOverlay(field, people, kinect);
    statFrames++;
    // frames counted over the interval: an average of 1/dt would overstate it when frame times vary
    if (now - lastStats > 500) { watchdog.fps = statFrames * 1000 / (now - lastStats); statFrames = 0; lastStats = now; updateStats(field); }
    frameRendered(field.count);
  });
}

// ─── Info panel ─────────────────────────────────────────────────────────────
function kinectStatus() {
  if (kinect.sim) return 'simulator';
  if (kinect.error) return 'Kinect runtime missing';
  if (kinect.fresh(performance.now())) return `${kinect.fps.toFixed(0)} fps`;
  if (kinect.status === 'connected') return kinect.available ? 'connected · nobody in view' : 'bridge ok · no Kinect plugged in';
  if (kinect.status === 'connecting') return 'connecting to the bridge…';
  if (kinect.status === 'no-bridge') return 'no bridge (Windows only)';
  return kinect.status;
}

function updateStats(field) {
  const seen = people.slots.filter((s, i) => s.seen && i !== AMBIENT_SLOT);
  const walking = seen.filter(s => s.wind > 0.5).length, standing = seen.filter(s => s.gather > 0).length;
  ui.stats.textContent =
    `fps        ${watchdog.fps.toFixed(0)}\n` +
    `particles  ${(field.count / 1000).toFixed(0)}k · ${field.backend}\n` +
    `kinect     ${kinectStatus()}\n` +
    `people     ${seen.length} · ${walking} walking · ${standing} standing\n` +
    `sound      ${!sound ? 'none (see console)' : sound.state === 'off' ? 'click or press a key' : sound.state}\n` +
    `watchdog   ${watchdog.status}`;
}
