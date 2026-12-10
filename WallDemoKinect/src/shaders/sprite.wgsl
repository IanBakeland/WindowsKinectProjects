// Sprite for the material particles: a small, crisp lit sphere times the
// particle colour, so letters and materials stay sharp and readable (the web uses the soft
// glow.wgsl).
//
// Port of /project1/particle_field/geo_reveal/glsl_sphere and geo_concepts/glsl_sphere
// (pixel shaders, a 64x64 texture in TouchDesigner) combined with pointsprite_points, which
// multiplies that texture by each point's Color. Here the sphere is computed per pixel
// instead of being read from a texture: same formula, no texture needed.
//
// uv    = position inside the sprite quad (0..1, v up)
// color = the particle colour (rgb + alpha) from the simulation
fn sprite(uv: vec2f, color: vec4f) -> vec4f {
	let p = uv * 2.0 - 1.0;
	let r = length(p);
	let a = 1.0 - smoothstep(0.86, 1.0, r);           // crisp anti-aliased round edge
	let n = vec3f(p, sqrt(max(1.0 - r * r, 0.0)));    // sphere normal
	let L = normalize(vec3f(-0.45, 0.55, 0.70));      // light from top-left front
	let diff = max(dot(n, L), 0.0);
	let spec = pow(max(dot(reflect(-L, n), vec3f(0.0, 0.0, 1.0)), 0.0), 24.0) * 0.25;
	let c = 0.5 + 0.75 * diff + spec;
	return vec4f(vec3f(c) * color.rgb, a * color.a);
}
