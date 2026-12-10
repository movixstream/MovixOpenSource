import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { getLocalPlaybackSeekTime } from '@/utils/castLocalPlaybackRecovery';
import { HEAT_BUCKETS, HEAT_PATH_HEIGHT, heatAreaPath, heatLinePath } from '@/utils/watchHeat';
import { HalloweenProgressPumpkin } from '@/components/halloween/HalloweenIcons';
import { ChristmasProgressBauble } from '@/components/christmas/ChristmasIcons';

/**
 * Barre de progression du lecteur HLS.
 *
 * Tout passe par les Pointer Events, avec capture du pointeur : une fois la
 * barre saisie, elle reçoit chaque mouvement jusqu'au lâcher, même hors de la
 * barre, au-dessus d'un autre calque ou hors de la fenêtre. L'ancienne version
 * écoutait `mousemove` / `touchmove` sur le document, abonnés seulement après
 * un rendu React : le navigateur avait le temps de prendre le geste pour un
 * défilement, et le glisser s'arrêtait au bout de quelques pixels.
 *
 * Pendant le glisser, la partie lue et le rond sont posés directement dans le
 * DOM, sans attendre un rendu du lecteur. Le parent n'est prévenu qu'une fois
 * par image (`requestAnimationFrame`), et la vidéo ne saute qu'au lâcher.
 */
export interface HLSSeekBarProps {
  currentTime: number;
  duration: number;
  /** Partie déjà chargée, en pourcentage de la durée. */
  bufferedPercent: number;
  /** Invité d'une WatchParty : barre visible mais inerte. */
  disabled?: boolean;
  halloween?: boolean;
  /** Thème Noël : une boule de sapin remplace le rond. */
  christmas?: boolean;
  ariaLabel: string;
  valueText: string;
  /**
   * « Moments les plus vus » : 100 hauteurs de 0 à 1, dessinées en vague
   * au-dessus de la piste au survol et pendant le glisser. Absent = rien.
   */
  heat?: readonly number[] | null;
  /** Repères dessinés sur la piste (intro, générique…). */
  children?: ReactNode;
  /** Survol à la souris, hors glisser. Au plus une fois par image. */
  onHover: (time: number, clientX: number) => void;
  onHoverEnd: () => void;
  onScrubStart: (time: number, clientX: number) => void;
  /** Position pendant le glisser. Au plus une fois par image. */
  onScrub: (time: number, clientX: number) => void;
  /** Lâcher : c'est ici, et seulement ici, que la vidéo doit sauter. */
  onScrubEnd: (time: number) => void;
  /** Geste annulé par le système (appel entrant, changement d'onglet…). */
  onScrubCancel: () => void;
}

interface Scrub {
  pointerId: number;
  time: number;
  clientX: number;
}

type PendingFrame = { kind: 'scrub' | 'hover'; time: number; clientX: number };

/** Coupe un calque de la vague à droite d'une fraction de la barre. */
const clipUpTo = (fraction: number) => `inset(0 ${(1 - Math.max(0, Math.min(1, fraction))) * 100}% 0 0)`;
const HEAT_CLIPPED_OUT = clipUpTo(0);
const HEAT_VIEW_BOX = `0 0 ${HEAT_BUCKETS} ${HEAT_PATH_HEIGHT}`;

