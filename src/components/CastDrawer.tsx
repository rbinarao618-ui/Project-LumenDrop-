import { useState, type FormEvent } from 'react';
import {
  Cast,
  Check,
  Copy,
  Keyboard,
  Power,
  Radio,
  RefreshCw,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { KeybindsControls } from '../hooks/useKeybinds';
import type { TvStreamControls, TvStreamFps } from '../hooks/useTvStream';
import { KEYBIND_MODE_META } from '../types/visualizer';

interface CastDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  tvStream: TvStreamControls;
  keybinds: KeybindsControls;
  onOpenKeybindSettings: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
}

const STREAM_FPS_OPTIONS: TvStreamFps[] = [24, 30];

export function CastDrawer({
  isOpen,
  onClose,
  tvStream,
  keybinds,
  onOpenKeybindSettings,
  isMuted,
  onToggleMute,
}: CastDrawerProps) {
  const [copiedId, setCopiedId] = useState(false);
  const [targetPeerInput, setTargetPeerInput] = useState('');

  if (!isOpen) return null;

  const {
    status,
    roomCode,
    peerId,
    connectedTvPeerId,
    streamFps,
    includeAudio,
    isStreaming,
    isTvConnected,
    error,
  } = tvStream;

  const statusText =
    status === 'connected'
      ? `Streaming 1280×720 · ${streamFps}fps · H.264 (≤2 Mbps)`
      : status === 'waiting'
      ? 'Waiting for TV receiver...'
      : status === 'starting'
      ? 'Opening PeerJS stream...'
      : status === 'error'
      ? 'Stream error'
      : 'Ready to cast';

  const handleCopyPeerId = async () => {
    if (!peerId) return;
    try {
      await navigator.clipboard.writeText(peerId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCallTarget = (event: FormEvent) => {
    event.preventDefault();
    void tvStream.callTargetPeer(targetPeerInput);
  };

  return (
    <div
      role="dialog"
      aria-label="Cast to TV via PeerJS"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+10rem)] sm:left-auto sm:right-4 sm:bottom-28 z-40 sm:w-[410px] rounded-2xl bg-zinc-950/92 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-14.5rem)] sm:max-h-[74dvh]"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Cast
            className={`w-4 h-4 shrink-0 ${
              isTvConnected ? 'text-emerald-400' : 'text-amber-400'
            }`}
          />
          <h2 className="font-display text-sm font-semibold text-zinc-100 whitespace-nowrap">
            Cast to TV · PeerJS
          </h2>
          {isTvConnected ? (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-mono font-semibold text-emerald-200 uppercase">
              Live
            </span>
          ) : isStreaming ? (
            <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-[10px] font-mono font-semibold text-amber-200 uppercase">
              Ready
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close Cast menu"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="p-4 flex flex-col gap-3.5 overflow-y-auto studio-scroll">
        {/* Error Notice */}
        {error && (
          <div className="rounded-xl bg-red-950/70 border border-red-500/35 px-3 py-2 text-xs text-red-100 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={tvStream.clearError}
              className="text-red-200 hover:text-white shrink-0 cursor-pointer"
              aria-label="Dismiss cast error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* PeerJS Host Stream Card */}
        <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100 min-w-0">
              <Radio
                className={`w-3.5 h-3.5 shrink-0 ${
                  isTvConnected
                    ? 'text-emerald-400'
                    : isStreaming
                    ? 'text-amber-400 animate-pulse'
                    : 'text-zinc-400'
                }`}
              />
              <span>WebRTC PeerJS Broadcast</span>
            </div>
            <span className="text-[11px] text-zinc-400 truncate">{statusText}</span>
          </div>

          {isStreaming && roomCode ? (
            <div className="rounded-xl bg-black/50 border border-white/10 p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                  4-Digit Room Code
                </p>
                <div className="flex items-baseline gap-2.5 mt-0.5">
                  <span className="font-mono text-3xl font-bold tracking-[0.22em] text-amber-300 select-all">
                    {roomCode}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400 truncate">{peerId}</span>
                </div>
                {connectedTvPeerId && (
                  <p className="text-[11px] text-emerald-300 mt-1 truncate">
                    TV Connected: {connectedTvPeerId}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyPeerId()}
                  title="Copy Peer ID"
                  aria-label="Copy Peer ID"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-200 cursor-pointer"
                >
                  {copiedId ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void tvStream.regenerateCode()}
                  title="Generate new 4-digit code"
                  aria-label="Generate new 4-digit code"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-200 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Starts a <span className="font-mono text-zinc-200">lumendrop-XXXX</span> PeerJS
              room streaming <span className="text-zinc-200">1280×720 H.264 (≤2 Mbps)</span>{' '}
              from an offscreen canvas without touching your visualizer layout.
            </p>
          )}

          {isStreaming ? (
            <button
              type="button"
              onClick={tvStream.stopStream}
              className="w-full min-h-[42px] px-4 flex items-center justify-center gap-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-xs font-semibold text-red-200 transition-colors cursor-pointer"
            >
              <Power className="w-4 h-4" />
              <span>Stop Cast Stream</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void tvStream.startStream()}
              className="w-full min-h-[42px] px-4 flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Tv className="w-4 h-4" />
              <span>Start Cast ({streamFps}fps · 720p H.264)</span>
            </button>
          )}
        </div>

        {/* Direct Call External TV Receiver Peer ID / Code */}
        <form
          onSubmit={handleCallTarget}
          className="rounded-xl bg-white/[0.03] border border-white/10 p-3 flex flex-col gap-2"
        >
          <span className="text-xs font-semibold text-zinc-200">
            Connect to External TV Peer
          </span>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={targetPeerInput}
              onChange={(e) => setTargetPeerInput(e.target.value)}
              placeholder="4-digit code or Peer ID..."
              aria-label="External TV 4-digit code or PeerJS ID"
              className="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 rounded-xl bg-white/5 border border-white/12 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 placeholder:font-sans focus:outline-none focus:border-amber-400/60"
            />
            <button
              type="submit"
              disabled={!targetPeerInput.trim()}
              className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/10 text-xs font-semibold text-zinc-100 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              Send Stream
            </button>
          </div>
        </form>

        {/* Stream Settings (Applies only to offscreen Cast stream) */}
        <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-300 font-medium">Offscreen Cast FPS</span>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/5 border border-white/10">
              {STREAM_FPS_OPTIONS.map((fpsVal) => (
                <button
                  key={fpsVal}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => tvStream.setStreamFps(fpsVal)}
                  className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-mono font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    streamFps === fpsVal
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'text-zinc-300 hover:text-zinc-50'
                  }`}
                >
                  {fpsVal} fps
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-300 font-medium">Track Audio in Stream</span>
            <button
              type="button"
              role="switch"
              aria-checked={includeAudio}
              disabled={isStreaming}
              onClick={() => tvStream.setIncludeAudio(!includeAudio)}
              className={`min-h-[30px] px-3 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                includeAudio
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {includeAudio ? 'Included' : 'Video Only'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-300 font-medium">Phone Speaker Audio</span>
            <button
              type="button"
              onClick={onToggleMute}
              className={`min-h-[30px] px-3 flex items-center gap-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                isMuted
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-zinc-200 hover:bg-white/10'
              }`}
            >
              {isMuted ? (
                <VolumeX className="w-3.5 h-3.5" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
              <span>{isMuted ? 'Phone Muted' : 'Playing on Phone'}</span>
            </button>
          </div>

          <div className="pt-2 border-t border-white/10 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                <Keyboard className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Controller Keybinds</span>
              </div>
              <button
                type="button"
                onClick={onOpenKeybindSettings}
                className="text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                Customize
              </button>
            </div>
            <div
              role="group"
              aria-label="Quick controller keybind mode"
              className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-white/5 border border-white/10"
            >
              {KEYBIND_MODE_META.map((modeMeta) => {
                const active = keybinds.mode === modeMeta.id;
                return (
                  <button
                    key={modeMeta.id}
                    type="button"
                    onClick={() => keybinds.setMode(modeMeta.id)}
                    title={modeMeta.description}
                    className={`min-h-[30px] px-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                      active
                        ? 'bg-amber-400 text-zinc-950 font-semibold shadow-sm'
                        : 'text-zinc-300 hover:text-zinc-50 hover:bg-white/5'
                    }`}
                  >
                    {modeMeta.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
        <span>1280×720 · {streamFps}fps · H.264 ≤2 Mbps</span>
        <span>Wake Lock: {isStreaming ? 'Active' : 'Standby'}</span>
      </div>
    </div>
  );
}
