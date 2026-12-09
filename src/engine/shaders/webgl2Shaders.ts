export const VERT_FULLSCREEN_QUAD = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  float x = float((gl_VertexID & 1) << 2);
  float y = float((gl_VertexID & 2) << 1);
  vUv = vec2(x * 0.5, y * 0.5);
  gl_Position = vec4(x - 1.0, y - 1.0, 0.0, 1.0);
}
`;

export const FRAG_PASSTHROUGH = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
void main() {
  fragColor = texture(uSource, vUv);
}
`;

/**
 * WebGL2 Transform Feedback GPU Particle Simulation Shader.
 * Runs physics integration directly on GPU buffers (zero CPU per-particle loop).
 * Attribute / output layout:
 *   vec4 aState0 = (x, y, vx, vy) in normalized clip space [-1..1]
 *   vec4 aState1 = (life, maxLife, size, seed)
 */
export const VERT_PARTICLE_TF_UPDATE = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aState0;
layout(location = 1) in vec4 aState1;

uniform float uDt;
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uBeatImpulse;

out vec4 vNextState0;
out vec4 vNextState1;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 pos = aState0.xy;
  vec2 vel = aState0.zw;
  float life = aState1.x + uDt;
  float maxLife = max(0.35, aState1.y);
  float size = aState1.z;
  float seed = aState1.w;

  // Curl / vortex force field modulated by audio bands
  float angle = atan(pos.y, pos.x);
  float radius = length(pos);
  vec2 tangent = vec2(-pos.y, pos.x) / max(0.08, radius);
  vec2 radial = pos / max(0.08, radius);

  float swirl = (0.45 + uMid * 1.45) * sin(radius * 4.2 - uTime * 1.8 + seed * 6.2831);
  float pulseOut = (uBass * 0.85 + uBeatImpulse * 1.35) * (0.4 + 0.6 * fract(seed * 7.13));

  vel += (tangent * swirl + radial * pulseOut - pos * 0.32) * uDt;
  vel *= exp(-1.65 * uDt);
  pos += vel * uDt;

  if (life >= maxLife || abs(pos.x) > 1.25 || abs(pos.y) > 1.25) {
    float r1 = hash12(vec2(seed * 91.7, uTime * 13.3 + float(gl_VertexID) * 0.017));
    float r2 = hash12(vec2(seed * 37.1, uTime * 7.9 + float(gl_VertexID) * 0.031));
    float spawnAngle = r1 * 6.2831853;
    float spawnRadius = 0.08 + r2 * (0.65 + uBass * 0.25);
    pos = vec2(cos(spawnAngle), sin(spawnAngle)) * spawnRadius;
    vel = vec2(cos(spawnAngle + 1.57), sin(spawnAngle + 1.57)) * (0.18 + r1 * 0.38);
    life = 0.0;
    maxLife = 1.2 + r2 * 2.4;
    size = 0.012 + r1 * (0.028 + uTreble * 0.018);
  }

  vNextState0 = vec4(pos, vel);
  vNextState1 = vec4(life, maxLife, size, seed);
}
`;

export const FRAG_PARTICLE_TF_DUMMY = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(0.0); }
`;

/**
 * Batched GPU Instanced Sprite Particle Shader.
 * Reads instance layout from GpuRenderBatcher [x, y, z, size, rotation, atlasTile, r, g, b, a].
 */
export const VERT_PARTICLE_INSTANCED = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aPosSize;      // x, y, z, size
layout(location = 1) in vec2 aRotTile;      // rotation, atlasTile (0..3)
layout(location = 2) in vec4 aColor;        // r, g, b, a

uniform float uAspect; // width / height

out vec2 vAtlasUv;
out vec4 vColor;

