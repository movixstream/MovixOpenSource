import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/Skeleton';
import { DETAILS_GRID } from '@/components/details/layout';
import { UHD_POSTER_GRID } from './UhdPosterGrid';

/**
 * Gabarit de la page pendant sa première lecture, à la forme de ce qui
 * arrive : la grande image (pastilles, titre, infos, résumé, boutons) puis une
 * rangée d'affiches. Mêmes boîtes que `UhdHero`, pour que rien ne saute quand
 * la liste arrive.
 */
export function UhdSkeleton({ toolbar }: { toolbar?: ReactNode }) {
  return (
    <div aria-busy="true">
      <div className="md:flex md:min-h-[560px] md:items-end xl:min-h-[680px] min-[1440px]:min-h-[760px] 2xl:min-h-[820px]">
        <div className={cn(DETAILS_GRID, 'flex w-full flex-col gap-4 pb-2 md:gap-[18px] md:pb-9 md:pt-[120px]')}>
          <div className="flex min-h-[520px] flex-col justify-end gap-3 pt-20 md:min-h-0 md:gap-[18px] md:p-0">
            {toolbar}
            <div className="flex gap-1.5 md:gap-2">
              <Skeleton variant="pill" width={132} height={28} />
              <Skeleton variant="pill" width={58} height={28} />
              <Skeleton variant="pill" width={58} height={28} />
            </div>
            <Skeleton variant="text" width="min(420px, 72vw)" height={72} radius={10} />
            <Skeleton variant="text" width="min(300px, 60vw)" height={16} />
          </div>
          <div className="flex flex-col gap-2">
            <Skeleton variant="text" width="min(620px, 92vw)" height={14} />
            <Skeleton variant="text" width="min(480px, 76vw)" height={14} />
          </div>
          <div className="flex gap-3">
            <Skeleton variant="pill" width={196} height={52} />
            <Skeleton variant="pill" width={128} height={52} />
          </div>
        </div>
      </div>
      <div className={cn(DETAILS_GRID, 'pt-[34px] md:pt-16')}>
        <Skeleton variant="text" width={180} height={26} className="mb-3.5 md:mb-[22px]" />
        <ul className={UHD_POSTER_GRID}>
          {/* Une rangée : 3 affiches, puis 4, 5 et 6 selon la largeur. */}
          {['', '', '', 'hidden md:block', 'hidden lg:block', 'hidden xl:block'].map((visibility, index) => (
            <li key={index} className={visibility || undefined}>
              <Skeleton variant="poster" radius={10} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default UhdSkeleton;
