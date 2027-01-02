import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cinemaRoomAsset } from '@/components/player/cinemaRoomAssets';
import type { CinemaRoom3d } from '@/components/player/cinemaRoom3d';
import {
    CINEMA_VIDEO_HEIGHT, PLAYER_CINEMA_SPOTS_STORAGE_KEY, cinemaStoredEye, cinemaVideoWidth, parseCinemaSpots, type CinemaVec3,
    type PlayerCinemaRoom,
} from '@/utils/playerCinemaRoom';

/** Variable CSS, posée sur la vidéo, qui porte sa place sur l'écran de la salle. */
const SCREEN_VARIABLE = '--cinema-screen';
/** En deçà de ce déplacement (px), un appui est un clic, pas un regard qui tourne. */
const DRAG_START = 6;
/** Degrés de regard par appui sur une flèche, convertis en pixels de glissement. */
const KEY_LOOK = 60;
/** Au-delà de tant de contextes WebGL perdus, on n'insiste plus : la vidéo reste à sa place normale. */
const MAX_REBUILDS = 2;

function storedSpots() {
    try {
        return parseCinemaSpots(window.localStorage.getItem(PLAYER_CINEMA_SPOTS_STORAGE_KEY));
    } catch {
        return {};
    }
}

/** Le lecteur écoute les clics, les doubles clics et les touchers sur tout son cadre : le choix de place les garde pour lui. */
const keepForPicker = (event: SyntheticEvent) => event.stopPropagation();

/**
 * Mode « salle 3D » du lecteur : la vidéo passe sur l'écran d'une salle du
 * Wrapped en vraie 3D. On peut regarder autour de soi et choisir sa place.
 *
 * - `backdrop` va derrière la vidéo, `overlay` (la salle) juste après elle,
 *   dans le même conteneur ;
 * - `picker` (le choix de la place) va au-dessus de tout le lecteur ;
 * - `videoStyle` se fusionne dans le style de la vidéo.
 *
 * `active` vaut faux tant que la salle n'est pas chargée, ou si l'appareil ne
 * sait pas la dessiner : la vidéo reste alors à sa place normale.
 */