void main() {
  // Quad triangle strip vertices via gl_VertexID (0..3)
  float qx = (gl_VertexID == 1 || gl_VertexID == 3) ? 1.0 : -1.0;
  float qy = (gl_VertexID >= 2) ? 1.0 : -1.0;

  float c = cos(aRotTile.x);
  float s = sin(aRotTile.x);
  vec2 rotated = vec2(qx * c - qy * s, qx * s + qy * c);
  vec2 scaled = rotated * aPosSize.w;
  scaled.x /= max(0.25, uAspect);

  gl_Position = vec4(aPosSize.xy + scaled, 0.0, 1.0);

  vec2 localUv = vec2(qx * 0.5 + 0.5, qy * 0.5 + 0.5);
  float tile = floor(aRotTile.y + 0.5);
  float tx = mod(tile, 2.0);
  float ty = floor(tile * 0.5);
  vAtlasUv = (localUv + vec2(tx, ty)) * 0.5;
  vColor = aColor;
}
`;

export const FRAG_PARTICLE_INSTANCED = `#version 300 es
precision highp float;

in vec2 vAtlasUv;
in vec4 vColor;
out vec4 fragColor;

uniform sampler2D uAtlas;

void main() {
  vec4 tex = texture(uAtlas, vAtlasUv);
  float alpha = tex.a * vColor.a;
  if (alpha <= 0.004) discard;
  fragColor = vec4(vColor.rgb * tex.rgb * alpha, alpha);
}
`;

/**
 * FSR 1-style EASU (Edge-Adaptive Spatial Upscaling) adapted cleanly from
 * MIT FidelityFX FSR equations (GPUOpen-Effects/FidelityFX-FSR) for WebGL2 GLSL ES 3.00.
 * Uses 12-tap directional Lanczos2-windowed anisotropic filter without textureGather dependency.
 */
export const FRAG_FSR1_EASU = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uInputSize;
uniform vec2 uOutputSize;

float fsrLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void easuTap(
  inout vec3 aC,
  inout float aW,
  vec2 off,
  vec2 dir,
  vec2 len,
  float lob,
  float clp,
  vec3 c
) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x)));
  v *= len;
  float d2 = min(dot(v, v), clp);
  // Lanczos2 polynomial approximation: ((2/5 * d2 - 1)^2 * (25/16) - (25/16 - 1)) * (1/4 * d2 - 1)^2
  float wB = 0.4 * d2 - 1.0;
  float wA = lob * d2 - 1.0;
  wB *= wB;
  wA *= wA;
  wB = (25.0 / 16.0) * wB - (25.0 / 16.0 - 1.0);
  float w = wB * wA;
  aC += c * w;
  aW += w;
}

void easuSet(
  inout vec2 dir,
  inout float len,
  vec2 pp,
  bool biS, bool biT, bool biU, bool biV,
  float lA, float lB, float lC, float lD, float lE
) {
  float w = 0.0;
  if (biS) w = (1.0 - pp.x) * (1.0 - pp.y);
  if (biT) w = pp.x * (1.0 - pp.y);
  if (biU) w = (1.0 - pp.x) * pp.y;
  if (biV) w = pp.x * pp.y;

  float dc = lD - lC;
  float cb = lC - lB;
  float lenX = max(abs(dc), abs(cb));
  lenX = lenX > 1e-5 ? (1.0 / lenX) : 0.0;
  float dirX = lD - lB;
  dir.x += dirX * w;
  lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
  lenX *= lenX;
  len += lenX * w;

  float ec = lE - lC;
  float ca = lC - lA;
  float lenY = max(abs(ec), abs(ca));
  lenY = lenY > 1e-5 ? (1.0 / lenY) : 0.0;
  float dirY = lE - lA;
  dir.y += dirY * w;
  lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
  lenY *= lenY;
  len += lenY * w;
}

void main() {
  vec2 invIn = 1.0 / max(vec2(1.0), uInputSize);
  vec2 pp = vUv * uInputSize - 0.5;
  vec2 fp = floor(pp);
  vec2 sub = pp - fp;
  vec2 baseUv = (fp + 0.5) * invIn;

  // 12-tap cross neighborhood:
  //     b c
  //   e f g h
  //   i j k l
  //     n o
  vec3 b = texture(uSource, baseUv + vec2( 0.0, -1.0) * invIn).rgb;
  vec3 c = texture(uSource, baseUv + vec2( 1.0, -1.0) * invIn).rgb;
  vec3 e = texture(uSource, baseUv + vec2(-1.0,  0.0) * invIn).rgb;
  vec3 f = texture(uSource, baseUv + vec2( 0.0,  0.0) * invIn).rgb;
  vec3 g = texture(uSource, baseUv + vec2( 1.0,  0.0) * invIn).rgb;
  vec3 h = texture(uSource, baseUv + vec2( 2.0,  0.0) * invIn).rgb;
  vec3 i = texture(uSource, baseUv + vec2(-1.0,  1.0) * invIn).rgb;
  vec3 j = texture(uSource, baseUv + vec2( 0.0,  1.0) * invIn).rgb;
  vec3 k = texture(uSource, baseUv + vec2( 1.0,  1.0) * invIn).rgb;
  vec3 l = texture(uSource, baseUv + vec2( 2.0,  1.0) * invIn).rgb;
  vec3 n = texture(uSource, baseUv + vec2( 0.0,  2.0) * invIn).rgb;
  vec3 o = texture(uSource, baseUv + vec2( 1.0,  2.0) * invIn).rgb;

  float bL = fsrLuma(b); float cL = fsrLuma(c);
  float eL = fsrLuma(e); float fL = fsrLuma(f);
  float gL = fsrLuma(g); float hL = fsrLuma(h);
  float iL = fsrLuma(i); float jL = fsrLuma(j);
  float kL = fsrLuma(k); float lL = fsrLuma(l);
  float nL = fsrLuma(n); float oL = fsrLuma(o);

  vec2 dir = vec2(0.0);
  float len = 0.0;
  easuSet(dir, len, sub, true,  false, false, false, bL, eL, fL, gL, jL);
  easuSet(dir, len, sub, false, true,  false, false, cL, fL, gL, hL, kL);
  easuSet(dir, len, sub, false, false, true,  false, fL, iL, jL, kL, nL);
  easuSet(dir, len, sub, false, false, false, true,  gL, jL, kL, lL, oL);

  float dirR = dot(dir, dir);
  bool zro = dirR < (1.0 / 32768.0);
  dir = zro ? vec2(1.0, 0.0) : normalize(dir);

  len *= 0.5;
  len *= len;
  float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
  float clp = 1.0 / lob;

  vec3 min4 = min(min(f, g), min(j, k));
  vec3 max4 = max(max(f, g), max(j, k));

  vec3 aC = vec3(0.0);
  float aW = 0.0;
  easuTap(aC, aW, vec2( 0.0, -1.0) - sub, dir, len2, lob, clp, b);
  easuTap(aC, aW, vec2( 1.0, -1.0) - sub, dir, len2, lob, clp, c);
  easuTap(aC, aW, vec2(-1.0,  1.0) - sub, dir, len2, lob, clp, i);
  easuTap(aC, aW, vec2( 0.0,  1.0) - sub, dir, len2, lob, clp, j);
  easuTap(aC, aW, vec2( 0.0,  0.0) - sub, dir, len2, lob, clp, f);
  easuTap(aC, aW, vec2(-1.0,  0.0) - sub, dir, len2, lob, clp, e);
  easuTap(aC, aW, vec2( 1.0,  0.0) - sub, dir, len2, lob, clp, g);
  easuTap(aC, aW, vec2( 2.0,  0.0) - sub, dir, len2, lob, clp, h);
  easuTap(aC, aW, vec2( 1.0,  1.0) - sub, dir, len2, lob, clp, k);
  easuTap(aC, aW, vec2( 2.0,  1.0) - sub, dir, len2, lob, clp, l);
  easuTap(aC, aW, vec2( 0.0,  2.0) - sub, dir, len2, lob, clp, n);
  easuTap(aC, aW, vec2( 1.0,  2.0) - sub, dir, len2, lob, clp, o);

  // Anti-ringing clamp to 2x2 local neighborhood bounds
  vec3 upscaled = clamp(aC / max(1e-5, aW), min4, max4);
  fragColor = vec4(upscaled, 1.0);
}
`;

