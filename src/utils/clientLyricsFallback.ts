import type { LyricsCandidate } from '../types/visualizer';

const VALID_ISRC_REGEX = /^[A-Za-z0-9]{12}$/;
const LRC_RED_CONTACT_EMAIL = 'rbinarao618@gmail.com';
const REQUEST_TIMEOUT_MS = 6500;

interface LrcLibItem {
  id?: number;
  trackName?: string;
  name?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

interface LrcRedSearchHit {
  isrc?: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  byModel?: boolean;
}

function getBrowserClientId(): string {
  const siteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://ais-pre-5hs3ngig5bcrbuefpmux6d-428867684746.asia-northeast1.run.app';
  return `LumenDrop/1.0 (+${siteUrl}; ${LRC_RED_CONTACT_EMAIL})`;
}

async function fetchTextBrowser(
  url: string,
  options?: { headers?: Record<string, string>; signal?: AbortSignal }
): Promise<string> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: options?.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    window.clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onParentAbort);
  }
}

async function fetchJsonBrowser<T>(
  url: string,
  options?: { headers?: Record<string, string>; signal?: AbortSignal }
): Promise<T> {
  const text = await fetchTextBrowser(url, options);
  return JSON.parse(text) as T;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function extractPlainLyricsFromTtml(ttml: string): string | null {
  const bodyMatch = ttml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const scope = bodyMatch ? bodyMatch[1] : ttml;
  const paragraphs = Array.from(scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi));
  if (paragraphs.length === 0) return null;

  const lines: string[] = [];
  for (const p of paragraphs) {
    const text = decodeXmlEntities(p[1].replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (text) lines.push(text);
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

async function searchLrcLibDirect(
  params: {
    q: string;
    title?: string;
    artist?: string;
    album?: string;
    duration?: number;
  },
  signal?: AbortSignal
): Promise<LyricsCandidate[]> {
  const candidates: LyricsCandidate[] = [];
  const tasks: Array<Promise<void>> = [];

  if (params.title && params.artist) {
    const getUrl = new URL('https://lrclib.net/api/get');
    getUrl.searchParams.set('track_name', params.title);
    getUrl.searchParams.set('artist_name', params.artist);
    if (params.album) getUrl.searchParams.set('album_name', params.album);
    if (params.duration && params.duration > 0) {
      getUrl.searchParams.set('duration', String(Math.round(params.duration)));
    }

    tasks.push(
      fetchJsonBrowser<LrcLibItem>(getUrl.toString(), { signal })
        .then((item) => {
          if (item && (item.syncedLyrics || item.plainLyrics)) {
            candidates.push({
              id: `lrclib-${item.id ?? 'exact'}`,
              source: 'lrclib',
              title: item.trackName || item.name || params.title || params.q,
              artist: item.artistName || params.artist || 'Unknown Artist',
              album: item.albumName,
              duration: item.duration,
              syncedLyrics: item.syncedLyrics ?? null,
              plainLyrics: item.plainLyrics ?? null,
              isSynced: Boolean(item.syncedLyrics),
            });
          }
        })
        .catch(() => {
          // Ignore 404 miss on exact endpoint
        })
    );
  }

  const searchQuery = params.q.trim() || `${params.artist ?? ''} ${params.title ?? ''}`.trim();
  if (searchQuery) {
    const searchUrl = new URL('https://lrclib.net/api/search');
    searchUrl.searchParams.set('q', searchQuery);
    tasks.push(
      fetchJsonBrowser<LrcLibItem[]>(searchUrl.toString(), { signal })
        .then((items) => {
          if (!Array.isArray(items)) return;
          for (const item of items.slice(0, 8)) {
            if (!item.syncedLyrics && !item.plainLyrics) continue;
            const id = `lrclib-${item.id ?? `${item.trackName}-${item.artistName}`}`;
            if (candidates.some((c) => c.id === id)) continue;
            candidates.push({
              id,
              source: 'lrclib',
              title: item.trackName || item.name || searchQuery,
              artist: item.artistName || 'Unknown Artist',
              album: item.albumName,
              duration: item.duration,
              syncedLyrics: item.syncedLyrics ?? null,
              plainLyrics: item.plainLyrics ?? null,
              isSynced: Boolean(item.syncedLyrics),
            });
          }
        })
        .catch(() => {
          // Ignore transient network errors
        })
    );
  }

  await Promise.allSettled(tasks);
  return candidates;
}

async function searchLrcRedDirect(
  params: {
    q: string;
    title?: string;
    artist?: string;
    duration?: number;
  },
  signal?: AbortSignal
): Promise<LyricsCandidate[]> {
  const query = params.q.trim() || `${params.artist ?? ''} ${params.title ?? ''}`.trim();
  if (!query) return [];

  // Browsers cannot set User-Agent, so LRC.red explicitly accepts X-Client-ID with app, URL, and email
  const headers = {
    'X-Client-ID': getBrowserClientId(),
  };

  const searchUrl = new URL('https://lrc.red/search.json');
  searchUrl.searchParams.set('q', query);

  const searchRes = await fetchJsonBrowser<{ hits?: LrcRedSearchHit[] }>(
    searchUrl.toString(),
    { headers, signal }
  );

  const rawHits = Array.isArray(searchRes?.hits) ? searchRes.hits : [];
  const validHits = rawHits.filter(
    (hit): hit is LrcRedSearchHit & { isrc: string } =>
      typeof hit.isrc === 'string' && VALID_ISRC_REGEX.test(hit.isrc)
  );
  if (validHits.length === 0) return [];

  const sortedHits = [...validHits].sort((a, b) => {
    const scoreHit = (h: LrcRedSearchHit): number => {
      let s = h.byModel ? 0 : 10;
      if (params.duration && params.duration > 0 && h.duration && h.duration > 0) {
        const diff = Math.abs(h.duration - params.duration);
        if (diff <= 3) s += 20;
        else if (diff <= 8) s += 10;
        else if (diff > 25) s -= 15;
      }
      return s;
    };
    return scoreHit(b) - scoreHit(a);
  });

  const results = await Promise.allSettled(
    sortedHits.slice(0, 4).map(async (hit): Promise<LyricsCandidate | null> => {
      const safeIsrc = encodeURIComponent(hit.isrc);
      let syncedLrc: string | null = null;
      let plainLrc: string | null = null;

      try {
        const lrcText = (
          await fetchTextBrowser(`https://lrc.red/s/${safeIsrc}.lrc`, { headers, signal })
        ).trim();
        if (lrcText) {
          if (/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(lrcText)) {
            syncedLrc = lrcText;
          } else {
            plainLrc = lrcText;
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        try {
          const ttmlText = await fetchTextBrowser(`https://lrc.red/s/${safeIsrc}.ttml`, {
            headers,
            signal,
          });
          plainLrc = extractPlainLyricsFromTtml(ttmlText);
        } catch {
          return null;
        }
      }

      if (!syncedLrc && !plainLrc) return null;

      return {
        id: `lrcred-${hit.isrc}`,
        source: 'lrcred',
        sourceUrl: `https://lrc.red/s/${safeIsrc}`,
        title: hit.title || query,
        artist: hit.artist || 'Unknown Artist',
        album: hit.album || undefined,
        duration: typeof hit.duration === 'number' ? Math.round(hit.duration) : undefined,
        syncedLyrics: syncedLrc,
        plainLyrics: plainLrc,
        isSynced: Boolean(syncedLrc),
      };
    })
  );

  return results
    .filter(
      (res): res is PromiseFulfilledResult<LyricsCandidate | null> =>
        res.status === 'fulfilled' && res.value !== null
    )
    .map((res) => res.value as LyricsCandidate);
}

function rankCandidates(
  candidates: LyricsCandidate[],
  targetDuration?: number,
  targetTitle?: string,
  targetArtist?: string
): LyricsCandidate[] {
  const normTitle = targetTitle?.toLowerCase().trim() ?? '';
  const normArtist = targetArtist?.toLowerCase().trim() ?? '';

  return [...candidates].sort((a, b) => {
    const score = (c: LyricsCandidate): number => {
      let s = 0;
      if (c.isSynced) s += 100;
      if (
        c.syncedLyrics &&
        /(?:!\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]|\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\].*<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>)/.test(
          c.syncedLyrics
        )
      ) {
        s += 15;
      }
      if (c.source === 'lrcred' || c.source === 'lrclib') s += 12;
      if (normTitle && c.title.toLowerCase().includes(normTitle)) s += 25;
      if (normArtist && c.artist.toLowerCase().includes(normArtist)) s += 20;

      if (targetDuration && targetDuration > 0 && c.duration && c.duration > 0) {
        const diff = Math.abs(c.duration - targetDuration);
        if (diff <= 3) s += 30;
        else if (diff <= 8) s += 15;
        else if (diff > 25) s -= 20;
      }
      return s;
    };

    return score(b) - score(a);
  });
}

export async function searchLyricsStaticFallback(
  params: {
    q: string;
    title?: string;
    artist?: string;
    album?: string;
    duration?: number;
    source?: 'lrclib' | 'lrcred';
  },
  signal?: AbortSignal
): Promise<LyricsCandidate[]> {
  const lrclibOnly = params.source === 'lrclib';
  const lrcredOnly = params.source === 'lrcred';
  const runBoth = !lrclibOnly && !lrcredOnly;

  const [lrclibRes, lrcredRes] = await Promise.allSettled([
    runBoth || lrclibOnly ? searchLrcLibDirect(params, signal) : Promise.resolve([]),
    runBoth || lrcredOnly ? searchLrcRedDirect(params, signal) : Promise.resolve([]),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const all: LyricsCandidate[] = [];
  if (lrclibRes.status === 'fulfilled') all.push(...lrclibRes.value);
  if (lrcredRes.status === 'fulfilled') all.push(...lrcredRes.value);

  return rankCandidates(all, params.duration, params.title, params.artist);
}
