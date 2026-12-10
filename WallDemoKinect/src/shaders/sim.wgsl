// Physics shared by every particle system of the wall (web, materials), plus the
// helpers they all use. Included through wgslFn(code, [noise, sim]); it has no main function.
//
// Port of /project1/particle_field/geo_*/glsl_sim (one identical GLSL POP in each of the
// four geometry COMPs of Particle_Web_Final). Each system passes its own amounts (sim, phys),
// exactly as the uSim / uPhys expressions on its POP do.
//
// Each particle is pulled to its target by a slow, soft, damped spring, so it eases in and
// out, keeps its own inertia and catches up gradually instead of tracking rigidly. On top:
//   - inertia: with damping below 1 particles overshoot their target a little and settle back
//   - fluid flow: a slowly turning curl-noise field bends every trajectory
//   - repulsion: last frame's blurred particle density (density texture) acts like pressure,
//     so particles spread out of crowded spots instead of passing through each other
//   - wake: a person walking past drags nearby particles along and leaves a turbulent wake
// Colours and sizes ease toward their target too, so nothing changes abruptly.
//
// Wall textures (density, wall image) are rendered by the camera: row 0 is the TOP of the
// wall. The maths here uses v up like TouchDesigner, so lookups flip v (wallTex, densityAt).

const MAX_TOUCHES = 8;     // must match MAX_PEOPLE in src/config.js (a "touch" here is a person)
const MAX_ZONES = 6;       // the zone rows of zoneData (TouchWall's phones; always empty here)
const COLOR_TIME = 0.7;    // seconds for a colour change to settle (avg)

// Zone data texture rows (particles.js: always empty here, this wall has no phones).
fn zone(data: texture_2d<f32>, z: i32) -> vec4f {
	return textureLoad(data, vec2i(z, 0), 0);
}

fn zoneInfo(data: texture_2d<f32>, z: i32) -> vec4f {
	return textureLoad(data, vec2i(z, 1), 0);
}

fn hashU(xIn: u32) -> u32 {
	var x = xIn;
	x ^= x >> 16u;
	x *= 0x7feb352du;
	x ^= x >> 15u;
	x *= 0x846ca68bu;
	x ^= x >> 16u;
	return x;
}

// Random 0..1 per (element, salt) without seed (glsl_sim).
fn simRnd(i: u32, salt: u32) -> f32 {
	return f32(hashU((i * 0x9E3779B9u) ^ hashU(salt))) / 4294967295.0;
}

// Texture coordinate of a wall position (m). view = (camera x, camera y, wall w, wall h).
fn wallTex(p: vec2f, view: vec4f) -> vec2f {
	let uv = (p - view.xy) / view.zw + 0.5;
	return vec2f(uv.x, 1.0 - uv.y);
}

// The touch uniforms: touchA / touchB hold touches 0..3 / 4..7 as matrix columns
// (x, y, strength, radius).
fn unpackTouches(touchA: mat4x4f, touchB: mat4x4f) -> array<vec4f, 8> {
	return array<vec4f, 8>(touchA[0], touchA[1], touchA[2], touchA[3],
	                       touchB[0], touchB[1], touchB[2], touchB[3]);
}

