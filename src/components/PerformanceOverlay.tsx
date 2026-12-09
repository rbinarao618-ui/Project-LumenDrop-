import { X } from 'lucide-react';
import type { GraphicsPerformanceStats } from '../types/graphics';

interface PerformanceOverlayProps {
  visible: boolean;
  stats: GraphicsPerformanceStats | null;
  onClose: () => void;
}

export function PerformanceOverlay({
  visible,
  stats,
  onClose,
}: PerformanceOverlayProps) {
  if (!visible || !stats) return null;

  const gpuTimeLabel =
    stats.isGpuTimeMeasured && stats.gpuTimeMs !== null
      ? `${stats.gpuTimeMs.toFixed(2)} ms (Meas.)`
      : `${stats.estimatedGpuTimeMs.toFixed(2)} ms (Est.)`;

  return (
    <aside
      aria-label="GPU performance monitor"
      className="fixed top-20 left-3 sm:left-4 z-25 w-[272px] rounded-xl bg-zinc-950/85 backdrop-blur-xl border border-white/12 shadow-xl px-3.5 py-2.5 text-[11px] pointer-events-auto"
    >
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
        <div className="font-medium text-zinc-100 truncate">
          {stats.backendHint} · {stats.upscalingLabel}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Hide performance monitor"
          className="min-h-[24px] min-w-[24px] flex items-center justify-center rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-2 font-mono tabular-nums">
        <span className="text-zinc-400">Output / Sim</span>
        <span className="text-right text-amber-300 font-semibold">
          {stats.effectiveOutputFps} / {stats.simFps} fps
        </span>

        <span className="text-zinc-400">Avg / Frame</span>
        <span className="text-right text-zinc-100">
          {stats.avgFps} fps · {stats.frameTimeMs.toFixed(1)} ms
        </span>

        <span className="text-zinc-400">CPU Time</span>
        <span className="text-right text-zinc-100">
          {stats.cpuTimeMs.toFixed(2)} ms (Meas.)
        </span>

        <span className="text-zinc-400">GPU Time</span>
        <span className="text-right text-zinc-100">{gpuTimeLabel}</span>

        <span className="text-zinc-400">Internal Res</span>
        <span className="text-right text-zinc-100">
          {stats.internalWidth}×{stats.internalHeight} ({stats.internalScalePct}%)
        </span>

        <span className="text-zinc-400">Draw Calls</span>
        <span className="text-right text-zinc-100">
          {stats.batchedDrawCalls} / {stats.drawCalls} ({stats.batchEfficiencyPct.toFixed(0)}%)
        </span>

        <span className="text-zinc-400">Particles / Inst</span>
        <span className="text-right text-zinc-100">
          {stats.particleCount} / {stats.renderedInstances}
        </span>

        <span className="text-zinc-400">Gen Frames</span>
        <span className="text-right text-zinc-100">
          {stats.generatedFrameCount} ({stats.frameGenMultiplier}×)
        </span>
      </div>
    </aside>
  );
}
