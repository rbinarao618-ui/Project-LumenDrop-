import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface LyricsCandidate {
  id: string;
  source: 'lrclib' | 'lrcred' | 'netease' | 'kugou';
  sourceUrl?: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  translatedLyrics?: string | null;
  isSynced: boolean;
}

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

interface NeteaseSong {
  id: number;
  name: string;
  dt?: number;
  duration?: number;
  ar?: Array<{ name?: string }>;
  artists?: Array<{ name?: string }>;
  al?: { name?: string };
  album?: { name?: string };
}

interface KugouSongInfo {
  hash?: string;
  songname?: string;
  singername?: string;
  album_name?: string;
  duration?: number;
}

const REQUEST_TIMEOUT_MS = 6500;
const CONVERTED_PRESETS_DIR = path.resolve(
  __dirname,
  'node_modules/butterchurn-presets/presets/converted'
);

interface PresetCatalogIndex {
  names: string[];
  fileByName: Map<string, string>;
}

let cachedPresetCatalog: PresetCatalogIndex | null = null;

function getPresetCatalogIndex(): PresetCatalogIndex {
  if (cachedPresetCatalog) {
    return cachedPresetCatalog;
  }

  const fileByName = new Map<string, string>();
  const names: string[] = [];

  if (fs.existsSync(CONVERTED_PRESETS_DIR)) {
    const entries = fs.readdirSync(CONVERTED_PRESETS_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const presetName = entry.name.slice(0, -5);
      fileByName.set(presetName, path.join(CONVERTED_PRESETS_DIR, entry.name));
      names.push(presetName);
    }
    names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }

  cachedPresetCatalog = { names, fileByName };
  return cachedPresetCatalog;
}

async function fetchTextWithTimeout(url: string, init?: RequestInit): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit): Promise<T> {
  const text = await fetchTextWithTimeout(url, init);
  return JSON.parse(text) as T;
}

interface LrcRedSearchHit {
  isrc?: string;
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  duration?: number;
  byModel?: boolean;
}

const VALID_ISRC_REGEX = /^[A-Za-z0-9]{12}$/;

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

const DEFAULT_APP_URL =
  'https://ais-pre-5hs3ngig5bcrbuefpmux6d-428867684746.asia-northeast1.run.app';
const LRC_RED_CONTACT_EMAIL = 'rbinarao618@gmail.com';

function getLrcRedClientId(): string {
  const rawUrl = process.env.APP_URL?.trim();
  const appUrl =
    rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : DEFAULT_APP_URL;
  return `LumenDrop/1.0 (+${appUrl}; ${LRC_RED_CONTACT_EMAIL})`;
}

