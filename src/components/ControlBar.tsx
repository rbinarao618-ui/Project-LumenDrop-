import { useRef, type ChangeEvent } from 'react';
import {
  Captions,
  Cast,
  Circle,
  Clapperboard,
  Cpu,
  FolderOpen,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Stamp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AudioEngineControls } from '../hooks/useAudioEngine';
import type { VideoExporterControls } from '../hooks/useVideoExporter';
import {
  RESOLUTION_PRESETS,
  type ExportFps,
  type PresetEntry,
  type ResolutionId,
  type ResolutionPreset,
} from '../types/visualizer';
import { formatTime } from '../utils/mediaFormats';
import { PresetSelector } from './PresetSelector';

interface ControlBarProps {
  audioEngine: AudioEngineControls;
  videoExporter: VideoExporterControls;
  presets: PresetEntry[];
  currentPresetIndex: number;
  onSelectPresetIndex: (index: number) => void;
  onPrevPreset: () => void;
  onNextPreset: () => void;
  autoCycle: boolean;
  onToggleAutoCycle: () => void;
  resolutionId: ResolutionId;
  fullscreenResolution: ResolutionPreset;
  onChangeResolution: (id: ResolutionId) => void;
  exportFps: ExportFps;
  onChangeExportFps: (fps: ExportFps) => void;
  uiHidden: boolean;
  lyricsOpen: boolean;
  lyricsActive: boolean;
  onToggleLyrics: () => void;
  stampOpen: boolean;
  stampActive: boolean;
  onToggleStamp: () => void;
  settingsOpen: boolean;
  shaderFpsActive: boolean;
  onToggleSettings: () => void;
  graphicsOpen: boolean;
  graphicsActive: boolean;
  onToggleGraphics: () => void;
  castOpen: boolean;
  tvStreaming: boolean;
  tvConnected: boolean;
  onToggleCast: () => void;
}

const RESOLUTION_ORDER: ResolutionId[] = ['720p', '1080p', 'vertical', 'fullscreen'];
const FPS_OPTIONS: ExportFps[] = [30, 60];

