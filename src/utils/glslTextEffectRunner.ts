import type { AudioReactiveFeatures } from '../types/graphics';
import type { GlslDialect, GlslTextEffectPresetId } from '../types/visualizer';

export interface GlslTextEffectPresetMeta {
  id: GlslTextEffectPresetId;
  label: string;
  description: string;
  defaultDialect: 'desktop' | 'gles';
  fragmentSource: string;
}

export interface GlslCompileStatus {
  ok: boolean;
  error: string | null;
  detectedDialect: 'desktop' | 'gles';
  presetId: GlslTextEffectPresetId;
}

export interface GlslRunnerUniformValues {
  width: number;
  height: number;
  timeSec: number;
  audio: AudioReactiveFeatures;
  wordProgress: number;
  lineProgress: number;
  intensity: number;
  accentColor: [number, number, number];
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;
void main(void) {
  gl_Position = vec4(aPos, 0.0, 1.0);
  vUv = aUv;
}`;

export const GLSL_TEXT_EFFECT_PRESETS: GlslTextEffectPresetMeta[] = [
  {
    id: 'none',
    label: 'Clean',
    description: 'Crisp un-distorted overlay pass',
    defaultDialect: 'gles',
    fragmentSource: `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTexture;

void main() {
  fragColor = texture(uTexture, vUv);
}`,
  },
  {
    id: 'bratAcid',
    label: 'Brat Cover',
    description: 'Low-res halation softness + theme-matched edge glow + grain',
    defaultDialect: 'desktop',
    fragmentSource: `#version 330 core
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTexture;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBass;
uniform float uBeat;
uniform float uIntensity;
uniform vec3 uAccentColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 px = (0.85 + uBass * 0.9) * uIntensity / max(uResolution, vec2(1.0));
  vec4 c = texture(uTexture, vUv);
  vec4 blur = (
    texture(uTexture, vUv + vec2(px.x, 0.0)) +
    texture(uTexture, vUv - vec2(px.x, 0.0)) +
    texture(uTexture, vUv + vec2(0.0, px.y)) +
    texture(uTexture, vUv - vec2(0.0, px.y))
  ) * 0.25;

  float grain = (hash12(vUv * uResolution + fract(uTime * 17.0) * 97.0) - 0.5) * 0.04 * uIntensity;
  vec4 mixed = mix(c, blur, clamp(0.18 * uIntensity, 0.0, 0.45));
  vec3 edgeAura = uAccentColor * max(0.0, blur.a - c.a) * (0.45 + uBeat * 0.5) * uIntensity;
  fragColor = vec4(clamp(mixed.rgb + grain * mixed.a + edgeAura, 0.0, 1.0), clamp(max(c.a, blur.a * 0.5), 0.0, 1.0));
}`,
  },
  {
    id: 'karaokeNeon',
    label: 'Karaoke Neon',
    description: 'Stage spotlight bloom & shimmer sweep over active lyrics',
    defaultDialect: 'gles',
    fragmentSource: `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTexture;
uniform vec2 uResolution;
uniform float uTime;
uniform float uWordProgress;
uniform float uIntensity;

void main() {
  vec4 base = texture(uTexture, vUv);
  vec2 texel = (2.2 * uIntensity) / max(uResolution, vec2(1.0));

  vec4 halo = vec4(0.0);
  halo += texture(uTexture, vUv + vec2(texel.x, texel.y));
  halo += texture(uTexture, vUv + vec2(-texel.x, texel.y));
  halo += texture(uTexture, vUv + vec2(texel.x, -texel.y));
  halo += texture(uTexture, vUv + vec2(-texel.x, -texel.y));
  halo *= 0.25;

  float sweep = exp(-pow((vUv.x - mix(0.15, 0.85, uWordProgress)) * 7.0, 2.0));
  vec3 neon = halo.rgb * (0.55 + sweep * 0.5) * uIntensity;
  vec3 rgb = base.rgb + neon * (1.0 - base.a * 0.5) + vec3(1.0, 0.92, 0.55) * sweep * base.a * 0.14 * uIntensity;
  float alpha = clamp(max(base.a, halo.a * 0.55 * uIntensity), 0.0, 1.0);
  fragColor = vec4(clamp(rgb, 0.0, 1.0), alpha);
}`,
  },
  {
    id: 'chromaticShake',
    label: 'RGB Shake',
    description: 'Audio-bass RGB channel split & micro-scan tear',
    defaultDialect: 'desktop',
    fragmentSource: `#version 330 core
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform float uBass;
uniform float uBeat;
uniform float uIntensity;

