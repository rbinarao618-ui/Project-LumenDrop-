import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  CloudDownload,
  ExternalLink,
  Loader2,
  Play,
  Search,
  Sparkles,
  Square,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type { LyricsControls } from '../hooks/useLyrics';
import {
  BUILT_IN_FONT_PRESETS,
  DEFAULT_GLSL_TEXT_EFFECT_CONFIG,
  DEFAULT_TEXT_ANIMATOR_CONFIG,
  type GlslDialect,
  type GlslTextEffectPresetId,
  type LyricsAnimationType,
  type LyricsPosition,
  type LyricsSource,
  type LyricsStyle,
} from '../types/visualizer';
import {
  formatGlslForDialect,
  GLSL_TEXT_EFFECT_PRESETS,
  type GlslCompileStatus,
} from '../utils/glslTextEffectRunner';
import { formatTime } from '../utils/mediaFormats';
import { ANIMATOR_PRESETS, compileAnimatorExpression } from '../utils/textAnimator';

interface LyricsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  lyrics: LyricsControls;
  hasTrack: boolean;
  artist: string;
  title: string;
  lyricsFontLabel: string;
  lyricsFontFamily: string;
  lyricsFontRevision: number;
  isUploadedLyricsFont: boolean;
  onSelectLyricsFont: (label: string, fontFamily: string) => void;
  onResetLyricsFont: () => void;
  onUploadLyricsFont: (file: File) => Promise<void>;
  onOpenFontSettings: () => void;
  glslCompileStatus?: GlslCompileStatus;
}

const SOURCE_LABELS: Record<LyricsSource, string> = {
  lrclib: 'LRClib',
  lrcred: 'LRC.red',
  netease: 'Netease Music',
  kugou: 'Kugou',
  local: 'Local LRC',
};

function getSafeLrcRedUrl(url?: string): string {
  if (url && /^https:\/\/lrc\.red(\/|$)/i.test(url)) {
    return url;
  }
  return 'https://lrc.red';
}

const ANIMATION_OPTIONS: Array<{ id: LyricsAnimationType; label: string; hint: string }> = [
  { id: 'classic', label: 'Classic', hint: 'Cumulative MilkDrop reveal' },
  { id: 'brat', label: 'Brat', hint: 'Justified blurry cover · custom color & font' },
  { id: 'karaoke', label: 'Karaoke', hint: 'Pixel sweep fill + bounce cue' },
  { id: 'shaking', label: 'Shaking', hint: 'Audio-reactive jittering letters' },
  { id: 'custom', label: 'Custom', hint: 'Text Animator + GLSL shader' },
];

const STYLE_OPTIONS: Array<{ id: LyricsStyle; label: string }> = [
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'subtitle', label: 'Subtitle' },
  { id: 'minimal', label: 'Minimal' },
];

const POSITION_OPTIONS: Array<{ id: LyricsPosition; label: string }> = [
  { id: 'bottom', label: 'Bottom' },
  { id: 'center', label: 'Center' },
];

const DIALECT_OPTIONS: Array<{ id: GlslDialect; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'gles', label: 'GLES 300' },
  { id: 'desktop', label: 'Desktop 330' },
];

