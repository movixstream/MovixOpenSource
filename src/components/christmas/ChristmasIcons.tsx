import { useId } from 'react';

/**
 * Boule de Noël en volume (viewBox 0 0 40 46) : attache dorée et son anneau,
 * sphère rouge éclairée en haut à gauche, frise dorée, reflet net et lueur de
 * bord en bas à droite. Le centre de la sphère est à (20, 29), soit 63 % de la
 * hauteur du dessin. Chaque boule a ses propres dégradés (useId) : plusieurs
 * peuvent vivre dans la même page.
 */
export const ChristmasBauble = ({ className, tone = 'red' }: { className?: string; tone?: 'red' | 'gold' }) => {
  const id = useId().replace(/:/g, '');
  const [light, mid, dark] = tone === 'red' ? ['#ff8a80', '#dc2626', '#5f0d0d'] : ['#fff4c2', '#e8b546', '#6b4410'];
  const band = tone === 'red' ? '#f5cd6b' : '#b91c1c';
  return (
    <svg className={className} viewBox="0 0 40 46" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}s`} cx="0.36" cy="0.3" r="0.78">
          <stop offset="0" stopColor={light} />
          <stop offset="0.42" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </radialGradient>
        <linearGradient id={`${id}c`} x1="0" x2="1">
          <stop offset="0" stopColor="#7a5418" />
          <stop offset="0.35" stopColor="#ffe9a8" />
          <stop offset="0.6" stopColor="#d9a441" />
          <stop offset="1" stopColor="#6b4410" />
        </linearGradient>
        <radialGradient id={`${id}r`} cx="0.72" cy="0.8" r="0.45">
          <stop offset="0" stopColor="#ffd6a0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffd6a0" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M17.6 6.6a2.6 2.6 0 1 1 4.8 0" fill="none" stroke="#d9a441" strokeWidth="1.3" />
      <circle cx="20" cy="29" r="16" fill={`url(#${id}s)`} />
      <circle cx="20" cy="29" r="16" fill={`url(#${id}r)`} />
      <path d="M4.6 26.4c3.6 2.6 7.2-2.6 10.4 0s7.2-2.6 10.4 0 7.2-2.6 10 0" fill="none" stroke={band} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M5 33.2c3.4 2.2 6.8-2.2 10 0s6.8-2.2 10 0 6.8-2.2 10 0" fill="none" stroke={band} strokeWidth="1" strokeLinecap="round" opacity="0.75" />
      <circle cx="20" cy="29" r="15.5" fill="none" stroke="#000" strokeOpacity="0.25" />
      <rect x="15" y="8.6" width="10" height="5.6" rx="1.2" fill={`url(#${id}c)`} />
      <path d="M16.6 9.4v4M18.6 9.4v4M20.6 9.4v4M22.6 9.4v4" stroke="#6b4410" strokeOpacity="0.45" strokeWidth="0.6" />
      <ellipse cx="13.6" cy="21.6" rx="4.4" ry="2.6" transform="rotate(-36 13.6 21.6)" fill="#fff" opacity="0.62" />
      <circle cx="11.4" cy="26.4" r="1.1" fill="#fff" opacity="0.5" />
    </svg>
  );
};

/**
 * Boule qui remplace le rond de la barre de progression du lecteur, placée à
 * `left` (l'avancement). Sa sphère est centrée sur la barre et l'attache
 * dépasse au-dessus.
 */
export const ChristmasProgressBauble = ({ left }: { left: string }) => (
  <span className="absolute top-1/2 h-[26px] w-[23px] -translate-x-1/2 -translate-y-[63%]" style={{ left }}>
    <ChristmasBauble className="h-full w-full drop-shadow-[0_0_5px_rgba(245,205,107,0.7)]" />
  </span>
);

/**
 * Boule de Noël du bouton de l'en-tête qui allume ou éteint le thème : rouge
 * et brillante quand il est actif, grise sinon (elle reprend ses couleurs au
 * survol du bouton, qui porte la classe `group`).
 */
export const ChristmasThemeToggleIcon = ({ lit }: { lit: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className={`h-[20px] w-[20px] transition-[filter,opacity] duration-200 motion-reduce:transition-none ${
      lit
        ? 'drop-shadow-[0_0_5px_rgba(245,205,107,0.85)]'
        : 'opacity-60 grayscale group-hover:opacity-100 group-hover:grayscale-0 group-focus-visible:opacity-100 group-focus-visible:grayscale-0'
    }`}
  >
    <path d="M12 1.6a1.7 1.7 0 0 1 1.7 1.7v.5h-3.4v-.5A1.7 1.7 0 0 1 12 1.6Z" fill="none" stroke="#f5cd6b" strokeWidth="1.1" />
    <rect x="9.6" y="3.8" width="4.8" height="2.6" rx="0.7" fill="#f5cd6b" />
    <circle cx="12" cy="14.4" r="8" fill="#dc2626" />
    <path d="M4.4 12.4c2.6 1.7 5-1.7 7.6 0s5-1.7 7.6 0" fill="none" stroke="#f5cd6b" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M4.9 17c2.4 1.5 4.7-1.5 7.1 0s4.7-1.5 7.1 0" fill="none" stroke="#fde68a" strokeWidth="1" strokeLinecap="round" opacity="0.7" />
    <ellipse cx="9" cy="10.4" rx="1.9" ry="1.2" transform="rotate(-32 9 10.4)" fill="#ffffff" opacity="0.6" />
  </svg>
);

/** Étincelle dorée de la traînée du traîneau : halo doux et étoile à quatre branches. */
export const ChristmasSparkle = ({ className = '' }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
    <circle cx="16" cy="16" r="15" fill="url(#christmas-sparkle-halo)" />
    <path d="M16 2c1 11 2 12 14 14-12 2-13 3-14 14-1-11-2-12-14-14 12-2 13-3 14-14Z" fill="#fffbe8" />
  </svg>
);

/** Dégradé partagé par toutes les étincelles : une seule définition dans la page. */
export const ChristmasSparkleDefs = () => (
  <svg width="0" height="0" className="absolute" aria-hidden="true">
    <defs>
      <radialGradient id="christmas-sparkle-halo">
        <stop offset="0" stopColor="#ffecaa" stopOpacity="0.9" />
        <stop offset="0.3" stopColor="#ffd06e" stopOpacity="0.32" />
        <stop offset="1" stopColor="#ffbe50" stopOpacity="0" />
      </radialGradient>
    </defs>
  </svg>
);
