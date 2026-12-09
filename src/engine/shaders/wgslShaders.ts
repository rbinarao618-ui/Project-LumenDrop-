export const WGSL_PARTICLE_COMPUTE = /* wgsl */ `
struct SimUniforms {
  dt: f32,
  time: f32,
  bass: f32,
  mid: f32,
  treble: f32,
  beatImpulse: f32,
  particleCount: u32,
  _pad: u32,
};

struct Particle {
  pos: vec2<f32>,
  vel: vec2<f32>,
  life: f32,
  maxLife: f32,
  size: f32,
  seed: f32,
};

@group(0) @binding(0) var<uniform> sim: SimUniforms;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= sim.particleCount) {
    return;
  }

  var pt = particles[idx];
  var pos = pt.pos;
  var vel = pt.vel;
  var life = pt.life + sim.dt;
  var maxLife = max(0.35, pt.maxLife);
  var size = pt.size;
  let seed = pt.seed;

  let radius = length(pos);
  let tangent = vec2<f32>(-pos.y, pos.x) / max(0.08, radius);
  let radial = pos / max(0.08, radius);

  let swirl = (0.45 + sim.mid * 1.45) * sin(radius * 4.2 - sim.time * 1.8 + seed * 6.2831);
  let pulseOut = (sim.bass * 0.85 + sim.beatImpulse * 1.35) * (0.4 + 0.6 * fract(seed * 7.13));

  vel += (tangent * swirl + radial * pulseOut - pos * 0.32) * sim.dt;
  vel *= exp(-1.65 * sim.dt);
  pos += vel * sim.dt;

  if (life >= maxLife || abs(pos.x) > 1.25 || abs(pos.y) > 1.25) {
    let r1 = hash12(vec2<f32>(seed * 91.7, sim.time * 13.3 + f32(idx) * 0.017));
    let r2 = hash12(vec2<f32>(seed * 37.1, sim.time * 7.9 + f32(idx) * 0.031));
    let spawnAngle = r1 * 6.2831853;
    let spawnRadius = 0.08 + r2 * (0.65 + sim.bass * 0.25);
    pos = vec2<f32>(cos(spawnAngle), sin(spawnAngle)) * spawnRadius;
    vel = vec2<f32>(cos(spawnAngle + 1.57), sin(spawnAngle + 1.57)) * (0.18 + r1 * 0.38);
    life = 0.0;
    maxLife = 1.2 + r2 * 2.4;
    size = 0.012 + r1 * (0.028 + sim.treble * 0.018);
  }

  pt.pos = pos;
  pt.vel = vel;
  pt.life = life;
  pt.maxLife = maxLife;
  pt.size = size;
  particles[idx] = pt;
}
`;

export const WGSL_FULLSCREEN_VERT = /* wgsl */ `
struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VertOut {
  var out: VertOut;
  let x = f32((vid & 1u) << 2u);
  let y = f32((vid & 2u) << 1u);
  // Top-left origin UV (0,0 top-left -> 1,1 bottom-right)
  out.pos = vec4<f32>(x - 1.0, 1.0 - y, 0.0, 1.0);
  out.uv = vec2<f32>(x * 0.5, y * 0.5);
  return out;
}
`;

export const WGSL_PARTICLE_BATCH = /* wgsl */ `
struct BatchUniforms {
  aspect: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

@group(0) @binding(0) var<uniform> uBatch: BatchUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uAtlas: texture_2d<f32>;

struct InstanceIn {
  @location(0) posSize: vec4<f32>,
  @location(1) rotTile: vec2<f32>,
  @location(2) color: vec4<f32>,
};

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, inst: InstanceIn) -> VertOut {
  var out: VertOut;
  let qx = select(-1.0, 1.0, vid == 1u || vid == 3u);
  let qy = select(-1.0, 1.0, vid >= 2u);
  let c = cos(inst.rotTile.x);
  let s = sin(inst.rotTile.x);
  let rotated = vec2<f32>(qx * c - qy * s, qx * s + qy * c);
  var scaled = rotated * inst.posSize.w;
  scaled.x /= max(0.25, uBatch.aspect);
  out.pos = vec4<f32>(inst.posSize.xy + scaled, 0.0, 1.0);

  let localUv = vec2<f32>(qx * 0.5 + 0.5, qy * 0.5 + 0.5);
  let tile = floor(inst.rotTile.y + 0.5);
  let tx = tile % 2.0;
  let ty = floor(tile * 0.5);
  out.uv = (localUv + vec2<f32>(tx, ty)) * 0.5;
  out.color = inst.color;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  let tex = textureSample(uAtlas, uSampler, in.uv);
  let alpha = tex.a * in.color.a;
  if (alpha <= 0.004) {
    discard;
  }
  return vec4<f32>(in.color.rgb * tex.rgb * alpha, alpha);
}
`;

