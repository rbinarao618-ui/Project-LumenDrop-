import { useEffect, useRef } from 'react';

/**
 * Keeps the mobile/desktop screen awake while music playback or video export is active.
 */
export function useWakeLock(active: boolean): void {
  const sentinelRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    let cancelled = false;

    const acquire = async () => {
      if (!active || cancelled) return;
      if (!('wakeLock' in navigator) || typeof navigator.wakeLock?.request !== 'function') {
        return;
      }
      if (document.visibilityState !== 'visible') return;

      try {
        if (sentinelRef.current && !sentinelRef.current.released) {
          return;
        }
        const sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
      } catch {
        // Wake Lock can be denied in low-battery mode or restricted iframes; fail silently.
      }
    };

    const release = async () => {
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel && !sentinel.released) {
        try {
          await sentinel.release();
        } catch {
          // Ignore release errors
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && active) {
        void acquire();
      }
    };

    if (active) {
      void acquire();
      document.addEventListener('visibilitychange', handleVisibilityChange);
    } else {
      void release();
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void release();
    };
  }, [active]);
}
