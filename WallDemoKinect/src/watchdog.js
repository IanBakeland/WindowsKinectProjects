// ─── In-page watchdog (layer 1 of the never-a-blank-screen system) ──────────
// A 24/7 WebGL installation will eventually hit a GPU driver reset, a stalled render loop or a slow leak.
// This module notices that from inside the page and asks main.js for a "seamless restart": a fresh window
// is prepared in the background and only swapped in once it has drawn (see main.js, layers 2 and 3).
//   - WebGL context lost / could not be created, or the GPU simulation failed to start
//   - the render loop has not drawn a frame for 3.5 s
//   - under 3 fps for 8 seconds in a row
//   - JS heap above 88 % of its limit (restart before it crashes)
// Every second it also saves the visitor-facing state to localStorage, so the new window continues where the
// old one stopped (collective memory, theme, Kinect settings), and sends a heartbeat to main.js. If the
// page freezes completely, the heartbeats stop and main.js restarts it from outside.
import { CFG, params } from './config.js';
import { canvas, renderer, nodes, pointsMat, gpuError, COUNT } from './scene.js';
import { track, kinect, toggleTracking } from './hands.js';
import { ui, setMsg } from './ui.js';
import { clamp } from './util.js';

const STORAGE_KEY = 'aaw_wall_watchdog_state_v1';
const restartCount = +params.get('restarts') || 0;
export const watchdog = {
  lastFrameTime: performance.now(),
  frameCount: 0,
  fps: 60,                 // smoothed, updated by the main loop
  firstFrameSent: false,
  lowFpsSeconds: 0,
  restarting: false,
  simulatedFreeze: false,
  status: restartCount > 0 ? `active (${restartCount}× recovered)` : 'active',
};

export function saveAppState() {
  try {
    const state = {
      ts: Date.now(),
      theme: CFG.theme,
      mirror: CFG.mirror,
      panelHidden: ui.panel.classList.contains('hidden'),
      debug: CFG.debug,
      trackOn: track.on,
      kinect: { use: CFG.kinect.use, mapping: CFG.kinect.mapping, grab: CFG.kinect.grab, sim: kinect.sim },
      nodes: nodes.map(n => ({ mem: +n.mem.toFixed(4), opens: n.opens })),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) {}   // storage full or disabled: the wall keeps running, it just forgets
}

// Every field is validated before use: the stored JSON may come from an older version or be corrupted.
export function restoreAppState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const state = JSON.parse(raw);
    if (state.theme === 'dark' || state.theme === 'light') CFG.theme = state.theme;
    if (typeof state.mirror === 'boolean') CFG.mirror = state.mirror;
    if (state.panelHidden) ui.panel.classList.add('hidden');
    if (typeof state.debug === 'boolean') CFG.debug = state.debug;
    if (state.kinect) {   // the Kinect settings survive a watchdog restart
      if (typeof state.kinect.use === 'boolean' && params.get('kinect') !== 'off') CFG.kinect.use = state.kinect.use;
      if (state.kinect.mapping === 'wall' || state.kinect.mapping === 'personal') CFG.kinect.mapping = state.kinect.mapping;
      if (['both', 'fist', 'push'].includes(state.kinect.grab)) CFG.kinect.grab = state.kinect.grab;
      if (state.kinect.sim && !kinect.sim && params.get('kinect') !== 'off') kinect.simulate(true);
    }
    // memory is stored per material index, so it only applies when the material list is unchanged
    if (Array.isArray(state.nodes) && state.nodes.length === nodes.length) {
      state.nodes.forEach((saved, i) => {
        if (typeof saved.mem === 'number') nodes[i].mem = clamp(saved.mem, 0, 1);
        if (typeof saved.opens === 'number') nodes[i].opens = saved.opens;
      });
      pointsMat.uniforms.uMem.value = nodes.map(n => n.mem);
    }
    if (state.trackOn && !track.on) {
      setTimeout(() => { if (!track.on) toggleTracking(); }, 400);
    }
  } catch (_) {}
}

function triggerWatchdogRecovery(reason) {
  if (watchdog.restarting) return;
  watchdog.restarting = true;
  watchdog.status = `recovering (${reason})…`;
  saveAppState();
  if (window.electronWatchdog) {
    window.electronWatchdog.log('warn', `Triggering recovery: ${reason}`);
    window.electronWatchdog.requestRestart(reason);
  } else {
    // plain browser (no Electron): a reload is the best we can do
    const nextUrl = new URL(location.href);
    nextUrl.searchParams.set('restarts', String(restartCount + 1));
    nextUrl.searchParams.set('theme', CFG.theme);
    location.replace(nextUrl.href);
  }
}