export const WGSL_FSR1_EASU = /* wgsl */ `
struct EasuUniforms {
  inputSize: vec2<f32>,
  outputSize: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uParams: EasuUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uSource: texture_2d<f32>;

fn fsrLuma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.299, 0.587, 0.114));
}

fn easuTap(
  aC: ptr<function, vec3<f32>>,
  aW: ptr<function, f32>,
  off: vec2<f32>,
  dir: vec2<f32>,
  len: vec2<f32>,
  lob: f32,
  clp: f32,
  c: vec3<f32>
) {
  var v = vec2<f32>(dot(off, dir), dot(off, vec2<f32>(-dir.y, dir.x)));
  v *= len;
  let d2 = min(dot(v, v), clp);
  var wB = 0.4 * d2 - 1.0;
  var wA = lob * d2 - 1.0;
  wB *= wB;
  wA *= wA;
  wB = (25.0 / 16.0) * wB - (25.0 / 16.0 - 1.0);
  let w = wB * wA;
  *aC += c * w;
  *aW += w;
}

fn easuSet(
  dir: ptr<function, vec2<f32>>,
  len: ptr<function, f32>,
  pp: vec2<f32>,
  biS: bool, biT: bool, biU: bool, biV: bool,
  lA: f32, lB: f32, lC: f32, lD: f32, lE: f32
) {
  var w = 0.0;
  if (biS) { w = (1.0 - pp.x) * (1.0 - pp.y); }
  if (biT) { w = pp.x * (1.0 - pp.y); }
  if (biU) { w = (1.0 - pp.x) * pp.y; }
  if (biV) { w = pp.x * pp.y; }

  let dc = lD - lC;
  let cb = lC - lB;
  var lenX = max(abs(dc), abs(cb));
  lenX = select(0.0, 1.0 / lenX, lenX > 1e-5);
  let dirX = lD - lB;
  (*dir).x += dirX * w;
  lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
  lenX *= lenX;
  *len += lenX * w;

  let ec = lE - lC;
  let ca = lC - lA;
  var lenY = max(abs(ec), abs(ca));
  lenY = select(0.0, 1.0 / lenY, lenY > 1e-5);
  let dirY = lE - lA;
  (*dir).y += dirY * w;
  lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
  lenY *= lenY;
  *len += lenY * w;
}

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let invIn = 1.0 / max(vec2<f32>(1.0), uParams.inputSize);
  let pp = uv * uParams.inputSize - 0.5;
  let fp = floor(pp);
  let sub = pp - fp;
  let baseUv = (fp + 0.5) * invIn;

  let b = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 0.0, -1.0) * invIn, 0.0).rgb;
  let c = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 1.0, -1.0) * invIn, 0.0).rgb;
  let e = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>(-1.0,  0.0) * invIn, 0.0).rgb;
  let f = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 0.0,  0.0) * invIn, 0.0).rgb;
  let g = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 1.0,  0.0) * invIn, 0.0).rgb;
  let h = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 2.0,  0.0) * invIn, 0.0).rgb;
  let i = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>(-1.0,  1.0) * invIn, 0.0).rgb;
  let j = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 0.0,  1.0) * invIn, 0.0).rgb;
  let k = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 1.0,  1.0) * invIn, 0.0).rgb;
  let l = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 2.0,  1.0) * invIn, 0.0).rgb;
  let n = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 0.0,  2.0) * invIn, 0.0).rgb;
  let o = textureSampleLevel(uSource, uSampler, baseUv + vec2<f32>( 1.0,  2.0) * invIn, 0.0).rgb;

  var dir = vec2<f32>(0.0);
  var len = 0.0;
  easuSet(&dir, &len, sub, true,  false, false, false, fsrLuma(b), fsrLuma(e), fsrLuma(f), fsrLuma(g), fsrLuma(j));
  easuSet(&dir, &len, sub, false, true,  false, false, fsrLuma(c), fsrLuma(f), fsrLuma(g), fsrLuma(h), fsrLuma(k));
  easuSet(&dir, &len, sub, false, false, true,  false, fsrLuma(f), fsrLuma(i), fsrLuma(j), fsrLuma(k), fsrLuma(n));
  easuSet(&dir, &len, sub, false, false, false, true,  fsrLuma(g), fsrLuma(j), fsrLuma(k), fsrLuma(l), fsrLuma(o));

  let dirR = dot(dir, dir);
  let zro = dirR < (1.0 / 32768.0);
  dir = select(normalize(dir), vec2<f32>(1.0, 0.0), zro);

  len *= 0.5;
  len *= len;
  let stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  let len2 = vec2<f32>(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  let lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
  let clp = 1.0 / lob;

  let min4 = min(min(f, g), min(j, k));
  let max4 = max(max(f, g), max(j, k));

  var aC = vec3<f32>(0.0);
  var aW = 0.0;
  easuTap(&aC, &aW, vec2<f32>( 0.0, -1.0) - sub, dir, len2, lob, clp, b);
  easuTap(&aC, &aW, vec2<f32>( 1.0, -1.0) - sub, dir, len2, lob, clp, c);
  easuTap(&aC, &aW, vec2<f32>(-1.0,  1.0) - sub, dir, len2, lob, clp, i);
  easuTap(&aC, &aW, vec2<f32>( 0.0,  1.0) - sub, dir, len2, lob, clp, j);
  easuTap(&aC, &aW, vec2<f32>( 0.0,  0.0) - sub, dir, len2, lob, clp, f);
  easuTap(&aC, &aW, vec2<f32>(-1.0,  0.0) - sub, dir, len2, lob, clp, e);
  easuTap(&aC, &aW, vec2<f32>( 1.0,  0.0) - sub, dir, len2, lob, clp, g);
  easuTap(&aC, &aW, vec2<f32>( 2.0,  0.0) - sub, dir, len2, lob, clp, h);
  easuTap(&aC, &aW, vec2<f32>( 1.0,  1.0) - sub, dir, len2, lob, clp, k);
  easuTap(&aC, &aW, vec2<f32>( 2.0,  1.0) - sub, dir, len2, lob, clp, l);
  easuTap(&aC, &aW, vec2<f32>( 0.0,  2.0) - sub, dir, len2, lob, clp, n);
  easuTap(&aC, &aW, vec2<f32>( 1.0,  2.0) - sub, dir, len2, lob, clp, o);

  let upscaled = clamp(aC / max(1e-5, aW), min4, max4);
  return vec4<f32>(upscaled, 1.0);
}
`;

