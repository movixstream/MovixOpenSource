import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { Film, MoveHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData, WrappedTopContent } from '@/services/wrappedService';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { wrappedGenre, wrappedImageUrl, wrappedMediaKey } from '@/utils/wrappedPresentation';
import {
    WRAPPED_SHELF_FALLBACK, WRAPPED_SHELF_FLICKER, WRAPPED_VIDEOCLUB_ASIDE, wrappedShelfCues, wrappedShelfDrag, wrappedShelfGenres, wrappedShelfTone,
    wrappedShelfTour, wrappedSignSize, wrappedVideoclubLayout, wrappedVideoclubMetrics,
    type WrappedShelfCue, type WrappedShelfMetrics, type WrappedShelfRow, type WrappedVideoclubLayout,
} from '@/utils/wrappedVideoclub';
import { useWrappedBeatDelay } from './wrappedSoundContext';
import { wrappedVideoclubAsset, type WrappedVideoclubAsset } from './wrappedVideoclubAssets';
import WrappedStage, { WrappedGlow } from './WrappedStage';
import './wrappedVideoclub.css';

const KICKER = 'wrapped-vc-kicker text-xs font-extrabold uppercase tracking-[0.24em] text-[var(--wrapped-light)]';
/** Jaquettes un peu de travers, comme reposées à la main (degrés). */
const TILTS = [0, -2, 1, 0, 3, -1, 0];

