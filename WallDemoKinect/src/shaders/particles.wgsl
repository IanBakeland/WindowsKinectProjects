// Particle field + physics for the material wall, one step per frame.
//
// 1:1 WGSL port of two GLSL POPs in the TouchDesigner project Particle_Web_Final.toe:
//   /project1/particle_field/geo_particles/glsl_field  -> target of every particle
//   /project1/particle_field/geo_particles/glsl_sim    -> springStep() in sim.wgsl
// TouchDesigner runs them as two passes with a Feedback POP in between; here they are
// fused into one function: compute the target, then move last frame's state toward it.
//
// Called from src/web.js through wgslFn(). The main function must stay FIRST in
// this file (wgslFn parses the first declaration); helpers and structs follow below.
// snoise() comes from noise.wgsl, springStep() and the shared helpers from sim.wgsl.
//
// Inputs (all in wall meters, wall centred on 0, y up, z = depth toward the camera):
//   id                 particle index
//   prevP              last frame: xyz = position, w = point size (px at 1280 wide)
//   prevV              last frame: xyz = velocity, w = blobW (2 = particle on a filament)
//   prevC              last frame: rgba colour
//   wall   = (wall width, wall height, init 0/1, unused)
//   blob   = (form count, fraction of points in forms, radius min, radius max)
//   shape  = (seed, warp strength, edge dust, web brightness)
//   flow   = (time, form drift (m), shimmer, image cycle (s))
//   turb   = (3D turbulence, depth range (m), free particle fraction, unused)
//   vol    = (unused, depth fade, camera distance, shading)
//   sim    = (frame time, response speed, damping, orbit strength)
//   phys   = (fluid flow, repulsion, hand wake, time): physics on top of the spring
//   view   = (camera x, camera y, wall width, wall height), for the density lookups
//   misc   = (point size (px), edge fray, Material Reveal on 0/1, photo background brightness)
//   stream = (filaments per hand, particles in filaments, filament speed, filament glow)
//   touchA = touches 0..3, touchB = touches 4..7, one column each: (x, y, strength, radius)
//   zoneData = small float texture (particles.js: always empty here, this wall has no phones), read with textureLoad:
//              row 0, x = z: zone z as (x, y, radius, strength)       = uZone in TD
//              row 1, x = z: (subcategory, age (s), product or -1, energy scale) = uZoneInfo
//              in TD + the energy scale (TouchWall's phones; unused here)
//              row 2, x = g: (first photo id, photo count) of group g = uGroups in TD
//   hands  = per-frame hand data (network.js), read with textureLoad:
//              row 2 = hand velocity, rows 3 / 4 = the bridges between two people
//   photos = 2D texture array, layer = photo id (photos.csv order)
//   cut    = the cut-out photos (library.js, v up): only their alpha is read, to tell the
//            product from its background (matCol())
//   folds  = fold texture from folds.wgsl (r = light, g = height), v up
//   density = last frame's blurred particle density (compositor.js), for the repulsion
// Output columns: 0 = (position, size), 1 = (velocity, blobW), 2 = colour, 3 = unused.
//
// Left out on purpose (switched off in TouchDesigner, see DESIGN.md "Differences"):
// the name-label branches (Labelamount = 0, glsl_labels opacity 0) and the photoId /
// photoUV outputs and probe particles that only feed that label overlay.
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
	phys: vec4f,
	view: vec4f,
	misc: vec4f,
	stream: vec4f,
	touchA: mat4x4f,
	touchB: mat4x4f,
	zoneData: texture_2d<f32>,
	hands: texture_2d<f32>,
	photos: texture_2d_array<f32>,
	photosSampler: sampler,
	cut: texture_2d_array<f32>,
	cutSampler: sampler,
	folds: texture_2d<f32>,
	foldsSampler: sampler,
	density: texture_2d<f32>,
	densitySampler: sampler
) -> mat4x4f {
	var touches = unpackTouches(touchA, touchB);
	let revealOn = misc.z > 0.5;
	let seed = u32(shape.x * 7919.0);

	// ------------------------------------------------------------------
	// glsl_field: where does this particle want to be, in which colour?
	// ------------------------------------------------------------------
	let t = flow.x;
	let nPhotos = max(textureNumLayers(photos), 1u);
	let nF = clamp(u32(blob.x), 1u, MAX_FORMS);
	let halfW = wall.xy * 0.5;
	let warpAmt = shape.y;
	let dust = shape.z;
	let depth = turb.y;
	let uPoint = misc.x;
	let fray = misc.y;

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
		// an irregular cloud, not an ellipse: every form is a loose cluster of 3 to 5 lobes
		// of different size and spacing (its own silhouette), each drifting on its own
		let fo = u32(own) * 11u;
		let nl = 3u + u32(rnd(fo, 30u, seed) * 3.0);
		let li = min(u32(pow(rnd(id, 31u, seed), 1.3) * f32(nl)), nl - 1u);
		let ls = mix(0.45, 1.0, rnd(fo + li, 34u, seed));
		let lo = (vec2f(rnd(fo + li, 32u, seed), rnd(fo + li, 33u, seed)) - 0.5) * vec2f(2.2, 1.3) * select(0.0, 1.0, li > 0u)
		       + 0.25 * vec2f(sin(t * 0.05 + f32(li) * 2.1 + f32(own)), cos(t * 0.04 + f32(li) * 1.3));
		let lgl = gauss2(id, 3u, seed) * SIGMA * ls;
		var lg = lgl + lo * SIGMA;
		let g = length(lgl) / (SIGMA * ls);               // distance in sigmas from its own lobe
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
		edge = max(g - 1.2, 0.0) * dust;
		// naturally uneven density, like a cloud of dust: denser and thinner patches drift
		// through every form
		let patchN = snoise(vec3f(p0 * 0.9 + vec2f(f32(own) * 5.3), t * 0.02))
		           + 0.5 * snoise(vec3f(p0 * 2.3, t * 0.03 + 7.0));
		alpha *= mix(0.2, 1.0, smoothstep(-0.6, 0.5, patchN));
	} else {
		// --- faint web over the whole wall: ambient currents ---
		// Bands of particles stream across the wall, horizontal or diagonal, gently curving.
		// Seven bands; each picks a direction and speed from its own random numbers.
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

	// --- per-particle context: morph noise and local filter zones ---
	// TouchDesigner keeps these in global variables; WGSL functions cannot share
	// globals here, so they travel in a small struct (Ctx) to formPid().
	var ctx: Ctx;
	ctx.wipe = 0.5 + 0.5 * snoise(vec3f(p0 * 0.9, t * 0.02 + 3.7));
	ctx.zoneN = 0.5 + 0.5 * snoise(vec3f(p0 * 1.4 + 11.0, t * 0.03));
	ctx.zoneW = 0.0;
	ctx.zoneG = -1;
	var zoneC = vec2f(0.0);
	for (var z = 0; z < MAX_ZONES; z++) {
		let Z = zone(zoneData, z);
		if (Z.w <= 0.001) {
			continue;
		}
		let dz = p0 - Z.xy;
		let ang = atan2(dz.y, dz.x);
		// organic outline that slowly changes
		let rz = Z.z * (1.0 + 0.22 * snoise(vec3f(cos(ang) * 1.3, sin(ang) * 1.3, t * 0.04 + f32(z) * 5.0)));
		let zw = (1.0 - smoothstep(0.45, 1.0, length(dz) / rz)) * Z.w;
		if (zw > ctx.zoneW) {
			ctx.zoneW = zw;
			ctx.zoneG = i32(zoneInfo(zoneData, z).x + 0.5);
			zoneC = Z.xy;
		}
	}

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
	var col = photoCol(photos, photosSampler, cut, cutSampler, uv, formPid(fc, id, 30u, seed, ctx, zoneData), misc.w);
	if (alt != chosen) {
		let fa = forms[alt];
		let uvA = mirrorUV(0.5 + toLocal(fa, p0) / (2.0 * PHOTO_SPAN));
		let colA = photoCol(photos, photosSampler, cut, cutSampler, uvA, formPid(fa, id, 31u, seed, ctx, zoneData), misc.w);
		// light touch: mixing photos greys them
		col = mix(col, colA, vec3f(0.15 * wAlt / (wts[chosen] + wAlt)));
	}

	// Organic warp, plus dust that streams outward and swirls at the edges.
	let wv = warpField(p0, t, seed);
	var pos = p0 + wv * warpAmt * 0.45;
	// inside a filter zone: material gathers a little and moves more calmly
	pos += (zoneC - pos) * 0.10 * ctx.zoneW;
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

	// 3D turbulence, stronger for some particles than others and calmer inside a zone.
	// Mostly depth movement, sideways kept small so photos stay readable, plus a slow
	// swirl through depth.
	let ti = mix(0.35, 1.65, rnd(id, 13u, seed)) * turb.x * mix(1.0, 0.6, ctx.zoneW);
	let tv = turbulence(p0, id, t, seed) * ti;
	var pos3 = vec3f(pos + tv.xy * 0.075, z0 + tv.z * depth * 0.7);
	let swz = 0.08 * ti * sin(t * (0.06 + 0.05 * rnd(id, 16u, seed)) + rnd(id, 17u, seed) * TAU);
	pos3.x += swz * 0.12;
	pos3.z += swz * depth;

	// varied sizes: many small, some large particles -> depth and richness
	var size = uPoint * mix(0.75, 1.15, core) * mix(0.5, 1.7, pow(rnd(id, 78u, seed), 2.2));
	var shadeP = pos;      // where the surface light is evaluated
	var formE = 0.0;       // how much this point belongs to a product shape
	var streamE = 0.0;     // how much this point travels on a filament
	var prodE = 0.0;       // how much this point forms a chosen product (kept sharp)

	// --- filter events (phones): a selection pulls part of the network into a new
	// formation of that subcategory, with an energy wave around it ---
	for (var z = 0; z < MAX_ZONES; z++) {
		let Z = zone(zoneData, z);
		if (Z.w <= 0.001) {
			continue;
		}
		let info = zoneInfo(zoneData, z);
		let age = info.y;
		let R = Z.z;
		let zu = u32(z);
		let dz = pos3.xy - Z.xy;
		let dl = length(dz);
		let en = zoneEnergy(age) * Z.w * info.w;
		let fall3 = exp(-(dl * dl) / (3.0 * R * 3.0 * R));
		// energy wave: a ring of motion travelling outward, plus livelier turbulence
		// ((dl - age * 1.1) / 0.3 squared by hand: WGSL pow() is undefined for x < 0)
		let ringX = (dl - age * 1.1) / 0.3;
		let ring = exp(-(ringX * ringX)) * en;
		pos3 = vec3f(pos3.xy + normalize(dz + 1e-5) * ring * 0.22 + tv.xy * 0.12 * en * fall3, pos3.z);

		// a chosen product: a bigger, much denser formation showing that one photo
		let prod = info.z;
		let hasProd = prod >= 0.0;

		// recruitment: mostly nearby particles, a few stream in from far away
		var recruit: f32;
		if (hasProd) {
			recruit = 0.03 + 0.7 * exp(-(dl * dl) / (1.5 * R * 1.5 * R));
		} else {
			recruit = 0.02 + 0.55 * exp(-(dl * dl) / (1.7 * R * 1.7 * R));
		}
		if (rnd(id, 300u + zu, seed) < recruit * Z.w) {
			let delay = rnd(id, 301u + zu, seed) * 0.55;
			let e = smoothstep(delay, delay + 0.35, zoneForm(age)) * Z.w;
			if (e > 0.0) {
				let gi = clamp(i32(info.x + 0.5), 0, MAX_GROUPS - 1);
				let grp = groupRange(zoneData, gi);
				// two or three images of the group share the new formation
				var zpid = prod;
				if (!hasProd) {
					zpid = f32(grp.x + (zu * 5u + u32(rnd(id, 302u + zu, seed) * 3.0)) % grp.y);
				}
				var fp: Formation;
				if (hasProd) {
					fp = productPoint(id, z, Z, t, fray, tv, seed);
				} else {
					fp = formationPoint(id, 20u + zu, vec4f(Z.xy, 0.0, R * 0.85), f32(gi), t, 0.0, seed);
				}
				// spiral approach: the target still turns and lies wider while the particle
				// is on its way, so it travels in a curve and swirls in
				let sw = (1.0 - e) * 2.4 * select(-1.0, 1.0, z % 2 == 0);
				let cs = cos(sw);
				let sn = sin(sw);
				let rel = mat2x2f(cs, sn, -sn, cs) * (fp.p.xy - Z.xy) * (1.0 + 0.9 * (1.0 - e));
				let tp = vec3f(Z.xy + rel, 0.0);
				pos3 = mix(pos3, tp, vec3f(e));
				shadeP = mix(shadeP, tp.xy, vec2f(e));
				let tc = matCol(photos, photosSampler, cut, cutSampler, fp.tuv, zpid, misc.w);
				// edge particles keep more of their own colour: the product bleeds into the
				// surrounding material instead of ending on a line
				col = mix(col, tc, vec3f(e * (1.0 - select(0.5, 0.85, hasProd) * fp.fringe)));
				alpha = mix(alpha, mix(1.0, select(0.4, 0.3, hasProd), fp.fringe), e);
				var zSize = uPoint * 0.9;
				if (hasProd) {
					zSize = uPoint * mix(0.95, 0.75, fp.fringe);
				}
				size = mix(size, zSize, e);
				formE = max(formE, select(0.6, 1.0, hasProd) * e * (1.0 - fp.fringe));
				if (hasProd) {
					// keep some fold light: it should read as material, not as a print
					prodE = max(prodE, 0.5 * e * (1.0 - fp.fringe));
				}
			}
		} else if (hasProd) {
			// the others step aside and fade, so the product stands free; with Edge Fray
			// they make less room, so no empty ring outlines the shape
			let inside = 1.0 - smoothstep(0.7, 1.2, dl / (R * 0.95));
			let clr = inside * zoneForm(age) * Z.w * (1.0 - 0.65 * fray);
			pos3 = vec3f(pos3.xy + normalize(dz + 1e-5) * clr * R * 0.2, pos3.z);
			alpha *= 1.0 - 0.7 * clr;
		}
	}

	// --- touch: around every hand the material assembles itself ---
	// The material is the one of the form that is strongest at the touch. Part of the
	// joining particles builds the formation; the others float freely around it.
	for (var k = 0; k < MAX_TOUCHES; k++) {
		let T = touches[k];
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
		let tpid = formPid(forms[fk], id, 32u + ku, seed, ctx, zoneData);

		// --- magnetic filaments: fine curved streams flowing into the hand ---
		// A share of particles (growing while the hand stays) leaves the field and travels
		// along one of a few curved paths toward the hand, like iron filings in an
		// invisible magnetic field.
		if (rnd(id, 200u + ku, seed) < stream.y * se) {
			let fil = filamentPoint(id, ku, T, forms[fk], tpid, t, depth, stream, seed);
			let delay = rnd(id, 213u + ku, seed) * 0.4;
			let ee = smoothstep(delay, delay + 0.6, se);
			let vis = smoothstep(0.0, 0.12, fil.u) * (1.0 - smoothstep(0.82, 1.0, fil.u));
			pos3 = mix(pos3, fil.p, vec3f(ee));
			// slightly luminous: a lighter tint of the material under the hand
			let mc = matCol(photos, photosSampler, cut, cutSampler, fil.tuv, tpid, misc.w);
			let glow = mix(mc, vec3f(1.0), vec3f(stream.w * 0.6)) * (1.0 + 0.35 * stream.w);
			col = mix(col, glow, vec3f(ee));
			alpha = mix(alpha, 0.9 * vis * mix(0.45, 1.0, fil.ue), ee);
			size = mix(size, uPoint * 0.38 * mix(0.55, 1.1, fil.ue), ee);   // tapered: thin at the far end
			streamE = max(streamE, ee);
			continue;
		}

		let dvec = pos3.xy - T.xy;
		let dl = length(dvec);
		// a selection joins: mostly nearby particles, smooth falloff, no boundary
		var join = 0.02 + 0.75 * exp(-(dl * dl) / (2.2 * R * 2.2 * R));
		// Material Reveal on: no formation here, the material is built from its own
		// particles (reveal.wgsl), sucked in from the web
		if (revealOn) {
			join = 0.0;
		}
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
			let tc = matCol(photos, photosSampler, cut, cutSampler, fp.tuv, tpid, misc.w);
			col = mix(col, tc, vec3f(ce));
			alpha = mix(alpha, targetAlpha, e);
			size = mix(size, targetSize, e);
		} else {
			// the rest of the web makes a little room and dims behind the formation
			// (with the Reveal only a little calmer, never a dark hole)
			let fall = exp(-(dl * dl) / (1.6 * R * 1.6 * R)) * se;
			pos3 = vec3f(pos3.xy + normalize(dvec + 1e-5) * fall * R * 0.06, pos3.z);
			alpha *= 1.0 - select(0.45, 0.3, revealOn) * fall;
		}
	}

	// --- people connecting: while two people each hold a material, the particles around
	// the space between their hands gather into a loose, flowing bridge and light up a
	// little. It bends and drifts (never a straight line), is made of the particles that
	// happen to be there, and lets them go again when one of the two leaves. ---
	var linkGlow = 0.0;
	for (var k = 0; k < MAX_LINKS; k++) {
		let ls = textureLoad(hands, vec2i(k, 4), 0).x;
		if (ls <= 0.001) {
			continue;
		}
		let L4 = textureLoad(hands, vec2i(k, 3), 0);
		let a = L4.xy;
		let ab = L4.zw - a;
		let L = length(ab) + 1e-4;
		let dir = ab / L;
		let nrm = vec2f(-dir.y, dir.x);
		let u = clamp(dot(pos3.xy - a, dir) / L, 0.0, 1.0);
		let arc = sin(u * 3.14159);
		let bend = (0.12 + 0.08 * sin(t * 0.17 + f32(k) * 1.9)) * min(L, 3.0);
		let wav = snoise(vec3f(u * 2.6, f32(k) * 3.1, t * 0.12)) * 0.3;
		let c = a + ab * u + nrm * arc * (bend + wav);
		let d = length(pos3.xy - c);
		let reach = 0.9;
		if (d < reach * 1.6) {
			let ku = u32(k);
			let grow = smoothstep(0.0, 1.0, ls) * smoothstep(0.0, 0.35, min(u, 1.0 - u) + 0.15 * ls);
			let pull = sstep(reach * 1.6, 0.0, d);
			let joins = rnd(id, 600u + ku, seed) < 0.8 * grow;
			// strands of varying thickness, slowly braiding
			let th = 0.03 + 0.1 * abs(snoise(vec3f(u * 5.0, t * 0.25, f32(k) * 2.0)));
			let bt = c + nrm * (rnd(id, 610u + ku, seed) - 0.5) * 2.0 * th
			       + dir * 0.04 * sin(t * 0.6 + rnd(id, 611u + ku, seed) * 6.28);
			if (joins) {
				pos3 = vec3f(mix(pos3.xy, bt, vec2f(min(1.0, pull * 1.6) * grow)), mix(pos3.z, 0.0, pull * grow));
				alpha = mix(alpha, 1.0, pull * grow);
			}
			linkGlow = max(linkGlow, pull * grow * select(0.35, 1.0, joins));
		}
	}

	// The first MAX_TOUCHES points are invisible probes in TouchDesigner.
	if (id < u32(MAX_TOUCHES)) {
		alpha = 0.0;
	}

	pos3 = vec3f(clamp(pos3.xy, -halfW * 1.05, halfW * 1.05), pos3.z);
	// surface light and shadow on the folds (Shading), read from the per-frame fold texture;
	// products and filaments keep more of their own light
	let fs = textureSampleLevel(folds, foldsSampler, clamp(shadeP / wall.xy + 0.5, vec2f(0.0), vec2f(1.0)), 0.0);
	let shadeAmt = vol.w * (1.0 - 0.45 * formE) * (1.0 - streamE) * (1.0 - prodE);
	// crests may brighten a little, never enough to bleach the photo colours
	col *= mix(1.0, min(fs.r, 1.12), shadeAmt);
	// the bridge lights up the particles it uses
	col = mix(col, min(col * 1.8 + 0.3, vec3f(1.0)), vec3f(linkGlow * 0.9));
	pos3.z += (fs.g - 0.45) * depth * 0.25;   // folds stand out in depth
	// the sphere sprite darkens every point a little; lift the product shape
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
	let blobW = select(core, 2.0, streamE > 0.5);   // 2 = filament particle (the sim may snap it)

	if (wall.z > 0.5) {
		// (re)start: like the Feedback POP snapshot, every particle starts on its target
		return mat4x4f(vec4f(tgt, targetSz), vec4f(0.0, 0.0, 0.0, blobW), targetCol, vec4f(0.0));
	}
	return springStep(id, prevP, prevV, prevC, tgt, targetCol, targetSz, blobW,
	                  sim, phys, view, touches, hands, zoneData, density, densitySampler);
}