async function searchLrcRed(params: {
  q: string;
  title: string;
  artist: string;
  duration?: number;
}): Promise<LyricsCandidate[]> {
  const query = params.q || `${params.artist} ${params.title}`.trim();
  if (!query) return [];

  const clientId = getLrcRedClientId();
  const headers = {
    'User-Agent': clientId,
    'X-Client-ID': clientId,
  };

  const searchUrl = new URL('https://lrc.red/search.json');
  searchUrl.searchParams.set('q', query);

  const searchRes = await fetchJsonWithTimeout<{ hits?: LrcRedSearchHit[] }>(
    searchUrl.toString(),
    { headers }
  );

  const rawHits = Array.isArray(searchRes?.hits) ? searchRes.hits : [];
  const validHits = rawHits.filter(
    (hit): hit is LrcRedSearchHit & { isrc: string } =>
      typeof hit.isrc === 'string' && VALID_ISRC_REGEX.test(hit.isrc)
  );
  if (validHits.length === 0) return [];

  // Prioritize closer duration matches and non-model-generated entries first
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
      const lrcUrl = `https://lrc.red/s/${safeIsrc}.lrc`;
      let syncedLrc: string | null = null;
      let plainLrc: string | null = null;

      try {
        const lrcText = (await fetchTextWithTimeout(lrcUrl, { headers })).trim();
        if (lrcText) {
          const hasTimestamps = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(lrcText);
          if (hasTimestamps) {
            syncedLrc = lrcText;
          } else {
            plainLrc = lrcText;
          }
        }
      } catch {
        // Untimed tracks on LRC.red return 404 for .lrc; fall back to .ttml plain text
        try {
          const ttmlText = await fetchTextWithTimeout(
            `https://lrc.red/s/${safeIsrc}.ttml`,
            { headers }
          );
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

async function searchLrcLib(params: {
  q: string;
  title: string;
  artist: string;
  album: string;
  duration?: number;
}): Promise<LyricsCandidate[]> {
  const candidates: LyricsCandidate[] = [];
  const headers = {
    'User-Agent': 'LumenDrop/1.0 (WebGL MilkDrop Visualizer)',
  };

  const tasks: Array<Promise<void>> = [];

  // Exact match lookup when title & artist are provided
  if (params.title && params.artist) {
    const getUrl = new URL('https://lrclib.net/api/get');
    getUrl.searchParams.set('track_name', params.title);
    getUrl.searchParams.set('artist_name', params.artist);
    if (params.album) getUrl.searchParams.set('album_name', params.album);
    if (params.duration && params.duration > 0) {
      getUrl.searchParams.set('duration', String(Math.round(params.duration)));
    }

    tasks.push(
      fetchJsonWithTimeout<LrcLibItem>(getUrl.toString(), { headers })
        .then((item) => {
          if (item && (item.syncedLyrics || item.plainLyrics)) {
            candidates.push({
              id: `lrclib-${item.id ?? 'exact'}`,
              source: 'lrclib',
              title: item.trackName || item.name || params.title,
              artist: item.artistName || params.artist,
              album: item.albumName,
              duration: item.duration,
              syncedLyrics: item.syncedLyrics ?? null,
              plainLyrics: item.plainLyrics ?? null,
              isSynced: Boolean(item.syncedLyrics),
            });
          }
        })
        .catch(() => {
          // 404 or miss on exact match is expected
        })
    );
  }

  // Broad search
  const searchQuery = params.q || `${params.artist} ${params.title}`.trim();
  if (searchQuery) {
    const searchUrl = new URL('https://lrclib.net/api/search');
    searchUrl.searchParams.set('q', searchQuery);

    tasks.push(
      fetchJsonWithTimeout<LrcLibItem[]>(searchUrl.toString(), { headers })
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
          // Ignore transient LRClib search error
        })
    );
  }

  await Promise.allSettled(tasks);
  return candidates;
}

async function searchNetease(query: string): Promise<LyricsCandidate[]> {
  if (!query) return [];

  const neteaseHeaders = {
    Referer: 'https://music.163.com/',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Cookie: 'os=pc; appver=2.9.7',
  };

  const searchRes = await fetchJsonWithTimeout<{
    result?: { songs?: NeteaseSong[] };
  }>('https://music.163.com/api/cloudsearch/pc', {
    method: 'POST',
    headers: {
      ...neteaseHeaders,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      s: query,
      type: '1',
      limit: '5',
      offset: '0',
    }),
  });

  const songs = searchRes?.result?.songs ?? [];
  if (songs.length === 0) return [];

  const lyricResults = await Promise.allSettled(
    songs.slice(0, 4).map(async (song): Promise<LyricsCandidate | null> => {
      const lyricData = await fetchJsonWithTimeout<{
        lrc?: { lyric?: string };
        tlyric?: { lyric?: string };
      }>(`https://music.163.com/api/song/lyric?id=${song.id}&lv=1&kv=1&tv=-1`, {
        headers: neteaseHeaders,
      });

      const rawLrc = lyricData?.lrc?.lyric?.trim() || null;
      if (!rawLrc) return null;

      const hasTimestamps = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(rawLrc);
      const artistNames = (song.ar ?? song.artists ?? [])
        .map((a) => a.name)
        .filter(Boolean)
        .join(', ');
      const durationMs = song.dt ?? song.duration;

      return {
        id: `netease-${song.id}`,
        source: 'netease',
        title: song.name,
        artist: artistNames || 'Unknown Artist',
        album: song.al?.name ?? song.album?.name,
        duration: durationMs ? Math.round(durationMs / 1000) : undefined,
        syncedLyrics: hasTimestamps ? rawLrc : null,
        plainLyrics: hasTimestamps ? null : rawLrc,
        translatedLyrics: lyricData?.tlyric?.lyric?.trim() || null,
        isSynced: hasTimestamps,
      };
    })
  );

  return lyricResults
    .filter(
      (res): res is PromiseFulfilledResult<LyricsCandidate | null> =>
        res.status === 'fulfilled' && res.value !== null
    )
    .map((res) => res.value as LyricsCandidate);
}

