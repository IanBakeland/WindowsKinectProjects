// ─── The particle field, WebGL2 version ─────────────────────────────────────
// A simpler field than particles.js (the earlier WebGPU field, kept as it was), for GPUs without WebGPU: the
// same drifting photo forms, wind and gather, but no materials built from cut-outs, no bridges and no bloom.
// TouchWall's field needs WGSL compute shaders; porting it to WebGL2 would be a separate project. Older chips such as the Intel HD 4000 have no
// Direct3D 12 or Vulkan driver, so Chromium offers them no WebGPU adapter (or only a CPU fallback), while
// WebGL2 runs fine on them through Direct3D 11. app.js picks this module when WebGPU is not really there.
//
// WebGL2 has no compute shaders, so the simulation runs the way three's GPUComputationRenderer does it:
// the particle state lives in float textures (one texel per particle) and a fragment shader computes the
// next frame into a second set of textures, ping-pong. One pass writes position, velocity and colour at
// once (multiple render targets). Shaders: shaders/gl/ (noise, folds and grade are ports of the WGSL files of
// the same name).
//
// Uses three r160 (vendor/three-webgl/, the WebGL build), not the r187 WebGPU build of particles.js.
import * as THREE from 'three/webgl';
import { CFG, MAX_PEOPLE } from './config.js';

const FOV = 40;              // horizontal, degrees (same as particles.js)
const RENDER_WIDTH = 1280;   // point sizes are pixels of a 1280 px wide render

async function shader(name) {
  const res = await fetch(new URL(`./shaders/gl/${name}.glsl`, import.meta.url));
  if (!res.ok) throw new Error(`could not load ${name}.glsl (${res.status})`);
  return res.text();
}

