import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_KEYBIND_PRESETS,
  KEYBIND_ACTIONS,
  type KeybindActionId,
  type KeyBindingEntry,
  type KeybindMap,
  type KeybindModeId,
} from '../types/visualizer';

const STORAGE_KEY = 'lumendrop.keybinds.v1';

interface StoredKeybindsState {
  mode: KeybindModeId;
  customBindings: KeybindMap;
}

function cloneMap(source: KeybindMap): KeybindMap {
  const result = {} as KeybindMap;
  for (const { id } of KEYBIND_ACTIONS) {
    const entry = source[id];
    result[id] = {
      key: entry.key,
      code: entry.code,
      label: entry.label,
      aliases: entry.aliases ? [...entry.aliases] : undefined,
    };
  }
  return result;
}

function loadStoredKeybinds(): StoredKeybindsState {
  const fallback: StoredKeybindsState = {
    mode: 'pc',
    customBindings: cloneMap(DEFAULT_KEYBIND_PRESETS.custom),
  };

  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredKeybindsState>;
    const validModes: KeybindModeId[] = ['pc', 'mobile', 'haierRcRemote', 'custom'];
    const mode: KeybindModeId =
      parsed.mode && validModes.includes(parsed.mode) ? parsed.mode : 'pc';
    const custom = cloneMap(DEFAULT_KEYBIND_PRESETS.custom);
    if (parsed.customBindings && typeof parsed.customBindings === 'object') {
      for (const { id } of KEYBIND_ACTIONS) {
        const savedEntry = parsed.customBindings[id];
        if (savedEntry && typeof savedEntry.label === 'string' && typeof savedEntry.key === 'string') {
          custom[id] = {
            key: savedEntry.key,
            code: typeof savedEntry.code === 'string' ? savedEntry.code : undefined,
            label: savedEntry.label,
            aliases: Array.isArray(savedEntry.aliases) ? savedEntry.aliases : undefined,
          };
        }
      }
    }
    return { mode, customBindings: custom };
  } catch {
    return fallback;
  }
}

export function formatCapturedKeyLabel(key: string, code: string): string {
  if (key === ' ') return 'Space';
  if (key === 'ArrowLeft') return '← Left';
  if (key === 'ArrowRight') return '→ Right';
  if (key === 'ArrowUp') return '↑ Up';
  if (key === 'ArrowDown') return '↓ Down';
  if (key === 'ColorF0Red') return 'Red Key';
  if (key === 'ColorF1Green') return 'Green Key';
  if (key === 'ColorF2Yellow') return 'Yellow Key';
  if (key === 'ColorF3Blue') return 'Blue Key';
  if (key === 'MediaPlayPause') return 'Media Play/Pause';
  if (key === 'MediaTrackNext') return 'Media Next';
  if (key === 'MediaTrackPrevious') return 'Media Prev';
  if (key === 'MediaRewind') return 'Rewind';
  if (key === 'MediaFastForward') return 'FastFwd';
  if (key === 'AudioVolumeUp') return 'Vol +';
  if (key === 'AudioVolumeDown') return 'Vol −';
  if (key === 'AudioVolumeMute') return 'Mute';
  if (key === 'Unidentified' && code) return code;
  if (key.length === 1) return key.toUpperCase();
  return key;
}

function matchesBinding(event: KeyboardEvent, binding: KeyBindingEntry): boolean {
  if (!binding.key && !binding.code) return false;

  const evKey = event.key;
  const evKeyLower = evKey.toLowerCase();

  if (binding.key) {
    if (binding.key === evKey) return true;
    if (binding.key.length === 1 && binding.key.toLowerCase() === evKeyLower) return true;
  }

  if (binding.code && event.code && binding.code === event.code && evKey !== 'Process') {
    return true;
  }

  if (binding.aliases) {
    for (const alias of binding.aliases) {
      if (alias === evKey) return true;
      if (alias.length === 1 && alias.toLowerCase() === evKeyLower) return true;
    }
  }

  return false;
}

export type KeybindActionHandlers = Record<KeybindActionId, () => void>;

