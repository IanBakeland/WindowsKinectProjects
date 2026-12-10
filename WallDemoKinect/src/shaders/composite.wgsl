// Composite of the web and the material particles (the last step before the output; bloom
// is added after this in compositor.js).
//
// Port of /project1/particle_field/glsl_reveal + glsl_halo (Particle_Web_Final): the material
// particles over the wall. The wall behind each material's silhouette darkens a little (soft
// and grainy, so it reads as a calmer patch of web, not a hole), then the material particles
// go on top.
// Left out: the "Sharp Image Overlay" comparison mode (off in TouchDesigner), and TouchWall's
// innovation words with their name halo (this wall shows no text).
//
// wall      = the graded web (grade.wgsl)
// cut       = the cut-out photos (premultiplied, v up, layer = photo id)
// reveal    = the rendered material particles (premultiplied, transparent background)
// hands     = per-frame hand data (network.js): row 0 = (x, y, strength, photo id or -1),
//             row 1 = (age (s), rel (s))
// uv        = screen position 0..1 (v down)
// view      = (camera x, camera y, wall width, wall height) in meters
// rev       = (shape size (m), lift above hand (0..1 of size), unused, time)
// timing    = (formation time (s), travel time (s), release time (s), unused)
// look      = (backing darkness, reveal on 0/1, unused, unused)
fn composite(
	wall: texture_2d<f32>,
	wallSampler: sampler,
	cut: texture_2d_array<f32>,
	cutSampler: sampler,
	reveal: texture_2d<f32>,
	revealSampler: sampler,
	hands: texture_2d<f32>,
	uv: vec2f,
	view: vec4f,
	rev: vec4f,
	timing: vec4f,
	look: vec4f
) -> vec4f {
	var col = textureSample(wall, wallSampler, uv).rgb;
	// every sample before any branch: WGSL only allows textureSample in uniform control flow
	let rv = textureSample(reveal, revealSampler, uv);

	if (look.y > 0.5) {
		let halfW = view.zw * 0.5;
		let vUp = vec2f(uv.x, 1.0 - uv.y);
		let p = (vUp - 0.5) * view.zw + view.xy;   // wall position (m), z = 0
		// pixels of a 1280 px wide render, as in TouchDesigner (the grain size depends on it)
		let dims = vec2f(textureDimensions(wall, 0));
		let px = vUp * vec2f(1280.0, 1280.0 * dims.y / dims.x);
		let t = rev.w;

		for (var k = 0; k < MAX_HANDS; k++) {
			let R = textureLoad(hands, vec2i(k, 0), 0);
			if (R.w < 0.0) {
				continue;
			}
			// follows the particles: grows while they arrive, shrinks while they flow back
			// out - never a dark patch before the material is there
			let ar = textureLoad(hands, vec2i(k, 1), 0).xy;
			let formed = smoothstep(0.15, 1.0, ar.x / max(timing.x + timing.y, 0.1));
			let left = select(1.0, 1.0 - smoothstep(0.0, 0.8, ar.y / max(timing.z, 0.1)), ar.y > 0.0);
			let appear = formed * left;
			if (appear <= 0.001) {
				continue;
			}

			let S = min(rev.x, min(view.z, view.w) * 0.95);
			let c = clamp(R.xy + vec2f(0.0, rev.y * S), -halfW + S * 0.5, halfW - S * 0.5);
			let q = (p - c) / S + 0.5;
			if (any(q < vec2f(-0.08)) || any(q > vec2f(1.08))) {
				continue;
			}
			let wide = blurCut(cut, cutSampler, clamp(q, vec2f(0.0), vec2f(1.0)), R.w, 0.05);

			// darken the wall behind the silhouette so the material reads clearly
			let grain = 0.75 + 0.25 * hash12(floor(px / 3.0) + floor(t * 4.0));
			col *= 1.0 - smoothstep(0.15, 0.75, wide.a) * look.x * appear * grain;
		}
	}
	// the material particles (Over TOP, premultiplied) on top of the wall
	col = col * (1.0 - rv.a) + rv.rgb;
	return vec4f(col, 1.0);
}

const MAX_HANDS = 8;   // columns in row 0 of the hand data (one per material slot)

fn hash12(p: vec2f) -> f32 {
	var p3 = fract(vec3f(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}

// blurred alpha / colour of the material around q (radius r in 0..1 units)
fn blurCut(cut: texture_2d_array<f32>, smp: sampler, q: vec2f, layer: f32, r: f32) -> vec4f {
	let l = i32(layer + 0.5);
	var acc = textureSampleLevel(cut, smp, q, l, 0.0);
	for (var i = 0; i < 10; i++) {
		let a = f32(i) * 0.6283185 + 0.3;
		let o = vec2f(cos(a), sin(a)) * r * select(0.55, 1.0, i % 2 == 0);
		acc += textureSampleLevel(cut, smp, clamp(q + o, vec2f(0.0), vec2f(1.0)), l, 0.0);
	}
	return acc / 11.0;
}
