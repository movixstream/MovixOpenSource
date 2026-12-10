import { useCallback, useEffect, useRef } from 'react';
import type { SubtitlePreferencePatch } from '@/utils/subtitlePreferences';

interface SubtitlePatchQueueOptions {
  onChange: (patch: SubtitlePreferencePatch) => void;
  onPreviewChange?: (patch: SubtitlePreferencePatch) => void;
  onCommitPreview?: () => void;
}

const COMMIT_DELAY_MS = 160;

/**
 * Regroupe des clics rapprochés : l'aperçu part tout de suite, sans rendu React
 * du lecteur, et l'enregistrement n'a lieu qu'une fois l'utilisateur arrêté.
 * Sans aperçu disponible, chaque changement est enregistré directement.
 */
export function useSubtitlePatchQueue(options: SubtitlePatchQueueOptions) {
  const optionsRef = useRef(options);
  const commitTimerRef = useRef<number | null>(null);
  const previewFrameRef = useRef<number | null>(null);
  const pendingPatchRef = useRef<SubtitlePreferencePatch | null>(null);

  useEffect(() => {
    optionsRef.current = options;
  });

  const flushPreview = useCallback(() => {
    if (previewFrameRef.current !== null) window.cancelAnimationFrame(previewFrameRef.current);
    previewFrameRef.current = null;
    const patch = pendingPatchRef.current;
    if (!patch) return;
    pendingPatchRef.current = null;
    optionsRef.current.onPreviewChange?.(patch);
  }, []);

  const cancelQueuedPatch = useCallback(() => {
    if (commitTimerRef.current !== null) window.clearTimeout(commitTimerRef.current);
    if (previewFrameRef.current !== null) window.cancelAnimationFrame(previewFrameRef.current);
    commitTimerRef.current = null;
    previewFrameRef.current = null;
    pendingPatchRef.current = null;
  }, []);

  const queuePatch = useCallback((patch: SubtitlePreferencePatch) => {
    const { onChange, onPreviewChange, onCommitPreview } = optionsRef.current;
    if (!onPreviewChange || !onCommitPreview) {
      onChange(patch);
      return;
    }
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    if (previewFrameRef.current === null) {
      previewFrameRef.current = window.requestAnimationFrame(flushPreview);
    }
    if (commitTimerRef.current !== null) window.clearTimeout(commitTimerRef.current);
    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = null;
      flushPreview();
      optionsRef.current.onCommitPreview?.();
    }, COMMIT_DELAY_MS);
  }, [flushPreview]);

  // Un clic suivi d'une fermeture immédiate du panneau doit quand même être enregistré.
  useEffect(() => () => {
    if (commitTimerRef.current === null) return;
    window.clearTimeout(commitTimerRef.current);
    commitTimerRef.current = null;
    flushPreview();
    optionsRef.current.onCommitPreview?.();
  }, [flushPreview]);

  return { queuePatch, cancelQueuedPatch };
}
