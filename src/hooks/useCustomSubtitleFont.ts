import { useCallback, useEffect, useState } from 'react';
import {
  CustomSubtitleFontError,
  getActiveCustomSubtitleFont,
  importCustomSubtitleFont,
  removeCustomSubtitleFont,
  restoreCustomSubtitleFont,
  SUBTITLE_CUSTOM_FONT_CHANGED_EVENT,
  type CustomSubtitleFontErrorCode,
  type CustomSubtitleFontInfo,
} from '@/utils/subtitleCustomFont';

export interface UseCustomSubtitleFontResult {
  font: CustomSubtitleFontInfo | null;
  busy: boolean;
  error: CustomSubtitleFontErrorCode | null;
  importFont: (file: File) => Promise<boolean>;
  removeFont: () => Promise<void>;
}

/** Police importée pour les sous-titres : état partagé entre tous les écrans ouverts. */
export function useCustomSubtitleFont(): UseCustomSubtitleFontResult {
  const [font, setFont] = useState<CustomSubtitleFontInfo | null>(getActiveCustomSubtitleFont);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CustomSubtitleFontErrorCode | null>(null);

  useEffect(() => {
    let alive = true;
    const sync = () => {
      if (alive) setFont(getActiveCustomSubtitleFont());
    };
    window.addEventListener(SUBTITLE_CUSTOM_FONT_CHANGED_EVENT, sync);
    void restoreCustomSubtitleFont().then(sync);
    return () => {
      alive = false;
      window.removeEventListener(SUBTITLE_CUSTOM_FONT_CHANGED_EVENT, sync);
    };
  }, []);

  const importFont = useCallback(async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      await importCustomSubtitleFont(file);
      return true;
    } catch (caught) {
      setError(caught instanceof CustomSubtitleFontError ? caught.code : 'invalid');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const removeFont = useCallback(async () => {
    setError(null);
    await removeCustomSubtitleFont();
  }, []);

  return { font, busy, error, importFont, removeFont };
}
