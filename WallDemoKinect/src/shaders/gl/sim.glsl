// Particle field + physics for the WebGL2 path, one step per frame.
//
// A line-by-line port of the earlier WebGPU field's particles.wgsl (in git history before TouchWall's
// particle system replaced it): same maths, same rnd() salts. This WebGL2 field is kept as it was, for
// GPUs without WebGPU; it has no materials, bridges or bloom (see particles-webgl.js).
//
// WebGL2 has no compute shaders, so this is a fragment shader over the state textures (like three's
// GPUComputationRenderer): texel (x, y) holds particle y * side + x, and the three outputs are written
// to three textures at once (multiple render targets). particles-webgl.js pastes noise.glsl in front.

uniform sampler2D prevPos;   // xyz = position, w = point size (px at 1280 wide)
uniform sampler2D prevVel;   // xyz = velocity, w = core
uniform sampler2D prevCol;   // rgba
uniform highp sampler2DArray photos;
uniform sampler2D folds;
uniform int side;            // state texture width
uniform int nPhotos;         // layers in the photo array (WGSL: textureNumLayers)
uniform vec4 wall, blob, shape, flow, turb, vol, sim, misc;
uniform vec4 gathers[MAX_PEOPLE];   // per person: (x, y, gather 0..1, radius)
uniform vec4 winds[MAX_PEOPLE];     // per person: (vx, unused, wind 0..1, radius)

layout(location = 0) out vec4 outPos;
layout(location = 1) out vec4 outVel;
layout(location = 2) out vec4 outCol;

const float TAU = 6.28318530718;
const float SIGMA = 0.42;
const float PHOTO_SPAN = 0.9;
const uint MAX_FORMS = 8u;
const float COLOR_TIME = 0.7;

struct Form {
	vec2 c;
	float z;
	float r;
	mat2 rot;
	vec2 st;
	float pid;
	float pidB;
	float blendB;
};

struct Formation {
	vec3 p;
	vec2 tuv;
	float fringe;
};

uint hashU(uint x) {
	x ^= x >> 16u;
	x *= 0x7feb352du;
	x ^= x >> 15u;
	x *= 0x846ca68bu;
	x ^= x >> 16u;
	return x;
}

float rnd(uint i, uint salt, uint seed) {
	return float(hashU((i * 0x9E3779B9u) ^ hashU(salt + seed * 0x85EBCA6Bu))) / 4294967295.0;
}

float simRnd(uint i, uint salt) {
	return float(hashU((i * 0x9E3779B9u) ^ hashU(salt))) / 4294967295.0;
}

vec2 gauss2(uint i, uint salt, uint seed) {
	float r = sqrt(-2.0 * log(max(rnd(i, salt, seed), 1e-6)));
	float a = rnd(i, salt + 1u, seed) * TAU;
	return r * vec2(cos(a), sin(a));
}

vec2 mirrorUV(vec2 uv) {
	return 1.0 - abs(1.0 - mod(uv, 2.0));
}

float sstep(float e0, float e1, float x) {
	float s = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
	return s * s * (3.0 - 2.0 * s);
}

vec4 photo(vec2 uv, float pid) {
	return textureLod(photos, vec3(uv.x, 1.0 - uv.y, float(int(pid + 0.5))), 0.0);
}

Form makeForm(uint k, uint n, uint np, float t, uint seed) {
	Form f;
	float slot = (float(k) + 0.5) / float(n) - 0.5;
	float jx = (rnd(k, 12u, seed) - 0.5) * 0.5 / float(n);
	vec2 base = vec2((slot + jx) * wall.x, (rnd(k, 13u, seed) - 0.5) * wall.y * 0.45);
	vec2 freq = mix(vec2(0.07), vec2(0.15), vec2(rnd(k, 20u, seed), rnd(k, 21u, seed)));
	vec2 ph = vec2(rnd(k, 22u, seed), rnd(k, 23u, seed)) * TAU;
	f.c = base + flow.y * vec2(sin(t * freq.x + ph.x), 0.6 * sin(t * freq.y + ph.y));
	f.z = turb.y * (0.5 * (rnd(k, 26u, seed) - 0.5) + 0.25 * sin(t * 0.09 + ph.y));
	f.r = mix(blob.z, blob.w, rnd(k, 11u, seed));
	float a = rnd(k, 14u, seed) * TAU + t * (rnd(k, 24u, seed) - 0.5) * 0.08;
	f.rot = mat2(cos(a), sin(a), -sin(a), cos(a));
	float breathe = 1.0 + 0.08 * sin(t * 0.21 + ph.x * 1.7);
	f.st = vec2(mix(1.0, 1.6, rnd(k, 15u, seed)), mix(0.65, 1.0, rnd(k, 16u, seed))) * breathe;

	uint offs = hashU(seed + 3u) % np;
	float cyc = t / max(flow.w, 1.0) + rnd(k, 25u, seed);
	uint cycStep = uint(floor(cyc));
	uint baseIdx = k * 7u + offs;
	f.pid = float((baseIdx + cycStep * 3u) % np);
	f.pidB = float((baseIdx + (cycStep + 1u) * 3u) % np);
	f.blendB = smoothstep(0.55, 1.0, fract(cyc));
	return f;
}

