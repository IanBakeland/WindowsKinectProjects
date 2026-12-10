// ─── Data Web wall: Electron main process ───────────────────────────────────
// Runs outside the web page and keeps the installation alive:
//   - serves the app's files over a private app:// scheme (offline, no local web server or firewall prompt)
//   - layers 2 and 3 of the watchdog: watches the page's heartbeat and Chromium crash events, and restarts by
//     preparing a hidden replacement window that is only shown once it has drawn (no blank screen)
//   - starts kinect-bridge/KinectBridge.exe on Windows and relays its WebSocket messages to the page over IPC
// The page itself (index.html + src/) never gets Node.js access: preload.js exposes only a few named functions.
const {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  session,
  powerSaveBlocker,
  systemPreferences,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// --camera: people from the webcam (src/camera.js) instead of the Kinect, e.g. to test on a Mac
const CAMERA = process.argv.includes('--camera');

// ─── Chromium / GPU Stability Flags for 24/7 Exhibition Wall ────────────────
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// The wall runs unattended: its sound (src/sound.js) must start without anyone clicking first
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Register custom privileged scheme so ES Modules, ImportMaps, the Fetch API and WebGPU work 100% offline
// without opening any network port or triggering Windows Firewall popups.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

// Every file type the app loads (ES modules need the right type; anything else is served as bytes)
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.glsl': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',   // MediaPipe (--camera): streaming compilation needs this type
  '.json': 'application/json',   // sound.json
};

// ─── Watchdog Configuration & State ─────────────────────────────────────────
const WATCHDOG_CFG = {
  checkIntervalMs: 1500,        // How often Main checks renderer health
  heartbeatTimeoutMs: 6500,     // Max time without renderer heartbeat before restart
  // Max time for initial load (213 photos + shader compile) + first frame. 40 s, not 20: on an Intel HD 4000
  // (WebGL2 through Direct3D 11) the first-ever compile of the particle shader alone takes ~15 s; later
  // starts hit Chromium's shader cache and are fast.
  startupGraceMs: 40000,
  swapReadyTimeoutMs: 12000,    // Max wait for replacement window's first frame before showing it anyway
  minRestartCooldownMs: 2500,   // Cooldown between consecutive restarts
  maxHighResFailures: 2,        // Fallback from 400k to 150k particles after repeated GPU errors
};

let activeWindow = null;
let replacementWindow = null;
let watchdogTimer = null;
let powerSaveId = null;
let isQuitting = false;

const watchdogState = {
  lastHeartbeat: Date.now(),
  windowCreatedAt: Date.now(),
  firstFrameReceived: false,
  restartInProgress: false,
  lastRestartAt: 0,
  restartCount: 0,
  consecutiveGpuFailures: 0,
  // --points=250000 for a slower GPU (measured: 400k ≈ 33 fps on an Apple M4, 150k ≈ 44 fps);
  // the dist:win:lowend build bakes a lower count into package.json
  particles: Number((process.argv.find(a => a.startsWith('--points=')) || '').slice(9)) || require('./package.json').points || 400000,
  forceWebgl: process.argv.includes('--webgl') || !!require('./package.json').forceWebgl,
};

function logWatchdog(level, msg, meta = {}) {
  const ts = new Date().toISOString();
  const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  console.log(`[Watchdog ${ts}] [${level.toUpperCase()}] ${msg}${extra}`);
}

function buildAppUrl() {
  const params = new URLSearchParams();
  params.set('points', String(watchdogState.particles));
  params.set('restarts', String(watchdogState.restartCount));
  if (process.argv.includes('--kinect-sim')) params.set('kinect', 'sim');   // simulated people, to test without a Kinect
  if (CAMERA) params.set('kinect', 'camera');   // people from the webcam (MediaPipe), to test without a Kinect
  // WebGL2 field even where WebGPU works; the dist:win:webgl build bakes forceWebgl into package.json
  if (watchdogState.forceWebgl) params.set('gl', 'webgl');
  return `app://bundle/index.html?${params.toString()}`;
}

