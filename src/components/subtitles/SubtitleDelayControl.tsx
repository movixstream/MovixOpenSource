import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AudioLines, Loader2 } from 'lucide-react';
import { useSubtitlePatchQueue } from '@/components/subtitles/useSubtitlePatchQueue';
import type { SubtitleAutoSyncControls, SubtitleAutoSyncStatus } from '@/hooks/useSubtitleAutoSync';
import { SUBTITLE_DELAY_LIMIT, type SubtitlePreferencePatch } from '@/utils/subtitlePreferences';

export interface SubtitleDelayControlProps {
  delay: number;
  onChange: (patch: SubtitlePreferencePatch) => void;
  onPreviewChange?: (patch: SubtitlePreferencePatch) => void;
  onCommitPreview?: () => void;
  className?: string;
  /** Absent quand la source ne laisse pas écouter son son (pas de bouton du tout). */
  autoSync?: SubtitleAutoSyncControls;
  hasSubtitles?: boolean;
}

const DELAY_STEPS = [-3, -0.5, 0.5, 3] as const;

const clampDelay = (value: number) => (
  Number(Math.min(SUBTITLE_DELAY_LIMIT, Math.max(-SUBTITLE_DELAY_LIMIT, value)).toFixed(1))
);

/**
 * Synchro des sous-titres avec les voix. Elle se règle pendant la lecture,
 * à côté du choix de la piste, et non avec l'apparence du texte.
 */
export const SubtitleDelayControl: React.FC<SubtitleDelayControlProps> = ({
  delay,
  onChange,
  onPreviewChange,
  onCommitPreview,
  className = '',
  autoSync,
  hasSubtitles = true,
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  // La valeur affichée suit le clic tout de suite ; le lecteur n'est enregistré qu'après la rafale.
  const [value, setValue] = useState(delay);
  const valueRef = useRef(delay);
  const { queuePatch } = useSubtitlePatchQueue({ onChange, onPreviewChange, onCommitPreview });

  useEffect(() => {
    valueRef.current = delay;
    setValue(delay);
  }, [delay]);

  const formatSeconds = useMemo(() => {
    const formatter = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
    return (seconds: number) => `${formatter.format(seconds)} s`;
  }, [i18n.language]);

  const apply = (next: number) => {
    if (next === valueRef.current) return;
    valueRef.current = next;
    setValue(next);
    queuePatch({ delay: next });
  };

  const stepButton = 'min-h-11 rounded-lg border border-white/10 bg-white/[0.04] px-1 text-sm font-medium tabular-nums text-gray-200 transition-[background-color,color,transform] duration-150 hover:bg-white/10 hover:text-white active:scale-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none';

  return (
    <div role="group" aria-labelledby={titleId} className={className}>
      <div className="mb-2 flex min-h-6 items-center justify-between gap-3 px-2">
        <h4 id={titleId} className="text-xs uppercase tracking-wider text-gray-400">{t('watch.subtitleSync')}</h4>
        <button
          type="button"
          onClick={() => apply(0)}
          disabled={value === 0}
          className="rounded text-xs font-medium text-red-400 transition-[color,opacity] duration-150 hover:text-red-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-0 motion-reduce:transition-none"
        >
          {t('watch.subtitleSyncReset')}
        </button>
      </div>
      <div className="grid grid-cols-[1fr_1fr_minmax(4.25rem,auto)_1fr_1fr] items-center gap-1.5 px-2">
        {DELAY_STEPS.map((step, index) => (
          <React.Fragment key={step}>
            {index === 2 && (
              <output aria-live="polite" className="text-center text-base font-semibold tabular-nums text-white">
                {formatSeconds(value)}
              </output>
            )}
            <button
              type="button"
              className={stepButton}
              aria-label={`${t(step < 0 ? 'watch.subtitleSyncEarlier' : 'watch.subtitleSyncLater')} (${formatSeconds(step)})`}
              disabled={step < 0 ? value <= -SUBTITLE_DELAY_LIMIT : value >= SUBTITLE_DELAY_LIMIT}
              onClick={() => apply(clampDelay(valueRef.current + step))}
            >
              {formatSeconds(step)}
            </button>
          </React.Fragment>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1.5 flex justify-between px-2 text-[11px] text-gray-500">
        <span>{t('watch.subtitleSyncEarlier')}</span>
        <span>{t('watch.subtitleSyncLater')}</span>
      </div>
      {autoSync && (
        <SubtitleAutoSyncBlock
          autoSync={autoSync}
          hasSubtitles={hasSubtitles}
          formatSeconds={formatSeconds}
        />
      )}
    </div>
  );
};

const autoSyncMessage = (
  status: SubtitleAutoSyncStatus,
  hasSubtitles: boolean,
  t: (key: string, options?: Record<string, unknown>) => string,
  formatSeconds: (seconds: number) => string,
): string => {
  if (!hasSubtitles) return t('watch.subtitleAutoSyncNoCues');
  switch (status.state) {
    case 'listening':
      return t('watch.subtitleAutoSyncListeningHint');
    case 'done':
      if (status.unchanged) return t('watch.subtitleAutoSyncAlready');
      return t(status.automatic ? 'watch.subtitleAutoSyncDoneAuto' : 'watch.subtitleAutoSyncDone', {
        offset: formatSeconds(status.offset),
      });
    case 'fail':
      return t(`watch.subtitleAutoSyncFail_${status.reason}`);
    default:
      return t('watch.subtitleAutoSyncHint');
  }
};

/**
 * Bouton « Synchro auto » : le lecteur écoute les voix quelques secondes et
 * cale les sous-titres dessus. L'interrupteur laisse la synchro de fond
 * recaler toute seule pendant la lecture.
 */
const SubtitleAutoSyncBlock: React.FC<{
  autoSync: SubtitleAutoSyncControls;
  hasSubtitles: boolean;
  formatSeconds: (seconds: number) => string;
}> = ({ autoSync, hasSubtitles, formatSeconds }) => {
  const { t } = useTranslation();
  const { status, run, autoEnabled, setAutoEnabled } = autoSync;
  const listening = status.state === 'listening';
  const failed = status.state === 'fail' && hasSubtitles;

  return (
    <div className="mt-3 px-2">
      <button
        type="button"
        onClick={run}
        disabled={!hasSubtitles || listening}
        aria-busy={listening}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-sm font-medium text-white transition-[background-color,transform,opacity] duration-150 hover:bg-white/10 active:scale-[.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
      >
        {listening
          ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
          : <AudioLines aria-hidden="true" className="h-4 w-4" />}
        <span>{listening ? t('watch.subtitleAutoSyncListening') : t('watch.subtitleAutoSync')}</span>
      </button>
      <p
        aria-live="polite"
        className={`mt-1.5 text-xs leading-snug ${failed ? 'text-amber-300/90' : 'text-gray-400'}`}
      >
        {autoSyncMessage(status, hasSubtitles, t, formatSeconds)}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={autoEnabled}
        onClick={() => setAutoEnabled(!autoEnabled)}
        className="mt-2 flex min-h-9 w-full items-center justify-between gap-3 rounded text-left text-sm text-gray-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <span>{t('watch.subtitleAutoSyncBackground')}</span>
        <span aria-hidden="true" className={`relative h-5 w-10 shrink-0 rounded-full transition-colors duration-150 ${autoEnabled ? 'bg-red-600' : 'bg-gray-600'}`}>
          <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform duration-150 ${autoEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
        </span>
      </button>
    </div>
  );
};
