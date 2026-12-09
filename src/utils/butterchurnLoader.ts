import butterchurnRaw, { type ButterchurnModule, type ButterchurnVisualizer } from 'butterchurn';
import butterchurnPresetsRaw, { type ButterchurnPresetsModule } from 'butterchurn-presets';
import type { ButterchurnPresetData } from 'butterchurn';
import type { PresetEntry } from '../types/visualizer';

export function getButterchurn(): ButterchurnModule {
  if (typeof butterchurnRaw.createVisualizer === 'function') {
    return butterchurnRaw;
  }
  if (butterchurnRaw.default && typeof butterchurnRaw.default.createVisualizer === 'function') {
    return butterchurnRaw.default;
  }
  throw new Error('Unable to resolve Butterchurn WebGL module.');
}

function unwrapPresetsModule(mod: ButterchurnPresetsModule & { default?: ButterchurnPresetsModule }): ButterchurnPresetsModule {
  if (typeof mod.getPresets === 'function') {
    return mod;
  }
  if (mod.default && typeof mod.default.getPresets === 'function') {
    return mod.default;
  }
  throw new Error('Unable to resolve Butterchurn presets module.');
}

export function getButterchurnPresetsModule(): ButterchurnPresetsModule {
  return unwrapPresetsModule(butterchurnPresetsRaw);
}

let cachedCorePresets: PresetEntry[] | null = null;
let cachedFullCatalog: PresetEntry[] | null = null;
let staticPresetIndexByName: Map<string, number> | null = null;
const presetDataCache = new Map<string, ButterchurnPresetData>();
const inFlightPresetFetches = new Map<string, Promise<ButterchurnPresetData>>();
let backendApiUnavailable = false;

export function shouldSkipBackendApi(): boolean {
  if (backendApiUnavailable) return true;
  if (typeof window === 'undefined') return true;
  if (window.location.protocol === 'file:') return true;
  const host = window.location.hostname.toLowerCase();
  if (
    host.endsWith('.github.io') ||
    host.endsWith('.gitlab.io') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.netlify.app') ||
    host.endsWith('.vercel.app')
  ) {
    return true;
  }
  return false;
}

export function markBackendApiUnavailable(): void {
  backendApiUnavailable = true;
}

function isJsonResponse(response: Response): boolean {
  const ct = response.headers.get('content-type') || '';
  return ct.includes('application/json') || ct.includes('+json');
}

function resolveStaticUrl(relativePath: string): string {
  if (typeof window === 'undefined') return relativePath;
  return new URL(relativePath, window.location.href).toString();
}

export function getCachedPresetData(name: string): ButterchurnPresetData | undefined {
  return presetDataCache.get(name);
}

export function loadSortedPresets(): PresetEntry[] {
  if (cachedCorePresets) {
    return cachedCorePresets;
  }
  const mod = getButterchurnPresetsModule();
  const presetMap = mod.getPresets();
  for (const name of Object.keys(presetMap)) {
    presetDataCache.set(name, presetMap[name]);
  }
  cachedCorePresets = Object.keys(presetMap)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map((name) => ({
      name,
      data: presetMap[name],
    }));
  return cachedCorePresets;
}

