import type { AudioReactiveFeatures, GraphicsSettings } from '../types/graphics';
import type {
  GpuBufferLike,
  GpuCanvasContextLike,
  GpuDeviceLike,
  GpuNavigatorApi,
  GpuQuerySetLike,
  GpuTextureLike,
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
  WGSL_BLOOM_EXTRACT,
  WGSL_BLUR_SEPARABLE,
  WGSL_FRAME_INTERP,
  WGSL_FSR1_EASU,
  WGSL_FSR1_RCAS,
  WGSL_FSR2_TEMPORAL,
  WGSL_FULLSCREEN_VERT,
  WGSL_OPTICAL_FLOW,
  WGSL_PARTICLE_BATCH,
  WGSL_PARTICLE_COMPUTE,
  WGSL_POST_COMPOSITE,
} from './shaders/wgslShaders';

const BUF_MAP_READ = 0x0001;
const BUF_COPY_SRC = 0x0004;
const BUF_COPY_DST = 0x0008;
const BUF_VERTEX = 0x0020;
const BUF_UNIFORM = 0x0040;
const BUF_STORAGE = 0x0080;
const BUF_QUERY_RESOLVE = 0x0200;

const TEX_COPY_SRC = 0x01;
const TEX_COPY_DST = 0x02;
const TEX_TEXTURE_BINDING = 0x04;
const TEX_RENDER_ATTACHMENT = 0x10;

const MAP_READ_MODE = 0x0001;

const MAX_PARTICLES = 4096;
const PARTICLE_FLOATS = 8; // pos(2), vel(2), life, maxLife, size, seed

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

const WGSL_PASSTHROUGH = /* wgsl */ `
@group(0) @binding(0) var uSampler: sampler;
@group(0) @binding(1) var uSource: texture_2d<f32>;
@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  return textureSampleLevel(uSource, uSampler, uv, 0.0);
}
`;

export class WebGpuEngine implements IGraphicsEngine {
  readonly api = 'webgpu' as const;

  private device: GpuDeviceLike | null = null;
  private context: GpuCanvasContextLike | null = null;
  private canvasFormat = 'bgra8unorm';
  private sampler: unknown = null;

  // Render & Compute Pipelines
  private pipeComputeParticles: unknown = null;
  private pipePassthrough: unknown = null;
  private pipePresent: unknown = null;
  private pipeEasu: unknown = null;
  private pipeRcas: unknown = null;
  private pipeFlow: unknown = null;
  private pipeFsr2: unknown = null;
  private pipeInterp: unknown = null;
  private pipeBloomExtract: unknown = null;
  private pipeBlur: unknown = null;
  private pipeComposite: unknown = null;
  private pipeParticleAdditive: unknown = null;
  private pipeParticleAlpha: unknown = null;

  // Uniform & Storage Buffers (reused every frame)
  private uSimBuf: GpuBufferLike | null = null;
  private uBatchBuf: GpuBufferLike | null = null;
  private uEasuBuf: GpuBufferLike | null = null;
  private uRcasBuf: GpuBufferLike | null = null;
  private uFlowBuf: GpuBufferLike | null = null;
  private uFsr2Buf: GpuBufferLike | null = null;
  private uInterpBuf: GpuBufferLike | null = null;
  private uBloomBuf: GpuBufferLike | null = null;
  private uBlurHBuf: GpuBufferLike | null = null;
  private uBlurVBuf: GpuBufferLike | null = null;
  private uCompositeBuf: GpuBufferLike | null = null;

  private particleStorageBuf: GpuBufferLike | null = null;
  private particleReadbackBuf: GpuBufferLike | null = null;
  private isReadbackInFlight = false;
  private instanceBuf: GpuBufferLike | null = null;

  // Textures
  private atlasTex: GpuTextureLike | null = null;
  private sourceTexPrev: GpuTextureLike | null = null;
  private sourceTexCurr: GpuTextureLike | null = null;
  private texUpscaleA: GpuTextureLike | null = null;
  private texUpscaleB: GpuTextureLike | null = null;
  private texTemporalHist: GpuTextureLike | null = null;
  private texScenePrev: GpuTextureLike | null = null;
  private texSceneCurr: GpuTextureLike | null = null;
  private texPrevOutput: GpuTextureLike | null = null;
  private texBloomA: GpuTextureLike | null = null;
  private texBloomB: GpuTextureLike | null = null;
  private texFlowA: GpuTextureLike | null = null;
  private texFlowB: GpuTextureLike | null = null;

