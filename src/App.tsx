import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { ButterchurnVisualizer } from 'butterchurn';
import { AlertCircle, ExternalLink, Tv, X } from 'lucide-react';
import { CastDrawer } from './components/CastDrawer';
import { ControlBar } from './components/ControlBar';
import { EmptyStateOverlay } from './components/EmptyStateOverlay';
import { GraphicsDrawer } from './components/GraphicsDrawer';
import { LyricsDrawer } from './components/LyricsDrawer';
import { PerformanceOverlay } from './components/PerformanceOverlay';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TitleStampDrawer } from './components/TitleStampDrawer';
import { TopHud } from './components/TopHud';
import { VisualizerCanvas } from './components/VisualizerCanvas';
import { useAudioEngine } from './hooks/useAudioEngine';
import { useCustomFonts } from './hooks/useCustomFonts';
import { useFullscreen } from './hooks/useFullscreen';
import { useKeybinds } from './hooks/useKeybinds';
import { useLyrics } from './hooks/useLyrics';
import { useMediaSession } from './hooks/useMediaSession';
import { useTitleStamp } from './hooks/useTitleStamp';
import { useTvStream } from './hooks/useTvStream';
import { useVideoExporter } from './hooks/useVideoExporter';
import { useWakeLock } from './hooks/useWakeLock';
import {
  DEFAULT_GRAPHICS_SETTINGS,
  type GraphicsPerformanceStats,
  type GraphicsSettings,
} from './types/graphics';
import {
  createFullscreenResolutionPreset,
  RESOLUTION_PRESETS,
  type ExportFps,
  type PresetEntry,
  type ResolutionId,
  type ShaderFpsSettings,
} from './types/visualizer';
import {
  getCachedPresetData,
  loadFullPresetCatalog,
  loadPresetData,
  loadSortedPresets,
  prefetchPreset,
} from './utils/butterchurnLoader';
import type { GlslCompileStatus } from './utils/glslTextEffectRunner';

const GRAPHICS_STORAGE_KEY = 'lumendrop_graphics_settings_v1';

function loadInitialGraphicsSettings(): GraphicsSettings {
  if (typeof window === 'undefined') return DEFAULT_GRAPHICS_SETTINGS;
  try {
    const raw = window.localStorage.getItem(GRAPHICS_STORAGE_KEY);
    if (!raw) return DEFAULT_GRAPHICS_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
    return {
      ...DEFAULT_GRAPHICS_SETTINGS,
      ...parsed,
      postFx: {
        ...DEFAULT_GRAPHICS_SETTINGS.postFx,
        ...(parsed.postFx ?? {}),
      },
    };
  } catch {
    return DEFAULT_GRAPHICS_SETTINGS;
  }
}

function getInitialResolutionId(): ResolutionId {
  if (typeof window === 'undefined') return '1080p';
  const params = new URLSearchParams(window.location.search);
  const aspectParam = (params.get('aspect') || params.get('ratio') || '').toLowerCase();
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '');

  if (
    aspectParam === 'native' ||
    aspectParam === 'fullscreen' ||
    aspectParam === 'fill' ||
    path === '/native' ||
    path === '/fullscreen'
  ) {
    return 'fullscreen';
  }
  if (aspectParam === 'vertical' || aspectParam === '9:16') {
    return 'vertical';
  }
  if (aspectParam === '720p') {
    return '720p';
  }
  if (aspectParam === '1080p') {
    return '1080p';
  }
  return window.innerWidth < 768 ? '720p' : '1080p';
}

function getInitialUiHidden(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('ui') === 'hidden' || params.get('clean') === '1';
}

