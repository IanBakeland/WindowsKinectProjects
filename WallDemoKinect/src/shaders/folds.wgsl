// Fold field for the whole wall, computed once per frame into a texture.
//
// Port of /project1/particle_field/geo_particles/glsl_folds (pixel shader, 768 x 320,
// rgba16float in TouchDesigner). Meandering ridged folds in a gently warped space, like
// ruffled fabric. Every particle samples this texture at its wall position instead of
// evaluating 8 noise calls itself: 245 760 texels per frame instead of 400 000 particles.
//
// uv   = texel position 0..1 (v up, like TouchDesigner's vUV)
// fold = (wall width m, wall height m, time, unused)
// out  r = light term (slope lit from the top-left x cavity darkening, unclamped)
//      g = fold height (0 = crease, 1 = crest)
// snoise() comes from noise.wgsl (include).
fn folds(uv: vec2f, fold: vec4f) -> vec4f {
	let t = fold.z;
	let p = (uv - 0.5) * fold.xy;      // wall position (m)
	let w = 0.35 * vec2f(snoise(vec3f(p * 0.5, t * 0.025 + 11.0)),
	                     snoise(vec3f(p * 0.5 + 4.1, t * 0.025 + 11.0)));
	let q = p + w;
	let E = 0.018;
	let h = foldHeight(q, t);
	let hx = foldHeight(q + vec2f(E, 0.0), t);
	let hy = foldHeight(q + vec2f(0.0, E), t);
	let n = normalize(vec3f(-(hx - h) / E * 1.1, -(hy - h) / E * 1.1, 1.0));
	let L = normalize(vec3f(-0.5, 0.6, 0.62));
	let lam = max(dot(n, L), 0.0);
	let cavity = mix(0.18, 1.0, smoothstep(0.05, 0.7, h));
	return vec4f((0.12 + 1.25 * lam) * cavity, h, 0.0, 1.0);
}

// Two layers of ridged noise: 0 = crease, 1 = crest.
fn foldHeight(q: vec2f, t: f32) -> f32 {
	let r1 = 1.0 - abs(snoise(vec3f(q * 1.5, t * 0.035 + 5.0)));
	let r2 = 1.0 - abs(snoise(vec3f(q * 3.4 + 3.3, t * 0.05)));
	return 0.65 * r1 * r1 + 0.35 * r2 * r2;
}
