export type GraphicsApiPreference = 'auto' | 'webgpu' | 'webgl2';
export type ActiveGraphicsApi = 'webgpu' | 'webgl2';

export type UpscalingMode = 'off' | 'fsr1' | 'fsr2-temporal';

export type UpscalingQuality =
  | 'native'
  | 'quality'
  | 'balanced'
  | 'performance'
  | 'ultra-performance';

export const UPSCALING_QUALITY_META: Record<
  UpscalingQuality,
  { label: string; shortLabel: string; scale: number; description: string }
> = {
  native: {
    label: 'Native (100%)',
    shortLabel: 'Native',
    scale: 1.0,
    description: '1.0× full native rendering resolution with edge sharpening',
  },
  quality: {
    label: 'Quality (67%)',
    shortLabel: 'Quality',
    scale: 0.67,
    description: '1.5× upscale factor · ~45% pixel shading load',
  },
  balanced: {
    label: 'Balanced (59%)',
    shortLabel: 'Balanced',
    scale: 0.59,
    description: '1.7× upscale factor · crisp detail & strong frame pacing',
  },
  performance: {
    label: 'Performance (50%)',
    shortLabel: 'Perf',
    scale: 0.5,
    description: '2.0× upscale factor · quarter-area shading for high refresh rates',
  },
  'ultra-performance': {
    label: 'Ultra Performance (33%)',
    shortLabel: 'Ultra',
    scale: 0.33,
    description: '3.0× upscale factor · maximum throughput for constrained GPUs',
  },
};

export type FrameGenerationMode = 1 | 2 | 3; // 1 = Off, 2 = 2x, 3 = 3x
export type TargetFps = 30 | 60 | 90 | 120;

export interface PostFxSettings {
  bloom: boolean;
  bloomIntensity: number; // 0..1.5
  chromaticAberration: number; // 0..1
  distortion: number; // 0..1
  motionBlur: number; // 0..1
  blurStrength: number; // 0..1
  gpuParticles: boolean;
  particleBudget: number; // 256..4096
}

export interface GraphicsSettings {
  apiPreference: GraphicsApiPreference;
  upscalingMode: UpscalingMode;
  upscalingQuality: UpscalingQuality;
  sharpness: number; // 0..1 (RCAS intensity)
  dynamicResolution: boolean;
  manualResolutionScale: number; // 0.33..1.0 override when quality preset changed or manual slider moved
  compareSplitEnabled: boolean;
  compareSplitPosition: number; // 0..1
  frameGeneration: FrameGenerationMode;
  targetFps: TargetFps;
  gpuBatching: boolean;
  postFx: PostFxSettings;
  showPerformanceOverlay: boolean;
}

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  apiPreference: 'auto',
  upscalingMode: 'fsr1',
  upscalingQuality: 'quality',
  sharpness: 0.55,
  dynamicResolution: true,
  manualResolutionScale: 0.67,
  compareSplitEnabled: false,
  compareSplitPosition: 0.5,
  frameGeneration: 1,
  targetFps: 60,
  gpuBatching: true,
  postFx: {
    bloom: true,
    bloomIntensity: 0.45,
    chromaticAberration: 0.12,
    distortion: 0.08,
    motionBlur: 0.15,
    blurStrength: 0.0,
    gpuParticles: true,
    particleBudget: 1536,
  },
  showPerformanceOverlay: false,
};

export interface AudioReactiveFeatures {
  bass: number; // 0..1
  mid: number; // 0..1
  treble: number; // 0..1
  energy: number; // 0..1
  spectralFlux: number; // 0..1
  beatImpulse: number; // 0..1 decaying beat punch
  isBeat: boolean;
  cpuWorkerMs: number;
}

export interface BatchStats {
  totalDrawCalls: number;
  batchedDrawCalls: number;
  renderedInstances: number;
  batchEfficiencyPct: number;
  cpuSubmitMs: number;
}

export interface GraphicsPerformanceStats {
  activeApi: ActiveGraphicsApi;
  requestedApi: GraphicsApiPreference;
  webgpuSupported: boolean;
  adapterDescription: string;
  backendHint: string;
  fallbackReason: string | null;
  simFps: number;
  avgFps: number;
  effectiveOutputFps: number;
  frameTimeMs: number;
  cpuTimeMs: number;
  isCpuTimeMeasured: boolean;
  gpuTimeMs: number | null;
  estimatedGpuTimeMs: number;
  isGpuTimeMeasured: boolean;
  internalWidth: number;
  internalHeight: number;
  internalScalePct: number;
  outputWidth: number;
  outputHeight: number;
  drawCalls: number;
  batchedDrawCalls: number;
  renderedInstances: number;
  batchEfficiencyPct: number;
  particleCount: number;
  generatedFrameCount: number;
  simFrameCount: number;
  frameGenMultiplier: FrameGenerationMode;
  audioBands: AudioReactiveFeatures;
  upscalingLabel: string;
}

export function getQualityScaleForSettings(settings: GraphicsSettings): number {
  if (settings.upscalingMode === 'off') {
    return 1.0;
  }
  return Math.max(0.33, Math.min(1.0, settings.manualResolutionScale));
}

export function computeScaledDimensions(
  outputWidth: number,
  outputHeight: number,
  scale: number
): { width: number; height: number } {
  const clampedScale = Math.max(0.33, Math.min(1.0, scale));
  // Ensure even dimensions >= 160x120 for clean bilinear/EASU texel math and video encoder stability
  const width = Math.max(160, Math.round((outputWidth * clampedScale) / 2) * 2);
  const height = Math.max(120, Math.round((outputHeight * clampedScale) / 2) * 2);
  return { width, height };
}
