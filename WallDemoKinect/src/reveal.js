// ─── The materials (WebGPU) ─────────────────────────────────────────────────
// At every standing person the material of that spot is built from its own particles, with the cut-out
// photo as the mould. Ported from TouchWall (src/wall/reveal.js), a port of
// /project1/particle_field/geo_reveal (Particle_Web_Final). Which material each person gets: materials.js.
import * as THREE from 'three/webgpu';
import { texture, uniform, wgslFn } from 'three/tsl';
import { code } from './shaders.js';
import { createPointCloud, noise, sim } from './web.js';

const revealStep = wgslFn(code.reveal, [noise, sim]);
const sprite = wgslFn(code.sprite);

// count = particles shared by all materials, cut / depth = texture arrays (library.js), wallTexture = the
// graded web of this frame (compositor.js: particles start in its colours), shared = as in web.js
export function createReveal({ count, cut, depth, wallTexture, shared }) {
  const u = {
    rev: uniform(new THREE.Vector4()), look: uniform(new THREE.Vector4()), form: uniform(new THREE.Vector4()),
    org: uniform(new THREE.Vector4()), relTime: uniform(0), vol: uniform(new THREE.Vector4()),
    sim: uniform(new THREE.Vector4()), phys: uniform(new THREE.Vector4()),
  };
  const cuts = texture(cut), depths = texture(depth), wall = texture(wallTexture);
  const cloud = createPointCloud({
    count,
    step: revealStep,
    inputs: {
      ...u, ...shared,
      cut: cuts, cutSampler: cuts,
      depth: depths, depthSampler: depths,
      wall, wallSampler: wall,
      densitySampler: shared.density,
    },
    sprite,
  });

  return {
    ...cloud,
    // r = CFG.reveal, f = CFG.field, ph = CFG.physics. As geo_reveal's glsl_sim: calmer flow, no repulsion,
    // 60 % of the wake.
    update({ r, f, ph, time, dt, camDistance }) {
      u.rev.value.set(r.size, r.lift, r.hands, time);
      u.look.value.set(r.pointSize, r.relief, r.tremble, camDistance);
      u.form.value.set(r.formTime, r.travel, r.reach, 0);   // w: a phone's tilt in TouchWall, none here
      u.org.value.set(r.organic, r.density, 0, 0);
      u.relTime.value = r.release;
      u.vol.value.set(r.volume, r.volumeDepth, 0, 0);
      u.sim.value.set(dt, f.response, f.damping, 0);
      u.phys.value.set(ph.flow * 0.2, 0, ph.wake * 0.6, time);
    },
  };
}
