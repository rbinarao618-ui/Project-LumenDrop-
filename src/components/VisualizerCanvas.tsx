import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { ButterchurnVisualizer } from 'butterchurn';
import {
  computeScaledDimensions,
  getQualityScaleForSettings,
  type ActiveGraphicsApi,
  type AudioReactiveFeatures,
  type GraphicsPerformanceStats,
  type GraphicsSettings,
} from '../types/graphics';
import type {
  CustomFontSettings,
  LyricLine,
  LyricsSettings,
  PresetEntry,
  ResolutionPreset,
  ShaderFpsSettings,
} from '../types/visualizer';
import {
  getButterchurn,
  isWebGL2Supported,
  patchMultiLineTitleText,
  setVisualizerTitleFont,
} from '../utils/butterchurnLoader';
import type { GlslCompileStatus } from '../utils/glslTextEffectRunner';
import { ShaderOverlayInjector } from '../utils/shaderOverlayInjector';
import {
  probeWebGpuSupport,
  type GraphicsBackendInitResult,
  type IGraphicsEngine,
} from '../engine/GraphicsEngine';
import { WebGl2Engine } from '../engine/WebGl2Engine';
import { WebGpuEngine } from '../engine/WebGpuEngine';
import type {
  CoordinatorInboundMessage,
  CoordinatorOutboundMessage,
} from '../workers/engineCoordinator.worker';

interface VisualizerCanvasProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  audioContext: AudioContext | null;
  analyserNode: GainNode | null;
  resolution: ResolutionPreset;
  currentPreset: PresetEntry | null;
  isPlaying: boolean;
  isRecording: boolean;
  lyricLines: LyricLine[];
  lyricsSettings: LyricsSettings;
  shaderFpsSettings: ShaderFpsSettings;
  customFonts: CustomFontSettings;
  getAccurateCurrentTime: () => number;
  visualizerInstanceRef?: MutableRefObject<ButterchurnVisualizer | null>;
  graphicsSettings: GraphicsSettings;
  onStatsUpdate?: (stats: GraphicsPerformanceStats) => void;
  onGlslStatusChange?: (status: GlslCompileStatus) => void;
}

const DEFAULT_AUDIO_FEATURES: AudioReactiveFeatures = {
  bass: 0,
  mid: 0,
  treble: 0,
  energy: 0,
  spectralFlux: 0,
  beatImpulse: 0,
  isBeat: false,
  cpuWorkerMs: 0,
};

