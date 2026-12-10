import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { MoveHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData, WrappedTopContent } from '@/services/wrappedService';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { formatWrappedDuration, wrappedGenre, wrappedMonth, wrappedMonthInitial, wrappedTypeLabel } from '@/utils/wrappedPresentation';
import {
    WRAPPED_FILM_ENTRY, WRAPPED_FILM_PORTRAIT, WRAPPED_FILM_ROLL, wrappedFilmAuto, wrappedFilmChain, wrappedFilmCues, wrappedFilmDrag, wrappedFilmEras, wrappedFilmFit, wrappedFilmGrab,
    wrappedFilmKey, wrappedFilmLayout, wrappedFilmLeaders, wrappedFilmMonths, wrappedFilmSeat, wrappedFilmShots, wrappedFilmSpring, wrappedFilmThrow, wrappedFilmWheel,
    type WrappedFilmEra, type WrappedFilmLayout, type WrappedFilmMonth, type WrappedFilmPose,
} from '@/utils/wrappedFilmStrip';
import { useWrappedSound } from './wrappedSoundContext';
import WrappedPage from './WrappedPage';
import './wrappedFilmStrip.css';

/** Titre de la page des époques : leur nombre, en toutes lettres. */
const ERA_TITLES = [
    'wrappedFilmStrip.erasTitle1', 'wrappedFilmStrip.erasTitle2', 'wrappedFilmStrip.erasTitle3', 'wrappedFilmStrip.erasTitle4',
    'wrappedFilmStrip.erasTitle5', 'wrappedFilmStrip.erasTitle6', 'wrappedFilmStrip.erasTitle7', 'wrappedFilmStrip.erasTitle8',
    'wrappedFilmStrip.erasTitle9', 'wrappedFilmStrip.erasTitle10', 'wrappedFilmStrip.erasTitle11', 'wrappedFilmStrip.erasTitle12',
] as const;
/** Après un glisser ou un tour de molette, le récit laisse ce temps pour regarder la vue choisie (ms). */
const REST_MS = 2600;
/** Mouvement réduit : la bande s'efface ce temps avant de reparaître sur une autre vue (ms). */
const FADE_MS = 120;
/** Sans nouveau cran depuis ce temps, le pavé tactile a lâché la bande (ms). */
const WHEEL_IDLE_MS = 110;
/** Vitesse d'un geste court qui suffit à passer à la vue voisine (px/s). */
const FLICK_PX = 400;
/** Les titres et les noms propres ne sont pas échappés par i18next : React s'en charge. */
const RAW = { interpolation: { escapeValue: false } } as const;

/** Lecture automatique, main du membre, pavé tactile, ressort vers une vue, fondu (mouvement réduit), repos. */
type Mode = 'auto' | 'drag' | 'wheel' | 'spring' | 'fade' | 'still';