// ─── Window Creation & Seamless Zero-Blank-Screen Swap ──────────────────────
function createWallWindow({ showImmediately = false, bounds = null, isFullScreen = false } = {}) {
  const win = new BrowserWindow({
    width: bounds ? bounds.width : 1440,
    height: bounds ? bounds.height : 900,
    x: bounds ? bounds.x : undefined,
    y: bounds ? bounds.y : undefined,
    fullscreen: isFullScreen,
    show: showImmediately,
    backgroundColor: '#000000',   // the wall is black: no white flash while a window loads
    autoHideMenuBar: true,
    title: 'Data Web · Architect@Work',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // Attach Chromium-level crash & hang listeners to this window
  win.webContents.on('render-process-gone', (_event, details) => {
    if (isQuitting || win !== activeWindow) return;
    logWatchdog('error', 'Renderer process gone', details);
    triggerSeamlessRestart(`render-process-gone:${details.reason}`);
  });

  win.webContents.on('unresponsive', () => {
    if (isQuitting || win !== activeWindow) return;
    logWatchdog('warn', 'Window became unresponsive');
    triggerSeamlessRestart('window-unresponsive');
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    if (isQuitting || win !== activeWindow) return;
    logWatchdog('error', 'Window failed to load', { errorCode, errorDescription });
    setTimeout(() => {
      if (!win.isDestroyed()) win.loadURL(buildAppUrl());
    }, 500);
  });

  // Keyboard shortcuts for fullscreen / kiosk control
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11' || (input.key.toLowerCase() === 'f' && !input.control && !input.meta && !input.alt)) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      win.setFullScreen(false);
      event.preventDefault();
    }
  });

  win.on('closed', () => {
    // The visible window was closed on purpose (X button, Alt+F4, Cmd+W): quit. Without this the watchdog
    // loop would see "no active window" and open a new one, so on Windows the app could only be stopped via
    // Task Manager. Watchdog swaps are not affected: they make the new window active before destroying the
    // old one, and a crashed renderer leaves its window open.
    if (win === activeWindow && !isQuitting) app.quit();
    if (win === activeWindow) activeWindow = null;
    if (win === replacementWindow) replacementWindow = null;
  });

  win.loadURL(buildAppUrl());
  return win;
}

/**
 * Spawns a new hidden BrowserWindow in the background, waits until Three.js
 * renders its first GPU particle frame, then swaps it over the old window
 * before destroying the old window. Result: 0ms of empty screen.
 */
