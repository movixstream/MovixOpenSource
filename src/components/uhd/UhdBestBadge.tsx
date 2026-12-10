import { cn } from '@/lib/utils';
import type { UhdBest } from '@/services/uhdService';
import { UHD_BEST_LABEL } from './uhdQuality';

/**
 * Qualité d'un titre, posée dans le coin d'une affiche ou d'une image : la 4K
 * en blanc plein, les autres en sombre. Rien quand la qualité n'est pas connue.
 */
export function UhdBestBadge({ best, className }: { best?: UhdBest; className?: string }) {
  if (!best) return null;
  return (
    <span
      className={cn(
        'pointer-events-none absolute left-1.5 top-1.5 rounded-[5px] px-[5px] py-[3px] text-[10px] font-extrabold leading-none tracking-[0.02em] tabular-nums md:left-2 md:top-2 md:text-[11px]',
        best === '4k'
          ? 'bg-white text-black shadow-[0_1px_6px_rgba(0,0,0,.45)]'
          : 'bg-black/70 text-white/90 ring-1 ring-inset ring-white/15 backdrop-blur-sm',
        className,
      )}
    >
      {UHD_BEST_LABEL[best]}
    </span>
  );
}

export default UhdBestBadge;
