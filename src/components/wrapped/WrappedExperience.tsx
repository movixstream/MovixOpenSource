import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { AnimatePresence, LayoutGroup, motion, useMotionValue, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Share2, Volume2, VolumeX, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import { DEFAULT_PUBLIC_DOMAIN } from '@/i18n/currentDomain';
import { buildWrappedShareData, getWrappedScenes, wrappedImageUrl, wrappedTopPercent } from '@/utils/wrappedPresentation';
import WrappedDetails from './WrappedDetails';
import WrappedSceneViewport from './WrappedSceneViewport';
import WrappedScenes from './WrappedScenes';
import WrappedShare, { type WrappedShareView } from './WrappedShare';
import WrappedPageShare from './WrappedPageShare';
import WrappedPosterFlights from './WrappedPosterFlights';
import WrappedRibbons from './WrappedRibbons';
import { WRAPPED_EASE_OUT, WRAPPED_FRAME_ANIMATION, wrappedLeanScreen, wrappedTransition, wrappedTransitionDuration } from '@/utils/wrappedMotion';
import { WRAPPED_ROOM_SCENE_MS } from '@/utils/wrappedRoom';
import { WRAPPED_INTRO_HOLD_MS } from '@/utils/wrappedIntro';
import { WRAPPED_STAGE_SCENES, wrappedStageVars } from '@/utils/wrappedStage';
import { WRAPPED_TIME_SCENE_MS, wrappedBeatAt, wrappedSceneBeats } from '@/utils/wrappedTime';
import { WRAPPED_FILM_PORTRAIT, wrappedFilmPreload } from '@/utils/wrappedFilmStrip';
import { WRAPPED_CURTAINS_TALL } from '@/utils/wrappedCurtains';
import { WRAPPED_REVIEW_TALL, wrappedReviewImages } from '@/utils/wrappedReview';
import { WRAPPED_RUN_STAGES, wrappedRunKind } from '@/utils/wrappedRun';
import { wrappedPageFacts } from '@/utils/wrappedPageShare';
import type { WrappedPageCard } from '@/utils/wrappedPageCard';
import { wrappedRoomAsset, wrappedRoomImage, wrappedShareRoom } from './wrappedRoomAssets';
import { WRAPPED_HALL_MAX_WIDTH, wrappedHallAsset } from './wrappedHallAssets';
import { wrappedVideoclubImages } from './wrappedVideoclubAssets';
import { wrappedCurtainsAsset, wrappedCurtainsImages } from './wrappedCurtainsAssets';
import { wrappedFacadeImages } from './wrappedFacadeAssets';
import { clearWrappedStatuetteCache, wrappedStatuetteAsset, wrappedStatuetteDecoded, wrappedStatuetteLiveAsset, wrappedStatuetteLiveWanted, wrappedStatuetteLiveWarm } from './wrappedStatuetteAssets';
import { wrappedRunImages, wrappedRunScreen } from './wrappedRunAssets';
import { WrappedSoundContext } from './wrappedSoundContext';
import { useWrappedSoundEngine } from './useWrappedSoundEngine';
import { useWrappedFilm } from './useWrappedFilm';
import { wrappedShareBlob } from '@/utils/wrappedShareCards';
import type { WrappedScene, WrappedShareCache, WrappedShareFormat, WrappedThemeId } from '@/types/wrapped';
import '@fontsource/archivo-black/latin-400.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import './wrapped.css';

/** Fin de page : on attend le prochain début de mesure s'il arrive avant ce délai, sinon le prochain temps. */
const BAR_WAIT_MAX = 2.2;

const NO_IMAGES: readonly string[] = [];

/**
 * Demande des images d'avance, pour qu'une page n'arrive pas sur un décor vide.
 * La demande est abandonnée quand la liste change ou que le récit se ferme.
 */
function usePreloadedImages(sources: readonly string[]) {
    const key = sources.join('\n');
    useEffect(() => {
        if (!key) return;
        const images = key.split('\n').map(src => {
            const image = new Image();
            image.decoding = 'async';
            image.src = src;
            return image;
        });
        return () => images.forEach(image => image.removeAttribute('src'));
    }, [key]);
}

export default function WrappedExperience({ data, onClose, profileName = null }: {
    data: WrappedData;
    onClose: () => void;
    /** Pseudo montré sur les images partagées ; sans pseudo, elles n'en portent aucun. */
    profileName?: string | null;
}) {
    const { t, i18n } = useTranslation();
    const reducedMotion = useReducedMotion();
    const mainRef = useRef<HTMLElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const shareButtonRef = useRef<HTMLButtonElement | null>(null);
    const footerRef = useRef<HTMLElement | null>(null);
    const scenes = useMemo(() => getWrappedScenes(data), [data]);
    const [index, setIndex] = useState(0);
    const [direction, setDirection] = useState(1);
    const [picked, setPicked] = useState<string | null>(null);
    const [transitioning, setTransitioning] = useState(false);
    // Téléphone : les pages se suivent au lieu de se croiser (mémoire graphique). Décidé une fois par visite.
    const [lean] = useState(() => wrappedLeanScreen({ coarse: window.matchMedia('(pointer: coarse)').matches, width: window.innerWidth, height: window.innerHeight }));
    const [navigation, setNavigation] = useState({ id: 0, from: 'intro', to: 'intro', direction: 1 });
    const currentIndex = useRef(0);
    const requestedIndex = useRef(0);
    const busy = useRef(false);
    const layoutId = useId();
    const [playing, setPlaying] = useState(false);
    const [holding, setHolding] = useState(false);
    const [details, setDetails] = useState(false);
    const [exploring, setExploring] = useState(false);
    const [overflowing, setOverflowing] = useState(false);
    const [moreBelow, setMoreBelow] = useState(false);
    const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
    const [sharing, setSharing] = useState<{ card: WrappedPageCard; slug: string } | null>(null);
    // L'ouverture lancée par « Commencer » s'est éclairée : elle passe seule à la suite, comme les autres pages.
    const [introLit, setIntroLit] = useState(false);
    // Temps fort de la page affichée : « Ton temps » en a deux, le panneau puis la salle.
    const [beat, setBeat] = useState(0);
    const beatRef = useRef(0);
    const elapsed = useRef(0);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const progress = useMotionValue(0);
    const scene = scenes[index] || scenes[0];
    const activeScene = useRef(scene);
    activeScene.current = scene;
    const beats = useMemo(() => wrappedSceneBeats(scene, data), [scene, data]);
    const duration = scene === 'intro' ? WRAPPED_INTRO_HOLD_MS : scene === 'room' ? WRAPPED_ROOM_SCENE_MS : scene === 'race' ? 17000 : beats.length > 1 ? WRAPPED_TIME_SCENE_MS : ['top-five', 'timeline', 'time', 'genres', 'rhythm', 'eras', 'community', 'persona'].includes(scene) ? 10000 : 7000;
    const pageTiming = useRef({ beats, duration });
    pageTiming.current = { beats, duration };
    const automatic = playing && visible && !holding && !details && !exploring && !overflowing && !transitioning && !sharing && !['quiz', 'closing'].includes(scene)
        // L'ouverture n'avance seule qu'après « Commencer » à l'arrivée ; revenue en arrière, elle attend.
        && (scene !== 'intro' || (introLit && navigation.id === 0));
    // La fin montre les images ; le film ne joue que si on le demande (« Mon film »).
    const [closingView, setClosingView] = useState<WrappedShareView>('cards');
    const pageTransition = wrappedTransition(navigation.from, navigation.to, navigation.direction);
    // Vers le film, la lumière baisse comme au cinéma ; l'impression reste le raccord de l'affiche.
    const transitionKind = pageTransition === 'print' && closingView === 'film' ? 'dim' : pageTransition;
    const profileShareData = useMemo(() => buildWrappedShareData(data, i18n.language, t, DEFAULT_PUBLIC_DOMAIN), [data, i18n.language, t]);
    // L'ambiance vient du profil ; un choix explicite la remplace pour le film, les images, les couleurs et la musique.
    const [themeChoice, setThemeChoice] = useState<WrappedThemeId | null>(null);
    const autoTheme = profileShareData.theme || 'electric';
    // Hors du mémo : choisir la pastille de l'ambiance déjà active ne change rien, et ne redessine donc aucune image.
    const roomTheme = themeChoice || autoTheme;
    // La salle de l'image « Ta salle » suit l'ambiance, comme la page de la salle.
    const shareData = useMemo(() => ({ ...profileShareData, theme: roomTheme, room: wrappedShareRoom(roomTheme, t) }), [profileShareData, roomTheme, t]);
    // Images et format de la fin vivent ici : revenir de « Tous mes chiffres » les retrouve tels quels.
    const shareCache = useMemo<WrappedShareCache>(() => ({ data: shareData, blobs: new Map() }), [shareData]);
    const [shareFormat, setShareFormat] = useState<WrappedShareFormat>('poster');
    // L'affiche de fin s'imprime une fois par arrivée sur sa page, à sa première venue.
    const [printedNavigation, setPrintedNavigation] = useState(-1);
    // Le film de fin se lance seul tant qu'il n'est pas allé au bout : revenir sur sa page
    // après l'avoir vu ne le relance pas, ni la musique, qu'il remet à son début.
    const [filmedNavigation, setFilmedNavigation] = useState(-1);
    const stageScene = details ? undefined : scene;
    const stageColors = useMemo(() => wrappedStageVars(roomTheme, stageScene), [roomTheme, stageScene]);
    const sound = useWrappedSoundEngine(roomTheme, visible);
    const soundRef = useRef(sound);
    soundRef.current = sound;
    const iconButton = 'pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-30';

    useEffect(() => {
        const main = mainRef.current;
        if (!main) return;
        const previousFocus = document.activeElement as HTMLElement | null;
        const outside: [HTMLElement, boolean][] = [];
        for (let element: HTMLElement | null = main; element?.parentElement && element !== document.body; element = element.parentElement) {
            for (const sibling of element.parentElement.children) {
                if (sibling !== element && sibling instanceof HTMLElement && !['SCRIPT', 'STYLE'].includes(sibling.tagName)) {
                    outside.push([sibling, sibling.inert]);
                    sibling.inert = true;
                }
            }
        }
        const overflow = document.documentElement.style.overflow;
        document.documentElement.style.overflow = 'hidden';
        main.focus({ preventScroll: true });
        const containFocus = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') return;
            const focusable = [...main.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), summary, [tabindex="0"]')]
                .filter(element => !element.closest('[inert]') && element.getClientRects().length > 0);
            const first = focusable[0], last = focusable[focusable.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === main)) {
                event.preventDefault(); last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault(); first?.focus();
            }
        };
        main.addEventListener('keydown', containFocus);
        return () => {
            main.removeEventListener('keydown', containFocus);
            outside.forEach(([element, inert]) => { element.inert = inert; });
            document.documentElement.style.overflow = overflow;
            if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
        };
    }, []);

    // Sur l'ouverture, la barre du bas s'en va : le focus qui y était (« Revoir », « Précédent »)
    // revient au récit au lieu de tomber hors de la page.
    useEffect(() => {
        if (scene === 'intro' && !details && footerRef.current?.contains(document.activeElement)) mainRef.current?.focus({ preventScroll: true });
    }, [scene, details]);

    // La feuille de partage ouverte, le récit derrière ne reçoit ni clic ni focus.
    useEffect(() => {
        if (stageRef.current) stageRef.current.inert = Boolean(sharing);
    }, [sharing]);

    const startTransition = useCallback((next: number) => {
        const previous = currentIndex.current;
        if (previous === next) return;
        const way = next > previous ? 1 : -1;
        busy.current = true;
        setTransitioning(true);
        setDirection(way);
        setNavigation(current => ({ id: current.id + 1, from: scenes[previous], to: scenes[next], direction: way }));
        // Revenu à l'ouverture : l'année se revoit en entier, son film aussi.
        if (scenes[next] === 'intro') setFilmedNavigation(-1);
        // Arrivé au bout du récit, on tombe d'abord sur tous ses chiffres ; « Retour au récap » mène à la fin.
        if (scenes[next] === 'closing' && way > 0) setDetails(true);
        currentIndex.current = next;
        // La page arrive avec son temps fort dès son premier rendu : le premier en avant, le
        // dernier en arrière (on retrouve la page là où on l'avait quittée).
        beatRef.current = way < 0 ? wrappedSceneBeats(scenes[next], data).length - 1 : 0;
        setBeat(beatRef.current);
        setIndex(next);
    }, [scenes, data]);

    const requestIndex = useCallback((next: number) => {
        requestedIndex.current = Math.max(0, Math.min(scenes.length - 1, next));
        if (!busy.current) startTransition(requestedIndex.current);
    }, [scenes.length, startTransition]);

    const move = useCallback((step: number) => {
        // Une page à plusieurs temps les passe d'abord un à un. Pendant un raccord, les
        // flèches restent aux pages : on peut toujours en sauter plusieurs d'affilée.
        const { beats: starts, duration: length } = pageTiming.current;
        const next = beatRef.current + step;
        if (!busy.current && requestedIndex.current === currentIndex.current && next >= 0 && next < starts.length) {
            beatRef.current = next;
            setBeat(next);
            elapsed.current = starts[next] * length;
            progress.set(starts[next]);
            return;
        }
        requestIndex(requestedIndex.current + step);
    }, [progress, requestIndex]);

    useEffect(() => {
        if (!navigation.id) return;
        const timer = setTimeout(() => {
            busy.current = false;
            setTransitioning(false);
            if (requestedIndex.current !== currentIndex.current) startTransition(requestedIndex.current);
        }, wrappedTransitionDuration(transitionKind, Boolean(reducedMotion), lean) * 1000 + 30);
        return () => clearTimeout(timer);
    }, [navigation.id, transitionKind, reducedMotion, lean, startTransition]);

    useEffect(() => {
        currentIndex.current = 0;
        requestedIndex.current = 0;
        busy.current = false;
        beatRef.current = 0;
        setIndex(0); setBeat(0); setPicked(null); setPlaying(false); setDetails(false); setTransitioning(false); setThemeChoice(null); setSharing(null); setShareFormat('poster'); setIntroLit(false);
        setNavigation({ id: 0, from: 'intro', to: 'intro', direction: 1 });
        setPrintedNavigation(-1);
        setFilmedNavigation(-1);
        setClosingView('cards');
    }, [data]);

    useEffect(() => {
        const changed = () => setVisible(document.visibilityState !== 'hidden');
        document.addEventListener('visibilitychange', changed);
        return () => document.removeEventListener('visibilitychange', changed);
    }, []);

    // Avant les effets des pages : une page qui revient pendant le raccord (même instance) redit
    // ensuite son état au récit, sans que cette remise à zéro ne l'efface.
    useLayoutEffect(() => {
        // La page part du début de son temps fort d'arrivée, choisi au changement de page.
        const { beats: starts, duration: length } = pageTiming.current;
        const first = Math.min(beatRef.current, starts.length - 1);
        beatRef.current = first;
        setBeat(first);
        elapsed.current = starts[first] * length;
        progress.set(starts[first]);
        setHolding(false);
        scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    }, [scene, progress, details]);

    const attachViewport = useCallback((viewport: HTMLDivElement) => {
        scrollRef.current = viewport;
        setExploring(false);
    }, []);
    const measureViewport = useCallback((viewport: HTMLDivElement, contentHeight: number) => {
        if (scrollRef.current !== viewport) return;
        setOverflowing(contentHeight > viewport.clientHeight + 8);
        setMoreBelow(contentHeight - viewport.clientHeight - viewport.scrollTop > 8);
    }, []);
    const reportExploration = useCallback((key: string, active: boolean) => {
        if (activeScene.current === key) setExploring(active);
    }, []);

    useEffect(() => {
        if (overflowing) setPlaying(false);
    }, [overflowing]);

    useEffect(() => {
        if (!automatic) return;
        // Relancée à chaque temps fort : revenir au panneau pendant l'attente de fin de page
        // annule le saut prévu vers la page suivante, et la lecture repart.
        let frame = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let last = performance.now();
        const tick = (now: number) => {
            elapsed.current += now - last;
            last = now;
            progress.set(Math.min(1, elapsed.current / duration));
            const reached = wrappedBeatAt(pageTiming.current.beats, elapsed.current / duration);
            if (reached > beatRef.current) {
                beatRef.current = reached;
                setBeat(reached);
            }
            if (elapsed.current < duration) {
                frame = requestAnimationFrame(tick);
                return;
            }
            // Avec la musique, la page change sur un début de mesure ; sans elle, tout de suite.
            const bar = soundRef.current.beatDelay(0, { bar: true });
            const wait = bar <= BAR_WAIT_MAX ? bar : soundRef.current.beatDelay(0);
            if (wait < 0.03) move(1);
            else timer = setTimeout(() => move(1), wait * 1000);
        };
        frame = requestAnimationFrame(tick);
        return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
    }, [automatic, beat, duration, move, progress, scene]);

    useEffect(() => {
        if (reducedMotion) setPlaying(false);
    }, [reducedMotion]);

    useEffect(() => {
        // Les métadonnées restent attachées à leur entrée, sans Map partagée entre médias.
        // Sur l'ouverture, seules les affiches du top 5 partent d'avance ; les décors lourds arrivent une page avant leur scène.
        const images = data.topContent.slice(0, 5).map(item => wrappedImageUrl(item.poster_path));
        const preload = images.filter((src): src is string => Boolean(src)).map(src => {
            const image = new Image();
            image.decoding = 'async';
            image.src = src;
            return image;
        });
        return () => preload.forEach(image => image.removeAttribute('src'));
    }, [data]);

    // Les décors partent une page avant la leur, et restent demandés pendant leur page, afin d'éviter
    // de garder plusieurs décors haute définition décodés ensemble en mémoire sur téléphone.
    const soon = (page: WrappedScene) => scene === page || scenes[index + 1] === page;
    // La pellicule des époques montre une image par période : la première de chacune part une page avant.
    const erasSoon = soon('eras');
    usePreloadedImages(useMemo(() => erasSoon ? wrappedFilmPreload(data, window.matchMedia(WRAPPED_FILM_PORTRAIT).matches) : NO_IMAGES, [erasSoon, data]));
    // Le panorama de la salle 3D et le backdrop du n°1 : demandés une page avant la salle.
    const roomSoon = soon('room');
    const roomImages = useMemo(() => {
        if (!roomSoon) return NO_IMAGES;
        const room = wrappedRoomAsset(roomTheme);
        const viewHeight = window.innerWidth >= 1024 ? Math.min(680, window.innerHeight * 0.7) : window.innerHeight * 0.82;
        const panorama = room ? (lean ? (room.small ?? room.full) : wrappedRoomImage(room, viewHeight, window.devicePixelRatio || 1)) : null;
        const backdrop = wrappedImageUrl(data.topContent[0]?.backdrop_path, 'w1280');
        return [panorama, backdrop].filter((src): src is string => Boolean(src));
    }, [roomSoon, roomTheme, data, lean]);
    usePreloadedImages(roomImages);
    // La salle du classement : elle arrive au second temps de « Ton temps ».
    const timeSoon = soon('time');
    const hallImages = useMemo(() => {
        if (!timeSoon || wrappedTopPercent(data.stats.percentile) === null) return NO_IMAGES;
        const hall = wrappedHallAsset(Math.min(window.innerWidth, WRAPPED_HALL_MAX_WIDTH), window.devicePixelRatio || 1);
        return hall ? [hall.room, hall.seats] : NO_IMAGES;
    }, [timeSoon, data]);
    usePreloadedImages(hallImages);
    // L'affiche de la critique : l'image du titre commenté et les affiches communautaires, dans la forme de cet écran.
    const reviewSoon = soon('community');
    usePreloadedImages(useMemo(() => {
        if (!reviewSoon) return NO_IMAGES;
        return [
            ...wrappedReviewImages(data, window.matchMedia(WRAPPED_REVIEW_TALL).matches),
            ...(data.community?.topTitles || []).map(item => wrappedImageUrl(item.poster_path)).filter((src): src is string => Boolean(src)),
        ];
    }, [reviewSoon, data]));
    // Le vidéoclub : ses rendus et les jaquettes de ses rayons.
    const videoclubSoon = soon('genres');
    usePreloadedImages(useMemo(() => videoclubSoon ? wrappedVideoclubImages(data) : NO_IMAGES, [videoclubSoon, data]));
    // La scène aux trois rideaux, dans la mise en page de cet écran.
    const curtainsSoon = soon('quiz');
    usePreloadedImages(useMemo(() => curtainsSoon ? wrappedCurtainsImages(window.matchMedia(WRAPPED_CURTAINS_TALL).matches) : NO_IMAGES, [curtainsSoon]));
    // Et la vidéo de l'ouverture des rideaux, mise en cache pendant la page d'avant.
    useEffect(() => {
        const opening = curtainsSoon ? wrappedCurtainsAsset(window.matchMedia(WRAPPED_CURTAINS_TALL).matches)?.opening : null;
        if (!opening) return undefined;
        const controller = new AbortController();
        void fetch(opening, { signal: controller.signal }).then(response => response.blob()).catch(() => undefined);
        return () => controller.abort();
    }, [curtainsSoon]);
    // La façade du cinéma : les trois couches de son rendu et les affiches de ses vitrines.
    const facadeSoon = soon('rhythm');
    usePreloadedImages(useMemo(() => facadeSoon ? wrappedFacadeImages(data) : NO_IMAGES, [facadeSoon, data]));
    // La piste de la course : le rendu de la caméra et de la taille de cet écran.
    const trackSoon = soon('race');
    usePreloadedImages(useMemo(() => trackSoon ? wrappedRunImages(wrappedRunKind(window.innerWidth, window.innerHeight)) : NO_IMAGES, [trackSoon]));
    // Son moteur est celui du film de fin : il arrive avec ses images, et prépare la course pendant la page
    // d'avant (images décodées, affiches habillées). La page la reprend telle quelle : son carton ne fait plus rien d'autre.
    useEffect(() => {
        if (!trackSoon) return undefined;
        let release: (() => void) | null = null, gone = false;
        // Le moment de calme suivant : la page d'avant finit d'abord d'arriver.
        const idle = (go: () => void) => (typeof window.requestIdleCallback === 'function'
            ? (id => () => window.cancelIdleCallback(id))(window.requestIdleCallback(go, { timeout: 1200 }))
            : (id => () => window.clearTimeout(id))(window.setTimeout(go, 300)));
        const cancel = idle(() => {
            void import('./film').then(film => {
                if (gone) return;
                const { kind, density } = wrappedRunScreen();
                release = film.holdWrappedRace({ data, theme: roomTheme, language: i18n.language, t, name: null, domain: '', density }, WRAPPED_RUN_STAGES[kind].layout).release;
            }).catch(() => undefined);
        });
        return () => {
            gone = true;
            cancel();
            release?.();
        };
    }, [trackSoon, data, roomTheme, i18n.language, t]);
    // La statuette du profil : 3D si l'appareil le permet, sinon socle + planche 2D pré-décodée.
    const statuetteSoon = soon('persona'), personaId = data.persona?.id;
    const statuette = useMemo(() => statuetteSoon ? wrappedStatuetteAsset(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, personaId) : null, [statuetteSoon, personaId]);
    const statuetteUsesLive = Boolean(statuette && wrappedStatuetteLiveWanted() && wrappedStatuetteLiveAsset(statuette.trophy));
    usePreloadedImages(useMemo(() => statuette && !statuetteUsesLive ? [statuette.base, ...(statuette.mask ? [statuette.mask] : [])] : NO_IMAGES, [statuette, statuetteUsesLive]));
    useEffect(() => {
        if (!statuette) return;
        if (statuetteUsesLive) wrappedStatuetteLiveWarm(statuette.trophy);
        else void wrappedStatuetteDecoded(statuette.figure).catch(() => undefined);
    }, [statuette, statuetteUsesLive]);
    useEffect(() => {
        if (lean && !statuetteSoon && !transitioning) clearWrappedStatuetteCache();
    }, [lean, statuetteSoon, transitioning]);
    useEffect(() => () => clearWrappedStatuetteCache(), []);
    // Le film de fin et l'Affiche partagée : préparés une page avant la fin (ou à l'ouverture des détails).
    const filmSoon = soon('closing');
    const shareSoon = filmSoon || details;
    useEffect(() => {
        if (!shareSoon) return;
        void wrappedShareBlob(shareCache, 'poster');
    }, [shareCache, shareSoon]);
    const [filmWanted, setFilmWanted] = useState(false);
    useEffect(() => {
        if (!filmSoon) setFilmWanted(false);
        else if (closingView === 'film' && (!transitioning || scene === 'closing')) setFilmWanted(true);
    }, [filmSoon, closingView, transitioning, scene]);
    const reel = useWrappedFilm({ wanted: filmWanted, urgent: scene === 'closing', data, theme: roomTheme, language: i18n.language, t, name: profileName, domain: DEFAULT_PUBLIC_DOMAIN });
    // Pendant le film, la barre du récit montre où il en est.
    const showFilmProgress = useCallback((part: number) => progress.set(part), [progress]);
    // « Mon film » le relance, même déjà vu ; revenir de « Tous mes chiffres » le retrouve sur sa dernière image.
    const showClosing = useCallback((view: WrappedShareView) => {
        if (view === 'film') setFilmedNavigation(-1);
        setClosingView(view);
    }, []);

    const openShare = () => {
        const page = details ? 'details' : scene;
        setSharing({
            slug: page,
            card: { ...wrappedPageFacts(page, data, t, i18n.language), year: data.year, theme: roomTheme, language: i18n.language, name: profileName, domain: DEFAULT_PUBLIC_DOMAIN },
        });
    };
    const closeShare = useCallback(() => {
        setSharing(null);
        // Le récit redevient actif au rendu suivant : le focus revient ensuite sur le bouton qui a ouvert la feuille.
        requestAnimationFrame(() => shareButtonRef.current?.focus({ preventScroll: true }));
    }, []);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.repeat || event.defaultPrevented) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                if (sharing) closeShare(); else if (details) setDetails(false); else onClose();
                return;
            }
            // Une touche est un geste : la musique choisie peut démarrer.
            soundRef.current.unlock();
            if (sharing || target?.closest('input,textarea,select,[contenteditable="true"],[data-wrapped-interactive]')) return;
            if (!details && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
                event.preventDefault();
                move(event.key === 'ArrowRight' ? 1 : -1);
            } else if (!details && event.key === ' ' && !target?.closest('button,a')) {
                event.preventDefault();
                // Sur l'ouverture, Espace vaut « Commencer » : la suite, en lecture.
                if (scene === 'intro') { move(1); setPlaying(true); } else setPlaying(value => !value);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [closeShare, details, move, onClose, scene, sharing]);

    // Chaque clic est un geste où le navigateur laisse partir le son ; fermer le Wrapped n'en est pas un.
    const unlockSound = (event: MouseEvent<HTMLElement>) => {
        if (event.target instanceof Element && event.target.closest('[data-wrapped-no-unlock]')) return;
        soundRef.current.unlock();
    };

    // Appuyer met le récit en pause le temps du maintien. Ni un clic ni un balayage ne
    // changent de page : on le faisait sans le vouloir en touchant les pages à explorer.
    // Seuls les flèches, les boutons et la lecture automatique avancent.
    const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (details || scene === 'closing' || scene === 'quiz' || event.button !== 0 || !event.isPrimary) return;
        if (event.target instanceof Element && event.target.closest('button,a,input,select,textarea,[data-wrapped-interactive],[data-wrapped-own-tap]')) return;
        setHolding(true);
        event.currentTarget.setPointerCapture(event.pointerId);
    };
    const release = () => setHolding(false);
    const soundLabel = sound.enabled && sound.music ? t('wrappedStage.musicPlaying', { title: sound.music.title, author: sound.music.author }) : t('wrappedStage.music');

    return (
        <LayoutGroup id={layoutId}><WrappedSoundContext.Provider value={sound}>
            <main ref={mainRef} tabIndex={-1} data-wrapped-experience data-wrapped-lean={lean ? 'true' : undefined} data-lenis-prevent onClickCapture={unlockSound}
                className="fixed inset-0 z-50 h-[100dvh] overflow-hidden bg-[var(--wrapped-ink)] font-[Inter,Arial,sans-serif] text-[#f4efe6] outline-none"
                style={stageColors as CSSProperties}>
                <div ref={stageRef} className="relative h-full w-full">
                    <div className="sr-only" aria-live="polite" aria-atomic="true">{!details && t('wrappedStory.sceneAnnouncement', { current: index + 1, total: scenes.length, scene: t(`wrappedStory.scenes.${scene}`) })}</div>
                    {/* Les pages couvrent tout l'écran ; les barres se posent dessus. Les rubans du fond vivent derrière chaque page et répondent au toucher. */}
                    <WrappedRibbons host={stageRef} scene={details ? 'details' : scene} theme={roomTheme} lean={lean}>
                    <div className="absolute inset-0 z-10 overflow-hidden" onPointerDown={pointerDown} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
                        <AnimatePresence mode={lean ? 'wait' : 'sync'} initial={false} custom={{ direction, transitionKind: details ? 'fade' : transitionKind, reducedMotion: Boolean(reducedMotion) }}>
                            <WrappedSceneViewport key={details ? 'details' : scene} scene={details ? 'details' : scene} transitionKind={details ? 'fade' : transitionKind} direction={direction} reducedMotion={Boolean(reducedMotion)} colors={stageColors} bleed={!details && WRAPPED_STAGE_SCENES.has(scene)} lean={lean} onViewport={attachViewport} onMeasure={measureViewport}>
                                {details ? <div className="mx-auto w-full max-w-3xl py-4"><WrappedDetails data={data} /></div> : scene === 'closing' ? <WrappedShare cache={shareCache} format={shareFormat} onFormat={setShareFormat} favorite={data.topContent[0]} onDetails={() => setDetails(true)} theme={roomTheme} autoTheme={autoTheme}
                                    // Une autre ambiance refait le film : il se relance.
                                    onTheme={id => { if (id !== roomTheme) setFilmedNavigation(-1); setThemeChoice(id); }}
                                    reveal={navigation.to === 'closing' && printedNavigation !== navigation.id} onRevealed={() => setPrintedNavigation(navigation.id)}
                                    reel={reel} view={closingView} onView={showClosing} autoplay={filmedNavigation < 0} onPlayed={() => setFilmedNavigation(navigation.id)}
                                    active={visible && !sharing} onFilmProgress={showFilmProgress} /> : <WrappedScenes scene={scene} beat={beat} data={data} picked={picked} onPick={setPicked} assembleQuiz={transitionKind === 'gallery'} onExplore={active => reportExploration(scene, active)} onNext={() => move(1)} onPrevious={() => move(-1)} theme={roomTheme} suspended={holding || !visible || Boolean(sharing)} onStart={() => { setPlaying(!reducedMotion); move(1); }} introCountdown={navigation.id === 0 ? 0 : navigation.from === 'closing' ? wrappedTransitionDuration(transitionKind, Boolean(reducedMotion), lean) : null} introGate={navigation.id === 0} onBegin={() => setPlaying(!reducedMotion)} onLit={() => setIntroLit(true)} profileName={profileName} />}
                            </WrappedSceneViewport>
                        </AnimatePresence>
                        {navigation.id > 0 && transitioning && !details && !lean && <WrappedPosterFlights key={navigation.id} from={navigation.from} to={navigation.to} kind={transitionKind} reduced={Boolean(reducedMotion)} />}
                    </div>
                    </WrappedRibbons>
                    <div className="wrapped-chrome-top pointer-events-none absolute inset-x-0 top-0 z-20 pb-4 pt-[max(10px,env(safe-area-inset-top))] lg:pt-[max(20px,env(safe-area-inset-top))]">
                        <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-2 sm:px-3 lg:px-7">
                            <div className="flex">
                                <button type="button" data-wrapped-no-unlock={details ? undefined : true} onClick={details ? () => setDetails(false) : onClose} className={iconButton} aria-label={t(details ? 'wrappedStory.backToStory' : 'wrappedStory.close')}>
                                    {details ? <ArrowLeft className="h-5 w-5 text-white opacity-90" /> : <X className="h-5 w-5 text-white opacity-90" />}
                                </button>
                            </div>
                            <p className="flex items-center gap-3 text-sm font-bold tracking-tight"><span className="font-['Archivo_Black']">MOVIX</span><span className="h-3 w-px bg-white/25" aria-hidden="true" /><span className="font-normal text-white/60">Wrapped {data.year}</span></p>
                            <div className="flex justify-end gap-0.5 sm:gap-1">
                                <button type="button" data-wrapped-no-unlock className={iconButton} aria-pressed={sound.enabled} aria-label={t('wrappedStage.music')} title={soundLabel} onClick={sound.toggle}>
                                    {sound.enabled ? <Volume2 className="h-5 w-5 text-white opacity-90" aria-hidden="true" /> : <VolumeX className="h-5 w-5 text-white opacity-60" aria-hidden="true" />}
                                </button>
                                <button ref={shareButtonRef} type="button" className={iconButton} aria-label={t('wrappedStage.sharePage')} aria-haspopup="dialog" onClick={openShare}><Share2 className="h-5 w-5 text-white opacity-90" aria-hidden="true" /></button>
                            </div>
                        </header>
                        {!details && <div className="flex gap-1.5 px-4 pt-2 lg:px-10 lg:pt-3" role="progressbar" aria-label={t('wrappedStory.progress')} aria-valuemin={1} aria-valuemax={scenes.length} aria-valuenow={index + 1}>
                            {scenes.map((item, i) => <div key={item} className={`h-[3px] flex-1 overflow-hidden rounded-full ${i === index ? 'bg-white/30' : 'bg-white/15'}`}>
                                {i < index ? <div className="h-full w-full bg-[var(--wrapped-accent)]" /> : i === index ? <motion.div className="h-full origin-left bg-[var(--wrapped-accent)]" style={{ scaleX: progress }} /> : null}
                            </div>)}
                        </div>}
                    </div>
                    {/* L'ouverture a son propre « Commencer » : la barre du bas arrive avec la page suivante. */}
                    <AnimatePresence initial={false}>
                    {(details || scene !== 'intro') && <motion.footer {...WRAPPED_FRAME_ANIMATION} ref={footerRef} key="chrome-bottom" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reducedMotion ? 0 : 0.2, ease: [...WRAPPED_EASE_OUT] }}
                        className="wrapped-chrome-bottom pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-6 lg:px-7 lg:pb-[max(20px,env(safe-area-inset-bottom))]">
                        {details ? <button type="button" onClick={() => setDetails(false)} className="pointer-events-auto min-h-11 px-2 text-sm underline underline-offset-4">{t('wrappedStory.backToStory')}</button> : <>
                            <button type="button" className={iconButton} disabled={index === 0} onClick={() => move(-1)} aria-label={t('wrappedStory.previous')}><ChevronLeft className="h-6 w-6 text-white opacity-90" /></button>
                            {overflowing && moreBelow ? <button type="button" className="pointer-events-auto flex min-h-11 items-center gap-2 text-xs text-white/70 sm:text-sm" onClick={() => scrollRef.current?.scrollBy({ top: scrollRef.current.clientHeight * 0.65, behavior: reducedMotion ? 'instant' : 'smooth' })}><ChevronDown className="h-4 w-4 text-white opacity-70" aria-hidden="true" />{t('wrappedCinema.scrollForMore')}</button> : scene === 'closing' ? <button type="button" className="pointer-events-auto flex min-h-11 items-center gap-2 text-sm" onClick={() => { setPicked(null); requestIndex(0); setPlaying(false); }}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t('wrappedStory.replay')}</button> : <button type="button" className="pointer-events-auto flex min-h-11 items-center gap-2 px-3 text-xs text-white/70 sm:text-sm" aria-pressed={playing} disabled={scene === 'quiz' || overflowing} onClick={() => { if (scene === 'intro') move(1); setPlaying(value => !value); }}>
                                {scene !== 'quiz' && (playing ? <Pause className="h-4 w-4 text-white opacity-70" aria-hidden="true" /> : <Play className="h-4 w-4 text-white opacity-70" aria-hidden="true" />)}{t(scene === 'quiz' ? picked ? 'wrappedFinish.guessAnswered' : 'wrappedStory.quizPaused' : overflowing ? 'wrappedCinema.manualPlayback' : exploring && playing ? 'wrappedCinema.exploring' : playing ? 'wrappedStory.pause' : 'wrappedStory.play')}
                            </button>}
                            <span className="hidden text-xs tabular-nums text-white/60 lg:block">{String(index + 1).padStart(2, '0')} / {String(scenes.length).padStart(2, '0')}</span>
                            <button type="button" className={iconButton} disabled={index === scenes.length - 1} onClick={() => move(1)} aria-label={t('wrappedStory.next')}><ChevronRight className="h-6 w-6 text-white opacity-90" /></button>
                        </>}
                    </motion.footer>}
                    </AnimatePresence>
                </div>
                <AnimatePresence>
                    {sharing && <WrappedPageShare key="page-share" card={sharing.card} slug={sharing.slug} link={`https://${DEFAULT_PUBLIC_DOMAIN}/wrapped/${data.year}`} onClose={closeShare} />}
                </AnimatePresence>
            </main>
        </WrappedSoundContext.Provider></LayoutGroup>
    );
}