// ---------------------------------------------------------------------------
// constants and helpers (same names and maths as the GLSL originals)
// ---------------------------------------------------------------------------

const TAU = 6.28318530718;
const SIGMA = 0.42;        // gaussian spread of a form, in units of its radius
const PHOTO_SPAN = 0.9;    // the photo covers -0.9..0.9 radius around the centre
const MAX_FORMS = 8u;
const MAX_GROUPS = 25;     // must match the width of zoneData (particles.js)
const MAX_LINKS = 4;       // must match MAX_LINKS in src/links.js

struct Form {
	c: vec2f,        // centre (m)
	z: f32,          // depth layer (m)
	r: f32,          // radius (m)
	rot: mat2x2f,    // orientation
	st: vec2f,       // ellipse stretch
	pid: f32,        // current photo slice
	pidB: f32,       // next photo slice
	blendB: f32,     // crossfade 0..1 from pid to pidB
	seq: u32,        // this form's position in the photo cycle
	step: u32,       // current cycle step
}

struct Formation {
	p: vec3f,        // target position (m)
	tuv: vec2f,      // photo coordinate
	fringe: f32,     // 0 = inside the shape, 1 = loose fringe
}

struct Filament {
	p: vec3f,        // position on the path (m)
	tuv: vec2f,      // photo coordinate of the material under the hand
	u: f32,          // 0 = start in the field, 1 = at the hand
	ue: f32,         // u with ease-in (particles speed up near the hand)
}

