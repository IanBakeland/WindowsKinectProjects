// ─── Webcam input: people from an ordinary camera, to test without a Kinect ──
// ?kinect=camera (main.js: --camera). MediaPipe's object detector (vendor/mediapipe, offline, run in
// detector.worker.js) finds the people in the webcam image; this turns them into the same 'frame' messages the
// Kinect Bridge sends (and, for the debug view, 'ir' messages with the camera image in grey), so nothing after
// kinect.js can tell the difference.
// Limits of a webcam: it has no depth, so everyone stands at the same distance (Z) and walking toward the
// camera does not count as moving; the whole image spans CFG.kinect.width metres of the room. A result comes
// ~8 times a second (the Kinect: 30); people.js smooths over that.
import { CFG } from './config.js';

const SLOTS = 6;          // body slots 0–5, as the Kinect
const MATCH = 0.2;        // a detection this close to a person of the last result (share of the image width) is them
const HOLD = 0.5;         // s a person stays after the detector lost them: it misses people now and then
const Z = 2.5;            // m, the assumed distance of everyone
const IR_W = 256;         // width of the grey preview (its height follows the video)

// handle(message) = kinect.js's message handler. Returns send(cmd) for the page's commands ({ cmd: 'preview' }).
export async function startCamera(handle) {
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
  await video.play();
  const worker = new Worker(new URL('./detector.worker.js', import.meta.url), { type: 'module' });
  handle({ type: 'hello', available: true, error: null });

  const people = Array.from({ length: SLOTS }, () => ({ on: false, u: 0, v: 0, seen: 0 }));
  const irH = Math.round(IR_W * video.videoHeight / video.videoWidth);
  const grey = new OffscreenCanvas(IR_W, irH).getContext('2d', { willReadFrequently: true });
  grey.setTransform(-1, 0, 0, 1, IR_W, 0);   // mirrored, like the Kinect's images
  const pixels = new Uint8Array(IR_W * irH);
  let preview = false;

  // the next video frame to the worker; retried while the camera has none (just started, or unplugged)
  const next = async () => {
    try {
      const frame = await createImageBitmap(video);
      worker.postMessage({ frame, t: performance.now() }, [frame]);
    } catch (_) { setTimeout(next, 200); }
  };
  worker.onmessage = ({ data }) => {
    next();   // one frame at a time: the worker never falls behind the camera
    if (data.error) { console.error('camera detector:', data.error); return; }
    const t = performance.now() / 1000;
    // the nearest person of the last results keeps their slot; anyone else takes a free one. u is mirrored like
    // the Kinect's images: it grows toward the camera's right as seen from in front of it.
    for (const [x, y, w, h] of data.boxes) {
      const u = 1 - (x + w / 2), v = y + h / 2;
      let best = null, bestD = MATCH;
      for (const p of people) if (p.on && p.seen !== t && Math.abs(p.u - u) < bestD) { best = p; bestD = Math.abs(p.u - u); }
      best = best || people.find(p => !p.on);
      if (best) { best.on = true; best.u = u; best.v = v; best.seen = t; }
    }
    const bodies = [];
    people.forEach((p, slot) => {
      if (p.on && t - p.seen > HOLD) p.on = false;
      // camera space as the Kinect: x to the sensor's left, which is the right of the mirrored image
      if (p.on) bodies.push({ slot, id: String(slot), p: [(p.u - 0.5) * CFG.kinect.width, 0, Z], uv: [p.u, p.v] });
    });
    handle({ type: 'frame', t, available: true, bodies });

    if (preview) {
      grey.drawImage(video, 0, 0, IR_W, irH);
      const rgba = grey.getImageData(0, 0, IR_W, irH).data;
      for (let i = 0; i < pixels.length; i++) pixels[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
      handle({ type: 'ir', w: IR_W, h: irH, pixels });
    }
  };
  worker.onerror = e => console.error('camera detector:', e.message);
  next();

  return cmd => { if (cmd.cmd === 'preview') preview = cmd.on; };
}
