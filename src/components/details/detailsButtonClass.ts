import { cn } from '@/lib/utils';
import { DETAILS_FOCUS, DETAILS_PRESS } from './layout';

export interface DetailsButtonSkin {
  /** `primary` : bouton rouge (Regarder). `glass` : bouton translucide (Bande-annonce, Télécharger). */
  variant?: 'primary' | 'glass';
  /** `hero` : bouton principal de l'image. `default` : boutons voisins. `compact` : bandeaux, fenêtres, barre du téléphone. `bar` : bandeau collé de la barre de sections (dès 768 px). */
  size?: 'hero' | 'default' | 'compact' | 'bar';
}

const SIZES = {
  hero: 'h-14 px-3 text-base md:h-[54px] md:px-[22px]',
  default: 'h-12 px-3 text-[15px] md:h-[54px] md:px-[22px] md:text-base',
  compact: 'h-12 px-[18px] text-[15px] md:h-[46px] md:px-[22px]',
  bar: 'h-10 rounded-full px-4 text-sm [&>svg]:size-4 md:gap-2',
} as const;

const VARIANTS = {
  primary: 'border-red-600 bg-red-600 hover:border-red-700 hover:bg-red-700',
  glass: 'border-white/[.22] bg-white/[.14] hover:bg-white/[.22]',
} as const;

/** Habillage seul, pour un lien qui a ses propres attributs (bandeau de l'accueil). */
export const detailsButtonClass = ({ variant = 'glass', size = 'default' }: DetailsButtonSkin, className?: string) => cn(
  'relative inline-flex select-none items-center justify-center gap-[9px] overflow-hidden whitespace-nowrap rounded-[14px] border font-semibold text-white md:gap-2.5',
  '[&>svg]:size-5 [&>svg]:flex-none disabled:pointer-events-none disabled:opacity-50',
  DETAILS_PRESS,
  DETAILS_FOCUS,
  SIZES[size],
  VARIANTS[variant],
  className,
);
