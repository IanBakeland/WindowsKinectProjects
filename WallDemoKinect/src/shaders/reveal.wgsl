// Material Reveal, built from particles: target + physics, one step per frame.
//
// 1:1 WGSL port of /project1/particle_field/geo_reveal/glsl_field (Particle_Web_Final), with
// glsl_sim fused in through springStep() (sim.wgsl). Called from src/reveal.js through
// wgslFn(); the main function must stay FIRST in this file.
//
// At every hand the material of that spot is slowly sucked together out of the web. The
// cut-out material image is the mould: it decides where every particle ends up (inside the
// material's own silhouette, never in the removed background), its final colour, and a
// little relief in depth.
//   - emission: the hand is the source. Particles shoot out of the touch point in a few
//     streams, split into smaller streams and join again, and curve around into their spot.
//     Areas fill at their own moment, spread over Formation Time; a few particles keep
//     streaming out of the hand for as long as it stays;
//   - a formed material is never a solid blob: slow flows move through it, one or two sides
//     stretch out and pull back, waves run across it, density varies and loose particles
//     drift out and are pulled back. The core stays steadiest so the material stays
//     recognisable;
//   - volume: a depth map per photo (made from the cut-out's outline) gives flat photos
//     shading and depth, so they read as objects; a second after arriving a particle locks
//     onto its spot (blobW 3) so the photo stays sharp;
//   - when the hand leaves, the edges let go first and particles drift back into the web,
//     slowly taking on the web's colours again: nothing disappears at once.
//
// Particles are split over the hands: id % hands (rev.z) = hand slot.
//
// Inputs:
//   id, prevP, prevV, prevC   as in particles.wgsl
//   rev   = (shape size (m), lift above hand (0..1 of size), hands at the same time, time)
//   look  = (point size (px), relief depth (m), trembling (m), camera distance)
//   form  = (formation time (s), travel time (s), reach (m), max phone tilt (rad))
//   org   = (organic movement 0..1, density variation 0..1, unused, unused)
//   relTime = release time (s)
//   vol   = (volume shading 0..1.5, volume depth (m), unused, unused)
//   sim, phys, view, touchA, touchB, zoneData, density: for springStep() (sim.wgsl)
//   hands = per-frame hand data (network.js): row 0 = (x, y, strength, photo id or -1),
//           row 1 = (seconds since the material was chosen, seconds since the hand left,
//                    a phone's tilt x, y (-1..1; touches 0))
//   cut   = the cut-out photos (library.js): RGBA premultiplied, v up, layer = photo id
//   depth = the volume maps (library.js, photo_depth): R depth, G shade lit from the top
//           left, B how flat the photo is; v up, layer = photo id
//   wall  = the graded wall image of this frame (colour of the web where a particle starts)
fn revealStep(
	id: u32,
	prevP: vec4f,
	prevV: vec4f,
	prevC: vec4f,
	rev: vec4f,
	look: vec4f,
	form: vec4f,
	org: vec4f,
	relTime: f32,
	vol: vec4f,
	sim: vec4f,
	phys: vec4f,
	view: vec4f,
	touchA: mat4x4f,
	touchB: mat4x4f,
	zoneData: texture_2d<f32>,
	hands: texture_2d<f32>,
	cut: texture_2d_array<f32>,
	cutSampler: sampler,
	depth: texture_2d_array<f32>,
	depthSampler: sampler,
	wall: texture_2d<f32>,
	wallSampler: sampler,
	density: texture_2d<f32>,
	densitySampler: sampler
) -> mat4x4f {
	let hand = id % max(u32(rev.z), 1u);
	let R = textureLoad(hands, vec2i(i32(hand), 0), 0);
	let ages = textureLoad(hands, vec2i(i32(hand), 1), 0);
	let age = ages.x;
	let rel = ages.y;
	let t = rev.w;
	let halfW = view.zw * 0.5;

	// where this hand's shape sits: large, above the hand, fully on the wall
	let S = min(rev.x, min(view.z, view.w) * 0.95);
	let c = clamp(R.xy + vec2f(0.0, rev.y * S), -halfW + S * 0.5, halfW - S * 0.5);

	// --- start: a spot in the web, in one of a few streams toward the shape ---
	let hk = hand * 7919u + u32(max(R.w, 0.0)) * 31u;
	let st = min(u32(rRnd(id, 50u) * f32(STREAMS)), STREAMS - 1u);
	let streamA = rRnd(hk, 60u + st) * TAU;
	let a0 = streamA + (rRnd(id, 51u) + rRnd(id, 52u) - 1.0) * 0.7;
	let d0 = S * 0.55 + form.z * pow(rRnd(id, 53u), 0.8);
	let start2 = clamp(c + d0 * vec2f(cos(a0), sin(a0)) * vec2f(1.0, 0.6), -halfW * 0.98, halfW * 0.98);
	let start = vec3f(start2, (rRnd(id, 54u) - 0.5) * 0.3);

	var tgt: vec3f;
	var targetCol: vec4f;
	var targetSz: f32;
	var blobW = 1.0;
	if (R.w < 0.0) {
		// unused particles wait invisibly at their spot in the web
		tgt = start;
		targetCol = vec4f(textureSampleLevel(wall, wallSampler, wallTex(start2, view), 0.0).rgb, 0.0);
		targetSz = 0.0;
	} else {
		let layer = R.w;

		// --- end: a random pixel inside the silhouette (alpha mask) ---
		var uv = vec2f(rRnd(id, 1u), rRnd(id, 2u));
		var m = cutAt(cut, cutSampler, uv, layer);
		for (var k = 1u; k < TRIES && m.a < 0.5; k++) {
			uv = vec2f(rRnd(id, 3u + k * 2u), rRnd(id, 4u + k * 2u));
			m = cutAt(cut, cutSampler, uv, layer);
		}
		var inside = m.a >= 0.5;
		var matCol = m.rgb / max(m.a, 1e-3);          // un-premultiply: true colours
		let lum = dot(matCol, vec3f(0.299, 0.587, 0.114));
		// volume: a depth map made from the cut-out's outline (photo_depth, made by
		// materialen_db_depth/make_depth.py) - R depth, G shade lit from the top-left,
		// B how flat the photo is. Flat (often white) photos get shading and depth
		// so they read as objects; photos with their own light and shadow barely change.
		let dm = textureSampleLevel(depth, depthSampler, uv, i32(layer + 0.5), 0.0).rgb;
		let volS = vol.x * mix(0.3, 1.0, dm.b);
		matCol *= mix(1.0, 0.8, dm.b * min(vol.x, 1.0));   // flat whites a little lower, so the shading survives the bloom
		matCol = max(matCol * (1.0 + (dm.g * 2.0 - 1.0) * 1.5 * volS), vec3f(0.0));
		var home = vec3f(c + (uv - 0.5) * S, (lum - 0.5) * look.y * (1.0 - 0.6 * dm.b) + (dm.r - 0.3) * vol.y);
		// a phone's product turns with the phone, around its own centre (form.w = max angle)
		home = vec3f(c, 0.0) + tilted(home - vec3f(c, 0.0), ages.zw * form.w);

		// ===== organic life of the formed material =====
		// how deep inside the silhouette this spot is: 0 = outline, 1 = core
		var aNear = 1.0;
		var aFar = 1.0;
		for (var k = 0; k < 6; k++) {
			let a = f32(k) * 1.0472 + rRnd(id, 26u);
			let o = vec2f(cos(a), sin(a));
			aNear = min(aNear, cutAt(cut, cutSampler, clamp(uv + o * 0.035, vec2f(0.0), vec2f(1.0)), layer).a);
			aFar = min(aFar, cutAt(cut, cutSampler, clamp(uv + o * 0.10, vec2f(0.0), vec2f(1.0)), layer).a);
		}
		let core = smoothstep(0.3, 0.9, aNear) * mix(0.35, 1.0, smoothstep(0.3, 0.9, aFar));
		let freedom = 1.0 - core;                     // the edges move most, the core least
		let mk = u32(layer) * 131u + hand * 17u;      // every material its own character
		let tt = t * 0.09;

		// several slow flows moving through the material (two layers of noise)
		let q = uv * 1.6 + vec2f(rRnd(mk, 1u), rRnd(mk, 2u)) * 10.0;
		let flow = vec2f(snoise(vec3f(q, tt)), snoise(vec3f(q + 5.2, tt)))
		         + 0.45 * vec2f(snoise(vec3f(q * 2.7 + 1.3, tt * 1.7)), snoise(vec3f(q * 2.7 + 8.1, tt * 1.7)));

		// one or two sides stretch out and pull back, each in its own direction
		let la = rRnd(mk, 3u) * TAU + 0.6 * sin(t * 0.05 + rRnd(mk, 4u) * TAU);
		let lobe1 = vec2f(cos(la), sin(la));
		let on1 = smoothstep(0.0, 0.45, dot(uv - 0.5, lobe1)) * (0.5 + 0.5 * sin(t * 0.13 + rRnd(mk, 5u) * TAU));
		let la2 = la + 2.3 + rRnd(mk, 6u);
		let lobe2 = vec2f(cos(la2), sin(la2));
		let on2 = smoothstep(0.1, 0.5, dot(uv - 0.5, lobe2)) * (0.5 + 0.5 * sin(t * 0.09 + rRnd(mk, 7u) * TAU + 1.7));

		// waves and folds travelling across the surface
		let wd = vec2f(cos(la + 1.2), sin(la + 1.2));
		let wave = sin(dot(uv, wd) * 9.0 - t * 0.7) * (0.6 + 0.4 * flow.y);

		let give = 0.3 + 0.7 * freedom;
		var o = vec3f(0.0);
		o += vec3f(flow * S * (0.015 + 0.09 * freedom), 0.0);
		o += vec3f((lobe1 * 0.08 * on1 + lobe2 * 0.05 * on2) * S * give, 0.0);   // gentle: the product keeps its outline
		o += vec3f(vec2f(-wd.y, wd.x) * wave * S * 0.012 * (0.4 + freedom), 0.0);
		o.z += (wave * 0.04 + flow.x * 0.05) * (0.5 + freedom);

		// uneven density: in thin zones part of the particles turn into loose dust
		let dens = 0.5 + 0.5 * snoise(vec3f(uv * 2.4 + rRnd(mk, 8u) * 9.0, t * 0.04));
		let keep = mix(1.0, smoothstep(0.15, 0.65, dens), freedom * 0.85 * org.y);
		var looseFade = 1.0;
		var looseSize = 1.0;
		if (rRnd(id, 80u) > keep) {
			// loose dust drifts out along the local flow and is pulled back again
			let lp = fract(rRnd(id, 81u) + t * mix(0.04, 0.11, rRnd(id, 82u)));
			let outV = sin(lp * 3.14159);
			let dirO = normalize(flow + (uv - 0.5) * 1.5 + 1e-4);
			o += vec3f(dirO * S * mix(0.08, 0.35, rRnd(id, 83u)) * outV, (rRnd(id, 84u) - 0.5) * 0.3 * outV);
			looseFade = 1.0 - 0.55 * outV;
			looseSize = 0.8;
		}
		// small clusters separate for a while and come back
		let cell = floor(uv * 9.0);
		let cr = rRnd(u32(cell.x * 31.0 + cell.y * 7.0) + mk, 90u);
		if (cr < 0.07 * org.y && freedom > 0.3) {
			let cp = 0.5 + 0.5 * sin(t * 0.15 + cr * 80.0);
			o += vec3f(normalize((cell + 0.5) / 9.0 - 0.5 + 1e-3) * S * 0.12 * smoothstep(0.4, 1.0, cp), 0.0);
		}
		home += o * org.x;

		// --- emission: out of the hand, along curved streams, into the spot ---
		let region = 0.5 + 0.5 * snoise(vec3f(uv * 2.2 + rRnd(mk, 9u) * 7.0, 0.5));
		let delay = mix(region, pow(rRnd(id, 20u), 1.4), 0.45) * form.x;
		let dur = form.y * mix(0.7, 1.3, rRnd(id, 21u));
		let streamer = rRnd(id, 23u) < 0.07;          // keeps flowing out of the hand
		var u: f32;
		if (streamer) {
			u = select(0.0, fract((age - delay) / max(dur, 0.05)), age > delay);
		} else {
			u = clamp((age - delay) / max(dur, 0.05), 0.0, 1.0);
		}
		let ue = 1.0 - pow(1.0 - u, 2.2);             // a burst of speed, then a calm arrival

		let sk = hand * 13u + u32(layer) * 7u;
		let sA = rRnd(sk, 60u + st) * TAU;            // this stream's launch direction
		let sDir = vec2f(cos(sA), sin(sA));
		let src = R.xy + rGauss2(id, 55u) * 0.02;
		let Ld = length(home.xy - src) + 0.4;
		let inDir = normalize(home.xy - c + vec2f(1e-4));
		let p1 = src + sDir * Ld * mix(0.45, 0.75, rRnd(id, 22u));
		let p2 = home.xy + inDir * S * mix(0.25, 0.5, rRnd(id, 25u)) + vec2f(-inDir.y, inDir.x) * S * 0.2 * (rRnd(sk, 70u + st) - 0.5);
		let v1 = 1.0 - ue;
		var b = v1 * v1 * v1 * src + 3.0 * v1 * v1 * ue * p1 + 3.0 * v1 * ue * ue * p2 + ue * ue * ue * home.xy;
		// streams split into smaller streams and join again
		let tg = normalize(p1 - src + (p2 - p1) * ue + vec2f(1e-4));
		let nb = vec2f(-tg.y, tg.x);
		let sub = f32(id % 3u) - 1.0;
		b += nb * sub * 0.12 * sin(3.14159 * ue) * (0.6 + 0.4 * rRnd(sk, 80u + st));
		// living turbulence along the way, gone on arrival
		b += nb * 0.05 * snoise(vec3f(ue * 4.0, f32(st) * 2.3 + f32(hand), t * 0.35)) * (1.0 - ue);
		tgt = vec3f(b, mix(0.08 * (rRnd(id, 54u) - 0.5), home.z, ue));

		// --- letting go: the edges detach first, particles drift away with their own
		// momentum along the flow and melt back into the web ---
		let relU = clamp(rel / max(relTime, 0.1), 0.0, 1.0);
		let od = mix(0.0, 0.5, core) + rRnd(id, 24u) * 0.15;
		let ou = smoothstep(od, od + 0.4, relU);
		let oue = ou * ou * (3.0 - 2.0 * ou);
		let driftDir = normalize(flow + (uv - 0.5) * 1.2 + vec2f(1e-4));
		let drift = vec3f(driftDir * mix(0.3, 1.2, rRnd(id, 26u)) * oue
		                + vec2f(snoise(vec3f(home.xy * 1.2, t * 0.2 + 5.0)), snoise(vec3f(home.xy * 1.2 + 4.0, t * 0.2))) * 0.25 * oue,
		                  (rRnd(id, 27u) - 0.5) * 0.4 * oue);
		tgt = mix(tgt, home + drift, vec3f(smoothstep(0.0, 0.1, ou)));
		// back in the web: take its colour at the spot it drifts to
		let webCol2 = textureSampleLevel(wall, wallSampler, wallTex(home.xy + drift.xy, view), 0.0).rgb;

		// --- always alive: trembling around the spot once arrived ---
		let ph = rRnd(id, 30u) * TAU;
		let n = vec3f(snoise(vec3f(uv * 6.0, t * 0.35 + ph)),
		              snoise(vec3f(uv * 6.0 + 9.1, t * 0.35 - ph)),
		              snoise(vec3f(uv * 6.0 - 4.7, t * 0.25)));
		let arrived = smoothstep(0.85, 1.0, u) * (1.0 - ou);
		tgt += n * look.z * (1.0 + 0.6 * rRnd(id, 31u)) * mix(0.4, 1.0, arrived);
		// keep the image registered on the wall while particles move in depth
		let camD = max(look.w, 1.0);
		tgt = vec3f((tgt.xy - view.xy) * (camD - tgt.z) / camD + view.xy, tgt.z);

		// --- look: on the way the particle already carries the colour of the spot it will
		// form (a little brighter near the hand), the material on arrival, the web's colour
		// again once released ---
		let colMix = smoothstep(0.35, 1.0, ue);
		var col = mix(matCol * 1.3, matCol * 1.12, vec3f(colMix));   // 1.12: the sprite darkens a little
		col = mix(col, webCol2, vec3f(smoothstep(0.3, 1.0, ou)));
		col *= mix(0.92, 1.08, rRnd(id, 41u));
		var alpha = smoothstep(0.0, 0.06, u) * mix(0.7, 1.0, colMix) * (1.0 - smoothstep(0.6, 1.0, ou)) * looseFade;
		if (!inside) {
			alpha = 0.0;
		}
		let size = look.x * mix(0.8, 1.3, pow(rRnd(id, 40u), 1.5)) * mix(0.7, 1.0, colMix) * looseSize;
		targetCol = vec4f(col, alpha);
		targetSz = select(0.0, size, inside && u > 0.0);
		// settled: a second after arriving, a particle locks onto its spot (the sim follows
		// the target exactly, blobW 3) so the photo stays sharp; loose dust, streamers and
		// released particles keep their physics
		let settled = !streamer && (age - delay - dur) > 1.0 && ou <= 0.0 && looseFade > 0.999;
		blobW = select(select(1.0, 3.0, settled), 2.0, streamer);   // streamers restart at the hand: the sim snaps them
	}

	return springStep(id, prevP, prevV, prevC, tgt, targetCol, targetSz, blobW,
	                  sim, phys, view, unpackTouches(touchA, touchB), hands, zoneData, density, densitySampler);
}