/**
 * FSR 1-style RCAS (Robust Contrast-Adaptive Sharpening) with noise suppression.
 */
export const FRAG_FSR1_RCAS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uOutputSize;
uniform float uSharpness; // 0.0 = soft, 1.0 = max crispness

#define FSR_RCAS_LIMIT (0.25 - (1.0 / 16.0))

void main() {
  vec2 invOut = 1.0 / max(vec2(1.0), uOutputSize);
  vec3 b = texture(uSource, vUv + vec2( 0.0, -1.0) * invOut).rgb;
  vec3 d = texture(uSource, vUv + vec2(-1.0,  0.0) * invOut).rgb;
  vec3 e = texture(uSource, vUv).rgb;
  vec3 f = texture(uSource, vUv + vec2( 1.0,  0.0) * invOut).rgb;
  vec3 h = texture(uSource, vUv + vec2( 0.0,  1.0) * invOut).rgb;

  float bL = b.b * 0.5 + (b.r * 0.5 + b.g);
  float dL = d.b * 0.5 + (d.r * 0.5 + d.g);
  float eL = e.b * 0.5 + (e.r * 0.5 + e.g);
  float fL = f.b * 0.5 + (f.r * 0.5 + f.g);
  float hL = h.b * 0.5 + (h.r * 0.5 + h.g);

  // Noise suppression term
  float nz = 0.25 * (bL + dL + fL + hL) - eL;
  float maxN = max(max(max(bL, dL), max(fL, hL)), eL);
  float minN = min(min(min(bL, dL), min(fL, hL)), eL);
  nz = clamp(abs(nz) / max(1e-5, maxN - minN), 0.0, 1.0);
  nz = -0.5 * nz + 1.0;

  vec3 mn4 = min(min(b, d), min(f, h));
  vec3 mx4 = max(max(b, d), max(f, h));

  vec3 hitMin = min(mn4, e) / max(vec3(1e-5), 4.0 * mx4);
  vec3 hitMax = (1.0 - max(mx4, e)) / max(vec3(1e-5), 4.0 * mn4 - 4.0);
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-FSR_RCAS_LIMIT, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * clamp(uSharpness, 0.0, 1.0) * nz;

  float rcpL = 1.0 / max(1e-5, 4.0 * lobe + 1.0);
  vec3 outColor = clamp((lobe * (b + d + f + h) + e) * rcpL, 0.0, 1.0);
  fragColor = vec4(outColor, 1.0);
}
`;

/**
 * Dense Block-Matching + Coarse-to-Fine Optical Flow Shader.
 * Estimates pixel displacement from uPrevTex -> uCurrTex.
 * Encodes velocity into RGBA8 (0..1 -> -MAX_SHIFT..+MAX_SHIFT UV space) + confidence in B channel.
 */
export const FRAG_OPTICAL_FLOW = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevTex;
uniform sampler2D uCurrTex;
uniform sampler2D uPrevFlow;
uniform vec2 uFlowSize;
uniform float uHasPrevFlow;

const float MAX_FLOW_PX = 16.0;

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float sad3x3(vec2 uv, vec2 shiftPx, vec2 invSize) {
  float err = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 off = vec2(float(dx), float(dy)) * invSize;
      float c = luma(texture(uCurrTex, uv + off).rgb);
      float p = luma(texture(uPrevTex, uv + off - shiftPx * invSize).rgb);
      err += abs(c - p);
    }
  }
  return err / 9.0;
}

void main() {
  vec2 invSize = 1.0 / max(vec2(1.0), uFlowSize);

  // Temporal flow initialization for smooth convergence
  vec2 bestShift = vec2(0.0);
  if (uHasPrevFlow > 0.5) {
    vec2 enc = texture(uPrevFlow, vUv).rg;
    bestShift = (enc - 0.5) * 2.0 * MAX_FLOW_PX * 0.55;
  }

  float zeroCost = sad3x3(vUv, vec2(0.0), invSize);
  float bestCost = sad3x3(vUv, bestShift, invSize);
  if (zeroCost <= bestCost) {
    bestShift = vec2(0.0);
    bestCost = zeroCost;
  }

  // Hierarchical diamond search steps: 4px -> 2px -> 1px -> 0.5px
  for (int pass = 0; pass < 4; pass++) {
    float stepPx = pass == 0 ? 4.0 : (pass == 1 ? 2.0 : (pass == 2 ? 1.0 : 0.5));
    vec2 candCenter = bestShift;
    for (int d = 0; d < 8; d++) {
      vec2 dir =
        d == 0 ? vec2( 1.0,  0.0) :
        d == 1 ? vec2(-1.0,  0.0) :
        d == 2 ? vec2( 0.0,  1.0) :
        d == 3 ? vec2( 0.0, -1.0) :
        d == 4 ? vec2( 0.707,  0.707) :
        d == 5 ? vec2(-0.707,  0.707) :
        d == 6 ? vec2( 0.707, -0.707) :
                 vec2(-0.707, -0.707);
      vec2 testShift = clamp(candCenter + dir * stepPx, vec2(-MAX_FLOW_PX), vec2(MAX_FLOW_PX));
      float cost = sad3x3(vUv, testShift, invSize);
      if (cost + 0.0015 < bestCost) {
        bestCost = cost;
        bestShift = testShift;
      }
    }
  }

  // Bias toward zero on flat/noisy regions to suppress false background shimmer
  if (bestCost > zeroCost - 0.006) {
    bestShift *= 0.25;
  }

  float confidence = clamp(1.0 - bestCost * 3.8, 0.0, 1.0);
  vec2 encoded = clamp(bestShift / (2.0 * MAX_FLOW_PX) + 0.5, 0.0, 1.0);
  fragColor = vec4(encoded.x, encoded.y, confidence, 1.0);
}
`;

