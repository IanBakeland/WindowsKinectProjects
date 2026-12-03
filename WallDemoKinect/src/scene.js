// ─── The Data Web scene ─────────────────────────────────────────────────────
// Everything drawn with WebGL: the renderer and camera, the materials ("nodes") laid out as clouds with
// filaments between them, and ~200,000 particles simulated on the GPU.
//
// Why on the GPU: 200k particles × 60 fps is far too much work for JavaScript. GPUComputationRenderer keeps
// every particle's position and velocity as one pixel of a float texture (448 × 448 ≈ 200k pixels) and
// updates all of them in parallel with the shaders in shaders.js. Two copies of each texture are swapped
// every frame ("ping-pong"), because a shader cannot read and write the same texture at once.
import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';
import { CFG, MAX_HANDS } from './config.js';
import { CATEGORIES } from './materials.js';
import { LC } from './palette.js';
import { mulberry32 } from './util.js';
import { velocityShader, positionShader, pointsVertexShader, pointsFragmentShader } from './shaders.js';

// Seeded randomness: the web has the same shape on every start and after a watchdog restart.
// The ORDER of the rand() calls in this file is part of the layout: reordering them changes the web.
const rand = mulberry32(CFG.seed);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand());

// ─── Renderer + camera ──────────────────────────────────────────────────────
export const canvas = document.getElementById('gl');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));   // cap at 2: more pixels cost fill rate, not sharpness
renderer.setSize(innerWidth, innerHeight, false);
renderer.setClearColor(0x000000, 0);                      // transparent: the CSS gradient is the background
const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 10;
// Half the visible width and height in world units at z = 0, the plane the web lives on.
// Screen-space input (mouse, camera, Kinect) is mapped into this box. halfW follows the window's aspect ratio.
export const view = { halfH: Math.tan(THREE.MathUtils.degToRad(20)) * 10, halfW: 0 };
view.halfW = view.halfH * camera.aspect;

// ─── The web: materials as clouds, links as filaments ───────────────────────
// Categories sit side by side across the screen; each material is a small cloud near its category.
export const nodes = [];
CATEGORIES.forEach((c, ci) => {
  c.color = c.colors[CFG.theme];
  c.col = new THREE.Color(c.color);
  const cx = (-0.78 + 1.56 * (ci + 0.5) / CATEGORIES.length) * view.halfW;
  const cy = (rand() - 0.5) * view.halfH * 0.45;
  for (const [name, desc, image] of c.items) {
    nodes.push({
      name, desc, image, cat: ci, mem: 0, heat: 0, opens: 0,
      pos: new THREE.Vector3(cx + gauss() * view.halfW * 0.08, cy + gauss() * view.halfH * 0.16, gauss() * 0.8),
      sigma: 0.35 + rand() * 0.35,
    });
  }
});
// Each material links to its 2 nearest neighbours (no duplicates). 33 nodes, so O(n²) once at start is fine.
const links = [];
nodes.forEach((n, i) => {
  nodes.map((m, j) => [j, n.pos.distanceTo(m.pos)]).filter(([j]) => j !== i)
    .sort((a, b) => a[1] - b[1]).slice(0, 2)
    .forEach(([j]) => { if (!links.some(l => l[0] === j && l[1] === i)) links.push([i, j]); });
});

// ─── GPU simulation ─────────────────────────────────────────────────────────
const SIZE = CFG.size;
export const COUNT = SIZE * SIZE;
const gpu = new GPUComputationRenderer(SIZE, SIZE, renderer);
const pos0 = gpu.createTexture(), vel0 = gpu.createTexture();
// Home texture: every particle's rest position (xyz) and the index of the material it belongs to (w).
// 75% of the particles sit in a material's cloud, 25% along a filament between two linked materials.
const homeData = new Float32Array(COUNT * 4);
for (let i = 0; i < COUNT; i++) {
  let x, y, z, mi;
  if (rand() > CFG.filamentShare) {
    mi = rand() * nodes.length | 0;
    const n = nodes[mi];
    x = n.pos.x + gauss() * n.sigma * 1.3; y = n.pos.y + gauss() * n.sigma; z = n.pos.z + gauss() * n.sigma;
  } else {
    const [a, b] = links[rand() * links.length | 0], t = rand();
    const A = nodes[a].pos, B = nodes[b].pos;
    mi = t < 0.5 ? a : b;
    x = A.x + (B.x - A.x) * t + gauss() * 0.09;
    y = A.y + (B.y - A.y) * t + gauss() * 0.09;
    z = A.z + (B.z - A.z) * t + gauss() * 0.09;
  }
  homeData.set([x, y, z, mi], i * 4);
  pos0.image.data.set([x, y, z, rand()], i * 4);          // w = per-particle seed
  vel0.image.data.set([0, 0, 0, 0], i * 4);               // w = attachment to a hand
}
const homeTex = new THREE.DataTexture(homeData, SIZE, SIZE, THREE.RGBAFormat, THREE.FloatType);
homeTex.needsUpdate = true;