function triggerSeamlessRestart(reason = 'unknown') {
  if (isQuitting) return;
  const now = Date.now();
  if (watchdogState.restartInProgress) {
    logWatchdog('info', `Restart already in progress (ignoring ${reason})`);
    return;
  }
  if (now - watchdogState.lastRestartAt < WATCHDOG_CFG.minRestartCooldownMs) {
    logWatchdog('info', `Restart cooldown active (ignoring ${reason})`);
    return;
  }

  watchdogState.restartInProgress = true;
  watchdogState.lastRestartAt = now;
  watchdogState.restartCount += 1;

  // WebGPU was offered but could not start the field: use WebGL2 until the app restarts
  if (reason.startsWith('webgpu-init-failed') && !watchdogState.forceWebgl) {
    watchdogState.forceWebgl = true;
    logWatchdog('warn', 'WebGPU failed to start, falling back to WebGL2');
  }
  if (reason.includes('gpu')) {   // (webgpu-)gpu-init-failed, webgpu-device-lost, gpu-process-gone
    watchdogState.consecutiveGpuFailures += 1;
    if (watchdogState.consecutiveGpuFailures >= WATCHDOG_CFG.maxHighResFailures && watchdogState.particles > 150000) {
      watchdogState.particles = 150000;
      logWatchdog('warn', 'Falling back to 150k particles after repeated GPU errors');
    }
  }

  logWatchdog('warn', `Initiating seamless restart #${watchdogState.restartCount}`, { reason });

  const oldWin = activeWindow;
  const hasOldWin = oldWin && !oldWin.isDestroyed();
  const bounds = hasOldWin ? oldWin.getBounds() : null;
  const isFullScreen = hasOldWin ? oldWin.isFullScreen() : false;

  const nextWin = createWallWindow({
    showImmediately: !hasOldWin,
    bounds,
    isFullScreen,
  });
  replacementWindow = nextWin;

  let swapped = false;
  const finalizeSwap = (swapTrigger) => {
    if (swapped || isQuitting) return;
    swapped = true;
    clearTimeout(fallbackTimer);

    if (nextWin.isDestroyed()) {
      watchdogState.restartInProgress = false;
      return;
    }

    logWatchdog('info', `Completing seamless window swap (${swapTrigger})`);

    activeWindow = nextWin;
    replacementWindow = null;
    watchdogState.windowCreatedAt = Date.now();
    watchdogState.lastHeartbeat = Date.now();
    watchdogState.firstFrameReceived = true;
    watchdogState.restartInProgress = false;

    nextWin.show();
    nextWin.focus();

    // Destroy old window after new window is visible on screen
    if (hasOldWin && !oldWin.isDestroyed()) {
      setTimeout(() => {
        if (!oldWin.isDestroyed()) {
          oldWin.destroy();
        }
      }, 120);
    }
  };

  // Fallback timeout in case first-frame IPC takes too long
  const fallbackTimer = setTimeout(() => {
    finalizeSwap('timeout-fallback');
  }, WATCHDOG_CFG.swapReadyTimeoutMs);

  nextWin.once('ready-to-show', () => {
    if (!hasOldWin) finalizeSwap('ready-to-show-no-old-win');
  });

  nextWin.__finalizeSwap = finalizeSwap;
}

// ─── Main Process Watchdog Loop ─────────────────────────────────────────────
function startWatchdogLoop() {
  if (watchdogTimer) clearInterval(watchdogTimer);

  watchdogTimer = setInterval(() => {
    if (isQuitting || watchdogState.restartInProgress) return;

    if (!activeWindow || activeWindow.isDestroyed()) {
      logWatchdog('warn', 'No active window detected, creating new window');
      triggerSeamlessRestart('missing-active-window');
      return;
    }

    const now = Date.now();
    const sinceHeartbeat = now - watchdogState.lastHeartbeat;
    const sinceCreated = now - watchdogState.windowCreatedAt;

    // 1. Check startup timeout (Three.js never rendered first frame)
    if (!watchdogState.firstFrameReceived && sinceCreated > WATCHDOG_CFG.startupGraceMs) {
      logWatchdog('error', `Startup timeout (${sinceCreated}ms without first Three.js frame)`);
      triggerSeamlessRestart('startup-timeout');
      return;
    }

    // 2. Check heartbeat timeout (Three.js loop stalled or renderer thread frozen)
    if (watchdogState.firstFrameReceived && sinceHeartbeat > WATCHDOG_CFG.heartbeatTimeoutMs) {
      logWatchdog('error', `Heartbeat missed for ${sinceHeartbeat}ms`);
      triggerSeamlessRestart('heartbeat-timeout');
    }
  }, WATCHDOG_CFG.checkIntervalMs);
}

// ─── IPC Handlers from Renderer Watchdog ────────────────────────────────────
ipcMain.on('watchdog:heartbeat', event => {
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  if (!senderWin) return;

  if (senderWin === activeWindow) {
    watchdogState.lastHeartbeat = Date.now();
    watchdogState.firstFrameReceived = true;
    // Reset consecutive GPU failure counter once running smoothly for >15s
    if (Date.now() - watchdogState.windowCreatedAt > 15000 && watchdogState.consecutiveGpuFailures > 0) {
      watchdogState.consecutiveGpuFailures = 0;
    }
  }
});

ipcMain.on('watchdog:first-frame', (event, payload = {}) => {
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  if (!senderWin) return;

  if (senderWin === replacementWindow && typeof senderWin.__finalizeSwap === 'function') {
    senderWin.__finalizeSwap('first-frame-rendered');
  } else if (senderWin === activeWindow) {
    watchdogState.firstFrameReceived = true;
    watchdogState.lastHeartbeat = Date.now();
    if (!activeWindow.isVisible()) {
      activeWindow.show();
      activeWindow.focus();
    }
    logWatchdog('info', 'Active window rendered first Three.js frame', payload);
  }
});