export function usePlayerCinemaRoom(room: PlayerCinemaRoom, videoRef: { readonly current: HTMLVideoElement | null }, playing: boolean): {
    active: boolean;
    backdrop: ReactNode;
    overlay: ReactNode;
    picker: ReactNode;
    videoStyle: CSSProperties | undefined;
    openSeatPicker: () => void;
} {
    const { t } = useTranslation();
    const asset = useMemo(() => (room === 'off' ? null : cinemaRoomAsset(room)), [room]);
    /** Où la salle pose sa toile. Chaque salle en crée une neuve : une toile coupée ne redonne pas de contexte WebGL. */
    const [host, setHost] = useState<HTMLDivElement | null>(null);
    /** Change quand le contexte WebGL est perdu : la salle est alors recréée. */
    const [rebuild, setRebuild] = useState(0);
    const losses = useRef(0);
    /** Salle chargée et affichée (son nom) : la vidéo ne passe sur l'écran qu'à ce moment. */
    const [ready, setReady] = useState<string | null>(null);
    const [picking, setPicking] = useState(false);
    /** Ce que vaut l'endroit sous le pointeur : `null` tant qu'on ne vise rien. */
    const [aimed, setAimed] = useState<'ok' | 'no' | null>(null);
    const hall = useRef<CinemaRoom3d | null>(null);
    const eye = useRef<CinemaVec3 | null>(null);
    const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);

    useEffect(() => {
        if (!asset || !host || losses.current > MAX_REBUILDS) return;
        const video = videoRef.current;
        if (!video) return;
        const { meta } = asset;
        let cancelled = false;
        let created: CinemaRoom3d | null = null;
        let observer: ResizeObserver | null = null;
        eye.current = cinemaStoredEye(meta, storedSpots()[meta.room]);
        import('@/components/player/cinemaRoom3d')
            .then(({ createCinemaRoom }) => createCinemaRoom({
                host,
                video,
                meta,
                model: asset.model,
                atlas: asset.atlas,
                eye: eye.current ?? meta.eye,
                onScreen: transform => video.style.setProperty(SCREEN_VARIABLE, transform),
                onLost: () => {
                    if (cancelled) return;
                    losses.current += 1;
                    setRebuild(count => count + 1);
                },
            }))
            .then(next => {
                if (cancelled) { next.dispose(); return; }
                created = next;
                hall.current = next;
                const measure = () => next.resize(host.clientWidth, host.clientHeight);
                observer = new ResizeObserver(measure);
                observer.observe(host);
                measure();
                setReady(meta.room);
            })
            .catch(() => {
                // Pas de WebGL, ou fichiers introuvables : la vidéo reste à sa place normale.
            });
        return () => {
            cancelled = true;
            observer?.disconnect();
            created?.dispose();
            hall.current = null;
            video.style.removeProperty(SCREEN_VARIABLE);
            setReady(null);
            setPicking(false);
            setAimed(null);
        };
    }, [asset, host, videoRef, rebuild]);

    const shown = Boolean(asset && ready === asset.meta.room);

    // Comme au ciné : la salle s'éteint pendant le film, se rallume à la pause et quand on choisit sa place.
    useEffect(() => {
        if (shown) hall.current?.lights(picking ? 'house' : playing ? 'film' : 'pause');
    }, [shown, picking, playing]);

    const openSeatPicker = useCallback(() => {
        if (!hall.current) return;
        hall.current.explore();
        setAimed(null);
        setPicking(true);
    }, []);

    const closePicker = useCallback((chosen: CinemaVec3 | null) => {
        const meta = asset?.meta;
        if (!meta || !hall.current) return;
        if (chosen) {
            eye.current = chosen;
            try {
                const spots = { ...storedSpots(), [meta.room]: chosen.map(value => Number(value.toFixed(3))) };
                window.localStorage.setItem(PLAYER_CINEMA_SPOTS_STORAGE_KEY, JSON.stringify(spots));
            } catch { /* stockage refusé : la place vaut pour cette séance */ }
        }
        hall.current.clearAim();
        hall.current.watch(eye.current ?? meta.eye);
        drag.current = null;
        setAimed(null);
        setPicking(false);
    }, [asset]);

    const focusPicker = useCallback((node: HTMLDivElement | null) => node?.focus({ preventScroll: true }), []);

    const aimAt = (event: PointerEvent): CinemaVec3 | null => {
        if (!host || !hall.current) return null;
        const box = host.getBoundingClientRect();
        const spot = hall.current.aim(event.clientX - box.left, event.clientY - box.top);
        setAimed(spot ? 'ok' : 'no');
        return spot;
    };

    const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    };
    const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const held = drag.current;
        if (held && held.id === event.pointerId) {
            const dx = event.clientX - held.x, dy = event.clientY - held.y;
            if (!held.moved && Math.hypot(dx, dy) < DRAG_START) return;
            if (!held.moved) { hall.current?.clearAim(); setAimed(null); }
            held.moved = true;
            held.x = event.clientX;
            held.y = event.clientY;
            hall.current?.look(dx, dy);
        } else if (event.pointerType === 'mouse' && event.target === event.currentTarget) {
            aimAt(event);
        }
    };
    const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
        const held = drag.current;
        if (!held || held.id !== event.pointerId) return;
        drag.current = null;
        if (held.moved) return;
        const spot = aimAt(event);
        if (spot) closePicker(spot);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const turns: Record<string, [number, number]> = { ArrowLeft: [KEY_LOOK, 0], ArrowRight: [-KEY_LOOK, 0], ArrowUp: [0, KEY_LOOK], ArrowDown: [0, -KEY_LOOK] };
        const turn = turns[event.key];
        if (turn) hall.current?.look(turn[0], turn[1]);
        else if (event.key === 'Escape') closePicker(null);
        else if (event.key !== ' ') return;
        // Le lecteur écoute ces touches sur le document (avance, pause, plein écran).
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
    };

    if (!asset) return { active: false, backdrop: null, overlay: null, picker: null, videoStyle: undefined, openSeatPicker };

    const backdrop = <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black" />;
    const overlay = <div ref={setHost} aria-hidden="true"
        className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${shown ? 'opacity-100' : 'opacity-0'}`} />;

    const picker = shown && picking ? <div
        role="dialog"
        aria-label={t('watch.cinemaRoom.pickTitle')}
        tabIndex={-1}
        ref={focusPicker}
        className="absolute inset-0 z-[12500] cursor-grab touch-none select-none outline-none active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; }}
        onPointerLeave={() => { if (!drag.current) { hall.current?.clearAim(); setAimed(null); } }}
        onClick={keepForPicker}
        onDoubleClick={keepForPicker}
        onTouchStart={keepForPicker}
        onTouchMove={keepForPicker}
        onTouchEnd={keepForPicker}
        onKeyDown={onKeyDown}
    >
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/80 to-transparent px-5 pb-12 pt-4 sm:px-8 sm:pt-6">
            <div>
                <h2 className="text-xl font-semibold text-white sm:text-2xl">{t('watch.cinemaRoom.pickTitle')}</h2>
                <p className="mt-1 max-w-[52ch] text-sm text-white/70">{t('watch.cinemaRoom.pickHint')}</p>
            </div>
            <div className="pointer-events-auto flex shrink-0 flex-wrap justify-end gap-2">
                <button
                    type="button"
                    onClick={event => { event.stopPropagation(); closePicker(asset.meta.eye); }}
                    className="min-h-11 rounded-[14px] bg-white/10 px-4 text-sm font-medium text-white backdrop-blur transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                >
                    {t('watch.cinemaRoom.resetSeat')}
                </button>
                <button
                    type="button"
                    onClick={event => { event.stopPropagation(); closePicker(null); }}
                    className="min-h-11 rounded-[14px] bg-red-600 px-4 text-sm font-medium text-white transition-colors hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                    {t('watch.cinemaRoom.keepSeat')}
                </button>
            </div>
        </div>
        {aimed && <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/80 to-transparent px-5 pb-6 pt-12">
            <p aria-live="polite" className="rounded-full bg-black/70 px-5 py-2.5 text-sm text-white backdrop-blur">
                <span className={`mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle ${aimed === 'ok' ? 'bg-white' : 'bg-[#ff5a5a]'}`} />
                {t(aimed === 'ok' ? 'watch.cinemaRoom.aimOk' : 'watch.cinemaRoom.aimNo')}
            </p>
        </div>}
    </div> : null;

    if (!shown) return { active: false, backdrop, overlay, picker: null, videoStyle: undefined, openSeatPicker };
    return {
        active: true,
        backdrop,
        overlay,
        picker,
        openSeatPicker,
        videoStyle: {
            position: 'absolute',
            left: 0,
            top: 0,
            width: cinemaVideoWidth(asset.meta),
            height: CINEMA_VIDEO_HEIGHT,
            maxWidth: 'none',
            transformOrigin: '0 0',
            transform: `var(${SCREEN_VARIABLE})`,
            objectFit: 'contain',
            background: '#000',
        },
    };
}