/** Écran large : le titre se range à gauche des rayons. La feuille de style lit le même état (`data-aside`). */
function useAside(): boolean {
    const [aside, setAside] = useState(() => window.matchMedia(WRAPPED_VIDEOCLUB_ASIDE).matches);
    useEffect(() => {
        const query = window.matchMedia(WRAPPED_VIDEOCLUB_ASIDE);
        const update = () => setAside(query.matches);
        update();
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);
    return aside;
}

/** Attente de la visite, visite le long des rayons, main du membre, glissé jusqu'à un point, repos. */
type Mode = 'wait' | 'tour' | 'drag' | 'glide' | 'still';

/**
 * Page 3.3, « Ton vidéoclub » : le mur d'un vidéoclub la nuit, un rayon par
 * genre, d'autant plus long que le genre a été regardé. Le tube du plafond
 * s'allume sur un temps de la musique, les rayons se déroulent l'un après
 * l'autre et l'enseigne de chacun s'allume quand il arrive au bout ; puis la
 * vue longe lentement les rayons jusqu'au bout du plus long. Le membre peut
 * la prendre en main : glisser, ou flèches du clavier. Sur un écran large, le
 * titre se range à gauche et les rayons prennent toute la hauteur : ils
 * tiennent alors tous à l'écran, plus rien à longer. Étagère, cassettes et
 * mur sont des rendus de Blender (`brand/wrapped-videoclub/`) assemblés à la
 * longueur de chaque rayon ; sans eux, la page les dessine en CSS.
 */
export default function WrappedVideoclub({ data, onExplore, onNext, onPrevious }: {
    data: WrappedData;
    onExplore: (active: boolean) => void;
    onNext: () => void;
    onPrevious?: () => void;
}) {
    const { t, i18n } = useTranslation();
    const reduced = Boolean(useReducedMotion());
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    const [asset] = useState(wrappedVideoclubAsset);
    const metrics = useMemo(() => asset ? wrappedVideoclubMetrics(asset.meta) : WRAPPED_SHELF_FALLBACK, [asset]);
    const genres = useMemo(() => wrappedShelfGenres(data), [data]);
    const tops = useMemo(() => new Set(data.topContent.map(wrappedMediaKey)), [data.topContent]);
    // Calé sur la musique : le tube s'allume sur un temps, les rayons se déroulent dès qu'il éclaire.
    const start = useWrappedBeatDelay(0.3);
    const [origin] = useState(() => performance.now());

    const viewRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const wallRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState<{ width: number; height: number } | null>(null);
    const aside = useAside();
    const layout = useMemo(() => box && genres.length ? wrappedVideoclubLayout(box, genres, metrics, aside) : null, [box, genres, metrics, aside]);
    // Sur un écran trop bas, les genres les moins regardés n'ont pas de rayon : ni déroulé, ni enseigne, ni tic.
    const shown = layout ? layout.rows.length : genres.length;
    const plan = useMemo(() => {
        const cues = wrappedShelfCues(genres.slice(0, shown).map(genre => genre.minutes), start + 0.45);
        return { cues, tour: Math.max(start, ...cues.map(cue => cue.lit)) + 0.7 };
    }, [genres, shown, start]);
    const [touched, setTouched] = useState(false);
    const [dragging, setDragging] = useState(false);

    // Tout ce que la boucle d'animation lit sans attendre un rendu de React.
    const geometry = useRef({ range: 0, span: 1, visible: 1, tile: 0 });
    // `tour` : secondes de visite, comptées image par image ; un onglet caché ne la fait pas sauter à sa fin.
    const engine = useRef<{ mode: Mode; x: number; target: number; frame: number; tour: number }>({ mode: 'wait', x: 0, target: 0, frame: 0, tour: 0 });
    const drag = useRef<{ id: number; startX: number; startY: number; time: number; originX: number; origin: number; moved: boolean; samples: { x: number; time: number }[] } | null>(null);
    // Le récit est-il en pause parce que le membre longe les rayons ?
    const exploring = useRef(false);
    const callbacks = useRef({ onExplore, onNext, onPrevious });
    callbacks.current = { onExplore, onNext, onPrevious };
    const explore = useCallback((active: boolean) => {
        exploring.current = active;
        callbacks.current.onExplore(active);
    }, []);

    // La zone des rayons prend la hauteur que lui laisse le texte : la mise en place en découle.
    useLayoutEffect(() => {
        const view = viewRef.current;
        if (!view) return undefined;
        const measure = () => {
            const width = view.clientWidth, height = view.clientHeight;
            setBox(current => current && Math.abs(current.width - width) < 0.5 && Math.abs(current.height - height) < 0.5 ? current : { width, height });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(view);
        return () => observer.disconnect();
    }, []);

    // Les rayons et le mur bougent ensemble : le mur, qui se répète, ne glisse que d'un pan au plus.
    const paint = useCallback(() => {
        const { x } = engine.current;
        if (trackRef.current) trackRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
        const { tile } = geometry.current;
        if (wallRef.current && tile > 0) wallRef.current.style.transform = `translate3d(${x % tile}px, 0, 0)`;
    }, []);

    const wake = useCallback(() => {
        const state = engine.current;
        if (state.frame) return;
        let last = performance.now();
        const frame = (now: number) => {
            state.frame = 0;
            const elapsed = Math.min(0.05, Math.max(0, (now - last) / 1000));
            last = now;
            if (state.mode === 'tour') {
                state.tour += elapsed;
                const tour = wrappedShelfTour(state.tour, geometry.current.range);
                state.x = tour.x;
                if (tour.done) state.mode = 'still';
            } else if (state.mode === 'glide') {
                state.x += (state.target - state.x) * (1 - Math.exp(-elapsed / 0.14));
                if (Math.abs(state.target - state.x) < 0.25) {
                    state.x = state.target;
                    state.mode = 'still';
                }
            }
            paint();
            if (state.mode === 'tour' || state.mode === 'glide') state.frame = requestAnimationFrame(frame);
        };
        state.frame = requestAnimationFrame(frame);
    }, [paint]);

    useLayoutEffect(() => {
        if (!layout || !box) return;
        geometry.current = { range: layout.range, span: box.width, visible: layout.visible, tile: asset ? asset.meta.wall.size[0] * layout.scale : 0 };
        const state = engine.current;
        if (state.mode !== 'drag' && state.mode !== 'tour') {
            state.x = Math.min(0, Math.max(-layout.range, state.x));
            state.target = Math.min(0, Math.max(-layout.range, state.target));
        }
        paint();
    }, [asset, box, layout, paint]);

    // La visite part quand toutes les enseignes sont allumées, si personne n'a pris la main.
    useEffect(() => {
        if (reduced) {
            if (engine.current.mode === 'wait') engine.current.mode = 'still';
            return undefined;
        }
        const timer = window.setTimeout(() => {
            const state = engine.current;
            if (state.mode !== 'wait' || !presentRef.current) return;
            state.mode = 'tour';
            state.tour = 0;
            wake();
        }, Math.max(0, plan.tour * 1000 - (performance.now() - origin)));
        return () => window.clearTimeout(timer);
    }, [origin, plan.tour, reduced, wake]);

    // Chaque enseigne qui s'allume claque comme un interrupteur. Si les rayons changent en route
    // (téléphone tourné), seules les enseignes encore éteintes gardent leur tic.
    useEffect(() => {
        if (reduced) return undefined;
        const elapsed = performance.now() - origin;
        const timers = plan.cues.filter(cue => cue.lit * 1000 >= elapsed).map(cue => window.setTimeout(() => {
            if (presentRef.current) wrappedHaptic('tick');
        }, cue.lit * 1000 - elapsed));
        return () => timers.forEach(timer => window.clearTimeout(timer));
    }, [origin, plan.cues, reduced]);

    useEffect(() => {
        const state = engine.current;
        return () => cancelAnimationFrame(state.frame);
    }, []);

    const takeControl = () => {
        const state = engine.current;
        if (state.frame) cancelAnimationFrame(state.frame);
        state.frame = 0;
        state.mode = 'drag';
        setTouched(true);
        explore(true);
    };

    const glideTo = (target: number) => {
        const state = engine.current;
        state.target = Math.min(0, Math.max(-geometry.current.range, target));
        if (reduced) {
            state.x = state.target;
            state.mode = 'still';
            paint();
            return;
        }
        state.mode = 'glide';
        wake();
    };

    const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (!event.isPrimary || event.button !== 0 || drag.current || !presentRef.current) return;
        const now = performance.now();
        drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, time: now, originX: event.clientX, origin: engine.current.x, moved: false, samples: [{ x: event.clientX, time: now }] };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const gesture = drag.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        if (!gesture.moved) {
            const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY;
            if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
            gesture.moved = true;
            gesture.originX = event.clientX;
            gesture.origin = engine.current.x;
            takeControl();
            setDragging(true);
        }
        const now = performance.now();
        gesture.samples.push({ x: event.clientX, time: now });
        while (gesture.samples.length > 2 && now - gesture.samples[0].time > 100) gesture.samples.shift();
        const { range, span } = geometry.current;
        engine.current.x = wrappedShelfDrag(gesture.origin + event.clientX - gesture.originX, range, span);
        paint();
    };

    const release = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const gesture = drag.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        drag.current = null;
        // Une touche brève sans glissé ne fait rien : seuls les flèches et les boutons changent de page.
        if (!gesture.moved) return;
        setDragging(false);
        explore(false);
        const now = performance.now();
        const first = gesture.samples[0], last = gesture.samples[gesture.samples.length - 1];
        const speed = !cancelled && last.time > first.time && now - last.time < 80 ? (last.x - first.x) / (last.time - first.time) : 0;
        glideTo(engine.current.x + (reduced ? 0 : speed * 300));
    };

    const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const forward = event.key === 'ArrowRight', back = event.key === 'ArrowLeft';
        if (!forward && !back && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const { range, visible } = geometry.current;
        const state = engine.current;
        const current = state.mode === 'glide' ? state.target : state.x;
        const wanted = forward ? current - visible * 0.6 : back ? current + visible * 0.6 : event.key === 'Home' ? 0 : -range;
        const target = Math.min(0, Math.max(-range, wanted));
        // Au bout des rayons, la flèche passe à la page voisine, comme ailleurs dans le récit.
        if ((forward || back) && Math.abs(target - current) < 0.5) {
            if (event.repeat) return;
            if (forward) callbacks.current.onNext(); else callbacks.current.onPrevious?.();
            return;
        }
        takeControl();
        glideTo(target);
    };

    const leave = (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) explore(false);
    };

    const interactive = Boolean(layout && layout.range > 0);
    // Plus rien à longer (écran élargi en route) : les gestes ne sont plus écoutés, le récit ne doit pas rester en pause.
    useEffect(() => {
        if (interactive) return;
        drag.current = null;
        setDragging(false);
        const state = engine.current;
        if (state.mode === 'drag' || state.mode === 'glide') {
            cancelAnimationFrame(state.frame);
            state.frame = 0;
            state.mode = 'still';
            state.x = state.target = 0;
            paint();
        }
        if (exploring.current) explore(false);
    }, [explore, interactive, paint]);

    const percent = useMemo(() => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }), [i18n.language]);
    const shareOf = (value: number) => value >= 0.5 ? percent.format(Math.round(value) / 100) : t('wrappedVideoclub.under', { percent: percent.format(0.01) });
    const closePair = genres.length > 1 && Math.abs(genres[0].percent - genres[1].percent) <= 2;
    // Un titre compte dans chacun de ses genres : quand les parts affichées dépassent 100 %, on le dit.
    const overlap = genres.slice(0, shown).reduce((sum, genre) => sum + Math.round(genre.percent), 0) > 100;
    const viewLabel = [
        t('wrappedVideoclub.shelves', { count: shown }),
        overlap ? t('wrappedCinema.overlappingGenres') : '',
        interactive ? t('wrappedVideoclub.shelvesKeys') : '',
    ].filter(Boolean).join(' ');
    const hintHidden = !interactive || touched;

    // À côté du titre, sa colonne s'arrête là où les rayons commencent.
    return <div className="wrapped-vc contents" data-still={reduced || undefined} data-aside={aside || undefined}
        style={aside && layout ? { '--vc-aside': `${layout.inset}px` } as CSSProperties : undefined}>
        <WrappedStage label={t('wrappedStory.scenes.genres')} align="start" className="wrapped-vc-column"
            backdrop={<Backdrop asset={asset} wallRef={wallRef} scale={layout?.scale ?? 0.25} />}>
            <div className="wrapped-vc-copy">
                <WrappedGlow>
                    <p className={KICKER}>{t('wrappedVideoclub.kicker')}</p>
                    <h2 className="wrapped-vc-title">{t('wrappedVideoclub.title')}</h2>
                    <p className="wrapped-vc-caption text-pretty">{t(closePair ? 'wrappedVideoclub.captionDuo' : 'wrappedVideoclub.caption')}</p>
                </WrappedGlow>
            </div>
            <div className="wrapped-vc-store" style={{ '--vc-start': `${start}s` } as CSSProperties}>
                <div className="wrapped-vc-tube" aria-hidden="true" />
                <div className="wrapped-vc-spill" aria-hidden="true" />
                <div ref={viewRef} className="wrapped-vc-view" role="group" aria-label={viewLabel}
                    tabIndex={interactive ? 0 : undefined} data-wrapped-interactive={interactive || undefined} data-dragging={dragging || undefined}
                    onPointerDown={interactive ? pointerDown : undefined} onPointerMove={interactive ? pointerMove : undefined}
                    onPointerUp={interactive ? event => release(event, false) : undefined} onPointerCancel={interactive ? event => release(event, true) : undefined}
                    onKeyDown={interactive ? keyDown : undefined} onBlur={interactive ? leave : undefined}>
                    {layout && <div ref={trackRef} className="wrapped-vc-track" style={trackStyle(layout, metrics, asset)}>
                        {layout.rows.map((row, index) => {
                            const genre = genres[index];
                            const name = wrappedGenre(genre.name, t);
                            return <ShelfRow key={genre.name} row={row} index={index} name={name} share={shareOf(genre.percent)}
                                signSize={wrappedSignSize(name, layout.sign, layout.visible - layout.sign * 3.6)}
                                cue={plan.cues[index] ?? plan.cues[plan.cues.length - 1]} spineWidth={metrics.pitch * layout.scale}
                                tops={tops} fallback={!asset} />;
                        })}
                    </div>}
                </div>
                {/* Toujours en place, même caché : sa hauteur ne doit pas changer la taille des rayons. */}
                <p className="wrapped-vc-hint" data-hidden={hintHidden || undefined} aria-hidden={hintHidden || undefined}>
                    <MoveHorizontal className="h-4 w-4" aria-hidden="true" />{t('wrappedVideoclub.hint')}
                </p>
            </div>
        </WrappedStage>
    </div>;
}