// One physics step toward this frame's target.
//   prevP = (position, size), prevV = (velocity, blobW), prevC = colour: last frame
//   tgt, targetCol, targetSz, blobW: this frame's target (blobW 2 = restarts on a path,
//   3 = a letter, followed exactly)
//   sim  = (frame time, response speed, damping, orbit strength)
//   phys = (fluid flow, repulsion, hand wake, time)
//   view = (camera x, camera y, wall width, wall height), for the density lookups
//   hands = per-frame hand data (network.js); row 2 = per person (vx, vy (m/s), wind 0..1, wake radius (m))
// Returns the new state: column 0 = (position, size), 1 = (velocity, blobW), 2 = colour.
fn springStep(
	id: u32, prevP: vec4f, prevV: vec4f, prevC: vec4f,
	tgt: vec3f, targetCol: vec4f, targetSz: f32, blobW: f32,
	sim: vec4f, phys: vec4f, view: vec4f,
	touchesIn: array<vec4f, 8>, hands: texture_2d<f32>, zoneData: texture_2d<f32>,
	density: texture_2d<f32>, densitySampler: sampler
) -> mat4x4f {
	var touches = touchesIn; // a var: indexed with a loop counter below
	var p = prevP.xyz;
	var v = prevV.xyz;
	// explicit Euler steps: a long frame would overshoot the spring, so never step more than 1/30 s
	let dt = clamp(sim.x, 0.0, 1.0 / 30.0);

	// energy of nearby filter events (trigger -> acceleration -> redistribution ->
	// formation -> settle): springs get quicker and less damped, so particles
	// overshoot and swirl before they settle
	var E = 0.0;
	for (var z = 0; z < MAX_ZONES; z++) {
		let Z = zone(zoneData, z);
		if (Z.w <= 0.001) {
			continue;
		}
		let info = zoneInfo(zoneData, z);
		let age = info.y;
		// info.w = energy scale: 1 for a subcategory, Product Energy for a product (particles.js)
		let en = smoothstep(0.0, 0.6, age) * (1.0 - smoothstep(2.5, 9.0, age)) * Z.w * info.w;
		let d = p.xy - Z.xy;
		E = max(E, en * exp(-dot(d, d) / (2.5 * Z.z * 2.5 * Z.z)));
	}

	// natural frequency (rad/s): slow, and every particle a bit different
	let w = mix(0.8, 2.0, simRnd(id, 1u)) * sim.y * (1.0 + 0.7 * E);
	let zeta = sim.z * (1.0 - 0.45 * E);
	var acc = (tgt - p) * (w * w) - v * (2.0 * zeta * w);

	// faint orbit: a soft sideways drift around each hand
	if (sim.w > 0.0) {
		for (var k = 0; k < MAX_TOUCHES; k++) {
			let T = touches[k];
			if (T.z <= 0.001) {
				continue;
			}
			let d = p.xy - T.xy;
			let dist = max(length(d), 0.03);
			let s = T.z * T.z * (3.0 - 2.0 * T.z);
			let fall = exp(-(dist * dist) / (1.8 * T.w * 1.8 * T.w)) * s;
			let dir = select(-1.0, 1.0, k % 2 == 0);
			let side = vec2f(-d.y, d.x) / dist * fall * sim.w * 0.04 * (0.5 + simRnd(id, 2u)) * dir;
			acc += vec3f(side, 0.0);
		}
	}

	// fluid flow: curl of a slowly evolving noise field, scaled with the spring (w * w) so
	// neighbours shift together: a coherent deformation of the whole structure, no blur
	if (phys.x > 0.0) {
		let tt = phys.w * 0.05;
		let q = p.xy * 0.7;
		let e = 0.05;
		let n0 = snoise(vec3f(q, tt));
		let ny = snoise(vec3f(q + vec2f(0.0, e), tt));
		let nx = snoise(vec3f(q + vec2f(e, 0.0), tt));
		let curl = vec2f(ny - n0, -(nx - n0)) / e;
		acc += vec3f(curl * phys.x * 0.12 * (w * w), 0.0);
	}
	// particle-to-particle pressure from the density of the last frame
	if (phys.y > 0.0) {
		let duv = (p.xy - view.xy) / view.zw + 0.5;
		let px = 1.0 / vec2f(textureDimensions(density, 0));
		let dx = densityAt(density, densitySampler, duv + vec2f(px.x * 2.0, 0.0))
		       - densityAt(density, densitySampler, duv - vec2f(px.x * 2.0, 0.0));
		let dy = densityAt(density, densitySampler, duv + vec2f(0.0, px.y * 2.0))
		       - densityAt(density, densitySampler, duv - vec2f(0.0, px.y * 2.0));
		acc -= vec3f(vec2f(dx, dy) * phys.y * 1.5 * (w * w), 0.0);
	}
	// wake: a person walking past drags particles along, with turbulence. TouchWall gated this
	// on the touch strength (a hand on the wall); here a walker has no gather strength, so the
	// wind (people.js) and the wake radius come per person from row 2 of the hand data.
	if (phys.z > 0.0) {
		for (var k = 0; k < MAX_TOUCHES; k++) {
			let H = textureLoad(hands, vec2i(k, 2), 0);
			if (H.z <= 0.001) {
				continue;
			}
			let hv = H.xy;
			let sp = length(hv);
			if (sp < 0.02) {
				continue;
			}
			let d = p.xy - touches[k].xy;
			let fall = exp(-dot(d, d) / (2.0 * H.w * H.w)) * H.z;
			let tw = vec2f(snoise(vec3f(p.xy * 3.0, phys.w * 0.6)), snoise(vec3f(p.xy * 3.0 + 7.0, phys.w * 0.6)));
			acc += vec3f((hv * 2.5 + tw * sp * 3.0) * fall * phys.z, 0.0);
			// a fast hand also pushes particles aside (they keep that momentum)
			acc += vec3f(normalize(d + 1e-4) * smoothstep(0.4, 1.5, sp) * fall * phys.z * 2.0, 0.0);
			acc.z += tw.x * sp * fall * phys.z;
		}
	}

	// swirling turbulence during an event
	acc += vec3f(2.0 * E * vec2f(snoise(vec3f(p.xy * 1.8, 0.0)), snoise(vec3f(p.xy * 1.8, 5.0))), 0.0);

	v += acc * dt;
	p += v * dt;

	// after a reset or a big jump (seed change) snap instead of flying across
	if (length(tgt - p) > 2.5) {
		p = tgt;
		v = vec3f(0.0);
	}
	// particles that restart at the far end of their path (filaments, streams out of the
	// hand) jump there instead of visibly flying back
	let onPath = blobW > 1.5 && prevV.w > 1.5;
	if (onPath && length(tgt - p) > 0.45) {
		p = tgt;
		v = vec3f(0.0);
	}
	// moving letters (blobW 3) follow their target exactly: their own path is already
	// smooth, and a spring would smear a moving word into a streak
	if (blobW > 2.5) {
		p = tgt;
		v = vec3f(0.0);
	}

	// colours, alpha and size ease toward their target: small changes follow almost at
	// once so textures stay sharp; big jumps (new photo, a hand) dissolve slowly
	let diff = length(targetCol - prevC);
	let ct = mix(0.06, COLOR_TIME * mix(0.7, 1.3, simRnd(id, 3u)), smoothstep(0.06, 0.35, diff));
	let kc = 1.0 - exp(-dt / ct);
	let outCol = mix(prevC, targetCol, vec4f(kc));
	let outSize = mix(prevP.w, targetSz, kc);

	return mat4x4f(vec4f(p, outSize), vec4f(v, blobW), outCol, vec4f(0.0));
}

// Red channel of the density texture at a v-up wall coordinate (TouchDesigner reads .r).
fn densityAt(tex: texture_2d<f32>, smp: sampler, uv: vec2f) -> f32 {
	return textureSampleLevel(tex, smp, vec2f(uv.x, 1.0 - uv.y), 0.0).r;
}