void main() {
  float tear = sin(vUv.y * 90.0 + uTime * 34.0) * 0.0018 * (0.4 + uBeat * 1.2) * uIntensity;
  float split = (0.0032 + uBass * 0.0085) * uIntensity;

  float r = texture(uTexture, vUv + vec2(split + tear, 0.0)).r;
  vec4 c = texture(uTexture, vUv + vec2(tear * 0.5, 0.0));
  float b = texture(uTexture, vUv - vec2(split - tear, 0.0)).b;

  float a = clamp(max(c.a, max(r, b) * 0.8), 0.0, 1.0);
  vec3 col = vec3(r, c.g, b);
  fragColor = vec4(mix(c.rgb, col, clamp(uIntensity, 0.0, 1.0)), a);
}`,
  },
  {
    id: 'liquidWave',
    label: 'Liquid Prism',
    description: 'Fluid heat-ripple UV warp & iridescent spectral rim',
    defaultDialect: 'gles',
    fragmentSource: `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform float uMid;
uniform float uTreble;
uniform float uIntensity;

void main() {
  float amp = (0.003 + uMid * 0.0045) * uIntensity;
  vec2 uv = vUv;
  uv.x += sin(vUv.y * 28.0 + uTime * 5.2) * amp;
  uv.y += cos(vUv.x * 22.0 - uTime * 4.4) * amp * 0.7;

  vec4 tex = texture(uTexture, uv);
  vec3 rainbow = 0.5 + 0.5 * cos(uTime * 2.2 + vUv.x * 8.0 + vec3(0.0, 2.1, 4.2));
  vec3 tinted = mix(tex.rgb, tex.rgb * (0.75 + 0.65 * rainbow), (0.35 + uTreble * 0.45) * clamp(uIntensity, 0.0, 1.2));
  fragColor = vec4(tinted, tex.a);
}`,
  },
  {
    id: 'crtScan',
    label: 'CRT Scan',
    description: 'Broadcast phosphor scanlines & warm aperture bloom',
    defaultDialect: 'desktop',
    fragmentSource: `#version 330 core
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTexture;
uniform vec2 uResolution;
uniform float uTime;
uniform float uIntensity;

