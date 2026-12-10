import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, MoveHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { wrappedPersona, wrappedTraits } from '@/utils/wrappedPresentation';
import { wrappedTraitFacts } from '@/utils/wrappedStory';
import {
    WRAPPED_STATUETTE_KEY_HOLD, WRAPPED_STATUETTE_PLAQUE_MIN, WRAPPED_STATUETTE_SPIN, WRAPPED_STATUETTE_WORD_EM, wrappedStatuetteAdvance,
    wrappedStatuetteCell, wrappedStatuetteDegrees, wrappedStatuetteDragRatio, wrappedStatuetteEngraving, wrappedStatuetteEvidence,
    wrappedStatuetteFit, wrappedStatuetteFling, wrappedStatuetteFrame, wrappedStatuetteHome, wrappedStatuetteKey, wrappedStatuetteMoving,
    wrappedStatuetteRelease, wrappedStatuetteStart, wrappedStatuetteTitle, type WrappedStatuetteBox, type WrappedStatuetteEngraving,
} from '@/utils/wrappedStatuette';
import { useWrappedBeatDelay } from './wrappedSoundContext';
import { wrappedStatuetteAsset, wrappedStatuetteDecoded, wrappedStatuetteLiveAsset, wrappedStatuetteLiveModel, wrappedStatuetteLiveWanted, type WrappedStatuetteAsset } from './wrappedStatuetteAssets';
import type { WrappedStatuetteLive } from './wrappedStatuetteLive';
import WrappedPage from './WrappedPage';
import './wrappedStatuette.css';

/** Un pseudo ou un profil se posent tels quels dans une phrase : React échappe déjà ce qu'il affiche. */
const RAW = { interpolation: { escapeValue: false } } as const;
/** La statuette se met à tourner seule une fois arrivée dans son faisceau (secondes après le départ). */
const SPIN_AFTER = 0.75;
/** Une touche brève sur la statuette lui donne cet élan (degrés par seconde). */
const TAP_SPEED = 300;
/** La gravure se fait lettre par lettre, en 0,7 s au plus : un long pseudo ne retarde pas la suite. */
const ENGRAVE_STEP = 45;
const ENGRAVE_TOTAL = 700;
/** Une lettre gravée reste lisible : jamais sous cette taille (px), quitte à couper le pseudo. */
const ENGRAVE_MIN_PX = 9;
/** Les lettres de la plaque sont mesurées huit fois plus grandes (`.wrapped-statuette-plaque-probe`). */
const PROBE_ZOOM = 8;
/** Marge gardée à la mesure d'un mot ou d'une ligne : les largeurs lues sont arrondies au pixel. */
const MEASURE_MARGIN = 1.03;
/** Les grains de poussière du faisceau ; la feuille de style place et anime chacun. */
const DUST = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

/**
 * Page 3.11, « Ton profil » : le membre reçoit son prix. Une statuette dorée,
 * rendue dans Blender (`brand/wrapped-statuette/`), se dresse dans un faisceau
 * sur une scène aux couleurs de l'ambiance ; elle lève l'objet du profil de
 * spectateur (une fusée pour « Le voyageur », un fantôme pour « L'accro aux
 * frissons »…), le profil est l'intitulé du prix, les traits et leur preuve
 * chiffrée disent ce qui l'a valu, et le pseudo est gravé sur la plaque du
 * socle. La statuette tourne lentement seule ; le membre la prend au doigt ou
 * à la souris (elle garde son élan), ou la fait tourner aux flèches du clavier.
 */