ipcMain.on('watchdog:request-restart', (_event, { reason } = {}) => {
  logWatchdog('warn', `Renderer requested restart: ${reason}`);
  triggerSeamlessRestart(`renderer-request:${reason || 'unspecified'}`);
});

ipcMain.on('watchdog:log', (_event, { level = 'info', message = '', meta = {} } = {}) => {
  logWatchdog(level, `[Renderer] ${message}`, meta);
});

// ─── Kinect v2 Bridge ───────────────────────────────────────────────────────
// On Windows the app starts kinect-bridge/KinectBridge.exe (needs the Kinect for Windows SDK/runtime 2.0)
// and reads where people are (and, for the debug view, an infrared image) from it over a local WebSocket;
// every message goes to the wall window over IPC (also to a replacement window, so a swap keeps the Kinect).
//   --kinect-host=192.168.1.20  use the bridge on another computer (start-bridge-for-other-computer.bat)
//   --no-kinect                 do not start or connect to the bridge (nor does --camera)
const cliArg = name => {
  const a = process.argv.find(s => s.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : null;
};
const KINECT = {
  enabled: !process.argv.includes('--no-kinect') && !CAMERA,
  host: cliArg('kinect-host') || process.env.KINECT_HOST || '127.0.0.1',
  port: Number(cliArg('kinect-port') || 8181),
  child: null,
  ws: null,
  retry: null,
  previewWanted: false,
  status: 'off',
};

function kinectWindows() {
  return [activeWindow, replacementWindow].filter(w => w && !w.isDestroyed());
}

function setKinectStatus(status, detail = '') {
  if (status !== KINECT.status) logWatchdog('info', `Kinect: ${status}${detail ? ` (${detail})` : ''}`);
  KINECT.status = status;
  for (const w of kinectWindows()) w.webContents.send('kinect:status', { status });
}

function findKinectBridge() {
  const candidates = [
    path.join(process.resourcesPath || '', 'kinect-bridge', 'KinectBridge.exe'),   // installed app
    path.join(__dirname, 'kinect-bridge', 'bin', 'KinectBridge.exe'),             // npm start
  ];
  return candidates.find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
}

function startKinectBridge() {
  if (!KINECT.enabled || isQuitting || KINECT.child) return;
  if (process.platform !== 'win32' || KINECT.host !== '127.0.0.1') return;   // the bridge runs on the Windows PC with the Kinect
  const exe = findKinectBridge();
  if (!exe) { setKinectStatus('no-bridge', 'KinectBridge.exe niet gevonden'); return; }
  const child = spawn(exe, ['--port', String(KINECT.port)], { cwd: path.dirname(exe), windowsHide: true });
  KINECT.child = child;
  logWatchdog('info', `KinectBridge started (pid ${child.pid})`);
  const log = d => String(d).split(/\r?\n/).filter(Boolean).forEach(l => logWatchdog('info', `[KinectBridge] ${l}`));
  child.stdout.on('data', log);
  child.stderr.on('data', log);
  child.on('error', err => logWatchdog('error', `KinectBridge failed to start: ${err.message}`));
  child.on('exit', code => {
    KINECT.child = null;
    if (isQuitting) return;
    logWatchdog('warn', `KinectBridge stopped (code ${code}), restarting in 3 s`);
    setTimeout(startKinectBridge, 3000);   // the bridge is watched like the window: it always comes back
  });
}

function connectKinect() {
  if (!KINECT.enabled || isQuitting) return;
  clearTimeout(KINECT.retry);
  if (KINECT.status !== 'connected') setKinectStatus('connecting', `ws://${KINECT.host}:${KINECT.port}`);
  let ws;
  try { ws = new WebSocket(`ws://${KINECT.host}:${KINECT.port}`); }
  catch (err) { KINECT.retry = setTimeout(connectKinect, 2000); return; }
  KINECT.ws = ws;
  ws.onopen = () => {
    setKinectStatus('connected', `ws://${KINECT.host}:${KINECT.port}`);
    if (KINECT.previewWanted) ws.send(JSON.stringify({ cmd: 'preview', on: true }));
  };
  ws.onmessage = e => { for (const w of kinectWindows()) w.webContents.send('kinect:message', e.data); };
  // Electron 35's WebSocket fires only 'error', never 'close', when the connection is refused (the bridge
  // was just spawned and is not listening yet), so both events lead to the same single retry.
  let ended = false;
  const retry = () => {
    if (ended) return;
    ended = true;
    if (KINECT.ws === ws) KINECT.ws = null;
    if (KINECT.status === 'connected') setKinectStatus('connecting', 'verbinding met de Kinect Bridge verloren');
    if (!isQuitting) KINECT.retry = setTimeout(connectKinect, 2000);
  };
  ws.onerror = retry;
  ws.onclose = retry;
}

ipcMain.on('kinect:command', (_event, cmd = {}) => {
  if (cmd.cmd === 'preview') KINECT.previewWanted = !!cmd.on;
  if (KINECT.ws && KINECT.ws.readyState === 1) KINECT.ws.send(JSON.stringify(cmd));
});

ipcMain.handle('kinect:get-status', () => ({ status: KINECT.status }));

// ─── App Lifecycle & Protocol Setup ─────────────────────────────────────────
app.whenReady().then(() => {
  // 1. Serve local files via app://bundle/... with accurate MIME types
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      let relPath = decodeURIComponent(url.pathname);
      if (relPath === '/' || relPath === '') relPath = '/index.html';

      const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const filePath = path.join(__dirname, safePath);

      const data = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (err) {
      logWatchdog('error', `Protocol failed to load ${request.url}: ${err.message}`);
      return new Response('Not found', { status: 404 });
    }
  });

  // 2. The page needs no camera or microphone: only fullscreen is allowed, and the camera with --camera
  const allowed = permission => permission === 'fullscreen' || (CAMERA && permission === 'media');
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => callback(allowed(permission)));
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => allowed(permission));
  // macOS asks the user once per app before any page can use the camera
  if (CAMERA && process.platform === 'darwin') systemPreferences.askForMediaAccess('camera').catch(() => {});

  // 3. Prevent display sleep / screensaver during operation
  powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
  logWatchdog('info', `PowerSaveBlocker active (id=${powerSaveId})`);

  // 4. Create initial window and start Watchdog loop
  activeWindow = createWallWindow({ showImmediately: true });
  watchdogState.windowCreatedAt = Date.now();
  watchdogState.lastHeartbeat = Date.now();
  startWatchdogLoop();

  // 5. Kinect v2: start the bridge (Windows) and connect to it
  startKinectBridge();
  connectKinect();
});

// Monitor Chromium child processes (especially the GPU process)
app.on('child-process-gone', (_event, details) => {
  if (isQuitting) return;
  logWatchdog('error', `Child process gone: ${details.type} (${details.reason})`, details);
  if (details.type === 'GPU') {
    triggerSeamlessRestart(`gpu-process-gone:${details.reason}`);
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  if (watchdogTimer) clearInterval(watchdogTimer);
  clearTimeout(KINECT.retry);
  if (KINECT.ws) KINECT.ws.close();
  if (KINECT.child) KINECT.child.kill();
  if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
    powerSaveBlocker.stop(powerSaveId);
  }
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    app.quit();
  }
});

// Top-level main process crash protection
process.on('uncaughtException', (err) => {
  logWatchdog('error', `Uncaught exception in main process: ${err.message}`, { stack: err.stack });
  if (!isQuitting && (!activeWindow || activeWindow.isDestroyed())) {
    triggerSeamlessRestart('main-uncaught-exception');
  }
});

process.on('unhandledRejection', (reason) => {
  logWatchdog('error', `Unhandled rejection in main process: ${String(reason)}`);
});

