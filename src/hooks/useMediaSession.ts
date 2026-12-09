import { useEffect } from 'react';
import type { TrackMetadata } from '../types/visualizer';

interface UseMediaSessionProps {
  track: TrackMetadata | null;
  artist?: string;
  title?: string;
  presetName?: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (seconds: number) => void;
  onPrevPreset: () => void;
  onNextPreset: () => void;
}

export function useMediaSession({
  track,
  artist,
  title,
  presetName,
  isPlaying,
  currentTime,
  duration,
  onPlay,
  onPause,
  onSeek,
  onPrevPreset,
  onNextPreset,
}: UseMediaSessionProps) {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    if (!track) {
      ms.metadata = null;
      ms.playbackState = 'none';
      return;
    }

    const displayTitle = title?.trim() || track.name;
    const displayArtist = artist?.trim() || 'LumenDrop';
    const displayAlbum = presetName ? `Preset: ${presetName}` : 'LumenDrop Visualizer';

    try {
      ms.metadata = new MediaMetadata({
        title: displayTitle,
        artist: displayArtist,
        album: displayAlbum,
        artwork: [
          { src: './pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: './pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    } catch {
      // Ignore MediaMetadata failures in restricted environments
    }

    ms.playbackState = isPlaying ? 'playing' : 'paused';
  }, [artist, isPlaying, presetName, title, track]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!track || !Number.isFinite(duration) || duration <= 0 || !ms.setPositionState) {
      return;
    }

    try {
      ms.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.max(0, Math.min(duration, currentTime)),
      });
    } catch {
      // Ignore out-of-range position updates during seeks
    }
  }, [currentTime, duration, track]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    const bind = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action on this browser/OS
      }
    };

    bind('play', () => onPlay());
    bind('pause', () => onPause());
    bind('stop', () => {
      onPause();
      onSeek(0);
    });
    bind('seekbackward', (details) => {
      const offset = details.seekOffset ?? 10;
      onSeek(Math.max(0, currentTime - offset));
    });
    bind('seekforward', (details) => {
      const offset = details.seekOffset ?? 10;
      const cap = duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
      onSeek(Math.min(cap, currentTime + offset));
    });
    bind('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        onSeek(details.seekTime);
      }
    });
    bind('previoustrack', () => onPrevPreset());
    bind('nexttrack', () => onNextPreset());

    return () => {
      const actions: MediaSessionAction[] = [
        'play',
        'pause',
        'stop',
        'seekbackward',
        'seekforward',
        'seekto',
        'previoustrack',
        'nexttrack',
      ];
      for (const action of actions) {
        bind(action, null);
      }
    };
  }, [currentTime, duration, onNextPreset, onPause, onPlay, onPrevPreset, onSeek]);
}
