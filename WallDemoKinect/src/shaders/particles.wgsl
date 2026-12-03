// Particle field + physics for the Data Web wall, one step per frame.
//
// Simplified from ThreeToTouchDesigner (src/wall/shaders/particles.wgsl), itself a port of the
// TouchDesigner project AW_materiaalmuur.9.toe: drifting forms coloured by product photos over a faint
// web of currents. Touches, phone zones and filaments are gone; people in front of the Kinect drive it:
//   standing still -> gather: the material under the person assembles into a dense shape there
//   walking past   -> wind:   particles around the person are dragged along with them (sim part below)
//
// Called from src/particles.js through wgslFn(). The main function must stay FIRST in this file
// (wgslFn parses the first declaration); helpers follow below. snoise() comes from noise.wgsl.
//
// Inputs (wall meters, wall centred on 0, y up, z = depth toward the camera):
//   id                 particle index
//   prevP              last frame: xyz = position, w = point size (px at 1280 wide)
//   prevV              last frame: xyz = velocity, w = core (how central in its form)
//   prevC              last frame: rgba colour
//   wall    = (wall width, wall height, restart 0/1, unused)
//   blob    = (form count, fraction of points in forms, radius min, radius max)
//   shape   = (seed, warp strength, edge dust, web brightness)
//   flow    = (time, form drift (m), shimmer, image cycle (s))
//   turb    = (3D turbulence, depth range (m), free particle fraction, unused)
//   vol     = (unused, depth fade, camera distance, shading)
//   sim     = (frame time, response speed, damping, wind drag (1/s))
//   misc    = (point size (px), unused, unused, unused)
//   gatherA = people 0..3, gatherB = people 4..7, one column each: (x, y, gather 0..1, radius)
//   windA / windB = the same people: (vx (m/s on the wall), unused, wind 0..1, radius)
//   photos  = 2D texture array, layer = photo id (photos.csv order)
//   folds   = fold texture from folds.wgsl (r = light, g = height), v up
// Output columns: 0 = (position, size), 1 = (velocity, core), 2 = colour, 3 = unused.
fn particleStep(
	id: u32,
	prevP: vec4f,
	prevV: vec4f,
	prevC: vec4f,
	wall: vec4f,
	blob: vec4f,
	shape: vec4f,
	flow: vec4f,
	turb: vec4f,
	vol: vec4f,
	sim: vec4f,
	misc: vec4f,
	gatherA: mat4x4f,
	gatherB: mat4x4f,
	windA: mat4x4f,
	windB: mat4x4f,
	photos: texture_2d_array<f32>,
	photosSampler: sampler,
	folds: texture_2d<f32>,
	foldsSampler: sampler
) -> mat4x4f {
	var gathers = array<vec4f, 8>(gatherA[0], gatherA[1], gatherA[2], gatherA[3],
	                              gatherB[0], gatherB[1], gatherB[2], gatherB[3]);
	var winds = array<vec4f, 8>(windA[0], windA[1], windA[2], windA[3],
	                            windB[0], windB[1], windB[2], windB[3]);
	let seed = u32(shape.x * 7919.0);

	// ------------------------------------------------------------------
	// field: where does this particle want to be, in which colour?
	// ------------------------------------------------------------------
	let t = flow.x;
	let nPhotos = max(textureNumLayers(photos), 1u);
	let nF = clamp(u32(blob.x), 1u, MAX_FORMS);
	let halfW = wall.xy * 0.5;
	let depth = turb.y;
	let uPoint = misc.x;

	// build all forms once for this point
	var forms: array<Form, 8>;
	for (var k = 0u; k < nF; k++) {
		forms[k] = makeForm(k, nF, nPhotos, t, wall.xy, blob, flow, turb, seed);
	}

	var p0: vec2f;      // position before warp: decides weights and photo coords
	var z0: f32;        // depth before turbulence
	var alpha: f32;
	var core: f32;
	var edge = 0.0;
	var own = -1;

	if (rnd(id, 1u, seed) < blob.y) {
		// --- point inside one of the forms ---
		own = i32(min(u32(rnd(id, 2u, seed) * f32(nF)), nF - 1u));
		let f = forms[own];
		var lg = gauss2(id, 3u, seed) * SIGMA;
		let g = length(lg) / SIGMA;                       // distance in sigmas
		// swirl: points circle their form, inner ones a bit faster
		let sw = t * (0.05 + 0.04 * rnd(id, 9u, seed)) / (0.6 + 0.4 * g);
		let cs = cos(sw);
		let sn = sin(sw);
		lg = mat2x2f(cs, sn, -sn, cs) * lg;
		p0 = f.c + f.rot * (lg * f.st * f.r);
		// forms have volume: a lens, thickest at the core, and each form slowly tilts
		let lens = sqrt(max(1.0 - g * g / 9.0, 0.0));
		z0 = f.z + (rnd(id, 15u, seed) * 2.0 - 1.0) * depth * (0.18 * lens + 0.25 * smoothstep(1.0, 2.5, g));
		let tilt = 0.22 * vec2f(sin(t * 0.05 + rnd(u32(own), 27u, seed) * TAU),
		                        sin(t * 0.04 + rnd(u32(own), 28u, seed) * TAU));
		z0 += dot(p0 - f.c, tilt);
		core = exp(-0.5 * g * g);
		alpha = mix(0.22, 1.0, sstep(2.3, 0.7, g));
		edge = max(g - 1.2, 0.0) * shape.z;
	} else {
		// --- faint web over the whole wall: seven bands of particles stream across it ---
		let band = u32(rnd(id, 6u, seed) * 7.0);
		let cang = (rnd(band, 40u, seed) - 0.5) * 1.1 + select(3.14159, 0.0, rnd(band, 41u, seed) < 0.5);
		let cspd = mix(0.05, 0.14, rnd(band, 42u, seed));
		let u = vec2f(rnd(id, 5u, seed), rnd(id, 6u, seed)) + vec2f(cos(cang), sin(cang)) * t * cspd / wall.xy;
		p0 = (fract(u) * 2.0 - 1.0) * halfW;
		p0.y += 0.12 * sin(p0.x * 1.3 + t * 0.2 + f32(band));
		z0 = (rnd(id, 15u, seed) - 0.5) * depth * 1.4;
		core = 0.0;
		alpha = shape.w;
	}

	// slow noise 0..1 at the particle: the next photo grows in as flowing regions, not scattered dots
	let wipe = 0.5 + 0.5 * snoise(vec3f(p0 * 0.9, t * 0.02 + 3.7));

	// Which form's photo colours this point: mostly the strongest form here (picked per
	// particle), softly mixed with the second strongest so colours flow across overlaps.
	var d2: array<f32, 8>;
	var d2min = 1e9;
	for (var k = 0u; k < nF; k++) {
		let l = toLocal(forms[k], p0);
		d2[k] = dot(l, l) / (SIGMA * SIGMA);
		d2min = min(d2min, d2[k]);
	}
	var wts: array<f32, 8>;
	var wsum = 0.0;
	for (var k = 0u; k < nF; k++) {
		var w = exp(-0.5 * (d2[k] - d2min));
		if (i32(k) == own) {
			w *= 1.5;
		}
		wts[k] = w;
		wsum += w;
	}
	var pick = rnd(id, 7u, seed) * wsum;
	var chosen = nF - 1u;
	for (var k = 0u; k < nF; k++) {
		pick -= wts[k];
		if (pick <= 0.0) {
			chosen = k;
			break;
		}
	}
	var alt = chosen;
	var wAlt = 0.0;
	for (var k = 0u; k < nF; k++) {
		if (k != chosen && wts[k] > wAlt) {
			wAlt = wts[k];
			alt = k;
		}
	}

	let fc = forms[chosen];
	let uv = mirrorUV(0.5 + toLocal(fc, p0) / (2.0 * PHOTO_SPAN));
	var col = photo(photos, photosSampler, uv, formPid(fc, id, 30u, seed, wipe)).rgb;
	if (alt != chosen) {
		let fa = forms[alt];
		let uvA = mirrorUV(0.5 + toLocal(fa, p0) / (2.0 * PHOTO_SPAN));
		let colA = photo(photos, photosSampler, uvA, formPid(fa, id, 31u, seed, wipe)).rgb;
		// light touch: mixing photos greys them
		col = mix(col, colA, vec3f(0.15 * wAlt / (wts[chosen] + wAlt)));
	}

	// Organic warp, plus dust that streams outward and swirls at the edges.
	let wv = warpField(p0, t, seed);
	var pos = p0 + wv * shape.y * 0.45;
	if (own >= 0 && edge > 0.0) {
		let f = forms[own];
		let outDir = normalize(p0 - f.c + 1e-5);
		let flowOut = fract(rnd(id, 8u, seed) + t * 0.03 * (0.5 + rnd(id, 10u, seed)));
		pos += (outDir * flowOut + wv * 0.6) * edge * f.r * 0.35;
		alpha *= 1.0 - 0.6 * flowOut;         // fade as it drifts away
	}

	// Shimmer: every particle trembles a little around its place.
	let sp = 0.8 + 1.6 * rnd(id, 11u, seed);
	let sph = rnd(id, 12u, seed) * TAU;
	pos += flow.z * 0.006 * vec2f(sin(t * sp + sph), cos(t * sp * 1.3 + sph));

	// 3D turbulence, stronger for some particles than others. Mostly depth movement, sideways kept
	// small so photos stay readable, plus a slow swirl through depth.
	let ti = mix(0.35, 1.65, rnd(id, 13u, seed)) * turb.x;
	let tv = turbulence(p0, id, t, seed) * ti;
	var pos3 = vec3f(pos + tv.xy * 0.075, z0 + tv.z * depth * 0.7);
	let swz = 0.08 * ti * sin(t * (0.06 + 0.05 * rnd(id, 16u, seed)) + rnd(id, 17u, seed) * TAU);
	pos3.x += swz * 0.12;
	pos3.z += swz * depth;

	var size = uPoint * mix(0.75, 1.15, core);
	var shadeP = pos;      // where the surface light is evaluated
	var formE = 0.0;       // how much this point belongs to a gathered shape

	// --- gather: in front of every standing person the material assembles itself ---
	// The material is the one of the form that is strongest there. Part of the joining
	// particles builds the shape; the others float freely around it.
	for (var k = 0; k < MAX_PEOPLE; k++) {
		let T = gathers[k];
		let s = T.z;
		if (s <= 0.001) {
			continue;
		}
		let R = T.w;
		let ku = u32(k);
		let se = s * s * (3.0 - 2.0 * s);

		var fk = 0u;
		var best = 1e9;
		for (var j = 0u; j < nF; j++) {
			let l = toLocal(forms[j], T.xy);
			let d = dot(l, l);
			if (d < best) {
				best = d;
				fk = j;
			}
		}
		let tpid = formPid(forms[fk], id, 32u + ku, seed, wipe);

		let dvec = pos3.xy - T.xy;
		let dl = length(dvec);
		// mostly nearby particles join, smooth falloff, no boundary
		let join = 0.02 + 0.75 * exp(-(dl * dl) / (2.2 * R * 2.2 * R));
		if (rnd(id, 50u + ku, seed) < join) {
			let delay = rnd(id, 40u + ku, seed) * 0.5;
			let e = smoothstep(delay, delay + 0.5, se);
			let freeChance = clamp(turb.z + 0.15 * sin(t * 0.13 + rnd(id, 45u + ku, seed) * TAU), 0.0, 1.0);
			var fp: Formation;
			var tp: vec3f;
			var targetAlpha: f32;
			var targetSize: f32;
			if (rnd(id, 46u + ku, seed) < freeChance) {
				// B. free particle: drifts loosely in a cloud around the shape
				fp = formationPoint(id, ku, T, tpid, t, 1.0, seed);
				let fl = vec2f(snoise(vec3f(fp.p.xy * 1.3, t * 0.06 + 2.0)),
				               snoise(vec3f(fp.p.xy * 1.3 + 5.0, t * 0.06 + 2.0)));
				tp = fp.p + vec3f(fl * 0.12 * R, 0.0) + tv * vec3f(0.04, 0.04, depth * 0.35);
				targetAlpha = 0.6;
				targetSize = uPoint * 0.8;
			} else {
				// A. the product: a flat, dense organic shape so the photo reads clearly
				fp = formationPoint(id, ku, T, tpid, t, 0.0, seed);
				tp = fp.p;
				targetAlpha = mix(1.0, 0.35, fp.fringe);
				targetSize = uPoint * mix(0.85, 0.7, fp.fringe);
				formE = max(formE, e * (1.0 - fp.fringe));
			}
			pos3 = mix(pos3, tp, vec3f(e));
			shadeP = mix(shadeP, tp.xy, vec2f(e));
			// colours cross over gradually; the loose fringe keeps part of the surroundings
			let ce = e * (1.0 - 0.6 * fp.fringe);
			let tc = photo(photos, photosSampler, fp.tuv, tpid).rgb;
			col = mix(col, tc, vec3f(ce));
			alpha = mix(alpha, targetAlpha, e);
			size = mix(size, targetSize, e);
		} else {
			// the rest of the web makes a little room and dims behind the shape
			let fall = exp(-(dl * dl) / (1.6 * R * 1.6 * R)) * se;
			pos3 = vec3f(pos3.xy + normalize(dvec + 1e-5) * fall * R * 0.06, pos3.z);
			alpha *= 1.0 - 0.45 * fall;
		}
	}

	pos3 = vec3f(clamp(pos3.xy, -halfW * 1.05, halfW * 1.05), pos3.z);
	// surface light and shadow on the folds (Shading), read from the per-frame fold texture;
	// gathered shapes keep more of their own light
	let fs = textureSampleLevel(folds, foldsSampler, clamp(shadeP / wall.xy + 0.5, vec2f(0.0), vec2f(1.0)), 0.0);
	let shadeAmt = vol.w * (1.0 - 0.45 * formE);
	// crests may brighten a little, never enough to bleach the photo colours
	col *= mix(1.0, min(fs.r, 1.12), shadeAmt);
	pos3.z += (fs.g - 0.45) * depth * 0.25;   // folds stand out in depth
	// the sphere sprite darkens every point a little; lift the gathered shape
	col *= mix(1.0, 1.18, formE);

	// keep every particle on its own spot in the image while it moves in depth
	// (scale x/y along the camera ray), so photos stay sharp
	let camD = max(vol.z, 1.0);
	pos3 = vec3f(pos3.xy * (camD - pos3.z) / camD, pos3.z);

	// depth cues: nearer particles slightly bigger, farther ones smaller and fainter
	size *= clamp(1.0 + pos3.z * 0.35, 0.7, 1.3);
	alpha *= clamp(1.0 + min(pos3.z, 0.0) * vol.y, 0.25, 1.0);

	let tgt = pos3;            // ("target" is a reserved word in WGSL)
	let targetCol = vec4f(col, alpha);
	let targetSz = size;

	// ------------------------------------------------------------------
	// sim: a slow, soft, damped spring toward the target, plus the wind
	// ------------------------------------------------------------------
	if (wall.z > 0.5) {
		// (re)start: every particle starts on its target
		return mat4x4f(vec4f(tgt, targetSz), vec4f(0.0, 0.0, 0.0, core), targetCol, vec4f(0.0));
	}

	var p = prevP.xyz;
	var v = prevV.xyz;
	// explicit Euler steps: a long frame would overshoot the spring, so never step more than 1/30 s
	let dt = clamp(sim.x, 0.0, 1.0 / 30.0);

	// natural frequency (rad/s): slow, and every particle a bit different
	let w = mix(0.8, 2.0, simRnd(id, 1u)) * sim.y;
	var acc = (tgt - p) * (w * w) - v * (2.0 * sim.z * w);

	// Wind: near a walking person, particles are dragged toward the person's speed (like air carried
	// along), with a little gusty swirl across it. The spring pulls them home after the person passes,
	// so they trail behind like a wake. The field is 1.6x taller than wide: a person, not a ball.
	for (var k = 0; k < MAX_PEOPLE; k++) {
		let W = winds[k];
		if (W.z <= 0.001) {
			continue;
		}
		let d = (p.xy - gathers[k].xy) / vec2f(W.w, W.w * 1.6);
		let fall = exp(-dot(d, d)) * W.z * sim.w;
		let gust = mix(0.6, 1.4, simRnd(id, 4u));
		let swirl = snoise(vec3f(p.xy * 2.0, t * 0.5 + f32(k)));
		acc += vec3f((vec2f(W.x * gust, 0.0) - v.xy) * fall + vec2f(0.0, W.x * swirl * 0.6) * fall, 0.0);
	}

	v += acc * dt;
	p += v * dt;

	// after a restart or a big jump (a far particle recruited into a shape) snap instead of flying across
	if (length(tgt - p) > 2.5) {
		p = tgt;
		v = vec3f(0.0);
	}

	// colours, alpha and size ease toward their target: small changes follow almost at
	// once so textures stay sharp; big jumps (new photo, a gathered shape) dissolve slowly
	let diff = length(targetCol - prevC);
	let ct = mix(0.06, COLOR_TIME * mix(0.7, 1.3, simRnd(id, 3u)), smoothstep(0.06, 0.35, diff));
	let kc = 1.0 - exp(-dt / ct);
	let outCol = mix(prevC, targetCol, vec4f(kc));
	let outSize = mix(prevP.w, targetSz, kc);

	return mat4x4f(vec4f(p, outSize), vec4f(v, core), outCol, vec4f(0.0));
}