export function ControlBar({
  audioEngine,
  videoExporter,
  presets,
  currentPresetIndex,
  onSelectPresetIndex,
  onPrevPreset,
  onNextPreset,
  autoCycle,
  onToggleAutoCycle,
  resolutionId,
  fullscreenResolution,
  onChangeResolution,
  exportFps,
  onChangeExportFps,
  uiHidden,
  lyricsOpen,
  lyricsActive,
  onToggleLyrics,
  stampOpen,
  stampActive,
  onToggleStamp,
  settingsOpen,
  shaderFpsActive,
  onToggleSettings,
  graphicsOpen,
  graphicsActive,
  onToggleGraphics,
  castOpen,
  tvStreaming,
  tvConnected,
  onToggleCast,
}: ControlBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (uiHidden) {
    return null;
  }

  const { track, isPlaying, currentTime, duration, isMuted, volume } = audioEngine;
  const { recordingMode, isRecording, isFinalizing } = videoExporter;

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void audioEngine.loadFile(file);
    }
    event.target.value = '';
  };

  return (
    <footer className="fixed bottom-0 left-0 right-0 z-20 px-2.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:p-4 pointer-events-none">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm,audio/*"
        onChange={handleFileChange}
        className="hidden"
        aria-hidden="true"
      />

      <div className="mx-auto max-w-7xl rounded-2xl bg-zinc-950/75 backdrop-blur-xl border border-white/12 shadow-2xl p-2.5 sm:p-3.5 flex flex-col gap-2.5 pointer-events-auto">
        {/* Row 1: Audio Source, Timeline Scrubber & Monitor Volume */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Load local audio file (.mp3, .wav, .ogg, .m4a)"
            className="min-h-[44px] px-3 flex items-center gap-2 rounded-xl bg-white/8 hover:bg-white/14 text-zinc-100 border border-white/10 transition-colors shrink-0 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-medium">{track ? 'Track' : 'Load Audio'}</span>
          </button>

          <span className="font-mono text-[11px] sm:text-xs text-zinc-300 tabular-nums w-9 sm:w-10 text-right shrink-0">
            {formatTime(currentTime)}
          </span>

          <div className="relative flex-1 flex items-center min-h-[44px]">
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={duration > 0 ? currentTime : 0}
              disabled={!track || duration <= 0 || recordingMode === 'auto-full'}
              onChange={(e) => audioEngine.seek(Number(e.target.value))}
              aria-label="Seek audio position"
              style={{
                background: `linear-gradient(to right, #f59e0b ${progressPercent}%, rgba(255,255,255,0.14) ${progressPercent}%)`,
              }}
              className="studio-range w-full h-1 rounded-full disabled:opacity-45 disabled:cursor-not-allowed"
            />
          </div>

          <span className="font-mono text-[11px] sm:text-xs text-zinc-400 tabular-nums w-9 sm:w-10 shrink-0">
            {formatTime(duration)}
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={audioEngine.toggleMute}
              aria-label={isMuted ? 'Unmute speaker output' : 'Mute speaker output'}
              title={isMuted ? 'Unmute speaker output' : 'Mute speaker output (recording stays full volume)'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-300 hover:text-zinc-50 hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-zinc-400" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => audioEngine.setVolume(Number(e.target.value))}
              aria-label="Monitor volume"
              style={{
                background: `linear-gradient(to right, #e4e4e7 ${(isMuted ? 0 : volume) * 100}%, rgba(255,255,255,0.14) ${(isMuted ? 0 : volume) * 100}%)`,
              }}
              className="studio-range hidden md:block w-20 h-1 rounded-full"
            />
          </div>
        </div>

        {/* Row 2: Transport, Preset Browser, Resolution & Video Export */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          {/* Playback + Presets */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (!track) {
                  fileInputRef.current?.click();
                } else {
                  void audioEngine.togglePlay();
                }
              }}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.97] text-zinc-950 font-semibold transition-all shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <PresetSelector
              presets={presets}
              currentIndex={currentPresetIndex}
              onSelectIndex={onSelectPresetIndex}
              onPrev={onPrevPreset}
              onNext={onNextPreset}
              autoCycle={autoCycle}
              onToggleAutoCycle={onToggleAutoCycle}
            />
          </div>

          {/* Stamp, Lyrics, Resolution Selector & Export Buttons */}
          <div className="flex items-center justify-between lg:justify-end gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onToggleStamp}
                aria-expanded={stampOpen}
                title="Title Stamp (T to stamp)"
                className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 flex items-center justify-center gap-1.5 rounded-xl border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  stampOpen || stampActive
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300 hover:text-zinc-50'
                }`}
              >
                <Stamp className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium hidden sm:inline">Stamp</span>
              </button>

              <button
                type="button"
                onClick={onToggleLyrics}
                aria-expanded={lyricsOpen}
                title="On-canvas lyrics (L)"
                className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 flex items-center justify-center gap-1.5 rounded-xl border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  lyricsOpen || lyricsActive
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300 hover:text-zinc-50'
                }`}
              >
                <Captions className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium hidden sm:inline">Lyrics</span>
              </button>

              <button
                type="button"
                onClick={onToggleSettings}
                aria-expanded={settingsOpen}
                title="Visualizer settings & shader FPS counter"
                className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 flex items-center justify-center gap-1.5 rounded-xl border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  settingsOpen || shaderFpsActive
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300 hover:text-zinc-50'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium hidden sm:inline">Settings</span>
              </button>

              <button
                type="button"
                onClick={onToggleGraphics}
                aria-expanded={graphicsOpen}
                aria-label="Graphics Enhancement"
                title="Graphics Enhancement (WebGPU/WebGL2, FSR-Style Upscaling, Frame Gen, GPU Batching)"
                className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 flex items-center justify-center gap-1.5 rounded-xl border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  graphicsOpen || graphicsActive
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300 hover:text-zinc-50'
                }`}
              >
                <Cpu className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium hidden sm:inline">Graphics</span>
              </button>

              <button
                type="button"
                onClick={onToggleCast}
                aria-expanded={castOpen}
                aria-label="Cast to TV (PeerJS)"
                title="Cast to TV (PeerJS)"
                className={`relative min-h-[44px] min-w-[44px] px-2.5 sm:px-3 flex items-center justify-center gap-1.5 rounded-xl border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  tvConnected
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : castOpen || tvStreaming
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300 hover:text-zinc-50'
                }`}
              >
                <Cast className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium hidden sm:inline">Cast</span>
                {tvStreaming && (
                  <span
                    className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                      tvConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                    }`}
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>

            <div
              role="group"
              aria-label="Export resolution"
              className="flex items-center p-1 rounded-xl bg-white/5 border border-white/10 shrink-0"
            >
              {RESOLUTION_ORDER.map((id) => {
                const preset = id === 'fullscreen' ? fullscreenResolution : RESOLUTION_PRESETS[id];
                const active = resolutionId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    disabled={isRecording}
                    onClick={() => onChangeResolution(id)}
                    title={preset.label}
                    className={`min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                      active
                        ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                        : 'text-zinc-300 hover:text-zinc-50'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Export frame rate"
              className="flex items-center p-1 rounded-xl bg-white/5 border border-white/10 shrink-0"
            >
              {FPS_OPTIONS.map((fpsOption) => {
                const active = exportFps === fpsOption;
                return (
                  <button
                    key={fpsOption}
                    type="button"
                    disabled={isRecording}
                    onClick={() => onChangeExportFps(fpsOption)}
                    title={`Export at ${fpsOption} FPS`}
                    className={`min-h-[36px] px-2 sm:px-2.5 rounded-lg text-xs font-medium tabular-nums whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                      active
                        ? 'bg-amber-400 text-zinc-950 shadow-sm'
                        : 'text-zinc-300 hover:text-zinc-50'
                    }`}
                  >
                    {fpsOption}fps
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto sm:ml-0">
              {recordingMode === 'manual' ? (
                <button
                  type="button"
                  disabled={isFinalizing}
                  onClick={videoExporter.stopRecording}
                  className="min-h-[44px] px-3.5 flex items-center gap-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>{isFinalizing ? 'Saving...' : 'Stop & Save'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isRecording}
                  onClick={() => void videoExporter.startManualRecording()}
                  title={`Record live playback (${videoExporter.detectedFormat.label})`}
                  className="min-h-[44px] px-3.5 flex items-center gap-2 rounded-xl bg-white/8 hover:bg-white/14 text-zinc-100 border border-white/12 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <Circle className="w-3.5 h-3.5 text-red-500 fill-red-500 shrink-0" />
                  <span>Record</span>
                </button>
              )}

              {recordingMode === 'auto-full' ? (
                <button
                  type="button"
                  disabled={isFinalizing}
                  onClick={videoExporter.stopRecording}
                  className="min-h-[44px] px-3.5 flex items-center gap-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>{isFinalizing ? 'Saving...' : 'Stop Export'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!track || isRecording}
                  onClick={() => void videoExporter.startAutoExportFullTrack()}
                  title={
                    track
                      ? `Seek to 0:00 and export full track (${videoExporter.detectedFormat.label})`
                      : 'Load an audio file first'
                  }
                  className="min-h-[44px] px-3.5 flex items-center gap-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <Clapperboard className="w-3.5 h-3.5 shrink-0" />
                  <span>Export Full</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
