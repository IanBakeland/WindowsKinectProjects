// Particle sprites for the WebGL2 path: a small lit sphere per particle, like ../sprite.wgsl.
// One point per particle, read straight from the simulation's state textures (texel = particle index).
// Point size in pixels like the WebGPU sprites: misc.x is "px at 1280 wide", pxScale converts.
// particles-webgl.js splits this file into the vertex and the fragment shader at the marker line below.

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D statePos;
uniform sampler2D stateCol;
uniform int side;
uniform float pxScale;
in vec3 position;   // unused: three only needs an attribute to know how many points to draw
out vec4 vColor;

void main() {
	ivec2 px = ivec2(gl_VertexID % side, gl_VertexID / side);
	vec4 P = texelFetch(statePos, px, 0);
	vColor = texelFetch(stateCol, px, 0);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(P.xyz + position, 1.0);
	gl_PointSize = max(P.w * pxScale, 1.0);
}

//---- fragment

in vec4 vColor;
out vec4 fragColor;

void main() {
	// gl_PointCoord has v down, the sprite maths has v up
	vec2 p = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) * 2.0 - 1.0;
	float r = length(p);
	float a = 1.0 - smoothstep(0.86, 1.0, r);           // crisp anti-aliased round edge
	vec3 n = vec3(p, sqrt(max(1.0 - r * r, 0.0)));      // sphere normal
	vec3 L = normalize(vec3(-0.45, 0.55, 0.70));        // light from top-left front
	float diff = max(dot(n, L), 0.0);
	float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0) * 0.25;
	float c = 0.5 + 0.75 * diff + spec;
	fragColor = vec4(vec3(c) * vColor.rgb, a * vColor.a);
}