export function LyricsDrawer({
  isOpen,
  onClose,
  lyrics,
  hasTrack,
  artist,
  title,
  lyricsFontLabel,
  lyricsFontFamily,
  lyricsFontRevision,
  isUploadedLyricsFont,
  onSelectLyricsFont,
  onResetLyricsFont,
  onUploadLyricsFont,
  onOpenFontSettings,
  glslCompileStatus,
}: LyricsDrawerProps) {
  const [activeTab, setActiveTab] = useState<'lyrics' | 'animator'>('lyrics');
  const lrcFileInputRef = useRef<HTMLInputElement | null>(null);
  const lyricsFontInputRef = useRef<HTMLInputElement | null>(null);

  const formulaErrors = useMemo(() => {
    const a = lyrics.settings.animator;
    if (a.presetId !== 'custom') return null;
    const checks = [
      ['X', compileAnimatorExpression(a.customExpressionX).error],
      ['Y', compileAnimatorExpression(a.customExpressionY).error],
      ['Scale', compileAnimatorExpression(a.customExpressionScale).error],
      ['Rot', compileAnimatorExpression(a.customExpressionRot).error],
    ].filter(([, err]) => Boolean(err));
    if (checks.length === 0) return null;
    return checks.map(([axis, err]) => `${axis}: ${err}`).join(' · ');
  }, [lyrics.settings.animator]);

  if (!isOpen) return null;

  const handleSubmitSearch = (event: FormEvent) => {
    event.preventDefault();
    void lyrics.searchLyrics();
  };

  const handleLrcFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void lyrics.loadLocalLrcFile(file);
    }
    event.target.value = '';
  };

  const handleLyricsFontChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void onUploadLyricsFont(file);
    }
    event.target.value = '';
  };

  const canFetchLrcLib = Boolean(
    artist.trim() || title.trim() || lyrics.searchQuery.trim()
  );
  const { offsetMs, holdDelayMs, animation, animator, glslEffect } = lyrics.settings;
  const offsetPercent = ((offsetMs + 3000) / 6000) * 100;
  const holdPercent = (holdDelayMs / 1000) * 100;

  const handleSelectGlslPreset = (presetId: GlslTextEffectPresetId) => {
    if (presetId === 'custom') {
      lyrics.updateGlslEffect({
        presetId: 'custom',
        applyRevision: glslEffect.applyRevision + 1,
      });
      return;
    }
    const presetMeta = GLSL_TEXT_EFFECT_PRESETS.find((p) => p.id === presetId);
    lyrics.updateGlslEffect({
      presetId,
      customFragmentSource: presetMeta
        ? presetMeta.fragmentSource
        : glslEffect.customFragmentSource,
      applyRevision: glslEffect.applyRevision + 1,
    });
  };

  const handleConvertShaderDialect = (target: 'desktop' | 'gles') => {
    const converted = formatGlslForDialect(glslEffect.customFragmentSource, target);
    lyrics.updateGlslEffect({
      presetId: 'custom',
      dialect: target,
      customFragmentSource: converted,
      applyRevision: glslEffect.applyRevision + 1,
    });
  };

  return (
    <div
      role="dialog"
      aria-label="On-canvas lyrics and text animations"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+10rem)] sm:left-auto sm:right-4 sm:bottom-28 z-40 sm:w-[460px] rounded-2xl bg-zinc-950/92 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-14.5rem)] sm:max-h-[76dvh]"
    >
      <input
        ref={lrcFileInputRef}
        type="file"
        accept=".lrc,.txt"
        onChange={handleLrcFileChange}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={lyricsFontInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        onChange={handleLyricsFontChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Header + 2-Tab Navigation */}
      <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-display text-sm font-semibold text-zinc-100 whitespace-nowrap">
            Shader Lyrics
          </h2>
          <button
            type="button"
            role="switch"
            aria-checked={lyrics.settings.enabled}
            onClick={() => lyrics.updateSettings({ enabled: !lyrics.settings.enabled })}
            className={`min-h-[30px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              lyrics.settings.enabled
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                : 'bg-white/5 text-zinc-400 border border-white/10 hover:text-zinc-200'
            }`}
          >
            {lyrics.settings.enabled ? 'On Shader' : 'Hidden'}
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div
            role="tablist"
            aria-label="Lyrics studio sections"
            className="flex items-center p-0.5 rounded-lg bg-white/5 border border-white/10"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lyrics'}
              onClick={() => setActiveTab('lyrics')}
              className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'lyrics'
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-300 hover:text-zinc-50'
              }`}
            >
              Lyrics
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'animator'}
              onClick={() => setActiveTab('animator')}
              className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                activeTab === 'animator'
                  ? 'bg-amber-400 text-zinc-950'
                  : 'text-zinc-300 hover:text-zinc-50'
              }`}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>Animator & GLSL</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close lyrics panel"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {activeTab === 'lyrics' ? (
        <>
          {/* LRCLIB / LRC.red Fetch & Upload .LRC Action Row */}
          <div className="px-4 py-2.5 border-b border-white/10 flex items-center gap-1.5 bg-white/[0.02]">
            <button
              type="button"
              disabled={lyrics.isSearching || !canFetchLrcLib}
              onClick={() => void lyrics.fetchFromLrcLib(artist, title)}
              title="Query lrclib.net using current Artist, Title, and Track Duration"
              className="flex-1 min-h-[38px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-zinc-950 text-xs font-semibold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {lyrics.isSearching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>LRCLIB</span>
            </button>

            <button
              type="button"
              disabled={lyrics.isSearching || !canFetchLrcLib}
              onClick={() => void lyrics.fetchFromLrcRed(artist, title)}
              title="Query lrc.red for word-synced Enhanced LRC & line-synced lyrics"
              className="flex-1 min-h-[38px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 active:scale-[0.98] border border-red-400/40 text-red-200 text-xs font-semibold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {lyrics.isSearching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>LRC.red</span>
            </button>

            <button
              type="button"
              onClick={() => lrcFileInputRef.current?.click()}
              title="Upload a local .lrc file (supports ![mm:ss.xx] and <mm:ss.xx> word tags)"
              className="min-h-[38px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-100 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>.LRC</span>
            </button>

            <button
              type="button"
              onClick={lyrics.toggleSamplePreview}
              title="Loop sample lyrics on canvas to preview text animations"
              className={`min-h-[38px] px-2.5 flex items-center justify-center gap-1 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                lyrics.isSamplePreview
                  ? 'bg-lime-500/20 border-lime-400/45 text-lime-200'
                  : 'bg-white/5 hover:bg-white/12 border-white/10 text-zinc-300'
              }`}
            >
              {lyrics.isSamplePreview ? (
                <Square className="w-3 h-3 fill-current shrink-0" />
              ) : (
                <Play className="w-3 h-3 fill-current shrink-0" />
              )}
              <span>Demo</span>
            </button>
          </div>

          {/* Animation Type, Style, Position, Offset & Font Controls */}
          <div className="px-4 py-3 border-b border-white/10 flex flex-col gap-2.5 bg-white/[0.015]">
            {/* Text Animation Type Selector */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300 font-medium">Text Animation</span>
                {animation === 'custom' ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('animator')}
                    className="text-[11px] font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                  >
                    Edit Animator & GLSL
                  </button>
                ) : (
                  <span className="text-[11px] text-zinc-400">
                    {ANIMATION_OPTIONS.find((a) => a.id === animation)?.hint}
                  </span>
                )}
              </div>
              <div
                role="group"
                aria-label="Text animation type"
                className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
              >
                {ANIMATION_OPTIONS.map((opt) => {
                  const isActive = animation === opt.id;
                  const activeClasses =
                    opt.id === 'brat'
                      ? 'bg-[#8ACE00] text-zinc-950 font-semibold'
                      : opt.id === 'karaoke'
                      ? 'bg-sky-400 text-zinc-950 font-semibold'
                      : opt.id === 'shaking'
                      ? 'bg-orange-400 text-zinc-950 font-semibold'
                      : opt.id === 'custom'
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'bg-zinc-100 text-zinc-950 font-semibold';

                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => lyrics.setAnimationType(opt.id)}
                      title={opt.hint}
                      className={`min-h-[32px] px-1.5 rounded-lg text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? activeClasses
                          : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5 font-medium'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {animation === 'brat' && (() => {
              const bratBg = lyrics.settings.bratBgColor ?? '#ffffff';
              const bratText = lyrics.settings.bratTextColor ?? 'auto';
              const bratMirror = Boolean(
                lyrics.settings.bratMirror ?? lyrics.settings.bratTheme === 'mirror'
              );
              const isTransparent = bratBg === 'transparent';
              const colorInputBg = isTransparent ? '#8ace00' : bratBg;
              const isWhitePreset = !isTransparent && bratBg.toLowerCase() === '#ffffff';
              const isGreenPreset = !isTransparent && bratBg.toLowerCase() === '#8ace00';

              // Compute effective auto text preview color
              const autoInkPreview = isTransparent
                ? '#ffffff'
                : (() => {
                    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(bratBg);
                    if (!m) return '#000000';
                    const luma =
                      (0.299 * parseInt(m[1], 16) +
                        0.587 * parseInt(m[2], 16) +
                        0.114 * parseInt(m[3], 16)) /
                      255;
                    return luma > 0.44 ? '#000000' : '#ffffff';
                  })();
              const colorInputInk = bratText === 'auto' ? autoInkPreview : bratText;

              return (
                <div className="flex flex-col gap-2 p-2.5 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-zinc-300 whitespace-nowrap">
                      Brat Cover
                    </span>
                    <div
                      role="group"
                      aria-label="Brat cover quick presets"
                      className="grid grid-cols-4 gap-1 flex-1 max-w-[310px]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          lyrics.updateSettings({
                            bratTheme: 'white',
                            bratBgColor: '#ffffff',
                            bratTextColor: 'auto',
                          })
                        }
                        className={`min-h-[28px] px-1.5 rounded-md text-[11px] transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 ${
                          isWhitePreset
                            ? 'bg-white text-black font-semibold'
                            : 'bg-white/5 text-zinc-300 hover:text-zinc-50 hover:bg-white/10 font-medium'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-[2px] bg-white border border-zinc-400 shrink-0" />
                        <span>White</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          lyrics.updateSettings({
                            bratTheme: 'green',
                            bratBgColor: '#8ace00',
                            bratTextColor: 'auto',
                          })
                        }
                        className={`min-h-[28px] px-1.5 rounded-md text-[11px] transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 ${
                          isGreenPreset
                            ? 'bg-[#8ACE00] text-black font-semibold'
                            : 'bg-white/5 text-zinc-300 hover:text-zinc-50 hover:bg-white/10 font-medium'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-[2px] bg-[#8ACE00] border border-[#72ac00] shrink-0" />
                        <span>Green</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          lyrics.updateSettings({
                            bratBgColor: 'transparent',
                          })
                        }
                        className={`min-h-[28px] px-1.5 rounded-md text-[11px] transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 ${
                          isTransparent
                            ? 'bg-zinc-100 text-zinc-950 font-semibold'
                            : 'bg-white/5 text-zinc-300 hover:text-zinc-50 hover:bg-white/10 font-medium'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-[2px] border border-zinc-400 shrink-0 bg-[linear-gradient(45deg,#71717a_25%,transparent_25%,transparent_75%,#71717a_75%),linear-gradient(45deg,#71717a_25%,transparent_25%,transparent_75%,#71717a_75%)] bg-[length:6px_6px] bg-[position:0_0,3px_3px]"
                        />
                        <span>Clear</span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={bratMirror}
                        onClick={() =>
                          lyrics.updateSettings({
                            bratMirror: !bratMirror,
                            bratTheme: !bratMirror
                              ? 'mirror'
                              : isGreenPreset
                              ? 'green'
                              : 'white',
                          })
                        }
                        title="Horizontally flip text like Brat Remix"
                        className={`min-h-[28px] px-1.5 rounded-md text-[11px] transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 ${
                          bratMirror
                            ? 'bg-amber-400 text-zinc-950 font-semibold'
                            : 'bg-white/5 text-zinc-300 hover:text-zinc-50 hover:bg-white/10 font-medium'
                        }`}
                      >
                        <span className="inline-block scale-x-[-1] text-[10px]">b</span>
                        <span>Mirror</span>
                      </button>
                    </div>
                  </div>

                  {/* Custom Background & Text Color Pickers */}
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/10">
                    <div className="flex items-center justify-between gap-1.5 bg-white/[0.03] border border-white/10 rounded-lg px-2 py-1">
                      <span className="text-[11px] text-zinc-400">Card</span>
                      <div className="flex items-center gap-1.5">
                        <label
                          className="relative w-6 h-6 rounded-md overflow-hidden border border-white/25 cursor-pointer shrink-0"
                          title="Pick any card background color"
                        >
                          <input
                            type="color"
                            aria-label="Brat card background color"
                            value={colorInputBg}
                            onChange={(e) =>
                              lyrics.updateSettings({
                                bratBgColor: e.target.value.toLowerCase(),
                              })
                            }
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                          <span
                            className="block w-full h-full"
                            style={{
                              background: isTransparent
                                ? 'repeating-conic-gradient(#52525b 0% 25%, #27272a 0% 50%) 50% / 8px 8px'
                                : bratBg,
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            lyrics.updateSettings({
                              bratBgColor: isTransparent ? '#ffffff' : 'transparent',
                            })
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                            isTransparent
                              ? 'bg-zinc-100 text-zinc-950 font-semibold'
                              : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                          }`}
                        >
                          {isTransparent ? 'Clear' : bratBg}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 bg-white/[0.03] border border-white/10 rounded-lg px-2 py-1">
                      <span className="text-[11px] text-zinc-400">Text</span>
                      <div className="flex items-center gap-1.5">
                        <label
                          className="relative w-6 h-6 rounded-md overflow-hidden border border-white/25 cursor-pointer shrink-0"
                          title="Pick any text ink color"
                        >
                          <input
                            type="color"
                            aria-label="Brat text color"
                            value={colorInputInk}
                            onChange={(e) =>
                              lyrics.updateSettings({
                                bratTextColor: e.target.value.toLowerCase(),
                              })
                            }
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                          <span
                            className="block w-full h-full"
                            style={{ backgroundColor: colorInputInk }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            lyrics.updateSettings({
                              bratTextColor: bratText === 'auto' ? colorInputInk : 'auto',
                            })
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                            bratText === 'auto'
                              ? 'bg-amber-400/20 text-amber-200 border border-amber-400/35'
                              : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                          }`}
                        >
                          {bratText === 'auto' ? 'Auto' : bratText}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                role="group"
                aria-label="Lyrics style"
                className="flex items-center p-0.5 rounded-lg bg-white/5 border border-white/10"
              >
                {STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => lyrics.updateSettings({ style: opt.id })}
                    className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      lyrics.settings.style === opt.id
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-300 hover:text-zinc-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Lyrics position"
                  className="flex items-center p-0.5 rounded-lg bg-white/5 border border-white/10"
                >
                  {POSITION_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => lyrics.updateSettings({ position: opt.id })}
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        lyrics.settings.position === opt.id
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-300 hover:text-zinc-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {lyrics.hasTranslation && (
                  <button
                    type="button"
                    onClick={() =>
                      lyrics.updateSettings({ showTranslation: !lyrics.settings.showTranslation })
                    }
                    className={`min-h-[30px] px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      lyrics.settings.showTranslation
                        ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                        : 'bg-white/5 border-white/10 text-zinc-400'
                    }`}
                  >
                    Trans
                  </button>
                )}
              </div>
            </div>

            {/* Sync Offset & Hold Delay Sliders */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="lyrics-sync-offset" className="text-zinc-300 font-medium">
                    Sync Offset
                  </label>
                  <button
                    type="button"
                    onClick={() => lyrics.updateSettings({ offsetMs: 0 })}
                    title="Tap to reset sync offset to 0 ms"
                    className="font-mono text-amber-200 hover:text-amber-100 tabular-nums cursor-pointer"
                  >
                    {offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms
                  </button>
                </div>
                <input
                  id="lyrics-sync-offset"
                  type="range"
                  min={-3000}
                  max={3000}
                  step={50}
                  value={offsetMs}
                  onChange={(e) => lyrics.updateSettings({ offsetMs: Number(e.target.value) })}
                  style={{
                    background: `linear-gradient(to right, #f59e0b ${offsetPercent}%, rgba(255,255,255,0.14) ${offsetPercent}%)`,
                  }}
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="lyrics-hold-delay" className="text-zinc-300 font-medium">
                    Hold Delay
                  </label>
                  <span className="font-mono text-zinc-300 tabular-nums">{holdDelayMs} ms</span>
                </div>
                <input
                  id="lyrics-hold-delay"
                  type="range"
                  min={0}
                  max={1000}
                  step={25}
                  value={holdDelayMs}
                  onChange={(e) => lyrics.updateSettings({ holdDelayMs: Number(e.target.value) })}
                  style={{
                    background: `linear-gradient(to right, #f59e0b ${holdPercent}%, rgba(255,255,255,0.14) ${holdPercent}%)`,
                  }}
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>
            </div>

            {/* Shader Lyrics Font Quick Selector */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <Type className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <select
                  aria-label="Lyrics shader font"
                  value={
                    isUploadedLyricsFont
                      ? '__uploaded__'
                      : lyricsFontRevision === 0
                      ? '__default__'
                      : BUILT_IN_FONT_PRESETS.find((p) => p.fontFamily === lyricsFontFamily)?.id ??
                        '__custom__'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__default__') {
                      onResetLyricsFont();
                      return;
                    }
                    const matched = BUILT_IN_FONT_PRESETS.find((p) => p.id === val);
                    if (matched) {
                      onSelectLyricsFont(matched.label, matched.fontFamily);
                    }
                  }}
                  className="min-w-0 flex-1 min-h-[30px] px-2 rounded-lg bg-white/8 hover:bg-white/12 border border-white/10 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/60 cursor-pointer truncate"
                >
                  <option value="__default__" className="bg-zinc-900 text-zinc-100">
                    {animation === 'brat'
                      ? 'Brat Default (Archivo Narrow)'
                      : 'Default (Jakarta Sans)'}
                  </option>
                  {BUILT_IN_FONT_PRESETS.map((preset) => (
                    <option
                      key={preset.id}
                      value={preset.id}
                      className="bg-zinc-900 text-zinc-100"
                    >
                      {preset.label}
                    </option>
                  ))}
                  {isUploadedLyricsFont && (
                    <option value="__uploaded__" className="bg-zinc-900 text-amber-200">
                      Uploaded: {lyricsFontLabel}
                    </option>
                  )}
                  {!isUploadedLyricsFont &&
                    lyricsFontRevision > 0 &&
                    !BUILT_IN_FONT_PRESETS.some((p) => p.fontFamily === lyricsFontFamily) && (
                      <option value="__custom__" className="bg-zinc-900 text-amber-200">
                        Custom: {lyricsFontLabel}
                      </option>
                    )}
                </select>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => lyricsFontInputRef.current?.click()}
                  title="Upload custom font (.ttf, .otf, .woff, .woff2)"
                  className="min-h-[30px] px-2.5 rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-[11px] font-medium text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Upload
                </button>
                <button
                  type="button"
                  onClick={onOpenFontSettings}
                  title="Open all custom font presets in Settings"
                  className="min-h-[30px] px-2 rounded-lg bg-white/5 hover:bg-white/12 border border-white/10 text-[11px] font-medium text-zinc-300 hover:text-zinc-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  More
                </button>
              </div>
            </div>
          </div>

          {/* Search Form */}
          <form onSubmit={handleSubmitSearch} className="p-3 border-b border-white/10 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={lyrics.searchQuery}
                onChange={(e) => lyrics.setSearchQuery(e.target.value)}
                placeholder="Search song & artist (LRClib, LRC.red, Netease, Kugou)..."
                aria-label="Search lyrics"
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
              />
            </div>
            <button
              type="submit"
              disabled={lyrics.isSearching || !lyrics.searchQuery.trim()}
              className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/10 text-zinc-100 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              Find All
            </button>
          </form>

          {/* Results List */}
          <div className="overflow-y-auto studio-scroll p-2 flex-1 divide-y divide-white/[0.04]">
            {lyrics.isSearching ? (
              <div className="py-8 px-4 flex flex-col items-center justify-center gap-2 text-zinc-400">
                <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                <span className="text-xs">Searching lyrics...</span>
              </div>
            ) : lyrics.candidates.length === 0 ? (
              <div className="py-6 px-4 text-center text-xs text-zinc-400 leading-relaxed">
                {lyrics.searchError ||
                  (hasTrack
                    ? 'Tap LRCLIB / LRC.red, search above, upload a .lrc file, or click Demo.'
                    : 'Load an audio track, search above, upload a .lrc file, or click Demo to preview animations.')}
              </div>
            ) : (
              lyrics.candidates.map((candidate) => {
                const isSelected = lyrics.selectedCandidate?.id === candidate.id;
                const hasWordTags = Boolean(
                  candidate.syncedLyrics &&
                    (/!\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(candidate.syncedLyrics) ||
                      /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\].*<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(
                        candidate.syncedLyrics
                      ))
                );
                const isLrcRed = candidate.source === 'lrcred';
                return (
                  <div
                    key={candidate.id}
                    className={`w-full min-h-[50px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-amber-500/15 text-amber-100'
                        : 'text-zinc-200 hover:bg-white/8'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => lyrics.selectCandidate(candidate.id)}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-medium truncate">
                          {candidate.title}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400 truncate">
                          <span className="truncate">{candidate.artist}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-zinc-300 shrink-0">
                            {SOURCE_LABELS[candidate.source]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={candidate.isSynced ? 'text-amber-300 shrink-0' : 'shrink-0'}>
                            {hasWordTags
                              ? 'Word Sync'
                              : candidate.isSynced
                              ? 'Auto 75%'
                              : 'Plain'}
                          </span>
                          {candidate.duration ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums shrink-0">
                                {formatTime(candidate.duration)}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-amber-400 shrink-0" />}
                    </button>
                    {isLrcRed && (
                      <a
                        href={getSafeLrcRedUrl(candidate.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Credit: View lyrics on lrc.red"
                        className="shrink-0 min-h-[30px] px-2 flex items-center gap-1 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-400/30 text-[11px] font-medium text-red-200 transition-colors whitespace-nowrap"
                      >
                        <span>lrc.red</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        /* Tab 2: Text Animator & GLSL Effect Runner (Desktop & GLES) */
        <div className="overflow-y-auto studio-scroll p-4 flex-1 flex flex-col gap-4">
          {/* Quick Mode Activation & Sample Loop Banner */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="min-w-0">
              <p className="text-xs font-medium text-zinc-100">
                {animation === 'custom'
                  ? 'Custom Animator active on canvas'
                  : `Current text mode: ${ANIMATION_OPTIONS.find((a) => a.id === animation)?.label}`}
              </p>
              <p className="text-[11px] text-zinc-400">
                GLSL effects run on all text modes; Animator drives Custom mode.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {animation !== 'custom' && (
                <button
                  type="button"
                  onClick={() => lyrics.setAnimationType('custom')}
                  className="min-h-[32px] px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  Use Custom
                </button>
              )}
              <button
                type="button"
                onClick={lyrics.toggleSamplePreview}
                className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  lyrics.isSamplePreview
                    ? 'bg-lime-500/20 border-lime-400/45 text-lime-200'
                    : 'bg-white/8 hover:bg-white/14 border-white/10 text-zinc-100'
                }`}
              >
                {lyrics.isSamplePreview ? (
                  <Square className="w-3 h-3 fill-current shrink-0" />
                ) : (
                  <Play className="w-3 h-3 fill-current shrink-0" />
                )}
                <span>{lyrics.isSamplePreview ? 'Stop Demo' : 'Demo Loop'}</span>
              </button>
            </div>
          </div>

          {/* Section 1: Text Animator */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-100">Text Animator</h3>
              <button
                type="button"
                onClick={() => lyrics.updateAnimator({ ...DEFAULT_TEXT_ANIMATOR_CONFIG })}
                className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Reset Motion
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {ANIMATOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    lyrics.updateAnimator({ presetId: preset.id });
                    if (animation !== 'custom') {
                      lyrics.setAnimationType('custom');
                    }
                  }}
                  title={preset.description}
                  className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    animator.presetId === preset.id
                      ? 'bg-amber-500/25 border-amber-400/50 text-amber-100'
                      : 'bg-white/5 border-white/10 text-zinc-300 hover:text-zinc-50 hover:bg-white/10'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-1">
              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Amplitude</span>
                  <span className="font-mono text-zinc-200 tabular-nums">{animator.amplitude} px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  value={animator.amplitude}
                  onChange={(e) => lyrics.updateAnimator({ amplitude: Number(e.target.value) })}
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Frequency</span>
                  <span className="font-mono text-zinc-200 tabular-nums">
                    {animator.frequency.toFixed(1)} Hz
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={24}
                  step={0.5}
                  value={animator.frequency}
                  onChange={(e) => lyrics.updateAnimator({ frequency: Number(e.target.value) })}
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Rotation</span>
                  <span className="font-mono text-zinc-200 tabular-nums">
                    {animator.rotationDeg}°
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={45}
                  step={1}
                  value={animator.rotationDeg}
                  onChange={(e) => lyrics.updateAnimator({ rotationDeg: Number(e.target.value) })}
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Audio React</span>
                  <span className="font-mono text-zinc-200 tabular-nums">
                    {Math.round(animator.audioReactivity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={animator.audioReactivity}
                  onChange={(e) =>
                    lyrics.updateAnimator({ audioReactivity: Number(e.target.value) })
                  }
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Letter Stagger</span>
                  <span className="font-mono text-zinc-200 tabular-nums">{animator.staggerMs} ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={150}
                  step={5}
                  value={animator.staggerMs}
                  onChange={(e) => lyrics.updateAnimator({ staggerMs: Number(e.target.value) })}
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Letter Spacing</span>
                  <span className="font-mono text-zinc-200 tabular-nums">
                    {animator.letterSpacing} px
                  </span>
                </div>
                <input
                  type="range"
                  min={-4}
                  max={16}
                  step={1}
                  value={animator.letterSpacing}
                  onChange={(e) =>
                    lyrics.updateAnimator({ letterSpacing: Number(e.target.value) })
                  }
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>
            </div>

            {/* Custom Formula Editor when Custom Animator preset is chosen */}
            {animator.presetId === 'custom' && (
              <div className="mt-1 flex flex-col gap-2 pt-2.5 border-t border-white/10">
                <div className="text-[11px] text-zinc-400 leading-relaxed">
                  Variables: <span className="font-mono text-zinc-200">t, i, n, wp, lp, amp, freq, bass, mid, treble, beat</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  <label className="flex items-center gap-2 text-[11px]">
                    <span className="w-11 text-zinc-400 shrink-0">X (px)</span>
                    <input
                      type="text"
                      value={animator.customExpressionX}
                      onChange={(e) =>
                        lyrics.updateAnimator({ customExpressionX: e.target.value })
                      }
                      className="flex-1 min-h-[32px] px-2.5 rounded-lg bg-black/40 border border-white/12 font-mono text-[11px] text-zinc-100 focus:outline-none focus:border-amber-400/60"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-[11px]">
                    <span className="w-11 text-zinc-400 shrink-0">Y (px)</span>
                    <input
                      type="text"
                      value={animator.customExpressionY}
                      onChange={(e) =>
                        lyrics.updateAnimator({ customExpressionY: e.target.value })
                      }
                      className="flex-1 min-h-[32px] px-2.5 rounded-lg bg-black/40 border border-white/12 font-mono text-[11px] text-zinc-100 focus:outline-none focus:border-amber-400/60"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-[11px]">
                    <span className="w-11 text-zinc-400 shrink-0">Scale</span>
                    <input
                      type="text"
                      value={animator.customExpressionScale}
                      onChange={(e) =>
                        lyrics.updateAnimator({ customExpressionScale: e.target.value })
                      }
                      className="flex-1 min-h-[32px] px-2.5 rounded-lg bg-black/40 border border-white/12 font-mono text-[11px] text-zinc-100 focus:outline-none focus:border-amber-400/60"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-[11px]">
                    <span className="w-11 text-zinc-400 shrink-0">Rot</span>
                    <input
                      type="text"
                      value={animator.customExpressionRot}
                      onChange={(e) =>
                        lyrics.updateAnimator({ customExpressionRot: e.target.value })
                      }
                      className="flex-1 min-h-[32px] px-2.5 rounded-lg bg-black/40 border border-white/12 font-mono text-[11px] text-zinc-100 focus:outline-none focus:border-amber-400/60"
                    />
                  </label>
                </div>
                {formulaErrors && (
                  <p className="text-[11px] text-red-300 font-mono">{formulaErrors}</p>
                )}
              </div>
            )}
          </section>

          {/* Section 2: GLSL Effect Runner (Desktop GLSL + GLES) */}
          <section className="flex flex-col gap-2.5 pt-3 border-t border-white/10">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-zinc-100">
                GLSL Effect Runner (Desktop & GLES)
              </h3>
              <button
                type="button"
                onClick={() =>
                  lyrics.updateGlslEffect({
                    ...DEFAULT_GLSL_TEXT_EFFECT_CONFIG,
                    applyRevision: glslEffect.applyRevision + 1,
                  })
                }
                className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Reset Shader
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {GLSL_TEXT_EFFECT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectGlslPreset(preset.id)}
                  title={preset.description}
                  className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    glslEffect.presetId === preset.id
                      ? 'bg-sky-500/25 border-sky-400/50 text-sky-100'
                      : 'bg-white/5 border-white/10 text-zinc-300 hover:text-zinc-50 hover:bg-white/10'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleSelectGlslPreset('custom')}
                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  glslEffect.presetId === 'custom'
                    ? 'bg-amber-500/25 border-amber-400/50 text-amber-100'
                    : 'bg-white/5 border-white/10 text-zinc-300 hover:text-zinc-50 hover:bg-white/10'
                }`}
              >
                Custom GLSL
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div
                role="group"
                aria-label="GLSL shader dialect"
                className="flex items-center p-0.5 rounded-lg bg-white/5 border border-white/10"
              >
                {DIALECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      lyrics.updateGlslEffect({
                        dialect: opt.id,
                        applyRevision: glslEffect.applyRevision + 1,
                      })
                    }
                    className={`min-h-[28px] px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      glslEffect.dialect === opt.id
                        ? 'bg-zinc-100 text-zinc-950'
                        : 'text-zinc-300 hover:text-zinc-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 min-w-[140px] flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Effect Intensity</span>
                  <span className="font-mono text-zinc-200 tabular-nums">
                    {Math.round(glslEffect.intensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={glslEffect.intensity}
                  onChange={(e) =>
                    lyrics.updateGlslEffect({ intensity: Number(e.target.value) })
                  }
                  className="studio-range w-full h-1.5 rounded-full"
                />
              </div>
            </div>

            {/* Shader Source Editor & Compiler Diagnostics */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-zinc-400">
                  {glslCompileStatus ? (
                    glslCompileStatus.ok ? (
                      <span className="text-emerald-300">
                        Compiled ·{' '}
                        {glslCompileStatus.detectedDialect === 'desktop'
                          ? 'Desktop GLSL -> WebGL2'
                          : 'GLES 300 es'}
                      </span>
                    ) : (
                      <span className="text-red-300">Compile error (previous shader active)</span>
                    )
                  ) : (
                    'Ready for Desktop GLSL or GLES'
                  )}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleConvertShaderDialect('desktop')}
                    className="min-h-[26px] px-2 rounded-md bg-white/8 hover:bg-white/14 text-[11px] text-zinc-200 cursor-pointer whitespace-nowrap"
                  >
                    To Desktop 330
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConvertShaderDialect('gles')}
                    className="min-h-[26px] px-2 rounded-md bg-white/8 hover:bg-white/14 text-[11px] text-zinc-200 cursor-pointer whitespace-nowrap"
                  >
                    To GLES 300
                  </button>
                </div>
              </div>

              <textarea
                value={glslEffect.customFragmentSource}
                onChange={(e) =>
                  lyrics.updateGlslEffect({
                    presetId: 'custom',
                    customFragmentSource: e.target.value,
                  })
                }
                spellCheck={false}
                rows={7}
                aria-label="Custom GLSL fragment shader source"
                className="w-full p-2.5 rounded-xl bg-black/55 border border-white/12 font-mono text-[11px] leading-relaxed text-zinc-100 focus:outline-none focus:border-amber-400/60 resize-y"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono text-zinc-400 truncate">
                  uTexture, uResolution, uTime, uBass, uBeat, uWordProgress, uIntensity
                </span>
                <button
                  type="button"
                  onClick={() =>
                    lyrics.updateGlslEffect({
                      presetId: 'custom',
                      applyRevision: glslEffect.applyRevision + 1,
                    })
                  }
                  className="min-h-[32px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Apply Shader
                </button>
              </div>

              {glslCompileStatus && !glslCompileStatus.ok && glslCompileStatus.error && (
                <pre className="p-2 rounded-lg bg-red-950/60 border border-red-500/35 text-[10px] font-mono text-red-200 whitespace-pre-wrap break-words max-h-24 overflow-y-auto">
                  {glslCompileStatus.error}
                </pre>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Footer note & lrc.red attribution */}
      <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between gap-2 text-[11px] text-zinc-400">
        {lyrics.selectedCandidate?.source === 'lrcred' ? (
          <span className="truncate">
            Lyrics by{' '}
            <a
              href={getSafeLrcRedUrl(lyrics.selectedCandidate.sourceUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-red-300 hover:text-red-200 underline underline-offset-2 font-medium inline-flex items-center gap-1"
            >
              <span>lrc.red</span>
              <ExternalLink className="w-2.5 h-2.5 inline shrink-0" />
            </a>
          </span>
        ) : lyrics.candidates.some((c) => c.source === 'lrcred') ? (
          <span className="truncate">
            Includes data from{' '}
            <a
              href="https://lrc.red"
              target="_blank"
              rel="noopener noreferrer"
              className="text-red-300 hover:text-red-200 underline underline-offset-2 font-medium inline-flex items-center gap-1"
            >
              <span>lrc.red</span>
              <ExternalLink className="w-2.5 h-2.5 inline shrink-0" />
            </a>
          </span>
        ) : (
          <span className="truncate">
            {lyrics.lines.length > 0
              ? `${ANIMATION_OPTIONS.find((a) => a.id === animation)?.label ?? 'Classic'} · ${
                  GLSL_TEXT_EFFECT_PRESETS.find((g) => g.id === glslEffect.presetId)?.label ??
                  'Custom GLSL'
                }`
              : 'Continuous MilkDrop shader injection'}
          </span>
        )}
        {lyrics.lines.length > 0 && (
          <span className="tabular-nums shrink-0">{lyrics.lines.length} lines</span>
        )}
      </div>
    </div>
  );
}
