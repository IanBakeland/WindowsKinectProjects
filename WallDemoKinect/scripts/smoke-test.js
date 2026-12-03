// Smoke test: starts the real app with the Kinect simulator and checks that it draws and stays healthy.
// Passes when the page reports its first rendered frame (shaders compiled, GPU simulation running) and no
// [ERROR] line appears in the log for a few seconds after that. Run with: npm test
// Needs a desktop with a GPU (a window opens briefly). Uses a throwaway profile, so the saved state of the
// real app (collective memory, settings) is not touched.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const START_TIMEOUT_MS = 20000;   // generous: the first launch also compiles the shaders
const RUN_AFTER_FIRST_FRAME_MS = 5000;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wall-smoke-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;   // set inside some editors/tools; it would make Electron start as plain Node
const app = spawn(electron, ['.', '--kinect-sim', '--no-kinect', `--user-data-dir=${profile}`],
  { cwd: path.join(__dirname, '..'), env });

let log = '', firstFrame = false, done = false;
const finish = (ok, message) => {
  if (done) return;
  done = true;
  app.kill();
  fs.rmSync(profile, { recursive: true, force: true });
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${message}`);
  if (!ok) console.log(log);
  process.exitCode = ok ? 0 : 1;
};
const onOutput = data => {
  log += data;
  if (/\[ERROR\]/.test(String(data))) finish(false, 'error in the log');
  if (!firstFrame && /rendered first Three\.js frame/.test(log)) {
    firstFrame = true;
    setTimeout(() => finish(true, 'first frame rendered, no errors'), RUN_AFTER_FIRST_FRAME_MS);
  }
};
app.stdout.on('data', onOutput);
app.stderr.on('data', onOutput);
app.on('exit', code => finish(false, `app exited early (code ${code})`));
setTimeout(() => { if (!firstFrame) finish(false, `no frame rendered within ${START_TIMEOUT_MS / 1000} s`); }, START_TIMEOUT_MS);
