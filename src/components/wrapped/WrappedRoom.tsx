import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Film, MoveHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData, WrappedTopContent } from '@/services/wrappedService';
import type { WrappedThemeId } from '@/types/wrapped';
import { formatWrappedDuration, wrappedImageUrl, wrappedMediaKey } from '@/utils/wrappedPresentation';
import { wrappedThemePalette } from '@/utils/wrappedTheme';
import { WRAPPED_EASE_OUT, WRAPPED_FRAME_ANIMATION, wrappedLeanScreen } from '@/utils/wrappedMotion';
import {
    WRAPPED_ROOM_SLOTS, clampWrappedRoomCamera, growWrappedRoomQuad, mixWrappedRoomCamera, nearestWrappedRoomSlot, neighbourWrappedRoomSlot,
    wrappedRoomBaseScale, wrappedRoomBounds, wrappedRoomMatrixCss, wrappedRoomShot, wrappedRoomSlot, wrappedRoomTourAt, wrappedRoomTransform,
    type WrappedRoomCamera, type WrappedRoomQuad, type WrappedRoomSlot, type WrappedRoomView,
} from '@/utils/wrappedRoom';
import { wrappedRoomAsset, wrappedRoomImage, type WrappedRoomAsset } from './wrappedRoomAssets';
import WrappedPodium from './WrappedPodium';
import WrappedReveal from './WrappedReveal';

/** Temps laissé au fondu d'entrée avant que la caméra ne bouge. */
const TOUR_DELAY = 600;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
// Au-delà d'un bord, la salle résiste de plus en plus au lieu de s'arrêter net.
const rubber = (distance: number, dimension: number) => (1 - 1 / (distance * 0.55 / dimension + 1)) * dimension;

type Mode = 'tour' | 'drag' | 'glide' | 'move' | 'still';

/** Le n°1 à l'écran, les n°2 à n°5 aux murs, dans la salle de l'ambiance du membre. */
export default function WrappedRoom({ data, theme, onExplore, onNext, onPrevious }: {
    data: WrappedData;
    theme?: WrappedThemeId | null;
    onExplore: (active: boolean) => void;
    onNext: () => void;
    onPrevious?: () => void;
}) {
    const asset = useMemo(() => wrappedRoomAsset(theme), [theme]);
    if (!data.topContent.length) return null;
    // Sans panorama dans le build, le récit garde son podium plutôt qu'une scène vide.
    if (!asset) return <WrappedPodium data={data} onExplore={onExplore} />;
    return <RoomScene key={asset.meta.room} asset={asset} items={data.topContent.slice(0, 5)} theme={theme} onExplore={onExplore} onNext={onNext} onPrevious={onPrevious} />;
}

/** Élément de taille fixe posé sur un cadre du panorama, multiplié par la lumière de la salle. */
function RoomFrame({ quad, aspect, height, grow, children }: {
    quad: WrappedRoomQuad; aspect: number; height: number; grow: readonly [number, number]; children: ReactNode;
}) {
    const width = Math.round(height * aspect);
    return <div aria-hidden="true" className="absolute left-0 top-0 origin-top-left overflow-hidden mix-blend-multiply"
        style={{ width, height, transform: wrappedRoomMatrixCss(width, height, growWrappedRoomQuad(quad, grow[0], grow[1])) }}>
        {children}
    </div>;
}

/** Première image disponible ; sinon le titre, comme une affiche manquante ailleurs dans le récit. */
function RoomImage({ candidates, title, large = false }: {
    candidates: { src: string | null; fit: 'cover' | 'contain' }[]; title: string; large?: boolean;
}) {
    const usable = candidates.filter(candidate => candidate.src);
    const [index, setIndex] = useState(0);
    const current = usable[index];
    if (!current?.src) return <div className="flex h-full w-full flex-col items-center justify-center gap-5 bg-[#1b1820] p-10 text-center text-white/85">
        <Film aria-hidden="true" className={`${large ? 'h-20 w-20' : 'h-14 w-14'} shrink-0 text-white opacity-80`} />
        <span className={`${large ? 'text-5xl' : 'text-4xl'} line-clamp-4 font-semibold leading-tight`}>{title}</span>
    </div>;
    return <img src={current.src} alt="" draggable={false} decoding="async" onError={() => setIndex(value => value + 1)}
        className={`h-full w-full ${current.fit === 'cover' ? 'object-cover' : 'bg-[#09090b] object-contain'}`} />;
}