/**
 * FSR 2-Style Temporal Accumulation Shader (Investigative GPU History Reprojection).
 * Warps prior output history along optical flow vectors, clamps to 3x3 YCoCg variance bounds
 * to eliminate ghosting/disocclusion trails, and blends with current EASU upscaled sample.
 */
export const FRAG_FSR2_TEMPORAL = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uCurrentUpscaled;
uniform sampler2D uHistoryTex;
uniform sampler2D uFlowTex;
uniform vec2 uOutputSize;
uniform vec2 uFlowSize;
uniform float uHasHistory;

const float MAX_FLOW_PX = 16.0;

vec3 rgbToYCoCg(vec3 c) {
  float y = dot(c, vec3(0.25, 0.5, 0.25));
  float co = dot(c, vec3(0.5, 0.0, -0.5));
  float cg = dot(c, vec3(-0.25, 0.5, -0.25));
  return vec3(y, co, cg);
}

vec3 ycocgToRgb(vec3 ycc) {
  float y = ycc.x;
  float co = ycc.y;
  float cg = ycc.z;
  return clamp(vec3(y + co - cg, y + cg, y - co - cg), 0.0, 1.0);
}

void main() {
  vec3 curr = texture(uCurrentUpscaled, vUv).rgb;
  if (uHasHistory < 0.5) {
    fragColor = vec4(curr, 1.0);
    return;
  }

  vec4 flowSample = texture(uFlowTex, vUv);
  vec2 flowPx = (flowSample.rg - 0.5) * 2.0 * MAX_FLOW_PX;
  float flowConf = flowSample.b;
  vec2 prevUv = clamp(vUv - flowPx / max(vec2(1.0), uFlowSize), vec2(0.001), vec2(0.999));
  vec3 hist = texture(uHistoryTex, prevUv).rgb;

  // 3x3 neighborhood YCoCg variance clipping
  vec2 invOut = 1.0 / max(vec2(1.0), uOutputSize);
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec3 s = rgbToYCoCg(texture(uCurrentUpscaled, vUv + vec2(float(dx), float(dy)) * invOut).rgb);
      m1 += s;
      m2 += s * s;
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 stddev = sqrt(max(vec3(0.0), m2 / 9.0 - mean * mean));
  float gamma = 1.15;
  vec3 minBox = mean - gamma * stddev;
  vec3 maxBox = mean + gamma * stddev;

  vec3 histYcc = clamp(rgbToYCoCg(hist), minBox, maxBox);
  vec3 clampedHist = ycocgToRgb(histYcc);

  // Disocclusion check via color difference between clamped history and current
  float colorDiff = length(curr - clampedHist);
  float disocclusion = smoothstep(0.04, 0.28, colorDiff);
  float historyWeight = mix(0.68 * flowConf, 0.12, disocclusion);

  vec3 resolved = mix(curr, clampedHist, clamp(historyWeight, 0.0, 0.72));
  fragColor = vec4(resolved, 1.0);
}
`;

/**
 * Bidirectional Motion-Compensated Frame Generation Shader (2x & 3x Interpolation).
 * Combines forward warp of uPrevFrame and backward warp of uCurrFrame at phase alpha in (0..1),
 * with symmetric luma-mismatch occlusion & ghosting suppression.
 */
export const FRAG_FRAME_INTERP = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevFrame;
uniform sampler2D uCurrFrame;
uniform sampler2D uFlowTex;
uniform vec2 uFlowSize;
uniform float uAlpha; // Interpolation factor 0..1 (e.g. 0.5 for 2x; 0.333 / 0.667 for 3x)

const float MAX_FLOW_PX = 16.0;

void main() {
  vec4 flowSample = texture(uFlowTex, vUv);
  vec2 flowUv = ((flowSample.rg - 0.5) * 2.0 * MAX_FLOW_PX) / max(vec2(1.0), uFlowSize);
  float conf = flowSample.b;

  // Forward & backward motion-compensated fetch at fractional frame phase uAlpha
  vec2 uvFromPrev = clamp(vUv - flowUv * uAlpha, vec2(0.001), vec2(0.999));
  vec2 uvFromCurr = clamp(vUv + flowUv * (1.0 - uAlpha), vec2(0.001), vec2(0.999));

  vec3 wPrev = texture(uPrevFrame, uvFromPrev).rgb;
  vec3 wCurr = texture(uCurrFrame, uvFromCurr).rgb;
  vec3 linearBlend = mix(texture(uPrevFrame, vUv).rgb, texture(uCurrFrame, vUv).rgb, uAlpha);

  // Bidirectional consistency & ghosting mitigation
  float mismatch = length(wPrev - wCurr);
  float warpTrust = conf * (1.0 - smoothstep(0.08, 0.38, mismatch));
  vec3 warped = mix(wPrev, wCurr, uAlpha);
  vec3 outColor = mix(linearBlend, warped, warpTrust);

  fragColor = vec4(outColor, 1.0);
}
`;