export const WGSL_FSR1_RCAS = /* wgsl */ `
struct RcasUniforms {
  outputSize: vec2<f32>,
  sharpness: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> uParams: RcasUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uSource: texture_2d<f32>;

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let limit = 0.25 - (1.0 / 16.0);
  let invOut = 1.0 / max(vec2<f32>(1.0), uParams.outputSize);

  let b = textureSampleLevel(uSource, uSampler, uv + vec2<f32>( 0.0, -1.0) * invOut, 0.0).rgb;
  let d = textureSampleLevel(uSource, uSampler, uv + vec2<f32>(-1.0,  0.0) * invOut, 0.0).rgb;
  let e = textureSampleLevel(uSource, uSampler, uv, 0.0).rgb;
  let f = textureSampleLevel(uSource, uSampler, uv + vec2<f32>( 1.0,  0.0) * invOut, 0.0).rgb;
  let h = textureSampleLevel(uSource, uSampler, uv + vec2<f32>( 0.0,  1.0) * invOut, 0.0).rgb;

  let bL = b.b * 0.5 + (b.r * 0.5 + b.g);
  let dL = d.b * 0.5 + (d.r * 0.5 + d.g);
  let eL = e.b * 0.5 + (e.r * 0.5 + e.g);
  let fL = f.b * 0.5 + (f.r * 0.5 + f.g);
  let hL = h.b * 0.5 + (h.r * 0.5 + h.g);

  var nz = 0.25 * (bL + dL + fL + hL) - eL;
  let maxN = max(max(max(bL, dL), max(fL, hL)), eL);
  let minN = min(min(min(bL, dL), min(fL, hL)), eL);
  nz = clamp(abs(nz) / max(1e-5, maxN - minN), 0.0, 1.0);
  nz = -0.5 * nz + 1.0;

  let mn4 = min(min(b, d), min(f, h));
  let mx4 = max(max(b, d), max(f, h));
  let hitMin = min(mn4, e) / max(vec3<f32>(1e-5), 4.0 * mx4);
  let hitMax = (vec3<f32>(1.0) - max(mx4, e)) / max(vec3<f32>(1e-5), 4.0 * mn4 - 4.0);
  let lobeRGB = max(-hitMin, hitMax);
  let lobe = max(-limit, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * clamp(uParams.sharpness, 0.0, 1.0) * nz;

  let rcpL = 1.0 / max(1e-5, 4.0 * lobe + 1.0);
  let outColor = clamp((lobe * (b + d + f + h) + e) * rcpL, vec3<f32>(0.0), vec3<f32>(1.0));
  return vec4<f32>(outColor, 1.0);
}
`;

