// ─── In-page watchdog (layer 1 of the never-a-blank-screen system) ──────────
// A 24/7 GPU installation will eventually hit a driver reset, a stalled render loop or a slow leak.
// This module notices that from inside the page and asks main.js for a "seamless restart": a fresh window
// is prepared in the background and only swapped in once it has drawn (see main.js, layers 2 and 3).
//   - the WebGPU device is lost, or the field could not start (app.js calls triggerWatchdogRecovery)
//   - the render loop has not drawn a frame for 3.5 s
//   - under 3 fps for 8 seconds in a row
//   - JS heap above 88 % of its limit (restart before it crashes)
// Every second it also saves a little state to localStorage, so the new window continues where the old
// one stopped, and sends a heartbeat to main.js. If the page freezes completely, the heartbeats stop and
// main.js restarts it from outside.
import { params } from './config.js';

// v2: the v1 state (collective memory per material, themes, hand settings) belonged to the old
// material web, which is gone, so there is nothing to migrate: v1 is simply removed.
const STORAGE_KEY = 'aaw_wall_state_v2';
const restartCount = +params.get('restarts') || 0;
export const watchdog = {
  lastFrameTime: performance.now(),
  frameCount: 0,
  fps: 60,                 // frames per second over the last 0.5 s, updated by the main loop
  firstFrameSent: false,
  lowFpsSeconds: 0,
  restarting: false,
  simulatedFreeze: false,
  status: restartCount > 0 ? `active (${restartCount}× recovered)` : 'active',
};
const electron = window.electronWatchdog;   // undefined in a plain browser
let getState = () => ({});

// Every field is validated by the caller: the stored JSON may be corrupted.
export function loadState() {
  try {
    localStorage.removeItem('aaw_wall_watchdog_state_v1');
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      time: Number.isFinite(s.time) ? s.time : 0,
      debug: s.debug === true, panelHidden: s.panelHidden === true, sim: s.sim === true,
    };
  } catch (_) { return {}; }
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(getState())); }
  catch (_) {}   // storage full or disabled: the wall keeps running, it just forgets
}

export function triggerWatchdogRecovery(reason) {
  if (watchdog.restarting) return;
  watchdog.restarting = true;
  watchdog.status = `recovering (${reason})…`;
  saveState();
  if (electron) {
    electron.log('warn', `Triggering recovery: ${reason}`);
    electron.requestRestart(reason);
  } else {
    // plain browser (no Electron): a reload is the best we can do
    const next = new URL(location.href);
    next.searchParams.set('restarts', String(restartCount + 1));
    location.replace(next.href);
  }
}

// Called by the main loop after every drawn frame.
export function frameRendered(particles) {
  watchdog.lastFrameTime = performance.now();
  watchdog.frameCount += 1;
  // Frame 2, not 1: the first frame also compiles the shaders, the second proves the GPU really draws.
  // main.js only shows a replacement window after this signal, so the swap never shows an empty canvas.
  if (!watchdog.firstFrameSent && watchdog.frameCount >= 2) {
    watchdog.firstFrameSent = true;
    if (electron) electron.notifyFirstFrame({ particles, restarts: restartCount });
  }
}

export function startWatchdog(options) {
  getState = options.getState;

  // Uncaught errors: logged to main.js; only a restart when the render loop also stopped
  addEventListener('error', e => {
    if (electron) electron.log('error', `Uncaught error: ${e.message}`);
    if (watchdog.firstFrameSent && performance.now() - watchdog.lastFrameTime > 1500) {
      triggerWatchdogRecovery(`runtime-error:${e.message || 'unknown'}`);
    }
  });
  addEventListener('unhandledrejection', e => {
    if (electron) electron.log('error', `Unhandled rejection: ${String(e.reason)}`);
  });

  // Once per second: save state, check the loop, the frame rate and memory, send a heartbeat.
  // A timer, not requestAnimationFrame, because it must keep running when the render loop has stopped.
  const lastCheck = { frames: 0, time: performance.now() };
  setInterval(() => {
    if (watchdog.restarting) return;
    saveState();
    // Until the first frame the page is still loading photos and compiling shaders: main.js's startup
    // timeout covers that phase, so the checks below would only misfire.
    if (!watchdog.firstFrameSent) return;

    const now = performance.now(), frameAgeMs = now - watchdog.lastFrameTime;
    if (frameAgeMs > 3500) { triggerWatchdogRecovery(`render-loop-stalled-${Math.round(frameAgeMs)}ms`); return; }

    // Frames actually drawn since the last check (the smoothed fps reacts too slowly at 2 fps).
    const fpsLastSecond = (watchdog.frameCount - lastCheck.frames) * 1000 / Math.max(1, now - lastCheck.time);
    lastCheck.frames = watchdog.frameCount; lastCheck.time = now;
    watchdog.lowFpsSeconds = fpsLastSecond < 3 ? watchdog.lowFpsSeconds + 1 : 0;
    if (watchdog.lowFpsSeconds >= 8) { triggerWatchdogRecovery('sustained-low-fps'); return; }

    // performance.memory is Chromium-only (fine in Electron); skipped elsewhere
    const mem = performance.memory;
    if (mem && mem.jsHeapSizeLimit > 0 && mem.usedJSHeapSize / mem.jsHeapSizeLimit > 0.88) {
      triggerWatchdogRecovery('preventive-heap-limit');
      return;
    }

    if (electron) electron.sendHeartbeat({ fps: Math.round(watchdog.fps), frameCount: watchdog.frameCount, restarts: restartCount });
  }, 1000);
}

// Test helper (Shift+W, or dataWeb.simulateCrash() in the console): freeze the loop, the watchdog catches it.
export function simulateCrash() {
  watchdog.simulatedFreeze = true;
}