float formPid(Form f, uint id, uint salt, uint seed, float wipe) {
	float w = mix(wipe, rnd(id, salt, seed), 0.12);
	return w < f.blendB ? f.pidB : f.pid;
}

vec2 toLocal(Form f, vec2 p) {
	return (transpose(f.rot) * (p - f.c)) / (f.st * f.r);
}

vec2 warpField(vec2 p, float t, uint seed) {
	float s = float(seed % 1000u) * 0.37 + t * 0.035;
	vec2 q = p * 0.55;
	vec2 d = vec2(snoise(vec3(q, s)), snoise(vec3(q + 17.3, s)));
	q *= 2.3;
	d += 0.5 * vec2(snoise(vec3(q, s * 1.6 + 5.0)), snoise(vec3(q + 9.1, s * 1.6 + 5.0)));
	return d;
}

vec3 turbulence(vec2 p, uint id, float t, uint seed) {
	float s = t * 0.07;
	vec3 broad = vec3(snoise(vec3(p * 0.8 + 3.1, s)),
	                  snoise(vec3(p * 0.8 + 11.7, s)),
	                  snoise(vec3(p * 0.6 + 23.5, s * 0.8)));
	float ph = rnd(id, 14u, seed) * 100.0;
	vec3 fine = vec3(snoise(vec3(ph, 0.0, t * 0.18)),
	                 snoise(vec3(ph, 7.0, t * 0.18)),
	                 snoise(vec3(ph, 13.0, t * 0.15)));
	return broad + 0.5 * fine;
}

Formation formationPoint(uint id, uint ku, vec4 T, float pid, float t, float loose, uint seed) {
	Formation o;
	float R = T.w;
	uint key = uint(pid) * 31u + ku * 977u + 7u;
	uint nL = 2u + hashU(key + seed) % 3u;

	float oa = rnd(key, 60u, seed) * TAU + 0.9 * sin(t * 0.08 + rnd(key, 61u, seed) * TAU);
	vec2 shapeOff = R * 0.3 * vec2(cos(oa), sin(oa));

	uint j = min(uint(rnd(id, 70u + ku, seed) * float(nL)), nL - 1u);
	uint lk = key * 8u + j;
	float la = rnd(lk, 62u, seed) * TAU + 0.6 * sin(t * 0.07 + rnd(lk, 63u, seed) * TAU);
	float ld = j == 0u ? 0.0
		: R * mix(0.45, 0.85, rnd(lk, 64u, seed)) * (1.0 + 0.15 * sin(t * 0.06 + rnd(lk, 69u, seed) * TAU));
	vec2 lc = shapeOff + ld * vec2(cos(la), sin(la));
	float lr = R * mix(0.55, 0.9, rnd(lk, 65u, seed)) * (j == 0u ? 1.15 : 1.0)
		* (1.0 + 0.14 * sin(t * 0.11 + rnd(lk, 66u, seed) * TAU));
	vec2 st = vec2(mix(0.8, 1.35, rnd(lk, 67u, seed)), 1.0);
	float lo = rnd(lk, 68u, seed) * TAU;

	float a = rnd(id, 72u + ku, seed) * TAU;
	float rr = sqrt(rnd(id, 74u + ku, seed));
	o.fringe = 0.0;
	if (loose > 0.0) {
		o.fringe = 0.6;
		rr = mix(1.0, 1.9, rnd(id, 75u + ku, seed));
	} else if (rnd(id, 76u + ku, seed) < 0.06) {
		o.fringe = rnd(id, 77u + ku, seed);
		rr = 1.0 + o.fringe * 0.5;
	}
	vec2 q = vec2(cos(a), sin(a)) * rr * st * lr;
	float co = cos(lo);
	float so = sin(lo);
	q = mat2(co, so, -so, co) * q;
	vec2 local = lc + q;

	float ns = float(key % 977u) * 0.13;
	vec2 nq = local / R * 1.4;
	local += R * 0.32 * vec2(snoise(vec3(nq, ns + t * 0.11)),
	                         snoise(vec3(nq + 7.7, ns + t * 0.11)));

	o.tuv = mirrorUV(0.5 + (local - shapeOff) / (2.0 * R * 1.5));
	o.p = vec3(T.xy + local, 0.0);
	return o;
}

