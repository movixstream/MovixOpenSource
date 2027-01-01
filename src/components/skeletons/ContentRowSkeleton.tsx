import type { CSSProperties, ReactNode } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import MediaCardSkeleton from './MediaCardSkeleton';
import '../EmblaCarousel.css';

interface ContentRowSkeletonProps {
  title?: ReactNode;
  style?: CSSProperties;
  showRanking?: boolean;
  /** Réserver le gabarit d'une rangée encore éloignée sans monter ses skeletons. */
  reserveSpaceOnly?: boolean;
}

const ContentRowSkeleton = ({ title, style, showRanking = false, reserveSpaceOnly = false }: ContentRowSkeletonProps) => {
  return (
    <div className={`mb-4 content-row-container -mx-3 md:-mx-4 relative ${reserveSpaceOnly ? '' : 'animate-skeleton-fade'}`} style={style} aria-hidden="true">
      <div className="flex justify-between items-center mb-2 px-3 md:px-4 relative">
        {title ? <h2 className="section-title">{title}</h2> : (
          <div className="h-11 flex items-start pt-1.5 pb-2">
            {!reserveSpaceOnly && <Skeleton width={192} height={28} />}
          </div>
        )}
      </div>
      <div className={showRanking ? undefined : 'overflow-hidden'} style={showRanking ? { clipPath: 'inset(0 0 -12px 0)' } : undefined}>
        <div className="flex gap-4 px-3 md:px-4">
          {/* Même hauteur que l'affiche bordée : (largeur - 2px) × 3/2 + 2px.
              Les rangées éloignées n'ont besoin ni des 16 cartes ni de leurs animations. */}
          {reserveSpaceOnly ? <div className="h-[215px] md:h-[287px]" /> : Array.from({ length: 16 }, (_, index) => (
            <div key={index} className="flex-none relative w-[144px] md:w-[192px]">
              <MediaCardSkeleton />
              {showRanking && <div className="ranking-number" style={{ color: '#1a1a1a', WebkitTextStrokeColor: '#2a2a2a' }}>{index + 1}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ContentRowSkeleton;
