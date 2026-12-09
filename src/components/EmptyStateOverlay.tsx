import { useRef, type ChangeEvent } from 'react';
import { Music, Upload } from 'lucide-react';

interface EmptyStateOverlayProps {
  onSelectFile: (file: File) => void;
  isDragging: boolean;
}

export function EmptyStateOverlay({ onSelectFile, isDragging }: EmptyStateOverlayProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    event.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center px-4 pt-20 pb-48 sm:pb-36 overflow-y-auto pointer-events-none">
      <input
        ref={inputRef}
        type="file"
        accept=".mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm,audio/*"
        onChange={handleChange}
        className="hidden"
        aria-hidden="true"
      />

      <div
        className={`w-full max-w-md rounded-3xl bg-zinc-950/75 backdrop-blur-xl border p-5 sm:p-8 text-center shadow-2xl pointer-events-auto transition-colors my-auto ${
          isDragging ? 'border-amber-400 bg-zinc-900/90' : 'border-white/12'
        }`}
      >
        <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center text-amber-300">
          <Music className="w-6 h-6" />
        </div>

        <h2 className="mt-4 font-display text-xl sm:text-2xl font-semibold text-zinc-50 text-balance">
          {isDragging ? 'Drop audio track to visualize' : 'Load a track to begin'}
        </h2>

        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          Render reactive MilkDrop shaders in real time and export synchronized video directly on your device.
        </p>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-5 sm:mt-6 w-full min-h-[48px] px-5 py-3 flex items-center justify-center gap-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-zinc-950 font-semibold text-sm transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        >
          <Upload className="w-4 h-4 shrink-0" />
          <span>Choose Audio File</span>
        </button>

        <p className="mt-4 text-xs text-zinc-500 tracking-wide">
          MP3 · WAV · FLAC · OGG · M4A · OPUS
        </p>
      </div>
    </div>
  );
}
