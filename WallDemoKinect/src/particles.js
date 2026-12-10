// ─── The particle field (WebGPU) ────────────────────────────────────────────
// The TouchWall particle system (Particle_Web_Final), steered by people instead of touches:
//   web.js        the web: 400 000 particles in drifting forms of product photos
//   reveal.js     at every standing person a material is built from its own particles, cut-out photo as mould
//   network.js    people → which material forms where (materials.js), the wake of walkers, the bridges
//                 between two people (links.js)
//   compositor.js grade → materials over the web → bloom, and the density the physics reads back
// Left out from TouchWall: touch and LiDAR input, phones and their zones, the floating innovation words.
// Why WebGPU: ~900 000 particles × 60 fps needs compute shaders with storage buffers. The particle state never
// leaves the GPU; JavaScript only sends a few uniforms and one 8 × 5 float texture per frame.
import * as THREE from 'three/webgpu';
import { texture, uniform } from 'three/tsl';
import { CFG, MAX_PEOPLE } from './config.js';
import { loadLibrary, loadTextures } from './library.js';
import { createWeb, FOV } from './web.js';
import { createReveal } from './reveal.js';
import { createNetwork } from './network.js';
import { createCompositor } from './compositor.js';

// canvas: the page's canvas · onDeviceLost: called when the GPU is reset
export async function createParticles({ canvas, onDeviceLost }) {
  if (!navigator.gpu) throw new Error('this computer has no WebGPU');
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false });
  const library = await loadLibrary();
  const [tex] = await Promise.all([loadTextures(library.photos, CFG.photoSize, CFG.field.photoContrast), renderer.init()]);
  if (!renderer.backend.isWebGPUBackend) throw new Error('WebGPU could not start (the field needs WGSL compute)');
  // TouchDesigner shows the computed values as they are: no tone mapping, no sRGB encode.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x000000, 1);
  renderer.onDeviceLost = onDeviceLost;

  // ─── Camera: the wall width exactly fills the horizontal field of view ─────
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const halfFov = THREE.MathUtils.degToRad(FOV / 2);
  const wall = { x: CFG.field.wallWidth, y: 1 };   // visible wall in metres, set by resize()
  let camDistance = 1;

  // ─── The systems ───────────────────────────────────────────────────────────
  const network = createNetwork({ library, look: tex.look });
  const hands = texture(network.texture);
  const compositor = createCompositor({ renderer, cut: tex.cut, hands });
  // TouchWall's phone zones: the shaders still read their texture, so it stays, always empty (strength 0)
  const zoneTexture = new THREE.DataTexture(new Float32Array(25 * 3 * 4), 25, 3, THREE.RGBAFormat, THREE.FloatType);
  zoneTexture.needsUpdate = true;
  const view = uniform(new THREE.Vector4()), touchA = uniform(new THREE.Matrix4()), touchB = uniform(new THREE.Matrix4());
  const shared = { view, touchA, touchB, zoneData: texture(zoneTexture), hands, density: texture(compositor.densityTexture) };
  const count = CFG.points;
  const web = createWeb({ count, photo: tex.photo, cut: tex.cut, shared });
  const reveal = createReveal({
    count: Math.round(count * CFG.reveal.pointsPerWeb), cut: tex.cut, depth: tex.depth,
    wallTexture: compositor.wallTexture, shared,
  });
  const webScene = new THREE.Scene().add(web.mesh), revealScene = new THREE.Scene().add(reveal.mesh);
  // what the systems' update() reads, refilled every frame: no allocation in the render loop
  const frame = { renderer, wall, f: CFG.field, ph: CFG.physics, r: CFG.reveal, time: 0, dt: 0, camDistance: 1 };

  // The wall's width stays field.wallWidth; its height follows the window.
  function resize() {
    const w = innerWidth, h = innerHeight;
    wall.x = CFG.field.wallWidth;
    wall.y = wall.x * h / w;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    compositor.resize(size.x, size.y);
    camera.aspect = wall.x / wall.y;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfFov) / camera.aspect));
    camera.updateProjectionMatrix();
    camDistance = wall.x / 2 / Math.tan(halfFov);
    camera.position.set(0, 0, camDistance);
  }

  // One frame. time = flow time (s), people = people.js slots.
  function render(dt, time, people) {
    const f = CFG.field, r = CFG.reveal;
    network.update(dt, performance.now() / 1000, time, people, wall);
    view.value.set(0, 0, wall.x, wall.y);   // the camera looks at the wall centre
    // each matrix column is one person (column-major: elements[4k .. 4k+3]), written in place: (x, y, gather,
    // radius). A walker has gather 0: no room in the web, only the wake (hand data row 2).
    for (let k = 0; k < MAX_PEOPLE; k++) {
      const s = people[k], e = (k < 4 ? touchA : touchB).value.elements, c = (k % 4) * 4;
      e[c] = s.x; e[c + 1] = s.y; e[c + 2] = s.gather; e[c + 3] = f.handRadius;
    }
    frame.f = f; frame.ph = CFG.physics; frame.r = r;   // DevTools may have replaced a whole section
    frame.time = time; frame.dt = dt; frame.camDistance = camDistance;

    // the web, then its grade: the materials take their colours from it
    web.update(frame);
    renderer.compute(web.compute);
    compositor.renderWall(webScene, camera, f);
    reveal.update(frame);
    renderer.compute(reveal.compute);
    compositor.renderReveal(revealScene, camera);
    compositor.render(wall, time, r, f);
    compositor.renderDensity();

    // The textures are on the GPU now. three keeps their sources (~670 MB) in the JS heap for re-uploads we
    // never need (after a GPU reset the watchdog starts a fresh window), so drop them.
    for (const t of [tex.photo, tex.cut, tex.depth]) if (t.image.data) t.image.data = null;
  }

  // wall position (m) → CSS pixels, for the debug overlay (the field is flat at z ≈ 0)
  const toScreen = (x, y) => [(x / wall.x + 0.5) * innerWidth, (0.5 - y / wall.y) * innerHeight];

  return { renderer, wall, count, resize, render, toScreen, backend: 'WebGPU' };
}
