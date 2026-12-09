import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Keyboard,
  Link2,
  RotateCcw,
  SlidersHorizontal,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type { CustomFontsControls } from '../hooks/useCustomFonts';
import type { KeybindsControls } from '../hooks/useKeybinds';
import {
  BUILT_IN_FONT_PRESETS,
  KEYBIND_ACTIONS,
  KEYBIND_MODE_META,
  REGISTERED_CUSTOM_FONT_NAMES,
  type FontTargetId,
  type FpsCorner,
  type ShaderFpsSettings,
} from '../types/visualizer';

interface SettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  shaderFpsSettings: ShaderFpsSettings;
  onUpdateShaderFpsSettings: (next: ShaderFpsSettings) => void;
  customFonts: CustomFontsControls;
  keybinds: KeybindsControls;
  nativeLinkHref: string;
}

const CORNER_OPTIONS: Array<{ id: FpsCorner; label: string }> = [
  { id: 'top-left', label: 'Top-Left' },
  { id: 'top-right', label: 'Top-Right' },
  { id: 'bottom-left', label: 'Bottom-Left' },
  { id: 'bottom-right', label: 'Bottom-Right' },
];

const FONT_TARGETS: Array<{ id: FontTargetId; label: string; hint: string }> = [
  {
    id: 'lyricsShader',
    label: 'Shader Lyrics',
    hint: 'WebGL cumulative lyrics & translation',
  },
  {
    id: 'interface',
    label: 'Interface UI',
    hint: 'Controls, drawers, headers & labels',
  },
  {
    id: 'titleStamp',
    label: 'Title Stamp',
    hint: 'Melting artist & song title shader',
  },
  {
    id: 'fpsHud',
    label: 'FPS HUD',
    hint: 'Shader-injected frame rate counter',
  },
];

