import { Cpu, Gauge, RotateCcw, SplitSquareHorizontal, X } from 'lucide-react';
import {
  DEFAULT_GRAPHICS_SETTINGS,
  UPSCALING_QUALITY_META,
  type FrameGenerationMode,
  type GraphicsApiPreference,
  type GraphicsPerformanceStats,
  type GraphicsSettings,
  type TargetFps,
  type UpscalingMode,
  type UpscalingQuality,
} from '../types/graphics';

interface GraphicsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  settings: GraphicsSettings;
  onChangeSettings: (next: GraphicsSettings) => void;
  stats: GraphicsPerformanceStats | null;
}

const API_OPTIONS: Array<{ id: GraphicsApiPreference; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'webgpu', label: 'WebGPU' },
  { id: 'webgl2', label: 'WebGL2' },
];

const UPSCALING_OPTIONS: Array<{ id: UpscalingMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'fsr1', label: 'FSR-Style' },
  { id: 'fsr2-temporal', label: 'Temporal' },
];

const QUALITY_ORDER: UpscalingQuality[] = [
  'native',
  'quality',
  'balanced',
  'performance',
  'ultra-performance',
];

const FRAME_GEN_OPTIONS: Array<{ id: FrameGenerationMode; label: string }> = [
  { id: 1, label: 'Off' },
  { id: 2, label: '2×' },
  { id: 3, label: '3×' },
];

const TARGET_FPS_OPTIONS: TargetFps[] = [30, 60, 90, 120];