// highp everywhere: the hashes need 32-bit integers, the noise 32-bit floats
const HEADER = `precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
#define MAX_PEOPLE ${MAX_PEOPLE}
`;
const QUAD_VERTEX = `${HEADER}in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// A full-screen pass: a 2 x 2 quad in clip space, drawn with its own material.
function makePass(fragmentShader, uniforms) {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: QUAD_VERTEX, fragmentShader, uniforms,
    depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, material };
}

// canvas: the page's canvas · photos: photos.js · onDeviceLost: called when the GPU is reset
export async function createParticles({ canvas, photos, onDeviceLost }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw new Error('this computer has no WebGL2');
  const gl = renderer.getContext();
  if (!renderer.extensions.has('EXT_color_buffer_float')) throw new Error('WebGL2 cannot render to float textures here');
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.autoClear = false;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); onDeviceLost({ message: 'WebGL context lost' }); });

  const [noiseCode, simCode, foldsCode, pointsCode, gradeCode] =
    await Promise.all(['noise', 'sim', 'folds', 'points', 'grade'].map(shader));

  // ─── Photos: one texture array, layer = photo id ───────────────────────────
  if (photos.layers > gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)) throw new Error('too many photos for this GPU');
  const photoTexture = new THREE.DataArrayTexture(photos.data, photos.size, photos.size, photos.layers);
  photoTexture.colorSpace = THREE.NoColorSpace;
  photoTexture.minFilter = photoTexture.magFilter = THREE.LinearFilter;
  photoTexture.generateMipmaps = false;
  photoTexture.needsUpdate = true;

  // ─── Camera: the wall width exactly fills the horizontal field of view ─────
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const halfFov = THREE.MathUtils.degToRad(FOV / 2);
  const wall = { x: CFG.webgl.wallWidth, y: 1 };
  let camDistance = 1;

  // ─── Folds: surface light for the whole wall, once per frame ───────────────
  const foldTarget = new THREE.WebGLRenderTarget(768, 320, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter,
  });
  const foldPass = makePass(HEADER + noiseCode + foldsCode, {
    fold: { value: new THREE.Vector4() }, size: { value: new THREE.Vector2(768, 320) },
  });

  // ─── Simulation: state textures, one texel per particle, ping-pong ─────────
  const count = CFG.points;
  const side = Math.ceil(Math.sqrt(count));
  const stateTarget = () => new THREE.WebGLMultipleRenderTargets(side, side, 3, {
    type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false,
    magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter,
  });
  const state = [stateTarget(), stateTarget()];
  let current = 0;   // state[current] holds the last frame
  const u = {
    prevPos: { value: null }, prevVel: { value: null }, prevCol: { value: null },
    photos: { value: photoTexture }, folds: { value: foldTarget.texture },
    side: { value: side }, nPhotos: { value: photos.layers },
    wall: { value: new THREE.Vector4() }, blob: { value: new THREE.Vector4() }, shape: { value: new THREE.Vector4() },
    flow: { value: new THREE.Vector4() }, turb: { value: new THREE.Vector4() }, vol: { value: new THREE.Vector4() },
    sim: { value: new THREE.Vector4() }, misc: { value: new THREE.Vector4() },
    gathers: { value: Array.from({ length: MAX_PEOPLE }, () => new THREE.Vector4()) },
    winds: { value: Array.from({ length: MAX_PEOPLE }, () => new THREE.Vector4()) },
  };
  const simPass = makePass(HEADER + noiseCode + simCode, u);

  // ─── Sprites: one point per particle, positions read from the state ────────
  const [pointsVertex, pointsFragment] = pointsCode.split('//---- fragment');
  const pointsMaterial = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: HEADER + pointsVertex, fragmentShader: HEADER + pointsFragment,
    uniforms: { statePos: { value: null }, stateCol: { value: null }, side: { value: side }, pxScale: { value: 1 } },
    transparent: true, blending: THREE.NormalBlending, depthTest: false, depthWrite: false,
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const points = new THREE.Points(geometry, pointsMaterial);
  points.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(points);

  // ─── Colour grade: the scene goes to a half-float target, graded onto the canvas
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const gradePass = makePass(HEADER + gradeCode, {
    sceneTex: { value: sceneTarget.texture }, size: { value: new THREE.Vector2(1, 1) }, g: { value: new THREE.Vector4() },
  });
  const black = new THREE.Color(0x000000);
  const bufferSize = new THREE.Vector2();

  function resize() {
    const w = innerWidth, h = innerHeight;
    wall.x = CFG.webgl.wallWidth;
    wall.y = wall.x * h / w;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.getDrawingBufferSize(bufferSize);
    sceneTarget.setSize(bufferSize.x, bufferSize.y);
    gradePass.material.uniforms.size.value.copy(bufferSize);
    pointsMaterial.uniforms.pxScale.value = bufferSize.x / RENDER_WIDTH;
    camera.aspect = wall.x / wall.y;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfFov) / camera.aspect));
    camera.updateProjectionMatrix();
    camDistance = wall.x / 2 / Math.tan(halfFov);
    camera.position.set(0, 0, camDistance);
  }

  let restart = true;
  // One frame. time = flow time (s), people = people.js slots.
  function render(dt, time, people) {
    const f = CFG.webgl, p = CFG.people;
    renderer.setClearColor(black, 1);

    foldPass.material.uniforms.fold.value.set(wall.x, wall.y, time, 0);
    renderer.setRenderTarget(foldTarget);
    renderer.render(foldPass.scene, camera);

    u.wall.value.set(wall.x, wall.y, restart ? 1 : 0, 0);
    u.blob.value.set(f.blobs, f.blobFraction, f.blobSizeMin, f.blobSizeMax);
    u.shape.value.set(f.seed, f.warp, f.edgeDust, f.webAlpha);
    u.flow.value.set(time, f.drift, f.shimmer, f.imageCycle);
    u.turb.value.set(f.turbulence, f.depth, f.freeFraction, 0);
    u.vol.value.set(0, f.depthFog, camDistance, f.shading);
    u.sim.value.set(dt, f.response, f.damping, p.windDrag);
    u.misc.value.set(f.pointSize, 0, 0, 0);
    // written in place, no allocation
    people.forEach((s, k) => {
      u.gathers.value[k].set(s.x, s.y, s.gather, p.gatherRadius);
      u.winds.value[k].set(s.vx * p.windBoost, 0, s.wind, p.windRadius);
    });
    restart = false;

    const prev = state[current], next = state[1 - current];
    u.prevPos.value = prev.texture[0]; u.prevVel.value = prev.texture[1]; u.prevCol.value = prev.texture[2];
    renderer.setRenderTarget(next);
    renderer.render(simPass.scene, camera);
    current = 1 - current;

    pointsMaterial.uniforms.statePos.value = next.texture[0];
    pointsMaterial.uniforms.stateCol.value = next.texture[2];
    renderer.setRenderTarget(sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);

    gradePass.material.uniforms.g.value.set(f.vibrance, f.contrast, f.warmth, f.exposure);
    renderer.setRenderTarget(null);
    renderer.render(gradePass.scene, camera);
    // The photos are on the GPU now: drop the 223 MB source array from the JS heap (as particles.js does).
    if (photoTexture.image.data) photoTexture.image.data = null;
  }

  // wall position (m) → CSS pixels, for the debug overlay (the field is flat at z ≈ 0)
  const toScreen = (x, y) => [(x / wall.x + 0.5) * innerWidth, (0.5 - y / wall.y) * innerHeight];

  return { renderer, wall, count, resize, render, toScreen, backend: 'WebGL2' };
}