/** Mesures communes à tous les rayons, en variables CSS sur la piste. */
function trackStyle(layout: WrappedVideoclubLayout, metrics: WrappedShelfMetrics, asset: WrappedVideoclubAsset | null): CSSProperties {
    const k = layout.scale;
    const px = (value: number) => `${Math.round(value * 100) / 100}px`;
    const style: Record<string, string> = {
        '--vc-inset': px(layout.inset),
        '--vc-h': px(layout.cover),
        '--vc-cw': px(layout.coverWidth),
        '--vc-gap': px(layout.coverGap),
        '--vc-rim': px(layout.rim),
        '--vc-sign-line': px(layout.signLine),
        '--vc-sign-gap': px(layout.signGap),
        '--vc-row-gap': px(layout.rowGap),
        '--vc-shadow': px(layout.shadow),
        '--vc-below': px(metrics.below * k),
        '--vc-end-left': px(metrics.ends[0] * k),
        '--vc-end-right': px(metrics.ends[1] * k),
    };
    if (asset) {
        const { shelf, spines } = asset.meta;
        const tile = shelf.size[0] - shelf.ends[0] - shelf.ends[1];
        Object.assign(style, {
            '--vc-shelf': `url("${asset.shelf}")`,
            '--vc-shelf-size': `${px(shelf.size[0] * k)} ${px(shelf.size[1] * k)}`,
            '--vc-tile': `url("${asset.tile}")`,
            '--vc-tile-size': `${px(tile * k)} ${px(shelf.size[1] * k)}`,
            '--vc-board-top': px(layout.cover - shelf.stand * k),
            '--vc-board-h': px(shelf.size[1] * k),
            '--vc-spines': `url("${asset.spines}")`,
            '--vc-spines-size': `${px(spines.size[0] * k)} ${px(spines.size[1] * k)}`,
            '--vc-spines-h': px(spines.size[1] * k),
            '--vc-spines-drop': px((spines.size[1] - spines.base) * k),
        });
    }
    return style as CSSProperties;
}