  private hasSourcePrev = false;
  private hasHistory = false;
  private hasPrevFlow = false;
  private hasPrevOutput = false;
  private hasScenePair = false;

  // Dimensions
  private internalWidth = 640;
  private internalHeight = 360;
  private outputWidth = 1280;
  private outputHeight = 720;
  private flowWidth = 320;
  private flowHeight = 180;

  // Particles & Batcher
  private batcher = new GpuRenderBatcher(MAX_PARTICLES);
  private particleCpuMirror = new Float32Array(MAX_PARTICLES * PARTICLE_FLOATS);
  private simTimeSec = 0;

  // Optional WebGPU Timestamp Query support
  private timestampSupported = false;
  private querySet: GpuQuerySetLike | null = null;
  private queryResolveBuf: GpuBufferLike | null = null;
  private queryReadBuf: GpuBufferLike | null = null;
  private isQueryReadInFlight = false;
  private lastMeasuredGpuMs: number | null = null;

  async initialize(
    outputCanvas: HTMLCanvasElement,
    _settings: GraphicsSettings
  ): Promise<GraphicsBackendInitResult> {
    const navGpu = (navigator as unknown as { gpu?: GpuNavigatorApi }).gpu;
    if (!navGpu) {
      throw new Error('navigator.gpu is unavailable');
    }

    const adapter = await navGpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      throw new Error('No WebGPU adapter returned');
    }

    const supportsTimestamp = Boolean(adapter.features?.has('timestamp-query'));
    const requiredFeatures = supportsTimestamp ? ['timestamp-query'] : [];
    const device = await adapter.requestDevice(
      requiredFeatures.length > 0 ? { requiredFeatures } : undefined
    );

    const ctx = outputCanvas.getContext('webgpu') as unknown as GpuCanvasContextLike | null;
    if (!ctx) {
      device.destroy?.();
      throw new Error('Could not obtain WebGPU canvas context');
    }

    const format = navGpu.getPreferredCanvasFormat?.() || 'bgra8unorm';
    ctx.configure({
      device,
      format,
      alphaMode: 'opaque',
      usage: TEX_RENDER_ATTACHMENT | TEX_COPY_SRC,
    });

    this.device = device;
    this.context = ctx;
    this.canvasFormat = format;
    this.timestampSupported = supportsTimestamp && Boolean(device.createQuerySet);

    const info = adapter.info ?? (await adapter.requestAdapterInfo?.().catch(() => undefined));
    const adapterDescription =
      [info?.vendor, info?.architecture, info?.device, info?.description]
        .filter(Boolean)
        .join(' · ') || 'WebGPU Hardware Adapter';
    const hasVulkanMeta = adapterDescription.toLowerCase().includes('vulkan');

    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    this.initBuffers(device);
    this.createPipelines(device);
    this.initStaticTextures(device);
    this.allocateSizedTextures(device);

    if (this.timestampSupported && device.createQuerySet) {
      this.querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
      this.queryResolveBuf = device.createBuffer({
        size: 16,
        usage: BUF_QUERY_RESOLVE | BUF_COPY_SRC,
      });
      this.queryReadBuf = device.createBuffer({
        size: 16,
        usage: BUF_MAP_READ | BUF_COPY_DST,
      });
    }

