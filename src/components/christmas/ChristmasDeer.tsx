import type { CSSProperties } from 'react';
import deerLeadUrl from '@/assets/christmas/sleigh-deer-lead.webp';
import deerUrl from '@/assets/christmas/sleigh-deer.webp';
import frontUpperUrl from '@/assets/christmas/sleigh-leg-front-upper.webp';
import frontLowerUrl from '@/assets/christmas/sleigh-leg-front-lower.webp';
import hindUpperUrl from '@/assets/christmas/sleigh-leg-hind-upper.webp';
import hindLowerUrl from '@/assets/christmas/sleigh-leg-hind-lower.webp';
import farFrontUpperUrl from '@/assets/christmas/sleigh-leg-far-front-upper.webp';
import farFrontLowerUrl from '@/assets/christmas/sleigh-leg-far-front-lower.webp';
import farHindUpperUrl from '@/assets/christmas/sleigh-leg-far-hind-upper.webp';
import farHindLowerUrl from '@/assets/christmas/sleigh-leg-far-hind-lower.webp';

/**
 * Un renne du thème Noël, tourné vers la droite : un corps et quatre pattes
 * en deux morceaux. Chaque patte tourne autour de la hanche (ou de l'épaule),
 * puis son bas autour du genou ; les animations sont posées par la feuille
 * de celui qui l'utilise (galop du traîneau dans christmas-decor.css, renne
 * perdu de la 404 dans christmas-lost-reindeer.css), via les classes
 * `christmas-leg`, `christmas-leg-front` / `-hind`, `christmas-leg-far` et
 * `christmas-leg-knee`.
 *
 * Le conteneur doit avoir la taille du renne et `position: absolute` ou
 * `relative` : tout s'y place en pourcentages.
 */

const percent = (ratio: number) => `${(ratio * 100).toFixed(3)}%`;

/** Boîte du renne (162 × 142 unités, coin en (-14, -42) dans le repère du dessin) : mêmes mesures que scripts/christmas/sleigh.js. */
export const DEER_BOX = { x: -14, y: -42, w: 162, h: 142 } as const;

const inDeer = (x: number, y: number, w: number, h: number): CSSProperties => ({
  position: 'absolute',
  maxWidth: 'none',
  left: percent((x - DEER_BOX.x) / DEER_BOX.w),
  top: percent((y - DEER_BOX.y) / DEER_BOX.h),
  width: percent(w / DEER_BOX.w),
  height: percent(h / DEER_BOX.h),
});
const joint = (x: number, y: number) => `${percent((x - DEER_BOX.x) / DEER_BOX.w)} ${percent((y - DEER_BOX.y) / DEER_BOX.h)}`;
/** Longueur du haut de la patte : distance de la hanche (ou de l'épaule) au genou. */
const UPPER_LENGTH = 16;
/** Boîte de chaque morceau et place de son articulation dedans. */
const PART = { upper: { w: 22, h: 34, px: 11, py: 9 }, lower: { w: 24, h: 44, px: 12, py: 7 } };

interface Leg {
  className: string;
  hip: string;
  knee: string;
  upper: { src: string; style: CSSProperties };
  lower: { src: string; style: CSSProperties };
}
const leg = (kind: 'front' | 'hind', far: boolean, x: number, y: number, upper: string, lower: string): Leg => ({
  className: `christmas-leg christmas-leg-${kind}${far ? ' christmas-leg-far' : ''}`,
  hip: joint(x, y),
  knee: joint(x, y + UPPER_LENGTH),
  upper: { src: upper, style: inDeer(x - PART.upper.px, y - PART.upper.py, PART.upper.w, PART.upper.h) },
  lower: { src: lower, style: inDeer(x - PART.lower.px, y + UPPER_LENGTH - PART.lower.py, PART.lower.w, PART.lower.h) },
});
// Pattes de l'autre flanc (derrière le corps, plus sombres), puis celles du flanc visible.
const FAR_LEGS = [
  leg('hind', true, 34, 58, farHindUpperUrl, farHindLowerUrl),
  leg('front', true, 87, 58, farFrontUpperUrl, farFrontLowerUrl),
];
const NEAR_LEGS = [
  leg('hind', false, 29, 57, hindUpperUrl, hindLowerUrl),
  leg('front', false, 90, 58, frontUpperUrl, frontLowerUrl),
];
const BODY: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', maxWidth: 'none' };

const DeerLeg = ({ part }: { part: Leg }) => (
  <span className={part.className} style={{ transformOrigin: part.hip }}>
    <img src={part.upper.src} alt="" style={part.upper.style} decoding="async" draggable={false} />
    <span className="christmas-leg-knee" style={{ transformOrigin: part.knee }}>
      <img src={part.lower.src} alt="" style={part.lower.style} decoding="async" draggable={false} />
    </span>
  </span>
);

interface ChristmasDeerProps {
  /** Renne de tête (harnais à grelots). */
  lead?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const ChristmasDeer = ({ lead = false, className, style }: ChristmasDeerProps) => (
  <div className={className} style={style}>
    {FAR_LEGS.map((part) => <DeerLeg key={part.className} part={part} />)}
    <img src={lead ? deerLeadUrl : deerUrl} alt="" className="christmas-deer-body" style={BODY} decoding="async" draggable={false} />
    {NEAR_LEGS.map((part) => <DeerLeg key={part.className} part={part} />)}
  </div>
);