export const WGSL_OPTICAL_FLOW = /* wgsl */ `
struct FlowUniforms {
  flowSize: vec2<f32>,
  hasPrevFlow: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> uParams: FlowUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uPrevTex: texture_2d<f32>;
@group(0) @binding(3) var uCurrTex: texture_2d<f32>;
@group(0) @binding(4) var uPrevFlow: texture_2d<f32>;

const MAX_FLOW_PX: f32 = 16.0;

fn luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn sad3x3(uv: vec2<f32>, shiftPx: vec2<f32>, invSize: vec2<f32>) -> f32 {
  var err = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy++) {
    for (var dx: i32 = -1; dx <= 1; dx++) {
      let off = vec2<f32>(f32(dx), f32(dy)) * invSize;
      let c = luma(textureSampleLevel(uCurrTex, uSampler, uv + off, 0.0).rgb);
      let p = luma(textureSampleLevel(uPrevTex, uSampler, uv + off - shiftPx * invSize, 0.0).rgb);
      err += abs(c - p);
    }
  }
  return err / 9.0;
}

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let invSize = 1.0 / max(vec2<f32>(1.0), uParams.flowSize);
  var bestShift = vec2<f32>(0.0);
  if (uParams.hasPrevFlow > 0.5) {
    let enc = textureSampleLevel(uPrevFlow, uSampler, uv, 0.0).rg;
    bestShift = (enc - 0.5) * 2.0 * MAX_FLOW_PX * 0.55;
  }

  let zeroCost = sad3x3(uv, vec2<f32>(0.0), invSize);
  var bestCost = sad3x3(uv, bestShift, invSize);
  if (zeroCost <= bestCost) {
    bestShift = vec2<f32>(0.0);
    bestCost = zeroCost;
  }

  let dirs = array<vec2<f32>, 8>(
    vec2<f32>( 1.0,  0.0), vec2<f32>(-1.0,  0.0),
    vec2<f32>( 0.0,  1.0), vec2<f32>( 0.0, -1.0),
    vec2<f32>( 0.707,  0.707), vec2<f32>(-0.707,  0.707),
    vec2<f32>( 0.707, -0.707), vec2<f32>(-0.707, -0.707)
  );
  let steps = array<f32, 4>(4.0, 2.0, 1.0, 0.5);

  for (var passIdx: u32 = 0u; passIdx < 4u; passIdx++) {
    let stepPx = steps[passIdx];
    let center = bestShift;
    for (var d: u32 = 0u; d < 8u; d++) {
      let testShift = clamp(center + dirs[d] * stepPx, vec2<f32>(-MAX_FLOW_PX), vec2<f32>(MAX_FLOW_PX));
      let cost = sad3x3(uv, testShift, invSize);
      if (cost + 0.0015 < bestCost) {
        bestCost = cost;
        bestShift = testShift;
      }
    }
  }

  if (bestCost > zeroCost - 0.006) {
    bestShift *= 0.25;
  }

  let confidence = clamp(1.0 - bestCost * 3.8, 0.0, 1.0);
  let encoded = clamp(bestShift / (2.0 * MAX_FLOW_PX) + 0.5, vec2<f32>(0.0), vec2<f32>(1.0));
  return vec4<f32>(encoded.x, encoded.y, confidence, 1.0);
}
`;

