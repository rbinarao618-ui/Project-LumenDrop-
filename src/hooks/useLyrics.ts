import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GLSL_TEXT_EFFECT_CONFIG,
  DEFAULT_TEXT_ANIMATOR_CONFIG,
  type GlslTextEffectConfig,
  type LyricLine,
  type LyricsAnimationType,
  type LyricsCandidate,
  type LyricsSettings,
  type TextAnimatorConfig,
  type TrackMetadata,
} from '../types/visualizer';
import {
  markBackendApiUnavailable,
  shouldSkipBackendApi,
} from '../utils/butterchurnLoader';
import { searchLyricsStaticFallback } from '../utils/clientLyricsFallback';
import { parseLrc, parsePlainLyrics } from '../utils/lrcParser';

const LYRICS_SETTINGS_STORAGE_KEY = 'lumendrop_lyrics_settings_v1';

const SAMPLE_PREVIEW_LRC = `[00:00.20]<00:00.20>lumendrop <00:00.90>shader <00:01.55>lyrics <00:02.25>live <00:03.20>
[00:03.80]<00:03.80>brat <00:04.40>lime <00:05.00>karaoke <00:05.85>shaking <00:06.80>
[00:07.40]<00:07.40>custom <00:08.10>animator <00:08.95>driving <00:09.75>letters <00:10.70>
[00:11.30]<00:11.30>desktop <00:12.10>& <00:12.55>gles <00:13.20>glsl <00:13.95>shaders <00:15.10>`;

function createDefaultLyricsSettings(): LyricsSettings {
  return {
    enabled: true,
    style: 'cinematic',
    position: 'bottom',
    animation: 'classic',
    bratTheme: 'white',
    bratBgColor: '#ffffff',
    bratTextColor: 'auto',
    bratMirror: false,
    offsetMs: 0,
    holdDelayMs: 300,
    showTranslation: true,
    animator: { ...DEFAULT_TEXT_ANIMATOR_CONFIG },
    glslEffect: { ...DEFAULT_GLSL_TEXT_EFFECT_CONFIG },
  };
}

function sanitizeColorSetting(value: unknown, allowTransparentOrAuto: 'transparent' | 'auto', fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (trimmed === allowTransparentOrAuto) return trimmed;
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
  return fallback;
}

function loadInitialLyricsSettings(): LyricsSettings {
  const defaults = createDefaultLyricsSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(LYRICS_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LyricsSettings>;
    const validBratTheme =
      parsed.bratTheme === 'white' || parsed.bratTheme === 'green' || parsed.bratTheme === 'mirror'
        ? parsed.bratTheme
        : defaults.bratTheme;
    const fallbackBg = validBratTheme === 'green' ? '#8ace00' : '#ffffff';
    return {
      ...defaults,
      ...parsed,
      bratTheme: validBratTheme,
      bratBgColor: sanitizeColorSetting(parsed.bratBgColor, 'transparent', fallbackBg),
      bratTextColor: sanitizeColorSetting(parsed.bratTextColor, 'auto', 'auto'),
      bratMirror:
        typeof parsed.bratMirror === 'boolean'
          ? parsed.bratMirror
          : validBratTheme === 'mirror',
      offsetMs: 0,
      animator: {
        ...defaults.animator,
        ...(parsed.animator ?? {}),
      },
      glslEffect: {
        ...defaults.glslEffect,
        ...(parsed.glslEffect ?? {}),
      },
    };
  } catch {
    return defaults;
  }
}

export interface LyricsControls {
  candidates: LyricsCandidate[];
  selectedCandidate: LyricsCandidate | null;
  lines: LyricLine[];
  isSearching: boolean;
  searchError: string | null;
  searchQuery: string;
  settings: LyricsSettings;
  hasTranslation: boolean;
  hasNativeWordTags: boolean;
  isSamplePreview: boolean;
  setSearchQuery: (query: string) => void;
  searchLyrics: (overrideQuery?: string) => Promise<void>;
  fetchFromLrcLib: (artistOverride?: string, titleOverride?: string) => Promise<void>;
  fetchFromLrcRed: (artistOverride?: string, titleOverride?: string) => Promise<void>;
  selectCandidate: (id: string) => void;
  loadLocalLrcFile: (file: File) => Promise<void>;
  toggleSamplePreview: () => void;
  setAnimationType: (animation: LyricsAnimationType) => void;
  updateSettings: (patch: Partial<LyricsSettings>) => void;
  updateAnimator: (patch: Partial<TextAnimatorConfig>) => void;
  updateGlslEffect: (patch: Partial<GlslTextEffectConfig>) => void;
  clearLyrics: () => void;
}

interface UseLyricsProps {
  track: TrackMetadata | null;
  duration: number;
}