    return {
      api: 'webgpu',
      adapterDescription,
      backendHint: hasVulkanMeta ? 'WebGPU (Vulkan-backed)' : 'WebGPU',
      webgpuSupported: true,
      fallbackReason: null,
    };
  }

  private initBuffers(device: GpuDeviceLike): void {
    const mkUniform = (size: number) =>
      device.createBuffer({
        size: Math.max(16, Math.ceil(size / 16) * 16),
        usage: BUF_UNIFORM | BUF_COPY_DST,
      });

    this.uSimBuf = mkUniform(32);
    this.uBatchBuf = mkUniform(16);
    this.uEasuBuf = mkUniform(16);
    this.uRcasBuf = mkUniform(16);
    this.uFlowBuf = mkUniform(16);
    this.uFsr2Buf = mkUniform(32);
    this.uInterpBuf = mkUniform(16);
    this.uBloomBuf = mkUniform(16);
    this.uBlurHBuf = mkUniform(16);
    this.uBlurVBuf = mkUniform(16);
    this.uCompositeBuf = mkUniform(48);

    // Seed initial particles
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

    this.particleStorageBuf = device.createBuffer({
      size: this.particleCpuMirror.byteLength,
      usage: BUF_STORAGE | BUF_COPY_DST | BUF_COPY_SRC,
    });
    device.queue.writeBuffer(this.particleStorageBuf, 0, this.particleCpuMirror);

    this.particleReadbackBuf = device.createBuffer({
      size: this.particleCpuMirror.byteLength,
      usage: BUF_MAP_READ | BUF_COPY_DST,
    });

    this.instanceBuf = device.createBuffer({
      size: MAX_PARTICLES * INSTANCE_STRIDE_BYTES,
      usage: BUF_VERTEX | BUF_COPY_DST,
    });
  }

  private createPipelines(device: GpuDeviceLike): void {
    const quadVertMod = device.createShaderModule({ code: WGSL_FULLSCREEN_VERT });

    const makeFsPipe = (fragCode: string, targetFormat = 'rgba8unorm') =>
      device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: quadVertMod, entryPoint: 'vs_main' },
        fragment: {
          module: device.createShaderModule({ code: fragCode }),
          entryPoint: 'fs_main',
          targets: [{ format: targetFormat }],
        },
        primitive: { topology: 'triangle-list' },
      });

    this.pipeComputeParticles = device.createComputePipeline({
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ code: WGSL_PARTICLE_COMPUTE }),
        entryPoint: 'main',
      },
    });

    this.pipePassthrough = makeFsPipe(WGSL_PASSTHROUGH, 'rgba8unorm');
    this.pipePresent = makeFsPipe(WGSL_PASSTHROUGH, this.canvasFormat);
    this.pipeEasu = makeFsPipe(WGSL_FSR1_EASU, 'rgba8unorm');
    this.pipeRcas = makeFsPipe(WGSL_FSR1_RCAS, 'rgba8unorm');
    this.pipeFlow = makeFsPipe(WGSL_OPTICAL_FLOW, 'rgba8unorm');
    this.pipeFsr2 = makeFsPipe(WGSL_FSR2_TEMPORAL, 'rgba8unorm');
    this.pipeInterp = makeFsPipe(WGSL_FRAME_INTERP, 'rgba8unorm');
    this.pipeBloomExtract = makeFsPipe(WGSL_BLOOM_EXTRACT, 'rgba8unorm');
    this.pipeBlur = makeFsPipe(WGSL_BLUR_SEPARABLE, 'rgba8unorm');
    this.pipeComposite = makeFsPipe(WGSL_POST_COMPOSITE, 'rgba8unorm');

    const batchMod = device.createShaderModule({ code: WGSL_PARTICLE_BATCH });
    const makeBatchPipe = (blend: unknown) =>
      device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: batchMod,
          entryPoint: 'vs_main',
          buffers: [
            {
              arrayStride: INSTANCE_STRIDE_BYTES,
              stepMode: 'instance',
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x4' },
                { shaderLocation: 1, offset: 16, format: 'float32x2' },
                { shaderLocation: 2, offset: 24, format: 'float32x4' },
              ],
            },
          ],
        },
        fragment: {
          module: batchMod,
          entryPoint: 'fs_main',
          targets: [{ format: 'rgba8unorm', blend }],
        },
        primitive: { topology: 'triangle-strip' },
      });

    this.pipeParticleAdditive = makeBatchPipe({
      color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    });
    this.pipeParticleAlpha = makeBatchPipe({
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    });
  }

  private createTex(device: GpuDeviceLike, width: number, height: number, extraUsage = 0): GpuTextureLike {
    return device.createTexture({
      size: { width: Math.max(1, width), height: Math.max(1, height), depthOrArrayLayers: 1 },
      format: 'rgba8unorm',
      usage: TEX_TEXTURE_BINDING | TEX_RENDER_ATTACHMENT | TEX_COPY_DST | TEX_COPY_SRC | extraUsage,
    });
  }

  private initStaticTextures(device: GpuDeviceLike): void {
    const atlasData = generateParticleAtlasData(256);
    this.atlasTex = this.createTex(device, 256, 256);
    device.queue.writeTexture(
      { texture: this.atlasTex },
      atlasData,
      { bytesPerRow: 256 * 4, rowsPerImage: 256 },
      { width: 256, height: 256, depthOrArrayLayers: 1 }
    );
  }

  private destroySizedTextures(): void {
    const list = [
      this.sourceTexPrev,
      this.sourceTexCurr,
      this.texUpscaleA,
      this.texUpscaleB,
      this.texTemporalHist,
      this.texScenePrev,
      this.texSceneCurr,
      this.texPrevOutput,
      this.texBloomA,
      this.texBloomB,
      this.texFlowA,
      this.texFlowB,
    ];
    for (const t of list) t?.destroy();
  }

  private allocateSizedTextures(device: GpuDeviceLike): void {
    this.destroySizedTextures();

    const iw = Math.max(64, this.internalWidth);
    const ih = Math.max(64, this.internalHeight);
    const ow = Math.max(64, this.outputWidth);
    const oh = Math.max(64, this.outputHeight);
    const bw = Math.max(16, Math.round(ow / 4));
    const bh = Math.max(16, Math.round(oh / 4));
    this.flowWidth = Math.max(64, Math.round(iw / 2));
    this.flowHeight = Math.max(64, Math.round(ih / 2));

    this.sourceTexPrev = this.createTex(device, iw, ih);
    this.sourceTexCurr = this.createTex(device, iw, ih);
    this.texUpscaleA = this.createTex(device, ow, oh);
    this.texUpscaleB = this.createTex(device, ow, oh);
    this.texTemporalHist = this.createTex(device, ow, oh);
    this.texScenePrev = this.createTex(device, ow, oh);
    this.texSceneCurr = this.createTex(device, ow, oh);
    this.texPrevOutput = this.createTex(device, ow, oh);
    this.texBloomA = this.createTex(device, bw, bh);
    this.texBloomB = this.createTex(device, bw, bh);
    this.texFlowA = this.createTex(device, this.flowWidth, this.flowHeight);
    this.texFlowB = this.createTex(device, this.flowWidth, this.flowHeight);

    this.hasSourcePrev = false;
    this.hasHistory = false;
    this.hasPrevFlow = false;
    this.hasPrevOutput = false;
    this.hasScenePair = false;
  }

  resize(
    internalWidth: number,
    internalHeight: number,
    outputWidth: number,
    outputHeight: number
  ): void {
    const device = this.device;
    if (!device) return;

    const iw = Math.max(64, Math.round(internalWidth));
    const ih = Math.max(64, Math.round(internalHeight));
    const ow = Math.max(64, Math.round(outputWidth));
    const oh = Math.max(64, Math.round(outputHeight));

    if (
      iw === this.internalWidth &&
      ih === this.internalHeight &&
      ow === this.outputWidth &&
      oh === this.outputHeight
    ) {
      return;
    }

    this.internalWidth = iw;
    this.internalHeight = ih;
    this.outputWidth = ow;
    this.outputHeight = oh;

    this.allocateSizedTextures(device);
  }

  private getLayout(pipeline: unknown, idx: number): unknown {
    return (pipeline as { getBindGroupLayout(i: number): unknown }).getBindGroupLayout(idx);
  }

  private runQuadPass(
    encoder: ReturnType<GpuDeviceLike['createCommandEncoder']>,
    pipeline: unknown,
    target: GpuTextureLike,
    entries: Array<{ binding: number; resource: unknown }>
  ): void {
    const device = this.device!;
    const bg = device.createBindGroup({
      layout: this.getLayout(pipeline, 0),
      entries,
    });
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: target.createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.draw(3, 1, 0, 0);
    pass.end();
  }

  ingestSimulationFrame(
    sourceCanvas: HTMLCanvasElement,
    audio: AudioReactiveFeatures,
    settings: GraphicsSettings,
    dtSimSec: number
  ): void {
    const device = this.device;
    if (
      !device ||
      !this.sourceTexCurr ||
      !this.sourceTexPrev ||
      !this.texUpscaleA ||
      !this.texUpscaleB ||
      !this.texSceneCurr ||
      !this.texScenePrev
    ) {
      return;
    }
    if (sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    // Swap source textures
    const tmp = this.sourceTexPrev;
    this.sourceTexPrev = this.sourceTexCurr;
    this.sourceTexCurr = tmp;

    // Upload Butterchurn canvas pixels directly on GPU queue
    device.queue.copyExternalImageToTexture(
      { source: sourceCanvas, flipY: false },
      { texture: this.sourceTexCurr },
      {
        width: Math.min(this.internalWidth, sourceCanvas.width),
        height: Math.min(this.internalHeight, sourceCanvas.height),
      }
    );

    const encoder = device.createCommandEncoder();

    // 1. WebGPU Compute Shader: update GPU particle storage buffer
    const activeParticles = settings.postFx.gpuParticles
      ? Math.max(64, Math.min(MAX_PARTICLES, settings.postFx.particleBudget))
      : 0;
    if (activeParticles > 0 && this.uSimBuf && this.particleStorageBuf) {
      const clampedDt = Math.max(0.001, Math.min(0.05, dtSimSec));
      this.simTimeSec += clampedDt;
      const simU = new ArrayBuffer(32);
      const f32 = new Float32Array(simU);
      const u32 = new Uint32Array(simU);
      f32[0] = clampedDt;
      f32[1] = this.simTimeSec;
      f32[2] = audio.bass;
      f32[3] = audio.mid;
      f32[4] = audio.treble;
      f32[5] = audio.beatImpulse;
      u32[6] = activeParticles;
      u32[7] = 0;
      device.queue.writeBuffer(this.uSimBuf, 0, simU);

      const bg = device.createBindGroup({
        layout: this.getLayout(this.pipeComputeParticles, 0),
        entries: [
          { binding: 0, resource: { buffer: this.uSimBuf } },
          { binding: 1, resource: { buffer: this.particleStorageBuf } },
        ],
      });
      const cpass = encoder.beginComputePass();
      cpass.setPipeline(this.pipeComputeParticles);
      cpass.setBindGroup(0, bg);
      cpass.dispatchWorkgroups(Math.ceil(activeParticles / 64));
      cpass.end();

      // Non-blocking async readback copy when idle so GpuRenderBatcher has fresh GPU positions without stalling
      if (!this.isReadbackInFlight && this.particleReadbackBuf && encoder.copyBufferToBuffer) {
        encoder.copyBufferToBuffer(
          this.particleStorageBuf,
          0,
          this.particleReadbackBuf,
          0,
          activeParticles * PARTICLE_FLOATS * 4
        );
      }
    }

    // 2. Optical Flow Pass
    const needFlow = settings.frameGeneration > 1 || settings.upscalingMode === 'fsr2-temporal';
    if (needFlow && this.hasSourcePrev && this.texFlowA && this.texFlowB && this.uFlowBuf) {
      device.queue.writeBuffer(
        this.uFlowBuf,
        0,
        new Float32Array([this.flowWidth, this.flowHeight, this.hasPrevFlow ? 1.0 : 0.0, 0])
      );
      this.runQuadPass(encoder, this.pipeFlow, this.texFlowB, [
        { binding: 0, resource: { buffer: this.uFlowBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.sourceTexPrev.createView() },
        { binding: 3, resource: this.sourceTexCurr.createView() },
        { binding: 4, resource: this.texFlowA.createView() },
      ]);
      const swapFlow = this.texFlowA;
      this.texFlowA = this.texFlowB;
      this.texFlowB = swapFlow;
      this.hasPrevFlow = true;
    }

    // 3. Spatial/Temporal Upscaling -> texUpscaleA
    const ow = this.outputWidth;
    const oh = this.outputHeight;
    if (settings.upscalingMode === 'off') {
      this.runQuadPass(encoder, this.pipePassthrough, this.texUpscaleA, [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: this.sourceTexCurr.createView() },
      ]);
    } else {
      device.queue.writeBuffer(
        this.uEasuBuf!,
        0,
        new Float32Array([this.internalWidth, this.internalHeight, ow, oh])
      );
      this.runQuadPass(encoder, this.pipeEasu, this.texUpscaleB, [
        { binding: 0, resource: { buffer: this.uEasuBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.sourceTexCurr.createView() },
      ]);

      let rcasInput = this.texUpscaleB;
      if (
        settings.upscalingMode === 'fsr2-temporal' &&
        this.texTemporalHist &&
        this.texFlowA &&
        this.uFsr2Buf
      ) {
        device.queue.writeBuffer(
          this.uFsr2Buf,
          0,
          new Float32Array([ow, oh, this.flowWidth, this.flowHeight, this.hasHistory ? 1.0 : 0.0, 0, 0, 0])
        );
        this.runQuadPass(encoder, this.pipeFsr2, this.texUpscaleA, [
          { binding: 0, resource: { buffer: this.uFsr2Buf } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: this.texUpscaleB.createView() },
          { binding: 3, resource: this.texTemporalHist.createView() },
          { binding: 4, resource: this.texFlowA.createView() },
        ]);
        const tmpH = this.texTemporalHist;
        this.texTemporalHist = this.texUpscaleA;
        this.texUpscaleA = tmpH;
        this.hasHistory = true;
        rcasInput = this.texTemporalHist;
      }

      device.queue.writeBuffer(
        this.uRcasBuf!,
        0,
        new Float32Array([ow, oh, settings.sharpness, 0])
      );
      this.runQuadPass(encoder, this.pipeRcas, this.texUpscaleA, [
        { binding: 0, resource: { buffer: this.uRcasBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: rcasInput.createView() },
      ]);
    }

    // 4. Batched GPU Instanced Particles on texUpscaleA
    this.submitBatchedParticles(device, encoder, this.texUpscaleA, settings, audio);

    // Swap scene pair so texSceneCurr has latest upscaled+particles frame
    const oldPrev = this.texScenePrev;
    this.texScenePrev = this.texSceneCurr;
    this.texSceneCurr = this.texUpscaleA;
    this.texUpscaleA = oldPrev;
    if (this.hasSourcePrev) this.hasScenePair = true;
    this.hasSourcePrev = true;

    device.queue.submit([encoder.finish()]);

    // Trigger non-blocking async readback for particle mirror if idle
    if (activeParticles > 0 && !this.isReadbackInFlight && this.particleReadbackBuf) {
      this.isReadbackInFlight = true;
      const byteLen = activeParticles * PARTICLE_FLOATS * 4;
      const readBuf = this.particleReadbackBuf;
      readBuf
        .mapAsync(MAP_READ_MODE, 0, byteLen)
        .then(() => {
          const mapped = new Float32Array(readBuf.getMappedRange(0, byteLen));
          this.particleCpuMirror.set(mapped);
          readBuf.unmap();
          this.isReadbackInFlight = false;
        })
        .catch(() => {
          this.isReadbackInFlight = false;
        });
    }
  }

  private submitBatchedParticles(
    device: GpuDeviceLike,
    encoder: ReturnType<GpuDeviceLike['createCommandEncoder']>,
    target: GpuTextureLike,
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

      this.batcher.submit({
        x,
        y,
        z: seed,
        size: size * (1.0 + audio.beatImpulse * 0.55),
        rotation: Math.atan2(vy, vx),
        atlasTile: tile,
        r: modKind === 0 ? 0.98 : 0.45 + audio.bass * 0.55,
        g: modKind === 1 ? 0.85 : 0.52 + audio.mid * 0.45,
        b: 0.55 + audio.treble * 0.45,
        a: Math.max(0.05, Math.min(0.85, env * (0.35 + audio.energy * 0.55))),
        stateKey,
      });
    }

    const compiled = this.batcher.compile(settings.gpuBatching);
    if (compiled.totalInstances === 0 || !this.instanceBuf || !this.uBatchBuf || !this.atlasTex) {
      return;
    }

    device.queue.writeBuffer(
      this.instanceBuf,
      0,
      compiled.instanceData.subarray(0, compiled.totalInstances * INSTANCE_STRIDE_FLOATS)
    );
    device.queue.writeBuffer(
      this.uBatchBuf,
      0,
      new Float32Array([this.outputWidth / Math.max(1, this.outputHeight), 0, 0, 0])
    );

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: target.createView(),
          loadOp: 'load',
          storeOp: 'store',
        },
      ],
    });

    let lastBlend = '';
    for (const batch of compiled.batches) {
      const pipe =
        batch.stateKey.blendMode === 'alpha' ? this.pipeParticleAlpha : this.pipeParticleAdditive;
      if (batch.stateKey.blendMode !== lastBlend) {
        lastBlend = batch.stateKey.blendMode;
        const bg = device.createBindGroup({
          layout: this.getLayout(pipe, 0),
          entries: [
            { binding: 0, resource: { buffer: this.uBatchBuf } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: this.atlasTex.createView() },
          ],
        });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bg);
      }

      const firstInstance = batch.byteOffset / INSTANCE_STRIDE_FLOATS;
      pass.setVertexBuffer(
        0,
        this.instanceBuf,
        firstInstance * INSTANCE_STRIDE_BYTES,
        batch.instanceCount * INSTANCE_STRIDE_BYTES
      );
      pass.draw(4, batch.instanceCount, 0, 0);
    }

    pass.end();
  }

  renderOutputFrame(
    settings: GraphicsSettings,
    interpolationAlpha: number,
    isGeneratedFrame: boolean,
    audio: AudioReactiveFeatures
  ): GraphicsFrameResult {
    const cpuStart = performance.now();
    const device = this.device;
    const context = this.context;

    if (
      !device ||
      !context ||
      !this.texSceneCurr ||
      !this.texUpscaleB ||
      !this.texUpscaleA ||
      !this.texBloomA ||
      !this.texBloomB ||
      !this.texPrevOutput ||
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

    const encoder = device.createCommandEncoder();
    const ow = this.outputWidth;
    const oh = this.outputHeight;

    // 1. Choose scene (current real frame OR interpolated frame)
    let sceneTex = this.texSceneCurr;
    if (
      isGeneratedFrame &&
      settings.frameGeneration > 1 &&
      this.hasScenePair &&
      this.texScenePrev &&
      this.texFlowA &&
      this.uInterpBuf
    ) {
      device.queue.writeBuffer(
        this.uInterpBuf,
        0,
        new Float32Array([this.flowWidth, this.flowHeight, interpolationAlpha, 0])
      );
      this.runQuadPass(encoder, this.pipeInterp, this.texUpscaleB, [
        { binding: 0, resource: { buffer: this.uInterpBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.texScenePrev.createView() },
        { binding: 3, resource: this.texSceneCurr.createView() },
        { binding: 4, resource: this.texFlowA.createView() },
      ]);
      sceneTex = this.texUpscaleB;
    }

    // 2. Bloom & Blur
    const needBloom = settings.postFx.bloom && settings.postFx.bloomIntensity > 0.01;
    const needBlur = settings.postFx.blurStrength > 0.01;
    if ((needBloom || needBlur) && this.uBloomBuf && this.uBlurHBuf && this.uBlurVBuf) {
      device.queue.writeBuffer(
        this.uBloomBuf,
        0,
        new Float32Array([needBlur ? 0.0 : 0.62, 0, 0, 0])
      );
      this.runQuadPass(encoder, this.pipeBloomExtract, this.texBloomA, [
        { binding: 0, resource: { buffer: this.uBloomBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: sceneTex.createView() },
      ]);

      const bw = Math.max(16, Math.round(ow / 4));
      const bh = Math.max(16, Math.round(oh / 4));
      const blurRadius = 1.1 + settings.postFx.blurStrength * 2.2;

      device.queue.writeBuffer(this.uBlurHBuf, 0, new Float32Array([1 / bw, 0, blurRadius, 0]));
      this.runQuadPass(encoder, this.pipeBlur, this.texBloomB, [
        { binding: 0, resource: { buffer: this.uBlurHBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.texBloomA.createView() },
      ]);

      device.queue.writeBuffer(this.uBlurVBuf, 0, new Float32Array([0, 1 / bh, blurRadius, 0]));
      this.runQuadPass(encoder, this.pipeBlur, this.texBloomA, [
        { binding: 0, resource: { buffer: this.uBlurVBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.texBloomB.createView() },
      ]);
    }

    // 3. Post Composite -> texUpscaleA
    device.queue.writeBuffer(
      this.uCompositeBuf!,
      0,
      new Float32Array([
        ow,
        oh,
        needBloom ? settings.postFx.bloomIntensity : 0,
        settings.postFx.chromaticAberration,
        settings.postFx.distortion,
        settings.postFx.motionBlur,
        settings.postFx.blurStrength,
        audio.bass + audio.beatImpulse * 0.5,
        this.hasPrevOutput ? 1.0 : 0.0,
        settings.compareSplitEnabled ? 1.0 : 0.0,
        settings.compareSplitPosition,
        0,
      ])
    );

    this.runQuadPass(encoder, this.pipeComposite, this.texUpscaleA, [
      { binding: 0, resource: { buffer: this.uCompositeBuf } },
      { binding: 1, resource: this.sampler },
      { binding: 2, resource: sceneTex.createView() },
      { binding: 3, resource: this.sourceTexCurr.createView() },
      { binding: 4, resource: this.texBloomA.createView() },
      { binding: 5, resource: this.texPrevOutput.createView() },
    ]);

    // 4. Present to Swapchain (with optional timestamp writes)
    const swapTex = context.getCurrentTexture();
    const presentBg = device.createBindGroup({
      layout: this.getLayout(this.pipePresent, 0),
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: this.texUpscaleA.createView() },
      ],
    });

    const passDesc: Record<string, unknown> = {
      colorAttachments: [
        {
          view: swapTex.createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    };
    if (this.timestampSupported && this.querySet && !this.isQueryReadInFlight) {
      passDesc.timestampWrites = {
        querySet: this.querySet,
        beginningOfPassWriteIndex: 0,
        endOfPassWriteIndex: 1,
      };
    }

    const presentPass = encoder.beginRenderPass(passDesc);
    presentPass.setPipeline(this.pipePresent);
    presentPass.setBindGroup(0, presentBg);
    presentPass.draw(3, 1, 0, 0);
    presentPass.end();

    const readGpuTimestamp =
      this.timestampSupported &&
      this.querySet &&
      this.queryResolveBuf &&
      this.queryReadBuf &&
      !this.isQueryReadInFlight &&
      encoder.resolveQuerySet &&
      encoder.copyBufferToBuffer;

    if (readGpuTimestamp) {
      encoder.resolveQuerySet!(this.querySet!, 0, 2, this.queryResolveBuf!, 0);
      encoder.copyBufferToBuffer!(this.queryResolveBuf!, 0, this.queryReadBuf!, 0, 16);
    }

    // Ping-pong previous output for motion blur
    const oldPrev = this.texPrevOutput;
    this.texPrevOutput = this.texUpscaleA;
    this.texUpscaleA = oldPrev;
    this.hasPrevOutput = true;

    device.queue.submit([encoder.finish()]);

    if (readGpuTimestamp && this.queryReadBuf) {
      this.isQueryReadInFlight = true;
      const qBuf = this.queryReadBuf;
      qBuf
        .mapAsync(MAP_READ_MODE, 0, 16)
        .then(() => {
          const times = new BigInt64Array(qBuf.getMappedRange(0, 16));
          const deltaNs = Number(times[1] - times[0]);
          if (Number.isFinite(deltaNs) && deltaNs > 0 && deltaNs < 500_000_000) {
            this.lastMeasuredGpuMs = Number((deltaNs / 1_000_000).toFixed(3));
          }
          qBuf.unmap();
          this.isQueryReadInFlight = false;
        })
        .catch(() => {
          this.isQueryReadInFlight = false;
        });
    }

    const cpuRenderMs = Number((performance.now() - cpuStart).toFixed(3));
    const batchStats = this.batcher.getStats();
    const activeParticles = settings.postFx.gpuParticles
      ? Math.min(MAX_PARTICLES, settings.postFx.particleBudget)
      : 0;
    const pixelLoadFactor = (ow * oh) / (1920 * 1080);
    const estGpuMs = Number(
      Math.max(0.35, pixelLoadFactor * (settings.upscalingMode === 'fsr2-temporal' ? 2.6 : 1.5) + (activeParticles / 4096) * 0.7).toFixed(2)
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
    this.destroySizedTextures();
    this.atlasTex?.destroy();
    this.uSimBuf?.destroy();
    this.uBatchBuf?.destroy();
    this.uEasuBuf?.destroy();
    this.uRcasBuf?.destroy();
    this.uFlowBuf?.destroy();
    this.uFsr2Buf?.destroy();
    this.uInterpBuf?.destroy();
    this.uBloomBuf?.destroy();
    this.uBlurHBuf?.destroy();
    this.uBlurVBuf?.destroy();
    this.uCompositeBuf?.destroy();
    this.particleStorageBuf?.destroy();
    this.particleReadbackBuf?.destroy();
    this.instanceBuf?.destroy();
    this.querySet?.destroy();
    this.queryResolveBuf?.destroy();
    this.queryReadBuf?.destroy();
    this.device?.destroy?.();
    this.device = null;
    this.context = null;
  }
}
