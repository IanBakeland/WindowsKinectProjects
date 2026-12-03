// Colour grade for the WebGL2 path: the same maths as ../grade.wgsl (see there).
// Reads the half-float scene target and writes the final picture to the canvas.

uniform sampler2D sceneTex;
uniform vec2 size;   // drawing buffer size in pixels
uniform vec4 g;      // (vibrance, contrast, warmth, exposure)
out vec4 fragColor;

void main() {
	vec3 c = texture(sceneTex, gl_FragCoord.xy / size).rgb;

	// exposure
	c *= 1.0 + g.w;

	// vibrance: boost saturation most where it is lowest
	float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
	float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
	float boost = g.x * (1.0 - smoothstep(0.0, 0.6, sat));
	c = mix(vec3(lum), c, vec3(1.0 + boost + 0.25 * g.x));

	// warmth: a touch of warm light
	c *= vec3(1.0 + g.z, 1.0, 1.0 - g.z);

	// contrast: soft S-curve, black stays black
	c = clamp(c, vec3(0.0), vec3(1.0));
	c = mix(c, c * c * (3.0 - 2.0 * c), vec3(g.y));

	fragColor = vec4(c, 1.0);
}
