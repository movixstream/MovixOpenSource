import React, { useEffect, useMemo, useState } from 'react';
import { Film } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DETAILS_FOCUS, DETAILS_IMAGE_EDGE } from '@/components/details/layout';
import { useImageQuality } from '@/hooks/useImageQuality';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { getTmdbImageProps } from '@/utils/tmdbImages';

/** Grille d'affiches du catalogue des animés et de « Voir tout ». */
export const POSTER_GRID = 'grid grid-cols-3 gap-x-2.5 gap-y-4 md:grid-cols-4 md:gap-x-3.5 md:gap-y-5 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7';

interface PosterProps {
  posterPath?: string | null;
  /** Autre affiche, si celle de TMDB manque. */
  image?: string;
}

function Poster({ posterPath, image }: PosterProps) {
  const { effectiveImageQuality: quality } = useImageQuality();
  // Affiche TMDB d'abord, l'autre ensuite, puis une case vide.
  const sources = useMemo(() => {
    const list: Array<React.ImgHTMLAttributes<HTMLImageElement>> = [];
    if (posterPath) {
      list.push(getTmdbImageProps(posterPath, {
        kind: 'poster', quality, role: 'card',
        sizes: '(min-width: 1536px) 13vw, (min-width: 1280px) 15vw, (min-width: 1024px) 18vw, (min-width: 768px) 23vw, 31vw',
      }));
    }
    if (image) list.push({ src: image });
    return list;
  }, [posterPath, image, quality]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setAttempt(0); }, [sources]);

  const source = sources[attempt];
  if (!source) {
    return (
      <span aria-hidden="true" className="flex aspect-[2/3] items-center justify-center rounded-xl bg-white/[.06]">
        <Film className="size-5 text-white opacity-25" />
      </span>
    );
  }
  return (
    <img
      {...source}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setAttempt((current) => current + 1)}
      className="block aspect-[2/3] w-full rounded-xl bg-white/[.06] object-cover transition-[filter] duration-200 group-hover:brightness-110 motion-reduce:transition-none"
    />
  );
}

export function PosterGridCard({ href, title, meta, dubbed, ...poster }: PosterProps & {
  href: string;
  title: string;
  meta?: string;
  /** Pastille « VF ». */
  dubbed?: boolean;
}) {
  return (
    <li>
      <Link to={href} className={cn('group block rounded-xl', DETAILS_FOCUS)}>
        <span className={cn('relative block rounded-xl', DETAILS_IMAGE_EDGE)}>
          <Poster {...poster} />
          {dubbed && (
            <span className="absolute left-1.5 top-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold leading-none text-white backdrop-blur-sm">
              VF
            </span>
          )}
        </span>
        <span className="mt-2 block truncate text-[13px] font-medium text-white/90 md:text-sm">{title}</span>
        {meta && <span className="mt-0.5 block truncate text-xs text-white/45">{meta}</span>}
      </Link>
    </li>
  );
}

export function PosterGridSkeleton({ count }: { count: number }) {
  return (
    <ul className={POSTER_GRID} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <li key={index}>
          <span className="block aspect-[2/3] animate-pulse-soft rounded-xl bg-white/[.06]" />
          <span className="mt-2 block h-3.5 w-3/4 animate-pulse-soft rounded bg-white/[.06]" />
        </li>
      ))}
    </ul>
  );
}