const velVar = gpu.addVariable('textureVelocity', velocityShader(MAX_HANDS), vel0);
const posVar = gpu.addVariable('texturePosition', positionShader, pos0);
gpu.setVariableDependencies(velVar, [posVar, velVar]);
gpu.setVariableDependencies(posVar, [posVar, velVar]);
// Uniforms of the velocity shader: hands.js writes the hand slots into these every frame.
export const simUniforms = velVar.material.uniforms;
Object.assign(simUniforms, {
  uTime: { value: 0 }, uDt: { value: 0.016 }, tHome: { value: homeTex },
  uHand: { value: Array.from({ length: MAX_HANDS }, () => new THREE.Vector4()) },
  uHandVel: { value: Array.from({ length: MAX_HANDS }, () => new THREE.Vector3()) },
  uPinch: { value: new Array(MAX_HANDS).fill(0) },
  uFold: { value: CFG.fold }, uFoldScale: { value: CFG.foldScale }, uFoldSpeed: { value: CFG.foldSpeed },
  uNoiseScale: { value: CFG.noiseScale }, uNoiseSpeed: { value: CFG.noiseSpeed }, uFlow: { value: CFG.flow },
  uHomeK: { value: CFG.homeK }, uDrag: { value: CFG.drag }, uMaxSpeed: { value: CFG.maxSpeed },
  uRadius: { value: CFG.handRadius }, uGrab: { value: CFG.grab }, uRelease: { value: CFG.release },
  uFollowK: { value: CFG.followK }, uStir: { value: CFG.stir },
  uOrbitOpen: { value: CFG.orbitOpen }, uOrbitPinch: { value: CFG.orbitPinch },
});
Object.assign(posVar.material.uniforms, { uDt: { value: 0.016 } });
// null when fine; an error message when the GPU cannot do float render targets (the watchdog then restarts,
// and main.js falls back to a smaller particle grid after repeated GPU failures).
export const gpuError = gpu.init();

// ─── Particle rendering ─────────────────────────────────────────────────────
// One point per particle. 'ref' is the particle's pixel in the simulation textures; positions come from
// the texture in the vertex shader, so the position attribute below is only a placeholder.
const geo = new THREE.BufferGeometry();
const refs = new Float32Array(COUNT * 2), rnds = new Float32Array(COUNT);
for (let i = 0; i < COUNT; i++) {
  refs[i * 2] = (i % SIZE + 0.5) / SIZE;
  refs[i * 2 + 1] = (Math.floor(i / SIZE) + 0.5) / SIZE;
  rnds[i] = rand();
}
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
geo.setAttribute('ref', new THREE.BufferAttribute(refs, 2));
geo.setAttribute('rnd', new THREE.BufferAttribute(rnds, 1));

export const pointsMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, depthTest: false,
  uniforms: {
    tPos: { value: null }, tVel: { value: null }, tHome: { value: homeTex },
    uSize: { value: CFG.pointSize }, uPR: { value: renderer.getPixelRatio() },
    uMatColor: { value: nodes.map(n => CATEGORIES[n.cat].col) },   // same Color objects: a theme switch updates them
    uMem: { value: nodes.map(() => 0) },
    uShadow: { value: new THREE.Color(LC.noirIvoire) },
    uLight: { value: new THREE.Color('#f7f2e4') },
    uShadowMix: { value: 0.3 }, uBoost: { value: 1.15 },
  },
  vertexShader: pointsVertexShader(nodes.length),
  fragmentShader: pointsFragmentShader,
});
const points = new THREE.Points(geo, pointsMat);
points.frustumCulled = false;   // the geometry's placeholder positions say nothing about where particles really are
scene.add(points);

// One simulation step and one draw. Called once per frame by the main loop (app.js).
export function renderWeb(dt, time) {
  simUniforms.uTime.value = time; simUniforms.uDt.value = dt;
  posVar.material.uniforms.uDt.value = dt;
  gpu.compute();
  pointsMat.uniforms.tPos.value = gpu.getCurrentRenderTarget(posVar).texture;
  pointsMat.uniforms.tVel.value = gpu.getCurrentRenderTarget(velVar).texture;
  renderer.render(scene, camera);
}

export function resizeScene() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  view.halfW = view.halfH * camera.aspect;
  renderer.setSize(innerWidth, innerHeight, false);
}