export function useLyrics({ track, duration }: UseLyricsProps): LyricsControls {
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [settings, setSettings] = useState<LyricsSettings>(loadInitialLyricsSettings);

  const abortRef = useRef<AbortController | null>(null);
  const lastAutoTrackUrlRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(LYRICS_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  const runSearch = useCallback(
    async (params: {
      q: string;
      title?: string;
      artist?: string;
      album?: string;
      duration?: number;
      source?: 'lrclib' | 'lrcred';
    }) => {
      const trimmed = params.q.trim();
      if (!trimmed) return;

      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      setIsSearching(true);
      setSearchError(null);

      try {
        let results: LyricsCandidate[] | null = null;
        if (!shouldSkipBackendApi()) {
          try {
            const url = new URL('/api/lyrics/search', window.location.origin);
            url.searchParams.set('q', trimmed);
            if (params.title) url.searchParams.set('title', params.title);
            if (params.artist) url.searchParams.set('artist', params.artist);
            if (params.album) url.searchParams.set('album', params.album);
            if (params.source) url.searchParams.set('source', params.source);
            if (params.duration && params.duration > 0) {
              url.searchParams.set('duration', String(Math.round(params.duration)));
            }

            const res = await fetch(url.toString(), { signal: controller.signal });
            const contentType = res.headers.get('content-type') || '';
            if (res.ok && contentType.includes('application/json')) {
              const data = (await res.json()) as { results?: LyricsCandidate[] };
              results = Array.isArray(data.results) ? data.results : [];
            } else {
              markBackendApiUnavailable();
            }
          } catch (err) {
            if ((err as Error).name === 'AbortError') throw err;
            markBackendApiUnavailable();
            // Fall back to direct browser CORS search (static GitHub Pages hosting)
          }
        }

        if (results === null) {
          results = await searchLyricsStaticFallback(
            {
              q: trimmed,
              title: params.title,
              artist: params.artist,
              album: params.album,
              duration: params.duration,
              source: params.source,
            },
            controller.signal
          );
        }

        setCandidates(results);
        if (results.length > 0) {
          const firstSynced = results.find((r) => r.isSynced) ?? results[0];
          setSelectedId(firstSynced.id);
        } else {
          setSelectedId(null);
          setSearchError(
            params.source === 'lrclib'
              ? 'No matching lyrics found on LRCLIB for this Artist & Title.'
              : params.source === 'lrcred'
              ? 'No matching lyrics found on LRC.red for this track.'
              : 'No matching lyrics found on LRClib, LRC.red, Netease, or Kugou.'
          );
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setSearchError(err instanceof Error ? err.message : 'Unable to fetch lyrics.');
      } finally {
        if (abortRef.current === controller) {
          setIsSearching(false);
        }
      }
    },
    []
  );

  // Auto-search when a new audio track is loaded
  useEffect(() => {
    if (!track) {
      setCandidates((prev) => prev.filter((c) => c.id === 'sample-preview'));
      setSelectedId((prev) => (prev === 'sample-preview' ? prev : null));
      setSearchQuery('');
      setSearchError(null);
      lastAutoTrackUrlRef.current = null;
      return;
    }

    if (lastAutoTrackUrlRef.current === track.objectUrl) return;
    lastAutoTrackUrlRef.current = track.objectUrl;

    const title = track.tags?.title || '';
    const artist = track.tags?.artist || '';
    const initialQuery = [artist, title].filter(Boolean).join(' ').trim() || track.name;
    setSearchQuery(initialQuery);
    setSettings((prev) => ({ ...prev, offsetMs: 0 }));

    void runSearch({
      q: initialQuery,
      title,
      artist,
      album: track.tags?.album,
      duration,
    });
  }, [track, duration, runSearch]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const searchLyrics = useCallback(
    async (overrideQuery?: string) => {
      const q = (overrideQuery ?? searchQuery).trim();
      if (!q) return;
      await runSearch({ q, duration });
    },
    [duration, runSearch, searchQuery]
  );

  const fetchFromLrcLib = useCallback(
    async (artistOverride?: string, titleOverride?: string) => {
      const artist = (artistOverride ?? track?.tags?.artist ?? '').trim();
      const title = (titleOverride ?? track?.tags?.title ?? '').trim();
      const q = [artist, title].filter(Boolean).join(' ').trim() || searchQuery.trim();
      if (!q) return;

      setSearchQuery(q);
      await runSearch({
        q,
        title,
        artist,
        album: track?.tags?.album,
        duration,
        source: 'lrclib',
      });
    },
    [duration, runSearch, searchQuery, track]
  );

  const fetchFromLrcRed = useCallback(
    async (artistOverride?: string, titleOverride?: string) => {
      const artist = (artistOverride ?? track?.tags?.artist ?? '').trim();
      const title = (titleOverride ?? track?.tags?.title ?? '').trim();
      const q = [artist, title].filter(Boolean).join(' ').trim() || searchQuery.trim();
      if (!q) return;

      setSearchQuery(q);
      await runSearch({
        q,
        title,
        artist,
        duration,
        source: 'lrcred',
      });
    },
    [duration, runSearch, searchQuery, track]
  );

  const selectCandidate = useCallback((id: string) => {
    setSelectedId(id);
    setSettings((prev) => ({ ...prev, enabled: true }));
  }, []);

  const loadLocalLrcFile = useCallback(async (file: File) => {
    const content = await file.text();
    const isSynced = /(?:!)?\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(content);
    const localCandidate: LyricsCandidate = {
      id: `local-${Date.now()}`,
      source: 'local',
      title: file.name.replace(/\.[^/.]+$/, ''),
      artist: 'Local LRC File',
      syncedLyrics: isSynced ? content : null,
      plainLyrics: isSynced ? null : content,
      isSynced,
    };

    setCandidates((prev) => [localCandidate, ...prev.filter((c) => c.source !== 'local')]);
    setSelectedId(localCandidate.id);
    setSearchError(null);
    setSettings((prev) => ({ ...prev, enabled: true, offsetMs: 0 }));
  }, []);

  const toggleSamplePreview = useCallback(() => {
    setCandidates((prev) => {
      const hasSample = prev.some((c) => c.id === 'sample-preview');
      if (hasSample) {
        return prev.filter((c) => c.id !== 'sample-preview');
      }
      const sample: LyricsCandidate = {
        id: 'sample-preview',
        source: 'local',
        title: 'Animation Preview Loop',
        artist: 'LumenDrop Sample',
        duration: 16,
        syncedLyrics: SAMPLE_PREVIEW_LRC,
        plainLyrics: null,
        isSynced: true,
      };
      return [sample, ...prev];
    });
    setSelectedId((prev) => (prev === 'sample-preview' ? null : 'sample-preview'));
    setSearchError(null);
    setSettings((prev) => ({ ...prev, enabled: true, offsetMs: 0 }));
  }, []);

  const updateSettings = useCallback((patch: Partial<LyricsSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const setAnimationType = useCallback((animation: LyricsAnimationType) => {
    setSettings((prev) => {
      // Automatically pair tasteful default GLSL shader when switching modes if user isn't on a custom shader
      let nextGlslPreset = prev.glslEffect.presetId;
      if (prev.glslEffect.presetId !== 'custom') {
        if (animation === 'brat') nextGlslPreset = 'bratAcid';
        else if (animation === 'karaoke') nextGlslPreset = 'karaokeNeon';
        else if (animation === 'shaking') nextGlslPreset = 'chromaticShake';
        else if (animation === 'classic') nextGlslPreset = 'none';
      }
      return {
        ...prev,
        animation,
        glslEffect: {
          ...prev.glslEffect,
          presetId: nextGlslPreset,
        },
      };
    });
  }, []);

  const updateAnimator = useCallback((patch: Partial<TextAnimatorConfig>) => {
    setSettings((prev) => ({
      ...prev,
      animator: { ...prev.animator, ...patch },
    }));
  }, []);

  const updateGlslEffect = useCallback((patch: Partial<GlslTextEffectConfig>) => {
    setSettings((prev) => ({
      ...prev,
      glslEffect: { ...prev.glslEffect, ...patch },
    }));
  }, []);

  const clearLyrics = useCallback(() => {
    setSelectedId(null);
  }, []);

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.id === selectedId) ?? null,
    [candidates, selectedId]
  );

  const isSamplePreview = selectedCandidate?.id === 'sample-preview';

  const lines = useMemo<LyricLine[]>(() => {
    if (!selectedCandidate) return [];
    if (selectedCandidate.syncedLyrics) {
      return parseLrc(
        selectedCandidate.syncedLyrics,
        selectedCandidate.translatedLyrics,
        selectedCandidate.duration ?? duration
      );
    }
    if (selectedCandidate.plainLyrics) {
      return parsePlainLyrics(selectedCandidate.plainLyrics, duration);
    }
    return [];
  }, [selectedCandidate, duration]);

  const hasTranslation = useMemo(
    () => lines.some((l) => Boolean(l.translation)),
    [lines]
  );

  const hasNativeWordTags = useMemo(
    () => lines.some((l) => l.words.length > 0 && l.isSyntheticWords === false),
    [lines]
  );

  return {
    candidates,
    selectedCandidate,
    lines,
    isSearching,
    searchError,
    searchQuery,
    settings,
    hasTranslation,
    hasNativeWordTags,
    isSamplePreview,
    setSearchQuery,
    searchLyrics,
    fetchFromLrcLib,
    fetchFromLrcRed,
    selectCandidate,
    loadLocalLrcFile,
    toggleSamplePreview,
    setAnimationType,
    updateSettings,
    updateAnimator,
    updateGlslEffect,
    clearLyrics,
  };
}