// Called by the main loop after every drawn frame.
export function frameRendered() {
  watchdog.lastFrameTime = performance.now();
  watchdog.frameCount += 1;
  // Frame 2, not 1: the first frame also compiles the shaders, the second proves the GPU really draws.
  // main.js only shows a replacement window after this signal, so the swap never shows an empty canvas.
  if (!watchdog.firstFrameSent && watchdog.frameCount >= 2) {
    watchdog.firstFrameSent = true;
    if (window.electronWatchdog) {
      window.electronWatchdog.notifyFirstFrame({ theme: CFG.theme, particles: COUNT, restarts: restartCount });
    }
  }
}

export function startWatchdog() {
  // 1. WebGL context loss and GPU errors
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    triggerWatchdogRecovery('webgl-context-lost');
  });
  canvas.addEventListener('webglcontextcreationerror', () => {
    triggerWatchdogRecovery('webgl-context-creation-error');
  });
  if (gpuError) {
    setTimeout(() => triggerWatchdogRecovery('gpu-computation-init-error'), 500);
  }

  // 2. Uncaught errors: logged to main.js; only a restart when the render loop also stopped
  window.addEventListener('error', e => {
    if (window.electronWatchdog) {
      window.electronWatchdog.log('error', `Uncaught error: ${e.message}`);
    }
    if (performance.now() - watchdog.lastFrameTime > 1500) {
      triggerWatchdogRecovery(`runtime-error:${e.message || 'unknown'}`);
    }
  });
  window.addEventListener('unhandledrejection', e => {
    if (window.electronWatchdog) {
      window.electronWatchdog.log('error', `Unhandled rejection: ${String(e.reason)}`);
    }
  });

  // 3. Once per second: save state, check the loop, the context, the frame rate and memory, send a heartbeat.
  // A timer, not requestAnimationFrame, because it must keep running when the render loop has stopped.
  const lastCheck = { frames: watchdog.frameCount, time: performance.now() };
  setInterval(() => {
    if (watchdog.restarting) return;
    const frameAgeMs = performance.now() - watchdog.lastFrameTime;

    saveAppState();

    const gl = renderer.getContext();
    if (!gl || gl.isContextLost()) {
      triggerWatchdogRecovery('gl-context-lost-check');
      return;
    }

    if (frameAgeMs > 3500) {
      triggerWatchdogRecovery(`render-loop-stalled-${Math.round(frameAgeMs)}ms`);
      return;
    }

    // Frames actually drawn since the last check. Not the smoothed watchdog.fps: that follows the frame
    // rate per frame, so at 2 fps it needs tens of seconds to come down.
    const now = performance.now();
    const fpsLastSecond = (watchdog.frameCount - lastCheck.frames) * 1000 / Math.max(1, now - lastCheck.time);
    lastCheck.frames = watchdog.frameCount; lastCheck.time = now;
    if (fpsLastSecond < 3) {
      watchdog.lowFpsSeconds += 1;
      if (watchdog.lowFpsSeconds >= 8) {
        triggerWatchdogRecovery('sustained-low-fps');
        return;
      }
    } else {
      watchdog.lowFpsSeconds = 0;
    }

    // performance.memory is Chromium-only (fine in Electron); skipped elsewhere
    if (performance.memory && performance.memory.jsHeapSizeLimit > 0) {
      const ratio = performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit;
      if (ratio > 0.88) {
        triggerWatchdogRecovery('preventive-heap-limit');
        return;
      }
    }

    if (window.electronWatchdog) {
      window.electronWatchdog.sendHeartbeat({
        fps: Math.round(watchdog.fps),
        frameCount: watchdog.frameCount,
        theme: CFG.theme,
        restarts: restartCount,
      });
    }
  }, 1000);
}

// Test helper (Shift+W, or dataWeb.simulateCrash('freeze' | 'context-lost') in the console)
export function simulateCrash(mode = 'freeze') {
  setMsg(`Simulating Three.js ${mode} — Watchdog will auto-recover…`);
  if (mode === 'context-lost') {
    const ext = renderer.getContext().getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    else triggerWatchdogRecovery('simulated-context-loss');
  } else {
    watchdog.simulatedFreeze = true;
    setTimeout(() => triggerWatchdogRecovery('simulated-render-stall'), 1800);
  }
}
