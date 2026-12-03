// ─── GLSL shaders ───────────────────────────────────────────────────────────
// The particle physics runs on the GPU. Each particle is one pixel in two float textures (position and
// velocity); GPUComputationRenderer runs the two "compute" shaders below on every pixel each frame, and the
// points shader then reads the position texture to draw each particle. Nothing goes back to JavaScript.

// 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT) and curl noise built from it.
// Curl noise is divergence-free: particles swirl like a fluid instead of bunching up or spreading out.
// hash3 gives every particle a stable pseudo-random direction from its seed.
const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
vec3 snoise3(vec3 x){ return vec3(snoise(x), snoise(x+vec3(-19.1,33.4,47.2)), snoise(x+vec3(74.2,-124.5,99.4))); }
vec3 curl(vec3 p){
  const float e=0.1; vec3 dx=vec3(e,0.0,0.0), dy=vec3(0.0,e,0.0), dz=vec3(0.0,0.0,e);
  vec3 x0=snoise3(p-dx), x1=snoise3(p+dx), y0=snoise3(p-dy), y1=snoise3(p+dy), z0=snoise3(p-dz), z1=snoise3(p+dz);
  return vec3((y1.z-y0.z)-(z1.y-z0.y), (z1.x-z0.x)-(x1.z-x0.z), (x1.y-x0.y)-(y1.x-y0.x)) / (2.0*e);
}
vec3 hash3(float n){ return fract(sin(vec3(n*127.1, n*311.7, n*74.7))*43758.5453); }
`;

// Velocity update, once per particle per frame.
//   texturePosition / textureVelocity: this particle (xyz; position.w = random seed, velocity.w = attachment 0..1)
//   tHome: its rest position in the web (xyz) and the index of its material (w)
//   uHand[i]: hand slots (xyz = world position, w = active), uHandVel, uPinch (0 = open, 1 = grab)
// Hand arrays are sized at compile time because GLSL needs fixed array lengths.
export const velocityShader = maxHands => /* glsl */`
uniform float uTime, uDt;
uniform sampler2D tHome;
uniform vec4 uHand[${maxHands}];       // xyz = position, w = active
uniform vec3 uHandVel[${maxHands}];
uniform float uPinch[${maxHands}];
uniform float uFold, uFoldScale, uFoldSpeed, uNoiseScale, uNoiseSpeed, uFlow, uHomeK, uDrag, uMaxSpeed;
uniform float uRadius, uGrab, uRelease, uFollowK, uStir, uOrbitOpen, uOrbitPinch;
${NOISE}
void main(){
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 P = texture2D(texturePosition, uv), V = texture2D(textureVelocity, uv), H = texture2D(tHome, uv);
  vec3 p = P.xyz, v = V.xyz;
  float seed = P.w, attach = V.w;

  // rest shape: the web displaced by slow, coherent noise → folding sheets
  vec3 ft = vec3(uTime * uFoldSpeed, 0.0, uTime * uFoldSpeed * 0.7);
  vec3 rest = H.xyz + snoise3(H.xyz * uFoldScale + ft) * uFold
                    + snoise3(H.xyz * uFoldScale * 2.3 + 11.0 + ft * 1.6) * uFold * 0.35;
  vec3 f = curl(p * uNoiseScale + vec3(0.0, 0.0, uTime * uNoiseSpeed)) * uFlow;
  f += (rest - p) * uHomeK * (1.0 - attach);

  // hands stir the fluid and pick up particles
  float inf = 0.0, best = 1e9; vec3 hand = vec3(0.0); float pinch = 0.0;
  for (int i = 0; i < ${maxHands}; i++) {
    if (uHand[i].w < 0.5) continue;
    float d = length(uHand[i].xyz - p);
    float k = 1.0 - smoothstep(0.0, uRadius, d);
    f += uHandVel[i] * k * uStir;
    inf = max(inf, k);
    if (d < best) { best = d; hand = uHand[i].xyz; pinch = uPinch[i]; }
  }
  attach = clamp(attach + (inf * uGrab - uRelease) * uDt, 0.0, 1.0);

  // attached particles swirl around the nearest hand (two hands close together = merged swarm)
  if (best < 1e8 && attach > 0.0) {
    vec3 r = hash3(seed * 1000.0) * 2.0 - 1.0;
    float ang = uTime * (0.5 + fract(seed * 13.7) * 1.3) * (fract(seed * 7.3) > 0.5 ? 1.0 : -1.0);
    float c = cos(ang), s = sin(ang);
    r.xy = mat2(c, -s, s, c) * r.xy;
    float rad = mix(uOrbitOpen, uOrbitPinch, pinch) * (0.3 + 0.7 * fract(seed * 31.1));
    f += (hand + normalize(r + 1e-4) * rad - p) * uFollowK * attach;
  }

  v += f * uDt;
  v *= exp(-uDrag * (1.0 + attach) * uDt);
  float sp = length(v);
  if (sp > uMaxSpeed) v *= uMaxSpeed / sp;
  gl_FragColor = vec4(v, attach);
}`;

// Position update: simple Euler integration with the new velocity. w (the seed) is kept.
export const positionShader = /* glsl */`
uniform float uDt;
void main(){
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 P = texture2D(texturePosition, uv), V = texture2D(textureVelocity, uv);
  gl_FragColor = vec4(P.xyz + V.xyz * uDt, P.w);
}`;

// Draws each particle as a soft round point. Colour = its material's colour, shaded by the direction it
// flows (fake volumetric light), brightened when attached to a hand and when the material is "remembered".
export const pointsVertexShader = materialCount => /* glsl */`
uniform sampler2D tPos, tVel, tHome;
uniform float uSize, uPR;
uniform vec3 uMatColor[${materialCount}];
uniform vec3 uShadow, uLight;
uniform float uShadowMix, uBoost;
uniform float uMem[${materialCount}];
attribute vec2 ref;
attribute float rnd;
varying vec3 vColor;
varying float vAlpha;
void main(){
  vec4 P = texture2D(tPos, ref), V = texture2D(tVel, ref), H = texture2D(tHome, ref);
  int mi = int(H.w + 0.5);
  float mem = uMem[mi];
  vec3 base = uMatColor[mi];
  // fake volumetric light: particles flowing toward the light are lighter, others darker
  vec3 dir = V.xyz / (length(V.xyz) + 1e-4);
  float t = clamp(0.35 + 0.6 * rnd + 0.35 * dot(dir, normalize(vec3(-0.4, 0.7, 0.55))), 0.0, 1.0);
  vec3 col = mix(mix(base, uShadow, uShadowMix), base * uBoost, t);  // shadows towards the background
  col = mix(col, uLight, clamp(length(V.xyz) * 0.06, 0.0, 0.3) + V.w * 0.1);   // highlights: blanc ivoire
  col = mix(col, base * 1.25, mem * 0.5);                    // remembered materials glow
  vec4 mv = modelViewMatrix * vec4(P.xyz, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uPR * (0.45 + rnd) * (1.0 + mem * 0.7) * (10.0 / -mv.z);
  float fog = smoothstep(9.0, 13.0, -mv.z);                  // far particles fade into the room
  vAlpha = mix(0.9, 0.25, fog);
  vColor = col;
}`;

export const pointsFragmentShader = /* glsl */`
varying vec3 vColor;
varying float vAlpha;
void main(){
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, smoothstep(0.5, 0.15, d) * vAlpha);
  #include <colorspace_fragment>
}`;
