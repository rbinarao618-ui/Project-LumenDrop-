import type { ButterchurnPresetData } from 'butterchurn';

export type ResolutionId = '720p' | '1080p' | 'vertical' | 'fullscreen';

export interface ResolutionPreset {
  id: ResolutionId;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  aspectLabel: string;
  videoBitsPerSecond: number;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function formatAspectLabel(width: number, height: number): string {
  const divisor = gcd(width, height);
  const w = Math.round(width / divisor);
  const h = Math.round(height / divisor);
  if (w <= 32 && h <= 32) {
    return `${w}:${h}`;
  }
  const ratio = width / height;
  if (ratio >= 1) {
    return `${Number(ratio.toFixed(2))}:1`;
  }
  return `1:${Number((1 / ratio).toFixed(2))}`;
}

export function createFullscreenResolutionPreset(
  viewportWidth: number,
  viewportHeight: number,
  devicePixelRatio = 1
): ResolutionPreset {
  const safeVw = Math.max(1, viewportWidth || 1280);
  const safeVh = Math.max(1, viewportHeight || 720);
  const effectiveDpr = Math.min(Math.max(devicePixelRatio || 1, 1), 2);

  let rawW = safeVw * effectiveDpr;
  let rawH = safeVh * effectiveDpr;

  // Cap longest edge at 1920px to keep 60fps WebGL rendering and MediaRecorder encoding smooth
  const maxDim = Math.max(rawW, rawH);
  if (maxDim > 1920) {
    const scale = 1920 / maxDim;
    rawW *= scale;
    rawH *= scale;
  }

  // Round to even integers as required by H.264/VP9 hardware video encoders
  const width = Math.max(320, Math.round(rawW / 2) * 2);
  const height = Math.max(240, Math.round(rawH / 2) * 2);
  const aspectLabel = formatAspectLabel(safeVw, safeVh);
  const pixelScale = (width * height) / (1920 * 1080);
  const videoBitsPerSecond = Math.round(
    Math.min(10_500_000, Math.max(4_000_000, 8_500_000 * pixelScale))
  );

  return {
    id: 'fullscreen',
    label: `Native Screen (${width}×${height} · ${aspectLabel})`,
    shortLabel: 'Native',
    width,
    height,
    aspectLabel,
    videoBitsPerSecond,
  };
}

export const RESOLUTION_PRESETS: Record<ResolutionId, ResolutionPreset> = {
  '720p': {
    id: '720p',
    label: '720p HD (1280×720)',
    shortLabel: '720p',
    width: 1280,
    height: 720,
    aspectLabel: '16:9',
    videoBitsPerSecond: 5_000_000,
  },
  '1080p': {
    id: '1080p',
    label: '1080p Full HD (1920×1080)',
    shortLabel: '1080p',
    width: 1920,
    height: 1080,
    aspectLabel: '16:9',
    videoBitsPerSecond: 8_500_000,
  },
  vertical: {
    id: 'vertical',
    label: 'Vertical 9:16 (1080×1920)',
    shortLabel: '9:16',
    width: 1080,
    height: 1920,
    aspectLabel: '9:16',
    videoBitsPerSecond: 8_500_000,
  },
  fullscreen: createFullscreenResolutionPreset(1280, 720, 1),
};

export interface PresetEntry {
  name: string;
  data: ButterchurnPresetData;
}

export type RecordingMode = 'idle' | 'manual' | 'auto-full';

export interface AudioTags {
  title: string;
  artist: string;
  album?: string;
}

export interface TrackMetadata {
  name: string;
  size: number;
  type: string;
  objectUrl: string;
  tags?: AudioTags;
}

export type LyricsSource = 'lrclib' | 'lrcred' | 'netease' | 'kugou' | 'local';

export interface LyricsCandidate {
  id: string;
  source: LyricsSource;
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

export interface LyricWord {
  time: number; // seconds
  text: string;
}

export interface LyricLine {
  time: number; // seconds
  endTime: number; // seconds
  finalWordTime: number; // seconds
  words: LyricWord[];
  text: string;
  translation?: string;
  isSyntheticWords?: boolean;
}

export type LyricsStyle = 'cinematic' | 'subtitle' | 'minimal';
export type LyricsPosition = 'bottom' | 'center';
export type LyricsAnimationType = 'classic' | 'brat' | 'karaoke' | 'shaking' | 'custom';
export type BratThemeId = 'white' | 'green' | 'mirror';

export type TextAnimatorPresetId =
  | 'wave'
  | 'bounce'
  | 'typePop'
  | 'orbital'
  | 'bratPulse'
  | 'quake'
  | 'custom';

export interface TextAnimatorConfig {
  presetId: TextAnimatorPresetId;
  amplitude: number;
  frequency: number;
  staggerMs: number;
  rotationDeg: number;
  scalePulse: number;
  letterSpacing: number;
  audioReactivity: number;
  customExpressionX: string;
  customExpressionY: string;
  customExpressionScale: string;
  customExpressionRot: string;
}

export type GlslDialect = 'auto' | 'gles' | 'desktop';

export type GlslTextEffectPresetId =
  | 'none'
  | 'bratAcid'
  | 'karaokeNeon'
  | 'chromaticShake'
  | 'liquidWave'
  | 'crtScan'
  | 'custom';

export interface GlslTextEffectConfig {
  presetId: GlslTextEffectPresetId;
  dialect: GlslDialect;
  intensity: number;
  customFragmentSource: string;
  applyRevision: number;
}

export const DEFAULT_TEXT_ANIMATOR_CONFIG: TextAnimatorConfig = {
  presetId: 'wave',
  amplitude: 14,
  frequency: 5.5,
  staggerMs: 45,
  rotationDeg: 6,
  scalePulse: 0.16,
  letterSpacing: 1,
  audioReactivity: 1.0,
  customExpressionX: 'sin(t * freq + i * 0.65) * amp * 0.45',
  customExpressionY: 'cos(t * freq * 1.15 + i * 0.55) * amp * (0.4 + bass * 0.9)',
  customExpressionScale: '1 + current * (0.14 + beat * 0.22)',
  customExpressionRot: 'sin(t * freq * 0.8 + i * 0.7) * 0.08 * (1 + bass)',
};

export const DEFAULT_GLSL_TEXT_EFFECT_CONFIG: GlslTextEffectConfig = {
  presetId: 'none',
  dialect: 'auto',
  intensity: 1.0,
  customFragmentSource: `// Supports both Desktop GLSL (#version 330 core) and GLES (#version 300 es)
#version 330 core
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTexture;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBass;
uniform float uBeat;
uniform float uIntensity;

void main() {
  vec2 offset = vec2((0.002 + uBass * 0.006) * uIntensity, 0.0);
  float r = texture(uTexture, vUv + offset).r;
  vec4 center = texture(uTexture, vUv);
  float b = texture(uTexture, vUv - offset).b;
  float glow = max(r, b) * 0.25 * uIntensity;
  vec3 col = mix(center.rgb, vec3(r, center.g, b) + vec3(glow * 0.4, glow * 0.2, glow * 0.5), clamp(uIntensity, 0.0, 1.0));
  fragColor = vec4(col, clamp(center.a + (r + b) * 0.18 * uIntensity, 0.0, 1.0));
}`,
  applyRevision: 0,
};

export interface LyricsSettings {
  enabled: boolean;
  style: LyricsStyle;
  position: LyricsPosition;
  animation: LyricsAnimationType;
  bratTheme: BratThemeId;
  bratBgColor: string;
  bratTextColor: string;
  bratMirror: boolean;
  offsetMs: number;
  holdDelayMs: number;
  showTranslation: boolean;
  animator: TextAnimatorConfig;
  glslEffect: GlslTextEffectConfig;
}

export type StampMode = 'stacked' | 'staggered';

export type ExportFps = 30 | 60;

export function getVideoBitrate(resolution: ResolutionPreset, fps: ExportFps): number {
  return fps === 60
    ? Math.round(resolution.videoBitsPerSecond * 1.55)
    : resolution.videoBitsPerSecond;
}

export type FpsCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface ShaderFpsSettings {
  enabled: boolean;
  corner: FpsCorner;
}

export type FontTargetId = 'lyricsShader' | 'interface' | 'titleStamp' | 'fpsHud';

export const REGISTERED_CUSTOM_FONT_NAMES: Record<FontTargetId, string> = {
  lyricsShader: 'LyricsShaderCustomFont',
  interface: 'LumendropInterfaceFont',
  titleStamp: 'TitleStampCustomFont',
  fpsHud: 'FpsHudCustomFont',
};

export interface FontSlotConfig {
  label: string;
  fontFamily: string;
  uploadedFileName?: string;
  revision: number;
}

export type CustomFontSettings = Record<FontTargetId, FontSlotConfig>;

export interface FontPresetOption {
  id: string;
  label: string;
  fontFamily: string;
}

export const BUILT_IN_FONT_PRESETS: FontPresetOption[] = [
  {
    id: 'archivo-narrow',
    label: 'Archivo Narrow (Brat)',
    fontFamily: '"Archivo Narrow", "Arial Narrow", "Nimbus Sans Narrow", Arial, sans-serif',
  },
  {
    id: 'jakarta',
    label: 'Jakarta Sans',
    fontFamily: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'outfit',
    label: 'Outfit',
    fontFamily: '"Outfit", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'syne',
    label: 'Syne Display',
    fontFamily: '"Syne", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'bebas',
    label: 'Bebas Neue',
    fontFamily: '"Bebas Neue", Impact, sans-serif',
  },
  {
    id: 'cormorant',
    label: 'Cormorant Serif',
    fontFamily: '"Cormorant Garamond", Georgia, serif',
  },
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  },
  {
    id: 'arial',
    label: 'Arial Sans',
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
];

export type KeybindModeId = 'pc' | 'mobile' | 'haierRcRemote' | 'custom';

export type KeybindActionId =
  | 'playPause'
  | 'prevPreset'
  | 'nextPreset'
  | 'seekBackward'
  | 'seekForward'
  | 'volumeUp'
  | 'volumeDown'
  | 'toggleMute'
  | 'stampTitle'
  | 'toggleLyrics'
  | 'toggleHideUi'
  | 'toggleFullscreen';

export interface KeyBindingEntry {
  key: string;
  code?: string;
  label: string;
  aliases?: string[];
}

export type KeybindMap = Record<KeybindActionId, KeyBindingEntry>;

export interface KeybindModeMeta {
  id: KeybindModeId;
  label: string;
  shortLabel: string;
  description: string;
}

export const KEYBIND_MODE_META: KeybindModeMeta[] = [
  {
    id: 'pc',
    label: 'PC',
    shortLabel: 'PC',
    description: 'Desktop keyboard (Space, Arrows, H/L/T/F/M, [ ])',
  },
  {
    id: 'mobile',
    label: 'Mobile',
    shortLabel: 'Mobile',
    description: 'Bluetooth media clicker, headset & compact mobile keys',
  },
  {
    id: 'haierRcRemote',
    label: 'HaierRCRemote',
    shortLabel: 'Haier RC',
    description: 'Haier Android/Smart TV RC remote (OK, D-Pad, Ch+/−, Color keys)',
  },
  {
    id: 'custom',
    label: 'Custom',
    shortLabel: 'Custom',
    description: 'Press any keyboard or remote button to bind each control',
  },
];

export const KEYBIND_ACTIONS: Array<{ id: KeybindActionId; label: string }> = [
  { id: 'playPause', label: 'Play / Pause' },
  { id: 'prevPreset', label: 'Previous Preset' },
  { id: 'nextPreset', label: 'Next Preset' },
  { id: 'seekBackward', label: 'Seek -10s' },
  { id: 'seekForward', label: 'Seek +10s' },
  { id: 'volumeUp', label: 'Volume Up' },
  { id: 'volumeDown', label: 'Volume Down' },
  { id: 'toggleMute', label: 'Mute / Unmute' },
  { id: 'stampTitle', label: 'Stamp Artist & Title' },
  { id: 'toggleLyrics', label: 'Toggle Lyrics Drawer' },
  { id: 'toggleHideUi', label: 'Hide / Show UI' },
  { id: 'toggleFullscreen', label: 'Toggle Fullscreen' },
];

export const DEFAULT_KEYBIND_PRESETS: Record<KeybindModeId, KeybindMap> = {
  pc: {
    playPause: { key: ' ', code: 'Space', label: 'Space' },
    prevPreset: { key: 'ArrowLeft', code: 'ArrowLeft', label: '← Left' },
    nextPreset: { key: 'ArrowRight', code: 'ArrowRight', label: '→ Right' },
    seekBackward: { key: '[', code: 'BracketLeft', label: '[' },
    seekForward: { key: ']', code: 'BracketRight', label: ']' },
    volumeUp: { key: 'ArrowUp', code: 'ArrowUp', label: '↑ Up' },
    volumeDown: { key: 'ArrowDown', code: 'ArrowDown', label: '↓ Down' },
    toggleMute: { key: 'm', code: 'KeyM', label: 'M' },
    stampTitle: { key: 't', code: 'KeyT', label: 'T' },
    toggleLyrics: { key: 'l', code: 'KeyL', label: 'L' },
    toggleHideUi: { key: 'h', code: 'KeyH', label: 'H' },
    toggleFullscreen: { key: 'f', code: 'KeyF', label: 'F' },
  },
  mobile: {
    playPause: {
      key: 'MediaPlayPause',
      label: 'Media Play/Pause',
      aliases: [' ', 'MediaPlay', 'MediaPause'],
    },
    prevPreset: {
      key: 'MediaTrackPrevious',
      label: 'Prev Track / ←',
      aliases: ['ArrowLeft'],
    },
    nextPreset: {
      key: 'MediaTrackNext',
      label: 'Next Track / →',
      aliases: ['ArrowRight'],
    },
    seekBackward: { key: 'MediaRewind', label: 'Rewind / PageDown', aliases: ['PageDown'] },
    seekForward: { key: 'MediaFastForward', label: 'FastFwd / PageUp', aliases: ['PageUp'] },
    volumeUp: { key: 'AudioVolumeUp', label: 'Vol +', aliases: ['VolumeUp'] },
    volumeDown: { key: 'AudioVolumeDown', label: 'Vol -', aliases: ['VolumeDown'] },
    toggleMute: { key: 'AudioVolumeMute', label: 'Mute', aliases: ['VolumeMute', 'm'] },
    stampTitle: { key: 'Enter', label: 'Enter', aliases: ['t'] },
    toggleLyrics: { key: 'l', label: 'L / Info', aliases: ['Info', 'Subtitles'] },
    toggleHideUi: { key: 'Backspace', label: 'Back / H', aliases: ['h'] },
    toggleFullscreen: { key: 'f', label: 'F' },
  },
  haierRcRemote: {
    playPause: {
      key: 'Enter',
      label: 'OK / Play',
      aliases: ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'Select', ' '],
    },
    prevPreset: {
      key: 'ArrowLeft',
      label: 'D-Pad ← / Ch−',
      aliases: ['ChannelDown', 'MediaTrackPrevious'],
    },
    nextPreset: {
      key: 'ArrowRight',
      label: 'D-Pad → / Ch+',
      aliases: ['ChannelUp', 'MediaTrackNext'],
    },
    seekBackward: { key: 'MediaRewind', label: 'Rewind (<<)', aliases: ['PageDown'] },
    seekForward: { key: 'MediaFastForward', label: 'FastFwd (>>)', aliases: ['PageUp'] },
    volumeUp: {
      key: 'ArrowUp',
      label: 'D-Pad ↑ / Vol+',
      aliases: ['AudioVolumeUp', 'VolumeUp'],
    },
    volumeDown: {
      key: 'ArrowDown',
      label: 'D-Pad ↓ / Vol−',
      aliases: ['AudioVolumeDown', 'VolumeDown'],
    },
    toggleMute: {
      key: 'AudioVolumeMute',
      label: 'RC Mute',
      aliases: ['VolumeMute', 'm'],
    },
    stampTitle: {
      key: 'ColorF0Red',
      label: 'Red Key / Menu',
      aliases: ['ContextMenu', 'Menu', 'F1'],
    },
    toggleLyrics: {
      key: 'ColorF1Green',
      label: 'Green Key / CC',
      aliases: ['Subtitles', 'ClosedCaptionToggle', 'F2'],
    },
    toggleHideUi: {
      key: 'ColorF2Yellow',
      label: 'Yellow Key / Info',
      aliases: ['Info', 'Guide', 'F3'],
    },
    toggleFullscreen: {
      key: 'ColorF3Blue',
      label: 'Blue Key / Zoom',
      aliases: ['ZoomToggle', 'AspectRatio', 'F4'],
    },
  },
  custom: {
    playPause: { key: ' ', code: 'Space', label: 'Space' },
    prevPreset: { key: 'ArrowLeft', code: 'ArrowLeft', label: '← Left' },
    nextPreset: { key: 'ArrowRight', code: 'ArrowRight', label: '→ Right' },
    seekBackward: { key: '[', code: 'BracketLeft', label: '[' },
    seekForward: { key: ']', code: 'BracketRight', label: ']' },
    volumeUp: { key: 'ArrowUp', code: 'ArrowUp', label: '↑ Up' },
    volumeDown: { key: 'ArrowDown', code: 'ArrowDown', label: '↓ Down' },
    toggleMute: { key: 'm', code: 'KeyM', label: 'M' },
    stampTitle: { key: 't', code: 'KeyT', label: 'T' },
    toggleLyrics: { key: 'l', code: 'KeyL', label: 'L' },
    toggleHideUi: { key: 'h', code: 'KeyH', label: 'H' },
    toggleFullscreen: { key: 'f', code: 'KeyF', label: 'F' },
  },
};




