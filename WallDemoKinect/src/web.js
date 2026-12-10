// ─── The web: the main particle field (WebGPU) ──────────────────────────────
// Ported from TouchWall (src/wall/particles.js, pointCloud.js), a port of the TouchDesigner project
// Particle_Web_Final: /project1/particle_field/geo_particles (glsl_field + glsl_sim → particles.wgsl +
// sim.wgsl, glsl_sphere → glow.wgsl, glsl_folds → folds.js).
// createPointCloud() is shared with the materials (reveal.js).
import * as THREE from 'three/webgpu';
import { Fn, If, instanceIndex, instancedArray, texture, uniform, uv, wgsl, wgslFn } from 'three/tsl';
import { code } from './shaders.js';
import { createFolds } from './folds.js';

export const FOV = 40;              // horizontal, degrees (TouchDesigner's cam_wall)
export const RENDER_WIDTH = 1280;   // point and blur sizes in the TouchDesigner project are pixels of a 1280 px render

// simplex noise and the shared physics, used by every particle shader (one copy each)
export const noise = wgsl(code.noise);
export const sim = wgsl(code.sim);
const particleStep = wgslFn(code.particles, [noise, sim]);
const glow = wgslFn(code.glow);

// count = number of particles, photo / cut = texture arrays (library.js), shared = what every particle system
// reads (particles.js): uniforms { view, touchA, touchB }, zoneData, hands (network.js), density
export function createWeb({ count, photo, cut, shared }) {
  // one uniform per vec4 of the GLSL originals (see the header of particles.wgsl)
  const u = {
    wall: uniform(new THREE.Vector4()), blob: uniform(new THREE.Vector4()), shape: uniform(new THREE.Vector4()),
    flow: uniform(new THREE.Vector4()), turb: uniform(new THREE.Vector4()), vol: uniform(new THREE.Vector4()),
    sim: uniform(new THREE.Vector4()), phys: uniform(new THREE.Vector4()), misc: uniform(new THREE.Vector4()),
    stream: uniform(new THREE.Vector4()),   // filaments into a hand: off in TouchDesigner too, so always 0
  };
  const photos = texture(photo), cuts = texture(cut);
  const folds = createFolds(noise);
  const foldTex = texture(folds.texture);
  const cloud = createPointCloud({
    count,
    step: particleStep,
    inputs: {
      ...u, ...shared,
      photos, photosSampler: photos,   // wgslFn needs the same texture node for a texture and its sampler
      cut: cuts, cutSampler: cuts,
      folds: foldTex, foldsSampler: foldTex,
      densitySampler: shared.density,
    },
    sprite: glow,
  });
  let restart = true;

  return {
    ...cloud,
    // Copy parameters into the uniforms and render this frame's fold texture (before renderer.compute()).
    // f = CFG.field, ph = CFG.physics, wall = visible wall {x, y} (m)
    update({ renderer, f, ph, wall, time, dt, camDistance }) {
      folds.update(renderer, wall, time);
      u.wall.value.set(wall.x, wall.y, restart ? 1 : 0, 0);
      u.blob.value.set(f.blobs, f.blobFraction, f.blobSizeMin, f.blobSizeMax);
      u.shape.value.set(f.seed, f.warp, f.edgeDust, f.webAlpha);
      u.flow.value.set(time, f.drift, f.shimmer, f.imageCycle);
      u.turb.value.set(f.turbulence, f.depth, f.freeFraction, 0);
      u.vol.value.set(0, f.depthFog, camDistance, f.shading);
      u.sim.value.set(dt, f.response, f.damping, 0);   // orbit around a hand: off, as in TouchDesigner
      u.phys.value.set(ph.flow, ph.repulsion, ph.wake, time);
      u.misc.value.set(f.pointSize, f.edgeFray, 1, f.photoBackground);   // z = 1: the materials are on
      restart = false;
    },
  };
}

// GPU state, one compute step per frame and the sprites that draw it.
// count = particles, step = wgslFn of the system (returns mat4x4f: position + size, velocity + blobW, colour),
// inputs = its other parameters by name, sprite = wgslFn of the point look (uv, color).
export function createPointCloud({ count, step, inputs, sprite }) {
  const pos = instancedArray(count, 'vec4');   // xyz = position (m), w = point size (px)
  const vel = instancedArray(count, 'vec4');   // xyz = velocity (m/s), w = blobW
  const col = instancedArray(count, 'vec4');   // rgba
  const compute = Fn(() => {
    const i = instanceIndex;
    // threads run in groups of 64, so the last group has threads past the end of the buffers
    If(i.lessThan(count), () => {
      const out = step({ id: i, prevP: pos.element(i), prevV: vel.element(i), prevC: col.element(i), ...inputs }).toVar();
      pos.element(i).assign(out.element(0));
      vel.element(i).assign(out.element(1));
      col.element(i).assign(out.element(2));
    });
  })().compute(count);

  // Fixed size in pixels: with sizeAttenuation off, three multiplies the scale by the view depth, so scale s
  // covers s / (2 tan(hfov / 2)) of the screen width.
  const posAttr = pos.toAttribute();
  const material = new THREE.SpriteNodeMaterial({
    transparent: true, blending: THREE.NormalBlending, depthTest: false, depthWrite: false,
  });
  material.sizeAttenuation = false;
  material.positionNode = posAttr.xyz;
  material.scaleNode = posAttr.w.mul(2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) / RENDER_WIDTH);
  material.colorNode = sprite({ uv: uv(), color: col.toAttribute() });
  const mesh = new THREE.Sprite(material);
  mesh.count = count;
  mesh.frustumCulled = false;
  return { mesh, compute };
}
