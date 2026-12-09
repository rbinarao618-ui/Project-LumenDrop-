import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Search, X } from 'lucide-react';
import type { PresetEntry } from '../types/visualizer';

interface PresetSelectorProps {
  presets: PresetEntry[];
  currentIndex: number;
  onSelectIndex: (index: number) => void;
  onPrev: () => void;
  onNext: () => void;
  autoCycle: boolean;
  onToggleAutoCycle: () => void;
}

const ROW_HEIGHT = 44;
const OVERSCAN_ROWS = 6;

export function PresetSelector({
  presets,
  currentIndex,
  onSelectIndex,
  onPrev,
  onNext,
  autoCycle,
  onToggleAutoCycle,
}: PresetSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const currentPreset = presets[currentIndex];

  const filteredPresets = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return presets.map((preset, index) => ({ preset, index }));
    }
    return presets
      .map((preset, index) => ({ preset, index }))
      .filter(({ preset }) => preset.name.toLowerCase().includes(trimmed));
  }, [presets, query]);

  // Close popover on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Measure listbox height & scroll active preset into view on open
  useEffect(() => {
    if (!isOpen) return;
    const listEl = listRef.current;
    if (!listEl) return;

    const measuredHeight = listEl.clientHeight || 320;
    setViewportHeight(measuredHeight);

    const activePos = filteredPresets.findIndex((item) => item.index === currentIndex);
    if (activePos >= 0) {
      const targetScroll = Math.max(
        0,
        activePos * ROW_HEIGHT - measuredHeight / 2 + ROW_HEIGHT / 2
      );
      listEl.scrollTop = targetScroll;
      setScrollTop(targetScroll);
    } else {
      listEl.scrollTop = 0;
      setScrollTop(0);
    }
    // Intentionally center only when opening the popover
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Reset scroll to top when user types a new search query
  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    listRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [query, isOpen]);

  const totalCount = filteredPresets.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const endIndex = Math.min(totalCount, startIndex + visibleCount);

  const visibleItems = filteredPresets.slice(startIndex, endIndex);
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalCount - endIndex) * ROW_HEIGHT);

  return (
    <div ref={containerRef} className="relative flex items-center gap-1 min-w-0 flex-1 sm:flex-initial">
      <button
        type="button"
        onClick={onPrev}
        aria-label="Previous preset"
        title="Previous preset (Left arrow)"
        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/12 text-zinc-200 border border-white/10 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        title={currentPreset?.name ?? 'Select preset'}
        className="min-h-[44px] flex-1 sm:w-52 md:w-64 px-3 flex items-center justify-between gap-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-100 border border-white/10 transition-colors min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      >
        <span className="text-xs sm:text-sm font-medium truncate text-left">
          {currentPreset?.name ?? 'Loading presets...'}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      <button
        type="button"
        onClick={onNext}
        aria-label="Next preset"
        title="Next preset (Right arrow)"
        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/12 text-zinc-200 border border-white/10 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      >
        <ChevronRight className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={onToggleAutoCycle}
        aria-pressed={autoCycle}
        title="Auto-cycle presets every 15 seconds"
        className={`min-h-[44px] px-3 flex items-center justify-center gap-1.5 rounded-xl border transition-colors shrink-0 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
          autoCycle
            ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
            : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300'
        }`}
      >
        <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${autoCycle ? 'text-amber-300' : ''}`} />
        <span className="text-xs font-medium">15s</span>
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Preset browser"
          className="fixed inset-x-3 bottom-24 sm:absolute sm:inset-x-auto sm:left-0 sm:bottom-full sm:mb-3 z-40 sm:w-96 rounded-2xl bg-zinc-950/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[60dvh] sm:max-h-[380px]"
        >
          <div className="p-3 border-b border-white/10 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${presets.length.toLocaleString()} MilkDrop presets...`}
                aria-label="Search presets"
                className="w-full min-h-[40px] pl-9 pr-8 py-1.5 rounded-xl bg-white/5 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/60"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close preset browser"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-white/10 sm:hidden cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            ref={listRef}
            role="listbox"
            aria-label="MilkDrop presets"
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="overflow-y-auto studio-scroll p-1.5 flex-1"
          >
            {filteredPresets.length === 0 ? (
              <div className="py-8 px-4 text-center text-sm text-zinc-400">
                No presets match "{query}".
              </div>
            ) : (
              <div>
                {topSpacerHeight > 0 && <div style={{ height: topSpacerHeight }} aria-hidden="true" />}
                {visibleItems.map(({ preset, index }) => {
                  const isSelected = index === currentIndex;
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onSelectIndex(index);
                        setIsOpen(false);
                      }}
                      className={`w-full h-[44px] px-3 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500/15 text-amber-200'
                          : 'text-zinc-300 hover:bg-white/8 hover:text-zinc-50'
                      }`}
                    >
                      <span className="text-xs sm:text-sm truncate">{preset.name}</span>
                      {isSelected && <Check className="w-4 h-4 text-amber-400 shrink-0" />}
                    </button>
                  );
                })}
                {bottomSpacerHeight > 0 && (
                  <div style={{ height: bottomSpacerHeight }} aria-hidden="true" />
                )}
              </div>
            )}
          </div>

          <div className="px-3 py-2 border-t border-white/10 flex items-center justify-between text-[11px] text-zinc-400">
            <span>
              {filteredPresets.length.toLocaleString()} of {presets.length.toLocaleString()} presets
            </span>
            <span className="tabular-nums">
              #{(currentIndex + 1).toLocaleString()} active
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