const capital = (text: string, locale: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
/** « 47 h 8 min » ne se coupe pas entre un nombre et son unité. */
const unbroken = (text: string) => text.replace(/ /g, ' ');

/**
 * Page 3.5, « Époques et mois » : une bande de pellicule 35 mm traverse
 * l'écran, à plat devant la fenêtre du projecteur, fuyante des deux côtés.
 * Une vue par époque (l'image de son titre phare, son nom, ses dates) ou par
 * mois (un disque de lumière d'autant plus grand que le mois a été regardé).
 * En lecture automatique elle avance seule, vue par vue ; dès que le membre
 * la prend (glisser, molette, flèches), c'est lui qui conduit. La bande est
 * une chaîne de panneaux en 3D : chaque image, la boucle pose la transformation
 * de chaque vue et l'ombre qui la couvre, sans passer par React.
 */
export default function WrappedFilmStrip({ data, mode, onExplore, onNext, onPrevious }: {
    data: WrappedData;
    mode: 'eras' | 'months';
    onExplore: (active: boolean) => void;
    /** Au bout de la bande, les flèches du clavier changent de page. */
    onNext: () => void;
    onPrevious?: () => void;
}) {
    const { t, i18n } = useTranslation();
    const locale = i18n.language;
    const reduced = Boolean(useReducedMotion());
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    const { beatDelay } = useWrappedSound();

    const eras = useMemo(() => wrappedFilmEras(data), [data]);
    const months = useMemo(() => wrappedFilmMonths(data), [data]);
    const count = mode === 'eras' ? eras.length : months.length;
    const record = months.findIndex(month => month.record);
    // La vue sur laquelle la bande des mois finit, et où elle s'ouvre en mouvement réduit.
    const home = mode === 'months' && record >= 0 ? record : 0;

    // Calé sur la musique : la première vue se pose sur un temps, les suivantes suivent la mesure.
    const [plan] = useState(() => {
        const landing = beatDelay(0.3 + WRAPPED_FILM_ENTRY.duration);
        const beat = beatDelay(landing + 0.05) - landing;
        const start = landing - WRAPPED_FILM_ENTRY.duration;
        return { start, cues: wrappedFilmCues(count, { start, beat: beat > 0.2 ? beat : 0, finish: mode === 'months' && record >= 0 ? record : null }) };
    });

    const pageRef = useRef<HTMLElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const reelRef = useRef<HTMLDivElement>(null);
    const stripRef = useRef<HTMLOListElement>(null);
    const bloomRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState<{ width: number; height: number } | null>(null);
    const [portrait, setPortrait] = useState(() => typeof window !== 'undefined' && window.matchMedia(WRAPPED_FILM_PORTRAIT).matches);
    const layout = useMemo(() => box ? wrappedFilmLayout(box, portrait) : null, [box, portrait]);
    const leaders = useMemo(() => box && layout ? wrappedFilmLeaders(box.width, layout.pitch, layout.perspective) : 0, [box, layout]);
    const [active, setActive] = useState(reduced ? home : 0);
    const [touched, setTouched] = useState(false);
    const [dragging, setDragging] = useState(false);

    // Tout ce que la boucle d'animation lit sans attendre un rendu de React.
    // `clock` : secondes de lecture automatique, comptées image par image ; un onglet caché ne fait sauter aucune vue.
    const engine = useRef<{ mode: Mode; position: number; velocity: number; target: number; clock: number; frame: number; near: number; seat: number; painted: number }>(
        { mode: reduced ? 'still' : 'auto', position: reduced ? home : WRAPPED_FILM_ENTRY.from, velocity: 0, target: home, clock: 0, frame: 0, near: -1, seat: -1, painted: Number.NaN });
    const geometry = useRef<{ first: number; last: number; pitch: number; view: { half: number; perspective: number } } | null>(null);
    const cells = useRef<{ nodes: HTMLElement[]; bodies: (HTMLElement | null)[]; shades: (HTMLElement | null)[]; shown: (boolean | undefined)[] }>({ nodes: [], bodies: [], shades: [], shown: [] });
    const poses = useRef<WrappedFilmPose[]>([]);
    const drag = useRef<{ id: number; startX: number; startY: number; time: number; originX: number; origin: number; from: number; moved: boolean; samples: { x: number; time: number }[] } | null>(null);
    // Le récit est-il en pause parce que le membre tient la bande ? `byKeys` : au clavier, il le reste jusqu'à ce qu'il la quitte.
    const exploring = useRef(false);
    const byKeys = useRef(false);
    const taken = useRef(false);
    const rest = useRef(0);
    const fade = useRef(0);
    const callbacks = useRef({ onExplore, onNext, onPrevious });
    callbacks.current = { onExplore, onNext, onPrevious };

    const explore = useCallback((on: boolean) => {
        window.clearTimeout(rest.current);
        if (exploring.current === on) return;
        exploring.current = on;
        callbacks.current.onExplore(on);
    }, []);
    /** Le membre a lâché la bande : il a le temps de regarder la vue, puis le récit repart. */
    const letGo = useCallback(() => {
        window.clearTimeout(rest.current);
        if (byKeys.current) return;
        rest.current = window.setTimeout(() => explore(false), REST_MS);
    }, [explore]);
    const takeControl = useCallback(() => {
        if (!taken.current) {
            taken.current = true;
            setTouched(true);
        }
        explore(true);
    }, [explore]);

    // La zone de la bande prend la place que lui laissent le titre et les barres : la taille des vues en découle.
    useLayoutEffect(() => {
        const stage = stageRef.current;
        if (!stage) return undefined;
        const measure = () => {
            const width = stage.clientWidth, height = stage.clientHeight;
            if (!width || !height) return;
            setBox(current => current && Math.abs(current.width - width) < 0.5 && Math.abs(current.height - height) < 0.5 ? current : { width, height });
            // La lampe du décor se place derrière la fenêtre : le milieu de la bande, dans la page.
            pageRef.current?.style.setProperty('--film-cy', `${Math.round(stage.offsetTop + height / 2)}px`);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(stage);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const query = window.matchMedia(WRAPPED_FILM_PORTRAIT);
        const update = () => setPortrait(query.matches);
        update();
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);

    const paint = useCallback(() => {
        const shape = geometry.current, state = engine.current;
        if (!shape || state.painted === state.position) return;
        state.painted = state.position;
        const { nodes, bodies, shades, shown } = cells.current;
        const list = wrappedFilmChain(state.position, shape.first, shape.last, shape.pitch, shape.view, poses.current);
        for (let index = 0; index < list.length; index += 1) {
            const pose = list[index], node = nodes[index];
            if (!node) continue;
            if (shown[index] !== pose.shown) {
                shown[index] = pose.shown;
                // Hors de l'écran, seul le dessin de la vue est retiré : son texte reste dans la liste pour les lecteurs d'écran.
                // On efface transform hors-champ pour relâcher le calque GPU des vues invisibles.
                const body = bodies[index];
                if (body) body.style.visibility = pose.shown ? 'visible' : 'hidden';
                if (!pose.shown) node.style.transform = '';
            }
            if (!pose.shown) continue;
            node.style.transform = `translate3d(${pose.x.toFixed(2)}px,0,${pose.z.toFixed(2)}px) rotateY(${pose.angle.toFixed(3)}deg)`;
            const shade = shades[index];
            if (shade) shade.style.opacity = pose.shade.toFixed(3);
        }
        // La lumière ne donne à plein que sur une vue calée devant la fenêtre : entre deux vues, elle baisse.
        if (bloomRef.current) bloomRef.current.style.opacity = (0.4 + 0.6 * wrappedFilmSeat(state.position)).toFixed(3);
    }, []);

    /** Vue la plus proche de la fenêtre : la règle des mois et les lecteurs d'écran la suivent ; un tic quand elle se cale. */
    const follow = useCallback(() => {
        const state = engine.current;
        const near = Math.min(Math.max(0, count - 1), Math.max(0, Math.round(state.position)));
        if (near !== state.near) {
            state.near = near;
            setActive(near);
        }
        if (Math.abs(state.position - near) > 0.004) state.seat = -1;
        else if (state.seat !== near) {
            state.seat = near;
            if (presentRef.current && !reduced) wrappedHaptic(mode === 'months' && near === record ? 'reveal' : 'tick');
        }
    }, [count, mode, record, reduced]);

    const wake = useCallback(() => {
        const state = engine.current;
        if (state.frame) return;
        let last = performance.now();
        const frame = (now: number) => {
            state.frame = 0;
            const elapsed = Math.min(0.05, Math.max(0, (now - last) / 1000));
            last = now;
            if (state.mode === 'auto') {
                state.clock += elapsed;
                const auto = wrappedFilmAuto(state.clock, plan.cues);
                state.position = auto.position;
                if (auto.done) state.mode = 'still';
            } else if (state.mode === 'spring') {
                const next = wrappedFilmSpring(state, state.target, elapsed);
                state.position = next.position;
                state.velocity = next.velocity;
                if (next.settled) state.mode = 'still';
            }
            paint();
            follow();
            if (state.mode === 'auto' || state.mode === 'spring') state.frame = requestAnimationFrame(frame);
        };
        state.frame = requestAnimationFrame(frame);
    }, [follow, paint, plan]);

    // Les vues sont dans le DOM : la boucle garde leurs nœuds sous la main et les pose une première fois.
    useLayoutEffect(() => {
        const strip = stripRef.current;
        if (!strip || !layout || !box) {
            geometry.current = null;
            return;
        }
        const nodes = Array.from(strip.children) as HTMLElement[];
        cells.current = {
            nodes, bodies: nodes.map(node => node.querySelector<HTMLElement>('.wrapped-film-body')),
            shades: nodes.map(node => node.querySelector<HTMLElement>('.wrapped-film-shade')), shown: nodes.map(() => undefined),
        };
        geometry.current = { first: -leaders, last: count - 1 + leaders, pitch: layout.pitch, view: { half: box.width / 2, perspective: layout.perspective } };
        engine.current.painted = Number.NaN;
        paint();
        follow();
    }, [box, count, follow, layout, leaders, paint]);

    // La lecture automatique part avec la page. En mouvement réduit, la bande ne défile jamais seule.
    useEffect(() => {
        const state = engine.current;
        if (reduced) {
            // Le réglage change en cours de page : ce qui bougeait seul se pose aussitôt.
            if (state.mode === 'auto' || state.mode === 'spring') {
                state.position = state.mode === 'spring' ? state.target : home;
                state.mode = 'still';
                state.velocity = 0;
                paint();
                follow();
            }
            return undefined;
        }
        if (state.mode === 'auto' || state.mode === 'spring') wake();
        return () => {
            cancelAnimationFrame(state.frame);
            state.frame = 0;
        };
    }, [follow, home, paint, reduced, wake]);

    useEffect(() => () => {
        window.clearTimeout(rest.current);
        window.clearTimeout(fade.current);
    }, []);

    /** Vue visée par un déplacement en cours, sinon celle qui est devant la fenêtre. */
    const aimed = useCallback(() => {
        const state = engine.current;
        return state.mode === 'spring' || state.mode === 'fade' ? state.target : Math.min(Math.max(0, count - 1), Math.max(0, Math.round(state.position)));
    }, [count]);

    /** Arrête ce qui bouge tout seul : le membre prend la bande telle qu'elle est. */
    const halt = useCallback(() => {
        const state = engine.current;
        cancelAnimationFrame(state.frame);
        state.frame = 0;
        window.clearTimeout(fade.current);
        if (reelRef.current) delete reelRef.current.dataset.fading;
    }, []);

    const moveTo = useCallback((target: number, velocity = 0) => {
        const state = engine.current;
        state.target = target;
        if (!reduced) {
            state.velocity = velocity;
            state.mode = 'spring';
            wake();
            return;
        }
        // Mouvement réduit : la bande ne glisse pas. Elle s'efface avec sa lampe (un fondu vers le noir, pas un
        // éclair de lampe nue), puis reparaît sur la vue voulue.
        halt();
        state.velocity = 0;
        const reel = reelRef.current;
        const land = () => {
            state.mode = 'still';
            state.position = target;
            if (reel) delete reel.dataset.fading;
            paint();
            follow();
        };
        if (!reel || Math.abs(state.position - target) < 0.001) {
            land();
            return;
        }
        state.mode = 'fade';
        reel.dataset.fading = 'true';
        fade.current = window.setTimeout(land, FADE_MS);
    }, [follow, halt, paint, reduced, wake]);

    const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (!event.isPrimary || event.button !== 0 || drag.current || !presentRef.current || !geometry.current) return;
        const now = performance.now();
        drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, time: now, originX: event.clientX, origin: 0, from: 0, moved: false, samples: [{ x: event.clientX, time: now }] };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const gesture = drag.current, shape = geometry.current, state = engine.current;
        if (!gesture || gesture.id !== event.pointerId || !shape) return;
        if (!gesture.moved) {
            const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY;
            if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
            // Pendant son entrée, la bande est encore loin de sa première vue : on la laisse arriver.
            if (state.position < -0.4) return;
            gesture.moved = true;
            gesture.originX = event.clientX;
            gesture.origin = wrappedFilmGrab(state.position, count);
            gesture.from = Math.min(Math.max(0, count - 1), Math.max(0, Math.round(state.position)));
            halt();
            state.mode = 'drag';
            state.velocity = 0;
            takeControl();
            setDragging(true);
        }
        const now = performance.now();
        gesture.samples.push({ x: event.clientX, time: now });
        while (gesture.samples.length > 2 && now - gesture.samples[0].time > 100) gesture.samples.shift();
        // Le point de la bande sous le doigt le suit : un pixel de geste, un pixel de pellicule devant la fenêtre.
        state.position = wrappedFilmDrag(gesture.origin - (event.clientX - gesture.originX) / shape.pitch, count);
        paint();
        follow();
    };

    const release = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const gesture = drag.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        drag.current = null;
        // Une touche brève sans glissé ne fait rien : seuls les flèches et les boutons changent de page.
        if (!gesture.moved) return;
        setDragging(false);
        const pitch = geometry.current?.pitch ?? 0;
        const now = performance.now();
        const first = gesture.samples[0], last = gesture.samples[gesture.samples.length - 1];
        // L'élan du geste, en vues par seconde : rien si le doigt s'était arrêté avant de lâcher.
        const speed = pitch > 0 && !cancelled && last.time > first.time && now - last.time < 80 ? -(last.x - first.x) / (last.time - first.time) * 1000 / pitch : 0;
        const flick = pitch > 0 ? FLICK_PX / pitch : undefined;
        // Tirée au-delà d'un bout, elle y revient : un glissé ne change jamais de page.
        moveTo(wrappedFilmThrow(engine.current.position, speed, count, gesture.from, flick), reduced ? 0 : speed);
        letGo();
    };

    const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const current = aimed();
        const action = wrappedFilmKey(event.key, current, count);
        if (!action || !geometry.current) return;
        event.preventDefault();
        if ('leave' in action) {
            // Au bout de la bande, la flèche passe à la page voisine, comme ailleurs dans le récit.
            if (event.repeat) return;
            if (action.leave > 0) callbacks.current.onNext();
            else callbacks.current.onPrevious?.();
            return;
        }
        byKeys.current = true;
        takeControl();
        if (action.target !== current || engine.current.mode === 'auto') moveTo(action.target, engine.current.mode === 'spring' ? engine.current.velocity : 0);
    };

    const leave = (event: FocusEvent<HTMLDivElement>) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        byKeys.current = false;
        if (!drag.current?.moved) explore(false);
    };

    // La molette s'écoute hors de React : il faut pouvoir retenir le geste, que le navigateur prendrait pour « page précédente ».
    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return undefined;
        let timer = 0, from = 0, raw = 0;
        let samples: { x: number; time: number }[] = [];
        const onWheel = (event: WheelEvent) => {
            const shape = geometry.current, state = engine.current;
            if (!shape || !presentRef.current || drag.current?.moved) return;
            const action = wrappedFilmWheel({ deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, wheelDelta: (event as WheelEvent & { wheelDelta?: number }).wheelDelta });
            if (!action) return;
            event.preventDefault();
            if (state.position < -0.4) return;
            takeControl();
            if ('step' in action) {
                window.clearTimeout(timer);
                const target = Math.min(Math.max(0, count - 1), Math.max(0, aimed() + action.step));
                moveTo(target, state.mode === 'spring' ? state.velocity : 0);
                letGo();
                return;
            }
            const now = performance.now();
            if (state.mode !== 'wheel') {
                from = Math.min(Math.max(0, count - 1), Math.max(0, Math.round(state.position)));
                raw = wrappedFilmGrab(state.position, count);
                samples = [];
                halt();
                state.mode = 'wheel';
                state.velocity = 0;
            }
            // Au-delà d'un bout, l'élan du pavé ne s'accumule pas : la bande repart dès que le geste s'inverse.
            raw = Math.min(count, Math.max(-1, raw + action.pan / shape.pitch));
            state.position = wrappedFilmDrag(raw, count);
            samples.push({ x: raw, time: now });
            while (samples.length > 2 && now - samples[0].time > 100) samples.shift();
            paint();
            follow();
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                if (engine.current.mode !== 'wheel') return;
                const first = samples[0], last = samples[samples.length - 1];
                const speed = !reduced && samples.length > 1 && last.time > first.time ? (last.x - first.x) / (last.time - first.time) * 1000 : 0;
                moveTo(wrappedFilmThrow(engine.current.position, speed, count, from, FLICK_PX / shape.pitch), speed);
                letGo();
            }, WHEEL_IDLE_MS);
        };
        stage.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            stage.removeEventListener('wheel', onWheel);
            window.clearTimeout(timer);
        };
    }, [aimed, count, follow, halt, letGo, moveTo, paint, reduced, takeControl]);

    const percent = useMemo(() => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }), [locale]);
    const monthName = (month: number) => capital(wrappedMonth(month, locale), locale);
    const duration = (minutes: number) => unbroken(formatWrappedDuration(minutes, locale));
    const eraName = (era: WrappedFilmEra) => (era.kind === 'genre' ? wrappedGenre(era.label, t) : wrappedTypeLabel(era.label, t)) || era.label;
    // Les dates d'une époque, telles que la langue les écrit au milieu d'une phrase : la vue les affiche en capitales (CSS).
    const eraPeriod = (era: WrappedFilmEra) => era.fromMonth === era.toMonth ? wrappedMonth(era.fromMonth, locale)
        : t('wrappedFilmStrip.eraRange', { from: wrappedMonth(era.fromMonth, locale), to: wrappedMonth(era.toMonth, locale) });
    const eraShare = (era: WrappedFilmEra) => percent.format(Math.round(era.share) / 100);
    // Ce que lit un lecteur d'écran pour chaque vue : une phrase entière, que la vue soit à l'écran ou non.
    const eraSpoken = (era: WrappedFilmEra) => [
        t('wrappedFilmStrip.eraSpoken', { label: eraName(era), period: eraPeriod(era), share: eraShare(era), ...RAW }),
        era.title ? t('wrappedFilmStrip.eraSpokenBill', { title: era.title.title, ...RAW }) : '',
    ].filter(Boolean).join(' ');
    const monthSpoken = (month: WrappedFilmMonth) => {
        const name = monthName(month.month);
        if (month.future) return t('wrappedFilmStrip.monthSpokenEmpty', { month: name, duration: t('wrappedCinema.upcoming') });
        const line = month.minutes > 0
            ? t('wrappedFilmStrip.monthSpoken', { month: name, duration: duration(month.minutes), share: t('wrappedFilmStrip.monthShare', { percent: percent.format(month.share) }) })
            : t('wrappedFilmStrip.monthSpokenEmpty', { month: name, duration: duration(0) });
        const note = month.record ? t('wrappedCinema.peakMonth') : month.current ? t('wrappedCinema.partialMonth') : '';
        return note ? `${line} ${note}.` : line;
    };

    if (!count) return null;

    const peak = record >= 0 ? months[record] : null;
    const running = months.find(month => month.current);
    const title = mode === 'months' ? t('wrappedFilmStrip.monthsTitle')
        : count <= ERA_TITLES.length ? t(ERA_TITLES[count - 1]) : t('wrappedFilmStrip.erasTitleMany', { count });
    const caption = mode === 'eras' ? t('wrappedFilmStrip.erasCaption') : [
        peak ? t('wrappedFilmStrip.monthsRecord', { month: monthName(peak.month), duration: duration(peak.minutes) }) : t('wrappedCinema.timelineCaption'),
        running ? t('wrappedCinema.currentMonthNote', { month: monthName(running.month) }) : '',
    ].filter(Boolean).join(' ');
    const stageLabel = `${mode === 'eras' ? t('wrappedFilmStrip.erasStrip', { count }) : t('wrappedFilmStrip.monthsStrip')} ${t('wrappedFilmStrip.keys')}`;
    const shown = Math.min(count - 1, active);
    // Les douze mois portent leur nom au même corps : celui où le plus long (« Septembre ») tient.
    const monthSize = layout && mode === 'months'
        ? Math.min(...months.map(item => wrappedFilmFit(monthName(item.month), layout.frameWidth * (layout.portrait ? 0.15 : 0.105), layout.frameWidth * 0.86))) : 0;
    const era = mode === 'eras' ? eras[shown] : null;
    const month = mode === 'months' ? months[shown] : null;
    const status = era ? t('wrappedFilmStrip.eraLine', { label: eraName(era), period: eraPeriod(era), ...RAW })
        : month ? t('wrappedFilmStrip.monthLine', { month: monthName(month.month), duration: month.future ? t('wrappedCinema.upcoming') : duration(month.minutes) }) : '';

    return <WrappedPage ref={pageRef} name="film" label={t(mode === 'eras' ? 'wrappedStory.scenes.eras' : 'wrappedStory.scenes.timeline')} className="wrapped-film"
        data-mode={mode} style={{ '--film-start': `${plan.start}s`, '--film-roll': `${WRAPPED_FILM_ROLL}deg` } as CSSProperties}>
        <div className="wrapped-page-backdrop wrapped-film-backdrop" aria-hidden="true">
            <div className="wrapped-film-rays" />
            <div className="wrapped-film-dust" />
        </div>
        <header className="wrapped-film-titles">
            <p className="wrapped-page-kicker wrapped-film-kicker">{t(mode === 'eras' ? 'wrappedFilmStrip.erasKicker' : 'wrappedFilmStrip.monthsKicker')}</p>
            <h2 className="wrapped-page-title wrapped-film-title">{title}</h2>
        </header>
        <p className="wrapped-page-caption wrapped-film-caption">{caption}</p>
        <div ref={stageRef} className="wrapped-film-stage" role="group" aria-label={stageLabel} tabIndex={0} data-wrapped-interactive data-dragging={dragging || undefined}
            style={layout ? stripStyle(layout) : undefined}
            onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event => release(event, false)} onPointerCancel={event => release(event, true)}
            onKeyDown={keyDown} onBlur={leave}>
            <div ref={reelRef} className="wrapped-film-reel">
                <div className="wrapped-film-lamp" aria-hidden="true" />
                {layout && <div className="wrapped-film-scene">
                    <ol ref={stripRef} className="wrapped-film-strip" role="list">
                        {Array.from({ length: leaders }, (_, index) => <LeaderCell key={`head-${index}`} count={leaders - index + 1} year={data.year} />)}
                        {mode === 'eras'
                            ? eras.map((item, index) => <EraCell key={`${item.kind}-${item.fromMonth}-${item.toMonth}`} era={item} number={index + 1} current={index === shown}
                                name={eraName(item)} period={eraPeriod(item)} share={eraShare(item)} spoken={eraSpoken(item)} layout={layout} year={data.year} />)
                            : months.map((item, index) => <MonthCell key={item.month} month={item} current={index === shown} name={monthName(item.month)} size={monthSize} spoken={monthSpoken(item)}
                                time={item.future ? '' : duration(item.minutes)} share={item.minutes > 0 ? t('wrappedFilmStrip.monthShare', { percent: percent.format(item.share) }) : ''} year={data.year} />)}
                        {Array.from({ length: leaders }, (_, index) => <LeaderCell key={`tail-${index}`} count={0} year={data.year} />)}
                    </ol>
                </div>}
                <div ref={bloomRef} className="wrapped-film-bloom" aria-hidden="true" />
            </div>
            <div className="wrapped-film-vignette" aria-hidden="true" />
            {layout && <div className="wrapped-film-gate" aria-hidden="true" style={{ width: `${layout.frameWidth}px`, height: `${layout.frameHeight}px` }}><i /><i /><i /><i /></div>}
            <p className="sr-only" role="status">{touched ? t('wrappedFilmStrip.status', { current: shown + 1, total: count, label: status, ...RAW }) : ''}</p>
        </div>
        <Ruler months={months} locale={locale} from={era ? era.fromMonth : shown + 1} to={era ? era.toMonth : shown + 1} />
        <p className="wrapped-film-hint" data-hidden={touched || undefined} aria-hidden="true">
            <MoveHorizontal aria-hidden="true" />
            <span className="wrapped-film-hint-pointer">{t('wrappedFilmStrip.hintPointer')}</span>
            <span className="wrapped-film-hint-touch">{t('wrappedFilmStrip.hintTouch')}</span>
        </p>
    </WrappedPage>;
}

