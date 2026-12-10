// Généré par scripts/generate-christmas-assets.mjs : ne pas modifier à la main.
import firsLeftNear0 from '@/assets/christmas/firs-left-near-0.webp';
import firsLeftNear1 from '@/assets/christmas/firs-left-near-1.webp';
import firsLeftNear2 from '@/assets/christmas/firs-left-near-2.webp';
import firsLeftNear3 from '@/assets/christmas/firs-left-near-3.webp';
import firsRightNear0 from '@/assets/christmas/firs-right-near-0.webp';
import firsRightNear1 from '@/assets/christmas/firs-right-near-1.webp';
import firsRightNear2 from '@/assets/christmas/firs-right-near-2.webp';
import firsRightNear3 from '@/assets/christmas/firs-right-near-3.webp';

/** Sapin proche : image recadrée, sa place dans le rideau (px du dessin) et l’abscisse de son tronc. */
export type ChristmasFir = { src: string; x: number; y: number; w: number; h: number; ox: number };

export const FIRS_BOX = { w: 380, h: 720 } as const;

/** Du plus petit (derrière) au plus grand (devant). */
export const NEAR_FIRS: Record<'left' | 'right', readonly ChristmasFir[]> = {
  left: [
    { src: firsLeftNear0, x: 137, y: 307, w: 225, h: 413, ox: 113 },
    { src: firsLeftNear1, x: 58, y: 284, w: 238, h: 436, ox: 119 },
    { src: firsLeftNear2, x: -30, y: 266, w: 248, h: 454, ox: 124 },
    { src: firsLeftNear3, x: -92, y: 191, w: 290, h: 529, ox: 145 },
  ],
  right: [
    { src: firsRightNear0, x: 86, y: 353, w: 199, h: 367, ox: 100 },
    { src: firsRightNear1, x: 22, y: 308, w: 224, h: 412, ox: 113 },
    { src: firsRightNear2, x: 138, y: 271, w: 245, h: 449, ox: 122 },
    { src: firsRightNear3, x: 214, y: 224, w: 271, h: 496, ox: 136 },
  ],
};
