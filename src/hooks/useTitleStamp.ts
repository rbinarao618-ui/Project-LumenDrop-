import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ButterchurnVisualizer } from 'butterchurn';
import type { StampMode, TrackMetadata } from '../types/visualizer';
import { parseStampFieldsFromFilename } from '../utils/audioMetadata';

export interface TitleStampControls {
  artist: string;
  title: string;
  stampMode: StampMode;
  autoStamp: boolean;
  setArtist: (value: string) => void;
  setTitle: (value: string) => void;
  setStampMode: (mode: StampMode) => void;
  setAutoStamp: (enabled: boolean) => void;
  stampBoth: () => void;
  stampArtist: () => void;
  stampTitle: () => void;
}

interface UseTitleStampProps {
  visualizerRef: MutableRefObject<ButterchurnVisualizer | null>;
  track: TrackMetadata | null;
  isPlaying: boolean;
  currentPresetName: string | null;
  onStampTriggered?: (text: string) => void;
}

export function useTitleStamp({
  visualizerRef,
  track,
  isPlaying,
  currentPresetName,
  onStampTriggered,
}: UseTitleStampProps): TitleStampControls {
  const [artist, setArtist] = useState('');
  const [title, setTitle] = useState('');
  const [stampMode, setStampMode] = useState<StampMode>('stacked');
  const [autoStamp, setAutoStamp] = useState(true);

  const staggerTimerRef = useRef<number | null>(null);
  const lastTrackUrlRef = useRef<string | null>(null);
  const pendingTrackStartStampRef = useRef(false);
  const prevPresetNameRef = useRef<string | null>(currentPresetName);

  const clearStaggerTimer = useCallback(() => {
    if (staggerTimerRef.current !== null) {
      window.clearTimeout(staggerTimerRef.current);
      staggerTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearStaggerTimer();
    };
  }, [clearStaggerTimer]);

  // Auto-parse filename ("Artist - Track Name.mp3") when a new audio track is uploaded
  useEffect(() => {
    if (!track) {
      lastTrackUrlRef.current = null;
      pendingTrackStartStampRef.current = false;
      return;
    }
    if (lastTrackUrlRef.current === track.objectUrl) return;
    lastTrackUrlRef.current = track.objectUrl;

    const parsed = parseStampFieldsFromFilename(track.name);
    setArtist(parsed.artist);
    setTitle(parsed.title);
    pendingTrackStartStampRef.current = true;
  }, [track]);

  const stampText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      const visualizer = visualizerRef.current;
      if (!trimmed) return;
      if (visualizer) {
        visualizer.launchSongTitleAnim(trimmed);
      }
      onStampTriggered?.(trimmed);
    },
    [onStampTriggered, visualizerRef]
  );

  const stampArtist = useCallback(() => {
    clearStaggerTimer();
    stampText(artist);
  }, [artist, clearStaggerTimer, stampText]);

  const stampTitle = useCallback(() => {
    clearStaggerTimer();
    stampText(title);
  }, [clearStaggerTimer, stampText, title]);

  const stampBoth = useCallback(() => {
    clearStaggerTimer();
    const cleanArtist = artist.trim();
    const cleanTitle = title.trim();

    if (!cleanArtist && !cleanTitle) return;

    if (stampMode === 'stacked') {
      if (cleanArtist && cleanTitle) {
        stampText(`${cleanArtist}\n${cleanTitle}`);
      } else {
        stampText(cleanArtist || cleanTitle);
      }
      return;
    }

    // Staggered Sequence: Artist first, then Song Title 1.2 seconds later
    if (cleanArtist && cleanTitle) {
      stampText(cleanArtist);
      staggerTimerRef.current = window.setTimeout(() => {
        stampText(cleanTitle);
        staggerTimerRef.current = null;
      }, 1200);
    } else {
      stampText(cleanArtist || cleanTitle);
    }
  }, [artist, clearStaggerTimer, stampMode, stampText, title]);

  // Auto-stamp on track start
  useEffect(() => {
    if (!autoStamp || !isPlaying || !pendingTrackStartStampRef.current) return;
    if (!artist.trim() && !title.trim()) return;

    pendingTrackStartStampRef.current = false;
    const timer = window.setTimeout(() => {
      stampBoth();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [autoStamp, isPlaying, artist, title, stampBoth]);

  // Auto-stamp on preset change
  useEffect(() => {
    if (prevPresetNameRef.current === currentPresetName) return;
    prevPresetNameRef.current = currentPresetName;

    if (!autoStamp) return;
    if (!artist.trim() && !title.trim()) return;

    const timer = window.setTimeout(() => {
      stampBoth();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [currentPresetName, autoStamp, artist, title, stampBoth]);

  return {
    artist,
    title,
    stampMode,
    autoStamp,
    setArtist,
    setTitle,
    setStampMode,
    setAutoStamp,
    stampBoth,
    stampArtist,
    stampTitle,
  };
}