export function VisualizerCanvas({
  canvasRef,
  audioContext,
  analyserNode,
  resolution,
  currentPreset,
  isPlaying,
  isRecording,
  lyricLines,
  lyricsSettings,
  shaderFpsSettings,
  customFonts,
  getAccurateCurrentTime,
  visualizerInstanceRef,
  graphicsSettings,
  onStatsUpdate,
  onGlslStatusChange,
}: VisualizerCanvasProps) {
  // Persistent offscreen WebGL2 canvas for Butterchurn + ShaderOverlayInjector
  const btCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualizerRef = useRef<ButterchurnVisualizer | null>(null);
  const overlayInjectorRef = useRef<ShaderOverlayInjector | null>(null);
  const connectedNodeRef = useRef<GainNode | null>(null);
  const fftAnalyserRef = useRef<AnalyserNode | null>(null);
  const fftBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const initialPresetRef = useRef<PresetEntry | null>(currentPreset);
  const loadedPresetNameRef = useRef<string | null>(null);

  // Compositor GPU Engine + CPU Coordinator Worker
  const engineRef = useRef<IGraphicsEngine | null>(null);
  const backendInfoRef = useRef<GraphicsBackendInitResult>({
    api: 'webgl2',
    adapterDescription: 'Initializing GPU...',
    backendHint: 'WebGL2',
    webgpuSupported: false,
    fallbackReason: null,
  });
  const workerRef = useRef<Worker | null>(null);
  const audioFeaturesRef = useRef<AudioReactiveFeatures>(DEFAULT_AUDIO_FEATURES);
  const dynamicScaleRef = useRef<number>(getQualityScaleForSettings(graphicsSettings));
  const lastAppliedInternalRef = useRef<{ width: number; height: number }>({
    width: resolution.width,
    height: resolution.height,
  });

  const rafIdRef = useRef<number | null>(null);
  const lyricLinesRef = useRef<LyricLine[]>(lyricLines);
  const lyricsSettingsRef = useRef<LyricsSettings>(lyricsSettings);
  const shaderFpsSettingsRef = useRef<ShaderFpsSettings>(shaderFpsSettings);
  const customFontsRef = useRef<CustomFontSettings>(customFonts);
  const getAccurateCurrentTimeRef = useRef<() => number>(getAccurateCurrentTime);
  const resolutionRef = useRef<ResolutionPreset>(resolution);
  const graphicsSettingsRef = useRef<GraphicsSettings>(graphicsSettings);
  const onStatsUpdateRef = useRef(onStatsUpdate);
  const onGlslStatusChangeRef = useRef(onGlslStatusChange);

  const [webglSupported] = useState(() => isWebGL2Supported());
  const [contextLost, setContextLost] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [canvasBackendKey, setCanvasBackendKey] = useState<ActiveGraphicsApi>('webgl2');
  const [engineRevision, setEngineRevision] = useState(0);

  initialPresetRef.current = currentPreset;
  lyricLinesRef.current = lyricLines;
  lyricsSettingsRef.current = lyricsSettings;
  shaderFpsSettingsRef.current = shaderFpsSettings;
  customFontsRef.current = customFonts;
  getAccurateCurrentTimeRef.current = getAccurateCurrentTime;
  resolutionRef.current = resolution;
  graphicsSettingsRef.current = graphicsSettings;
  onStatsUpdateRef.current = onStatsUpdate;
  onGlslStatusChangeRef.current = onGlslStatusChange;

  // Reset dynamic resolution baseline when quality mode or upscaling mode changes
  useEffect(() => {
    const base = getQualityScaleForSettings(graphicsSettings);
    dynamicScaleRef.current = base;
    workerRef.current?.postMessage({
      type: 'RESET',
      baseScale: base,
    } satisfies CoordinatorInboundMessage);
  }, [
    graphicsSettings.upscalingMode,
    graphicsSettings.upscalingQuality,
    graphicsSettings.manualResolutionScale,
  ]);

  // Resolve target canvas backend key cleanly so <canvas key={canvasBackendKey}> resets context cleanly on API switch
  useEffect(() => {
    let cancelled = false;
    const resolveTargetApi = async () => {
      if (graphicsSettings.apiPreference === 'webgl2') {
        if (!cancelled) setCanvasBackendKey('webgl2');
        return;
      }
      const probe = await probeWebGpuSupport();
      if (cancelled) return;
      if (probe.supported) {
        setCanvasBackendKey('webgpu');
      } else {
        setCanvasBackendKey('webgl2');
      }
    };
    void resolveTargetApi();
    return () => {
      cancelled = true;
    };
  }, [graphicsSettings.apiPreference]);

  // Spawn dedicated Hybrid CPU Coordinator Web Worker
  useEffect(() => {
    const worker = new Worker(
      new URL('../workers/engineCoordinator.worker.ts', import.meta.url),
      { type: 'module' }
    );
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<CoordinatorOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'AUDIO_FEATURES') {
        audioFeaturesRef.current = {
          bass: msg.bass,
          mid: msg.mid,
          treble: msg.treble,
          energy: msg.energy,
          spectralFlux: msg.spectralFlux,
          beatImpulse: msg.beatImpulse,
          isBeat: msg.isBeat,
          cpuWorkerMs: msg.cpuWorkerMs,
        };
      } else if (msg.type === 'DYNAMIC_SCALE') {
        const gs = graphicsSettingsRef.current;
        if (gs.upscalingMode !== 'off' && gs.dynamicResolution) {
          dynamicScaleRef.current = msg.recommendedScale;
        } else {
          dynamicScaleRef.current = getQualityScaleForSettings(gs);
        }
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Initialize Butterchurn once on persistent internal offscreen WebGL2 canvas
  useEffect(() => {
    if (!audioContext || !webglSupported || contextLost) {
      return;
    }

    const btCanvas = btCanvasRef.current ?? document.createElement('canvas');
    btCanvasRef.current = btCanvas;

    const baseScale = getQualityScaleForSettings(graphicsSettingsRef.current);
    const initialInternal = computeScaledDimensions(
      resolutionRef.current.width,
      resolutionRef.current.height,
      baseScale
    );
    btCanvas.width = initialInternal.width;
    btCanvas.height = initialInternal.height;
    lastAppliedInternalRef.current = initialInternal;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };

    btCanvas.addEventListener('webglcontextlost', handleContextLost);
    btCanvas.addEventListener('webglcontextrestored', handleContextRestored);

    const originalGetContext = btCanvas.getContext.bind(btCanvas);
    btCanvas.getContext = ((contextId: string, options?: unknown) => {
      if (contextId === 'webgl2') {
        const mergedOpts = {
          ...(typeof options === 'object' && options !== null ? options : {}),
          preserveDrawingBuffer: true,
        };
        return originalGetContext(contextId, mergedOpts as WebGLContextAttributes);
      }
      return originalGetContext(contextId, options as CanvasRenderingContext2DSettings);
    }) as typeof btCanvas.getContext;

    let visualizer: ButterchurnVisualizer;
    try {
      const butterchurn = getButterchurn();
      visualizer = butterchurn.createVisualizer(audioContext, btCanvas, {
        width: initialInternal.width,
        height: initialInternal.height,
        pixelRatio: 1,
        textureRatio: 1,
        meshWidth: 48,
        meshHeight: 36,
      });
      btCanvas.getContext = originalGetContext;
      patchMultiLineTitleText(visualizer, customFontsRef.current.titleStamp.fontFamily);
      overlayInjectorRef.current = new ShaderOverlayInjector(visualizer);
      visualizerRef.current = visualizer;
      if (visualizerInstanceRef) {
        visualizerInstanceRef.current = visualizer;
      }
      setInitError(null);

      if (analyserNode) {
        visualizer.connectAudio(analyserNode);
        connectedNodeRef.current = analyserNode;
      }

      if (initialPresetRef.current) {
        visualizer.loadPreset(initialPresetRef.current.data, 0);
        loadedPresetNameRef.current = initialPresetRef.current.name;
      }
    } catch (err) {
      btCanvas.getContext = originalGetContext;
      setInitError(
        err instanceof Error ? err.message : 'Failed to initialize WebGL2 MilkDrop renderer.'
      );
      btCanvas.removeEventListener('webglcontextlost', handleContextLost);
      btCanvas.removeEventListener('webglcontextrestored', handleContextRestored);
      return;
    }

    return () => {
      btCanvas.removeEventListener('webglcontextlost', handleContextLost);
      btCanvas.removeEventListener('webglcontextrestored', handleContextRestored);
      if (overlayInjectorRef.current) {
        try {
          overlayInjectorRef.current.dispose();
        } catch {
          // Ignore disposal errors
        }
        overlayInjectorRef.current = null;
      }
      if (connectedNodeRef.current && visualizerRef.current) {
        try {
          visualizerRef.current.disconnectAudio(connectedNodeRef.current);
        } catch {
          // Ignore
        }
      }
      connectedNodeRef.current = null;
      visualizerRef.current = null;
      if (visualizerInstanceRef) {
        visualizerInstanceRef.current = null;
      }
      loadedPresetNameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioContext, webglSupported, contextLost]);

  // Connect Butterchurn + internal FFT AnalyserNode tap when analyserNode changes
  useEffect(() => {
    const visualizer = visualizerRef.current;
    if (!visualizer || !analyserNode || !audioContext) return;

    if (connectedNodeRef.current !== analyserNode) {
      if (connectedNodeRef.current) {
        try {
          visualizer.disconnectAudio(connectedNodeRef.current);
        } catch {
          // Ignore
        }
      }
      visualizer.connectAudio(analyserNode);
      connectedNodeRef.current = analyserNode;
    }

    // Create dedicated AnalyserNode tap for CPU worker spectral analysis
    const tapAnalyser = audioContext.createAnalyser();
    tapAnalyser.fftSize = 256;
    tapAnalyser.smoothingTimeConstant = 0.72;
    try {
      analyserNode.connect(tapAnalyser);
      fftAnalyserRef.current = tapAnalyser;
      fftBinsRef.current = new Uint8Array(new ArrayBuffer(tapAnalyser.frequencyBinCount));
    } catch {
      fftAnalyserRef.current = null;
    }

    return () => {
      try {
        analyserNode.disconnect(tapAnalyser);
      } catch {
        // Ignore
      }
      if (fftAnalyserRef.current === tapAnalyser) {
        fftAnalyserRef.current = null;
      }
    };
  }, [analyserNode, audioContext]);

  // Sync Title Stamp font family onto Butterchurn's TitleText renderer
  useEffect(() => {
    setVisualizerTitleFont(visualizerRef.current, customFonts.titleStamp.fontFamily);
  }, [customFonts.titleStamp.fontFamily, customFonts.titleStamp.revision]);

  // Initialize active GPU Compositor Backend (WebGPU primary or WebGL2 fallback) on mounted output canvas
  useEffect(() => {
    const outputCanvas = canvasRef.current;
    if (!outputCanvas || !webglSupported) return;

    let cancelled = false;
    let mountedEngine: IGraphicsEngine | null = null;

    const bootEngine = async () => {
      const gs = graphicsSettingsRef.current;
      const probe = await probeWebGpuSupport();
      if (cancelled) return;

      const scale = getQualityScaleForSettings(gs);
      const internal = computeScaledDimensions(
        resolutionRef.current.width,
        resolutionRef.current.height,
        scale
      );

      if (canvasBackendKey === 'webgpu' && gs.apiPreference !== 'webgl2' && probe.supported) {
        const gpuEngine = new WebGpuEngine();
        try {
          const info = await gpuEngine.initialize(outputCanvas, gs);
          if (cancelled) {
            gpuEngine.dispose();
            return;
          }
          gpuEngine.resize(
            internal.width,
            internal.height,
            resolutionRef.current.width,
            resolutionRef.current.height
          );
          mountedEngine = gpuEngine;
          engineRef.current = gpuEngine;
          backendInfoRef.current = info;
          setEngineRevision((v) => v + 1);
          return;
        } catch (err) {
          gpuEngine.dispose();
          if (cancelled) return;
          // If WebGPU failed on this <canvas>, switch key to webgl2 cleanly so we get a fresh uncontextualized canvas
          backendInfoRef.current = {
            api: 'webgl2',
            adapterDescription: probe.adapterDescription,
            backendHint: 'WebGL2 Fallback',
            webgpuSupported: probe.supported,
            fallbackReason:
              err instanceof Error ? `WebGPU init failed: ${err.message}` : 'WebGPU fallback to WebGL2',
          };
          setCanvasBackendKey('webgl2');
          return;
        }
      }

      // WebGL2 Backend
      const glEngine = new WebGl2Engine();
      try {
        const info = await glEngine.initialize(outputCanvas, gs);
        if (cancelled) {
          glEngine.dispose();
          return;
        }
        glEngine.resize(
          internal.width,
          internal.height,
          resolutionRef.current.width,
          resolutionRef.current.height
        );
        mountedEngine = glEngine;
        engineRef.current = glEngine;
        backendInfoRef.current = {
          ...info,
          webgpuSupported: probe.supported,
          fallbackReason:
            gs.apiPreference === 'webgpu' && !probe.supported
              ? probe.reason || 'WebGPU requested but unavailable in this browser'
              : null,
        };
        setEngineRevision((v) => v + 1);
      } catch (err) {
        glEngine.dispose();
        if (!cancelled) {
          setInitError(err instanceof Error ? err.message : 'Failed to initialize graphics backend.');
        }
      }
    };

    void bootEngine();

    return () => {
      cancelled = true;
      if (mountedEngine) {
        if (engineRef.current === mountedEngine) {
          engineRef.current = null;
        }
        mountedEngine.dispose();
      }
    };
  }, [canvasBackendKey, canvasRef, graphicsSettings.apiPreference, webglSupported]);

  // Keep output canvas pixel size synced with user resolution selection
  useEffect(() => {
    const outCanvas = canvasRef.current;
    if (outCanvas) {
      if (outCanvas.width !== resolution.width) outCanvas.width = resolution.width;
      if (outCanvas.height !== resolution.height) outCanvas.height = resolution.height;
    }

    const scale = dynamicScaleRef.current;
    const internal = computeScaledDimensions(resolution.width, resolution.height, scale);
    lastAppliedInternalRef.current = internal;

    const btCanvas = btCanvasRef.current;
    if (btCanvas) {
      if (btCanvas.width !== internal.width) btCanvas.width = internal.width;
      if (btCanvas.height !== internal.height) btCanvas.height = internal.height;
    }
    if (visualizerRef.current) {
      visualizerRef.current.setRendererSize(internal.width, internal.height, {
        pixelRatio: 1,
        textureRatio: 1,
      });
    }
    engineRef.current?.resize(internal.width, internal.height, resolution.width, resolution.height);
  }, [canvasRef, resolution.width, resolution.height, engineRevision]);

  // Smoothly blend to selected preset
  useEffect(() => {
    const visualizer = visualizerRef.current;
    if (!visualizer || !currentPreset) return;
    if (loadedPresetNameRef.current === currentPreset.name) return;

    const blendDuration = loadedPresetNameRef.current ? 2.0 : 0;
    visualizer.loadPreset(currentPreset.data, blendDuration);
    loadedPresetNameRef.current = currentPreset.name;
  }, [currentPreset]);

  // Unified Hybrid CPU/GPU + FSR + Frame Generation Render Loop
  useEffect(() => {
    if (!webglSupported || contextLost) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let stopped = false;
    let renderedStaticFrame = false;
    let lastRafMs = 0;
    let lastSimMs = 0;
    let subFrameIndex = 0;

    // Telemetry accumulators
    let statsWindowStartMs = 0;
    let outFramesInWindow = 0;
    let simFramesInWindow = 0;
    let totalSimFrames = 0;
    let totalGenFrames = 0;
    let avgFpsEma = 60;
    let simFpsMeasured = 60;
    let outFpsMeasured = 60;

    const tick = (nowMs: number) => {
      if (stopped) return;

      const visualizer = visualizerRef.current;
      const btCanvas = btCanvasRef.current;
      const engine = engineRef.current;
      const gs = graphicsSettingsRef.current;
      const res = resolutionRef.current;

      if (visualizer && btCanvas && engine) {
        if (prefersReducedMotion && !isPlaying && !isRecording && renderedStaticFrame) {
          return;
        }

        const dtRafMs = lastRafMs > 0 ? Math.max(1, nowMs - lastRafMs) : 16.67;
        lastRafMs = nowMs;

        // 1. Apply dynamic or manual internal resolution cleanly if changed by Worker/UI
        const desiredScale =
          gs.upscalingMode === 'off'
            ? 1.0
            : gs.dynamicResolution
            ? dynamicScaleRef.current
            : getQualityScaleForSettings(gs);

        const nextInternal = computeScaledDimensions(res.width, res.height, desiredScale);
        if (
          nextInternal.width !== lastAppliedInternalRef.current.width ||
          nextInternal.height !== lastAppliedInternalRef.current.height
        ) {
          lastAppliedInternalRef.current = nextInternal;
          btCanvas.width = nextInternal.width;
          btCanvas.height = nextInternal.height;
          visualizer.setRendererSize(nextInternal.width, nextInternal.height, {
            pixelRatio: 1,
            textureRatio: 1,
          });
          engine.resize(nextInternal.width, nextInternal.height, res.width, res.height);
        }

        // 2. Async CPU Worker Audio FFT analysis
        const analyser = fftAnalyserRef.current;
        const bins = fftBinsRef.current;
        if (analyser && bins && workerRef.current) {
          analyser.getByteFrequencyData(bins);
          workerRef.current.postMessage({
            type: 'AUDIO_FRAME',
            freqData: bins,
            sampleRate: audioContext?.sampleRate || 48000,
            dtMs: dtRafMs,
          } satisfies CoordinatorInboundMessage);
        }

        // 3. Frame Generation & Simulation Pacing
        // At 1x (Off): every rAF advances Butterchurn sim and renders real frame.
        // At 2x / 3x: cadence cycles [0 = real sim frame, 1..(mult-1) = GPU interpolated frame]
        // while respecting Target FPS when targetFps < 60.
        const mult = gs.frameGeneration;
        const minOutIntervalMs =
          gs.targetFps === 30 && mult === 1 ? 31.0 : 0; // Let rAF drive smooth display pacing unless user explicitly caps 30fps without FrameGen

        if (minOutIntervalMs > 0 && nowMs - lastSimMs < minOutIntervalMs && renderedStaticFrame) {
          rafIdRef.current = window.requestAnimationFrame(tick);
          return;
        }

        const isGeneratedFrame = mult > 1 && renderedStaticFrame && subFrameIndex > 0;
        let simCpuStart = performance.now();

        if (!isGeneratedFrame) {
          const dtSimSec = lastSimMs > 0 ? Math.min(0.05, (nowMs - lastSimMs) / 1000) : 1 / 60;
          lastSimMs = nowMs;

          overlayInjectorRef.current?.syncFrameState({
            fpsSettings: shaderFpsSettingsRef.current,
            fps: outFpsMeasured,
            lyricLines: lyricLinesRef.current,
            lyricsSettings: lyricsSettingsRef.current,
            currentTimeSeconds: getAccurateCurrentTimeRef.current(),
            customFonts: customFontsRef.current,
            audioFeatures: audioFeaturesRef.current,
            nowSeconds: nowMs / 1000,
            onGlslStatusChange: onGlslStatusChangeRef.current,
          });

          visualizer.render();
          engine.ingestSimulationFrame(btCanvas, audioFeaturesRef.current, gs, dtSimSec);
          simFramesInWindow += 1;
          totalSimFrames += 1;
        } else {
          totalGenFrames += 1;
        }

        const alpha = mult > 1 && isGeneratedFrame ? subFrameIndex / mult : 1.0;
        const frameRes = engine.renderOutputFrame(
          gs,
          alpha,
          isGeneratedFrame,
          audioFeaturesRef.current
        );
        const totalCpuMs = performance.now() - simCpuStart + audioFeaturesRef.current.cpuWorkerMs;
        renderedStaticFrame = true;

        if (mult > 1) {
          subFrameIndex = (subFrameIndex + 1) % mult;
        } else {
          subFrameIndex = 0;
        }

        // 4. Feed frame time sample to CPU Worker dynamic resolution controller
        if (!isGeneratedFrame && workerRef.current) {
          workerRef.current.postMessage({
            type: 'PERF_SAMPLE',
            frameTimeMs: dtRafMs,
            targetFps: gs.targetFps,
            dynamicResolution: gs.dynamicResolution,
            baseScale: getQualityScaleForSettings(gs),
            minScale: 0.33,
            maxScale: 1.0,
          } satisfies CoordinatorInboundMessage);
        }

        // 5. Update Telemetry Window every 250ms
        outFramesInWindow += 1;
        if (statsWindowStartMs === 0) {
          statsWindowStartMs = nowMs;
        } else {
          const elapsed = nowMs - statsWindowStartMs;
          if (elapsed >= 250) {
            outFpsMeasured = Math.round((outFramesInWindow * 1000) / elapsed);
            simFpsMeasured = Math.max(1, Math.round((simFramesInWindow * 1000) / elapsed));
            avgFpsEma = Math.round(avgFpsEma * 0.72 + outFpsMeasured * 0.28);

            const upscalingLabel =
              gs.upscalingMode === 'off'
                ? 'Native / Off'
                : gs.upscalingMode === 'fsr1'
                ? `FSR1 ${gs.upscalingQuality}`
                : `FSR2-Temp ${gs.upscalingQuality}`;

            const bInfo = backendInfoRef.current;
            onStatsUpdateRef.current?.({
              activeApi: bInfo.api,
              requestedApi: gs.apiPreference,
              webgpuSupported: bInfo.webgpuSupported,
              adapterDescription: bInfo.adapterDescription,
              backendHint: bInfo.backendHint,
              fallbackReason: bInfo.fallbackReason,
              simFps: simFpsMeasured,
              avgFps: avgFpsEma,
              effectiveOutputFps: outFpsMeasured,
              frameTimeMs: dtRafMs,
              cpuTimeMs: Number(totalCpuMs.toFixed(2)),
              isCpuTimeMeasured: true,
              gpuTimeMs: frameRes.gpuTimeMs,
              estimatedGpuTimeMs: frameRes.estimatedGpuTimeMs,
              isGpuTimeMeasured: frameRes.isGpuTimeMeasured,
              internalWidth: lastAppliedInternalRef.current.width,
              internalHeight: lastAppliedInternalRef.current.height,
              internalScalePct: Math.round(
                (lastAppliedInternalRef.current.width / Math.max(1, res.width)) * 100
              ),
              outputWidth: res.width,
              outputHeight: res.height,
              drawCalls: frameRes.batchStats.totalDrawCalls,
              batchedDrawCalls: frameRes.batchStats.batchedDrawCalls,
              renderedInstances: frameRes.batchStats.renderedInstances,
              batchEfficiencyPct: frameRes.batchStats.batchEfficiencyPct,
              particleCount: frameRes.particleCount,
              generatedFrameCount: totalGenFrames,
              simFrameCount: totalSimFrames,
              frameGenMultiplier: mult,
              audioBands: audioFeaturesRef.current,
              upscalingLabel,
            });

            outFramesInWindow = 0;
            simFramesInWindow = 0;
            statsWindowStartMs = nowMs;
          }
        }
      }

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);

    return () => {
      stopped = true;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [webglSupported, contextLost, isPlaying, isRecording, audioContext, engineRevision]);

  if (!webglSupported || initError) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#06070a] p-6 text-center">
        <div className="max-w-md rounded-2xl bg-zinc-900/90 border border-white/10 p-6">
          <h2 className="font-display text-lg font-semibold text-zinc-100">
            WebGL2 Renderer Unavailable
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            {initError ||
              'This browser or device does not support WebGL2, which is required for MilkDrop shader rendering.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-[#06070a] overflow-hidden">
      <canvas
        key={canvasBackendKey}
        ref={canvasRef}
        width={resolution.width}
        height={resolution.height}
        className={`w-full h-full block ${
          resolution.id === 'fullscreen' ? 'object-cover' : 'object-contain'
        }`}
      />
      {graphicsSettings.compareSplitEnabled && (
        <div className="pointer-events-none fixed inset-x-0 top-16 flex justify-between px-4 sm:px-6 z-10 text-[11px] font-mono">
          <span className="px-2 py-0.5 rounded bg-black/65 text-zinc-200 border border-white/10">
            Before · Raw Internal ({lastAppliedInternalRef.current.width}×
            {lastAppliedInternalRef.current.height})
          </span>
          <span className="px-2 py-0.5 rounded bg-black/65 text-amber-200 border border-amber-400/30">
            After · {graphicsSettings.upscalingMode.toUpperCase()} + Post-FX ({resolution.width}×
            {resolution.height})
          </span>
        </div>
      )}
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6 text-center z-10">
          <div className="rounded-2xl bg-zinc-900/90 border border-white/10 px-5 py-4">
            <p className="text-sm font-medium text-zinc-100">
              Graphics context paused. Restoring WebGL renderer...
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