// ---------------------------------------------------------------------------
// constants and helpers (same names and maths as the GLSL originals)
// ---------------------------------------------------------------------------

const TAU = 6.28318530718;
const SIGMA = 0.42;        // gaussian spread of a form, in units of its radius
const PHOTO_SPAN = 0.9;    // the photo covers -0.9..0.9 radius around the centre
const MAX_FORMS = 8u;
const MAX_PEOPLE = 8;      // must match MAX_PEOPLE in src/config.js (4 columns per mat4)
const COLOR_TIME = 0.7;    // seconds for a colour change to settle (avg)

struct Form {
	c: vec2f,        // centre (m)
	z: f32,          // depth layer (m)
	r: f32,          // radius (m)
	rot: mat2x2f,    // orientation
	st: vec2f,       // ellipse stretch
	pid: f32,        // current photo slice
	pidB: f32,       // next photo slice
	blendB: f32,     // crossfade 0..1 from pid to pidB
}

struct Formation {
	p: vec3f,        // target position (m)
	tuv: vec2f,      // photo coordinate
	fringe: f32,     // 0 = inside the shape, 1 = loose fringe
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

// Random 0..1 per (element, salt); changes with the seed.
fn rnd(i: u32, salt: u32, seed: u32) -> f32 {
	return f32(hashU((i * 0x9E3779B9u) ^ hashU(salt + seed * 0x85EBCA6Bu))) / 4294967295.0;
}

// Random 0..1 per (element, salt) without seed (sim part).
fn simRnd(i: u32, salt: u32) -> f32 {
	return f32(hashU((i * 0x9E3779B9u) ^ hashU(salt))) / 4294967295.0;
}

// Two independent gaussian numbers (Box-Muller).
fn gauss2(i: u32, salt: u32, seed: u32) -> vec2f {
	let r = sqrt(-2.0 * log(max(rnd(i, salt, seed), 1e-6)));
	let a = rnd(i, salt + 1u, seed) * TAU;
	return r * vec2f(cos(a), sin(a));
}

// GLSL mod() (WGSL % differs for negative numbers)
fn glslMod2(x: vec2f, y: f32) -> vec2f {
	return x - y * floor(x / y);
}

fn mirrorUV(uv: vec2f) -> vec2f {
	return 1.0 - abs(1.0 - glslMod2(uv, 2.0));
}

// smoothstep that also works when e0 > e1 (GLSL drivers allow it, WGSL/Metal do not promise it)
fn sstep(e0: f32, e1: f32, x: f32) -> f32 {
	let s = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
	return s * s * (3.0 - 2.0 * s);
}

// Photo pixel: TouchDesigner textures have v = 0 at the bottom, ours at the top.
fn photo(tex: texture_2d_array<f32>, smp: sampler, uv: vec2f, pid: f32) -> vec4f {
	return textureSampleLevel(tex, smp, vec2f(uv.x, 1.0 - uv.y), i32(pid + 0.5), 0.0);
}

// Form k of n at time t: spread along the wall so together they cover it and overlap,
// each drifting on its own slow path and cycling photos.
fn makeForm(k: u32, n: u32, nPhotos: u32, t: f32, wall: vec2f, blob: vec4f, flow: vec4f, turb: vec4f, seed: u32) -> Form {
	var f: Form;
	let slot = (f32(k) + 0.5) / f32(n) - 0.5;
	let jx = (rnd(k, 12u, seed) - 0.5) * 0.5 / f32(n);
	let base = vec2f((slot + jx) * wall.x, (rnd(k, 13u, seed) - 0.5) * wall.y * 0.45);
	let freq = mix(vec2f(0.07), vec2f(0.15), vec2f(rnd(k, 20u, seed), rnd(k, 21u, seed)));
	let ph = vec2f(rnd(k, 22u, seed), rnd(k, 23u, seed)) * TAU;
	f.c = base + flow.y * vec2f(sin(t * freq.x + ph.x), 0.6 * sin(t * freq.y + ph.y));
	f.z = turb.y * (0.5 * (rnd(k, 26u, seed) - 0.5) + 0.25 * sin(t * 0.09 + ph.y));
	f.r = mix(blob.z, blob.w, rnd(k, 11u, seed));
	let a = rnd(k, 14u, seed) * TAU + t * (rnd(k, 24u, seed) - 0.5) * 0.08;
	f.rot = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
	let breathe = 1.0 + 0.08 * sin(t * 0.21 + ph.x * 1.7);
	f.st = vec2f(mix(1.0, 1.6, rnd(k, 15u, seed)), mix(0.65, 1.0, rnd(k, 16u, seed))) * breathe;

	// photo cycle: distinct photos per form (step 7 per form); every form moves on 3 photos
	// per cycle, each at its own moment, crossfading in the last 45% of its cycle
	let offs = hashU(seed + 3u) % nPhotos;
	let cyc = t / max(flow.w, 1.0) + rnd(k, 25u, seed);
	let cycStep = u32(floor(cyc));
	let baseIdx = k * 7u + offs;
	f.pid = f32((baseIdx + cycStep * 3u) % nPhotos);
	f.pidB = f32((baseIdx + (cycStep + 1u) * 3u) % nPhotos);
	f.blendB = smoothstep(0.55, 1.0, fract(cyc));
	return f;
}

// The photo a particle shows for this form. Organic morph: a slowly drifting noise field (wipe, plus a
// little grain) decides which areas already show the next photo.
fn formPid(f: Form, id: u32, salt: u32, seed: u32, wipe: f32) -> f32 {
	let w = mix(wipe, rnd(id, salt, seed), 0.12);
	return select(f.pid, f.pidB, w < f.blendB);
}

// Position p (m) in the form's local frame, 1.0 = one radius.
fn toLocal(f: Form, p: vec2f) -> vec2f {
	return (transpose(f.rot) * (p - f.c)) / (f.st * f.r);
}

// One shared, slowly evolving domain warp for the whole wall.
fn warpField(p: vec2f, t: f32, seed: u32) -> vec2f {
	let s = f32(seed % 1000u) * 0.37 + t * 0.035;
	var q = p * 0.55;
	var d = vec2f(snoise(vec3f(q, s)), snoise(vec3f(q + 17.3, s)));
	q *= 2.3;
	d += 0.5 * vec2f(snoise(vec3f(q, s * 1.6 + 5.0)), snoise(vec3f(q + 9.1, s * 1.6 + 5.0)));
	return d;
}

// Layered 3D turbulence: a broad layer shared by neighbours plus a finer per-particle one.
fn turbulence(p: vec2f, id: u32, t: f32, seed: u32) -> vec3f {
	let s = t * 0.07;
	let broad = vec3f(snoise(vec3f(p * 0.8 + 3.1, s)),
	                  snoise(vec3f(p * 0.8 + 11.7, s)),
	                  snoise(vec3f(p * 0.6 + 23.5, s * 0.8)));
	let ph = rnd(id, 14u, seed) * 100.0;
	let fine = vec3f(snoise(vec3f(ph, 0.0, t * 0.18)),
	                 snoise(vec3f(ph, 7.0, t * 0.18)),
	                 snoise(vec3f(ph, 13.0, t * 0.15)));
	return broad + 0.5 * fine;
}

// Target of particle id inside the shape gathered by person T, for the material with photo
// slice pid: a few merged lobes placed a little off the person, with an irregular,
// slowly evolving outline. loose > 0 places the point in a looser cloud around it.
fn formationPoint(id: u32, ku: u32, T: vec4f, pid: f32, t: f32, loose: f32, seed: u32) -> Formation {
	var o: Formation;
	let R = T.w;
	let key = u32(pid) * 31u + ku * 977u + 7u;           // shape per material and person
	let nL = 2u + hashU(key + seed) % 3u;                // 2..4 lobes

	// the whole shape sits a little off the person, and drifts slowly
	let oa = rnd(key, 60u, seed) * TAU + 0.9 * sin(t * 0.08 + rnd(key, 61u, seed) * TAU);
	let shapeOff = R * 0.3 * vec2f(cos(oa), sin(oa));

	// pick a lobe
	let j = min(u32(rnd(id, 70u + ku, seed) * f32(nL)), nL - 1u);
	let lk = key * 8u + j;
	let la = rnd(lk, 62u, seed) * TAU + 0.6 * sin(t * 0.07 + rnd(lk, 63u, seed) * TAU);
	let ld = select(R * mix(0.45, 0.85, rnd(lk, 64u, seed)) * (1.0 + 0.15 * sin(t * 0.06 + rnd(lk, 69u, seed) * TAU)),
	                0.0, j == 0u);
	let lc = shapeOff + ld * vec2f(cos(la), sin(la));
	let lr = R * mix(0.55, 0.9, rnd(lk, 65u, seed)) * select(1.0, 1.15, j == 0u)
	       * (1.0 + 0.14 * sin(t * 0.11 + rnd(lk, 66u, seed) * TAU));
	let st = vec2f(mix(0.8, 1.35, rnd(lk, 67u, seed)), 1.0);   // slightly oval lobes
	let lo = rnd(lk, 68u, seed) * TAU;

	// point in the lobe (even fill), or in the loose cloud / fringe around it
	let a = rnd(id, 72u + ku, seed) * TAU;
	var rr = sqrt(rnd(id, 74u + ku, seed));
	o.fringe = 0.0;
	if (loose > 0.0) {
		o.fringe = 0.6;
		rr = mix(1.0, 1.9, rnd(id, 75u + ku, seed));
	} else if (rnd(id, 76u + ku, seed) < 0.06) {
		o.fringe = rnd(id, 77u + ku, seed);
		rr = 1.0 + o.fringe * 0.5;
	}
	var q = vec2f(cos(a), sin(a)) * rr * st * lr;
	let co = cos(lo);
	let so = sin(lo);
	q = mat2x2f(co, so, -so, co) * q;
	var local = lc + q;

	// irregular outline: displace by slow noise so no edge stays round
	let ns = f32(key % 977u) * 0.13;
	let nq = local / R * 1.4;
	local += R * 0.32 * vec2f(snoise(vec3f(nq, ns + t * 0.11)),
	                          snoise(vec3f(nq + 7.7, ns + t * 0.11)));

	// photo spans the whole shape and stays put
	o.tuv = mirrorUV(0.5 + (local - shapeOff) / (2.0 * R * 1.5));
	o.p = vec3f(T.xy + local, 0.0);
	return o;
}
