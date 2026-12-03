// ─── The particle field (WebGPU) ────────────────────────────────────────────
// Everything three.js: renderer, camera, the per-frame fold texture, the compute step and the sprites that
// draw it, and the colour grade. Ported from ThreeToTouchDesigner (src/wall/particles.js, folds.js,
// camera.js, main.js), which ports the TouchDesigner project AW_materiaalmuur.9.toe.
//
// Why WebGPU: 400 000 particles × 60 fps needs a GPU compute shader with storage buffers. The particle
// state (position, velocity, colour) never leaves the GPU; JavaScript only sends ~30 numbers per frame.
import * as THREE from 'three/webgpu';
import { Fn, If, instanceIndex, instancedArray, pass, screenUV, texture, uniform, uv, wgsl, wgslFn } from 'three/tsl';
import { CFG } from './config.js';

const FOV = 40;              // horizontal, degrees (TouchDesigner's cam_wall)
const RENDER_WIDTH = 1280;   // point sizes in the TouchDesigner project are pixels of a 1280 px render

async function shader(name) {
  const res = await fetch(new URL(`./shaders/${name}.wgsl`, import.meta.url));
  if (!res.ok) throw new Error(`could not load ${name}.wgsl (${res.status})`);
  return res.text();
}

// canvas: the page's canvas · photos: photos.js · onDeviceLost: called when the GPU is reset
export async function createParticles({ canvas, photos: pixels, onDeviceLost }) {
  if (!navigator.gpu) throw new Error('this computer has no WebGPU');
  const photoTexture = new THREE.DataArrayTexture(pixels.data, pixels.size, pixels.size, pixels.layers);
  photoTexture.colorSpace = THREE.NoColorSpace;
  photoTexture.minFilter = photoTexture.magFilter = THREE.LinearFilter;
  photoTexture.generateMipmaps = false;
  photoTexture.needsUpdate = true;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw new Error('WebGPU could not start (the field needs WGSL compute)');
  // TouchDesigner shows the computed values as they are: no tone mapping, no sRGB encode.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x000000, 1);
  renderer.onDeviceLost = onDeviceLost;

  const [noiseCode, particleCode, spriteCode, foldsCode, gradeCode] =
    await Promise.all(['noise', 'particles', 'sprite', 'folds', 'grade'].map(shader));
  const noise = wgsl(noiseCode);   // simplex noise, shared by the particle and the fold shader

  // ─── Camera: the wall width exactly fills the horizontal field of view ─────
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const halfFov = THREE.MathUtils.degToRad(FOV / 2);
  const wall = { x: CFG.field.wallWidth, y: 1 };   // visible wall in metres, set by resize()
  let camDistance = 1;

  // ─── Folds: surface light for the whole wall, once per frame ───────────────
  // Only depends on the wall position, so a 768 × 320 texture (245k texels) replaces 8 noise calls per
  // particle (400k). Half float: the light term goes above 1.
  const foldTarget = new THREE.RenderTarget(768, 320, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter,
  });
  const uFold = uniform(new THREE.Vector4());
  const foldMaterial = new THREE.NodeMaterial();
  foldMaterial.fragmentNode = wgslFn(foldsCode, [noise])({ uv: uv(), fold: uFold });
  const foldQuad = new THREE.QuadMesh(foldMaterial);

  // ─── Compute: one step per particle per frame ──────────────────────────────
  const count = CFG.points;
  const pos = instancedArray(count, 'vec4');   // xyz = position (m), w = point size (px)
  const vel = instancedArray(count, 'vec4');   // xyz = velocity (m/s), w = core
  const col = instancedArray(count, 'vec4');   // rgba
  const u = {
    wall: uniform(new THREE.Vector4()), blob: uniform(new THREE.Vector4()), shape: uniform(new THREE.Vector4()),
    flow: uniform(new THREE.Vector4()), turb: uniform(new THREE.Vector4()), vol: uniform(new THREE.Vector4()),
    sim: uniform(new THREE.Vector4()), misc: uniform(new THREE.Vector4()),
    gatherA: uniform(new THREE.Matrix4()), gatherB: uniform(new THREE.Matrix4()),
    windA: uniform(new THREE.Matrix4()), windB: uniform(new THREE.Matrix4()),
  };
  const particleStep = wgslFn(particleCode, [noise]);
  const photos = texture(photoTexture), folds = texture(foldTarget.texture);
  const compute = Fn(() => {
    const i = instanceIndex;
    // threads run in groups of 64, so the last group has threads past the end of the buffers
    If(i.lessThan(count), () => {
      const out = particleStep({
        id: i, prevP: pos.element(i), prevV: vel.element(i), prevC: col.element(i), ...u,
        photos, photosSampler: photos,   // wgslFn needs the same texture node for a texture and its sampler
        folds, foldsSampler: folds,
      }).toVar();
      pos.element(i).assign(out.element(0));
      vel.element(i).assign(out.element(1));
      col.element(i).assign(out.element(2));
    });
  })().compute(count);

  // ─── Sprites: fixed size in pixels, a small lit sphere per particle ────────
  // With sizeAttenuation off, three multiplies the scale by the view depth, so scale s covers
  // s / (2 tan(hfov / 2)) of the screen width.
  const material = new THREE.SpriteNodeMaterial({
    transparent: true, blending: THREE.NormalBlending, depthTest: false, depthWrite: false,
  });
  const posAttr = pos.toAttribute();
  material.sizeAttenuation = false;
  material.positionNode = posAttr.xyz;
  material.scaleNode = posAttr.w.mul(2 * Math.tan(halfFov) / RENDER_WIDTH);
  material.colorNode = wgslFn(spriteCode)({ uv: uv(), color: col.toAttribute() });
  const sprites = new THREE.Sprite(material);
  sprites.count = count;
  sprites.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(sprites);

  // ─── Colour grade: vibrance, contrast, warmth, exposure ────────────────────
  const uGrade = uniform(new THREE.Vector4());
  const pipeline = new THREE.RenderPipeline(renderer);
  const sceneTex = pass(scene, camera).getTextureNode();
  pipeline.outputNode = wgslFn(gradeCode)({ sceneTex, sceneSampler: sceneTex, uv: screenUV, g: uGrade });

  // The wall's width stays field.wallWidth; its height follows the window.
  function resize() {
    const w = innerWidth, h = innerHeight;
    wall.x = CFG.field.wallWidth;
    wall.y = wall.x * h / w;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h);
    camera.aspect = wall.x / wall.y;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfFov) / camera.aspect));
    camera.updateProjectionMatrix();
    camDistance = wall.x / 2 / Math.tan(halfFov);
    camera.position.set(0, 0, camDistance);
  }

  let restart = true;
  // One frame. time = flow time (s), people = people.js slots.
  function render(dt, time, people) {
    const f = CFG.field, p = CFG.people;
    uFold.value.set(wall.x, wall.y, time, 0);
    renderer.setRenderTarget(foldTarget);
    foldQuad.render(renderer);
    renderer.setRenderTarget(null);

    u.wall.value.set(wall.x, wall.y, restart ? 1 : 0, 0);
    u.blob.value.set(f.blobs, f.blobFraction, f.blobSizeMin, f.blobSizeMax);
    u.shape.value.set(f.seed, f.warp, f.edgeDust, f.webAlpha);
    u.flow.value.set(time, f.drift, f.shimmer, f.imageCycle);
    u.turb.value.set(f.turbulence, f.depth, f.freeFraction, 0);
    u.vol.value.set(0, f.depthFog, camDistance, f.shading);
    u.sim.value.set(dt, f.response, f.damping, p.windDrag);
    u.misc.value.set(f.pointSize, 0, 0, 0);
    // each matrix column is one person (column-major: elements[4k .. 4k+3]); written in place, no allocation
    people.forEach((s, k) => {
      const c = (k % 4) * 4;
      const g = (k < 4 ? u.gatherA : u.gatherB).value.elements, wd = (k < 4 ? u.windA : u.windB).value.elements;
      g[c] = s.x; g[c + 1] = s.y; g[c + 2] = s.gather; g[c + 3] = p.gatherRadius;
      wd[c] = s.vx * p.windBoost; wd[c + 1] = 0; wd[c + 2] = s.wind; wd[c + 3] = p.windRadius;
    });
    uGrade.value.set(f.vibrance, f.contrast, f.warmth, f.exposure);
    restart = false;

    renderer.compute(compute);
    pipeline.render();
    // The photos are on the GPU now. three keeps the 223 MB source array in the JS heap for re-uploads we never
    // need (after a GPU reset the watchdog starts a fresh window), so drop it: the heap goes from ~256 to ~33 MB.
    if (photoTexture.image.data) photoTexture.image.data = null;
  }

  // wall position (m) → CSS pixels, for the debug overlay (the field is flat at z ≈ 0)
  const toScreen = (x, y) => [(x / wall.x + 0.5) * innerWidth, (0.5 - y / wall.y) * innerHeight];

  return { renderer, wall, count, resize, render, toScreen, backend: 'WebGPU' };
}