export default function WrappedStatuette({ data, onExplore, profileName = null }: {
    data: WrappedData;
    onExplore: (active: boolean) => void;
    /** Pseudo du profil, à graver sur le socle ; `null` s'il n'y en a pas. */
    profileName?: string | null;
}) {
    const { t } = useTranslation();
    const reduced = Boolean(useReducedMotion());
    const listId = useId();
    const pageRef = useRef<HTMLElement>(null);
    const textRef = useRef<HTMLDivElement>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const persona = wrappedPersona(data, t);
    const title = useMemo(() => wrappedStatuetteTitle(t('wrappedStatuette.title', { persona, ...RAW })), [persona, t]);
    const traits = useMemo(() => wrappedTraits(data, t), [data, t]);
    // Le trait « explorateur » donne déjà le nombre de titres : il ne se répète pas en dessous.
    const titles = useMemo(() => wrappedTraitFacts(data).some(trait => trait.id === 'explorer') ? 0 : Math.max(0, Math.round(data.stats.uniqueTitles || 0)), [data]);
    const titlesLine = titles > 0 ? t('wrappedCinema.registeredTitles', { count: titles }) : '';
    const engraving = useMemo(() => wrappedStatuetteEngraving(profileName), [profileName]);
    // Sans pseudo, la plaque ne grave rien de faux : elle porte le nom du prix.
    const plaque = engraving.name
        ? { main: engraving.name, sub: t('wrappedStatuette.plaqueYear', { year: data.year }) }
        : { main: t('wrappedStatuette.plaqueYear', { year: data.year }), sub: t('wrappedStatuette.plaqueAward') };
    const spoken = `${engraving.full ?? plaque.main}, ${plaque.sub}`;
    // Calé sur la musique : le faisceau s'allume sur un temps, le reste en découle.
    const start = useWrappedBeatDelay(0.25);
    // La statuette du profil (elle lève son objet) à la taille de cet écran, choisie une fois ; sans rendu, le prix se remet en mots.
    const [asset] = useState(() => wrappedStatuetteAsset(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, data.persona?.id));
    // Ce que la figure lève, pour la description lue : « une bobine de film », « une fusée »…
    const object = asset ? t(`wrappedTrophy.${asset.trophy}`, { defaultValue: t(`wrappedTrophy.${asset.meta.default}`) }) : '';
    const reasons = traits.length + (titlesLine ? 1 : 0);
    // La statuette en vraie 3D, quand l'appareil s'y prête (sinon, et si le modèle ne vient pas : les images).
    // Sur la page de test (`?test=true`), un bouton passe de l'une à l'autre pour comparer.
    const liveAsset = useMemo(() => (asset ? wrappedStatuetteLiveAsset(asset.trophy) : null), [asset]);
    const [testing] = useState(() => new URLSearchParams(window.location.search).get('test') === 'true');
    const [live, setLive] = useState(() => Boolean(liveAsset) && wrappedStatuetteLiveWanted());
    // Largeur du mot le plus long du titre, en cadratins : estimée, puis mesurée dans sa vraie police.
    const [word, setWord] = useState(() => title.longest * WRAPPED_STATUETTE_WORD_EM);

    // Le titre est aussi grand que sa colonne le permet : son mot le plus long la remplit.
    // La mesure se fait avant la première image, et de nouveau si la police arrive après.
    useLayoutEffect(() => {
        const heading = titleRef.current;
        if (!heading) return undefined;
        let alive = true;
        const measure = () => {
            if (!alive) return;
            const size = parseFloat(getComputedStyle(heading).fontSize);
            let widest = 0;
            for (const part of Array.from(heading.children)) widest = Math.max(widest, (part as HTMLElement).offsetWidth);
            if (!(size > 0) || !(widest > 0)) return;
            const next = widest / size * MEASURE_MARGIN;
            setWord(previous => Math.abs(previous - next) < 0.03 ? previous : next);
        };
        measure();
        void document.fonts?.ready.then(measure);
        return () => { alive = false; };
    }, [title]);

    // Écran haut : le texte se pose en bas et la statuette prend la hauteur qu'il laisse.
    // Sa hauteur est donnée à la feuille de style (--stat-text), comme le socle donne --iw et --ih.
    useLayoutEffect(() => {
        const page = pageRef.current, text = textRef.current;
        if (!page || !text) return undefined;
        const measure = () => page.style.setProperty('--stat-text', `${text.offsetHeight}px`);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(text);
        return () => observer.disconnect();
    }, []);

    const style = {
        '--stat-start': `${start}s`,
        '--stat-aspect': asset ? asset.meta.size[0] / asset.meta.size[1] : 0.57,
        // La plaque dans le rendu : sa part de la hauteur, d'où la taille de la gravure.
        '--stat-plaque': asset ? Math.round(asset.meta.plaque[3] / asset.meta.size[1] * 100000) / 100000 : 0.096,
        '--stat-word': Math.round(word * 1000) / 1000,
    } as CSSProperties;

    return <WrappedPage ref={pageRef} name="statuette" label={t('wrappedStory.scenes.persona')} className="wrapped-statuette"
        data-prize={asset ? undefined : 'none'} data-reasons={reasons || undefined} style={style}>
        <div className="wrapped-page-backdrop" aria-hidden="true">
            <div className="wrapped-statuette-wall" />
            <div className="wrapped-statuette-folds" />
            <div className="wrapped-statuette-floor" />
            <div className="wrapped-statuette-halo" />
            <div className="wrapped-statuette-beam"><i /></div>
            <div className="wrapped-statuette-dust">{DUST.map(index => <i key={index} />)}</div>
            <div className="wrapped-statuette-pool" />
            <div className="wrapped-statuette-shade" />
        </div>
        <div ref={textRef} className="wrapped-statuette-text">
            <div className="wrapped-statuette-copy">
                <p className="wrapped-page-kicker wrapped-statuette-kicker">{t('wrappedCinema.personaKicker')}</p>
                <h2 ref={titleRef} className="wrapped-page-title wrapped-statuette-title">
                    {title.words.map((part, index) => <Fragment key={index}>{index > 0 && ' '}<span>{part}</span></Fragment>)}
                </h2>
                <p className="wrapped-page-caption wrapped-statuette-citation">{t('wrappedStatuette.citation', { year: data.year })}</p>
            </div>
            {reasons > 0 && <div className="wrapped-statuette-reasons">
                <p id={listId} className="wrapped-statuette-reasons-label">{t('wrappedStatuette.reasons')}</p>
                <ul aria-labelledby={listId}>
                    {traits.map((trait, index) => <li key={`${index}-${trait.label}`} style={{ '--i': index } as CSSProperties}>
                        <p className="wrapped-statuette-trait">{trait.label}</p>
                        <p className="wrapped-statuette-evidence"><Evidence text={trait.evidence} /></p>
                    </li>)}
                    {titlesLine && <li className="wrapped-statuette-count" style={{ '--i': traits.length } as CSSProperties}>
                        <p className="wrapped-statuette-evidence"><Evidence text={titlesLine} /></p>
                    </li>}
                </ul>
            </div>}
        </div>
        {liveAsset && testing && <button type="button" className="wrapped-statuette-mode" data-wrapped-interactive
            aria-pressed={live} onClick={() => setLive(value => !value)}>{t(live ? 'wrappedStatuette.modeImages' : 'wrappedStatuette.modeLive')}</button>}
        {asset && <Prize key={live ? 'live' : 'images'} live={live ? liveAsset : null} asset={asset} plaque={plaque} engraving={engraving} label={t('wrappedStatuette.statuette', { object, engraving: spoken, ...RAW })}
            hint={t('wrappedStatuette.hint')} keysHint={t('wrappedStatuette.hintKeys')} start={start} reduced={reduced} onExplore={onExplore} />}
    </WrappedPage>;
}