export const WGSL_FSR2_TEMPORAL = /* wgsl */ `
struct Fsr2Uniforms {
  outputSize: vec2<f32>,
  flowSize: vec2<f32>,
  hasHistory: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

@group(0) @binding(0) var<uniform> uParams: Fsr2Uniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uCurrentUpscaled: texture_2d<f32>;
@group(0) @binding(3) var uHistoryTex: texture_2d<f32>;
@group(0) @binding(4) var uFlowTex: texture_2d<f32>;

const MAX_FLOW_PX: f32 = 16.0;

fn rgbToYCoCg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    dot(c, vec3<f32>(0.25, 0.5, 0.25)),
    dot(c, vec3<f32>(0.5, 0.0, -0.5)),
    dot(c, vec3<f32>(-0.25, 0.5, -0.25))
  );
}

fn ycocgToRgb(ycc: vec3<f32>) -> vec3<f32> {
  return clamp(vec3<f32>(ycc.x + ycc.y - ycc.z, ycc.x + ycc.z, ycc.x - ycc.y - ycc.z), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let curr = textureSampleLevel(uCurrentUpscaled, uSampler, uv, 0.0).rgb;
  if (uParams.hasHistory < 0.5) {
    return vec4<f32>(curr, 1.0);
  }

  let flowSample = textureSampleLevel(uFlowTex, uSampler, uv, 0.0);
  let flowPx = (flowSample.rg - 0.5) * 2.0 * MAX_FLOW_PX;
  let flowConf = flowSample.b;
  let prevUv = clamp(uv - flowPx / max(vec2<f32>(1.0), uParams.flowSize), vec2<f32>(0.001), vec2<f32>(0.999));
  let hist = textureSampleLevel(uHistoryTex, uSampler, prevUv, 0.0).rgb;

  let invOut = 1.0 / max(vec2<f32>(1.0), uParams.outputSize);
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  for (var dy: i32 = -1; dy <= 1; dy++) {
    for (var dx: i32 = -1; dx <= 1; dx++) {
      let s = rgbToYCoCg(textureSampleLevel(uCurrentUpscaled, uSampler, uv + vec2<f32>(f32(dx), f32(dy)) * invOut, 0.0).rgb);
      m1 += s;
      m2 += s * s;
    }
  }
  let mean = m1 / 9.0;
  let stddev = sqrt(max(vec3<f32>(0.0), m2 / 9.0 - mean * mean));
  let minBox = mean - 1.15 * stddev;
  let maxBox = mean + 1.15 * stddev;
  let clampedHist = ycocgToRgb(clamp(rgbToYCoCg(hist), minBox, maxBox));

  let colorDiff = length(curr - clampedHist);
  let disocclusion = smoothstep(0.04, 0.28, colorDiff);
  let historyWeight = mix(0.68 * flowConf, 0.12, disocclusion);
  let resolved = mix(curr, clampedHist, clamp(historyWeight, 0.0, 0.72));
  return vec4<f32>(resolved, 1.0);
}
`;

export const WGSL_FRAME_INTERP = /* wgsl */ `
struct InterpUniforms {
  flowSize: vec2<f32>,
  alpha: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> uParams: InterpUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uPrevFrame: texture_2d<f32>;
@group(0) @binding(3) var uCurrFrame: texture_2d<f32>;
@group(0) @binding(4) var uFlowTex: texture_2d<f32>;

const MAX_FLOW_PX: f32 = 16.0;

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let flowSample = textureSampleLevel(uFlowTex, uSampler, uv, 0.0);
  let flowUv = ((flowSample.rg - 0.5) * 2.0 * MAX_FLOW_PX) / max(vec2<f32>(1.0), uParams.flowSize);
  let conf = flowSample.b;

  let uvFromPrev = clamp(uv - flowUv * uParams.alpha, vec2<f32>(0.001), vec2<f32>(0.999));
  let uvFromCurr = clamp(uv + flowUv * (1.0 - uParams.alpha), vec2<f32>(0.001), vec2<f32>(0.999));

  let wPrev = textureSampleLevel(uPrevFrame, uSampler, uvFromPrev, 0.0).rgb;
  let wCurr = textureSampleLevel(uCurrFrame, uSampler, uvFromCurr, 0.0).rgb;
  let linearBlend = mix(
    textureSampleLevel(uPrevFrame, uSampler, uv, 0.0).rgb,
    textureSampleLevel(uCurrFrame, uSampler, uv, 0.0).rgb,
    uParams.alpha
  );

  let mismatch = length(wPrev - wCurr);
  let warpTrust = conf * (1.0 - smoothstep(0.08, 0.38, mismatch));
  let warped = mix(wPrev, wCurr, uParams.alpha);
  return vec4<f32>(mix(linearBlend, warped, warpTrust), 1.0);
}
`;

