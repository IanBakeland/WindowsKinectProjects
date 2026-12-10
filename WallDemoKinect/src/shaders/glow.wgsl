// Sprite for the web particles: a soft, luminous point.
//
// Port of /project1/particle_field/geo_particles/glsl_sphere (Particle_Web_Final), computed
// per pixel instead of read from a 64 x 64 texture (same formula). A bright core with a
// smooth falloff and a faint glow halo, so particles read as light rather than hard dots;
// a gentle light from the top-left keeps a hint of volume. No hard edge: neighbouring
// particles blend into a fluid surface where they are dense and stay separate where they
// are loose. The material particles keep the crisp lit sphere (sprite.wgsl).
//
// uv    = position inside the sprite quad (0..1)
// color = the particle colour (rgb + alpha) from the simulation
fn glow(uv: vec2f, color: vec4f) -> vec4f {
	let p = uv * 2.0 - 1.0;
	let r2 = dot(p, p);
	let core = exp(-r2 * 4.5);
	let halo = exp(-r2 * 1.4) * 0.3;
	let a = clamp(core + halo, 0.0, 1.0) * (1.0 - smoothstep(0.8, 1.0, sqrt(r2)));
	let n = vec3f(p, sqrt(max(1.0 - r2, 0.0)));
	let light = 0.85 + 0.3 * max(dot(n, normalize(vec3f(-0.45, 0.55, 0.70))), 0.0);
	return vec4f(vec3f(light) * color.rgb, a * color.a);
}