export interface KeybindsControls {
  mode: KeybindModeId;
  activeBindings: KeybindMap;
  customBindings: KeybindMap;
  capturingAction: KeybindActionId | null;
  lastKeySeen: string | null;
  setMode: (mode: KeybindModeId) => void;
  startCapture: (action: KeybindActionId) => void;
  cancelCapture: () => void;
  clearCustomBinding: (action: KeybindActionId) => void;
  cloneModeToCustom: (sourceMode?: Exclude<KeybindModeId, 'custom'>) => void;
  resetCustomBindings: () => void;
}

interface UseKeybindsProps {
  disabled?: boolean;
  handlers: KeybindActionHandlers;
}

export function useKeybinds({ disabled = false, handlers }: UseKeybindsProps): KeybindsControls {
  const [stored, setStored] = useState<StoredKeybindsState>(loadStoredKeybinds);
  const [capturingAction, setCapturingAction] = useState<KeybindActionId | null>(null);
  const [lastKeySeen, setLastKeySeen] = useState<string | null>(null);

  const handlersRef = useRef<KeybindActionHandlers>(handlers);
  handlersRef.current = handlers;

  const activeBindings: KeybindMap =
    stored.mode === 'custom'
      ? stored.customBindings
      : DEFAULT_KEYBIND_PRESETS[stored.mode];

  // Persist mode + custom map cleanly
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Ignore storage quota errors
    }
  }, [stored]);

  const setMode = useCallback((mode: KeybindModeId) => {
    setCapturingAction(null);
    setStored((prev) => ({ ...prev, mode }));
  }, []);

  const startCapture = useCallback((action: KeybindActionId) => {
    setCapturingAction(action);
  }, []);

  const cancelCapture = useCallback(() => {
    setCapturingAction(null);
  }, []);

  const clearCustomBinding = useCallback((action: KeybindActionId) => {
    setCapturingAction(null);
    setStored((prev) => ({
      mode: 'custom',
      customBindings: {
        ...prev.customBindings,
        [action]: { key: '', label: 'Unbound' },
      },
    }));
  }, []);

  const cloneModeToCustom = useCallback((sourceMode?: Exclude<KeybindModeId, 'custom'>) => {
    setCapturingAction(null);
    setStored((prev) => {
      const targetSource =
        sourceMode ?? (prev.mode === 'custom' ? 'pc' : prev.mode);
      return {
        mode: 'custom',
        customBindings: cloneMap(DEFAULT_KEYBIND_PRESETS[targetSource]),
      };
    });
  }, []);

  const resetCustomBindings = useCallback(() => {
    setCapturingAction(null);
    setStored((prev) => ({
      ...prev,
      customBindings: cloneMap(DEFAULT_KEYBIND_PRESETS.custom),
    }));
  }, []);

  useEffect(() => {
    if (disabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      // If awaiting a new binding, capture the exact key or remote button pressed
      if (capturingAction) {
        if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta') {
          return;
        }
        event.preventDefault();
        event.stopPropagation();

        if (event.key === 'Escape') {
          setCapturingAction(null);
          return;
        }

        const label = formatCapturedKeyLabel(event.key, event.code);
        setLastKeySeen(`${label} (${event.key})`);
        setStored((prev) => ({
          mode: 'custom',
          customBindings: {
            ...prev.customBindings,
            [capturingAction]: {
              key: event.key,
              code: event.code || undefined,
              label,
            },
          },
        }));
        setCapturingAction(null);
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      for (const { id } of KEYBIND_ACTIONS) {
        const binding = activeBindings[id];
        if (matchesBinding(event, binding)) {
          event.preventDefault();
          setLastKeySeen(formatCapturedKeyLabel(event.key, event.code));
          handlersRef.current[id]();
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [activeBindings, capturingAction, disabled]);

  return {
    mode: stored.mode,
    activeBindings,
    customBindings: stored.customBindings,
    capturingAction,
    lastKeySeen,
    setMode,
    startCapture,
    cancelCapture,
    clearCustomBinding,
    cloneModeToCustom,
    resetCustomBindings,
  };
}