/** Mesures communes à la bande, à la lampe et aux repères de la fenêtre, en variables CSS sur la zone de la bande. */
function stripStyle(layout: WrappedFilmLayout): CSSProperties {
    return {
        '--film-w': `${layout.frameWidth}px`,
        '--film-h': `${layout.frameHeight}px`,
        '--film-gap': `${layout.gap}px`,
        '--film-pitch': `${layout.pitch}px`,
        '--film-band': `${layout.band}px`,
        '--film-height': `${layout.height}px`,
        '--film-step': `${layout.step}px`,
        '--film-eye': `${layout.perspective}px`,
    } as CSSProperties;
}

/** La règle des douze mois, façon planche-contact : chaque case est claire comme son mois, celles de la vue en cours sont entourées d'un seul cadre. */
function Ruler({ months, locale, from, to }: { months: readonly WrappedFilmMonth[]; locale: string; from: number; to: number }) {
    return <div className="wrapped-film-ruler" aria-hidden="true">
        <span className="wrapped-film-ruler-frame" style={{ '--from': from - 1, '--span': Math.max(1, to - from + 1) } as CSSProperties} />
        {months.map(month => <span key={month.month} className="wrapped-film-tick" data-on={month.month >= from && month.month <= to || undefined} data-record={month.record || undefined}
            style={{ '--film-light': month.exposure.toFixed(3) } as CSSProperties}><i /><b>{wrappedMonthInitial(month.month, locale)}</b></span>)}
    </div>;
}

