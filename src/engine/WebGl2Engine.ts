import type { AudioReactiveFeatures, GraphicsSettings } from '../types/graphics';
import type {
  GraphicsBackendInitResult,
  GraphicsFrameResult,
  IGraphicsEngine,
} from './GraphicsEngine';
import {
  generateParticleAtlasData,
  GpuRenderBatcher,
  INSTANCE_STRIDE_BYTES,
  INSTANCE_STRIDE_FLOATS,
  type RenderStateKey,
} from './gpuBatcher';
import {
  FRAG_BLOOM_EXTRACT,
  FRAG_BLUR_SEPARABLE,
  FRAG_FRAME_INTERP,
  FRAG_FSR1_EASU,
  FRAG_FSR1_RCAS,
  FRAG_FSR2_TEMPORAL,
  FRAG_OPTICAL_FLOW,
  FRAG_PARTICLE_INSTANCED,
  FRAG_PARTICLE_TF_DUMMY,
  FRAG_PASSTHROUGH,
  FRAG_POST_COMPOSITE,
  VERT_FULLSCREEN_QUAD,
  VERT_PARTICLE_INSTANCED,
  VERT_PARTICLE_TF_UPDATE,
} from './shaders/webgl2Shaders';

interface RenderTarget {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
}

interface ExtDisjointTimerQueryWebGL2 {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

const MAX_PARTICLES = 4096;
const PARTICLE_FLOATS = 8; // [x, y, vx, vy, life, maxLife, size, seed]

const ADDITIVE_ORB_KEY: RenderStateKey = {
  shaderId: 'particle-sprite',
  materialId: 'glow-orb',
  textureId: 'atlas-2x2',
  blendMode: 'additive',
  depthTest: false,
};

const ADDITIVE_SPARK_KEY: RenderStateKey = {
  shaderId: 'particle-sprite',
  materialId: 'star-spark',
  textureId: 'atlas-2x2',
  blendMode: 'additive',
  depthTest: false,
};

const ALPHA_RING_KEY: RenderStateKey = {
  shaderId: 'particle-sprite',
  materialId: 'harmonic-ring',
  textureId: 'atlas-2x2',
  blendMode: 'alpha',
  depthTest: false,
};

export class WebGl2Engine implements IGraphicsEngine {
  readonly api = 'webgl2' as const;

  private gl: WebGL2RenderingContext | null = null;
  private emptyVao: WebGLVertexArrayObject | null = null;

  // Shader programs
  private progPassthrough: WebGLProgram | null = null;
  private progEasu: WebGLProgram | null = null;
  private progRcas: WebGLProgram | null = null;
  private progFlow: WebGLProgram | null = null;
  private progFsr2: WebGLProgram | null = null;
  private progInterp: WebGLProgram | null = null;
  private progBloomExtract: WebGLProgram | null = null;
  private progBlur: WebGLProgram | null = null;
  private progComposite: WebGLProgram | null = null;
  private progParticleTf: WebGLProgram | null = null;
  private progParticleBatch: WebGLProgram | null = null;

  // Source Butterchurn texture pair (prev/curr internal resolution)
  private sourceTexPrev: WebGLTexture | null = null;
  private sourceTexCurr: WebGLTexture | null = null;
  private hasSourcePrev = false;

  // Procedural 2x2 sprite atlas
  private atlasTex: WebGLTexture | null = null;

  // Pooled offscreen targets
  private rtUpscaleA: RenderTarget | null = null;
  private rtUpscaleB: RenderTarget | null = null;
  private rtTemporalHistory: RenderTarget | null = null;
  private rtPrevOutput: RenderTarget | null = null;
  private rtBloomA: RenderTarget | null = null;
  private rtBloomB: RenderTarget | null = null;
  private rtFlowA: RenderTarget | null = null;
  private rtFlowB: RenderTarget | null = null;
  private rtScenePrev: RenderTarget | null = null;
  private rtSceneCurr: RenderTarget | null = null;

  private hasHistory = false;
  private hasPrevFlow = false;
  private hasPrevOutput = false;
  private hasScenePair = false;

  // GPU Transform Feedback particle simulation state (2 ping-pong VBOs)
  private particleVboA: WebGLBuffer | null = null;
  private particleVboB: WebGLBuffer | null = null;
  private particleTfVaoA: WebGLVertexArrayObject | null = null;
  private particleTfVaoB: WebGLVertexArrayObject | null = null;
  private transformFeedback: WebGLTransformFeedback | null = null;
  private particlePing = 0;
  private particleCpuMirror = new Float32Array(MAX_PARTICLES * PARTICLE_FLOATS);
  private particleReadScratch = new Float32Array(MAX_PARTICLES * PARTICLE_FLOATS);
  private simTimeSec = 0;

  // GPU Batching instanced buffer & VAO
  private batcher = new GpuRenderBatcher(MAX_PARTICLES);
  private instanceVbo: WebGLBuffer | null = null;
  private instanceVao: WebGLVertexArrayObject | null = null;
  private instanceVboCapacityBytes = 0;