export const FRAG_BLOOM_EXTRACT = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform float uThreshold;

void main() {
  vec3 c = texture(uSource, vUv).rgb;
  float brightness = max(c.r, max(c.g, c.b));
  float knee = 0.25;
  float soft = brightness - uThreshold + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = soft * soft / max(1e-5, 4.0 * knee);
  float contrib = max(soft, brightness - uThreshold) / max(brightness, 1e-4);
  fragColor = vec4(c * max(0.0, contrib), 1.0);
}
`;

export const FRAG_BLUR_SEPARABLE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uDirection; // (1/w, 0) or (0, 1/h)
uniform float uRadius;

void main() {
  vec2 stepUv = uDirection * max(0.5, uRadius);
  vec3 sum = texture(uSource, vUv).rgb * 0.227027;
  sum += texture(uSource, vUv + stepUv * 1.384615).rgb * 0.316216;
  sum += texture(uSource, vUv - stepUv * 1.384615).rgb * 0.316216;
  sum += texture(uSource, vUv + stepUv * 3.230769).rgb * 0.070270;
  sum += texture(uSource, vUv - stepUv * 3.230769).rgb * 0.070270;
  fragColor = vec4(sum, 1.0);
}
`;

/**
 * Final GPU Post-Processing + Before/After Split Comparison Composite Pass.
 * Combines:
 *  - Audio-reactive radial barrel/ripple distortion
 *  - Chromatic aberration
 *  - Bloom + GPU blur
 *  - Motion blur history accumulation
 *  - Optional split-screen comparison: left = raw bilinear internal frame, right = upgraded pipeline
 */
