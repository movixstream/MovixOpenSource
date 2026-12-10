import { useCallback, useEffect, useRef, type AnimationEvent, type CSSProperties, type PointerEvent } from 'react';
import reinsUrl from '@/assets/christmas/sleigh-reins.webp';
import sledUrl from '@/assets/christmas/sleigh-sled.webp';
import giftRedUrl from '@/assets/christmas/gift-1.webp';
import giftCreamUrl from '@/assets/christmas/gift-2.webp';
import giftGreenUrl from '@/assets/christmas/gift-3.webp';
import { ChristmasSparkle, ChristmasSparkleDefs } from './ChristmasIcons';
import { ChristmasDeer, DEER_BOX } from './ChristmasDeer';
import { COMPACT_DECOR_QUERY } from '@/components/ambient/ambientOptions';

/**
 * Traîneau du Père Noël qui traverse l'écran (christmas-decor.css joue le
 * vol). Chaque renne (ChristmasDeer : un corps et quatre pattes en deux
 * morceaux) galope grâce aux animations de christmas-decor.css. Attrapé au
 * vol, le traîneau lâche une poignée de cadeaux et file.
 *
 * Sur mobile et écran tactile, pas de vol en boucle : le traîneau passe une
 * fois, puis il est retiré de l'affichage (galop et étincelles compris)
 * jusqu'au passage suivant, comme la sorcière d'Halloween. Décor figé ou
 * caché (animations coupées, menu ouvert, onglet en arrière-plan) : il
 * repasse plus tard.
 */

const percent = (ratio: number) => `${(ratio * 100).toFixed(3)}%`;

// Cadre du traîneau entier, dans les unités du dessin, et place de chaque
// image dedans : mêmes boîtes que scripts/christmas/assets.js.
const RIG = { x: -14, y: -44, w: 672, h: 236 };
const box = (x: number, y: number, w: number, h: number): CSSProperties => ({
  left: percent((x - RIG.x) / RIG.w),
  top: percent((y - RIG.y) / RIG.h),
  width: percent(w / RIG.w),
  height: percent(h / RIG.h),
});
const REINS = box(RIG.x, RIG.y, RIG.w, RIG.h);
const SLED = box(-8, 0, 244, 190);

// Du renne de tête au dernier ; chacun galope un tiers de foulée après le précédent.
const DEER = [
  { lead: true, style: box(482, -28, DEER_BOX.w, DEER_BOX.h), delay: '0s' },
  { lead: false, style: box(360, -20, DEER_BOX.w, DEER_BOX.h), delay: '-0.3s' },
  { lead: false, style: box(238, -12, DEER_BOX.w, DEER_BOX.h), delay: '-0.6s' },
];

// Étincelles de la traînée : derrière la caisse, de plus en plus loin. Quatre
// départs seulement (la boucle compte deux éclats) : moins de fins de boucle
// à suivre pour la page.
const SPARKLES = Array.from({ length: 8 }, (_, i) => ({
  left: `${(1 - i * 1.4).toFixed(1)}%`,
  top: `${58 + ((i * 37) % 26)}%`,
  width: `${(2.4 + ((i * 7) % 5) * 0.45).toFixed(2)}%`,
  animationDelay: `${(-(i % 4) * 0.45).toFixed(2)}s`,
}));

const GIFTS = [giftRedUrl, giftCreamUrl, giftGreenUrl];
const FLY_ANIMATION = 'christmas-sleigh-fly';
/** Traversée unique du mobile (christmas-decor.css). */
const PASS_ANIMATION = 'christmas-sleigh-pass';
const FLYING_ATTR = 'data-flying';
const MOBILE_FIRST_MS = 2000;
/** D'un départ au suivant : la traversée dure 14,4 s, puis le ciel reste libre. */
const MOBILE_EVERY_MS = 36000;
const FALL_SECONDS = 1.7;
/** Chute des cadeaux, en pixels par seconde carrée. */
const GRAVITY = 640;