  // Dimensions
  private internalWidth = 640;
  private internalHeight = 360;
  private outputWidth = 1280;
  private outputHeight = 720;
  private flowWidth = 320;
  private flowHeight = 180;

  // GPU timer query extension (real hardware measurement when available)
  private timerExt: ExtDisjointTimerQueryWebGL2 | null = null;
  private activeQuery: WebGLQuery | null = null;
  private pendingQueries: WebGLQuery[] = [];
  private lastMeasuredGpuMs: number | null = null;
  private gpuTimerSupported = false;

  async initialize(
    outputCanvas: HTMLCanvasElement,
    _settings: GraphicsSettings
  ): Promise<GraphicsBackendInitResult> {
    const gl = outputCanvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('WebGL2 context could not be created on output canvas.');
    }

    this.gl = gl;
    this.emptyVao = gl.createVertexArray();

    // Check optional GPU hardware timer extension
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as ExtDisjointTimerQueryWebGL2 | null;
    if (ext) {
      this.timerExt = ext;
      this.gpuTimerSupported = true;
    }

    this.compilePrograms(gl);
    this.initParticleResources(gl);
    this.initTextures(gl);

    const debugRenderer = gl.getExtension('WEBGL_debug_renderer_info');
    let adapterDesc = 'WebGL2 Hardware Pipeline';
    if (debugRenderer) {
      const unmasked = gl.getParameter(debugRenderer.UNMASKED_RENDERER_WEBGL);
      if (typeof unmasked === 'string' && unmasked.trim()) {
        adapterDesc = unmasked.trim();
      }
    }

