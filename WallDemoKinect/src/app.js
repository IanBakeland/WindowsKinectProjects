// ─── Data Web wall: entry point ─────────────────────────────────────────────
// Loaded by index.html. Connects the modules, handles the keyboard and runs the main loop:
//   input (hands.js) → collective memory (cards.js) → GPU simulation + draw (scene.js)
//   → cards, sound, 2D overlay, stats → watchdog bookkeeping
import { CFG } from './config.js';
import { THEMES } from './palette.js';
import { CATEGORIES } from './materials.js';
import { nodes, pointsMat, simUniforms, gpuError, COUNT, renderWeb, resizeScene } from './scene.js';
import { hands, kinect, mouse, track, toggleTracking, updateHands } from './hands.js';
import { updateMemory, openCard, updateCards } from './cards.js';
import { clearSwatches } from './swatch.js';
import { sound, toggleSound, updateSound } from './sound.js';
import { drawOverlay, resizeOverlay } from './overlay.js';
import { watchdog, saveAppState, restoreAppState, startWatchdog, frameRendered, simulateCrash } from './watchdog.js';
import { ui, setMsg } from './ui.js';

// for live tuning and tests from the DevTools console, e.g. dataWeb.uniforms.uFlow.value = 1
window.dataWeb = { CFG, uniforms: simUniforms, watchdog, simulateCrash };
if (gpuError) setMsg('GPU simulation failed: ' + gpuError);

ui.soundBtn.addEventListener('click', toggleSound);
ui.camBtn.addEventListener('click', toggleTracking);

// ─── Themes: dark (noir d'ivoire) or light (blanc ivoire) ────────────────────
function applyTheme(name) {
  CFG.theme = name;
  document.body.dataset.theme = name;
  for (const c of CATEGORIES) { c.color = c.colors[name]; c.col.set(c.color); }
  pointsMat.uniforms.uShadow.value.set(THEMES[name].shadow);
  pointsMat.uniforms.uLight.value.set(THEMES[name].light);
  pointsMat.uniforms.uShadowMix.value = THEMES[name].shadowMix;
  pointsMat.uniforms.uBoost.value = THEMES[name].boost;
  clearSwatches();
  hands.forEach((h, i) => { if (h.open) openCard(i, h.node); });
}

// ─── Info panel ─────────────────────────────────────────────────────────────
function kinectStatus() {
  const people = n => `${n} ${n === 1 ? 'person' : 'people'}`, handsN = n => `${n} ${n === 1 ? 'hand' : 'hands'}`;
  if (!CFG.kinect.use) return 'off (K)';
  if (kinect.sim) return `simulator · ${people(track.kinectPeople || 0)} · ${handsN(track.kinectFound || 0)}`;
  if (kinect.error) return 'Kinect runtime missing';
  if (kinect.fresh(performance.now())) return `${people(track.kinectPeople || 0)} · ${handsN(track.kinectFound || 0)} · ${kinect.fps.toFixed(0)} fps`;
  if (kinect.status === 'connected') return kinect.available ? 'connected · nobody in view' : 'bridge ok · no Kinect plugged in';
  if (kinect.status === 'connecting') return 'connecting to the bridge…';
  if (kinect.status === 'no-bridge') return 'no bridge (Windows only)';
  return kinect.status;
}

let lastStats = 0;
function updateStats(now) {
  if (now - lastStats < 300) return;   // text only ~3× per second: DOM text updates are not free
  lastStats = now;
  const remembered = nodes.filter(n => n.mem > 0.05).length;
  ui.stats.textContent =
    `fps          ${watchdog.fps.toFixed(0)}\n` +
    `particles    ${(COUNT / 1000).toFixed(0)}k · ${nodes.length} materials\n` +
    `hands        ${track.on ? track.found + ' tracked' : 'camera off'}${!track.found && mouse.inside ? ' · mouse' : ''}\n` +
    `kinect       ${kinectStatus()}\n` +
    `             ${CFG.kinect.mapping} · grab ${CFG.kinect.grab}\n` +
    `remembered   ${remembered} materials\n` +
    `sound        ${sound.on ? 'on' : 'off'}\n` +
    `watchdog     ${watchdog.status}`;
}

// ─── Keyboard (F / F11 / Esc for fullscreen are handled by main.js) ─────────
window.addEventListener('keydown', e => {
  if (e.key === 'W' && e.shiftKey) {
    simulateCrash('freeze');
    return;
  }
  if (e.key.toLowerCase() === 'k' && e.shiftKey) {
    kinect.simulate(!kinect.sim);
    if (kinect.sim) CFG.kinect.use = true;
    setMsg(kinect.sim ? 'Kinect simulator on: simulated people wave, grab and push.' : 'Kinect simulator off.');
    saveAppState();
    return;
  }
  switch (e.key.toLowerCase()) {
    case 'c': toggleTracking(); break;
    case 'k': CFG.kinect.use = !CFG.kinect.use; setMsg(`Kinect ${CFG.kinect.use ? 'on' : 'off'}.`); saveAppState(); break;
    case 'l':
      CFG.kinect.mapping = CFG.kinect.mapping === 'wall' ? 'personal' : 'wall';
      setMsg(CFG.kinect.mapping === 'wall' ? 'Kinect: your hands appear where you stand.' : 'Kinect: each person steers the whole screen.');
      saveAppState(); break;
    case 'g': {
      const modes = ['both', 'fist', 'push'];
      CFG.kinect.grab = modes[(modes.indexOf(CFG.kinect.grab) + 1) % modes.length];
      setMsg({ both: 'Kinect: grab with a fist or by pushing toward the screen.', fist: 'Kinect: grab with a fist.', push: 'Kinect: grab by pushing toward the screen.' }[CFG.kinect.grab]);
      saveAppState(); break;
    }
    case 'd': CFG.debug = !CFG.debug; break;
    case 'm': CFG.mirror = !CFG.mirror; break;
    case 'h': ui.panel.classList.toggle('hidden'); saveAppState(); break;
    case 'r': nodes.forEach(n => { n.mem = 0; n.opens = 0; }); saveAppState(); break;
    case 's': toggleSound(); break;
    case 't': applyTheme(CFG.theme === 'dark' ? 'light' : 'dark'); saveAppState(); break;
  }
});

function resize() {
  resizeScene();
  resizeOverlay();
}
window.addEventListener('resize', resize);
resize();

// ─── Main loop ──────────────────────────────────────────────────────────────
let last = performance.now(), time = 0;
function frame(now) {
  if (watchdog.simulatedFreeze) return;   // Shift+W: stop the loop so the watchdog has something to catch
  // dt is capped at 1/30 s: after a hitch (window dragged, GC pause) the physics must not take one huge step
  const rawDt = (now - last) / 1000;
  const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(1 / 30, rawDt) : 0.016;
  last = now; time += dt;
  if (!Number.isFinite(time) || time > 1e6) time = 0;   // float precision in the shaders degrades on huge values (~11 days)
  // displayed fps uses the real frame time, not the capped dt (which would never show less than 30)
  watchdog.fps += (1 / Math.max(Number.isFinite(rawDt) && rawDt > 0 ? rawDt : dt, 1e-3) - watchdog.fps) * 0.05;
  updateHands(dt, now);
  updateMemory(dt);
  renderWeb(dt, time);
  updateCards();
  updateSound();
  drawOverlay();
  updateStats(now);
  frameRendered();
  requestAnimationFrame(frame);
}

restoreAppState();
applyTheme(CFG.theme);
startWatchdog();
requestAnimationFrame(frame);
