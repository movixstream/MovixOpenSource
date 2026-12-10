import { memo, useEffect, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import '@/styles/christmas-decor.css';
import { readLocalStorage } from '@/utils/browserStorage';
import ChristmasSleighFlight from './ChristmasSleighFlight';
import { FIRS_BOX, NEAR_FIRS, type ChristmasFir } from './christmasLayout';

/**
 * Décor plein écran du thème Noël, en deux calques :
 * - derrière le site : nuit bleue et sapins enneigés sur les bords ;
 * - devant : coins de cadeaux (calés en bas de l'écran), où une souris
 *   grignote le sucre d'orge au fil de décembre, et traîneau qui traverse
 *   (calé en haut, pour ne pas suivre la barre d'adresse mobile).
 * La neige est celle des effets d'ambiance du site, en version forte : le
 * thème l'allume depuis l'en-tête (Header.tsx, AmbientLayer).
 * Le reste de l'habillage (guirlande de la grande image, fil d'ampoules de
 * l'en-tête, village du pied de page) tient au site lui-même : voir
 * christmas-ui.css. Module chargé à la demande par ChristmasAtmosphere.
 */

/** Part du défilement suivie par chaque plan de sapins : lointain gauche, proche gauche, lointain droit, proche droit. */
const SCROLL_FOLLOW = [0.02, 0.05, 0.02, 0.05] as const;
/** Le défilement ne remonte jamais les sapins de plus que leur débord sous l'écran. */
const MAX_SCROLL_SHIFT = 60;

/**
 * Les plans de sapins remontent un peu, à des vitesses différentes, quand on
 * fait défiler la page. Pas de suivi de la souris. Rien ne tourne au repos.
 */
const useScrollDrift = (layers: { current: (HTMLElement | null)[] }) => {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const still = root.hasAttribute('data-no-bg-anim');
      const scroll = window.scrollY;
      layers.current.forEach((element, index) => {
        if (!element) return;
        const shift = still ? 0 : Math.min(MAX_SCROLL_SHIFT, scroll * SCROLL_FOLLOW[index]);
        element.style.transform = `translate3d(0, ${(-shift).toFixed(1)}px, 0)`;
      });
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    apply();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, [layers]);
};

const pct = (value: number, total: number) => `${((value / total) * 100).toFixed(2)}%`;
/** Balancements calés sur 3,6 s, comme le reste du décor. */
const SWAY_SECONDS = [10.8, 7.2, 14.4, 10.8] as const;

/**
 * Sapin proche : il se balance au vent autour de son pied, à son propre
 * rythme, et lâche de temps en temps un peu de neige d'une branche.
 */
const NearFir = ({ fir, index, side }: { fir: ChristmasFir; index: number; side: 'left' | 'right' }) => {
  const style = {
    left: pct(fir.x, FIRS_BOX.w),
    top: pct(fir.y, FIRS_BOX.h),
    width: pct(fir.w, FIRS_BOX.w),
    height: pct(fir.h, FIRS_BOX.h),
    backgroundImage: `url(${fir.src})`,
    transformOrigin: `${pct(fir.ox, fir.w)} 100%`,
    animationDuration: `${SWAY_SECONDS[index % SWAY_SECONDS.length]}s`,
    animationDelay: `${-(index * 2.7 + (side === 'right' ? 1.8 : 0)).toFixed(1)}s`,
  } satisfies CSSProperties;
  // La neige tombe d'une branche, côté intérieur ou extérieur selon le sapin.
  const towardEdge = index % 2 === 0 ? -1 : 1;
  const shed = {
    left: pct(fir.ox + towardEdge * fir.w * 0.24, fir.w),
    top: `${46 + (index % 3) * 8}%`,
    animationDelay: `${-(index * 3.9 + (side === 'right' ? 7.2 : 0)).toFixed(1)}s`,
  } satisfies CSSProperties;
  return (
    <span className="christmas-fir" style={style}>
      <span className="christmas-fir-shed" style={shed} />
    </span>
  );
};

