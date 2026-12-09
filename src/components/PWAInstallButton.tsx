import { Download, Plus, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { canInstall, isInstalled, showIOSModal, setShowIOSModal, triggerInstall } = usePWAInstall();

  if (isInstalled || !canInstall) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void triggerInstall()}
        aria-label="Install LumenDrop desktop or home screen app"
        title="Install LumenDrop as a standalone Desktop / Home Screen app"
        className="min-h-[44px] min-w-[44px] px-3 py-2 flex items-center justify-center gap-2 rounded-xl text-amber-300 hover:text-amber-200 hover:bg-amber-500/15 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className="text-xs font-medium hidden md:inline">Install App</span>
      </button>

      {showIOSModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install LumenDrop on iOS or iPadOS"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowIOSModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-zinc-950 border border-white/15 p-5 shadow-2xl text-zinc-100 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Install LumenDrop</h2>
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                aria-label="Close install instructions"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="space-y-3 text-xs text-zinc-300">
              <li className="flex items-center gap-2.5">
                <Share className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <Plus className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  2. Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                </span>
              </li>
            </ol>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <span
      role="status"
      title="Offline — local audio, `.lrc` files, and cached presets remain available"
      className="inline-flex items-center gap-1.5 text-xs text-amber-300/90 whitespace-nowrap shrink-0"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span className="hidden sm:inline">Offline</span>
    </span>
  );
}