/** Une bande de perforations : la marque de la pellicule en haut, les numéros de vue en bas, comme sur un vrai film. */
function Edge({ edge, number, year }: { edge: 'top' | 'bottom'; number: string; year: number }) {
    const { t } = useTranslation();
    return <div className="wrapped-film-band" data-edge={edge} aria-hidden="true">
        {edge === 'top'
            ? <><span className="wrapped-film-mark" data-at="start">{t('wrappedFilmStrip.edge', { year })}</span><span className="wrapped-film-mark" data-at="end">{t('wrappedFilmStrip.safety')}</span></>
            : <><span className="wrapped-film-mark" data-at="start">{number}</span><i className="wrapped-film-code" /><span className="wrapped-film-mark" data-at="end">{number ? `${number}A` : ''}</span></>}
    </div>;
}

/**
 * Une vue d'époque : l'image de son titre phare sur un carton de titre dessiné, qui reste seul si l'image manque.
 * Le dessin est muet pour les lecteurs d'écran, qui lisent la phrase `spoken` : elle reste dans la liste même
 * quand la vue, sortie de l'écran, n'est plus peinte.
 */
const EraCell = memo(function EraCell({ era, number, current, name, period, share, spoken, layout, year }: {
    era: WrappedFilmEra;
    number: number;
    current: boolean;
    name: string;
    period: string;
    share: string;
    spoken: string;
    layout: WrappedFilmLayout;
    year: number;
}) {
    const { t } = useTranslation();
    // Deux corps pour le nom : sur toute la largeur de la vue, et à l'étroit quand une affiche prend la moitié droite.
    const base = layout.frameWidth * (layout.portrait ? 0.132 : 0.1);
    const size = wrappedFilmFit(name, base, layout.frameWidth * 0.86);
    const tight = wrappedFilmFit(name, base, layout.frameWidth * 0.46);
    return <li className="wrapped-film-cell" aria-current={current ? 'true' : undefined}>
        <div className="wrapped-film-body" aria-hidden="true">
            <Edge edge="top" number="" year={year} />
            <div className="wrapped-film-frame">
                <div className="wrapped-film-view" data-kind="era" style={{ '--film-name': `${size}px`, '--film-name-tight': `${tight}px` } as CSSProperties}>
                    <div className="wrapped-film-card"><span className="wrapped-film-ordinal">{number}</span></div>
                    <EraShot title={era.title} portrait={layout.portrait} />
                    <div className="wrapped-film-scrim" />
                    <div className="wrapped-film-legend">
                        <p className="wrapped-film-dates">{period}</p>
                        <p className="wrapped-film-name">{name}</p>
                        {era.title && <p className="wrapped-film-headline"><span>{t('wrappedFilmStrip.eraHeadline')}</span><strong>{era.title.title}</strong></p>}
                    </div>
                    <p className="wrapped-film-share"><strong>{share}</strong><span>{t('wrappedFilmStrip.eraShare')}</span></p>
                </div>
            </div>
            <Edge edge="bottom" number={String(number)} year={year} />
            <i className="wrapped-film-shade" />
        </div>
        <p className="sr-only">{spoken}</p>
    </li>;
});