const TAU = 6.28318530718;
const STREAMS = 4u;        // stream directions per hand
const TRIES = 8u;          // attempts to land a particle inside the silhouette

// Random 0..1 per (element, salt): glsl_field of geo_reveal has its own salt constant, so
// its numbers differ from the web's on purpose.
// p turned around the vertical axis by a.x (right side away from the viewer) and around the
// horizontal axis by a.y (top towards the viewer); +z points at the viewer.
fn tilted(p: vec3f, a: vec2f) -> vec3f {
	let q = vec3f(p.x * cos(a.x) + p.z * sin(a.x), p.y, p.z * cos(a.x) - p.x * sin(a.x));
	return vec3f(q.x, q.y * cos(a.y) - q.z * sin(a.y), q.z * cos(a.y) + q.y * sin(a.y));
}

fn rRnd(i: u32, salt: u32) -> f32 {
	return f32(hashU((i * 0x9E3779B9u) ^ hashU(salt * 0x85EBCA6Bu + 0x1234567u))) / 4294967295.0;
}

fn rGauss2(i: u32, salt: u32) -> vec2f {
	let r = sqrt(-2.0 * log(max(rRnd(i, salt), 1e-6)));
	let a = rRnd(i, salt + 1u) * TAU;
	return r * vec2f(cos(a), sin(a));
}

// Cut-out pixel (premultiplied RGBA), uv with v up.
fn cutAt(tex: texture_2d_array<f32>, smp: sampler, uv: vec2f, layer: f32) -> vec4f {
	return textureSampleLevel(tex, smp, uv, i32(layer + 0.5), 0.0);
}