export default function App() {
  const mainRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualizerInstanceRef = useRef<ButterchurnVisualizer | null>(null);

  const [presets, setPresets] = useState<PresetEntry[]>(() => loadSortedPresets());
  const [currentPresetIndex, setCurrentPresetIndex] = useState<number>(() => {
    const initial = loadSortedPresets();
    const preferred = initial.findIndex((p) =>
      p.name.toLowerCase().includes('geiss - spiral artifact')
    );
    return preferred >= 0 ? preferred : 0;
  });
  const [resolvedPreset, setResolvedPreset] = useState<PresetEntry | null>(() => {
    const initial = loadSortedPresets();
    const preferred = initial.findIndex((p) =>
      p.name.toLowerCase().includes('geiss - spiral artifact')
    );
    return initial[preferred >= 0 ? preferred : 0] ?? null;
  });

  const [autoCycle, setAutoCycle] = useState(false);
  const [uiHidden, setUiHidden] = useState<boolean>(getInitialUiHidden);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [stampOpen, setStampOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [graphicsOpen, setGraphicsOpen] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [graphicsSettings, setGraphicsSettings] = useState<GraphicsSettings>(
    loadInitialGraphicsSettings
  );
  const [graphicsStats, setGraphicsStats] = useState<GraphicsPerformanceStats | null>(null);
  const [glslCompileStatus, setGlslCompileStatus] = useState<GlslCompileStatus | undefined>(
    undefined
  );
  const [isDragging, setIsDragging] = useState(false);
  const [resolutionId, setResolutionId] = useState<ResolutionId>(getInitialResolutionId);
  const nativeLinkHref = useMemo(() => {
    if (typeof window === 'undefined') return '?aspect=native';
    const url = new URL(window.location.href);
    url.searchParams.set('aspect', 'native');
    return url.toString();
  }, []);
  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
    dpr: number;
  }>(() =>
    typeof window !== 'undefined'
      ? {
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        }
      : { width: 1280, height: 720, dpr: 1 }
  );
  const [exportFps, setExportFps] = useState<ExportFps>(60);
  const [shaderFpsSettings, setShaderFpsSettings] = useState<ShaderFpsSettings>({
    enabled: false,
    corner: 'top-left',
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(graphicsSettings));
    } catch {
      // Ignore storage quota errors
    }
  }, [graphicsSettings]);

  const fullscreenResolution = useMemo(
    () =>
      createFullscreenResolutionPreset(
        viewportSize.width,
        viewportSize.height,
        viewportSize.dpr
      ),
    [viewportSize.width, viewportSize.height, viewportSize.dpr]
  );

  const resolution =
    resolutionId === 'fullscreen' ? fullscreenResolution : RESOLUTION_PRESETS[resolutionId];
  const selectedPresetName = presets[currentPresetIndex]?.name ?? null;

  // Load full MilkDrop preset catalog (1,754 presets) in background while preserving active preset
  const selectedPresetNameRef = useRef<string | null>(selectedPresetName);
  selectedPresetNameRef.current = selectedPresetName;

  useEffect(() => {
    let cancelled = false;
    void loadFullPresetCatalog().then((fullList) => {
      if (cancelled || fullList.length <= 100) return;
      const activeName = selectedPresetNameRef.current;
      setPresets(fullList);
      if (activeName) {
        const nextIdx = fullList.findIndex((p) => p.name === activeName);
        if (nextIdx >= 0) {
          setCurrentPresetIndex(nextIdx);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Resolve full preset data on demand and prefetch adjacent presets for zero-lag cycling
  useEffect(() => {
    if (!selectedPresetName) return;

    const total = presets.length;
    if (total > 1) {
      prefetchPreset(presets[(currentPresetIndex + 1) % total]?.name);
      prefetchPreset(presets[(currentPresetIndex - 1 + total) % total]?.name);
    }

    const cachedData = getCachedPresetData(selectedPresetName);
    if (cachedData) {
      setResolvedPreset({ name: selectedPresetName, data: cachedData });
      return;
    }

    let cancelled = false;
    void loadPresetData(selectedPresetName)
      .then((data) => {
        if (!cancelled) {
          setResolvedPreset({ name: selectedPresetName, data });
        }
      })
      .catch(() => {
        // Keep previous preset running smoothly if single preset fetch fails
      });

    return () => {
      cancelled = true;
    };
  }, [currentPresetIndex, presets, selectedPresetName]);

  const audioEngine = useAudioEngine();
  const customFonts = useCustomFonts();
  const fullscreen = useFullscreen(mainRef);
  const lyrics = useLyrics({
    track: audioEngine.track,
    duration: audioEngine.duration,
  });
  const getLyricsSyncTime = useCallback(() => {
    if (lyrics.isSamplePreview && !audioEngine.isPlaying) {
      return (performance.now() / 1000) % 16;
    }
    return audioEngine.getAccurateCurrentTime();
  }, [audioEngine, lyrics.isSamplePreview]);
  const tvStream = useTvStream(canvasRef, {
    ensureAudioStream: () => audioEngine.ensureAudioReady(),
  });

  const titleStamp = useTitleStamp({
    visualizerRef: visualizerInstanceRef,
    track: audioEngine.track,
    isPlaying: audioEngine.isPlaying,
    currentPresetName: resolvedPreset?.name ?? selectedPresetName,
  });

  const videoExporter = useVideoExporter({
    canvasRef,
    audioEngine,
    resolution,
    fps: exportFps,
  });

  const isRecordingRef = useRef(videoExporter.isRecording);
  isRecordingRef.current = videoExporter.isRecording;

  useEffect(() => {
    const syncViewportSize = () => {
      if (isRecordingRef.current) return;
      const el = mainRef.current;
      const rect = el?.getBoundingClientRect();
      const nextWidth = Math.round(rect && rect.width > 0 ? rect.width : window.innerWidth);
      const nextHeight = Math.round(rect && rect.height > 0 ? rect.height : window.innerHeight);
      const nextDpr = window.devicePixelRatio || 1;
      setViewportSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight && prev.dpr === nextDpr
          ? prev
          : { width: nextWidth, height: nextHeight, dpr: nextDpr }
      );
    };

    syncViewportSize();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && mainRef.current) {
      observer = new ResizeObserver(syncViewportSize);
      observer.observe(mainRef.current);
    }

    window.addEventListener('resize', syncViewportSize);
    window.addEventListener('orientationchange', syncViewportSize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncViewportSize);
      window.removeEventListener('orientationchange', syncViewportSize);
    };
  }, [videoExporter.isRecording]);

  // Keep phone/desktop awake during active playback, export, or live TV streaming
  useWakeLock(audioEngine.isPlaying || videoExporter.isRecording || tvStream.isStreaming);

  const handleNextPreset = useCallback(() => {
    if (presets.length === 0) return;
    setCurrentPresetIndex((prev) => (prev + 1) % presets.length);
  }, [presets.length]);

  const handlePrevPreset = useCallback(() => {
    if (presets.length === 0) return;
    setCurrentPresetIndex((prev) => (prev - 1 + presets.length) % presets.length);
  }, [presets.length]);

  useMediaSession({
    track: audioEngine.track,
    artist: titleStamp.artist,
    title: titleStamp.title,
    presetName: resolvedPreset?.name ?? selectedPresetName,
    isPlaying: audioEngine.isPlaying,
    currentTime: audioEngine.currentTime,
    duration: audioEngine.duration,
    onPlay: () => void audioEngine.play(),
    onPause: audioEngine.pause,
    onSeek: audioEngine.seek,
    onPrevPreset: handlePrevPreset,
    onNextPreset: handleNextPreset,
  });

  // 15-second preset auto-cycle timer
  useEffect(() => {
    if (!autoCycle || presets.length <= 1) return;
    const intervalId = window.setInterval(() => {
      setCurrentPresetIndex((prev) => (prev + 1) % presets.length);
    }, 15_000);
    return () => window.clearInterval(intervalId);
  }, [autoCycle, presets.length]);

  // Controller keybind modes: PC, Mobile, HaierRCRemote, Custom
  const keybinds = useKeybinds({
    handlers: {
      playPause: () => {
        if (audioEngine.track) {
          void audioEngine.togglePlay();
        }
      },
      prevPreset: handlePrevPreset,
      nextPreset: handleNextPreset,
      seekBackward: () => {
        if (!audioEngine.track) return;
        const nextPos = Math.max(0, audioEngine.getAccurateCurrentTime() - 10);
        audioEngine.seek(nextPos);
      },
      seekForward: () => {
        if (!audioEngine.track) return;
        const maxDur = audioEngine.duration > 0 ? audioEngine.duration : Number.MAX_SAFE_INTEGER;
        const nextPos = Math.min(maxDur, audioEngine.getAccurateCurrentTime() + 10);
        audioEngine.seek(nextPos);
      },
      volumeUp: () => {
        audioEngine.setVolume(Math.min(1, audioEngine.volume + 0.1));
      },
      volumeDown: () => {
        audioEngine.setVolume(Math.max(0, audioEngine.volume - 0.1));
      },
      toggleMute: audioEngine.toggleMute,
      stampTitle: titleStamp.stampBoth,
      toggleLyrics: () => {
        setStampOpen(false);
        setSettingsOpen(false);
        setCastOpen(false);
        setLyricsOpen((prev) => !prev);
      },
      toggleHideUi: () => {
        setUiHidden((prev) => !prev);
      },
      toggleFullscreen: () => {
        void fullscreen.toggleFullscreen();
      },
    },
  });

  const openIncomingFiles = useCallback(
    (incomingFiles: File[]) => {
      if (incomingFiles.length === 0) return;
      for (const file of incomingFiles) {
        if (/\.(lrc|txt)$/i.test(file.name)) {
          void lyrics.loadLocalLrcFile(file);
          setStampOpen(false);
          setSettingsOpen(false);
          setGraphicsOpen(false);
          setCastOpen(false);
          setLyricsOpen(true);
        } else {
          void audioEngine.loadFile(file);
        }
      }
    },
    [audioEngine, lyrics]
  );

  // Desktop PWA File Handling API (double-clicking audio or .lrc files in OS)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.launchQueue?.setConsumer) return;
    window.launchQueue.setConsumer((launchParams) => {
      const handles = launchParams.files;
      if (!handles || handles.length === 0) return;
      void Promise.all(handles.map((h) => h.getFile())).then((files) => {
        openIncomingFiles(files);
      });
    });
  }, [openIncomingFiles]);

  // Native Electron desktop file-open IPC bridge
  useEffect(() => {
    const desktopBridge = typeof window !== 'undefined' ? window.lumendropDesktop : undefined;
    if (!desktopBridge) return;
    const unsubscribe = desktopBridge.onOpenFiles((payloads) => {
      const reconstructed = payloads.map((item) => {
        const bytes = item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data);
        const bufferCopy = bytes.slice().buffer;
        return new File([bufferCopy], item.name, {
          type: item.mimeType || 'application/octet-stream',
        });
      });
      openIncomingFiles(reconstructed);
    });
    desktopBridge.signalReady();
    return unsubscribe;
  }, [openIncomingFiles]);

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget === event.target) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    openIncomingFiles(dropped);
  };

  const handleDesktopWheel = useCallback(
    (event: React.WheelEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      // Ignore wheel inside drawers, dialogs, inputs, or scrollable overlays
      if (
        target.closest('[role="dialog"], aside, header, nav, button, input, select, textarea') ||
        Math.abs(event.deltaY) < 4
      ) {
        return;
      }
      const step = event.deltaY < 0 ? 0.05 : -0.05;
      audioEngine.setVolume(Math.min(1, Math.max(0, Number((audioEngine.volume + step).toFixed(2)))));
    },
    [audioEngine]
  );

  const handleCanvasDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[role="dialog"], aside, header, nav, button, a, input, select, textarea')) {
        return;
      }
      if (window.lumendropDesktop?.toggleFullscreen) {
        window.lumendropDesktop.toggleFullscreen();
      } else if (fullscreen.isSupported) {
        void fullscreen.toggleFullscreen();
      }
    },
    [fullscreen]
  );

  const swipeStartRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const handleTouchStart = useCallback((event: React.TouchEvent<HTMLElement>) => {
    if (event.touches.length !== 1) {
      swipeStartRef.current.active = false;
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target?.closest('[role="dialog"], aside, header, footer, nav, button, a, input, select, textarea')
    ) {
      swipeStartRef.current.active = false;
      return;
    }
    const touch = event.touches[0];
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY, active: true };
  }, []);

  const handleTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLElement>) => {
      if (!swipeStartRef.current.active || event.changedTouches.length === 0) return;
      swipeStartRef.current.active = false;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - swipeStartRef.current.x;
      const dy = touch.clientY - swipeStartRef.current.y;
      if (Math.abs(dx) >= 56 && Math.abs(dy) <= 44) {
        if (dx < 0) {
          handleNextPreset();
        } else {
          handlePrevPreset();
        }
      }
    },
    [handleNextPreset, handlePrevPreset]
  );

  const activeError = videoExporter.error || audioEngine.error || tvStream.error;
  const dismissError = () => {
    videoExporter.clearError();
    audioEngine.clearError();
    tvStream.clearError();
  };

  const lyricsActive = lyrics.settings.enabled && lyrics.lines.length > 0;
  const stampActive =
    titleStamp.autoStamp && Boolean(titleStamp.artist.trim() || titleStamp.title.trim());

  return (
    <main
      ref={mainRef}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onWheel={handleDesktopWheel}
      onDoubleClick={handleCanvasDoubleClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="relative h-dvh w-screen overflow-hidden bg-[#06070a] select-none"
    >
      {/* Full-viewport aspect-locked WebGL MilkDrop Canvas + Graphics Enhancement Pipeline */}
      <VisualizerCanvas
        canvasRef={canvasRef}
        audioContext={audioEngine.audioContext}
        analyserNode={audioEngine.analyserNode}
        resolution={resolution}
        currentPreset={resolvedPreset}
        isPlaying={audioEngine.isPlaying}
        isRecording={videoExporter.isRecording}
        lyricLines={lyrics.lines}
        lyricsSettings={lyrics.settings}
        shaderFpsSettings={shaderFpsSettings}
        customFonts={customFonts.fonts}
        getAccurateCurrentTime={getLyricsSyncTime}
        visualizerInstanceRef={visualizerInstanceRef}
        graphicsSettings={graphicsSettings}
        onStatsUpdate={setGraphicsStats}
        onGlslStatusChange={setGlslCompileStatus}
      />

      {/* Live GPU/CPU Telemetry HUD */}
      {!uiHidden && (
        <PerformanceOverlay
          visible={graphicsSettings.showPerformanceOverlay}
          stats={graphicsStats}
          onClose={() =>
            setGraphicsSettings((prev) => ({ ...prev, showPerformanceOverlay: false }))
          }
        />
      )}

      {/* Minimal Top Floating Bar */}
      <TopHud
        track={audioEngine.track}
        resolution={resolution}
        exportFps={exportFps}
        recordingMode={videoExporter.recordingMode}
        isFinalizing={videoExporter.isFinalizing}
        elapsedSeconds={videoExporter.elapsedSeconds}
        uiHidden={uiHidden}
        onToggleHideUi={() => setUiHidden((prev) => !prev)}
        fullscreenSupported={fullscreen.isSupported}
        isFullscreen={fullscreen.isFullscreen}
        onToggleFullscreen={() => void fullscreen.toggleFullscreen()}
        nativeLinkHref={nativeLinkHref}
      />

      {/* LRC.red Attribution Link whenever LRC.red lyrics are active on canvas */}
      {lyricsActive && lyrics.selectedCandidate?.source === 'lrcred' && (
        <div
          className={`fixed z-20 pointer-events-auto ${
            uiHidden ? 'top-3 left-3' : 'top-[74px] right-3 sm:right-4'
          }`}
        >
          <a
            href={
              lyrics.selectedCandidate.sourceUrl &&
              /^https:\/\/lrc\.red(\/|$)/i.test(lyrics.selectedCandidate.sourceUrl)
                ? lyrics.selectedCandidate.sourceUrl
                : 'https://lrc.red'
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-950/70 hover:bg-zinc-900/90 backdrop-blur-md border border-white/12 text-[11px] text-zinc-300 hover:text-zinc-100 transition-colors shadow-lg"
          >
            <span>Lyrics by</span>
            <span className="font-semibold text-red-300">lrc.red</span>
            <ExternalLink className="w-3 h-3 text-red-300 shrink-0" />
          </a>
        </div>
      )}

      {/* Floating 4-Digit TV Stream Code Badge (automatically fades out once TV connects) */}
      {tvStream.roomCode && !castOpen && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-20 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2 rounded-2xl bg-zinc-950/85 backdrop-blur-xl border shadow-2xl transition-opacity duration-700 ${
            tvStream.badgeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } ${
            tvStream.isTvConnected
              ? 'border-emerald-400/50 text-emerald-100'
              : 'border-amber-400/40 text-zinc-100'
          }`}
        >
          <Tv
            className={`w-4 h-4 shrink-0 ${
              tvStream.isTvConnected ? 'text-emerald-400' : 'text-amber-400'
            }`}
          />
          <div className="flex items-center gap-2 text-xs">
            <span className="text-zinc-300">
              {tvStream.isTvConnected ? 'TV Connected' : 'TV Code:'}
            </span>
            <span className="font-mono text-base font-bold tracking-[0.2em] text-amber-300">
              {tvStream.roomCode}
            </span>
          </div>
          <button
            type="button"
            onClick={tvStream.stopStream}
            aria-label="Stop TV stream"
            className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active Error Toast */}
      {activeError && !uiHidden && (
        <div
          role="alert"
          className="fixed top-20 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-md flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-red-950/90 backdrop-blur-xl border border-red-500/40 text-red-100 text-xs sm:text-sm shadow-2xl"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="truncate">{activeError}</span>
          </div>
          <button
            type="button"
            onClick={dismissError}
            aria-label="Dismiss error"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-white/10 text-red-200 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Initial Empty State / Drag Drop Zone */}
      {(!audioEngine.track || isDragging) && !uiHidden && (
        <EmptyStateOverlay
          onSelectFile={(file) => void audioEngine.loadFile(file)}
          isDragging={isDragging}
        />
      )}

      {/* Lyrics Search, Style & Sync Drawer */}
      {!uiHidden && (
        <LyricsDrawer
          isOpen={lyricsOpen}
          onClose={() => setLyricsOpen(false)}
          lyrics={lyrics}
          hasTrack={Boolean(audioEngine.track)}
          artist={titleStamp.artist}
          title={titleStamp.title}
          lyricsFontLabel={customFonts.fonts.lyricsShader.label}
          lyricsFontFamily={customFonts.fonts.lyricsShader.fontFamily}
          lyricsFontRevision={customFonts.fonts.lyricsShader.revision}
          isUploadedLyricsFont={Boolean(customFonts.fonts.lyricsShader.uploadedFileName)}
          onSelectLyricsFont={(label, fontFamily) =>
            customFonts.selectPresetFont('lyricsShader', label, fontFamily)
          }
          onResetLyricsFont={() => customFonts.resetTargetFont('lyricsShader')}
          onUploadLyricsFont={(file) => customFonts.uploadFontFile('lyricsShader', file)}
          onOpenFontSettings={() => {
            setLyricsOpen(false);
            setStampOpen(false);
            setCastOpen(false);
            setSettingsOpen(true);
          }}
          glslCompileStatus={glslCompileStatus}
        />
      )}

      {/* Winamp / Webamp Melting Title Stamp Drawer */}
      {!uiHidden && (
        <TitleStampDrawer
          isOpen={stampOpen}
          onClose={() => setStampOpen(false)}
          titleStamp={titleStamp}
        />
      )}

      {/* Visualizer Settings, Shader FPS Counter, Custom Fonts & Keybind Modes Drawer */}
      {!uiHidden && (
        <SettingsDrawer
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          shaderFpsSettings={shaderFpsSettings}
          onUpdateShaderFpsSettings={setShaderFpsSettings}
          customFonts={customFonts}
          keybinds={keybinds}
          nativeLinkHref={nativeLinkHref}
        />
      )}

      {/* Graphics Enhancement & Live Performance Monitor Drawer */}
      {!uiHidden && (
        <GraphicsDrawer
          isOpen={graphicsOpen}
          onClose={() => setGraphicsOpen(false)}
          settings={graphicsSettings}
          onChangeSettings={setGraphicsSettings}
          stats={graphicsStats}
        />
      )}

      {/* PeerJS Cast Menu Drawer */}
      {!uiHidden && (
        <CastDrawer
          isOpen={castOpen}
          onClose={() => setCastOpen(false)}
          tvStream={tvStream}
          keybinds={keybinds}
          onOpenKeybindSettings={() => {
            setCastOpen(false);
            setGraphicsOpen(false);
            setLyricsOpen(false);
            setStampOpen(false);
            setSettingsOpen(true);
          }}
          isMuted={audioEngine.isMuted}
          onToggleMute={audioEngine.toggleMute}
        />
      )}

      {/* Floating Glassmorphic Bottom Control Dock */}
      <ControlBar
        audioEngine={audioEngine}
        videoExporter={videoExporter}
        presets={presets}
        currentPresetIndex={currentPresetIndex}
        onSelectPresetIndex={setCurrentPresetIndex}
        onPrevPreset={handlePrevPreset}
        onNextPreset={handleNextPreset}
        autoCycle={autoCycle}
        onToggleAutoCycle={() => setAutoCycle((prev) => !prev)}
        resolutionId={resolutionId}
        fullscreenResolution={fullscreenResolution}
        onChangeResolution={setResolutionId}
        exportFps={exportFps}
        onChangeExportFps={setExportFps}
        uiHidden={uiHidden}
        lyricsOpen={lyricsOpen}
        lyricsActive={lyricsActive}
        onToggleLyrics={() => {
          setStampOpen(false);
          setSettingsOpen(false);
          setGraphicsOpen(false);
          setCastOpen(false);
          setLyricsOpen((prev) => !prev);
        }}
        stampOpen={stampOpen}
        stampActive={stampActive}
        onToggleStamp={() => {
          setLyricsOpen(false);
          setSettingsOpen(false);
          setGraphicsOpen(false);
          setCastOpen(false);
          setStampOpen((prev) => !prev);
        }}
        settingsOpen={settingsOpen}
        shaderFpsActive={shaderFpsSettings.enabled}
        onToggleSettings={() => {
          setLyricsOpen(false);
          setStampOpen(false);
          setGraphicsOpen(false);
          setCastOpen(false);
          setSettingsOpen((prev) => !prev);
        }}
        graphicsOpen={graphicsOpen}
        graphicsActive={
          graphicsSettings.showPerformanceOverlay ||
          graphicsSettings.compareSplitEnabled ||
          graphicsSettings.frameGeneration > 1
        }
        onToggleGraphics={() => {
          setLyricsOpen(false);
          setStampOpen(false);
          setSettingsOpen(false);
          setCastOpen(false);
          setGraphicsOpen((prev) => !prev);
        }}
        castOpen={castOpen}
        tvStreaming={tvStream.isStreaming}
        tvConnected={tvStream.isTvConnected}
        onToggleCast={() => {
          setLyricsOpen(false);
          setStampOpen(false);
          setSettingsOpen(false);
          setGraphicsOpen(false);
          setCastOpen((prev) => !prev);
        }}
      />
    </main>
  );
}