function RoomScene({ asset, items, theme, onExplore, onNext, onPrevious }: {
    asset: WrappedRoomAsset;
    items: WrappedTopContent[];
    theme?: WrappedThemeId | null;
    onExplore: (active: boolean) => void;
    onNext: () => void;
    onPrevious?: () => void;
}) {
    const { t, i18n } = useTranslation();
    const reduced = Boolean(useReducedMotion());
    const { meta } = asset;
    const viewerRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const [image, setImage] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [placeholderGone, setPlaceholderGone] = useState(false);
    const [lean] = useState(() => wrappedLeanScreen({ coarse: window.matchMedia('(pointer: coarse)').matches, width: window.innerWidth, height: window.innerHeight }));
    const [focus, setFocus] = useState<WrappedRoomSlot>('screen');
    const [touched, setTouched] = useState(false);
    // Moteur de la caméra : hors de React, une image par frame sans rendu.
    const engine = useRef({
        view: null as WrappedRoomView | null,
        camera: null as WrappedRoomCamera | null,
        mode: 'tour' as Mode,
        tourTime: -TOUR_DELAY,
        focus: 'screen' as WrappedRoomSlot,
        loaded: false,
        glide: { target: 0, velocity: 0 },
        move: { from: null as WrappedRoomCamera | null, to: null as WrappedRoomCamera | null, time: 0, duration: 0 },
        frame: 0,
        last: 0,
    });
    const drag = useRef<{ id: number; startX: number; startY: number; time: number; originX: number; originCamera: number; moved: boolean; samples: { x: number; time: number }[] } | null>(null);
    const reducedRef = useRef(reduced);
    reducedRef.current = reduced;
    const callbacks = useRef({ onExplore, onNext, onPrevious });
    callbacks.current = { onExplore, onNext, onPrevious };

    const paint = useCallback(() => {
        const state = engine.current;
        if (stageRef.current && state.view && state.camera) stageRef.current.style.transform = wrappedRoomTransform(state.camera, state.view, meta.size);
    }, [meta.size]);

    const look = useCallback((slot: WrappedRoomSlot) => {
        if (engine.current.focus === slot) return;
        engine.current.focus = slot;
        setFocus(slot);
    }, []);

    /** Avance la caméra de `delta` ms ; renvoie faux quand elle s'arrête. */
    const advance = useCallback((delta: number): boolean => {
        const state = engine.current;
        const view = state.view;
        if (!view || !state.camera) return false;
        if (state.mode === 'tour') {
            if (!state.loaded) return false;
            state.tourTime += delta;
            const tour = wrappedRoomTourAt(meta, view, state.tourTime, reducedRef.current);
            state.camera = tour.camera;
            look(tour.slot);
            if (tour.done) state.mode = 'still';
            return !tour.done;
        }
        if (state.mode === 'glide') {
            // Ressort amorti : garde l'élan du doigt et revient en douceur dans les bords.
            const seconds = delta / 1000, stiffness = 170, damping = 2 * Math.sqrt(stiffness) * 0.9;
            state.glide.velocity += (-stiffness * (state.camera.x - state.glide.target) - damping * state.glide.velocity) * seconds;
            const x = state.camera.x + state.glide.velocity * seconds;
            state.camera = { ...state.camera, x };
            look(nearestWrappedRoomSlot(meta, x));
            if (Math.abs(x - state.glide.target) > 0.5 || Math.abs(state.glide.velocity) > 8) return true;
            state.camera = clampWrappedRoomCamera({ ...state.camera, x: state.glide.target }, view, meta.size);
            state.mode = 'still';
            return false;
        }
        if (state.mode === 'move' && state.move.from && state.move.to) {
            state.move.time += delta;
            const progress = state.move.duration ? state.move.time / state.move.duration : 1;
            state.camera = clampWrappedRoomCamera(mixWrappedRoomCamera(state.move.from, state.move.to, progress, meta.size[0]), view, meta.size);
            if (progress < 1) return true;
            state.mode = 'still';
        }
        return false;
    }, [look, meta]);

    const wake = useCallback(() => {
        const state = engine.current;
        if (state.frame) return;
        state.last = performance.now();
        const tick = (now: number) => {
            // Plafonné : un onglet en arrière-plan reprend où il en était.
            const delta = clamp(now - state.last, 0, 64);
            state.last = now;
            const running = advance(delta);
            paint();
            state.frame = running ? requestAnimationFrame(tick) : 0;
        };
        state.frame = requestAnimationFrame(tick);
    }, [advance, paint]);

    useEffect(() => () => {
        cancelAnimationFrame(engine.current.frame);
        engine.current.frame = 0;
    }, []);

    useLayoutEffect(() => {
        const viewer = viewerRef.current;
        if (!viewer) return;
        // Taille en flux : les transformations de la scène pendant les raccords n'y entrent pas.
        const measure = () => {
            const view = { width: viewer.clientWidth, height: viewer.clientHeight };
            const state = engine.current;
            if (!view.width || !view.height || (state.view?.width === view.width && state.view.height === view.height)) return;
            state.view = view;
            state.camera = state.camera
                ? clampWrappedRoomCamera(state.camera, view, meta.size)
                : wrappedRoomTourAt(meta, view, state.tourTime, reducedRef.current).camera;
            setImage(current => current ?? (lean ? (asset.small ?? asset.full) : wrappedRoomImage(asset, view.height, window.devicePixelRatio || 1)));
            paint();
            if (state.mode !== 'still' && state.mode !== 'drag') wake();
        };
        const observer = new ResizeObserver(measure);
        observer.observe(viewer);
        measure();
        return () => observer.disconnect();
    }, [asset, lean, meta, paint, wake]);

    useEffect(() => {
        if (!loaded) return undefined;
        // Une fois le fondu de 500 ms terminé, on démonte l'aperçu dessous pour éviter un calque redondant.
        const timer = window.setTimeout(() => setPlaceholderGone(true), 560);
        return () => window.clearTimeout(timer);
    }, [loaded]);

    const ready = () => {
        engine.current.loaded = true;
        setLoaded(true);
        wake();
    };

    const takeControl = () => {
        engine.current.mode = 'drag';
        setTouched(true);
        callbacks.current.onExplore(true);
    };

    const lookAt = (slot: WrappedRoomSlot) => {
        const state = engine.current;
        if (!state.view || !state.camera) return;
        state.move = { from: state.camera, to: wrappedRoomShot(meta, slot, state.view), time: 0, duration: reducedRef.current ? 0 : 750 };
        state.mode = 'move';
        look(slot);
        setTouched(true);
        callbacks.current.onExplore(true);
        wake();
    };

    const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
        const state = engine.current;
        if (!event.isPrimary || event.button !== 0 || !state.camera || drag.current) return;
        const now = performance.now();
        drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, time: now, originX: event.clientX, originCamera: state.camera.x, moved: false, samples: [{ x: event.clientX, time: now }] };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const gesture = drag.current, state = engine.current;
        if (!gesture || gesture.id !== event.pointerId || !state.view || !state.camera) return;
        if (!gesture.moved) {
            const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY;
            if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
            gesture.moved = true;
            gesture.originX = event.clientX;
            gesture.originCamera = state.camera.x;
            takeControl();
        }
        const now = performance.now();
        gesture.samples.push({ x: event.clientX, time: now });
        while (gesture.samples.length > 2 && now - gesture.samples[0].time > 100) gesture.samples.shift();
        const scale = wrappedRoomBaseScale(state.view, meta.size) * state.camera.zoom;
        const bounds = wrappedRoomBounds(state.view, meta.size, state.camera.zoom);
        const span = state.view.width / scale;
        let x = gesture.originCamera - (event.clientX - gesture.originX) / scale;
        if (x < bounds.minX) x = bounds.minX - rubber(bounds.minX - x, span);
        else if (x > bounds.maxX) x = bounds.maxX + rubber(x - bounds.maxX, span);
        state.camera = { ...state.camera, x };
        look(nearestWrappedRoomSlot(meta, x));
        paint();
    };

    const release = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const gesture = drag.current, state = engine.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        drag.current = null;
        // Une touche brève sans glissé ne fait rien : seuls les flèches et les boutons changent de page.
        if (!gesture.moved) return;
        callbacks.current.onExplore(false);
        if (!state.view || !state.camera) return;
        const now = performance.now();
        const first = gesture.samples[0], last = gesture.samples[gesture.samples.length - 1];
        const speed = !cancelled && last.time > first.time && now - last.time < 80 ? (last.x - first.x) / (last.time - first.time) : 0;
        const scale = wrappedRoomBaseScale(state.view, meta.size) * state.camera.zoom;
        const velocity = reducedRef.current ? 0 : -speed * 1000 / scale;
        const bounds = wrappedRoomBounds(state.view, meta.size, state.camera.zoom);
        state.glide = { target: clamp(state.camera.x + velocity * 0.3, bounds.minX, bounds.maxX), velocity };
        state.mode = 'glide';
        wake();
    };

    const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        lookAt(neighbourWrappedRoomSlot(engine.current.focus, event.key === 'ArrowLeft' ? -1 : 1));
    };

    const leave = (event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) callbacks.current.onExplore(false);
    };

    const duration = (minutes: number) => formatWrappedDuration(minutes, i18n.language);
    const ranks = items.map((item, index) => ({ item, rank: index + 1, slot: wrappedRoomSlot(index + 1) }));
    const focused = ranks.find(entry => entry.slot === focus) ?? ranks[0];
    const roomName = t(`wrappedRoom.rooms.${meta.room}`);
    const [width, height] = meta.size;
    const palette = wrappedThemePalette(theme ?? meta.theme);

    return <section className="absolute inset-0 lg:relative lg:inset-auto lg:mx-auto lg:grid lg:w-full lg:max-w-[1160px] lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-center lg:gap-12"
        style={{ '--wrapped-accent': palette.light } as CSSProperties} onBlur={leave}>
        <WrappedReveal delay={0.3} className="pointer-events-none absolute inset-x-0 top-0 z-10 space-y-2 bg-gradient-to-b from-black/75 via-black/35 to-transparent px-5 pb-16 pt-[calc(var(--wrapped-chrome-top)+0.5rem)] sm:px-7 lg:pointer-events-auto lg:static lg:space-y-4 lg:bg-none lg:p-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--wrapped-accent)]">{t('wrappedRoom.kicker')}</p>
            <h2 className="wrapped-heading text-balance font-['Archivo_Black'] text-[1.7rem] leading-[1.06] tracking-[-0.035em] [overflow-wrap:anywhere] lg:text-5xl">{roomName}</h2>
            <p className="hidden max-w-md text-pretty text-base leading-relaxed text-white/65 lg:block">{t('wrappedRoom.caption')}</p>
            <ol className="sr-only lg:hidden">{ranks.map(({ item, rank }) => <li key={wrappedMediaKey(item)}>{t('wrappedRoom.rank', { rank })} : {item.title}, {duration(item.minutes)}</li>)}</ol>
            <ol className="hidden pt-2 lg:block" aria-label={t('wrappedRoom.list')} data-wrapped-interactive>
                {ranks.map(({ item, rank, slot }) => <li key={wrappedMediaKey(item)}>
                    <button type="button" aria-current={focus === slot ? 'true' : undefined} onClick={() => lookAt(slot)}
                        className={`flex min-h-11 w-full items-center gap-4 rounded-xl px-3 py-2 text-left transition-colors duration-200 hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${focus === slot ? 'bg-white/[0.08]' : ''}`}>
                        <span className={`w-6 shrink-0 font-['Archivo_Black'] text-lg transition-colors duration-200 ${focus === slot ? 'text-[var(--wrapped-accent)]' : 'text-white/40'}`}>{rank}</span>
                        <span className="min-w-0 flex-1 truncate font-semibold">{item.title}</span>
                        <span className="shrink-0 text-xs tabular-nums text-white/60">{duration(item.minutes)}</span>
                    </button>
                </li>)}
            </ol>
        </WrappedReveal>
        <div ref={viewerRef} tabIndex={0} role="group" aria-label={t('wrappedRoom.viewer', { room: roomName })} data-wrapped-interactive data-wrapped-room={meta.room}
            onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event => release(event, false)} onPointerCancel={event => release(event, true)} onKeyDown={keyDown}
            className="absolute inset-0 cursor-grab touch-pan-y select-none overflow-hidden bg-[#050506] outline-none [-webkit-touch-callout:none] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white active:cursor-grabbing lg:relative lg:inset-auto lg:h-[min(70dvh,680px)] lg:w-full lg:rounded-[28px] lg:shadow-[0_30px_80px_rgba(0,0,0,0.45)]">
            <div ref={stageRef} className="absolute left-0 top-0 origin-top-left" style={{ width, height }}>
                {meta.placeholder && !placeholderGone && <img src={meta.placeholder} alt="" aria-hidden="true" draggable={false} className="absolute inset-0 h-full w-full" />}
                <div className={`absolute inset-0 [isolation:isolate] transition-opacity duration-500 ${loaded ? 'opacity-100' : 'opacity-0'}`}>
                    {image && <img src={image} alt="" aria-hidden="true" draggable={false} decoding="async" onLoad={ready}
                        onError={() => (asset.small && image !== asset.small ? setImage(asset.small) : ready())} className="absolute inset-0 h-full w-full" />}
                    {loaded && WRAPPED_ROOM_SLOTS.map((slot, index) => {
                        const quad = meta.frames[slot];
                        const entry = ranks[index];
                        if (!quad) return null;
                        const screen = slot === 'screen';
                        const aspect = meta.aspect?.[slot] ?? (screen ? 16 / 9 : 2 / 3);
                        // Les bords horizontaux du panorama se courbent : l'image déborde un peu sur le cadre sombre.
                        const grow = [0.8, (meta.bulge?.[slot] ?? 0) + (screen ? 1.5 : 0.8)] as const;
                        const plate = meta.frames[`plate${index + 1}`];
                        return <Fragment key={slot}>
                            <RoomFrame quad={quad} aspect={aspect} height={screen ? 480 : 450} grow={grow}>
                                {entry ? <RoomImage title={entry.item.title} large={screen} candidates={screen
                                    ? [{ src: wrappedImageUrl(entry.item.backdrop_path, 'w1280'), fit: 'cover' }, { src: wrappedImageUrl(entry.item.poster_path), fit: 'contain' }]
                                    : [{ src: wrappedImageUrl(entry.item.poster_path), fit: 'cover' }]} /> : <div className="h-full w-full bg-[#151319]" />}
                            </RoomFrame>
                            {plate && entry && !screen && <RoomFrame quad={plate} aspect={meta.aspect?.[`plate${index + 1}`] ?? 4.8} height={100} grow={[0, 0]}>
                                <span className="flex h-full w-full items-center justify-center font-['Archivo_Black'] text-[62px] leading-none text-[rgba(52,34,18,0.92)]">{t('wrappedRoom.rank', { rank: index + 1 })}</span>
                            </RoomFrame>}
                        </Fragment>;
                    })}
                </div>
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 px-5 pb-[calc(var(--wrapped-chrome-bottom)+0.75rem)] pt-5 sm:px-7 lg:p-7">
                <div className="grid min-w-0 flex-1" aria-hidden="true">
                    <AnimatePresence initial={false}>
                        <motion.div {...WRAPPED_FRAME_ANIMATION} key={focused.slot} className="min-w-0 space-y-1 [grid-area:1/1]"
                            initial={reduced ? { opacity: 0 } : { opacity: 0, transform: 'translateY(10px)' }}
                            animate={{ opacity: 1, transform: 'translateY(0px)' }}
                            exit={reduced ? { opacity: 0 } : { opacity: 0, transform: 'translateY(-6px)' }}
                            transition={{ duration: reduced ? 0.16 : 0.3, ease: [...WRAPPED_EASE_OUT] }}>
                            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--wrapped-accent)]">{t('wrappedRoom.rank', { rank: focused.rank })} · {t(focused.slot === 'screen' ? 'wrappedRoom.onScreen' : 'wrappedRoom.onWall')}</p>
                            <p className="line-clamp-2 font-['Archivo_Black'] text-2xl leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{focused.item.title}</p>
                            <p className="text-sm tabular-nums text-white/70">{duration(focused.item.minutes)}</p>
                        </motion.div>
                    </AnimatePresence>
                </div>
                <AnimatePresence>
                    {!touched && <motion.p {...WRAPPED_FRAME_ANIMATION} key="hint" className="flex shrink-0 items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-[11px] font-semibold text-white/80"
                        initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: reduced ? 0 : 1.4, duration: 0.4 } }} exit={{ opacity: 0, transition: { duration: 0.18 } }}>
                        <MoveHorizontal aria-hidden="true" className="h-3.5 w-3.5 text-white opacity-80" />{t('wrappedRoom.hint')}
                    </motion.p>}
                </AnimatePresence>
            </div>
        </div>
    </section>;
}
