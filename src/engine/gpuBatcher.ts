import type { BatchStats } from '../types/graphics';

export type BlendMode = 'opaque' | 'alpha' | 'additive';

export interface RenderStateKey {
  shaderId: string;
  materialId: string;
  textureId: string;
  blendMode: BlendMode;
  depthTest: boolean;
}

export interface SpriteInstance {
  x: number;
  y: number;
  z: number; // Depth for transparency sorting
  size: number;
  rotation: number;
  atlasTile: number; // 0..3 inside 2x2 procedural sprite atlas
  r: number;
  g: number;
  b: number;
  a: number;
  stateKey: RenderStateKey;
}

export interface CompiledRenderBatch {
  keyString: string;
  stateKey: RenderStateKey;
  instanceCount: number;
  byteOffset: number; // Offset in shared Float32Array staging buffer (in floats)
  floatLength: number;
}

// 10 floats per instance:
// [x, y, z, size, rotation, atlasTile, r, g, b, a]
export const INSTANCE_STRIDE_FLOATS = 10;
export const INSTANCE_STRIDE_BYTES = INSTANCE_STRIDE_FLOATS * 4;

function serializeStateKey(k: RenderStateKey): string {
  return `${k.shaderId}|${k.materialId}|${k.textureId}|${k.blendMode}|${k.depthTest ? 1 : 0}`;
}

/**
 * Generates a 2x2 RGBA8 procedural sprite atlas (256x256 default) for GPU-batched
 * instanced particles & audio-reactive highlights so all compatible blend/material states
 * draw in a single instanced GPU call.
 *
 * Tile 0 (top-left):     Soft radial glow orb
 * Tile 1 (top-right):    4-point anamorphic star spark
 * Tile 2 (bottom-left):  Smooth harmonic ring
 * Tile 3 (bottom-right): Directional light streak
 */
export function generateParticleAtlasData(size = 256): Uint8Array {
  const half = size >> 1;
  const data = new Uint8Array(size * size * 4);

  const setPixel = (px: number, py: number, lum: number) => {
    const clamped = Math.max(0, Math.min(255, Math.round(lum * 255)));
    const idx = (py * size + px) * 4;
    data[idx] = 255;
    data[idx + 1] = 255;
    data[idx + 2] = 255;
    data[idx + 3] = clamped;
  };

  for (let tile = 0; tile < 4; tile++) {
    const ox = (tile % 2) * half;
    const oy = Math.floor(tile / 2) * half;

    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const nx = (x + 0.5) / half * 2 - 1; // -1..1
        const ny = (y + 0.5) / half * 2 - 1;
        const r = Math.hypot(nx, ny);
        let alpha = 0;

        if (tile === 0) {
          // Soft radial glow orb
          const edge = Math.max(0, 1 - r);
          alpha = Math.pow(edge, 2.1);
        } else if (tile === 1) {
          // 4-point star spark
          const core = Math.exp(-r * r * 14);
          const armH = Math.exp(-Math.abs(ny) * 14) * Math.max(0, 1 - Math.abs(nx));
          const armV = Math.exp(-Math.abs(nx) * 14) * Math.max(0, 1 - Math.abs(ny));
          alpha = Math.min(1, core + 0.72 * (armH + armV));
        } else if (tile === 2) {
          // Harmonic ring
          const ringDist = Math.abs(r - 0.62);
          alpha = Math.exp(-ringDist * ringDist * 95) * (r < 0.96 ? 1 : 0);
        } else {
          // Directional light streak
          const streak = Math.exp(-ny * ny * 38) * Math.max(0, 1 - Math.abs(nx));
          const core = Math.exp(-r * r * 18);
          alpha = Math.min(1, streak * 0.92 + core * 0.45);
        }

        setPixel(ox + x, oy + y, alpha);
      }
    }
  }

  return data;
}

/**
 * GPU Render Batcher:
 * - Preserves strict render state isolation (never merges incompatible shaders, materials, textures, or blend modes).
 * - Preserves back-to-front painter sorting for translucent alpha/additive batches.
 * - Reuses a single pooled Float32Array staging buffer across frames to avoid GC churn.
 */
export class GpuRenderBatcher {
  private stagingBuffer: Float32Array;
  private capacityInstances: number;
  private stagingCount = 0;
  private items: SpriteInstance[] = [];
  private compiledBatches: CompiledRenderBatch[] = [];
  private lastStats: BatchStats = {
    totalDrawCalls: 0,
    batchedDrawCalls: 0,
    renderedInstances: 0,
    batchEfficiencyPct: 0,
    cpuSubmitMs: 0,
  };

  constructor(initialCapacity = 4096) {
    this.capacityInstances = Math.max(256, initialCapacity);
    this.stagingBuffer = new Float32Array(this.capacityInstances * INSTANCE_STRIDE_FLOATS);
  }