/** Éclats sur la neige des coins (en % du coin gauche ; le coin droit est en miroir). */
const CORNER_SPARKLES = [
  { x: 31, y: 62, delay: 0 },
  { x: 12, y: 91, delay: 2.4 },
  { x: 78, y: 94, delay: 4.8 },
] as const;

/**
 * Sucre d'orge des coins, grignoté par une souris au fil de décembre : une
 * image par jour (scripts/christmas3d), un bout de moins chaque jour. Le 24,
 * il n'en reste qu'un moignon et la souris, repue, s'endort.
 */
const CANE_DAYS = 24;
// Adresses seulement (`no-inline` : même les plus petites restent des
// fichiers) ; le navigateur ne charge que les deux images du jour.
const CANE_IMAGES = import.meta.glob<string>('../../assets/christmas/cane/*.webp', {
  eager: true,
  query: '?no-inline',
  import: 'default',
});
const caneImage = (side: 'left' | 'right', day: number) =>
  CANE_IMAGES[`../../assets/christmas/cane/${side}-${String(day).padStart(2, '0')}.webp`];

/**
 * Jour du grignotage : le jour de décembre, plafonné au 24 ; hors décembre
 * (aperçu du thème), le premier. `localStorage.christmas_cane_day` (1 à 24)
 * le fixe, pour voir chaque étape.
 */
const caneDay = (date = new Date()): number => {
  const forced = Number(readLocalStorage('christmas_cane_day'));
  if (Number.isInteger(forced) && forced >= 1 && forced <= CANE_DAYS) return forced;
  return date.getMonth() === 11 ? Math.min(CANE_DAYS, date.getDate()) : 1;
};

const Corner = ({ side, day }: { side: 'left' | 'right'; day: number }) => {
  const asleep = day >= CANE_DAYS;
  return (
    <div className={`christmas-corner christmas-corner-${side}`}>
      <span className="christmas-corner-back">
        <span className="christmas-corner-glow" />
      </span>
      <span className="christmas-corner-mid" />
      <span className="christmas-corner-cane" style={{ backgroundImage: `url(${caneImage(side, day)})` }} />
      {asleep ? (
        <span className="christmas-corner-mouse christmas-corner-mouse-asleep">
          <span className="christmas-mouse-zzz">
            <span />
            <span />
          </span>
        </span>
      ) : (
        <span className="christmas-corner-mouse">
          <span className="christmas-mouse-crumbs" />
        </span>
      )}
      <span className="christmas-corner-gift" />
      <span className="christmas-corner-front" />
      {CORNER_SPARKLES.map((sparkle) => (
        <span
          key={sparkle.x}
          className="christmas-corner-sparkle"
          style={{
            [side]: `${sparkle.x}%`,
            top: `${sparkle.y}%`,
            animationDelay: `${-(sparkle.delay + (side === 'right' ? 1.2 : 0)).toFixed(1)}s`,
          }}
        />
      ))}
    </div>
  );
};

const ChristmasDecor = () => {
  const layers = useRef<(HTMLElement | null)[]>([]);
  useScrollDrift(layers);
  const layer = (index: number) => (element: HTMLElement | null) => {
    layers.current[index] = element;
  };
  const day = caneDay();

  // Porté dans <body> : en plein écran, seul l'élément plein écran est
  // peint, le décor s'efface de lui-même.
  return createPortal(
    <>
      <div className="christmas-backdrop" aria-hidden="true">
        {(['left', 'right'] as const).map((side, s) => (
          <div key={side} className={`christmas-firs christmas-firs-${side}`}>
            <span ref={layer(s * 2)} className="christmas-firs-far" />
            <span ref={layer(s * 2 + 1)} className="christmas-firs-near">
              {NEAR_FIRS[side].map((fir, index) => (
                <NearFir key={fir.src} fir={fir} index={index} side={side} />
              ))}
            </span>
          </div>
        ))}
      </div>
      <div className="christmas-atmosphere" aria-hidden="true">
        <Corner side="left" day={day} />
        <Corner side="right" day={day} />
      </div>
      <div className="christmas-sky" aria-hidden="true">
        <ChristmasSleighFlight />
      </div>
    </>,
    document.body,
  );
};

export default memo(ChristmasDecor);
