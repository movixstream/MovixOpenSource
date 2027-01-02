import { useEffect, useMemo, useState } from 'react';
import { Film } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { useImageQuality } from '@/hooks/useImageQuality';
import { useAgeRestrictedContent } from '@/hooks/useAgeRestrictedContent';
import { getTmdbImageProps } from '@/utils/tmdbImages';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { DETAILS_FOCUS, DETAILS_IMAGE_EDGE, DETAILS_PRESS } from '@/components/details/layout';
import type { UhdAvailable } from '@/services/uhdService';
import { uhdDetailsPath, uhdTitle } from './uhdPaths';
import { episodesTitle, shortMeta } from './uhdText';
import { UhdBestBadge } from './UhdBestBadge';
import { showsBest, useUhdTranslation } from './uhdQuality';

// Affiches montrées d'un coup : 20 rangées de 6, 40 de 3 sur téléphone. Tout
// le catalogue dépasse 3 000 titres ; le reste vient par paquets.
const BATCH = 120;

function Poster({ path, quality }: { path: string | null; quality: ReturnType<typeof useImageQuality>['effectiveImageQuality'] }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [path]);
  if (!path || failed) {
    return (
      <span aria-hidden="true" className="flex aspect-[2/3] items-center justify-center rounded-[10px] bg-white/[.06]">
        <Film className="size-5 text-white opacity-25" />
      </span>
    );
  }
  const image = getTmdbImageProps(path, {
    kind: 'poster', quality, role: 'card',
    sizes: '(min-width: 1280px) 15vw, (min-width: 1024px) 18vw, (min-width: 768px) 23vw, 31vw',
  });
  return (
    <img
      {...image}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="block aspect-[2/3] w-full rounded-[10px] bg-white/[.06] object-cover transition-[filter] duration-200 group-hover:brightness-110 motion-reduce:transition-none"
    />
  );
}

/** Colonnes de la grille d'affiches, reprises par le gabarit de chargement. */
export const UHD_POSTER_GRID = 'grid grid-cols-3 gap-x-2.5 gap-y-4 md:grid-cols-4 md:gap-x-3.5 md:gap-y-5 lg:grid-cols-5 xl:grid-cols-6';

/**
 * Grille d'affiches des titres déjà là, vers leur fiche, par paquets de BATCH.
 * Dans une liste qui mélange les qualités (Tout, Autres), chaque affiche porte
 * la sienne dans son coin. La page remonte la grille (key) quand le filtre ou
 * la recherche changent, ce qui la ramène au premier paquet.
 */
export function UhdPosterGrid({ items }: { items: UhdAvailable[] }) {
  const { t } = useTranslation();
  const { t: bound, quality: list } = useUhdTranslation();
  const showBest = showsBest(list);
  const { effectiveImageQuality: quality } = useImageQuality();
  const [limit, setLimit] = useState(BATCH);
  const rest = items.length - limit;
  // Par paquet : vérifier l'âge de tout le catalogue demanderait des milliers de fiches.
  const batch = useMemo(() => items.slice(0, limit), [items, limit]);
  const { items: shown } = useAgeRestrictedContent(batch, uhdTitle);
  return (
    <>
      <ul className={UHD_POSTER_GRID}>
        {shown.map((item) => (
          <li key={`${item.kind}:${item.tmdb}`}>
            <Link to={uhdDetailsPath(item)} className={cn('group block rounded-[10px]', DETAILS_FOCUS)}>
              <span className={cn('relative block rounded-[10px]', DETAILS_IMAGE_EDGE)}>
                <Poster path={item.poster} quality={quality} />
                {showBest && <UhdBestBadge best={item.best} />}
              </span>
              <span className="mt-2 block truncate text-[13px] font-medium text-white/90 md:text-sm">{item.title}</span>
              <span className="mt-0.5 block truncate text-xs text-white/45" title={episodesTitle(t, item)}>{shortMeta(t, item)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => setLimit((value) => value + BATCH)}
          className={cn('mt-6 rounded-full border border-white/[.18] bg-white/[.08] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/[.14]', DETAILS_FOCUS, DETAILS_PRESS)}
        >
          {bound('uhd.morePosters', { count: rest })}
        </button>
      )}
    </>
  );
}

export default UhdPosterGrid;