function ShelfRow({ row, index, name, share, signSize, cue, spineWidth, tops, fallback }: {
    row: WrappedShelfRow;
    index: number;
    name: string;
    share: string;
    signSize: number;
    cue: WrappedShelfCue;
    spineWidth: number;
    tops: ReadonlySet<string>;
    fallback: boolean;
}) {
    const { t } = useTranslation();
    const offset = -row.spineOffset * spineWidth;
    return <div className="wrapped-vc-row" role="group" aria-label={t('wrappedVideoclub.shelf', { genre: name, percent: share })}
        data-tone={wrappedShelfTone(index)} data-flicker={index === WRAPPED_SHELF_FLICKER || undefined}
        style={{ '--vc-at': `${cue.at}s`, '--vc-for': `${cue.duration}s`, '--vc-lit': `${cue.lit}s` } as CSSProperties}>
        <p className="wrapped-vc-sign" aria-hidden="true" style={{ fontSize: `${signSize}px` }}>
            <span className="wrapped-vc-neon" data-text={name}>{name}</span>
            <span className="wrapped-vc-share">{share}</span>
        </p>
        <div className="wrapped-vc-shelf" style={{ width: `${row.length}px` }}>
            <div className="wrapped-vc-board" aria-hidden="true" data-fallback={fallback || undefined}>{!fallback && <><i /><i /><i /></>}</div>
            <ul className="wrapped-vc-items">
                {row.covers.map((item, k) => <ShelfCover key={wrappedMediaKey(item)} item={item} tilt={TILTS[(k + index * 2) % TILTS.length]} large={tops.has(wrappedMediaKey(item))} />)}
                {row.spines > 0 && <li className="wrapped-vc-spines" aria-hidden="true" data-fallback={fallback || undefined}
                    style={{ width: `${row.spines * spineWidth}px`, '--vc-spine-at': `${offset}px` } as CSSProperties} />}
            </ul>
        </div>
    </div>;
}

