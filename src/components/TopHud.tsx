import { ExternalLink, Eye, EyeOff, Maximize2, Minimize2 } from 'lucide-react';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';
import type {
  ExportFps,
  RecordingMode,
  ResolutionPreset,
  TrackMetadata,
} from '../types/visualizer';
import { formatRecordingTimer } from '../utils/mediaFormats';

interface TopHudProps {
  track: TrackMetadata | null;
  resolution: ResolutionPreset;
  exportFps: ExportFps;
  recordingMode: RecordingMode;
  isFinalizing: boolean;
  elapsedSeconds: number;
  uiHidden: boolean;
  onToggleHideUi: () => void;
  fullscreenSupported: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  nativeLinkHref: string;
}

export function TopHud({
  track,
  resolution,
  exportFps,
  recordingMode,
  isFinalizing,
  elapsedSeconds,
  uiHidden,
  onToggleHideUi,
  fullscreenSupported,
  isFullscreen,
  onToggleFullscreen,
  nativeLinkHref,
}: TopHudProps) {
  const isRecording = recordingMode !== 'idle';

  if (uiHidden) {
    return (
      <div className="fixed top-[max(0.75rem,env(safe-area-inset-top))] right-[max(0.75rem,env(safe-area-inset-right))] z-30 flex items-center gap-2 pointer-events-auto">
        {isRecording && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-950/80 backdrop-blur-md border border-red-500/40 text-red-100 text-xs font-mono tabular-nums shadow-lg"
          >
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
            <span>{isFinalizing ? 'SAVING' : 'REC'}</span>
            <span>{formatRecordingTimer(elapsedSeconds)}</span>
          </div>
        )}
        {fullscreenSupported && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
            className="min-h-[44px] min-w-[44px] px-3 py-2 flex items-center justify-center rounded-xl bg-zinc-950/60 hover:bg-zinc-900/85 text-zinc-200 border border-white/15 backdrop-blur-md transition-colors shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4 shrink-0" />
            ) : (
              <Maximize2 className="w-4 h-4 shrink-0" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onToggleHideUi}
          aria-label="Show controls"
          className="min-h-[44px] min-w-[44px] px-3.5 py-2 flex items-center gap-2 rounded-xl bg-zinc-950/60 hover:bg-zinc-900/85 text-zinc-200 border border-white/15 backdrop-blur-md transition-colors shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Eye className="w-4 h-4 shrink-0" />
          <span className="text-xs font-medium whitespace-nowrap hidden sm:inline">Show UI</span>
        </button>
      </div>
    );
  }

  return (
    <header className="fixed top-0 left-0 right-0 z-20 pt-[max(0.75rem,env(safe-area-inset-top))] px-[max(0.75rem,env(safe-area-inset-left))] sm:p-4 pointer-events-none">
      <div className="mx-auto max-w-7xl flex items-center justify-between gap-3 px-3.5 py-1.5 rounded-2xl bg-zinc-950/65 backdrop-blur-xl border border-white/10 shadow-xl pointer-events-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="font-display text-base sm:text-lg font-semibold tracking-tight text-zinc-50 whitespace-nowrap shrink-0">
            LumenDrop
          </h1>
          {track ? (
            <>
              <span className="text-zinc-600 text-xs select-none" aria-hidden="true">
                ·
              </span>
              <span
                className="text-xs sm:text-sm text-zinc-300 truncate max-w-[140px] sm:max-w-[280px] md:max-w-[400px]"
                title={track.name}
              >
                {track.name}
              </span>
            </>
          ) : (
            <>
              <span className="text-zinc-600 text-xs select-none hidden sm:inline" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-zinc-400 whitespace-nowrap hidden sm:inline tabular-nums">
                {resolution.width}×{resolution.height} · {exportFps}fps
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <OfflineIndicator />

          {isRecording && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-red-950/85 border border-red-500/40 text-red-100 text-xs font-mono tabular-nums whitespace-nowrap"
            >
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
              <span className="font-semibold">
                {isFinalizing
                  ? 'SAVING'
                  : recordingMode === 'auto-full'
                  ? 'AUTO REC'
                  : 'REC'}
              </span>
              <span>{formatRecordingTimer(elapsedSeconds)}</span>
            </div>
          )}

          <PWAInstallButton />

          <a
            href={nativeLinkHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Native aspect ratio in an individual tab"
            title="Open Native Screen Aspect Ratio as an individual link"
            className="min-h-[44px] min-w-[44px] px-3 py-2 flex items-center justify-center gap-2 rounded-xl text-zinc-300 hover:text-zinc-50 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span className="text-xs font-medium hidden md:inline">Native Link</span>
          </a>

          {fullscreenSupported && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
              className="min-h-[44px] min-w-[44px] px-3 py-2 flex items-center justify-center gap-2 rounded-xl text-zinc-300 hover:text-zinc-50 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4 shrink-0" />
              ) : (
                <Maximize2 className="w-4 h-4 shrink-0" />
              )}
              <span className="text-xs font-medium hidden md:inline">
                {isFullscreen ? 'Exit' : 'Fullscreen'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleHideUi}
            aria-label="Hide controls"
            title="Hide UI (H)"
            className="min-h-[44px] min-w-[44px] px-3 py-2 flex items-center justify-center gap-2 rounded-xl text-zinc-300 hover:text-zinc-50 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <EyeOff className="w-4 h-4 shrink-0" />
            <span className="text-xs font-medium hidden sm:inline">Hide UI</span>
          </button>
        </div>
      </div>
    </header>
  );
}