export function SettingsDrawer({
  isOpen,
  onClose,
  shaderFpsSettings,
  onUpdateShaderFpsSettings,
  customFonts,
  keybinds,
  nativeLinkHref,
}: SettingsDrawerProps) {
  const fontFileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTarget, setActiveTarget] = useState<FontTargetId>('lyricsShader');
  const [customNameInput, setCustomNameInput] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  if (!isOpen) return null;

  const activeKeybindMeta =
    KEYBIND_MODE_META.find((m) => m.id === keybinds.mode) ?? KEYBIND_MODE_META[0];

  const handleCopyNativeLink = async () => {
    try {
      await navigator.clipboard.writeText(nativeLinkHref);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const { enabled, corner } = shaderFpsSettings;
  const activeFontSlot = customFonts.fonts[activeTarget];
  const activeTargetMeta = FONT_TARGETS.find((t) => t.id === activeTarget)!;
  const registeredName = REGISTERED_CUSTOM_FONT_NAMES[activeTarget];

  const handleFontFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void customFonts.uploadFontFile(activeTarget, file);
    }
    event.target.value = '';
  };

  const handleApplyCustomName = (event: FormEvent) => {
    event.preventDefault();
    if (!customNameInput.trim()) return;
    customFonts.applyCustomFamilyName(activeTarget, customNameInput);
    setCustomNameInput('');
  };

  return (
    <div
      role="dialog"
      aria-label="Visualizer settings"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+10rem)] sm:left-auto sm:right-4 sm:bottom-28 z-40 sm:w-[420px] rounded-2xl bg-zinc-950/92 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-14.5rem)] sm:max-h-[72dvh]"
    >
      <input
        ref={fontFileInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        onChange={handleFontFileChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <SlidersHorizontal className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-zinc-100 whitespace-nowrap">
            Visualizer Settings
          </h2>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings panel"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="p-4 flex flex-col gap-4 overflow-y-auto studio-scroll">
        {/* Show Shader FPS Counter Toggle */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-100">
              Show Shader FPS Counter
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Injects live FPS into MilkDrop&apos;s feedback shader for warped trails
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() =>
              onUpdateShaderFpsSettings({
                ...shaderFpsSettings,
                enabled: !enabled,
              })
            }
            className={`min-h-[36px] min-w-[54px] px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              enabled
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-white/5 border-white/10 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {enabled ? 'On' : 'Off'}
          </button>
        </div>

        {/* Corner Selector */}
        <div className="flex flex-col gap-2 pt-3 border-t border-white/10">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-300">HUD Corner</span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              250ms sample
            </span>
          </div>

          <div
            role="group"
            aria-label="FPS counter corner position"
            className="grid grid-cols-2 gap-1.5 p-1.5 rounded-xl bg-white/5 border border-white/10"
          >
            {CORNER_OPTIONS.map((option) => {
              const active = corner === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() =>
                    onUpdateShaderFpsSettings({
                      ...shaderFpsSettings,
                      corner: option.id,
                    })
                  }
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    active
                      ? enabled
                        ? 'bg-amber-400 text-zinc-950 shadow-sm font-semibold'
                        : 'bg-zinc-100 text-zinc-950 shadow-sm font-semibold'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Fonts Section for Every Text Type */}
        <div className="flex flex-col gap-3 pt-3 border-t border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Type className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-semibold text-zinc-100">Custom Fonts</span>
            </div>
            <span className="font-mono text-[11px] text-zinc-400 truncate">
              {registeredName}
            </span>
          </div>

          {/* Text Type Selector */}
          <div
            role="tablist"
            aria-label="Text surface font target"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
          >
            {FONT_TARGETS.map((target) => {
              const active = activeTarget === target.id;
              return (
                <button
                  key={target.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    customFonts.clearFontError();
                    setActiveTarget(target.id);
                  }}
                  className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 shadow-sm font-semibold'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                  }`}
                >
                  {target.label}
                </button>
              );
            })}
          </div>

          {/* Active Font Info + Upload / Reset */}
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p
                  className="text-xs font-semibold text-amber-200 truncate"
                  style={{ fontFamily: activeFontSlot.fontFamily }}
                >
                  {activeFontSlot.label}
                </p>
                <p className="text-[11px] text-zinc-400 truncate">
                  {activeFontSlot.uploadedFileName
                    ? `File: ${activeFontSlot.uploadedFileName}`
                    : activeTargetMeta.hint}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => fontFileInputRef.current?.click()}
                  title="Load .ttf, .otf, .woff, or .woff2 font file"
                  className="min-h-[34px] px-2.5 flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Upload</span>
                </button>

                <button
                  type="button"
                  onClick={() => customFonts.resetTargetFont(activeTarget)}
                  title="Reset to default font"
                  aria-label={`Reset ${activeTargetMeta.label} font`}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-300 hover:text-zinc-50 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {customFonts.fontError && (
              <p className="text-[11px] text-red-300">{customFonts.fontError}</p>
            )}

            {/* Curated Built-In Presets */}
            <div className="grid grid-cols-2 gap-1.5">
              {BUILT_IN_FONT_PRESETS.map((preset) => {
                const isSelected =
                  !activeFontSlot.uploadedFileName &&
                  activeFontSlot.fontFamily === preset.fontFamily;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      customFonts.selectPresetFont(activeTarget, preset.label, preset.fontFamily)
                    }
                    style={{ fontFamily: preset.fontFamily }}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs border text-left truncate transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Custom System / Font-Family Input */}
            <form onSubmit={handleApplyCustomName} className="flex items-center gap-1.5 pt-0.5">
              <input
                type="text"
                value={customNameInput}
                onChange={(e) => setCustomNameInput(e.target.value)}
                placeholder="Or enter font name (e.g. Georgia)..."
                aria-label="Custom font family name"
                className="flex-1 min-w-0 min-h-[34px] px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
              />
              <button
                type="submit"
                disabled={!customNameInput.trim()}
                className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/16 border border-white/10 text-xs font-medium text-zinc-100 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                Apply
              </button>
            </form>
          </div>
        </div>

        {/* Individual Native Aspect Ratio Link */}
        <div className="flex flex-col gap-2 pt-3 border-t border-white/10">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-zinc-100">
              Individual Native Aspect Link
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Open directly in your screen&apos;s native aspect ratio in a standalone tab or browser source.
          </p>
          <div className="flex items-center gap-1.5 rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <a
              href={nativeLinkHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-0 font-mono text-[11px] text-amber-200 hover:text-amber-100 underline decoration-amber-400/40 underline-offset-2 truncate px-1"
            >
              {nativeLinkHref}
            </a>
            <button
              type="button"
              onClick={() => void handleCopyNativeLink()}
              aria-label="Copy native aspect ratio link"
              className="min-h-[32px] px-2.5 flex items-center gap-1 rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-xs font-medium text-zinc-100 transition-colors cursor-pointer shrink-0"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <a
              href={nativeLinkHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open native aspect ratio link in new tab"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Controller Keybind Modes: PC, Mobile, HaierRCRemote, Custom */}
        <div className="flex flex-col gap-2.5 pt-3 border-t border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Keyboard className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-semibold text-zinc-100">
                Controller Keybind Mode
              </span>
            </div>
            {keybinds.lastKeySeen && (
              <span className="font-mono text-[10px] text-emerald-300 truncate max-w-[150px]">
                Last: {keybinds.lastKeySeen}
              </span>
            )}
          </div>

          <div
            role="group"
            aria-label="Controller keybind mode"
            className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
          >
            {KEYBIND_MODE_META.map((modeMeta) => {
              const active = keybinds.mode === modeMeta.id;
              return (
                <button
                  key={modeMeta.id}
                  type="button"
                  onClick={() => keybinds.setMode(modeMeta.id)}
                  className={`min-h-[34px] px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                    active
                      ? 'bg-amber-400 text-zinc-950 font-semibold shadow-sm'
                      : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                  }`}
                >
                  {modeMeta.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-zinc-400">{activeKeybindMeta.description}</p>
            <div className="flex items-center gap-1 shrink-0">
              {keybinds.mode !== 'custom' ? (
                <button
                  type="button"
                  onClick={() => keybinds.cloneModeToCustom(keybinds.mode as Exclude<typeof keybinds.mode, 'custom'>)}
                  className="min-h-[28px] px-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap"
                >
                  Clone to Custom
                </button>
              ) : (
                <button
                  type="button"
                  onClick={keybinds.resetCustomBindings}
                  title="Reset custom keybinds"
                  className="min-h-[28px] px-2 flex items-center gap-1 rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-white/[0.03] border border-white/10 divide-y divide-white/[0.06]">
            {KEYBIND_ACTIONS.map(({ id, label }) => {
              const binding = keybinds.activeBindings[id];
              const isCapturing = keybinds.capturingAction === id;
              return (
                <div
                  key={id}
                  className="px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="text-zinc-200 truncate">{label}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        isCapturing ? keybinds.cancelCapture() : keybinds.startCapture(id)
                      }
                      title="Click then press any keyboard or remote button to bind"
                      className={`min-h-[28px] px-2.5 rounded-lg font-mono text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                        isCapturing
                          ? 'bg-amber-500 text-zinc-950 border-amber-300 font-semibold animate-pulse'
                          : 'bg-white/8 hover:bg-white/14 border-white/12 text-amber-200'
                      }`}
                    >
                      {isCapturing ? 'Press key...' : binding.label || 'Unbound'}
                    </button>
                    {keybinds.mode === 'custom' && binding.key && !isCapturing && (
                      <button
                        type="button"
                        onClick={() => keybinds.clearCustomBinding(id)}
                        aria-label={`Clear ${label} keybind`}
                        title="Unbind key"
                        className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-red-300 hover:bg-white/10 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
        <span>Supports .ttf · .otf · .woff · .woff2</span>
        <span>Included in exports</span>
      </div>
    </div>
  );
}