/** Une jaquette dans son boîtier ; sans affiche, une jaquette muette avec le titre. */
function ShelfCover({ item, tilt, large }: { item: WrappedTopContent; tilt: number; large: boolean }) {
    // Les affiches du top sont déjà chargées en grand au début du récit : on les reprend telles quelles.
    const src = wrappedImageUrl(item.poster_path, large ? 'w500' : 'w185');
    const [failed, setFailed] = useState<string | null>(null);
    const missing = !src || failed === src;
    return <li className="wrapped-vc-cover" style={{ '--tilt': `${tilt}deg` } as CSSProperties}>
        {missing
            ? <span className="wrapped-vc-blank" role="img" aria-label={item.title}><Film aria-hidden="true" /><span aria-hidden="true">{item.title}</span></span>
            : <img src={src} alt={item.title} draggable={false} decoding="async" onError={() => setFailed(src)} />}
    </li>;
}

/** Le mur du vidéoclub, teinté à la couleur de l'ambiance ; il suit les rayons quand on les longe. */
function Backdrop({ asset, wallRef, scale }: { asset: WrappedVideoclubAsset | null; wallRef: RefObject<HTMLDivElement>; scale: number }) {
    const tile = asset ? [asset.meta.wall.size[0] * scale, asset.meta.wall.size[1] * scale] : null;
    return <div className="wrapped-vc-backdrop">
        <div ref={wallRef} className="wrapped-vc-wall" data-fallback={asset ? undefined : true}
            style={asset && tile ? { backgroundImage: `url("${asset.wall}")`, backgroundSize: `${tile[0]}px ${tile[1]}px`, left: `${-tile[0]}px`, width: `calc(100% + ${2 * tile[0]}px)` } : undefined} />
        <div className="wrapped-vc-tint" />
        <div className="wrapped-vc-shade" />
    </div>;
}