/** Une poignée de cadeaux qui jaillit du point attrapé et retombe en cloche. */
const dropGifts = (layer: HTMLElement, clientX: number, clientY: number) => {
  const bounds = layer.getBoundingClientRect();
  for (let i = 0; i < 14; i++) {
    const gift = document.createElement('img');
    gift.src = GIFTS[i % GIFTS.length];
    gift.alt = '';
    gift.className = 'christmas-gift';
    gift.style.left = `${clientX - bounds.left}px`;
    gift.style.top = `${clientY - bounds.top}px`;
    gift.style.width = `${26 + Math.random() * 16}px`;
    const speedX = -190 + Math.random() * 380;
    const speedY = -340 + Math.random() * 200;
    const spin = (Math.random() - 0.5) * 720;
    const frames: Keyframe[] = [];
    for (let step = 0; step <= 10; step++) {
      const progress = step / 10;
      const t = progress * FALL_SECONDS;
      frames.push({
        transform: `translate3d(${(speedX * t).toFixed(1)}px, ${(speedY * t + (GRAVITY / 2) * t * t).toFixed(1)}px, 0) rotate(${(spin * progress).toFixed(1)}deg)`,
        opacity: progress > 0.8 ? (1 - progress) * 5 : 1,
      });
    }
    layer.appendChild(gift);
    const fall = gift.animate(frames, { duration: FALL_SECONDS * 1000, easing: 'linear', fill: 'forwards' });
    const remove = () => gift.remove();
    fall.onfinish = remove;
    fall.oncancel = remove;
  }
};

const ChristmasSleighFlight = () => {
  const sleigh = useRef<HTMLDivElement>(null);

  const flight = useCallback(() => {
    const element = sleigh.current;
    if (!element || typeof element.getAnimations !== 'function') return undefined;
    return element.getAnimations().find((animation) => {
      const name = (animation as CSSAnimation).animationName;
      return name === FLY_ANIMATION || name === PASS_ANIMATION;
    });
  }, []);

  // Passages du mobile : l'attribut affiche le traîneau et lance sa traversée.
  useEffect(() => {
    const element = sleigh.current;
    if (!element || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(COMPACT_DECOR_QUERY);
    let timer = 0;
    const land = () => element.removeAttribute(FLYING_ATTR);
    const later = (ms: number) => {
      window.clearTimeout(timer);
      if (query.matches) timer = window.setTimeout(takeOff, ms);
    };
    function takeOff() {
      const root = document.documentElement;
      if (document.hidden || root.hasAttribute('data-no-bg-anim') || root.hasAttribute('data-explore-open')) {
        later(MOBILE_EVERY_MS / 4);
        return;
      }
      element!.setAttribute(FLYING_ATTR, '');
      later(MOBILE_EVERY_MS);
    }
    const onEnd = (event: globalThis.AnimationEvent) => {
      if (event.animationName === PASS_ANIMATION && event.target === element) land();
    };
    const apply = () => {
      land();
      later(MOBILE_FIRST_MS);
    };
    element.addEventListener('animationend', onEnd);
    query.addEventListener?.('change', apply);
    apply();
    return () => {
      window.clearTimeout(timer);
      element.removeEventListener('animationend', onEnd);
      query.removeEventListener?.('change', apply);
      land();
    };
  }, []);

  // Attrapé : cadeaux au point touché, et le reste de la traversée va plus vite.
  const onCatch = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const layer = sleigh.current?.parentElement;
    if (!layer || typeof layer.animate !== 'function') return;
    dropGifts(layer, event.clientX, event.clientY);
    flight()?.updatePlaybackRate?.(2.6);
  }, [flight]);

  // Nouveau passage : il reprend son allure.
  const onLap = useCallback((event: AnimationEvent<HTMLDivElement>) => {
    if (event.animationName === FLY_ANIMATION) flight()?.updatePlaybackRate?.(1);
  }, [flight]);

  return (
    <div ref={sleigh} className="christmas-sleigh" onPointerDown={onCatch} onAnimationIteration={onLap}>
      <div className="christmas-sleigh-wave">
        <div className="christmas-sleigh-rig">
          <ChristmasSparkleDefs />
          {SPARKLES.map((style, index) => (
            <span key={index} className="christmas-sleigh-sparkle" style={{ ...style, aspectRatio: '1' }}>
              <ChristmasSparkle />
            </span>
          ))}
          <img src={reinsUrl} alt="" style={REINS} decoding="async" draggable={false} />
          {DEER.map((deer, index) => (
            <ChristmasDeer
              key={index}
              lead={deer.lead}
              className="christmas-sleigh-deer"
              style={{ ...deer.style, ['--christmas-gallop-delay' as string]: deer.delay }}
            />
          ))}
          <img src={sledUrl} alt="" className="christmas-sleigh-sled" style={SLED} decoding="async" draggable={false} />
        </div>
      </div>
    </div>
  );
};

export default ChristmasSleighFlight;