/** La preuve d'un trait, son chiffre en avant quand elle commence par lui. */
function Evidence({ text }: { text: string }) {
    const parts = wrappedStatuetteEvidence(text);
    return parts ? <><strong>{parts.figure}</strong> {parts.rest}</> : <>{text}</>;
}

/** Place d'un morceau dans la composition, en centièmes de sa boîte. */
function place(box: WrappedStatuetteBox, size: [number, number]): CSSProperties {
    const percent = (value: number, whole: number) => `${Math.round(value / whole * 100000) / 1000}%`;
    return { left: percent(box[0], size[0]), top: percent(box[1], size[1]), width: percent(box[2], size[0]), height: percent(box[3], size[1]) };
}

/**
 * La statuette : le socle (image fixe, sa laque teintée à l'ambiance), la
 * figure qui tourne (une planche de vues dessinée sur un canevas, deux vues
 * voisines fondues l'une dans l'autre : aucune image ne se recharge, rien ne
 * clignote) et la gravure de la plaque. C'est un curseur pour le clavier et les
 * lecteurs d'écran : flèches gauche et droite, Début pour la remettre de face.
 */
function Prize({ asset, live, plaque, engraving, label, hint, keysHint, start, reduced, onExplore }: {
    asset: WrappedStatuetteAsset;
    /** Le modèle 3D, dessiné en direct à la place du socle et de la planche de vues (`null` : les images). */
    live: ReturnType<typeof wrappedStatuetteLiveAsset>;
    plaque: { main: string; sub: string };
    engraving: WrappedStatuetteEngraving;
    label: string;
    /** L'invite sous le socle : pour le doigt et la souris, puis pour le clavier. */
    hint: string;
    keysHint: string;
    start: number;
    reduced: boolean;
    onExplore: (active: boolean) => void;
}) {
    const { t } = useTranslation();
    const { meta, sheet } = asset;
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const liveCanvasRef = useRef<HTMLCanvasElement>(null);
    const liveRef = useRef<WrappedStatuetteLive | null>(null);
    const [liveReady, setLiveReady] = useState(false);
    const [liveFailed, setLiveFailed] = useState(false);
    const showLive = Boolean(live) && !liveFailed;
    const plateRef = useRef<HTMLDivElement>(null);
    const mainRef = useRef<HTMLSpanElement>(null);
    const subRef = useRef<HTMLSpanElement>(null);
    // L'arrivée de la statuette : la gravure 3D se cale dessus, comme les délais de la feuille de style.
    const mounted = useRef(performance.now());
    const probeRef = useRef<HTMLSpanElement>(null);
    const source = useRef<CanvasImageSource | null>(null);
    const turn = useRef(wrappedStatuetteStart(meta.rest));
    // Vitesse de la rotation libre : nulle tant que la statuette n'est pas arrivée, et en mouvement réduit.
    const spin = useRef(0);
    const loop = useRef(0);
    const held = useRef(false);
    const drawn = useRef({ index: -1, blend: -1 });
    const drag = useRef<{ id: number; startX: number; startY: number; originX: number; origin: number; ratio: number; moved: boolean; samples: { x: number; time: number }[] } | null>(null);
    const exploring = useRef(false);
    const keyTimer = useRef(0);
    const callback = useRef(onExplore);
    callback.current = onExplore;
    const letters = useMemo(() => Array.from(plaque.main), [plaque.main]);
    const [ready, setReady] = useState(false);
    const [based, setBased] = useState(false);
    const [touched, setTouched] = useState(false);
    // Une flèche a déjà servi : l'invite du clavier n'a plus rien à apprendre.
    const [keyed, setKeyed] = useState(false);
    const [dragging, setDragging] = useState(false);
    // L'angle annoncé est celui de la vue : la figure revient au même tous les `meta.turn` degrés.
    const [degrees, setDegrees] = useState(() => wrappedStatuetteDegrees(meta.rest, meta.turn));
    // Taille de la gravure et lettres gardées : estimées au nombre de lettres, puis mesurées.
    const [fit, setFit] = useState(() => ({ scale: engraving.name ? engraving.scale : 1, count: letters.length }));

    const explore = useCallback((active: boolean) => {
        if (exploring.current === active) return;
        exploring.current = active;
        callback.current(active);
    }, []);

    // La vue de l'angle en cours : une case de la planche, et la suivante fondue par-dessus.
    // « copy » remplace tout le canevas (pas d'effacement à part), « lighter » additionne : A × (1 − f) + B × f.
    const paint = useCallback(() => {
        if (liveRef.current) {
            liveRef.current.draw(turn.current.angle);
            return;
        }
        const canvas = canvasRef.current, image = source.current;
        if (!canvas || !image) return;
        const view = wrappedStatuetteFrame(turn.current.angle, sheet.frames, meta.turn);
        if (view.index === drawn.current.index && Math.abs(view.blend - drawn.current.blend) < 0.004) return;
        const context = canvas.getContext('2d');
        if (!context) return;
        const [width, height] = sheet.cell;
        const [x, y] = wrappedStatuetteCell(view.index, sheet);
        context.globalCompositeOperation = 'copy';
        context.globalAlpha = 1 - view.blend;
        context.drawImage(image, x, y, width, height, 0, 0, width, height);
        if (view.blend > 0) {
            const [nextX, nextY] = wrappedStatuetteCell(view.next, sheet);
            context.globalCompositeOperation = 'lighter';
            context.globalAlpha = view.blend;
            context.drawImage(image, nextX, nextY, width, height, 0, 0, width, height);
        }
        drawn.current = { index: view.index, blend: view.blend };
    }, [meta.turn, sheet]);

    const wake = useCallback(() => {
        if (loop.current) return;
        let last = performance.now();
        const frame = (now: number) => {
            loop.current = 0;
            if (!held.current) turn.current = wrappedStatuetteAdvance(turn.current, (now - last) / 1000, spin.current);
            last = now;
            paint();
            // Sous la main, ce sont les gestes qui dessinent ; la page partie, plus rien ne tourne.
            if (!held.current && presentRef.current && wrappedStatuetteMoving(turn.current, spin.current)) loop.current = requestAnimationFrame(frame);
        };
        loop.current = requestAnimationFrame(frame);
    }, [paint]);

    // La planche 2D n'est décodée que si la 3D n'est pas active (ou en repli si WebGL échoue).
    useEffect(() => {
        if (showLive) return undefined;
        let alive = true;
        void wrappedStatuetteDecoded(asset.figure).then(image => {
            if (!alive) return;
            source.current = image;
            drawn.current = { index: -1, blend: -1 };
            paint();
            setReady(true);
        }).catch(() => undefined);
        return () => {
            alive = false;
            const canvas = canvasRef.current;
            if (canvas) { canvas.width = 0; canvas.height = 0; }
        };
    }, [asset.figure, paint, showLive]);

    // La 3D : le moteur se charge à la demande. La gravure se peint sur la plaque du modèle (la page la mesure toujours).
    useEffect(() => {
        const canvas = liveCanvasRef.current, plate = plateRef.current;
        if (!live || !canvas || !plate) return undefined;
        const controller = new AbortController();
        let made: WrappedStatuetteLive | null = null;
        const style = getComputedStyle(plate);
        const tint = asset.mask ? { primary: style.getPropertyValue('--wrapped-primary').trim(), light: style.getPropertyValue('--wrapped-light').trim() } : null;
        void Promise.all([import('./wrappedStatuetteLive'), wrappedStatuetteLiveModel(live.url)])
            .then(([{ createWrappedStatuetteLive }, model]) => createWrappedStatuetteLive({ canvas, model, info: live.info, comp: { size: meta.size, plaque: meta.plaque }, tint, signal: controller.signal }))
            .then(engine => {
                if (controller.signal.aborted) {
                    engine.dispose();
                    return;
                }
                made = engine;
                liveRef.current = engine;
                engine.draw(turn.current.angle);
                setLiveReady(true);
            })
            .catch(() => {
                if (!controller.signal.aborted) setLiveFailed(true);
            });
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => liveRef.current?.resize());
        observer?.observe(canvas);
        return () => {
            controller.abort();
            observer?.disconnect();
            made?.dispose();
            liveRef.current = null;
        };
    }, [live, asset.mask, meta.size, meta.plaque]);

    // Elle se met à tourner une fois dans son faisceau, et le téléphone marque son arrivée.
    useEffect(() => {
        if (reduced) {
            spin.current = 0;
            return undefined;
        }
        const timer = window.setTimeout(() => {
            if (!presentRef.current) return;
            wrappedHaptic('reveal');
            spin.current = WRAPPED_STATUETTE_SPIN;
            wake();
        }, (start + SPIN_AFTER) * 1000);
        return () => window.clearTimeout(timer);
    }, [reduced, start, wake]);

    useEffect(() => () => {
        cancelAnimationFrame(loop.current);
        loop.current = 0;
        window.clearTimeout(keyTimer.current);
        // Le récit ne doit pas rester en pause si la page part pendant un geste.
        if (exploring.current) {
            exploring.current = false;
            callback.current(false);
        }
    }, []);

    // La gravure tient toujours sur la plaque : ses lettres sont mesurées dans leur vraie police,
    // la ligne rétrécit pour tenir, et un pseudo trop long même ainsi est coupé d'une ellipse.
    useLayoutEffect(() => {
        const plate = plateRef.current, probe = probeRef.current;
        if (!plate || !probe) return undefined;
        let alive = true;
        const measure = () => {
            const marks = Array.from(probe.children) as HTMLElement[];
            if (!alive || marks.length < 2) return;
            const box = getComputedStyle(plate);
            const room = (plate.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight)) * PROBE_ZOOM / MEASURE_MARGIN;
            const full = parseFloat(getComputedStyle(probe).fontSize) / PROBE_ZOOM;
            if (!(room > 0) || !(full > 0)) return;
            const ellipsis = marks[marks.length - 1].offsetWidth;
            const ends = marks.slice(0, -1).map(mark => mark.offsetLeft + mark.offsetWidth);
            const next = wrappedStatuetteFit(ends, ellipsis, room, Math.max(WRAPPED_STATUETTE_PLAQUE_MIN, Math.min(1, ENGRAVE_MIN_PX / full)));
            setFit(previous => previous.count === next.count && Math.abs(previous.scale - next.scale) < 0.004 ? previous : next);
        };
        measure();
        void document.fonts?.ready.then(measure);
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        observer?.observe(plate);
        return () => {
            alive = false;
            observer?.disconnect();
        };
    }, [letters]);

    const freeSpin = reduced ? 0 : WRAPPED_STATUETTE_SPIN;

    const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (!event.isPrimary || event.button !== 0 || drag.current || !presentRef.current) return;
        const ratio = wrappedStatuetteDragRatio(event.currentTarget.getBoundingClientRect().width);
        drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, originX: event.clientX, origin: turn.current.angle, ratio, moved: false, samples: [{ x: event.clientX, time: performance.now() }] };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
        // En 3D, la souris qui passe au-dessus la fait se pencher vers elle.
        if (liveRef.current && event.pointerType === 'mouse') {
            const box = event.currentTarget.getBoundingClientRect();
            liveRef.current.lean((event.clientX - box.left) / box.width * 2 - 1, (event.clientY - box.top) / box.height * 2 - 1);
        }
        const gesture = drag.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        if (!gesture.moved) {
            const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY;
            if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;
            gesture.moved = true;
            gesture.originX = event.clientX;
            gesture.origin = turn.current.angle;
            held.current = true;
            window.clearTimeout(keyTimer.current);
            setTouched(true);
            setDragging(true);
            explore(true);
        }
        const now = performance.now();
        gesture.samples.push({ x: event.clientX, time: now });
        while (gesture.samples.length > 2 && now - gesture.samples[0].time > 100) gesture.samples.shift();
        turn.current = { ...turn.current, angle: gesture.origin + (event.clientX - gesture.originX) * gesture.ratio, velocity: 0, hold: 0, target: null };
        paint();
    };

    const release = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const gesture = drag.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        drag.current = null;
        if (!gesture.moved) {
            if (cancelled) return;
            // Une touche brève : un coup de pouce, elle fait un tour d'élan (un huitième de tour d'un coup en mouvement réduit).
            turn.current = reduced ? wrappedStatuetteKey(turn.current, 3 * turn.current.direction, true) : wrappedStatuetteRelease(turn.current, turn.current.direction * TAP_SPEED, freeSpin);
            spin.current = freeSpin;
            setTouched(true);
            setDegrees(wrappedStatuetteDegrees(turn.current.angle, meta.turn));
            wake();
            return;
        }
        held.current = false;
        setDragging(false);
        const velocity = cancelled ? 0 : wrappedStatuetteFling(gesture.samples, performance.now(), gesture.ratio);
        turn.current = wrappedStatuetteRelease(turn.current, velocity, freeSpin);
        spin.current = freeSpin;
        setDegrees(wrappedStatuetteDegrees(turn.current.angle, meta.turn));
        explore(false);
        wake();
    };

    const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const right = event.key === 'ArrowRight', left = event.key === 'ArrowLeft', home = event.key === 'Home';
        if ((!right && !left && !home) || held.current) return;
        event.preventDefault();
        turn.current = home ? wrappedStatuetteHome(turn.current, meta.rest, meta.turn, reduced) : wrappedStatuetteKey(turn.current, right ? 1 : -1, reduced);
        spin.current = freeSpin;
        setTouched(true);
        setKeyed(true);
        setDegrees(wrappedStatuetteDegrees(turn.current.target ?? turn.current.angle, meta.turn));
        // Le récit attend tant que le membre la fait tourner, puis repart avec elle.
        explore(true);
        window.clearTimeout(keyTimer.current);
        keyTimer.current = window.setTimeout(() => explore(false), WRAPPED_STATUETTE_KEY_HOLD * 1000);
        wake();
    };

    const blur = () => {
        if (held.current) return;
        window.clearTimeout(keyTimer.current);
        explore(false);
    };

    // La souris et le doigt la font tourner sans la focaliser : sinon, après un simple glissé,
    // les flèches du clavier tourneraient la statuette au lieu de changer de page.
    const mouseDown = (event: MouseEvent<HTMLDivElement>) => event.preventDefault();

    // Ce qui est gravé : toutes les lettres, ou les premières suivies d'une ellipse.
    const engraved = useMemo(() => {
        if (fit.count >= letters.length) return letters;
        const kept = letters.slice(0, Math.max(1, fit.count));
        while (kept.length > 1 && !kept[kept.length - 1].trim()) kept.pop();
        return [...kept, '…'];
    }, [fit.count, letters]);
    const letterStep = Math.min(ENGRAVE_STEP, ENGRAVE_TOTAL / Math.max(1, engraved.length));

    // En 3D : la même gravure, mêmes lettres, polices et couleur que la plaque CSS (cachée), peinte sur le modèle
    // au même moment que la feuille de style l'aurait fait.
    useEffect(() => {
        const engine = liveRef.current, plate = plateRef.current, main = mainRef.current, sub = subRef.current;
        if (!liveReady || !engine || !plate || !main || !sub) return undefined;
        let alive = true;
        const send = () => {
            if (!alive) return;
            const mainStyle = getComputedStyle(main), subStyle = getComputedStyle(sub);
            engine.engrave({
                letters: engraved, sub: plaque.sub, fit: fit.scale, color: getComputedStyle(plate).color,
                main: { family: mainStyle.fontFamily, weight: mainStyle.fontWeight },
                second: { family: subStyle.fontFamily, weight: subStyle.fontWeight },
                at: reduced ? 0 : mounted.current + (start + 1.9) * 1000, step: reduced ? 0 : letterStep,
            });
        };
        send();
        // La police arrive parfois après : la gravure se refait dans la bonne.
        void document.fonts?.ready.then(send);
        return () => { alive = false; };
    }, [liveReady, engraved, plaque.sub, fit.scale, letterStep, start, reduced]);

    const shown = showLive ? liveReady : ready && based;
    const [placeholderGone, setPlaceholderGone] = useState(false);
    useEffect(() => {
        if (!shown) return undefined;
        // Une fois le fondu de 400 ms terminé, on démonte l'aperçu flouté pour libérer son calque GPU.
        const timer = window.setTimeout(() => setPlaceholderGone(true), 460);
        return () => window.clearTimeout(timer);
    }, [shown]);

    return <div className="wrapped-statuette-prize" role="slider" tabIndex={0} data-wrapped-interactive data-ready={shown || undefined} data-live={showLive || undefined}
        data-dragging={dragging || undefined} data-keyed={keyed || undefined} aria-label={label} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={wrappedStatuetteDegrees(-1, meta.turn)} aria-valuenow={degrees}
        aria-valuetext={t('wrappedStatuette.angle', { degrees })}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event => release(event, false)} onPointerCancel={event => release(event, true)}
        onMouseDown={mouseDown} onKeyDown={keyDown} onBlur={blur} onPointerLeave={() => liveRef.current?.lean(0, 0)}>
        <div className="wrapped-statuette-rise" aria-hidden="true">
            {meta.placeholder && !placeholderGone && <img className="wrapped-statuette-placeholder" src={meta.placeholder} alt="" draggable={false} />}
            {!showLive && <img className="wrapped-statuette-reflection" src={asset.base} alt="" draggable={false} decoding="async"
                style={{ ...place(meta.base, meta.size), top: `${Math.round(meta.ground / meta.size[1] * 100000) / 1000}%` }} />}
            <i className="wrapped-statuette-ring" style={place(meta.base, meta.size)} />
            {!showLive && <div className="wrapped-statuette-plinth" style={place(meta.base, meta.size)}>
                {/* Un socle qui n'arrive pas ne retient pas la figure : elle se montre sans lui. */}
                <img src={asset.base} alt="" draggable={false} decoding="async" onLoad={() => setBased(true)} onError={() => setBased(true)} />
                {asset.mask && <i className="wrapped-statuette-tint" style={{ WebkitMaskImage: `url("${asset.mask}")`, maskImage: `url("${asset.mask}")` }} />}
            </div>}
            {showLive && <canvas ref={liveCanvasRef} className="wrapped-statuette-live" />}
            {!showLive && <canvas ref={canvasRef} className="wrapped-statuette-figure" width={sheet.cell[0]} height={sheet.cell[1]} style={place(meta.figure, meta.size)} />}
            <div ref={plateRef} className="wrapped-statuette-plaque" style={{ ...place(meta.plaque, meta.size), '--stat-fit': Math.round(fit.scale * 1000) / 1000, '--stat-letter': `${letterStep}ms`, '--stat-letters': engraved.length } as CSSProperties}>
                <span ref={mainRef} className="wrapped-statuette-plaque-main">{engraved.map((letter, index) => <span key={index} style={{ '--i': index } as CSSProperties}>{letter}</span>)}</span>
                <span ref={subRef} className="wrapped-statuette-plaque-sub">{plaque.sub}</span>
                <span ref={probeRef} className="wrapped-statuette-plaque-probe">{letters.map((letter, index) => <span key={index}>{letter}</span>)}<span>…</span></span>
                <i className="wrapped-statuette-glint" />
            </div>
        </div>
        <p className="wrapped-statuette-hint" aria-hidden="true" data-hidden={touched || undefined}>
            <span className="wrapped-statuette-hint-drag"><MoveHorizontal aria-hidden="true" />{hint}</span>
            <span className="wrapped-statuette-hint-keys"><kbd><ArrowLeft aria-hidden="true" /></kbd><kbd><ArrowRight aria-hidden="true" /></kbd>{keysHint}</span>
        </p>
    </div>;
}