void main() {
  vec4 c = texture(uTexture, vUv);
  float scan = 0.84 + 0.16 * sin(vUv.y * max(uResolution.y, 240.0) * 1.2 + uTime * 6.0);
  float px = 1.6 * uIntensity / max(uResolution.x, 1.0);
  vec4 bloom = (texture(uTexture, vUv + vec2(px, 0.0)) + texture(uTexture, vUv - vec2(px, 0.0))) * 0.5;
  vec3 rgb = mix(c.rgb, c.rgb * scan + bloom.rgb * 0.28, clamp(uIntensity, 0.0, 1.0));
  fragColor = vec4(clamp(rgb, 0.0, 1.0), max(c.a, bloom.a * 0.45 * uIntensity));
}`,
  },
];

const STANDARD_UNIFORM_DECLS: Array<{ name: string; decl: string }> = [
  { name: 'uTexture', decl: 'uniform sampler2D uTexture;' },
  { name: 'uResolution', decl: 'uniform vec2 uResolution;' },
  { name: 'uTime', decl: 'uniform float uTime;' },
  { name: 'uBass', decl: 'uniform float uBass;' },
  { name: 'uMid', decl: 'uniform float uMid;' },
  { name: 'uTreble', decl: 'uniform float uTreble;' },
  { name: 'uEnergy', decl: 'uniform float uEnergy;' },
  { name: 'uBeat', decl: 'uniform float uBeat;' },
  { name: 'uWordProgress', decl: 'uniform float uWordProgress;' },
  { name: 'uLineProgress', decl: 'uniform float uLineProgress;' },
  { name: 'uIntensity', decl: 'uniform float uIntensity;' },
  { name: 'uAccentColor', decl: 'uniform vec3 uAccentColor;' },
];

export function detectGlslDialect(source: string): 'desktop' | 'gles' {
  const versionMatch = source.match(/^\s*#version\s+(\d+)(\s+es|\s+core|\s+compatibility)?/im);
  if (versionMatch) {
    const ver = Number(versionMatch[1]);
    const profile = (versionMatch[2] || '').toLowerCase();
    if (profile.includes('es') || ver === 100) return 'gles';
    return 'desktop';
  }
  if (/\bprecision\s+(lowp|mediump|highp)\s+float\b/.test(source)) {
    return 'gles';
  }
  return 'desktop';
}

export function transpileGlslFragmentToWebGl2(
  rawSource: string,
  dialectHint: GlslDialect = 'auto'
): { transpiled: string; detectedDialect: 'desktop' | 'gles' } {
  const detectedDialect =
    dialectHint === 'auto' ? detectGlslDialect(rawSource) : dialectHint;

  let code = rawSource.replace(/\r\n/g, '\n');

  // Remove existing #version directives (we enforce #version 300 es on line 1 for WebGL2)
  code = code.replace(/^\s*#version[^\n]*\n?/gim, '');

  // Normalize Desktop GLSL 120 / GLES 100 constructs to GLSL ES 3.00
  code = code
    .replace(/\bvarying\s+/g, 'in ')
    .replace(/\btexture2D\s*\(/g, 'texture(')
    .replace(/\btexture2DLod\s*\(/g, 'textureLod(')
    .replace(/\bgl_TexCoord\s*\[\s*0\s*\]\.(?:xy|st)\b/g, 'vUv')
    .replace(/\blayout\s*\(\s*location\s*=\s*\d+\s*\)\s+out\s+/g, 'out ');

  // Ensure vUv input is declared if referenced
  const hasUvDecl = /\bin\s+vec2\s+vUv\b/.test(code);
  const usesUv = /\bvUv\b/.test(code);

  // Ensure output color variable exists (handle gl_FragColor -> _ldFragColor)
  const hasOutVec4 = /\bout\s+vec4\s+[A-Za-z_]\w*\s*;/.test(code);
  const usesGlFragColor = /\bgl_FragColor\b/.test(code);
  let extraDecls = '';

  if (!hasUvDecl && usesUv) {
    extraDecls += 'in vec2 vUv;\n';
  }
  if (!hasOutVec4) {
    if (usesGlFragColor) {
      extraDecls += 'out vec4 _ldFragColor;\n';
      code = code.replace(/\bgl_FragColor\b/g, '_ldFragColor');
    } else {
      extraDecls += 'out vec4 fragColor;\n';
    }
  }

  // Auto-inject any referenced standard runner uniform not explicitly declared
  for (const u of STANDARD_UNIFORM_DECLS) {
    const usedRegex = new RegExp(`\\b${u.name}\\b`);
    const declaredRegex = new RegExp(`uniform\\s+[^;]*\\b${u.name}\\b`);
    if (usedRegex.test(code) && !declaredRegex.test(code)) {
      extraDecls += `${u.decl}\n`;
    }
  }

  const hasPrecision = /\bprecision\s+(?:lowp|mediump|highp)\s+float\s*;/.test(code);
  const header =
    '#version 300 es\n' +
    (hasPrecision ? '' : 'precision highp float;\n') +
    extraDecls;

  return {
    transpiled: `${header}${code.trimStart()}`,
    detectedDialect,
  };
}

export function formatGlslForDialect(source: string, target: 'desktop' | 'gles'): string {
  const { transpiled } = transpileGlslFragmentToWebGl2(source, 'auto');
  if (target === 'gles') {
    return transpiled;
  }
  // Convert cleanly to Desktop GLSL #version 330 core
  return transpiled
    .replace(/^#version\s+300\s+es\s*\n/, '#version 330 core\n')
    .replace(/^\s*precision\s+(?:lowp|mediump|highp)\s+float\s*;\s*\n?/gm, '');
}

interface UniformLocCache {
  uTexture: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uTime: WebGLUniformLocation | null;
  uBass: WebGLUniformLocation | null;
  uMid: WebGLUniformLocation | null;
  uTreble: WebGLUniformLocation | null;
  uEnergy: WebGLUniformLocation | null;
  uBeat: WebGLUniformLocation | null;
  uWordProgress: WebGLUniformLocation | null;
  uLineProgress: WebGLUniformLocation | null;
  uIntensity: WebGLUniformLocation | null;
  uAccentColor: WebGLUniformLocation | null;
}

export class GlslTextEffectRunner {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private posBuffer: WebGLBuffer | null = null;
  private uvBuffer: WebGLBuffer | null = null;
  private uniforms: UniformLocCache | null = null;
  private lastCompileKey = '';
  private status: GlslCompileStatus = {
    ok: true,
    error: null,
    detectedDialect: 'gles',
    presetId: 'none',
  };

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.initGeometry();
    this.applyPreset('none', 'auto', '', 0);
  }

  private initGeometry(): void {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const positions = new Float32Array([
      -1, -1,
       1, -1,
      -1,  1,
      -1,  1,
       1, -1,
       1,  1,
    ]);
    this.posBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uvs = new Float32Array([
      0, 0,
      1, 0,
      0, 1,
      0, 1,
      1, 0,
      1, 1,
    ]);
    this.uvBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.vao = vao;
  }

  public getStatus(): GlslCompileStatus {
    return this.status;
  }

  public applyPreset(
    presetId: GlslTextEffectPresetId,
    dialect: GlslDialect,
    customSource: string,
    applyRevision: number
  ): GlslCompileStatus {
    const compileKey = `${presetId}|${dialect}|${applyRevision}|${presetId === 'custom' ? customSource : ''}`;
    if (compileKey === this.lastCompileKey) {
      return this.status;
    }
    this.lastCompileKey = compileKey;

    const rawSource =
      presetId === 'custom'
        ? customSource
        : GLSL_TEXT_EFFECT_PRESETS.find((p) => p.id === presetId)?.fragmentSource ??
          GLSL_TEXT_EFFECT_PRESETS[0].fragmentSource;

    const { transpiled, detectedDialect } = transpileGlslFragmentToWebGl2(rawSource, dialect);
    const compileResult = this.compileProgram(transpiled);

    if (compileResult.program) {
      if (this.program) {
        this.gl.deleteProgram(this.program);
      }
      this.program = compileResult.program;
      this.uniforms = this.readUniforms(compileResult.program);
      this.status = {
        ok: true,
        error: null,
        detectedDialect,
        presetId,
      };
    } else {
      // Keep the previously active program running cleanly on compile error
      this.status = {
        ok: false,
        error: compileResult.error || 'GLSL shader compilation failed.',
        detectedDialect,
        presetId,
      };
    }
    return this.status;
  }

  private compileProgram(fragSrc: string): {
    program: WebGLProgram | null;
    error: string | null;
  } {
    const gl = this.gl;
    const vert = gl.createShader(gl.VERTEX_SHADER);
    const frag = gl.createShader(gl.FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!vert || !frag || !program) {
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
      if (program) gl.deleteProgram(program);
      return { program: null, error: 'Unable to allocate WebGL shader objects.' };
    }

    gl.shaderSource(vert, VERTEX_SHADER_SRC);
    gl.compileShader(vert);
    if (!gl.getShaderParameter(vert, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(vert) || 'Vertex shader compile error';
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      gl.deleteProgram(program);
      return { program: null, error: log };
    }

    gl.shaderSource(frag, fragSrc);
    gl.compileShader(frag);
    if (!gl.getShaderParameter(frag, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(frag) || 'Fragment shader compile error';
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      gl.deleteProgram(program);
      return { program: null, error: log };
    }

    gl.bindAttribLocation(program, 0, 'aPos');
    gl.bindAttribLocation(program, 1, 'aUv');
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) || 'Shader link error';
      gl.deleteProgram(program);
      return { program: null, error: log };
    }

    return { program, error: null };
  }

  private readUniforms(program: WebGLProgram): UniformLocCache {
    const gl = this.gl;
    return {
      uTexture: gl.getUniformLocation(program, 'uTexture'),
      uResolution: gl.getUniformLocation(program, 'uResolution'),
      uTime: gl.getUniformLocation(program, 'uTime'),
      uBass: gl.getUniformLocation(program, 'uBass'),
      uMid: gl.getUniformLocation(program, 'uMid'),
      uTreble: gl.getUniformLocation(program, 'uTreble'),
      uEnergy: gl.getUniformLocation(program, 'uEnergy'),
      uBeat: gl.getUniformLocation(program, 'uBeat'),
      uWordProgress: gl.getUniformLocation(program, 'uWordProgress'),
      uLineProgress: gl.getUniformLocation(program, 'uLineProgress'),
      uIntensity: gl.getUniformLocation(program, 'uIntensity'),
      uAccentColor: gl.getUniformLocation(program, 'uAccentColor'),
    };
  }

  public drawOverlay(
    texture: WebGLTexture,
    sampler: WebGLSampler | null,
    u: GlslRunnerUniformValues
  ): void {
    if (!this.program || !this.vao || !this.uniforms) return;
    const gl = this.gl;
    const locs = this.uniforms;

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    const prevSampler = gl.getParameter(gl.SAMPLER_BINDING) as WebGLSampler | null;
    gl.bindSampler(0, sampler);
    gl.bindTexture(gl.TEXTURE_2D, texture);

    if (locs.uTexture !== null) gl.uniform1i(locs.uTexture, 0);
    if (locs.uResolution !== null) gl.uniform2f(locs.uResolution, u.width, u.height);
    if (locs.uTime !== null) gl.uniform1f(locs.uTime, u.timeSec);
    if (locs.uBass !== null) gl.uniform1f(locs.uBass, u.audio.bass);
    if (locs.uMid !== null) gl.uniform1f(locs.uMid, u.audio.mid);
    if (locs.uTreble !== null) gl.uniform1f(locs.uTreble, u.audio.treble);
    if (locs.uEnergy !== null) gl.uniform1f(locs.uEnergy, u.audio.energy);
    if (locs.uBeat !== null) gl.uniform1f(locs.uBeat, u.audio.beatImpulse);
    if (locs.uWordProgress !== null) gl.uniform1f(locs.uWordProgress, u.wordProgress);
    if (locs.uLineProgress !== null) gl.uniform1f(locs.uLineProgress, u.lineProgress);
    if (locs.uIntensity !== null) gl.uniform1f(locs.uIntensity, u.intensity);
    if (locs.uAccentColor !== null) {
      gl.uniform3f(locs.uAccentColor, u.accentColor[0], u.accentColor[1], u.accentColor[2]);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.bindSampler(0, prevSampler);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
  }

  public dispose(): void {
    const gl = this.gl;
    if (this.program) gl.deleteProgram(this.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.posBuffer) gl.deleteBuffer(this.posBuffer);
    if (this.uvBuffer) gl.deleteBuffer(this.uvBuffer);
    this.program = null;
    this.vao = null;
    this.posBuffer = null;
    this.uvBuffer = null;
    this.uniforms = null;
  }
}