/**
 * L'image d'une époque. Elle apparaît en fondu une fois chargée ; si elle
 * échoue, la suivante prend le relais, puis le carton reste seul. Une image
 * en hauteur dans une vue en largeur se pose nette sur son propre flou,
 * plutôt que d'être rognée de moitié.
 */
function EraShot({ title, portrait }: { title: WrappedTopContent | null; portrait: boolean }) {
    const shots = useMemo(() => wrappedFilmShots(title, portrait), [title, portrait]);
    const [failed, setFailed] = useState<readonly string[]>([]);
    const [loaded, setLoaded] = useState<{ src: string; tall: boolean } | null>(null);
    const shot = shots.find(item => !failed.includes(item.src));
    if (!shot) return null;
    const ready = loaded?.src === shot.src;
    const inset = ready && Boolean(loaded?.tall) && !portrait;
    return <div className="wrapped-film-shot" data-ready={ready || undefined} data-inset={inset || undefined}>
        <img src={shot.src} alt="" draggable={false} decoding="async"
            onLoad={event => setLoaded({ src: shot.src, tall: event.currentTarget.naturalHeight > event.currentTarget.naturalWidth * 1.1 })}
            onError={() => setFailed(list => [...list, shot.src])} />
        {inset && <img className="wrapped-film-poster" src={shot.src} alt="" draggable={false} decoding="async" />}
    </div>;
}