export async function loadFullPresetCatalog(): Promise<PresetEntry[]> {
  if (cachedFullCatalog) {
    return cachedFullCatalog;
  }

  // Ensure core presets are seeded in presetDataCache
  const corePresets = loadSortedPresets();

  // 1. Try Express API (dev / full-stack Node mode) when not on known static hosting
  if (!shouldSkipBackendApi()) {
    try {
      const response = await fetch('/api/presets');
      if (response.ok && isJsonResponse(response)) {
        const payload = (await response.json()) as { names?: string[] };
        if (Array.isArray(payload.names) && payload.names.length > 0) {
          const sortedNames = [...payload.names].sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: 'base' })
          );
          cachedFullCatalog = sortedNames.map((name) => ({
            name,
            data: presetDataCache.get(name) ?? ({} as ButterchurnPresetData),
          }));
          return cachedFullCatalog;
        }
      }
      markBackendApiUnavailable();
    } catch {
      markBackendApiUnavailable();
      // Fall back to static GitHub Pages presets manifest
    }
  }

  // 2. Try static GitHub Pages presets manifest (./presets/index.json)
  try {
    const staticRes = await fetch(resolveStaticUrl('./presets/index.json'));
    if (staticRes.ok && isJsonResponse(staticRes)) {
      const payload = (await staticRes.json()) as { names?: string[] };
      if (Array.isArray(payload.names) && payload.names.length > 0) {
        const indexMap = new Map<string, number>();
        payload.names.forEach((name, idx) => indexMap.set(name, idx));
        staticPresetIndexByName = indexMap;

        const sortedNames = [...payload.names].sort((a, b) =>
          a.localeCompare(b, undefined, { sensitivity: 'base' })
        );
        cachedFullCatalog = sortedNames.map((name) => ({
          name,
          data: presetDataCache.get(name) ?? ({} as ButterchurnPresetData),
        }));
        return cachedFullCatalog;
      }
    }
  } catch {
    // Fall back to bundled preset packs below
  }

  // 3. Fallback: load Extra, Extra2, and MD1 packs dynamically if neither API nor static manifest is available
  const packLoaders = [
    () => import('butterchurn-presets/lib/butterchurnPresetsExtra.min.js'),
    () => import('butterchurn-presets/lib/butterchurnPresetsExtra2.min.js'),
    () => import('butterchurn-presets/lib/butterchurnPresetsMD1.min.js'),
  ];
  const loadedPacks = await Promise.allSettled(packLoaders.map((load) => load()));

  for (const res of loadedPacks) {
    if (res.status !== 'fulfilled') continue;
    try {
      const mod = unwrapPresetsModule(res.value.default ?? res.value);
      const map = mod.getPresets();
      for (const name of Object.keys(map)) {
        if (!presetDataCache.has(name)) {
          presetDataCache.set(name, map[name]);
        }
      }
    } catch {
      // Ignore individual pack decode error
    }
  }

  const allNames = Array.from(presetDataCache.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );
  if (allNames.length <= corePresets.length) {
    return corePresets;
  }

  cachedFullCatalog = allNames.map((name) => ({
    name,
    data: presetDataCache.get(name)!,
  }));
  return cachedFullCatalog;
}

function getStaticPresetIndex(name: string): number | undefined {
  return staticPresetIndexByName?.get(name);
}

export async function loadPresetData(name: string): Promise<ButterchurnPresetData> {
  const cached = presetDataCache.get(name);
  if (cached) {
    return cached;
  }

  const existing = inFlightPresetFetches.get(name);
  if (existing) {
    return existing;
  }

  const fetchPromise = (async () => {
    const staticIdx = getStaticPresetIndex(name);
    if (typeof staticIdx === 'number') {
      const staticRes = await fetch(resolveStaticUrl(`./presets/items/${staticIdx}.json`));
      if (!staticRes.ok) {
        throw new Error(`Unable to load static preset "${name}".`);
      }
      const data = (await staticRes.json()) as ButterchurnPresetData;
      presetDataCache.set(name, data);
      return data;
    }

    if (!shouldSkipBackendApi()) {
      try {
        const response = await fetch(`/api/presets/item?name=${encodeURIComponent(name)}`);
        if (response.ok && isJsonResponse(response)) {
          const data = (await response.json()) as ButterchurnPresetData;
          presetDataCache.set(name, data);
          return data;
        }
        markBackendApiUnavailable();
      } catch {
        markBackendApiUnavailable();
        // Fall through to static index check
      }
    }

    if (!staticPresetIndexByName) {
      await loadFullPresetCatalog();
      const resolvedIdx = getStaticPresetIndex(name);
      if (typeof resolvedIdx === 'number') {
        const staticRes = await fetch(resolveStaticUrl(`./presets/items/${resolvedIdx}.json`));
        if (staticRes.ok) {
          const data = (await staticRes.json()) as ButterchurnPresetData;
          presetDataCache.set(name, data);
          return data;
        }
      }
    }

    throw new Error(`Unable to load preset "${name}".`);
  })().finally(() => {
    inFlightPresetFetches.delete(name);
  });

  inFlightPresetFetches.set(name, fetchPromise);
  return fetchPromise;
}

