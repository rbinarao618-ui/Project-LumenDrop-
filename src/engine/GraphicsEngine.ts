import type {
  ActiveGraphicsApi,
  AudioReactiveFeatures,
  BatchStats,
  GraphicsPerformanceStats,
  GraphicsSettings,
} from '../types/graphics';

export interface GraphicsBackendInitResult {
  api: ActiveGraphicsApi;
  adapterDescription: string;
  backendHint: string;
  webgpuSupported: boolean;
  fallbackReason: string | null;
}

export interface GraphicsFrameResult {
  cpuRenderMs: number;
  gpuTimeMs: number | null;
  estimatedGpuTimeMs: number;
  isGpuTimeMeasured: boolean;
  batchStats: BatchStats;
  particleCount: number;
}

export interface IGraphicsEngine {
  readonly api: ActiveGraphicsApi;
  initialize(outputCanvas: HTMLCanvasElement, settings: GraphicsSettings): Promise<GraphicsBackendInitResult>;
  resize(internalWidth: number, internalHeight: number, outputWidth: number, outputHeight: number): void;
  ingestSimulationFrame(
    sourceCanvas: HTMLCanvasElement,
    audio: AudioReactiveFeatures,
    settings: GraphicsSettings,
    dtSimSec: number
  ): void;
  renderOutputFrame(
    settings: GraphicsSettings,
    interpolationAlpha: number,
    isGeneratedFrame: boolean,
    audio: AudioReactiveFeatures
  ): GraphicsFrameResult;
  dispose(): void;
}

/**
 * Probes browser WebGPU availability and adapter metadata safely without throwing
 * or falsely claiming native Vulkan C API access.
 */
export async function probeWebGpuSupport(): Promise<{
  supported: boolean;
  adapterDescription: string;
  backendHint: string;
  reason?: string;
}> {
  if (typeof navigator === 'undefined') {
    return {
      supported: false,
      adapterDescription: 'Unavailable (SSR)',
      backendHint: 'WebGL2',
      reason: 'Navigator unavailable',
    };
  }

  const navGpu = (navigator as unknown as { gpu?: GpuNavigatorApi }).gpu;
  if (!navGpu || typeof navGpu.requestAdapter !== 'function') {
    return {
      supported: false,
      adapterDescription: 'Browser WebGPU API not exposed',
      backendHint: 'WebGL2 Fallback',
      reason: 'navigator.gpu is unavailable in this browser',
    };
  }

  try {
    const adapter = await navGpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return {
        supported: false,
        adapterDescription: 'No compatible WebGPU GPU adapter found',
        backendHint: 'WebGL2 Fallback',
        reason: 'requestAdapter returned null',
      };
    }

    const info = adapter.info ?? (await adapter.requestAdapterInfo?.().catch(() => undefined));
    const vendor = info?.vendor || 'GPU';
    const arch = info?.architecture || '';
    const device = info?.device || '';
    const desc = info?.description || '';
    const combined = [vendor, arch, device, desc].filter(Boolean).join(' · ') || 'WebGPU Hardware Adapter';

    // Only report Vulkan-backed metadata if actually present in adapter info (never fabricate).
    const lowerCombined = combined.toLowerCase();
    const hasVulkanMeta = lowerCombined.includes('vulkan');
    const backendHint = hasVulkanMeta ? 'WebGPU (Vulkan-backed)' : 'WebGPU';

    return {
      supported: true,
      adapterDescription: combined,
      backendHint,
    };
  } catch (err) {
    return {
      supported: false,
      adapterDescription: 'WebGPU adapter probe failed',
      backendHint: 'WebGL2 Fallback',
      reason: err instanceof Error ? err.message : 'WebGPU probe error',
    };
  }
}

// Structural WebGPU TypeScript interfaces so compilation is 100% independent of @webgpu/types
export interface GpuAdapterInfoLike {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

export interface GpuAdapterLike {
  features?: Set<string>;
  info?: GpuAdapterInfoLike;
  requestAdapterInfo?: () => Promise<GpuAdapterInfoLike>;
  requestDevice(descriptor?: {
    requiredFeatures?: string[];
  }): Promise<GpuDeviceLike>;
}

export interface GpuNavigatorApi {
  requestAdapter(options?: { powerPreference?: 'high-performance' | 'low-power' }): Promise<GpuAdapterLike | null>;
  getPreferredCanvasFormat(): string;
}

export interface GpuDeviceLike {
  features?: Set<string>;
  queue: GpuQueueLike;
  lost: Promise<{ reason?: string; message?: string }>;
  createShaderModule(desc: { code: string }): unknown;
  createBuffer(desc: { size: number; usage: number; mappedAtCreation?: boolean }): GpuBufferLike;
  createTexture(desc: {
    size: { width: number; height: number; depthOrArrayLayers?: number };
    format: string;
    usage: number;
  }): GpuTextureLike;
  createSampler(desc: {
    magFilter?: string;
    minFilter?: string;
    addressModeU?: string;
    addressModeV?: string;
  }): unknown;
  createBindGroupLayout(desc: unknown): unknown;
  createPipelineLayout(desc: unknown): unknown;
  createRenderPipeline(desc: unknown): unknown;
  createComputePipeline(desc: unknown): unknown;
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): GpuCommandEncoderLike;
  createQuerySet?(desc: { type: 'timestamp' | 'occlusion'; count: number }): GpuQuerySetLike;
  destroy?(): void;
}

export interface GpuQueueLike {
  writeBuffer(buffer: GpuBufferLike, bufferOffset: number, data: ArrayBufferView | ArrayBuffer): void;
  writeTexture(
    destination: { texture: GpuTextureLike },
    data: ArrayBufferView,
    dataLayout: { bytesPerRow: number; rowsPerImage?: number },
    size: { width: number; height: number; depthOrArrayLayers?: number }
  ): void;
  copyExternalImageToTexture(
    source: { source: HTMLCanvasElement; flipY?: boolean },
    destination: { texture: GpuTextureLike },
    copySize: { width: number; height: number }
  ): void;
  submit(commandBuffers: unknown[]): void;
}

export interface GpuBufferLike {
  size: number;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

export interface GpuTextureLike {
  createView(): unknown;
  destroy(): void;
}

export interface GpuQuerySetLike {
  destroy(): void;
}

export interface GpuCommandEncoderLike {
  beginComputePass(desc?: unknown): GpuComputePassEncoderLike;
  beginRenderPass(desc: unknown): GpuRenderPassEncoderLike;
  resolveQuerySet?(querySet: GpuQuerySetLike, firstQuery: number, queryCount: number, destination: GpuBufferLike, destinationOffset: number): void;
  copyBufferToBuffer?(source: GpuBufferLike, sourceOffset: number, destination: GpuBufferLike, destinationOffset: number, size: number): void;
  copyTextureToTexture?(
    source: { texture: GpuTextureLike },
    destination: { texture: GpuTextureLike },
    copySize: { width: number; height: number; depthOrArrayLayers?: number }
  ): void;
  finish(): unknown;
}

export interface GpuComputePassEncoderLike {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

export interface GpuRenderPassEncoderLike {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  setVertexBuffer(slot: number, buffer: GpuBufferLike, offset?: number, size?: number): void;
  draw(vertexCount: number, instanceCount?: number, firstVertex?: number, firstInstance?: number): void;
  end(): void;
}

export interface GpuCanvasContextLike {
  configure(desc: { device: GpuDeviceLike; format: string; alphaMode?: string; usage?: number }): void;
  getCurrentTexture(): GpuTextureLike;
}

export type { GraphicsPerformanceStats };
