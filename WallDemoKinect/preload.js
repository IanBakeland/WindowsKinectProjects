const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronWatchdog', {
  sendHeartbeat: (payload) => ipcRenderer.send('watchdog:heartbeat', payload),
  notifyFirstFrame: (payload) => ipcRenderer.send('watchdog:first-frame', payload),
  requestRestart: (reason) => ipcRenderer.send('watchdog:request-restart', { reason }),
  log: (level, message, meta) => ipcRenderer.send('watchdog:log', { level, message, meta }),
  onPrepareSwap: (callback) => ipcRenderer.on('watchdog:prepare-swap', (_event, data) => callback(data)),
});

// Kinect v2: messages from the Kinect Bridge (relayed by main.js), and commands back to it
contextBridge.exposeInMainWorld('kinectBridge', {
  onMessage: (callback) => ipcRenderer.on('kinect:message', (_event, data) => callback(data)),
  onStatus: (callback) => ipcRenderer.on('kinect:status', (_event, status) => callback(status)),
  getStatus: () => ipcRenderer.invoke('kinect:get-status'),
  send: (cmd) => ipcRenderer.send('kinect:command', cmd),
});

