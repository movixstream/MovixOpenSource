import { cn } from '@/lib/utils';
import { DETAILS_FOCUS } from '@/components/details/layout';
import type { UhdQuality } from '@/services/uhdService';
import { useTranslation } from 'react-i18next';
import { uhdQualityLabel, useUhdTranslation } from './uhdQuality';

export interface UhdQualitySwitchProps {
  value: UhdQuality;
  /** Qualités que l'API sait rendre ; le sélecteur n'apparaît qu'à partir de deux. */
  options: UhdQuality[];
  onChange: (quality: UhdQuality) => void;
  /** Survol ou focus d'une qualité : la page peut déjà la charger. */
  onIntent?: (quality: UhdQuality) => void;
  className?: string;
}

/**
 * Filtre « Tout | 4K | 1080p | Autres » de la page 4K. La pastille blanche
 * glisse d'une liste à l'autre (transform seulement, courbe ease-out forte) ;
 * avec les animations réduites, seule la couleur change.
 */
export function UhdQualitySwitch({ value, options, onChange, onIntent, className }: UhdQualitySwitchProps) {
  const { t } = useUhdTranslation();
  const { t: plain } = useTranslation();
  if (options.length < 2) return null;
  const index = Math.max(0, options.indexOf(value));

  return (
    <div
      role="group"
      aria-label={t('uhd.qualitySwitch')}
      className={cn(
        'relative inline-grid w-fit rounded-full border border-white/[.12] bg-black/45 p-1 backdrop-blur-md',
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {/* Pastille de la qualité choisie : une colonne de large, déplacée d'autant de colonnes. */}
      <span
        aria-hidden="true"
        className="absolute inset-y-1 left-1 rounded-full bg-white transition-transform duration-200 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
        style={{ width: `calc((100% - 8px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => { if (!active) onChange(option); }}
            onPointerEnter={() => onIntent?.(option)}
            onFocus={() => onIntent?.(option)}
            className={cn(
              'relative h-8 min-w-[60px] whitespace-nowrap rounded-full px-3 text-[13px] font-bold tabular-nums md:min-w-[64px] md:px-3.5',
              'transition-[color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-colors motion-reduce:active:scale-100',
              active ? 'text-black' : 'text-white/70 hover:text-white',
              DETAILS_FOCUS,
            )}
          >
            {uhdQualityLabel(plain, option)}
          </button>
        );
      })}
    </div>
  );
}

export default UhdQualitySwitch;
