import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackMetadata } from '../types/visualizer';
import { extractAudioTags } from '../utils/audioMetadata';

const ACCEPTED_EXTENSIONS = /\.(mp3|wav|ogg|m4a|aac|flac|opus|webm)$/i;

export interface AudioEngineState {
  track: TrackMetadata | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  error: string | null;
  audioContext: AudioContext | null;
  analyserNode: GainNode | null;
}

export interface LoadFileOptions {
  autoPlay?: boolean;
  initialTime?: number;
}

export interface AudioEngineControls extends AudioEngineState {
  loadFile: (file: File, options?: LoadFileOptions) => Promise<void>;
  play: () => Promise<boolean>;
  pause: () => void;
  togglePlay: () => Promise<void>;
  seek: (seconds: number) => void;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  clearError: () => void;
  ensureAudioReady: () => Promise<MediaStream | null>;
  getRecordingAudioStream: () => MediaStream | null;
  getAudioElement: () => HTMLAudioElement | null;
  getAccurateCurrentTime: () => number;
  getCurrentFile: () => File | null;
}

export function useAudioEngine(): AudioEngineControls {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserTapRef = useRef<GainNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const mediaDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const currentUrlRef = useRef<string | null>(null);
  const currentFileRef = useRef<File | null>(null);

  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  const [analyserNode, setAnalyserNode] = useState<GainNode | null>(null);

  const [track, setTrack] = useState<TrackMetadata | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create persistent HTMLAudioElement & initial AudioContext
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';
    audio.setAttribute('playsinline', 'true');
    audioRef.current = audio;

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };
    const handleLoadedMetadata = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const handleDurationChange = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);
    const handleEnded = () => {
      setIsPlaying(false);
    };
    const handleError = () => {
      setIsPlaying(false);
      setError('Unable to decode this audio file. Try MP3, WAV, OGG, or M4A.');
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('durationchange', handleDurationChange);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);

    // Pre-initialize AudioContext so Butterchurn can initialize immediately on mount
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const analyserTap = ctx.createGain();
        analyserTap.gain.value = 1;

        const monitorGain = ctx.createGain();
        monitorGain.gain.value = 1;
        monitorGain.connect(ctx.destination);

        const mediaDest = ctx.createMediaStreamDestination();

        audioCtxRef.current = ctx;
        analyserTapRef.current = analyserTap;
        monitorGainRef.current = monitorGain;
        mediaDestRef.current = mediaDest;

        setAudioContext(ctx);
        setAnalyserNode(analyserTap);
      }
    } catch {
      // Will retry inside user gesture via ensureAudioGraph
    }

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('durationchange', handleDurationChange);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
      audio.src = '';
      if (currentUrlRef.current) {
        URL.revokeObjectURL(currentUrlRef.current);
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const ensureAudioGraph = useCallback(async (): Promise<MediaStream | null> => {
    const audio = audioRef.current;
    if (!audio) return null;

    let ctx = audioCtxRef.current;
    if (!ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setError('Web Audio API is not supported in this browser.');
        return null;
      }
      ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      setAudioContext(ctx);
    }

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume failure outside gesture; will retry on next tap
      }
    }

    if (!analyserTapRef.current) {
      const tap = ctx.createGain();
      tap.gain.value = 1;
      analyserTapRef.current = tap;
      setAnalyserNode(tap);
    }

    if (!monitorGainRef.current) {
      const monitorGain = ctx.createGain();
      monitorGain.gain.value = isMuted ? 0 : volume;
      monitorGain.connect(ctx.destination);
      monitorGainRef.current = monitorGain;
    }

    if (!mediaDestRef.current && typeof ctx.createMediaStreamDestination === 'function') {
      try {
        mediaDestRef.current = ctx.createMediaStreamDestination();
      } catch {
        mediaDestRef.current = null;
      }
    }

    if (!sourceNodeRef.current) {
      const source = ctx.createMediaElementSource(audio);
      source.connect(analyserTapRef.current);
      source.connect(monitorGainRef.current);
      if (mediaDestRef.current) {
        source.connect(mediaDestRef.current);
      }
      sourceNodeRef.current = source;
    }

    return mediaDestRef.current?.stream ?? null;
  }, [isMuted, volume]);

  // Keep monitor gain synced with mute/volume state without altering recorded stream level
  useEffect(() => {
    const gainNode = monitorGainRef.current;
    const ctx = audioCtxRef.current;
    if (!gainNode || !ctx) return;
    const targetGain = isMuted ? 0 : volume;
    gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015);
  }, [volume, isMuted]);

  const loadFile = useCallback(
    async (file: File, options?: LoadFileOptions) => {
      const isAudioMime = file.type.startsWith('audio/');
      const isAcceptedExt = ACCEPTED_EXTENSIONS.test(file.name);
      if (!isAudioMime && !isAcceptedExt) {
        setError('Unsupported file type. Please choose an .mp3, .wav, .ogg, or .m4a audio file.');
        return;
      }

      const audio = audioRef.current;
      if (!audio) return;

      setError(null);
      audio.pause();
      currentFileRef.current = file;
      const [tags] = await Promise.all([
        extractAudioTags(file),
        ensureAudioGraph(),
      ]);

      if (currentUrlRef.current) {
        URL.revokeObjectURL(currentUrlRef.current);
      }

      const objectUrl = URL.createObjectURL(file);
      currentUrlRef.current = objectUrl;
      audio.src = objectUrl;
      const startPos =
        options?.initialTime && Number.isFinite(options.initialTime)
          ? Math.max(0, options.initialTime)
          : 0;
      audio.load();

      if (startPos > 0) {
        const applyInitialSeek = () => {
          const maxDur = Number.isFinite(audio.duration) ? audio.duration : startPos;
          audio.currentTime = Math.min(startPos, maxDur);
        };
        if (audio.readyState >= 1) {
          applyInitialSeek();
        } else {
          audio.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
        }
      }

      setCurrentTime(startPos);
      setDuration(0);
      setTrack({
        name: file.name,
        size: file.size,
        type: file.type || 'audio/mpeg',
        objectUrl,
        tags,
      });

      if (options?.autoPlay !== false) {
        try {
          await audio.play();
        } catch {
          // On strict mobile policies if triggered via non-gesture drop, user can tap Play
        }
      }
    },
    [ensureAudioGraph]
  );

  const play = useCallback(async (): Promise<boolean> => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return false;
    setError(null);
    await ensureAudioGraph();
    try {
      await audio.play();
      return true;
    } catch {
      setError('Playback blocked by browser. Tap Play to start audio.');
      return false;
    }
  }, [ensureAudioGraph]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    if (audio.paused) {
      await play();
    } else {
      pause();
    }
  }, [play, pause]);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    const clamped = Math.max(0, Math.min(seconds, Number.isFinite(audio.duration) ? audio.duration : seconds));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const setVolume = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    setVolumeState(clamped);
    if (clamped > 0) {
      setIsMuted(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const getRecordingAudioStream = useCallback((): MediaStream | null => {
    return mediaDestRef.current?.stream ?? null;
  }, []);

  const getAudioElement = useCallback((): HTMLAudioElement | null => {
    return audioRef.current;
  }, []);

  const getAccurateCurrentTime = useCallback((): number => {
    return audioRef.current?.currentTime ?? 0;
  }, []);

  const getCurrentFile = useCallback((): File | null => {
    return currentFileRef.current;
  }, []);

  return {
    track,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    error,
    audioContext,
    analyserNode,
    loadFile,
    play,
    pause,
    togglePlay,
    seek,
    setVolume,
    toggleMute,
    clearError,
    ensureAudioReady: ensureAudioGraph,
    getRecordingAudioStream,
    getAudioElement,
    getAccurateCurrentTime,
    getCurrentFile,
  };
}
