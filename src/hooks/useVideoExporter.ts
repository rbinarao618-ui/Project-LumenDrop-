import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  getVideoBitrate,
  type ExportFps,
  type RecordingMode,
  type ResolutionPreset,
} from '../types/visualizer';
import {
  buildExportFilename,
  detectBestRecordingFormat,
  triggerBlobDownload,
  type RecordingFormat,
} from '../utils/mediaFormats';
import type { AudioEngineControls } from './useAudioEngine';

export interface VideoExporterControls {
  recordingMode: RecordingMode;
  isRecording: boolean;
  isFinalizing: boolean;
  elapsedSeconds: number;
  detectedFormat: RecordingFormat;
  error: string | null;
  startManualRecording: () => Promise<void>;
  startAutoExportFullTrack: () => Promise<void>;
  stopRecording: () => void;
  clearError: () => void;
}

interface UseVideoExporterProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  audioEngine: AudioEngineControls;
  resolution: ResolutionPreset;
  fps: ExportFps;
}

export function useVideoExporter({
  canvasRef,
  audioEngine,
  resolution,
  fps,
}: UseVideoExporterProps): VideoExporterControls {
  const [recordingMode, setRecordingMode] = useState<RecordingMode>('idle');
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const detectedFormat = useMemo(() => detectBestRecordingFormat(), []);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const canvasStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const autoEndCleanupRef = useRef<(() => void) | null>(null);
  const flushTimeoutRef = useRef<number | null>(null);

  const clearTimersAndListeners = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (flushTimeoutRef.current !== null) {
      window.clearTimeout(flushTimeoutRef.current);
      flushTimeoutRef.current = null;
    }
    if (autoEndCleanupRef.current) {
      autoEndCleanupRef.current();
      autoEndCleanupRef.current = null;
    }
  }, []);

  const stopCanvasTracks = useCallback(() => {
    if (canvasStreamRef.current) {
      canvasStreamRef.current.getTracks().forEach((track) => track.stop());
      canvasStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimersAndListeners();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore unmount stop errors
        }
      }
      stopCanvasTracks();
    };
  }, [clearTimersAndListeners, stopCanvasTracks]);

  const stopRecording = useCallback(() => {
    clearTimersAndListeners();
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      setRecordingMode('idle');
      setIsFinalizing(false);
      stopCanvasTracks();
      return;
    }
    setIsFinalizing(true);
    try {
      recorder.stop();
    } catch {
      setRecordingMode('idle');
      setIsFinalizing(false);
      stopCanvasTracks();
    }
  }, [clearTimersAndListeners, stopCanvasTracks]);

  const createAndStartRecorder = useCallback(
    async (mode: Exclude<RecordingMode, 'idle'>): Promise<boolean> => {
      if (typeof MediaRecorder === 'undefined') {
        setError('MediaRecorder is not supported in this browser.');
        return false;
      }

      const canvas = canvasRef.current;
      if (!canvas) {
        setError('Visualizer canvas is not ready yet.');
        return false;
      }

      const audioStream = await audioEngine.ensureAudioReady();
      if (!audioStream) {
        setError('Audio engine is unavailable for recording.');
        return false;
      }

      if (typeof canvas.captureStream !== 'function') {
        setError('Canvas video capture is not supported in this browser.');
        return false;
      }

      setError(null);
      chunksRef.current = [];

      const canvasStream = canvas.captureStream(fps);
      canvasStreamRef.current = canvasStream;

      const combinedTracks: MediaStreamTrack[] = [
        ...canvasStream.getVideoTracks(),
        ...audioStream.getAudioTracks(),
      ];

      if (combinedTracks.length === 0) {
        stopCanvasTracks();
        setError('No video or audio tracks available to record.');
        return false;
      }

      const combinedStream = new MediaStream(combinedTracks);

      let recorder: MediaRecorder;
      const mimeType = detectedFormat.mimeType;

      try {
        const options: MediaRecorderOptions = {
          videoBitsPerSecond: getVideoBitrate(resolution, fps),
          audioBitsPerSecond: 192_000,
        };
        if (mimeType) {
          options.mimeType = mimeType;
        }
        recorder = new MediaRecorder(combinedStream, options);
      } catch {
        try {
          recorder = mimeType
            ? new MediaRecorder(combinedStream, { mimeType })
            : new MediaRecorder(combinedStream);
        } catch {
          stopCanvasTracks();
          setError('Unable to start video encoder on this device.');
          return false;
        }
      }

      const activeResolutionLabel = resolution.shortLabel;
      const activeFps = fps;
      const activeTrackName = audioEngine.track?.name;
      const activeExtension = detectedFormat.extension;
      const fallbackMime = mimeType || recorder.mimeType || 'video/webm';

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        clearTimersAndListeners();
        stopCanvasTracks();
        setRecordingMode('idle');
        setIsFinalizing(false);
        setError('Recording encountered an encoder error.');
      };

      recorder.onstop = () => {
        clearTimersAndListeners();
        stopCanvasTracks();

        const chunks = chunksRef.current;
        chunksRef.current = [];
        mediaRecorderRef.current = null;

        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: fallbackMime });
          const finalExt: 'mp4' | 'webm' = fallbackMime.includes('mp4')
            ? 'mp4'
            : activeExtension;
          const filename = buildExportFilename(
            activeTrackName,
            activeResolutionLabel,
            activeFps,
            finalExt
          );
          triggerBlobDownload(blob, filename);
        }

        setRecordingMode('idle');
        setIsFinalizing(false);
        setElapsedSeconds(0);
      };

      mediaRecorderRef.current = recorder;
      startTimeRef.current = performance.now();
      setElapsedSeconds(0);
      setRecordingMode(mode);

      timerIntervalRef.current = window.setInterval(() => {
        setElapsedSeconds((performance.now() - startTimeRef.current) / 1000);
      }, 250);

      recorder.start(500);
      return true;
    },
    [
      audioEngine,
      canvasRef,
      clearTimersAndListeners,
      detectedFormat.extension,
      detectedFormat.mimeType,
      fps,
      resolution,
      stopCanvasTracks,
    ]
  );

  const startManualRecording = useCallback(async () => {
    if (recordingMode !== 'idle') return;
    await createAndStartRecorder('manual');
  }, [createAndStartRecorder, recordingMode]);

  const startAutoExportFullTrack = useCallback(async () => {
    if (recordingMode !== 'idle') return;
    const audio = audioEngine.getAudioElement();
    if (!audio || !audioEngine.track) {
      setError('Load an audio track first to export the full song.');
      return;
    }

    audio.pause();
    audio.loop = false;
    audio.currentTime = 0;
    audioEngine.seek(0);

    const started = await createAndStartRecorder('auto-full');
    if (!started) return;

    const handleEnded = () => {
      flushTimeoutRef.current = window.setTimeout(() => {
        stopRecording();
      }, 180);
    };

    audio.addEventListener('ended', handleEnded, { once: true });
    autoEndCleanupRef.current = () => {
      audio.removeEventListener('ended', handleEnded);
    };

    const played = await audioEngine.play();
    if (!played) {
      stopRecording();
      setError('Unable to start playback for auto-export. Tap Play to unlock audio first.');
    }
  }, [audioEngine, createAndStartRecorder, recordingMode, stopRecording]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return {
    recordingMode,
    isRecording: recordingMode !== 'idle',
    isFinalizing,
    elapsedSeconds,
    detectedFormat,
    error,
    startManualRecording,
    startAutoExportFullTrack,
    stopRecording,
    clearError,
  };
}
