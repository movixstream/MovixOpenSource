import { cn } from '@/lib/utils';
import { isWaiting, overallProgress, secondsUntilReady, type UhdRates, type UhdSteps } from './uhdProgress';
import { percentText, readyInText, soonText } from './uhdText';
import { useUhdTranslation } from './uhdQuality';

/**
 * Avancement d'un titre pas encore prêt : une barre, un mot (« En
 * préparation » ou « En file d'attente ») et un nombre. Le détail des étapes
 * (téléchargement, copie, encodage) reste hors de la page : seul le total
 * compte pour qui attend le titre.
 */
export function UhdSoonProgress({ steps, rates, className }: { steps: UhdSteps; rates: UhdRates; className?: string }) {
  const { t, i18n } = useUhdTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const waiting = isWaiting(steps);
  const percent = Math.min(99, overallProgress(steps) * 100);
  const seconds = secondsUntilReady(steps, rates);

  return (
    <span className={cn('block', className)}>
      <span aria-hidden="true" className="block h-1 overflow-hidden rounded-full bg-white/[.14]">
        <span
          className={cn(
            'block h-full w-full origin-left rounded-full transition-transform duration-1000 ease-linear motion-reduce:transition-none',
            waiting ? 'bg-white/45' : 'bg-red-500',
          )}
          style={{ transform: `scaleX(${percent / 100})` }}
        />
      </span>
      <span className="mt-2 flex items-baseline justify-between gap-3 text-[13px]">
        <span className={cn('min-w-0 truncate', waiting ? 'text-white/55' : 'text-white/80')}>{soonText(t, steps)}</span>
        <span className="flex-none tabular-nums text-white/55">
          {seconds !== null ? readyInText(t, seconds, locale) : percentText(locale, percent)}
        </span>
      </span>
    </span>
  );
}

export default UhdSoonProgress;