export function GraphicsDrawer({
  isOpen,
  onClose,
  settings,
  onChangeSettings,
  stats,
}: GraphicsDrawerProps) {
  if (!isOpen) return null;

  const update = (patch: Partial<GraphicsSettings>) => {
    onChangeSettings({ ...settings, ...patch });
  };

  const updatePostFx = (patch: Partial<GraphicsSettings['postFx']>) => {
    onChangeSettings({
      ...settings,
      postFx: { ...settings.postFx, ...patch },
    });
  };

  const handleSelectQuality = (quality: UpscalingQuality) => {
    const scale = UPSCALING_QUALITY_META[quality].scale;
    update({
      upscalingQuality: quality,
      manualResolutionScale: scale,
    });
  };

  const gpuTimeDisplay = stats
    ? stats.isGpuTimeMeasured && stats.gpuTimeMs !== null
      ? `${stats.gpuTimeMs.toFixed(2)} ms (Measured)`
      : `${stats.estimatedGpuTimeMs.toFixed(2)} ms (Est.)`
    : 'Measuring...';

  return (
    <div
      role="dialog"
      aria-label="Graphics Enhancement Engine"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+10rem)] sm:left-auto sm:right-4 sm:bottom-28 z-40 sm:w-[460px] rounded-2xl bg-zinc-950/94 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-14.5rem)] sm:max-h-[76dvh]"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Cpu className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-zinc-100 whitespace-nowrap">
            Graphics Enhancement
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              update({ showPerformanceOverlay: !settings.showPerformanceOverlay })
            }
            aria-pressed={settings.showPerformanceOverlay}
            title="Toggle live HUD telemetry overlay"
            className={`min-h-[34px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              settings.showPerformanceOverlay
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300'
            }`}
          >
            <Gauge className="w-3.5 h-3.5 shrink-0" />
            <span>HUD</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeSettings(DEFAULT_GRAPHICS_SETTINGS)}
            title="Reset graphics settings to default"
            aria-label="Reset graphics settings"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close graphics panel"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Settings Body */}
      <div className="p-4 flex flex-col gap-4 overflow-y-auto studio-scroll">
        {/* Graphics API & Active Backend Status */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-100">Graphics API</span>
            <span className="font-mono text-[11px] text-zinc-400 truncate max-w-[230px]">
              {stats ? `${stats.backendHint} · ${stats.adapterDescription}` : 'Initializing'}
            </span>
          </div>

          <div
            role="group"
            aria-label="Select graphics backend API"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
          >
            {API_OPTIONS.map((opt) => {
              const active = settings.apiPreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ apiPreference: opt.id })}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    active
                      ? 'bg-amber-400 text-zinc-950 font-semibold shadow-sm'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {stats?.fallbackReason && (
            <p className="text-[11px] text-amber-300/90">
              Fallback active: {stats.fallbackReason}
            </p>
          )}
          <p className="text-[11px] text-zinc-500">
            Standard browser JS accesses WebGPU (which uses Vulkan/Metal/DX12 drivers) or WebGL2; direct native Vulkan C API calls are not exposed in browsers.
          </p>
        </section>

        {/* FSR-Style Upscaling */}
        <section className="flex flex-col gap-2.5 pt-3 border-t border-white/10">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-100">
              Spatial & Temporal Upscaling
            </span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              {stats
                ? `${stats.internalWidth}×${stats.internalHeight} (${stats.internalScalePct}%)`
                : `${Math.round(settings.manualResolutionScale * 100)}%`}
            </span>
          </div>

          <div
            role="group"
            aria-label="Upscaling algorithm"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
          >
            {UPSCALING_OPTIONS.map((opt) => {
              const active = settings.upscalingMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ upscalingMode: opt.id })}
                  className={`min-h-[36px] px-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 font-semibold shadow-sm'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Quality Mode */}
          <div
            role="group"
            aria-label="Upscaling quality preset"
            className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
          >
            {QUALITY_ORDER.map((q) => {
              const active = settings.upscalingQuality === q;
              return (
                <button
                  key={q}
                  type="button"
                  disabled={settings.upscalingMode === 'off'}
                  onClick={() => handleSelectQuality(q)}
                  title={UPSCALING_QUALITY_META[q].description}
                  className={`min-h-[34px] px-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    active && settings.upscalingMode !== 'off'
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                  }`}
                >
                  {UPSCALING_QUALITY_META[q].shortLabel}
                </button>
              );
            })}
          </div>

          {/* Manual Resolution Scale Slider */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-300">Internal Render Scale</span>
              <span className="font-mono text-zinc-300 tabular-nums">
                {Math.round(settings.manualResolutionScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={33}
              max={100}
              step={1}
              disabled={settings.upscalingMode === 'off'}
              value={Math.round(settings.manualResolutionScale * 100)}
              onChange={(e) =>
                update({ manualResolutionScale: Number(e.target.value) / 100 })
              }
              aria-label="Manual internal resolution scale percentage"
              className="studio-range w-full h-1 rounded-full bg-white/15 disabled:opacity-40"
            />
          </div>

          {/* Sharpness (RCAS) Slider */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-300">RCAS Edge Sharpness</span>
              <span className="font-mono text-zinc-300 tabular-nums">
                {Math.round(settings.sharpness * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              disabled={settings.upscalingMode === 'off'}
              value={Math.round(settings.sharpness * 100)}
              onChange={(e) => update({ sharpness: Number(e.target.value) / 100 })}
              aria-label="RCAS sharpening intensity"
              className="studio-range w-full h-1 rounded-full bg-white/15 disabled:opacity-40"
            />
          </div>

          {/* Dynamic Resolution + Before/After Split Comparison */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              role="switch"
              aria-checked={settings.dynamicResolution}
              onClick={() => update({ dynamicResolution: !settings.dynamicResolution })}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-medium border flex items-center justify-between transition-colors cursor-pointer ${
                settings.dynamicResolution
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <span className="whitespace-nowrap">Dynamic Res</span>
              <span className="font-mono text-[11px]">
                {settings.dynamicResolution ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={settings.compareSplitEnabled}
              onClick={() =>
                update({ compareSplitEnabled: !settings.compareSplitEnabled })
              }
              className={`min-h-[38px] px-3 rounded-xl text-xs font-medium border flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                settings.compareSplitEnabled
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <SplitSquareHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Compare</span>
              </span>
              <span className="font-mono text-[11px]">
                {settings.compareSplitEnabled ? 'Split' : 'Off'}
              </span>
            </button>
          </div>

          {settings.compareSplitEnabled && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Left: Raw Internal</span>
                <span className="font-mono tabular-nums">
                  {Math.round(settings.compareSplitPosition * 100)}%
                </span>
                <span>Right: Enhanced</span>
              </div>
              <input
                type="range"
                min={5}
                max={95}
                step={1}
                value={Math.round(settings.compareSplitPosition * 100)}
                onChange={(e) =>
                  update({ compareSplitPosition: Number(e.target.value) / 100 })
                }
                aria-label="Before and after split divider position"
                className="studio-range w-full h-1 rounded-full bg-white/15"
              />
            </div>
          )}
        </section>

        {/* Frame Generation & Target Pacing */}
        <section className="flex flex-col gap-2.5 pt-3 border-t border-white/10">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-100">
              Optical-Flow Frame Generation
            </span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              {stats
                ? `${stats.simFps} sim / ${stats.effectiveOutputFps} out fps`
                : 'Active'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div
              role="group"
              aria-label="Frame generation multiplier"
              className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
            >
              {FRAME_GEN_OPTIONS.map((opt) => {
                const active = settings.frameGeneration === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update({ frameGeneration: opt.id })}
                    className={`min-h-[34px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-400 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Target frame rate"
              className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
            >
              {TARGET_FPS_OPTIONS.map((fps) => {
                const active = settings.targetFps === fps;
                return (
                  <button
                    key={fps}
                    type="button"
                    onClick={() => update({ targetFps: fps })}
                    className={`min-h-[34px] rounded-lg text-[11px] font-mono tabular-nums whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-zinc-100 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                    }`}
                  >
                    {fps}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* GPU Batching & Compute Post-FX */}
        <section className="flex flex-col gap-2.5 pt-3 border-t border-white/10">
          <span className="text-xs font-semibold text-zinc-100">
            GPU Batching, Compute Particles & Post-FX
          </span>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={settings.gpuBatching}
              onClick={() => update({ gpuBatching: !settings.gpuBatching })}
              className={`min-h-[36px] px-2.5 rounded-xl text-xs font-medium border flex items-center justify-between transition-colors cursor-pointer ${
                settings.gpuBatching
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-300'
              }`}
            >
              <span>Batching</span>
              <span className="font-mono text-[10px]">
                {settings.gpuBatching ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={settings.postFx.gpuParticles}
              onClick={() =>
                updatePostFx({ gpuParticles: !settings.postFx.gpuParticles })
              }
              className={`min-h-[36px] px-2.5 rounded-xl text-xs font-medium border flex items-center justify-between transition-colors cursor-pointer ${
                settings.postFx.gpuParticles
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-300'
              }`}
            >
              <span>Particles</span>
              <span className="font-mono text-[10px]">
                {settings.postFx.gpuParticles ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={settings.postFx.bloom}
              onClick={() => updatePostFx({ bloom: !settings.postFx.bloom })}
              className={`min-h-[36px] px-2.5 rounded-xl text-xs font-medium border flex items-center justify-between transition-colors cursor-pointer ${
                settings.postFx.bloom
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-300'
              }`}
            >
              <span>Bloom</span>
              <span className="font-mono text-[10px]">
                {settings.postFx.bloom ? 'On' : 'Off'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span>Bloom Glow</span>
                <span className="font-mono tabular-nums">
                  {Math.round(settings.postFx.bloomIntensity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={150}
                step={2}
                disabled={!settings.postFx.bloom}
                value={Math.round(settings.postFx.bloomIntensity * 100)}
                onChange={(e) =>
                  updatePostFx({ bloomIntensity: Number(e.target.value) / 100 })
                }
                aria-label="Bloom intensity"
                className="studio-range w-full h-1 rounded-full bg-white/15 disabled:opacity-40"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span>Chromatic Aberration</span>
                <span className="font-mono tabular-nums">
                  {Math.round(settings.postFx.chromaticAberration * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={2}
                value={Math.round(settings.postFx.chromaticAberration * 100)}
                onChange={(e) =>
                  updatePostFx({
                    chromaticAberration: Number(e.target.value) / 100,
                  })
                }
                aria-label="Chromatic aberration"
                className="studio-range w-full h-1 rounded-full bg-white/15"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span>Audio Distortion</span>
                <span className="font-mono tabular-nums">
                  {Math.round(settings.postFx.distortion * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={2}
                value={Math.round(settings.postFx.distortion * 100)}
                onChange={(e) =>
                  updatePostFx({ distortion: Number(e.target.value) / 100 })
                }
                aria-label="Radial distortion"
                className="studio-range w-full h-1 rounded-full bg-white/15"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span>Motion Blur</span>
                <span className="font-mono tabular-nums">
                  {Math.round(settings.postFx.motionBlur * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={2}
                value={Math.round(settings.postFx.motionBlur * 100)}
                onChange={(e) =>
                  updatePostFx({ motionBlur: Number(e.target.value) / 100 })
                }
                aria-label="Motion blur"
                className="studio-range w-full h-1 rounded-full bg-white/15"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span>GPU Soft Blur</span>
                <span className="font-mono tabular-nums">
                  {Math.round(settings.postFx.blurStrength * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={2}
                value={Math.round(settings.postFx.blurStrength * 100)}
                onChange={(e) =>
                  updatePostFx({ blurStrength: Number(e.target.value) / 100 })
                }
                aria-label="Gaussian blur strength"
                className="studio-range w-full h-1 rounded-full bg-white/15"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span>Particle Count</span>
                <span className="font-mono tabular-nums">
                  {settings.postFx.particleBudget}
                </span>
              </div>
              <input
                type="range"
                min={256}
                max={4096}
                step={256}
                disabled={!settings.postFx.gpuParticles}
                value={settings.postFx.particleBudget}
                onChange={(e) =>
                  updatePostFx({ particleBudget: Number(e.target.value) })
                }
                aria-label="GPU particle count"
                className="studio-range w-full h-1 rounded-full bg-white/15 disabled:opacity-40"
              />
            </div>
          </div>
        </section>

        {/* Live Telemetry Summary Table */}
        <section className="pt-3 border-t border-white/10">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-zinc-100">
              Live Engine Telemetry
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {stats?.upscalingLabel ?? 'FSR1'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px] border-t border-white/8 pt-2">
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">Sim / Out FPS</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {stats ? `${stats.simFps} / ${stats.effectiveOutputFps}` : '--'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">Frame / Avg</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {stats ? `${stats.frameTimeMs.toFixed(1)} ms · ${stats.avgFps}` : '--'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">CPU Submit</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {stats ? `${stats.cpuTimeMs.toFixed(2)} ms (Meas.)` : '--'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">GPU Time</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {gpuTimeDisplay}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">Draw Calls</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {stats ? `${stats.batchedDrawCalls} / ${stats.drawCalls}` : '--'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">Batch Eff.</span>
              <span className="font-mono tabular-nums text-amber-300">
                {stats ? `${stats.batchEfficiencyPct.toFixed(1)}%` : '--'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">Instances</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {stats ? `${stats.renderedInstances}` : '--'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">Gen Frames</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {stats ? `${stats.generatedFrameCount}` : '--'}
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
