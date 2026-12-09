import { Stamp, X } from 'lucide-react';
import type { TitleStampControls } from '../hooks/useTitleStamp';
import type { StampMode } from '../types/visualizer';

interface TitleStampDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  titleStamp: TitleStampControls;
}

const STAMP_MODES: Array<{ id: StampMode; label: string; hint: string }> = [
  { id: 'stacked', label: 'Stacked (2-Line)', hint: 'Artist\\nTitle together' },
  { id: 'staggered', label: 'Staggered (1.2s)', hint: 'Artist, then Title' },
];

export function TitleStampDrawer({ isOpen, onClose, titleStamp }: TitleStampDrawerProps) {
  if (!isOpen) return null;

  const {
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
  } = titleStamp;

  const hasArtist = artist.trim().length > 0;
  const hasTitle = title.trim().length > 0;
  const hasAny = hasArtist || hasTitle;

  return (
    <div
      role="dialog"
      aria-label="Title stamp controls"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+10rem)] sm:left-auto sm:right-4 sm:bottom-28 z-40 sm:w-[400px] rounded-2xl bg-zinc-950/92 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-y-auto flex flex-col max-h-[calc(100dvh-14.5rem)] sm:max-h-[74dvh]"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Stamp className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-zinc-100 whitespace-nowrap">
            MilkDrop Title Stamp
          </h2>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close title stamp panel"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 flex flex-col gap-3.5">
        {/* Two Separate Text Inputs: Artist & Song Title */}
        <div className="flex flex-col gap-2.5">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-zinc-400">Artist</span>
            <input
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="e.g. Daft Punk"
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-zinc-400">Song Title</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Instant Crush"
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
            />
          </label>
        </div>

        {/* Stamp Mode Toggle */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-400">Stamp Mode</span>
          <div
            role="group"
            aria-label="Stamp mode"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/5 border border-white/10"
          >
            {STAMP_MODES.map((mode) => {
              const active = stampMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  title={mode.hint}
                  onClick={() => setStampMode(mode.id)}
                  className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                      : 'text-zinc-300 hover:text-zinc-50'
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick-Trigger Buttons */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={!hasAny}
            onClick={stampBoth}
            className="min-h-[44px] px-3 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-zinc-950 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Stamp Both
          </button>

          <button
            type="button"
            disabled={!hasArtist}
            onClick={stampArtist}
            className="min-h-[44px] px-3 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-100 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Artist Only
          </button>

          <button
            type="button"
            disabled={!hasTitle}
            onClick={stampTitle}
            className="min-h-[44px] px-3 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-100 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Title Only
          </button>
        </div>

        {/* Auto-Stamp Toggle */}
        <div className="pt-1 flex items-center justify-between gap-3 border-t border-white/10">
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-200">
              Auto-Stamp
            </p>
            <p className="text-[11px] text-zinc-400">
              Melt into shaders on track start &amp; preset change
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoStamp}
            onClick={() => setAutoStamp(!autoStamp)}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              autoStamp
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-white/5 border-white/10 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {autoStamp ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      {/* Footer Hint */}
      <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between text-[11px] text-zinc-400">
        <span>Press T anytime to stamp</span>
        <span>Melts via MilkDrop shader</span>
      </div>
    </div>
  );
}
