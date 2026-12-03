// Colour grade for the material wall (last step before the output).
//
// Port of /project1/particle_field/glsl_grade (pixel shader).
// Vibrance lifts the colour of muted materials (stone, linen, metal) much more than
// already colourful ones, so neutral phases no longer look grey while saturated photos
// don't turn garish. A gentle S-curve adds contrast with black staying black; warmth
// and exposure are small final tweaks.
//
// sceneTex / sceneSampler = the rendered particles (pass the same texture node twice)
// uv                      = screen position 0..1
// g                       = (vibrance, contrast, warmth, exposure)
fn grade(sceneTex: texture_2d<f32>, sceneSampler: sampler, uv: vec2f, g: vec4f) -> vec4f {
	var c = textureSample(sceneTex, sceneSampler, uv).rgb;

	// exposure
	c *= 1.0 + g.w;

	// vibrance: boost saturation most where it is lowest
	let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
	let sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
	let boost = g.x * (1.0 - smoothstep(0.0, 0.6, sat));
	c = mix(vec3f(lum), c, vec3f(1.0 + boost + 0.25 * g.x));

	// warmth: a touch of warm light
	c *= vec3f(1.0 + g.z, 1.0, 1.0 - g.z);

	// contrast: soft S-curve, black stays black
	c = clamp(c, vec3f(0.0), vec3f(1.0));
	c = mix(c, c * c * (3.0 - 2.0 * c), vec3f(g.y));

	return vec4f(c, 1.0);
}
