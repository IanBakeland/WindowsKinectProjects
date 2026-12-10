// ─── The image chain after the particles (WebGPU) ───────────────────────────
// Ported from TouchWall (src/wall/compositor.js), without its innovation words:
//   render_wall → glsl_grade                       renderWall(): wallRT → grade.wgsl → gradeRT
//   render_reveal                                  renderReveal(): revealRT
//   over_particles2 → glsl_reveal                  composite.wgsl
//   bloom_blur → bloom_level → bloom_add           gaussianBlur() of that, × CFG.field.bloom, added
//   density_src → density_blur → fb_density        renderDensity(): density.wgsl → densityRT
// The graded wall is a texture of its own because the material particles take their colours from it in the
// same frame. The bloom runs at a 1280 px wide resolution (resolutionScale), so it looks the same on any screen.
import * as THREE from 'three/webgpu';
import { convertToTexture, screenUV, texture, uniform, uv, vec4, wgslFn } from 'three/tsl';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import { code } from './shaders.js';
import { RENDER_WIDTH } from './web.js';

const DENSITY_W = 192, DENSITY_H = 80;   // density_src resolution
const BLOOM_SIGMA = 10;   // bloom_blur filter size 22 px: gaussianBlur()'s kernel reaches 3 + 2 sigma pixels

const target = (w, h) => new THREE.RenderTarget(w, h, {
  type: THREE.HalfFloatType,   // light above 1 (bloom, lifted colours) must not clip
  depthBuffer: false, generateMipmaps: false,
});

// cut = the cut-out photos (library.js), hands = the hand data texture node (network.js)
export function createCompositor({ renderer, cut, hands }) {
  const wallRT = target(1, 1), gradeRT = target(1, 1), revealRT = target(1, 1);
  const densityRT = target(DENSITY_W, DENSITY_H);
  densityRT.texture.minFilter = densityRT.texture.magFilter = THREE.LinearFilter;

  // render_wall → glsl_grade
  const uGrade = uniform(new THREE.Vector4());
  const wallTex = texture(wallRT.texture);
  const gradeQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
  gradeQuad.material.fragmentNode = wgslFn(code.grade)({ sceneTex: wallTex, sceneSampler: wallTex, uv: uv(), g: uGrade });

  // density_src → density_blur
  const revealTex = texture(revealRT.texture);
  const densityQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
  densityQuad.material.fragmentNode = wgslFn(code.density)({
    wall: wallTex, wallSampler: wallTex, reveal: revealTex, revealSampler: revealTex, uv: uv(),
  });

  // over_particles2 → glsl_reveal → bloom
  const u = {
    view: uniform(new THREE.Vector4()), rev: uniform(new THREE.Vector4()),
    timing: uniform(new THREE.Vector4()), look: uniform(new THREE.Vector4()),
  };
  const uBloom = uniform(0);
  const gradeTex = texture(gradeRT.texture), cuts = texture(cut);
  const composed = convertToTexture(wgslFn(code.composite)({
    wall: gradeTex, wallSampler: gradeTex,
    cut: cuts, cutSampler: cuts,
    reveal: revealTex, revealSampler: revealTex,
    hands,
    uv: screenUV,
    ...u,
  }));
  const bloom = gaussianBlur(composed, null, BLOOM_SIGMA);
  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputNode = vec4(composed.rgb.add(bloom.rgb.mul(uBloom)), 1);

  function renderTo(rt, draw, alpha) {
    const previous = renderer.getRenderTarget(), clearAlpha = renderer.getClearAlpha();
    renderer.setClearAlpha(alpha);
    renderer.setRenderTarget(rt);
    draw();
    renderer.setRenderTarget(previous);
    renderer.setClearAlpha(clearAlpha);
  }

  return {
    wallTexture: gradeRT.texture,   // the graded wall, for the material particles
    densityTexture: densityRT.texture,

    // width, height = the drawing buffer in pixels (`composed` follows it by itself)
    resize(width, height) {
      for (const rt of [wallRT, gradeRT, revealRT]) rt.setSize(width, height);
      bloom.resolutionScale = RENDER_WIDTH / width;
    },

    // The web (black background), then its colour grade. f = CFG.field
    renderWall(scene, camera, f) {
      renderTo(wallRT, () => renderer.render(scene, camera), 1);
      uGrade.value.set(f.vibrance, f.contrast, f.warmth, f.exposure);
      renderTo(gradeRT, () => gradeQuad.render(renderer), 1);
    },

    // The transparent material layer
    renderReveal(scene, camera) {
      renderTo(revealRT, () => renderer.render(scene, camera), 0);
    },

    // wall = visible wall {x, y}, r = CFG.reveal, f = CFG.field
    render(wall, time, r, f) {
      u.view.value.set(0, 0, wall.x, wall.y);
      u.rev.value.set(r.size, r.lift, 0, time);
      u.timing.value.set(r.formTime, r.travel, r.release, 0);
      u.look.value.set(r.backing, 1, 0, 0);   // y = 1: the materials are on
      uBloom.value = f.bloom;
      pipeline.render();
    },

    // Last: this frame's density, read by the physics in the next frame
    renderDensity() {
      renderTo(densityRT, () => densityQuad.render(renderer), 1);
    },
  };
}