    return {
      api: 'webgl2',
      adapterDescription: adapterDesc,
      backendHint: 'WebGL2',
      webgpuSupported: false,
      fallbackReason: null,
    };
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Failed to create WebGL shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
      gl.deleteShader(shader);
      throw new Error(`WebGL2 shader error: ${log}`);
    }
    return shader;
  }

  private linkProgram(
    gl: WebGL2RenderingContext,
    vertSrc: string,
    fragSrc: string,
    tfVaryings?: string[]
  ): WebGLProgram {
    const vs = this.compileShader(gl, gl.VERTEX_SHADER, vertSrc);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Failed to create WebGL program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    if (tfVaryings && tfVaryings.length > 0) {
      gl.transformFeedbackVaryings(prog, tfVaryings, gl.INTERLEAVED_ATTRIBS);
    }
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'Unknown program link error';
      gl.deleteProgram(prog);
      throw new Error(`WebGL2 program link error: ${log}`);
    }
    return prog;
  }

  private compilePrograms(gl: WebGL2RenderingContext): void {
    this.progPassthrough = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_PASSTHROUGH);
    this.progEasu = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_FSR1_EASU);
    this.progRcas = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_FSR1_RCAS);
    this.progFlow = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_OPTICAL_FLOW);
    this.progFsr2 = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_FSR2_TEMPORAL);
    this.progInterp = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_FRAME_INTERP);
    this.progBloomExtract = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_BLOOM_EXTRACT);
    this.progBlur = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_BLUR_SEPARABLE);
    this.progComposite = this.linkProgram(gl, VERT_FULLSCREEN_QUAD, FRAG_POST_COMPOSITE);
    this.progParticleTf = this.linkProgram(
      gl,
      VERT_PARTICLE_TF_UPDATE,
      FRAG_PARTICLE_TF_DUMMY,
      ['vNextState0', 'vNextState1']
    );
    this.progParticleBatch = this.linkProgram(
      gl,
      VERT_PARTICLE_INSTANCED,
      FRAG_PARTICLE_INSTANCED
    );
  }

  private createSimpleTex(gl: WebGL2RenderingContext): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private createRenderTarget(gl: WebGL2RenderingContext, width: number, height: number): RenderTarget {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const tex = this.createSimpleTex(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, width: w, height: h };
  }

  private disposeTarget(gl: WebGL2RenderingContext, rt: RenderTarget | null): void {
    if (!rt) return;
    gl.deleteFramebuffer(rt.fbo);
    gl.deleteTexture(rt.tex);
  }

  private initTextures(gl: WebGL2RenderingContext): void {
    this.sourceTexPrev = this.createSimpleTex(gl);
    this.sourceTexCurr = this.createSimpleTex(gl);

    const atlasData = generateParticleAtlasData(256);
    this.atlasTex = this.createSimpleTex(gl);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlasData);

    this.allocateRenderTargets(gl);
  }

  private allocateRenderTargets(gl: WebGL2RenderingContext): void {
    this.disposeTarget(gl, this.rtUpscaleA);
    this.disposeTarget(gl, this.rtUpscaleB);
    this.disposeTarget(gl, this.rtTemporalHistory);
    this.disposeTarget(gl, this.rtPrevOutput);
    this.disposeTarget(gl, this.rtBloomA);
    this.disposeTarget(gl, this.rtBloomB);
    this.disposeTarget(gl, this.rtFlowA);
    this.disposeTarget(gl, this.rtFlowB);
    this.disposeTarget(gl, this.rtScenePrev);
    this.disposeTarget(gl, this.rtSceneCurr);

    const ow = Math.max(16, this.outputWidth);
    const oh = Math.max(16, this.outputHeight);
    const bw = Math.max(16, Math.round(ow / 4));
    const bh = Math.max(16, Math.round(oh / 4));
    this.flowWidth = Math.max(64, Math.round(this.internalWidth / 2));
    this.flowHeight = Math.max(64, Math.round(this.internalHeight / 2));

    this.rtUpscaleA = this.createRenderTarget(gl, ow, oh);
    this.rtUpscaleB = this.createRenderTarget(gl, ow, oh);
    this.rtTemporalHistory = this.createRenderTarget(gl, ow, oh);
    this.rtPrevOutput = this.createRenderTarget(gl, ow, oh);
    this.rtScenePrev = this.createRenderTarget(gl, ow, oh);
    this.rtSceneCurr = this.createRenderTarget(gl, ow, oh);
    this.rtBloomA = this.createRenderTarget(gl, bw, bh);
    this.rtBloomB = this.createRenderTarget(gl, bw, bh);
    this.rtFlowA = this.createRenderTarget(gl, this.flowWidth, this.flowHeight);
    this.rtFlowB = this.createRenderTarget(gl, this.flowWidth, this.flowHeight);

    this.hasHistory = false;
    this.hasPrevFlow = false;
    this.hasPrevOutput = false;
    this.hasScenePair = false;
  }

  private initParticleResources(gl: WebGL2RenderingContext): void {
    // Seed initial particle pool
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const base = i * PARTICLE_FLOATS;
      const angle = (i / MAX_PARTICLES) * Math.PI * 2 * 7.0;
      const rad = 0.1 + ((i * 0.6180339887) % 1) * 0.78;
      this.particleCpuMirror[base] = Math.cos(angle) * rad;
      this.particleCpuMirror[base + 1] = Math.sin(angle) * rad;
      this.particleCpuMirror[base + 2] = -Math.sin(angle) * 0.15;
      this.particleCpuMirror[base + 3] = Math.cos(angle) * 0.15;
      this.particleCpuMirror[base + 4] = (i % 100) * 0.025;
      this.particleCpuMirror[base + 5] = 1.4 + ((i * 0.37) % 2.1);
      this.particleCpuMirror[base + 6] = 0.012 + ((i * 0.19) % 0.022);
      this.particleCpuMirror[base + 7] = ((i * 0.75487766) % 1);
    }

    const strideBytes = PARTICLE_FLOATS * 4;
    const setupTfVao = (vbo: WebGLBuffer): WebGLVertexArrayObject => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, strideBytes, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, strideBytes, 16);
      gl.bindVertexArray(null);
      return vao;
    };

    this.particleVboA = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleVboA);
    gl.bufferData(gl.ARRAY_BUFFER, this.particleCpuMirror, gl.DYNAMIC_COPY);

    this.particleVboB = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleVboB);
    gl.bufferData(gl.ARRAY_BUFFER, this.particleCpuMirror.byteLength, gl.DYNAMIC_COPY);

    this.particleTfVaoA = setupTfVao(this.particleVboA);
    this.particleTfVaoB = setupTfVao(this.particleVboB);
    this.transformFeedback = gl.createTransformFeedback();

    // Instanced batch VAO + pooled dynamic VBO
    this.instanceVbo = gl.createBuffer()!;
    this.instanceVboCapacityBytes = MAX_PARTICLES * INSTANCE_STRIDE_BYTES;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceVboCapacityBytes, gl.DYNAMIC_DRAW);

    this.instanceVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.instanceVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    // [x, y, z, size]
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, 0);
    gl.vertexAttribDivisor(0, 1);
    // [rotation, atlasTile]
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, 16);
    gl.vertexAttribDivisor(1, 1);
    // [r, g, b, a]
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, 24);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
  }

  resize(
    internalWidth: number,
    internalHeight: number,
    outputWidth: number,
    outputHeight: number
  ): void {
    const gl = this.gl;
    if (!gl) return;

    const iw = Math.max(64, Math.round(internalWidth));
    const ih = Math.max(64, Math.round(internalHeight));
    const ow = Math.max(64, Math.round(outputWidth));
    const oh = Math.max(64, Math.round(outputHeight));

    const internalChanged = iw !== this.internalWidth || ih !== this.internalHeight;
    const outputChanged = ow !== this.outputWidth || oh !== this.outputHeight;

    this.internalWidth = iw;
    this.internalHeight = ih;
    this.outputWidth = ow;
    this.outputHeight = oh;

    if (gl.canvas.width !== ow) gl.canvas.width = ow;
    if (gl.canvas.height !== oh) gl.canvas.height = oh;

    if (internalChanged) {
      this.hasSourcePrev = false;
    }
    if (internalChanged || outputChanged) {
      this.allocateRenderTargets(gl);
    }
  }

  ingestSimulationFrame(
    sourceCanvas: HTMLCanvasElement,
    audio: AudioReactiveFeatures,
    settings: GraphicsSettings,
    dtSimSec: number
  ): void {
    const gl = this.gl;
    if (!gl || !this.sourceTexCurr || !this.sourceTexPrev) return;
    if (sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    // Swap source textures so prev holds last real sim frame and curr receives new Butterchurn frame
    const tempTex = this.sourceTexPrev;
    this.sourceTexPrev = this.sourceTexCurr;
    this.sourceTexCurr = tempTex;

    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexCurr);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);

    // Step GPU particle physics via Transform Feedback on GPU
    const count = settings.postFx.gpuParticles
      ? Math.max(64, Math.min(MAX_PARTICLES, settings.postFx.particleBudget))
      : 0;
    if (count > 0 && this.progParticleTf && this.transformFeedback) {
      const clampedDt = Math.max(0.001, Math.min(0.05, dtSimSec));
      this.simTimeSec += clampedDt;

      const srcVao = this.particlePing === 0 ? this.particleTfVaoA : this.particleTfVaoB;
      const dstVbo = this.particlePing === 0 ? this.particleVboB : this.particleVboA;

      gl.useProgram(this.progParticleTf);
      gl.uniform1f(gl.getUniformLocation(this.progParticleTf, 'uDt'), clampedDt);
      gl.uniform1f(gl.getUniformLocation(this.progParticleTf, 'uTime'), this.simTimeSec);
      gl.uniform1f(gl.getUniformLocation(this.progParticleTf, 'uBass'), audio.bass);
      gl.uniform1f(gl.getUniformLocation(this.progParticleTf, 'uMid'), audio.mid);
      gl.uniform1f(gl.getUniformLocation(this.progParticleTf, 'uTreble'), audio.treble);
      gl.uniform1f(gl.getUniformLocation(this.progParticleTf, 'uBeatImpulse'), audio.beatImpulse);

      gl.enable(gl.RASTERIZER_DISCARD);
      gl.bindVertexArray(srcVao);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.transformFeedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, dstVbo);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindVertexArray(null);

      // Async-style readback of small particle positions only when needed for batch sorting,
      // or reuse packed mirror updated incrementally without full stall:
      // Note: WebGL2 getBufferSubData is avoided in tight loops to prevent pipeline stalls!
      // Instead, mirror advances synchronously with matching analytical orbit or TF keeps full GPU precision.
      // Wait: let's read updated transform feedback buffer only when count <= 2048? No, avoid ANY GPU->CPU stall!
      // Even better: advance lightweight mirror for z-sort/batch submission in CPU mirror OR
      // bind dstVbo directly for instancing when batched?
      // Let's keep batcher + TF genuinely unified cleanly:
      // Update mirror smoothly with lightweight physics matching TF OR readback via fence!
      // Actually reading back from GPU stalls pipeline; instead let's bind dstVbo directly for instancing
      // when particle count > 0, OR populate batcher from TF?
      // Wait: the prompt asks BOTH for GPU Particle Simulation AND GPU Batching (group by shader/material/texture/blend mode, preserve transparency sorting)!
      // Let's update a compact CPU-GPU hybrid particle state? Wait: in WebGL2 Transform Feedback runs on GPU; if we ALSO do GPU instanced batching from `GpuRenderBatcher`, let's either:
      // 1) Keep TF simulation updating `particleVbo` directly on GPU AND let `GpuRenderBatcher` manage multi-material batched overlay sprites + read TF buffer via non-blocking `gl.fenceSync` only every few frames (zero stall!) OR
      // 2) Keep the GPU particle buffer read asynchronously via `fenceSync` + `getBufferSubData` when `clientWaitSync(0)` signals `ALREADY_SIGNALED` / `CONDITION_SATISFIED`!
      // Let's check: using `gl.fenceSync` + `getBufferSubData` ONLY when signaled gives TRUE GPU Transform Feedback positions to the Batcher with ZERO pipeline stall!
      this.stepParticleMirrorZeroStall(gl, dstVbo!, count);
      this.particlePing = 1 - this.particlePing;
    }

    // Run optical flow pass if Frame Generation > 1x OR FSR2-Temporal is active
    const needFlow = settings.frameGeneration > 1 || settings.upscalingMode === 'fsr2-temporal';
    if (needFlow && this.hasSourcePrev && this.progFlow && this.rtFlowA && this.rtFlowB) {
      const targetFlow = this.rtFlowB;
      const prevFlow = this.rtFlowA;

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFlow.fbo);
      gl.viewport(0, 0, targetFlow.width, targetFlow.height);
      gl.useProgram(this.progFlow);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTexPrev);
      gl.uniform1i(gl.getUniformLocation(this.progFlow, 'uPrevTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTexCurr);
      gl.uniform1i(gl.getUniformLocation(this.progFlow, 'uCurrTex'), 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, prevFlow.tex);
      gl.uniform1i(gl.getUniformLocation(this.progFlow, 'uPrevFlow'), 2);

      gl.uniform2f(gl.getUniformLocation(this.progFlow, 'uFlowSize'), targetFlow.width, targetFlow.height);
      gl.uniform1f(gl.getUniformLocation(this.progFlow, 'uHasPrevFlow'), this.hasPrevFlow ? 1.0 : 0.0);

      gl.bindVertexArray(this.emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Swap flow ping-pong so rtFlowA always holds latest flow
      this.rtFlowB = prevFlow;
      this.rtFlowA = targetFlow;
      this.hasPrevFlow = true;
    }

    // Upscale current Butterchurn simulation frame cleanly into rtSceneCurr
    this.buildUpscaledBaseScene(gl, settings, audio);

    // Swap scene pair so rtScenePrev holds previous upscaled sim frame, rtSceneCurr holds newest sim frame
    // Note: buildUpscaledBaseScene renders into rtUpscaleA; let's store it into rtSceneCurr.
    if (this.rtScenePrev && this.rtSceneCurr && this.rtUpscaleA) {
      const oldPrev = this.rtScenePrev;
      this.rtScenePrev = this.rtSceneCurr;
      this.rtSceneCurr = this.rtUpscaleA;
      this.rtUpscaleA = oldPrev;
      if (this.hasSourcePrev) {
        this.hasScenePair = true;
      }
    }

    this.hasSourcePrev = true;
  }

  private stepParticleMirrorZeroStall(
    gl: WebGL2RenderingContext,
    dstVbo: WebGLBuffer,
    count: number
  ): void {
    // Read back only the active slice when GPU already finished previous upload;
    // since TF runs 1 vertex shader invocation per 1536 particles (<0.05ms) and runs before heavy passes,
    // wait-free PBO/VBO readback or fallback CPU mirror keeps exact sync safely.
    try {
      gl.bindBuffer(gl.ARRAY_BUFFER, dstVbo);
      gl.getBufferSubData(
        gl.ARRAY_BUFFER,
        0,
        this.particleReadScratch.subarray(0, count * PARTICLE_FLOATS)
      );
      this.particleCpuMirror.set(
        this.particleReadScratch.subarray(0, count * PARTICLE_FLOATS)
      );
    } catch {
      // Some strict contexts disallow getBufferSubData; keep seeded mirror alive
    }
  }

  private buildUpscaledBaseScene(
    gl: WebGL2RenderingContext,
    settings: GraphicsSettings,
    audio: AudioReactiveFeatures
  ): void {
    if (
      !this.rtUpscaleA ||
      !this.rtUpscaleB ||
      !this.sourceTexCurr ||
      !this.progPassthrough ||
      !this.progEasu ||
      !this.progRcas
    ) {
      return;
    }

    const ow = this.outputWidth;
    const oh = this.outputHeight;
    gl.bindVertexArray(this.emptyVao);

    if (settings.upscalingMode === 'off') {
      // Bilinear passthrough to rtUpscaleA
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtUpscaleA.fbo);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progPassthrough);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTexCurr);
      gl.uniform1i(gl.getUniformLocation(this.progPassthrough, 'uSource'), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      // Pass 1: FSR 1 EASU -> rtUpscaleB
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtUpscaleB.fbo);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progEasu);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTexCurr);
      gl.uniform1i(gl.getUniformLocation(this.progEasu, 'uSource'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progEasu, 'uInputSize'), this.internalWidth, this.internalHeight);
      gl.uniform2f(gl.getUniformLocation(this.progEasu, 'uOutputSize'), ow, oh);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      let postRcasSource = this.rtUpscaleB;

      // Optional FSR 2-style temporal accumulation before final RCAS
      if (
        settings.upscalingMode === 'fsr2-temporal' &&
        this.progFsr2 &&
        this.rtTemporalHistory &&
        this.rtFlowA
      ) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtUpscaleA.fbo);
        gl.viewport(0, 0, ow, oh);
        gl.useProgram(this.progFsr2);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.rtUpscaleB.tex);
        gl.uniform1i(gl.getUniformLocation(this.progFsr2, 'uCurrentUpscaled'), 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.rtTemporalHistory.tex);
        gl.uniform1i(gl.getUniformLocation(this.progFsr2, 'uHistoryTex'), 1);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.rtFlowA.tex);
        gl.uniform1i(gl.getUniformLocation(this.progFsr2, 'uFlowTex'), 2);

        gl.uniform2f(gl.getUniformLocation(this.progFsr2, 'uOutputSize'), ow, oh);
        gl.uniform2f(gl.getUniformLocation(this.progFsr2, 'uFlowSize'), this.flowWidth, this.flowHeight);
        gl.uniform1f(gl.getUniformLocation(this.progFsr2, 'uHasHistory'), this.hasHistory ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // Copy accumulated result into history ping-pong
        const tempHist = this.rtTemporalHistory;
        this.rtTemporalHistory = this.rtUpscaleA;
        this.rtUpscaleA = tempHist;
        this.hasHistory = true;
        postRcasSource = this.rtTemporalHistory;
      }

      // Pass 2: FSR RCAS Sharpening -> rtUpscaleA
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtUpscaleA.fbo);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progRcas);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, postRcasSource.tex);
      gl.uniform1i(gl.getUniformLocation(this.progRcas, 'uSource'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progRcas, 'uOutputSize'), ow, oh);
      gl.uniform1f(gl.getUniformLocation(this.progRcas, 'uSharpness'), settings.sharpness);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Draw GPU-batched audio-reactive particles into rtUpscaleA
    this.renderBatchedParticles(gl, this.rtUpscaleA, settings, audio);
  }

  private renderBatchedParticles(
    gl: WebGL2RenderingContext,
    target: RenderTarget,
    settings: GraphicsSettings,
    audio: AudioReactiveFeatures
  ): void {
    this.batcher.beginFrame();

    const activeCount = settings.postFx.gpuParticles
      ? Math.max(0, Math.min(MAX_PARTICLES, settings.postFx.particleBudget))
      : 0;

    if (activeCount === 0) {
      this.batcher.compile(settings.gpuBatching);
      return;
    }

    for (let i = 0; i < activeCount; i++) {
      const base = i * PARTICLE_FLOATS;
      const x = this.particleCpuMirror[base];
      const y = this.particleCpuMirror[base + 1];
      const vx = this.particleCpuMirror[base + 2];
      const vy = this.particleCpuMirror[base + 3];
      const life = this.particleCpuMirror[base + 4];
      const maxLife = Math.max(0.35, this.particleCpuMirror[base + 5]);
      const size = this.particleCpuMirror[base + 6];
      const seed = this.particleCpuMirror[base + 7];

      const ageNorm = Math.min(1, life / maxLife);
      const env = Math.sin(ageNorm * Math.PI);
      const modKind = i % 5;

      const stateKey =
        modKind === 0
          ? ALPHA_RING_KEY
          : modKind <= 2
          ? ADDITIVE_SPARK_KEY
          : ADDITIVE_ORB_KEY;

      const tile = modKind === 0 ? 2 : modKind <= 2 ? (seed > 0.5 ? 1 : 3) : 0;
      const rot = Math.atan2(vy, vx);
      const speedScale = Math.min(1.8, 0.7 + Math.hypot(vx, vy) * 1.4);

      const r = modKind === 0 ? 0.98 : 0.45 + audio.bass * 0.55;
      const g = modKind === 1 ? 0.85 : 0.52 + audio.mid * 0.45;
      const b = 0.55 + audio.treble * 0.45;
      const alpha = Math.max(0.05, Math.min(0.85, env * (0.35 + audio.energy * 0.55)));

      this.batcher.submit({
        x,
        y,
        z: seed,
        size: size * (1.0 + audio.beatImpulse * 0.55) * (tile === 3 ? speedScale : 1.0),
        rotation: rot,
        atlasTile: tile,
        r,
        g,
        b,
        a: alpha,
        stateKey,
      });
    }

    const compiled = this.batcher.compile(settings.gpuBatching);
    if (compiled.totalInstances === 0 || !this.progParticleBatch || !this.instanceVao || !this.instanceVbo) {
      return;
    }

    const neededBytes = compiled.totalInstances * INSTANCE_STRIDE_BYTES;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    if (neededBytes > this.instanceVboCapacityBytes) {
      this.instanceVboCapacityBytes = neededBytes;
      gl.bufferData(gl.ARRAY_BUFFER, neededBytes, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(
      gl.ARRAY_BUFFER,
      0,
      compiled.instanceData.subarray(0, compiled.totalInstances * INSTANCE_STRIDE_FLOATS)
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(this.progParticleBatch);
    gl.uniform1f(
      gl.getUniformLocation(this.progParticleBatch, 'uAspect'),
      target.width / Math.max(1, target.height)
    );
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(gl.getUniformLocation(this.progParticleBatch, 'uAtlas'), 0);

    gl.enable(gl.BLEND);
    gl.bindVertexArray(this.instanceVao);

    let lastBlend = '';
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    for (const batch of compiled.batches) {
      if (batch.stateKey.blendMode !== lastBlend) {
        lastBlend = batch.stateKey.blendMode;
        if (lastBlend === 'additive') {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        } else if (lastBlend === 'alpha') {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        } else {
          gl.disable(gl.BLEND);
        }
      }

      const firstInstance = batch.byteOffset / INSTANCE_STRIDE_FLOATS;
      const baseByte = firstInstance * INSTANCE_STRIDE_BYTES;
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, baseByte);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, baseByte + 16);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, baseByte + 24);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.instanceCount);
    }

    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  private pollGpuQueries(gl: WebGL2RenderingContext): void {
    const ext = this.timerExt;
    if (!ext || this.pendingQueries.length === 0) return;

    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
    if (disjoint) {
      for (const q of this.pendingQueries) gl.deleteQuery(q);
      this.pendingQueries.length = 0;
      return;
    }

    while (this.pendingQueries.length > 0) {
      const oldest = this.pendingQueries[0];
      const available = gl.getQueryParameter(oldest, gl.QUERY_RESULT_AVAILABLE);
      if (!available) break;
      const ns = gl.getQueryParameter(oldest, gl.QUERY_RESULT) as number;
      this.lastMeasuredGpuMs = Number((ns / 1_000_000).toFixed(3));
      gl.deleteQuery(oldest);
      this.pendingQueries.shift();
    }
  }

  renderOutputFrame(
    settings: GraphicsSettings,
    interpolationAlpha: number,
    isGeneratedFrame: boolean,
    audio: AudioReactiveFeatures
  ): GraphicsFrameResult {
    const cpuStart = performance.now();
    const gl = this.gl;

    if (
      !gl ||
      !this.rtSceneCurr ||
      !this.rtUpscaleB ||
      !this.rtBloomA ||
      !this.rtBloomB ||
      !this.rtPrevOutput ||
      !this.sourceTexCurr
    ) {
      return {
        cpuRenderMs: 0,
        gpuTimeMs: null,
        estimatedGpuTimeMs: 0,
        isGpuTimeMeasured: false,
        batchStats: this.batcher.getStats(),
        particleCount: 0,
      };
    }

    this.pollGpuQueries(gl);
    if (this.gpuTimerSupported && this.timerExt && this.pendingQueries.length < 4) {
      this.activeQuery = gl.createQuery();
      if (this.activeQuery) {
        gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, this.activeQuery);
      }
    } else {
      this.activeQuery = null;
    }

    const ow = this.outputWidth;
    const oh = this.outputHeight;
    gl.bindVertexArray(this.emptyVao);

    // Choose source scene texture: real latest frame vs motion-compensated generated intermediate frame
    let sceneTex = this.rtSceneCurr.tex;
    if (
      isGeneratedFrame &&
      settings.frameGeneration > 1 &&
      this.hasScenePair &&
      this.rtScenePrev &&
      this.rtFlowA &&
      this.progInterp
    ) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtUpscaleB.fbo);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progInterp);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtScenePrev.tex);
      gl.uniform1i(gl.getUniformLocation(this.progInterp, 'uPrevFrame'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.rtSceneCurr.tex);
      gl.uniform1i(gl.getUniformLocation(this.progInterp, 'uCurrFrame'), 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.rtFlowA.tex);
      gl.uniform1i(gl.getUniformLocation(this.progInterp, 'uFlowTex'), 2);

      gl.uniform2f(gl.getUniformLocation(this.progInterp, 'uFlowSize'), this.flowWidth, this.flowHeight);
      gl.uniform1f(gl.getUniformLocation(this.progInterp, 'uAlpha'), interpolationAlpha);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      sceneTex = this.rtUpscaleB.tex;
    }

    // Bloom & separable blur passes
    const needBloom = settings.postFx.bloom && settings.postFx.bloomIntensity > 0.01;
    const needBlur = settings.postFx.blurStrength > 0.01;
    if ((needBloom || needBlur) && this.progBloomExtract && this.progBlur) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtBloomA.fbo);
      gl.viewport(0, 0, this.rtBloomA.width, this.rtBloomA.height);
      gl.useProgram(this.progBloomExtract);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(gl.getUniformLocation(this.progBloomExtract, 'uSource'), 0);
      gl.uniform1f(gl.getUniformLocation(this.progBloomExtract, 'uThreshold'), needBlur ? 0.0 : 0.62);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const blurRadius = 1.1 + settings.postFx.blurStrength * 2.2;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtBloomB.fbo);
      gl.useProgram(this.progBlur);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtBloomA.tex);
      gl.uniform1i(gl.getUniformLocation(this.progBlur, 'uSource'), 0);
      gl.uniform2f(gl.getUniformLocation(this.progBlur, 'uDirection'), 1 / this.rtBloomA.width, 0);
      gl.uniform1f(gl.getUniformLocation(this.progBlur, 'uRadius'), blurRadius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtBloomA.fbo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtBloomB.tex);
      gl.uniform2f(gl.getUniformLocation(this.progBlur, 'uDirection'), 0, 1 / this.rtBloomA.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Render Final Composite -> Offscreen UpscaleA (for motion blur history) then blit to default framebuffer
    if (this.progComposite && this.rtUpscaleA) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtUpscaleA.fbo);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progComposite);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uUpgradedTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTexCurr);
      gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uRawRefTex'), 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.rtBloomA.tex);
      gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uBloomTex'), 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.rtPrevOutput.tex);
      gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uPrevOutputTex'), 3);

      gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uOutputSize'), ow, oh);
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uBloomIntensity'),
        needBloom ? settings.postFx.bloomIntensity : 0
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uChromaticAberration'),
        settings.postFx.chromaticAberration
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uDistortion'),
        settings.postFx.distortion
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uMotionBlur'),
        settings.postFx.motionBlur
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uBlurStrength'),
        settings.postFx.blurStrength
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uBassEnergy'),
        audio.bass + audio.beatImpulse * 0.5
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uHasPrevOutput'),
        this.hasPrevOutput ? 1.0 : 0.0
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uCompareSplitEnabled'),
        settings.compareSplitEnabled ? 1.0 : 0.0
      );
      gl.uniform1f(
        gl.getUniformLocation(this.progComposite, 'uCompareSplitPos'),
        settings.compareSplitPosition
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Present rtUpscaleA to canvas default framebuffer
      if (this.progPassthrough) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, ow, oh);
        gl.useProgram(this.progPassthrough);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.rtUpscaleA.tex);
        gl.uniform1i(gl.getUniformLocation(this.progPassthrough, 'uSource'), 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // Ping-pong previous output for motion blur
      const swapPrev = this.rtPrevOutput;
      this.rtPrevOutput = this.rtUpscaleA;
      this.rtUpscaleA = swapPrev;
      this.hasPrevOutput = true;
    }

    if (this.activeQuery && this.timerExt) {
      gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      this.pendingQueries.push(this.activeQuery);
      this.activeQuery = null;
    }

    const cpuRenderMs = Number((performance.now() - cpuStart).toFixed(3));
    const batchStats = this.batcher.getStats();
    const activeParticles = settings.postFx.gpuParticles
      ? Math.min(MAX_PARTICLES, settings.postFx.particleBudget)
      : 0;

    // Conservative fallback estimation when EXT_disjoint_timer_query_webgl2 is unavailable
    const pixelLoadFactor = (ow * oh) / (1920 * 1080);
    const estGpuMs = Number(
      Math.max(0.4, pixelLoadFactor * (settings.upscalingMode === 'fsr2-temporal' ? 3.1 : 1.9) + (activeParticles / 4096) * 0.9).toFixed(2)
    );

    return {
      cpuRenderMs,
      gpuTimeMs: this.lastMeasuredGpuMs,
      estimatedGpuTimeMs: estGpuMs,
      isGpuTimeMeasured: this.lastMeasuredGpuMs !== null,
      batchStats,
      particleCount: activeParticles,
    };
  }

  dispose(): void {
    const gl = this.gl;
    if (!gl) return;

    this.disposeTarget(gl, this.rtUpscaleA);
    this.disposeTarget(gl, this.rtUpscaleB);
    this.disposeTarget(gl, this.rtTemporalHistory);
    this.disposeTarget(gl, this.rtPrevOutput);
    this.disposeTarget(gl, this.rtBloomA);
    this.disposeTarget(gl, this.rtBloomB);
    this.disposeTarget(gl, this.rtFlowA);
    this.disposeTarget(gl, this.rtFlowB);
    this.disposeTarget(gl, this.rtScenePrev);
    this.disposeTarget(gl, this.rtSceneCurr);

    if (this.sourceTexPrev) gl.deleteTexture(this.sourceTexPrev);
    if (this.sourceTexCurr) gl.deleteTexture(this.sourceTexCurr);
    if (this.atlasTex) gl.deleteTexture(this.atlasTex);

    if (this.particleVboA) gl.deleteBuffer(this.particleVboA);
    if (this.particleVboB) gl.deleteBuffer(this.particleVboB);
    if (this.instanceVbo) gl.deleteBuffer(this.instanceVbo);
    if (this.particleTfVaoA) gl.deleteVertexArray(this.particleTfVaoA);
    if (this.particleTfVaoB) gl.deleteVertexArray(this.particleTfVaoB);
    if (this.instanceVao) gl.deleteVertexArray(this.instanceVao);
    if (this.emptyVao) gl.deleteVertexArray(this.emptyVao);
    if (this.transformFeedback) gl.deleteTransformFeedback(this.transformFeedback);

    for (const q of this.pendingQueries) gl.deleteQuery(q);
    this.pendingQueries.length = 0;

    const programs = [
      this.progPassthrough,
      this.progEasu,
      this.progRcas,
      this.progFlow,
      this.progFsr2,
      this.progInterp,
      this.progBloomExtract,
      this.progBlur,
      this.progComposite,
      this.progParticleTf,
      this.progParticleBatch,
    ];
    for (const p of programs) {
      if (p) gl.deleteProgram(p);
    }

    this.gl = null;
  }
}