// Per-particle context that glsl_field keeps in globals (see main function).
struct Ctx {
	wipe: f32,       // slow noise 0..1 at the particle: drives organic image morphs
	zoneN: f32,      // second noise for the edges of filter zones
	zoneW: f32,      // influence 0..1 of the strongest filter zone here
	zoneG: i32,      // that zone's subcategory, -1 = none
}

// (first photo id, photo count >= 1) of subcategory g
fn groupRange(data: texture_2d<f32>, g: i32) -> vec2u {
	let r = textureLoad(data, vec2i(g, 2), 0);
	return vec2u(u32(r.x + 0.5), max(u32(r.y + 0.5), 1u));
}

// Filter event timeline: trigger -> acceleration -> redistribution -> formation ->
// settle. age = seconds since a phone picked the filter.
fn zoneEnergy(age: f32) -> f32 {
	return smoothstep(0.0, 0.6, age) * (1.0 - smoothstep(2.5, 9.0, age));
}

fn zoneForm(age: f32) -> f32 {
	return smoothstep(0.3, 4.0, age);
}

// Random 0..1 per (element, salt); changes with the Seed parameter (glsl_field).
fn rnd(i: u32, salt: u32, seed: u32) -> f32 {
	return f32(hashU((i * 0x9E3779B9u) ^ hashU(salt + seed * 0x85EBCA6Bu))) / 4294967295.0;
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

// Photo colour for the web. Many product photos sit on a white studio background: those
// flat white areas read as dull, empty patches on the wall. Where the photo is near-white
// and colourless, read closer to the photo's centre (where the product is) instead; if it
// is still white there, keep it but much dimmer, so the wall stays rich in colour.
fn photoCol(tex: texture_2d_array<f32>, smp: sampler, cut: texture_2d_array<f32>, cutSmp: sampler,
            uvIn: vec2f, pid: f32, bg: f32) -> vec3f {
	var uv = uvIn;
	var c = photo(tex, smp, uv, pid).rgb;
	for (var k = 0; k < 2; k++) {
		if (!isBlank(c)) {
			break;
		}
		uv = 0.5 + (uv - 0.5) * 0.5;
		c = photo(tex, smp, uv, pid).rgb;
	}
	return select(c, c * 0.45, isBlank(c)) * productMask(cut, cutSmp, uv, pid, bg);
}

// Photo colour of a product formation, with its background dimmed (productMask()).
fn matCol(tex: texture_2d_array<f32>, smp: sampler, cut: texture_2d_array<f32>, cutSmp: sampler,
          uv: vec2f, pid: f32, bg: f32) -> vec3f {
	return photo(tex, smp, uv, pid).rgb * productMask(cut, cutSmp, uv, pid, bg);
}

// 1 on the product, `bg` on its background. A white product on a white studio background
// otherwise reads as one flat white cloud; with the background darker its shape shows.
// The cut-out (same framing as the photo, stored v up) knows where the product is.
// Not in TouchDesigner (bg = 1 gives the original colours).
fn productMask(cut: texture_2d_array<f32>, smp: sampler, uv: vec2f, pid: f32, bg: f32) -> f32 {
	let a = textureSampleLevel(cut, smp, uv, i32(pid + 0.5), 0.0).a;
	return mix(bg, 1.0, a);
}

// near-white and colourless (studio background)
fn isBlank(c: vec3f) -> bool {
	let mx = max(c.r, max(c.g, c.b));
	return mx >= 0.86 && mx - min(c.r, min(c.g, c.b)) <= 0.09;
}

// Form k of n at time t: spread along the wall so together they cover it and overlap,
// each drifting on its own slow path and cycling photos.
fn makeForm(k: u32, n: u32, nPhotos: u32, t: f32, wall: vec2f, blob: vec4f, flow: vec4f, turb: vec4f, seed: u32) -> Form {
	var f: Form;
	let slot = (f32(k) + 0.5) / f32(n) - 0.5;
	let jx = (rnd(k, 12u, seed) - 0.5) * 0.5 / f32(n);
	let base = vec2f((slot + jx) * wall.x, (rnd(k, 13u, seed) - 0.5) * wall.y * 0.7);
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
	f.seq = baseIdx;
	f.step = cycStep;
	return f;
}

// Photo of this form's cycle within subcategory g (photos are sorted per group).
fn groupPid(f: Form, g: i32, next: bool, zoneData: texture_2d<f32>) -> f32 {
	let grp = groupRange(zoneData, clamp(g, 0, MAX_GROUPS - 1));
	return f32(grp.x + (f.seq + (f.step + select(0u, 1u, next)) * 3u) % grp.y);
}

// The photo a particle shows for this form.
// Organic morph: a slowly drifting noise field (plus a little grain) decides which areas
// already show the next photo, so a new image grows in as flowing regions instead of
// scattered dots. Inside a filter zone the zone's subcategory takes over, spreading from
// its centre with an organic, noise-shaped edge.
fn formPid(f: Form, id: u32, salt: u32, seed: u32, ctx: Ctx, zoneData: texture_2d<f32>) -> f32 {
	let w = mix(ctx.wipe, rnd(id, salt, seed), 0.12);
	let next = w < f.blendB;
	var pid = select(f.pid, f.pidB, next);
	if (ctx.zoneG >= 0) {
		let zn = mix(ctx.zoneN, rnd(id, salt + 77u, seed), 0.12);
		if (zn < ctx.zoneW) {
			pid = groupPid(f, ctx.zoneG, next, zoneData);
		}
	}
	return pid;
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

// Target of particle id inside the formation of touch T, for the material with photo
// slice pid: a few merged lobes placed a little off the hand, with an irregular,
// slowly evolving outline. loose > 0 places the point in a looser cloud around it.
fn formationPoint(id: u32, ku: u32, T: vec4f, pid: f32, t: f32, loose: f32, seed: u32) -> Formation {
	var o: Formation;
	let R = T.w;
	let key = u32(pid) * 31u + ku * 977u + 7u;           // shape per material and hand
	let nL = 2u + hashU(key + seed) % 3u;                // 2..4 lobes

	// the whole shape sits a little off the hand, and drifts slowly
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

// A product chosen on a phone (zone z): an organic blob in which the photo is only subtly
// recognisable - colours and large shapes, no text or fine detail. The outline is a slowly
// changing set of harmonics plus noise. Edge Fray (fray): no clean outline, the density
// thins out gradually and the edge dissolves into loose strands and tufts.
fn productPoint(id: u32, z: i32, Z: vec4f, t: f32, fray: f32, tv: vec3f, seed: u32) -> Formation {
	var o: Formation;
	let zu = u32(z);
	let R = Z.z;
	let a = rnd(id, 310u + zu, seed) * TAU;
	let ph = vec4f(rnd(zu + 40u, 90u, seed), rnd(zu + 40u, 91u, seed), rnd(zu + 40u, 92u, seed), rnd(zu + 40u, 93u, seed)) * TAU
	       + t * vec4f(0.09, -0.07, 0.05, -0.04);
	var rim = 1.0 + 0.16 * sin(2.0 * a + ph.x) + 0.11 * sin(3.0 * a + ph.y)
	        + 0.07 * sin(5.0 * a + ph.z) + 0.04 * sin(7.0 * a + ph.w);
	rim += (0.12 + 0.22 * fray) * snoise(vec3f(cos(a) * 1.5, sin(a) * 1.5, t * 0.06 + f32(z)));
	var rr = sqrt(rnd(id, 311u + zu, seed));
	rr *= 1.0 + (rnd(id, 316u + zu, seed) - 0.5) * 0.4 * fray;   // ragged inner edge
	o.fringe = 0.0;
	if (rnd(id, 312u + zu, seed) < 0.12 + 0.38 * fray) {
		// exponential tail: most just outside, a few far out
		let ext = -log(1.0 - 0.95 * rnd(id, 313u + zu, seed)) * (0.3 + 0.55 * fray);
		rr = 0.8 + ext;
		o.fringe = clamp(ext / (0.8 + 0.8 * fray), 0.0, 1.0);
	}
	let blobR = R * 0.95;
	let dir = vec2f(cos(a), sin(a));
	var local = dir * rr * rim * blobR;
	// photo across the blob, slightly zoomed in (edges and corner text fall outside), and
	// read a little off target so it blurs
	let soft = (vec2f(rnd(id, 314u + zu, seed), rnd(id, 315u + zu, seed)) - 0.5) * 0.07;
	o.tuv = clamp(0.5 + local / (2.0 * blobR * 1.25) + soft, vec2f(0.0), vec2f(1.0));
	// strands: outer particles are carried along a slow flow field, so the edge streams
	// out unevenly instead of lying on a contour
	let outer = max(rr - 0.75, 0.0);
	let q = local / blobR;
	let n1 = snoise(vec3f(q * 1.7, t * 0.08 + f32(z) * 3.1));
	let n2 = snoise(vec3f(q * 1.7 + 7.3, t * 0.08 - f32(z)));
	local += (vec2f(n1, n2) * 0.6 + vec2f(-dir.y, dir.x) * n1 * 0.45) * outer * blobR * fray;
	local += tv.xy * (0.02 + 0.1 * fray * outer);   // the edge keeps moving
	o.p = vec3f(Z.xy + local, 0.0);
	return o;
}

// One particle on a magnetic filament flowing out of hand T (form f is under the hand).
// Filaments come from one to three dominant directions, led by the field's own flow at the
// hand and by the material the hand pulls in; most follow the main direction. Each path is a
// curved (quadratic Bezier) strand from a start point in the field to the hand.
fn filamentPoint(id: u32, ku: u32, T: vec4f, f: Form, tpid: f32, t: f32, depth: f32, stream: vec4f, seed: u32) -> Filament {
	var o: Filament;
	let R = T.w;
	let nFil = max(u32(stream.x), 1u);
	let fi = min(u32(rnd(id, 201u + ku, seed) * f32(nFil)), nFil - 1u);
	let fk2 = fi * 13u + ku * 101u + 5u;
	let toForm = f.c - T.xy;
	let flowDir = -warpField(T.xy, t, seed);
	let mainV = normalize(normalize(toForm + 1e-4) + 0.8 * normalize(flowDir + 1e-4) + 1e-4);
	let mainA = atan2(mainV.y, mainV.x);
	let hk = ku * 31u + u32(f.pid) * 7u;
	let lobePick = rnd(fk2, 214u, seed);
	var lobeA = mainA;                                    // main lobe ~60%
	var lobeLen = 1.0;
	if (lobePick > 0.6) {
		lobeA = mainA + mix(0.9, 1.6, rnd(hk, 215u, seed)) * select(1.0, -1.0, rnd(hk, 216u, seed) < 0.5);
		lobeLen = 0.6;
	}
	if (lobePick > 0.87) {
		lobeA = mainA + 3.14159 + (rnd(hk, 217u, seed) - 0.5) * 1.2;
		lobeLen = 0.35;
	}
	// clustered around the lobe direction, not evenly spread
	let fang = lobeA + (rnd(fk2, 218u, seed) + rnd(fk2, 219u, seed) - 1.0) * 0.55
	         + 0.15 * sin(t * 0.07 + rnd(fk2, 202u, seed) * TAU);
	// uneven lengths: long strands in the main direction, short ones elsewhere
	let fdist = R * lobeLen * mix(0.5, 2.2, pow(rnd(fk2, 204u, seed), 1.6))
	          * (1.0 + 0.15 * sin(t * 0.09 + rnd(fk2, 205u, seed) * TAU));
	let S = T.xy + fdist * vec2f(cos(fang), sin(fang));
	let fdir = normalize(T.xy - S);
	let fperp = vec2f(-fdir.y, fdir.x);
	// curved like fibres: all strands of a lobe bend the same way, a bit more for long ones
	let bend = (0.18 + 0.12 * rnd(fk2, 206u, seed)) * fdist * select(1.0, -1.0, rnd(hk, 220u, seed) < 0.5)
	         + 0.08 * fdist * sin(t * 0.11 + rnd(fk2, 207u, seed) * TAU);
	let Cc = mix(S, T.xy, vec2f(0.5)) + fperp * bend;
	// position along the path: 0 = start in the field, 1 = at the hand; particles speed up
	// a little as they get closer
	// flowing OUT of the hand: the touch is the source of the energy
	o.u = 1.0 - fract(rnd(id, 208u + ku, seed) + t * stream.z * mix(0.8, 1.2, rnd(fk2, 209u, seed)));
	o.ue = pow(o.u, 1.35);
	let ue = o.ue;
	var B = (1.0 - ue) * (1.0 - ue) * S + 2.0 * (1.0 - ue) * ue * Cc + ue * ue * T.xy;
	// fine organic wiggle across the path, thinning toward the hand
	let wig = snoise(vec3f(ue * 5.0, f32(fi) * 3.7, t * 0.3));
	B += fperp * wig * 0.015 * fdist * (1.0 - ue);
	// filament thickness: a few millimetres of scatter (hair-thin)
	B += (vec2f(rnd(id, 211u + ku, seed), rnd(id, 212u + ku, seed)) - 0.5) * 0.003;
	let fz = (rnd(fk2, 210u, seed) - 0.5) * depth * 0.35 * sin(ue * 3.14159);
	o.p = vec3f(B, fz);
	o.tuv = mirrorUV(0.5 + (B - T.xy) / (2.0 * fdist));
	return o;
}