export function prefetchPreset(name: string | undefined): void {
  if (!name || presetDataCache.has(name) || inFlightPresetFetches.has(name)) {
    return;
  }
  void loadPresetData(name).catch(() => {
    // Silent background prefetch
  });
}

export function isWebGL2Supported(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    return Boolean(gl);
  } catch {
    return false;
  }
}

interface ButterchurnTitleTextInternal {
  gl: WebGL2RenderingContext;
  texsizeX: number;
  texsizeY: number;
  fontSize: number;
  context2D: CanvasRenderingContext2D;
  textTexture: WebGLTexture;
  generateTitleTexture(text: string): void;
  __multiLinePatched?: boolean;
  __customFontFamily?: string;
}

const DEFAULT_TITLE_FONT = '"Outfit", "Times New Roman", serif';

export function setVisualizerTitleFont(
  visualizer: ButterchurnVisualizer | null,
  fontFamily: string
): void {
  if (!visualizer) return;
  const internal = visualizer as unknown as {
    renderer?: { titleText?: ButterchurnTitleTextInternal };
  };
  if (internal.renderer?.titleText) {
    internal.renderer.titleText.__customFontFamily = fontFamily || DEFAULT_TITLE_FONT;
  }
}

/**
 * Enhances Butterchurn's built-in TitleText texture generator so both single-line
 * and multi-line ("\n") title stamps render cleanly with custom font families.
 */
export function patchMultiLineTitleText(
  visualizer: ButterchurnVisualizer,
  initialFontFamily?: string
): void {
  const internal = visualizer as unknown as {
    renderer?: { titleText?: ButterchurnTitleTextInternal };
  };
  const titleText = internal.renderer?.titleText;
  if (!titleText) return;
  if (initialFontFamily) {
    titleText.__customFontFamily = initialFontFamily;
  }
  if (titleText.__multiLinePatched) return;

  titleText.generateTitleTexture = function generateCustomTitleTexture(text: string) {
    const lines = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const activeLines = lines.length > 0 ? lines : [text.trim() || ' '];
    const { context2D, gl, texsizeX, texsizeY, textTexture } = titleText;
    const activeFont = titleText.__customFontFamily || DEFAULT_TITLE_FONT;

    context2D.clearRect(0, 0, texsizeX, texsizeY);

    const baseSize = Math.max(8, Math.floor(15 * (texsizeX / 256)));
    titleText.fontSize = baseSize;
    const lineHeight = baseSize * 1.28;
    const totalHeight = lineHeight * activeLines.length;
    const startY = texsizeY / 2 - totalHeight / 2 + lineHeight * 0.5;

    context2D.save();
    context2D.fillStyle = '#FFFFFF';
    context2D.textBaseline = 'middle';

    activeLines.forEach((rawLine, index) => {
      const fontSize =
        index === 0 && activeLines.length > 1
          ? Math.max(8, Math.round(baseSize * 0.78))
          : baseSize;
      const fontWeight =
        activeLines.length === 1 || index === activeLines.length - 1 ? 'bold ' : 'italic ';
      context2D.font = `${fontWeight}${fontSize}px ${activeFont}`;

      let displayLine = rawLine;
      let textLength = context2D.measureText(displayLine).width;
      if (textLength > texsizeX * 0.92) {
        const keepRatio = 0.88 * (texsizeX / textLength);
        displayLine = `${displayLine.substring(0, Math.max(1, Math.floor(displayLine.length * keepRatio)))}...`;
        textLength = context2D.measureText(displayLine).width;
      }

      const x = (texsizeX - textLength) / 2;
      const y = startY + index * lineHeight;
      context2D.fillText(displayLine, x, y);
    });

    context2D.restore();

    const imageData = new Uint8Array(
      context2D.getImageData(0, 0, texsizeX, texsizeY).data.buffer
    );
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.bindTexture(gl.TEXTURE_2D, textTexture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      texsizeX,
      texsizeY,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      imageData
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
  };

  titleText.__multiLinePatched = true;
}