export default function HLSSeekBar(props: HLSSeekBarProps) {
  const {
    currentTime,
    duration,
    bufferedPercent,
    disabled = false,
    halloween = false,
    christmas = false,
    ariaLabel,
    valueText,
    heat,
    children,
  } = props;

  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const heatPlayedRef = useRef<SVGSVGElement>(null);
  const heatHoverRef = useRef<SVGSVGElement>(null);
  const scrubRef = useRef<Scrub | null>(null);
  const frameRef = useRef<number | null>(null);
  const pendingRef = useRef<PendingFrame | null>(null);

  // Les gestionnaires lisent toujours les dernières props, sans se réabonner.
  const propsRef = useRef(props);
  propsRef.current = props;

  const heatPaths = useMemo(() => {
    const area = heatAreaPath(heat);
    const line = heatLinePath(heat);
    return area && line ? { area, line } : null;
  }, [heat]);

  const paint = (fraction: number) => {
    const ratio = Math.max(0, Math.min(1, fraction));
    const percent = `${ratio * 100}%`;
    if (fillRef.current) fillRef.current.style.width = percent;
    if (thumbRef.current) thumbRef.current.style.left = percent;
    // La partie déjà lue de la vague prend la couleur de la barre lue.
    if (heatPlayedRef.current) heatPlayedRef.current.style.clipPath = clipUpTo(ratio);
  };

  // La vague s'éclaire du début jusqu'à la souris. Posé directement dans le
  // DOM, comme la partie lue : aucun rendu du lecteur par mouvement de souris.
  const paintHeatHover = (clientX: number | null) => {
    const layer = heatHoverRef.current;
    if (!layer) return;
    const rect = clientX === null ? null : trackRef.current?.getBoundingClientRect();
    layer.style.clipPath = clientX !== null && rect && rect.width > 0
      ? clipUpTo((clientX - rect.left) / rect.width)
      : HEAT_CLIPPED_OUT;
  };

  // Partie lue et rond ne sont posés qu'ici (jamais par le rendu), pour que
  // React ne réécrive pas par-dessus la position du doigt.
  // Lecture normale : la barre suit la vidéo. Pendant le glisser, le doigt
  // a la main et un `timeupdate` en retard ne doit pas la faire reculer.
  useLayoutEffect(() => {
    if (scrubRef.current) return;
    paint(duration > 0 ? currentTime / duration : 0);
    // `heatPaths` : la vague arrive après coup, sa partie lue est à poser aussi.
  }, [currentTime, duration, heatPaths]);

  const timeAt = (clientX: number): number | null => {
    const track = trackRef.current;
    if (!track) return null;
    const rect = track.getBoundingClientRect();
    return getLocalPlaybackSeekTime({
      clientX,
      left: rect.left,
      width: rect.width,
      duration: propsRef.current.duration,
    });
  };

  const cancelFrame = () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    pendingRef.current = null;
  };

  const schedule = (pending: PendingFrame) => {
    pendingRef.current = pending;
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const next = pendingRef.current;
      pendingRef.current = null;
      if (!next) return;
      if (next.kind === 'scrub') propsRef.current.onScrub(next.time, next.clientX);
      else propsRef.current.onHover(next.time, next.clientX);
    });
  };

  const setScrubbing = (on: boolean) => {
    if (!rootRef.current) return;
    if (on) rootRef.current.dataset.scrubbing = '';
    else delete rootRef.current.dataset.scrubbing;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Un deuxième doigt posé en cours de route ne doit pas faire sauter la barre.
    if (disabled || scrubRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const time = timeAt(e.clientX);
    if (time === null) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    cancelFrame();
    scrubRef.current = { pointerId: e.pointerId, time, clientX: e.clientX };
    // Barre saisie : la partie lue suit le doigt, l'éclairage du survol s'efface.
    paintHeatHover(null);
    setScrubbing(true);
    paint(time / propsRef.current.duration);
    propsRef.current.onScrubStart(time, e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const scrub = scrubRef.current;
    if (scrub) {
      if (e.pointerId !== scrub.pointerId) return;
      const time = timeAt(e.clientX);
      if (time === null) return;
      scrub.time = time;
      scrub.clientX = e.clientX;
      paint(time / propsRef.current.duration);
      schedule({ kind: 'scrub', time, clientX: e.clientX });
      return;
    }
    // Au doigt, pas de survol : l'aperçu n'apparaît qu'en glissant.
    if (e.pointerType !== 'mouse') return;
    paintHeatHover(e.clientX);
    const time = timeAt(e.clientX);
    if (time !== null) schedule({ kind: 'hover', time, clientX: e.clientX });
  };

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    const scrub = scrubRef.current;
    if (!scrub || e.pointerId !== scrub.pointerId) return;
    scrubRef.current = null;
    cancelFrame();
    setScrubbing(false);
    if (commit) {
      propsRef.current.onScrubEnd(scrub.time);
      return;
    }
    // Annulé : la barre revient où en est vraiment la vidéo.
    const { currentTime: now, duration: total } = propsRef.current;
    paint(total > 0 ? now / total : 0);
    propsRef.current.onScrubCancel();
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubRef.current || e.pointerType !== 'mouse') return;
    cancelFrame();
    paintHeatHover(null);
    propsRef.current.onHoverEnd();
  };

  return (
    <div
      ref={rootRef}
      // `progress-bar` : les gestes du lecteur (tap, double tap, clic qui
      // masque l'interface) ignorent tout ce qui se passe sous cette classe.
      className={`progress-bar group/seek relative -mt-3 py-3 mb-0.5 md:-mt-1 md:py-1 md:mb-3 touch-none select-none ${disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.round(duration))}
      aria-valuenow={Math.round(currentTime)}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishScrub(e, true)}
      onPointerCancel={(e) => finishScrub(e, false)}
      // Capture perdue sans `pointerup` (élément retiré, fenêtre quittée) :
      // on rend la main proprement au lieu de rester bloqué en glisser.
      onLostPointerCapture={(e) => finishScrub(e, false)}
      onPointerLeave={handlePointerLeave}
      // Le conteneur du lecteur lit les taps (pause, ±10 s) : pas sur la barre.
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div ref={trackRef} className="relative h-1.5 md:h-3 bg-gray-600/50 rounded-full">
        {/* Vague des moments les plus vus, posée sur le haut de la piste.
            Quatre calques du même tracé, du fond vers le dessus : la vague
            claire sur toute la durée, sa partie éclairée jusqu'à la souris,
            la crête en trait net, puis la partie déjà lue en rouge (coupée à
            la position de lecture par `paint`). Couleur pleine et opacité
            sur le <svg> : des tracés translucides superposés laisseraient
            voir leurs raccords. */}
        {heatPaths && (
          <div className="seek-heat absolute inset-x-0 bottom-full mb-px h-7 md:h-10 pointer-events-none" aria-hidden="true">
            <svg className="absolute inset-0 h-full w-full text-white opacity-25" viewBox={HEAT_VIEW_BOX} preserveAspectRatio="none" focusable="false">
              <path d={heatPaths.area} fill="currentColor" />
            </svg>
            <svg
              ref={heatHoverRef}
              className="absolute inset-0 h-full w-full text-white opacity-40"
              style={{ clipPath: HEAT_CLIPPED_OUT }}
              viewBox={HEAT_VIEW_BOX}
              preserveAspectRatio="none"
              focusable="false"
            >
              <path d={heatPaths.area} fill="currentColor" />
            </svg>
            <svg className="absolute inset-0 h-full w-full text-white opacity-70" viewBox={HEAT_VIEW_BOX} preserveAspectRatio="none" focusable="false">
              <path
                d={heatPaths.line}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <svg ref={heatPlayedRef} className="absolute inset-0 h-full w-full text-red-600" viewBox={HEAT_VIEW_BOX} preserveAspectRatio="none" focusable="false">
              <path d={heatPaths.area} fill="currentColor" />
            </svg>
          </div>
        )}
        <div
          className="absolute h-full bg-gray-600/50 rounded-full pointer-events-none"
          style={{ width: `${bufferedPercent}%` }}
        />
        <div
          ref={fillRef}
          className="absolute h-full bg-red-600 rounded-full pointer-events-none"
        />
        {/* Les repères sont coupés par la forme de la piste : avec leurs
            propres bouts ronds, une séquence courte faisait un petit carré
            arrondi posé sur la barre (16 px de haut sur téléphone). */}
        <div className="absolute inset-0 overflow-hidden rounded-full pointer-events-none">
          {children}
        </div>
        {/* Support de largeur nulle : le rond se centre sur son bord gauche,
            et grossit un peu tant qu'on le tient. */}
        <div
          ref={thumbRef}
          className="absolute inset-y-0 pointer-events-none transition-transform duration-150 ease-out group-data-[scrubbing]/seek:scale-125"
        >
          {halloween ? (
            <HalloweenProgressPumpkin left="0" />
          ) : christmas ? (
            <ChristmasProgressBauble left="0" />
          ) : (
            <div className="absolute top-1/2 -translate-y-1/2 w-4 h-4 bg-red-600 rounded-full -ml-2" />
          )}
        </div>
      </div>
    </div>
  );
}
