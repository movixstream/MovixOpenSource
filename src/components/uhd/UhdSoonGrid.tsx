import { useState } from 'react';
import { cn } from '@/lib/utils';
import { useImageQuality } from '@/hooks/useImageQuality';
import { getTmdbImageUrl } from '@/utils/tmdbImages';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { DETAILS_FOCUS, DETAILS_PRESS } from '@/components/details/layout';
import type { UhdUpcoming } from '@/services/uhdService';
import { UhdSoonProgress } from './UhdSoonProgress';
import type { UhdRates, UhdSteps } from './uhdProgress';
import { episodesTitle, shortMeta } from './uhdText';
import { uhdDetailsPath } from './uhdPaths';
import { showsBest, useUhdTranslation } from './uhdQuality';
import { UhdBestBadge } from './UhdBestBadge';

// Deux rangées dès 1280 px ; le reste se déplie sur place.
const FIRST = 8;

export interface UhdSoonGridProps {
  items: UhdUpcoming[];
  live: (item: UhdUpcoming) => UhdSteps;
  rates: (item: UhdUpcoming) => UhdRates;
}

/** Titres qui arrivent : image, titre, une barre d'avancement. Chaque carte mène à la fiche. */
export function UhdSoonGrid({ items, live, rates }: UhdSoonGridProps) {
  const { t, quality: list } = useUhdTranslation();
  const { effectiveImageQuality: quality } = useImageQuality();
  const [expanded, setExpanded] = useState(false);
  // Listes qui mélangent les qualités : chaque carte dit celle qui arrive.
  const showBest = showsBest(list);
  const shown = expanded ? items : items.slice(0, FIRST);

  return (
    <>
      <ul className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {shown.map((item) => {
          const backdrop = item.backdrop
            ? getTmdbImageUrl(item.backdrop, { kind: 'backdrop', quality, width: 780, role: 'card' })
            : null;
          const meta = shortMeta(t, item);
          return (
            <li key={`${item.kind}:${item.tmdb}`}>
              <Link to={uhdDetailsPath(item)} className={cn('group block rounded-[14px]', DETAILS_FOCUS, DETAILS_PRESS)}>
                <span className="relative block aspect-video overflow-hidden rounded-[14px] bg-white/[.06]">
                  {backdrop && (
                    <img
                      src={backdrop}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="absolute inset-0 h-full w-full object-cover object-[50%_30%] transition-[filter] duration-200 group-hover:brightness-110 motion-reduce:transition-none"
                    />
                  )}
                  {showBest && <UhdBestBadge best={item.best} />}
                </span>
                <span className="mt-2.5 block truncate text-sm" title={episodesTitle(t, item)}>
                  <span className="font-semibold text-white">{item.title}</span>
                  {meta && <span className="text-white/50">{`, ${meta}`}</span>}
                </span>
                <UhdSoonProgress steps={live(item)} rates={rates(item)} className="mt-2" />
              </Link>
            </li>
          );
        })}
      </ul>
      {items.length > FIRST && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className={cn('mt-6 rounded-full border border-white/[.18] bg-white/[.08] px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/[.14]', DETAILS_FOCUS, DETAILS_PRESS)}
        >
          {expanded ? t('uhd.showLess') : t('uhd.showMore', { count: items.length - FIRST })}
        </button>
      )}
    </>
  );
}

export default UhdSoonGrid;