export const WGSL_BLOOM_EXTRACT = /* wgsl */ `
struct BloomUniforms {
  threshold: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

@group(0) @binding(0) var<uniform> uParams: BloomUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uSource: texture_2d<f32>;

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let c = textureSampleLevel(uSource, uSampler, uv, 0.0).rgb;
  let brightness = max(c.r, max(c.g, c.b));
  let knee = 0.25;
  var soft = brightness - uParams.threshold + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = soft * soft / max(1e-5, 4.0 * knee);
  let contrib = max(soft, brightness - uParams.threshold) / max(brightness, 1e-4);
  return vec4<f32>(c * max(0.0, contrib), 1.0);
}
`;

export const WGSL_BLUR_SEPARABLE = /* wgsl */ `
struct BlurUniforms {
  direction: vec2<f32>,
  radius: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> uParams: BlurUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uSource: texture_2d<f32>;

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let stepUv = uParams.direction * max(0.5, uParams.radius);
  var sum = textureSampleLevel(uSource, uSampler, uv, 0.0).rgb * 0.227027;
  sum += textureSampleLevel(uSource, uSampler, uv + stepUv * 1.384615, 0.0).rgb * 0.316216;
  sum += textureSampleLevel(uSource, uSampler, uv - stepUv * 1.384615, 0.0).rgb * 0.316216;
  sum += textureSampleLevel(uSource, uSampler, uv + stepUv * 3.230769, 0.0).rgb * 0.070270;
  sum += textureSampleLevel(uSource, uSampler, uv - stepUv * 3.230769, 0.0).rgb * 0.070270;
  return vec4<f32>(sum, 1.0);
}
`;

export const WGSL_POST_COMPOSITE = /* wgsl */ `
struct CompositeUniforms {
  outputSize: vec2<f32>,
  bloomIntensity: f32,
  chromaticAberration: f32,
  distortion: f32,
  motionBlur: f32,
  blurStrength: f32,
  bassEnergy: f32,
  hasPrevOutput: f32,
  compareSplitEnabled: f32,
  compareSplitPos: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> uParams: CompositeUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uUpgradedTex: texture_2d<f32>;
@group(0) @binding(3) var uRawRefTex: texture_2d<f32>;
@group(0) @binding(4) var uBloomTex: texture_2d<f32>;
@group(0) @binding(5) var uPrevOutputTex: texture_2d<f32>;

@fragment
fn fs_main(@location(0) uvIn: vec2<f32>) -> @location(0) vec4<f32> {
  let center = uvIn - 0.5;
  let r2 = dot(center, center);
  let distFactor = 1.0 + uParams.distortion * (0.04 + 0.08 * uParams.bassEnergy) * r2;
  let uv = clamp(vec2<f32>(0.5) + center * distFactor, vec2<f32>(0.001), vec2<f32>(0.999));

  let caOffset = center * (uParams.chromaticAberration * (0.006 + 0.008 * uParams.bassEnergy));
  var color: vec3<f32>;
  if (uParams.chromaticAberration > 0.002) {
    color = vec3<f32>(
      textureSampleLevel(uUpgradedTex, uSampler, clamp(uv + caOffset, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).r,
      textureSampleLevel(uUpgradedTex, uSampler, uv, 0.0).g,
      textureSampleLevel(uUpgradedTex, uSampler, clamp(uv - caOffset, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).b
    );
  } else {
    color = textureSampleLevel(uUpgradedTex, uSampler, uv, 0.0).rgb;
  }

  let bloom = textureSampleLevel(uBloomTex, uSampler, uv, 0.0).rgb;
  if (uParams.blurStrength > 0.01) {
    color = mix(color, bloom, clamp(uParams.blurStrength * 0.45, 0.0, 0.45));
  }
  color += bloom * uParams.bloomIntensity;

  if (uParams.hasPrevOutput > 0.5 && uParams.motionBlur > 0.01) {
    let prevOut = textureSampleLevel(uPrevOutputTex, uSampler, uvIn, 0.0).rgb;
    color = mix(color, prevOut, clamp(uParams.motionBlur * 0.45, 0.0, 0.45));
  }

  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));

  if (uParams.compareSplitEnabled > 0.5) {
    if (uvIn.x < uParams.compareSplitPos) {
      color = textureSampleLevel(uRawRefTex, uSampler, uvIn, 0.0).rgb;
    }
    let distToLine = abs(uvIn.x - uParams.compareSplitPos) * uParams.outputSize.x;
    if (distToLine < 1.5) {
      color = mix(color, vec3<f32>(0.96, 0.72, 0.22), 0.95);
    }
  }

  return vec4<f32>(color, 1.0);
}
`;
