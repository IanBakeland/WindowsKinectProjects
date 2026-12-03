// Fold field for the WebGL2 path: the same maths as ../folds.wgsl (see there), rendered into a
// 768 x 320 half-float target once per frame. snoise() is pasted in front by particles-webgl.js.
// r = light term, g = fold height (0 = crease, 1 = crest); texel row 0 = uv.y 0, as the particles sample it.

uniform vec4 fold;   // (wall width m, wall height m, time, unused)
uniform vec2 size;   // target size in texels
out vec4 fragColor;

float foldHeight(vec2 q, float t) {
	float r1 = 1.0 - abs(snoise(vec3(q * 1.5, t * 0.035 + 5.0)));
	float r2 = 1.0 - abs(snoise(vec3(q * 3.4 + 3.3, t * 0.05)));
	return 0.65 * r1 * r1 + 0.35 * r2 * r2;
}

void main() {
	vec2 uv = gl_FragCoord.xy / size;
	float t = fold.z;
	vec2 p = (uv - 0.5) * fold.xy;      // wall position (m)
	vec2 w = 0.35 * vec2(snoise(vec3(p * 0.5, t * 0.025 + 11.0)),
	                     snoise(vec3(p * 0.5 + 4.1, t * 0.025 + 11.0)));
	vec2 q = p + w;
	const float E = 0.018;
	float h = foldHeight(q, t);
	float hx = foldHeight(q + vec2(E, 0.0), t);
	float hy = foldHeight(q + vec2(0.0, E), t);
	vec3 n = normalize(vec3(-(hx - h) / E * 1.1, -(hy - h) / E * 1.1, 1.0));
	vec3 L = normalize(vec3(-0.5, 0.6, 0.62));
	float lam = max(dot(n, L), 0.0);
	float cavity = mix(0.18, 1.0, smoothstep(0.05, 0.7, h));
	fragColor = vec4((0.12 + 1.25 * lam) * cavity, h, 0.0, 1.0);
}
