// The wall in a browser (npm start): serves this folder on http://localhost:8080 and opens it with the webcam as
// input. localhost counts as a secure origin, so the camera works without HTTPS. Chrome (or Safari 26) is needed for
// WebGPU. Only listens on this computer. The Electron app (watchdog, Kinect Bridge) is npm run app.
//   node scripts/serve.js [--port=8080] [--no-open]
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PORT = Number((process.argv.find(a => a.startsWith('--port=')) || '').slice(7)) || 8080;
// the same types as main.js's app:// handler, plus JSON (sound.json)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wgsl': 'text/plain; charset=utf-8',
  '.glsl': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.wasm': 'application/wasm',
};

http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  // nothing outside this folder, and nothing of the app's own internals
  if (!file.startsWith(ROOT + path.sep) || /[\\/](node_modules|dist|kinect-bridge)[\\/]/.test(file)) {
    res.writeHead(404).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is in use: try npm start -- --port=8081` : err.message);
  process.exit(1);
}).listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}/?kinect=camera`;
  console.log(`Data Web wall: ${url}\n  simulated people: http://localhost:${PORT}/?kinect=sim · mouse only: http://localhost:${PORT}/\n  Ctrl+C stops it.`);
  if (process.argv.includes('--no-open')) return;
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url]
    : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
});