export const FRAG_POST_COMPOSITE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uUpgradedTex;
uniform sampler2D uRawRefTex;
uniform sampler2D uBloomTex;
uniform sampler2D uPrevOutputTex;
uniform vec2 uOutputSize;
uniform float uBloomIntensity;
uniform float uChromaticAberration;
uniform float uDistortion;
uniform float uMotionBlur;
uniform float uBlurStrength;
uniform float uBassEnergy;
uniform float uHasPrevOutput;
uniform float uCompareSplitEnabled;
uniform float uCompareSplitPos;

void main() {
  vec2 center = vUv - 0.5;
  float r2 = dot(center, center);

  // Subtle audio-reactive radial distortion on high distortion setting
  float distFactor = 1.0 + uDistortion * (0.04 + 0.08 * uBassEnergy) * r2;
  vec2 uv = clamp(0.5 + center * distFactor, vec2(0.001), vec2(0.999));

  // Chromatic aberration offset scaled radially from screen center
  vec2 caOffset = center * (uChromaticAberration * (0.006 + 0.008 * uBassEnergy));
  vec3 color;
  if (uChromaticAberration > 0.002) {
    color.r = texture(uUpgradedTex, clamp(uv + caOffset, 0.001, 0.999)).r;
    color.g = texture(uUpgradedTex, uv).g;
    color.b = texture(uUpgradedTex, clamp(uv - caOffset, 0.001, 0.999)).b;
  } else {
    color = texture(uUpgradedTex, uv).rgb;
  }

  vec3 bloom = texture(uBloomTex, uv).rgb;
  if (uBlurStrength > 0.01) {
    color = mix(color, bloom, clamp(uBlurStrength * 0.45, 0.0, 0.45));
  }
  color += bloom * uBloomIntensity;

  // Motion blur decay mix with previous output
  if (uHasPrevOutput > 0.5 && uMotionBlur > 0.01) {
    vec3 prevOut = texture(uPrevOutputTex, vUv).rgb;
    color = mix(color, prevOut, clamp(uMotionBlur * 0.45, 0.0, 0.45));
  }

  color = clamp(color, 0.0, 1.0);

  if (uCompareSplitEnabled > 0.5) {
    if (vUv.x < uCompareSplitPos) {
      color = texture(uRawRefTex, vUv).rgb;
    }
    float distToLine = abs(vUv.x - uCompareSplitPos) * uOutputSize.x;
    if (distToLine < 1.5) {
      color = mix(color, vec3(0.96, 0.72, 0.22), 0.95);
    }
  }

  fragColor = vec4(color, 1.0);
}
`;