async function searchKugou(query: string): Promise<LyricsCandidate[]> {
  if (!query) return [];

  const searchUrl = new URL('https://mobileservice.kugou.com/api/v3/search/song');
  searchUrl.searchParams.set('keyword', query);
  searchUrl.searchParams.set('pagesize', '4');

  const songSearch = await fetchJsonWithTimeout<{
    data?: { info?: KugouSongInfo[] };
  }>(searchUrl.toString());

  const songs = songSearch?.data?.info ?? [];
  if (songs.length === 0) return [];

  const results = await Promise.allSettled(
    songs.slice(0, 3).map(async (song): Promise<LyricsCandidate | null> => {
      if (!song.hash) return null;

      const krSearchUrl = new URL('https://krcs.kugou.com/search');
      krSearchUrl.searchParams.set('ver', '1');
      krSearchUrl.searchParams.set('man', 'yes');
      krSearchUrl.searchParams.set('client', 'mobi');
      krSearchUrl.searchParams.set('keyword', song.songname || query);
      if (song.duration) {
        krSearchUrl.searchParams.set('duration', String(song.duration * 1000));
      }
      krSearchUrl.searchParams.set('hash', song.hash);

      const krData = await fetchJsonWithTimeout<{
        candidates?: Array<{ id?: string; accesskey?: string; duration?: number }>;
      }>(krSearchUrl.toString());

      const best = krData?.candidates?.[0];
      if (!best?.id || !best?.accesskey) return null;

      const dlUrl = new URL('https://lyrics.kugou.com/download');
      dlUrl.searchParams.set('ver', '1');
      dlUrl.searchParams.set('client', 'pc');
      dlUrl.searchParams.set('id', best.id);
      dlUrl.searchParams.set('accesskey', best.accesskey);
      dlUrl.searchParams.set('fmt', 'lrc');
      dlUrl.searchParams.set('charset', 'utf8');

      const dlData = await fetchJsonWithTimeout<{ content?: string }>(dlUrl.toString());
      if (!dlData?.content) return null;

      const decodedLrc = Buffer.from(dlData.content, 'base64').toString('utf8').trim();
      if (!decodedLrc) return null;

      const hasTimestamps = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(decodedLrc);

      return {
        id: `kugou-${song.hash}`,
        source: 'kugou',
        title: song.songname || query,
        artist: song.singername || 'Unknown Artist',
        album: song.album_name || undefined,
        duration: song.duration,
        syncedLyrics: hasTimestamps ? decodedLrc : null,
        plainLyrics: hasTimestamps ? null : decodedLrc,
        isSynced: hasTimestamps,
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
        (/(?:!\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]|\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\].*<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>)/.test(
          c.syncedLyrics
        ))
      ) {
        s += 15;
      }
      if (c.source === 'lrcred') s += 12;
      if (c.source === 'lrclib') s += 12;
      if (c.source === 'netease') s += 10;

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

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/lyrics/health', (_req: Request, res: Response) => {
    res.json({ ok: true, providers: ['lrclib', 'lrcred', 'netease', 'kugou'] });
  });

  app.get('/api/presets', (_req: Request, res: Response) => {
    const catalog = getPresetCatalogIndex();
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.json({
      total: catalog.names.length,
      names: catalog.names,
    });
  });

  app.get('/api/presets/item', async (req: Request, res: Response) => {
    const name = typeof req.query.name === 'string' ? req.query.name : '';
    if (!name) {
      res.status(400).json({ error: 'Missing preset name.' });
      return;
    }

    const catalog = getPresetCatalogIndex();
    const filePath = catalog.fileByName.get(name);
    if (!filePath) {
      res.status(404).json({ error: 'Preset not found.' });
      return;
    }

    try {
      const content = await fs.promises.readFile(filePath, 'utf8');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(content);
    } catch {
      res.status(500).json({ error: 'Failed to read preset file.' });
    }
  });

  app.get('/api/lyrics/search', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const artist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const album = typeof req.query.album === 'string' ? req.query.album.trim() : '';
    const sourceFilter = typeof req.query.source === 'string' ? req.query.source.trim().toLowerCase() : '';
    const rawDuration = typeof req.query.duration === 'string' ? Number(req.query.duration) : 0;
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;

    const combinedQuery = q || `${artist} ${title}`.trim();
    if (!combinedQuery) {
      res.status(400).json({ error: 'Provide a search query, title, or artist.' });
      return;
    }

    const lrclibOnly = sourceFilter === 'lrclib';
    const lrcredOnly = sourceFilter === 'lrcred';
    const runAll = !lrclibOnly && !lrcredOnly;

    const [lrclibRes, lrcredRes, neteaseRes, kugouRes] = await Promise.allSettled([
      runAll || lrclibOnly
        ? searchLrcLib({ q: combinedQuery, title, artist, album, duration })
        : Promise.resolve<LyricsCandidate[]>([]),
      runAll || lrcredOnly
        ? searchLrcRed({ q: combinedQuery, title, artist, duration })
        : Promise.resolve<LyricsCandidate[]>([]),
      runAll ? searchNetease(combinedQuery) : Promise.resolve<LyricsCandidate[]>([]),
      runAll ? searchKugou(combinedQuery) : Promise.resolve<LyricsCandidate[]>([]),
    ]);

    const allCandidates: LyricsCandidate[] = [];
    if (lrclibRes.status === 'fulfilled') allCandidates.push(...lrclibRes.value);
    if (lrcredRes.status === 'fulfilled') allCandidates.push(...lrcredRes.value);
    if (neteaseRes.status === 'fulfilled') allCandidates.push(...neteaseRes.value);
    if (kugouRes.status === 'fulfilled') allCandidates.push(...kugouRes.value);

    const ranked = rankCandidates(allCandidates, duration, title, artist);
    res.json({
      query: combinedQuery,
      results: ranked,
      providers: {
        lrclib: lrclibRes.status === 'fulfilled' ? lrclibRes.value.length : 0,
        lrcred: lrcredRes.status === 'fulfilled' ? lrcredRes.value.length : 0,
        netease: neteaseRes.status === 'fulfilled' ? neteaseRes.value.length : 0,
        kugou: kugouRes.status === 'fulfilled' ? kugouRes.value.length : 0,
      },
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LumenDrop server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