  beginFrame(): void {
    this.items.length = 0;
    this.compiledBatches.length = 0;
    this.stagingCount = 0;
  }

  private ensureCapacity(needed: number): void {
    if (needed <= this.capacityInstances) return;
    let nextCap = this.capacityInstances;
    while (nextCap < needed) nextCap *= 2;
    this.capacityInstances = nextCap;
    this.stagingBuffer = new Float32Array(nextCap * INSTANCE_STRIDE_FLOATS);
  }

  submit(instance: SpriteInstance): void {
    this.items.push(instance);
  }

  /**
   * Builds GPU-ready instanced batches grouped strictly by compatible RenderStateKey,
   * sorted opaque-first then back-to-front for translucent correctness.
   * When `enableBatching` is false, builds 1 draw batch per instance so GPU Batching
   * on/off can be genuinely benchmarked in real time.
   */
  compile(enableBatching: boolean): {
    batches: readonly CompiledRenderBatch[];
    instanceData: Float32Array;
    totalInstances: number;
    stats: BatchStats;
  } {
    const t0 = performance.now();
    const count = this.items.length;

    if (count === 0) {
      this.lastStats = {
        totalDrawCalls: 0,
        batchedDrawCalls: 0,
        renderedInstances: 0,
        batchEfficiencyPct: 100,
        cpuSubmitMs: performance.now() - t0,
      };
      return {
        batches: this.compiledBatches,
        instanceData: this.stagingBuffer,
        totalInstances: 0,
        stats: this.lastStats,
      };
    }

    this.ensureCapacity(count);

    // Sort: opaque first (0), then alpha (1), then additive (2);
    // within translucent groups sort back-to-front (higher z = further away -> draw first),
    // and cluster by stateKey when compatible.
    const blendOrder: Record<BlendMode, number> = {
      opaque: 0,
      alpha: 1,
      additive: 2,
    };

    const sorted = this.items.slice().sort((a, b) => {
      const ba = blendOrder[a.stateKey.blendMode];
      const bb = blendOrder[b.stateKey.blendMode];
      if (ba !== bb) return ba - bb;

      // For alpha blending, strict back-to-front ordering is required before state clustering
      if (a.stateKey.blendMode === 'alpha' && Math.abs(b.z - a.z) > 0.001) {
        return b.z - a.z;
      }

      const ka = serializeStateKey(a.stateKey);
      const kb = serializeStateKey(b.stateKey);
      if (ka < kb) return -1;
      if (ka > kb) return 1;
      return b.z - a.z;
    });

    let offset = 0;
    let currentBatch: CompiledRenderBatch | null = null;

    for (let i = 0; i < count; i++) {
      const item = sorted[i];
      const keyStr = serializeStateKey(item.stateKey);

      this.stagingBuffer[offset] = item.x;
      this.stagingBuffer[offset + 1] = item.y;
      this.stagingBuffer[offset + 2] = item.z;
      this.stagingBuffer[offset + 3] = item.size;
      this.stagingBuffer[offset + 4] = item.rotation;
      this.stagingBuffer[offset + 5] = item.atlasTile;
      this.stagingBuffer[offset + 6] = item.r;
      this.stagingBuffer[offset + 7] = item.g;
      this.stagingBuffer[offset + 8] = item.b;
      this.stagingBuffer[offset + 9] = item.a;

      if (enableBatching && currentBatch && currentBatch.keyString === keyStr) {
        currentBatch.instanceCount += 1;
        currentBatch.floatLength += INSTANCE_STRIDE_FLOATS;
      } else {
        currentBatch = {
          keyString: keyStr,
          stateKey: item.stateKey,
          instanceCount: 1,
          byteOffset: offset,
          floatLength: INSTANCE_STRIDE_FLOATS,
        };
        this.compiledBatches.push(currentBatch);
      }

      offset += INSTANCE_STRIDE_FLOATS;
    }

    this.stagingCount = count;

    // Unbatched baseline draw calls (1 draw per sprite instance + base fullscreen passes)
    const logicalDrawCalls = count;
    const issuedDrawCalls = this.compiledBatches.length;
    const efficiency =
      logicalDrawCalls > 0
        ? Math.max(0, Math.min(99.9, ((logicalDrawCalls - issuedDrawCalls) / logicalDrawCalls) * 100))
        : 0;

    this.lastStats = {
      totalDrawCalls: logicalDrawCalls,
      batchedDrawCalls: issuedDrawCalls,
      renderedInstances: this.stagingCount,
      batchEfficiencyPct: Number(efficiency.toFixed(1)),
      cpuSubmitMs: Number((performance.now() - t0).toFixed(3)),
    };

    return {
      batches: this.compiledBatches,
      instanceData: this.stagingBuffer,
      totalInstances: this.stagingCount,
      stats: this.lastStats,
    };
  }

  getStats(): BatchStats {
    return this.lastStats;
  }
}
