import { useCallback, useEffect, useRef, useState } from 'react';
import {
  REGISTERED_CUSTOM_FONT_NAMES,
  type CustomFontSettings,
  type FontTargetId,
} from '../types/visualizer';

const DEFAULT_CUSTOM_FONTS: CustomFontSettings = {
  lyricsShader: {
    label: 'Jakarta Sans',
    fontFamily: '"Plus Jakarta Sans", "Outfit", system-ui, sans-serif',
    revision: 0,
  },
  interface: {
    label: 'Default (Outfit + Jakarta)',
    fontFamily: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    revision: 0,
  },
  titleStamp: {
    label: 'Outfit',
    fontFamily: '"Outfit", "Times New Roman", serif',
    revision: 0,
  },
  fpsHud: {
    label: 'JetBrains Mono',
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    revision: 0,
  },
};

const ACCEPTED_FONT_EXT = /\.(ttf|otf|woff|woff2)$/i;

function sanitizeFontFamilyInput(raw: string): string {
  const cleaned = raw.replace(/["';{}<>]/g, '').trim();
  if (!cleaned) return '';
  return cleaned.includes(' ') ? `"${cleaned}"` : cleaned;
}

export interface CustomFontsControls {
  fonts: CustomFontSettings;
  fontError: string | null;
  selectPresetFont: (target: FontTargetId, label: string, fontFamily: string) => void;
  applyCustomFamilyName: (target: FontTargetId, familyName: string) => void;
  uploadFontFile: (target: FontTargetId, file: File) => Promise<void>;
  resetTargetFont: (target: FontTargetId) => void;
  clearFontError: () => void;
}

export function useCustomFonts(): CustomFontsControls {
  const [fonts, setFonts] = useState<CustomFontSettings>(DEFAULT_CUSTOM_FONTS);
  const [fontError, setFontError] = useState<string | null>(null);
  const loadedFacesRef = useRef<Partial<Record<FontTargetId, FontFace>>>({});

  // Sync LumendropInterfaceFont across CSS theme variables & document root
  useEffect(() => {
    const iface = fonts.interface;
    const root = document.documentElement;
    if (iface.revision === 0 && iface.label === DEFAULT_CUSTOM_FONTS.interface.label) {
      root.style.removeProperty('--font-sans');
      root.style.removeProperty('--font-display');
      document.body.style.fontFamily = '';
      return;
    }

    root.style.setProperty('--font-sans', iface.fontFamily);
    root.style.setProperty('--font-display', iface.fontFamily);
    document.body.style.fontFamily = iface.fontFamily;
  }, [fonts.interface]);

  const removeRegisteredFace = useCallback((target: FontTargetId) => {
    const prev = loadedFacesRef.current[target];
    if (prev) {
      document.fonts.delete(prev);
      delete loadedFacesRef.current[target];
    }
  }, []);

  const selectPresetFont = useCallback(
    (target: FontTargetId, label: string, fontFamily: string) => {
      setFontError(null);
      removeRegisteredFace(target);
      setFonts((prev) => ({
        ...prev,
        [target]: {
          label,
          fontFamily,
          uploadedFileName: undefined,
          revision: prev[target].revision + 1,
        },
      }));
    },
    [removeRegisteredFace]
  );

  const applyCustomFamilyName = useCallback(
    (target: FontTargetId, familyName: string) => {
      const safeName = sanitizeFontFamilyInput(familyName);
      if (!safeName) return;

      setFontError(null);
      removeRegisteredFace(target);
      const fallback =
        target === 'fpsHud'
          ? 'ui-monospace, SFMono-Regular, monospace'
          : 'system-ui, sans-serif';

      setFonts((prev) => ({
        ...prev,
        [target]: {
          label: familyName.trim(),
          fontFamily: `${safeName}, ${fallback}`,
          uploadedFileName: undefined,
          revision: prev[target].revision + 1,
        },
      }));
    },
    [removeRegisteredFace]
  );

  const uploadFontFile = useCallback(
    async (target: FontTargetId, file: File) => {
      if (!ACCEPTED_FONT_EXT.test(file.name)) {
        setFontError('Unsupported font format. Choose a .ttf, .otf, .woff, or .woff2 file.');
        return;
      }

      setFontError(null);
      const registeredName = REGISTERED_CUSTOM_FONT_NAMES[target];

      try {
        const buffer = await file.arrayBuffer();
        const face = new FontFace(registeredName, buffer, {
          display: 'swap',
        });
        await face.load();

        removeRegisteredFace(target);
        document.fonts.add(face);
        loadedFacesRef.current[target] = face;

        const fallback =
          target === 'fpsHud'
            ? 'ui-monospace, SFMono-Regular, monospace'
            : 'system-ui, sans-serif';
        const cleanLabel = file.name.replace(/\.[^/.]+$/, '');

        setFonts((prev) => ({
          ...prev,
          [target]: {
            label: cleanLabel,
            fontFamily: `"${registeredName}", ${fallback}`,
            uploadedFileName: file.name,
            revision: prev[target].revision + 1,
          },
        }));
      } catch {
        setFontError(`Unable to load "${file.name}". Verify the font file is valid.`);
      }
    },
    [removeRegisteredFace]
  );

  const resetTargetFont = useCallback(
    (target: FontTargetId) => {
      setFontError(null);
      removeRegisteredFace(target);
      setFonts((prev) => ({
        ...prev,
        [target]: {
          ...DEFAULT_CUSTOM_FONTS[target],
          revision: prev[target].revision + 1,
        },
      }));
    },
    [removeRegisteredFace]
  );

  const clearFontError = useCallback(() => {
    setFontError(null);
  }, []);

  useEffect(() => {
    return () => {
      (Object.keys(loadedFacesRef.current) as FontTargetId[]).forEach((key) => {
        const face = loadedFacesRef.current[key];
        if (face) document.fonts.delete(face);
      });
      loadedFacesRef.current = {};
    };
  }, []);

  return {
    fonts,
    fontError,
    selectPresetFont,
    applyCustomFamilyName,
    uploadFontFile,
    resetTargetFont,
    clearFontError,
  };
}