void main() {
	ivec2 px = ivec2(gl_FragCoord.xy);
	uint id = uint(px.y) * uint(side) + uint(px.x);
	vec4 prevP = texelFetch(prevPos, px, 0);
	vec4 prevV = texelFetch(prevVel, px, 0);
	vec4 prevC = texelFetch(prevCol, px, 0);
	uint seed = uint(shape.x * 7919.0);

	// ------------------------------------------------------------------
	// field: where does this particle want to be, in which colour?
	// ------------------------------------------------------------------
	float t = flow.x;
	uint np = uint(max(nPhotos, 1));
	uint nF = clamp(uint(blob.x), 1u, MAX_FORMS);
	vec2 halfW = wall.xy * 0.5;
	float depth = turb.y;
	float uPoint = misc.x;

	// Loops run to the constant MAX_FORMS and break early: Direct3D's shader compiler (under ANGLE on
	// Windows) handles constant loop bounds far better than uniform ones.
	Form forms[8];
	for (uint k = 0u; k < MAX_FORMS; k++) {
		if (k >= nF) break;
		forms[k] = makeForm(k, nF, np, t, seed);
	}

	vec2 p0;
	float z0;
	float alpha;
	float core;
	float edge = 0.0;
	int own = -1;

	if (rnd(id, 1u, seed) < blob.y) {
		// --- point inside one of the forms ---
		own = int(min(uint(rnd(id, 2u, seed) * float(nF)), nF - 1u));
		Form f = forms[own];
		vec2 lg = gauss2(id, 3u, seed) * SIGMA;
		float g = length(lg) / SIGMA;
		float sw = t * (0.05 + 0.04 * rnd(id, 9u, seed)) / (0.6 + 0.4 * g);
		float cs = cos(sw);
		float sn = sin(sw);
		lg = mat2(cs, sn, -sn, cs) * lg;
		p0 = f.c + f.rot * (lg * f.st * f.r);
		float lens = sqrt(max(1.0 - g * g / 9.0, 0.0));
		z0 = f.z + (rnd(id, 15u, seed) * 2.0 - 1.0) * depth * (0.18 * lens + 0.25 * smoothstep(1.0, 2.5, g));
		vec2 tilt = 0.22 * vec2(sin(t * 0.05 + rnd(uint(own), 27u, seed) * TAU),
		                        sin(t * 0.04 + rnd(uint(own), 28u, seed) * TAU));
		z0 += dot(p0 - f.c, tilt);
		core = exp(-0.5 * g * g);
		alpha = mix(0.22, 1.0, sstep(2.3, 0.7, g));
		edge = max(g - 1.2, 0.0) * shape.z;
	} else {
		// --- faint web over the whole wall: seven bands of particles stream across it ---
		uint band = uint(rnd(id, 6u, seed) * 7.0);
		float cang = (rnd(band, 40u, seed) - 0.5) * 1.1 + (rnd(band, 41u, seed) < 0.5 ? 0.0 : 3.14159);
		float cspd = mix(0.05, 0.14, rnd(band, 42u, seed));
		vec2 u = vec2(rnd(id, 5u, seed), rnd(id, 6u, seed)) + vec2(cos(cang), sin(cang)) * t * cspd / wall.xy;
		p0 = (fract(u) * 2.0 - 1.0) * halfW;
		p0.y += 0.12 * sin(p0.x * 1.3 + t * 0.2 + float(band));
		z0 = (rnd(id, 15u, seed) - 0.5) * depth * 1.4;
		core = 0.0;
		alpha = shape.w;
	}

	float wipe = 0.5 + 0.5 * snoise(vec3(p0 * 0.9, t * 0.02 + 3.7));

	float d2[8];
	float d2min = 1e9;
	for (uint k = 0u; k < MAX_FORMS; k++) {
		if (k >= nF) break;
		vec2 l = toLocal(forms[k], p0);
		d2[k] = dot(l, l) / (SIGMA * SIGMA);
		d2min = min(d2min, d2[k]);
	}
	float wts[8];
	float wsum = 0.0;
	for (uint k = 0u; k < MAX_FORMS; k++) {
		if (k >= nF) break;
		float w = exp(-0.5 * (d2[k] - d2min));
		if (int(k) == own) {
			w *= 1.5;
		}
		wts[k] = w;
		wsum += w;
	}
	float pick = rnd(id, 7u, seed) * wsum;
	uint chosen = nF - 1u;
	for (uint k = 0u; k < MAX_FORMS; k++) {
		if (k >= nF) break;
		pick -= wts[k];
		if (pick <= 0.0) {
			chosen = k;
			break;
		}
	}
	uint alt = chosen;
	float wAlt = 0.0;
	for (uint k = 0u; k < MAX_FORMS; k++) {
		if (k >= nF) break;
		if (k != chosen && wts[k] > wAlt) {
			wAlt = wts[k];
			alt = k;
		}
	}

	Form fc = forms[chosen];
	vec2 uv = mirrorUV(0.5 + toLocal(fc, p0) / (2.0 * PHOTO_SPAN));
	vec3 col = photo(uv, formPid(fc, id, 30u, seed, wipe)).rgb;
	if (alt != chosen) {
		Form fa = forms[alt];
		vec2 uvA = mirrorUV(0.5 + toLocal(fa, p0) / (2.0 * PHOTO_SPAN));
		vec3 colA = photo(uvA, formPid(fa, id, 31u, seed, wipe)).rgb;
		col = mix(col, colA, vec3(0.15 * wAlt / (wts[chosen] + wAlt)));
	}

	vec2 wv = warpField(p0, t, seed);
	vec2 pos = p0 + wv * shape.y * 0.45;
	if (own >= 0 && edge > 0.0) {
		Form f = forms[own];
		vec2 outDir = normalize(p0 - f.c + 1e-5);
		float flowOut = fract(rnd(id, 8u, seed) + t * 0.03 * (0.5 + rnd(id, 10u, seed)));
		pos += (outDir * flowOut + wv * 0.6) * edge * f.r * 0.35;
		alpha *= 1.0 - 0.6 * flowOut;
	}

	float sp = 0.8 + 1.6 * rnd(id, 11u, seed);
	float sph = rnd(id, 12u, seed) * TAU;
	pos += flow.z * 0.006 * vec2(sin(t * sp + sph), cos(t * sp * 1.3 + sph));

	float ti = mix(0.35, 1.65, rnd(id, 13u, seed)) * turb.x;
	vec3 tv = turbulence(p0, id, t, seed) * ti;
	vec3 pos3 = vec3(pos + tv.xy * 0.075, z0 + tv.z * depth * 0.7);
	float swz = 0.08 * ti * sin(t * (0.06 + 0.05 * rnd(id, 16u, seed)) + rnd(id, 17u, seed) * TAU);
	pos3.x += swz * 0.12;
	pos3.z += swz * depth;

	float size = uPoint * mix(0.75, 1.15, core);
	vec2 shadeP = pos;
	float formE = 0.0;

	// --- gather: in front of every standing person the material assembles itself ---
	for (int k = 0; k < MAX_PEOPLE; k++) {
		vec4 T = gathers[k];
		float s = T.z;
		if (s <= 0.001) {
			continue;
		}
		float R = T.w;
		uint ku = uint(k);
		float se = s * s * (3.0 - 2.0 * s);

		uint fk = 0u;
		float best = 1e9;
		for (uint j = 0u; j < MAX_FORMS; j++) {
			if (j >= nF) break;
			vec2 l = toLocal(forms[j], T.xy);
			float d = dot(l, l);
			if (d < best) {
				best = d;
				fk = j;
			}
		}
		float tpid = formPid(forms[fk], id, 32u + ku, seed, wipe);

		vec2 dvec = pos3.xy - T.xy;
		float dl = length(dvec);
		float join = 0.02 + 0.9 * exp(-(dl * dl) / (2.2 * R * 2.2 * R));
		if (rnd(id, 50u + ku, seed) < join) {
			float delay = rnd(id, 40u + ku, seed) * 0.5;
			float e = smoothstep(delay, delay + 0.5, se);
			float freeChance = clamp(turb.z + 0.15 * sin(t * 0.13 + rnd(id, 45u + ku, seed) * TAU), 0.0, 1.0);
			Formation fp;
			vec3 tp;
			float targetAlpha;
			float targetSize;
			if (rnd(id, 46u + ku, seed) < freeChance) {
				// B. free particle: drifts loosely in a cloud around the shape
				fp = formationPoint(id, ku, T, tpid, t, 1.0, seed);
				vec2 fl = vec2(snoise(vec3(fp.p.xy * 1.3, t * 0.06 + 2.0)),
				               snoise(vec3(fp.p.xy * 1.3 + 5.0, t * 0.06 + 2.0)));
				tp = fp.p + vec3(fl * 0.12 * R, 0.0) + tv * vec3(0.04, 0.04, depth * 0.35);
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
			pos3 = mix(pos3, tp, vec3(e));
			shadeP = mix(shadeP, tp.xy, vec2(e));
			float ce = e * (1.0 - 0.6 * fp.fringe);
			vec3 tc = photo(fp.tuv, tpid).rgb;
			col = mix(col, tc, vec3(ce));
			alpha = mix(alpha, targetAlpha, e);
			size = mix(size, targetSize, e);
		} else {
			float fall = exp(-(dl * dl) / (1.6 * R * 1.6 * R)) * se;
			pos3 = vec3(pos3.xy + normalize(dvec + 1e-5) * fall * R * 0.15, pos3.z);
			alpha *= 1.0 - 0.7 * fall;
		}
	}

	pos3 = vec3(clamp(pos3.xy, -halfW * 1.05, halfW * 1.05), pos3.z);
	vec4 fs = textureLod(folds, clamp(shadeP / wall.xy + 0.5, vec2(0.0), vec2(1.0)), 0.0);
	float shadeAmt = vol.w * (1.0 - 0.45 * formE);
	col *= mix(1.0, min(fs.r, 1.12), shadeAmt);
	pos3.z += (fs.g - 0.45) * depth * 0.25;
	col *= mix(1.0, 1.3, formE);

	float camD = max(vol.z, 1.0);
	pos3 = vec3(pos3.xy * (camD - pos3.z) / camD, pos3.z);

	size *= clamp(1.0 + pos3.z * 0.35, 0.7, 1.3);
	alpha *= clamp(1.0 + min(pos3.z, 0.0) * vol.y, 0.25, 1.0);

	vec3 tgt = pos3;
	vec4 targetCol = vec4(col, alpha);
	float targetSz = size;

	// ------------------------------------------------------------------
	// sim: a slow, soft, damped spring toward the target, plus the wind
	// ------------------------------------------------------------------
	if (wall.z > 0.5) {
		outPos = vec4(tgt, targetSz);
		outVel = vec4(0.0, 0.0, 0.0, core);
		outCol = targetCol;
		return;
	}

	vec3 p = prevP.xyz;
	vec3 v = prevV.xyz;
	float dt = clamp(sim.x, 0.0, 1.0 / 30.0);

	float w = mix(0.8, 2.0, simRnd(id, 1u)) * sim.y;
	vec3 acc = (tgt - p) * (w * w) - v * (2.0 * sim.z * w);

	for (int k = 0; k < MAX_PEOPLE; k++) {
		vec4 W = winds[k];
		if (W.z <= 0.001) {
			continue;
		}
		vec2 d = (p.xy - gathers[k].xy) / vec2(W.w, W.w * 1.6);
		float fall = exp(-dot(d, d)) * W.z * sim.w;
		float gust = mix(0.6, 1.4, simRnd(id, 4u));
		float swirl = snoise(vec3(p.xy * 2.0, t * 0.5 + float(k)));
		acc += vec3((vec2(W.x * gust, 0.0) - v.xy) * fall + vec2(0.0, W.x * swirl * 0.6) * fall, 0.0);
	}

	v += acc * dt;
	p += v * dt;

	if (length(tgt - p) > 2.5) {
		p = tgt;
		v = vec3(0.0);
	}

	float diff = length(targetCol - prevC);
	float ct = mix(0.06, COLOR_TIME * mix(0.7, 1.3, simRnd(id, 3u)), smoothstep(0.06, 0.35, diff));
	float kc = 1.0 - exp(-dt / ct);
	outPos = vec4(p, mix(prevP.w, targetSz, kc));
	outVel = vec4(v, core);
	outCol = mix(prevC, targetCol, vec4(kc));
}