/** Une vue de mois : un disque de lumière à la mesure du temps regardé ; un mois vide reste une vue dessinée, sans lumière. */
const MonthCell = memo(function MonthCell({ month, current, name, size, time, share, spoken, year }: {
    month: WrappedFilmMonth;
    current: boolean;
    name: string;
    /** Corps du nom (px) : le même pour les douze mois. */
    size: number;
    time: string;
    share: string;
    /** La phrase lue par les lecteurs d'écran, à la place du dessin. */
    spoken: string;
    year: number;
}) {
    const { t } = useTranslation();
    const state = month.future ? 'future' : month.record ? 'record' : month.minutes > 0 ? 'lit' : 'rest';
    const tag = month.future ? t('wrappedCinema.upcoming') : month.record ? t('wrappedCinema.peakMonth') : month.current ? t('wrappedCinema.partialMonth') : state === 'rest' ? t('wrappedFilmStrip.rest') : '';
    return <li className="wrapped-film-cell" aria-current={current ? 'true' : undefined}>
        <div className="wrapped-film-body" aria-hidden="true">
            <Edge edge="top" number="" year={year} />
            <div className="wrapped-film-frame">
                <div className="wrapped-film-view" data-kind="month" data-state={state} style={{ '--film-name': `${size}px`, '--film-light': month.exposure.toFixed(3) } as CSSProperties}>
                    <div className="wrapped-film-sun"><i /></div>
                    <div className="wrapped-film-legend">
                        {tag && <p className="wrapped-film-dates">{tag}</p>}
                        <p className="wrapped-film-name">{name}</p>
                        {time && <p className="wrapped-film-time">{time}</p>}
                        {share && <p className="wrapped-film-headline"><span>{share}</span></p>}
                    </div>
                </div>
            </div>
            <Edge edge="bottom" number={String(month.month)} year={year} />
            <i className="wrapped-film-shade" />
        </div>
        <p className="sr-only">{spoken}</p>
    </li>;
});

/** Une vue d'amorce, avant la première vue et après la dernière : la mire du décompte en tête, le mot de la fin en queue. */
const LeaderCell = memo(function LeaderCell({ count, year }: { count: number; year: number }) {
    const { t } = useTranslation();
    return <li className="wrapped-film-cell" aria-hidden="true">
        <div className="wrapped-film-body">
            <Edge edge="top" number="" year={year} />
            <div className="wrapped-film-frame">
                <div className="wrapped-film-view" data-kind="leader">
                    <span className="wrapped-film-target">{count > 0 ? count : ''}</span>
                    <span className="wrapped-film-leader">{t(count > 0 ? 'wrappedFilmStrip.leaderStart' : 'wrappedFilmStrip.leaderEnd')}</span>
                </div>
            </div>
            <Edge edge="bottom" number="" year={year} />
            <i className="wrapped-film-shade" aria-hidden="true" />
        </div>
    </li>;
});
