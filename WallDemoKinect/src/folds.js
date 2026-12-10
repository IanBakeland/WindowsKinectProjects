// ─── The fold texture: surface light and fold height for the whole wall ─────
// Once per frame, 768 × 320 (TouchDesigner's glsl_folds). The folds only depend on the wall position, so a
// 245 760-texel texture replaces 8 noise calls per particle (400 000). Ported from TouchWall (src/wall/folds.js).
import * as THREE from 'three/webgpu';
import { uniform, uv, wgslFn } from 'three/tsl';
import { code } from './shaders.js';

export function createFolds(noise) {
  const target = new THREE.RenderTarget(768, 320, {
    type: THREE.HalfFloatType,   // the light term goes above 1, so 8 bit would clip it
    depthBuffer: false, generateMipmaps: false,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter,
  });
  const uFold = uniform(new THREE.Vector4());
  // fragmentNode writes the shader result straight into the texture: it is data, not a picture
  const material = new THREE.NodeMaterial();
  material.fragmentNode = wgslFn(code.folds, [noise])({ uv: uv(), fold: uFold });
  const quad = new THREE.QuadMesh(material);

  return {
    texture: target.texture,
    // wall = visible wall {x, y} (m), time = flow time
    update(renderer, wall, time) {
      uFold.value.set(wall.x, wall.y, time, 0);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(previous);
    },
  };
}
