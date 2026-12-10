import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedThemeId } from '@/types/wrapped';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import {
    WRAPPED_COUNTDOWN_DIGITS, WRAPPED_COUNTDOWN_STEP, wrappedCountdownEnd, wrappedCountdownTicks, wrappedIntroColors, wrappedIntroFan, wrappedIntroFlyby,
} from '@/utils/wrappedIntro';
import { wrappedMediaKey } from '@/utils/wrappedPresentation';
import { wrappedLeanScreen } from '@/utils/wrappedMotion';
import { wrappedStoryMode } from '@/utils/wrappedStory';
import { useWrappedSound } from './wrappedSoundContext';
import WrappedPoster from './WrappedPoster';
import WrappedStage from './WrappedStage';
import WrappedTunnel, { setWrappedTunnelRate } from './WrappedTunnel';
import './wrappedIntro.css';

/**
 * `gate` : l'écran attend « Commencer » ; `count` : l'amorce tourne ; `skip` : passée d'un tap ;
 * `lit` : retour sur la page, l'écran est déjà allumé.
 */
type Phase = 'gate' | 'count' | 'skip' | 'lit';

/** Le mur, par distance au centre : écart et recul (en largeurs d'affiche), angle (°), ombre, inclinaison à l'arrivée (°). */
const WALL = [
    { x: 0, z: 0, turn: 0, shade: 0, spin: 5 },
    { x: 0.8, z: -0.26, turn: 22, shade: 0.18, spin: 9 },
    { x: 1.4, z: -0.62, turn: 36, shade: 0.4, spin: 16 },
] as const;

/** Allure du tunnel (1 = un anneau traverse l'écran en 16 s) et durée du changement (ms). */
const PACE = { wait: [1, 600], roll: [2.6, 500], burst: [13, 140], rest: [1.5, 1500] } as const;

/** Après l'éclair, le tunnel file ce temps (ms) avant de se calmer. */
const BURST_HOLD = 620;

/** Un retour sur la page arrive sur un écran allumé depuis longtemps : toutes les entrées sont finies. */
const LIT_LONG_AGO = -30;
/** Après l'éclair, le temps (s) que l'éclair (0,95 s) et la dernière affiche qui passe (0,36 + 0,85 s) finissent. */
const FLYBY_SPENT = 1.5;

/** Après l'éclair, le temps que l'amorce et son grain finissent de s'effacer (s). */
const LEADER_FADE = 0.45;

/** Après « Commencer », l'écran de départ s'efface (s) avant que l'amorce ne démarre. */
const GATE_FADE = 0.18;

/** À la souris, le mur d'affiches et le tunnel suivent un peu le regard (x, y de -1 à 1). */
function paintLook(tilt: HTMLElement | null, tunnel: HTMLElement | null, x: number, y: number) {
    // Posé sur chaque élément, jamais par une variable du parent : elle recalculerait le style de tous ses enfants.
    if (tilt) tilt.style.transform = `rotateX(${(-y * 3.5).toFixed(2)}deg) rotateY(${(x * 5).toFixed(2)}deg)`;
    if (tunnel) tunnel.style.transform = `translate(calc(var(--imin) * ${(-x * 1.1).toFixed(2)}), calc(var(--imin) * ${(-y * 1.1).toFixed(2)}))`;
}

/**
 * Page 3.1, l'ouverture : « le tunnel du projecteur ». Au centre, la lampe ;
 * ses anneaux de lumière, aux couleurs de l'ambiance, grossissent jusqu'à
 * sortir de l'écran. L'amorce d'un vieux film compte de 5 à 1 par-dessus, puis
 * l'éclair : les affiches de l'année traversent la lumière, le mur des cinq
 * premières se pose et le titre claque. Un tap passe l'amorce.
 *
 * À l'ouverture du Wrapped (`gate`), un écran de départ vient avant tout,
 * comme chez Spotify : le titre au centre, sur la lampe, et « Commencer ». Ce
 * clic lance à la fois la musique (un vrai geste, que Safari sur iPhone exige
 * pour le son) et l'amorce. Le récit se met en lecture et passe seul à la
 * suite une fois l'écran allumé ; le bouton devient « Scène suivante » pour
 * ne pas attendre.
 *
 * Un seul arbre pour les trois temps : le tunnel ne renaît jamais, il change
 * seulement d'allure. Tout le mouvement est en CSS (`wrappedIntro.css`), hors
 * du fil principal et réglé par des délais : il reste fluide pendant que le
 * récit prépare ses images. Le code ne touche qu'à l'allure du tunnel et, à la
 * souris, au regard.
 */
export default function WrappedIntro({ data, countdown, gate = false, theme, onBegin, onLit, onStart }: {
    data: WrappedData;
    /** Attente (s) avant l'amorce, le temps du raccord d'entrée ; `null` : pas d'amorce (retour en arrière). */
    countdown: number | null;
    /** Ouverture du Wrapped : l'amorce attend « Commencer ». */
    gate?: boolean;
    /** Ambiance de la salle : elle donne ses couleurs au tunnel. */
    theme?: WrappedThemeId | null;
    /** « Commencer » touché sur l'écran d'attente : le récit se met en lecture. */
    onBegin?: () => void;
    /** Après « Commencer », l'écran vient de s'allumer : le récit peut passer seul à la suite. */
    onLit?: () => void;
    onStart: () => void;
}) {
    const { t } = useTranslation();
    const sound = useWrappedSound();
    const prefersReduced = Boolean(useReducedMotion());
    // Faux pendant le raccord vers une autre page : la page sort, puis disparaît (ou revient).
    const present = useIsPresent();
    // Figés au montage : l'amorce se joue une fois, même si un réglage change pendant le compte.
    const [plan] = useState(() => ({ start: countdown, reduced: prefersReduced, gate: gate && countdown !== null }));
    const [phase, setPhase] = useState<Phase>(plan.start === null ? 'lit' : plan.gate ? 'gate' : 'count');
    const waiting = phase === 'gate';
    // Lancée par « Commencer » de l'écran d'attente (une page revenue en arrière est `lit`).
    const begun = plan.gate && (phase === 'count' || phase === 'skip');
    // Pendant l'attente, un tap lance l'amorce ; pendant le compte, il la passe ; dès l'éclair, il change de page comme ailleurs.
    const [counting, setCounting] = useState(plan.start !== null);
    // L'amorce a fini de s'effacer : on la retire.
    const [done, setDone] = useState(plan.start === null);
    const startedAt = useRef(0);
    const timers = useRef<number[]>([]);
    const left = useRef(false);
    const lit = useRef(onLit);
    lit.current = onLit;
    // « Commencer » touché : l'écran de départ s'efface, puis l'amorce démarre.
    const [gateLeaving, setGateLeaving] = useState(false);
    const gateTimer = useRef(0);
    const end = plan.start === null ? LIT_LONG_AGO : wrappedCountdownEnd(plan.start, plan.reduced);
    // L'amorce tourne seulement en phase `count` : à l'ouverture, elle part au clic sur « Commencer ».
    const rolling = phase === 'count';

    // L'éclair et les affiches qui traversent l'écran ont fini : on les retire. Restés à
    // l'écran, invisibles, ils gardaient chacun leur calque ; sur téléphone, la carte
    // graphique en manquait ensuite pour le reste (trous noirs pendant les raccords).
    const [spent, setSpent] = useState(false);
    useEffect(() => {
        if (spent || waiting || phase === 'lit') return undefined;
        const timer = window.setTimeout(() => setSpent(true), ((phase === 'skip' ? 0 : end) + FLYBY_SPENT) * 1000);
        return () => window.clearTimeout(timer);
    }, [spent, waiting, phase, end]);

    useEffect(() => {
        if (plan.start === null || !rolling) return undefined;
        startedAt.current = performance.now();
        const list = timers.current;
        // Un tic par chiffre ; en mouvement réduit, l'amorce n'est qu'une image fixe.
        if (!plan.reduced) for (const at of wrappedCountdownTicks(plan.start)) list.push(window.setTimeout(() => wrappedHaptic('tick'), at * 1000));
        // Un coup franc à l'éclair.
        list.push(window.setTimeout(() => wrappedHaptic('reveal'), end * 1000));
        list.push(window.setTimeout(() => setCounting(false), end * 1000));
        list.push(window.setTimeout(() => setDone(true), (end + LEADER_FADE) * 1000));
        return () => {
            list.forEach(window.clearTimeout);
            list.length = 0;
        };
    }, [plan, end, rolling]);

    // Écran allumé après « Commencer » : le récit compte alors le temps de la page.
    useEffect(() => {
        if (begun && !counting && present) lit.current?.();
    }, [begun, counting, present]);

    // La page s'en va en plein compte (« Commencer », flèche) : l'amorce s'arrête net, sans
    // vibrer ni s'allumer derrière la page suivante. Si elle revient avant d'être partie
    // (retour pendant le raccord), l'écran est déjà allumé.
    useEffect(() => {
        if (!present) {
            left.current = true;
            timers.current.forEach(window.clearTimeout);
            timers.current.length = 0;
        } else if (left.current) {
            setPhase('lit');
            setCounting(false);
            setDone(true);
        }
    }, [present]);

    // L'attente ou le compte, sur la page affichée : les taps sont à l'amorce.
    const live = counting && present;

    // « Commencer » sur l'écran de départ : la musique part avec ce geste et le récit se met en
    // lecture ; l'écran s'efface, puis l'amorce démarre (pas derrière une autre page).
    const begin = () => {
        if (gateTimer.current) return;
        sound.unlock();
        onBegin?.();
        setGateLeaving(true);
        gateTimer.current = window.setTimeout(() => {
            if (!left.current) setPhase('count');
        }, plan.reduced ? 0 : GATE_FADE * 1000);
    };
    useEffect(() => () => window.clearTimeout(gateTimer.current), []);
    const beginRef = useRef(begin);
    beginRef.current = begin;

    // L'écran d'attente : Espace ou Entrée valent « Commencer » (avant le récit, qui changerait de page).
    useEffect(() => {
        if (!waiting || !present) return undefined;
        const onKey = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.repeat || event.defaultPrevented || (event.key !== ' ' && event.key !== 'Enter')) return;
            if (target?.closest('button,a,input,select,textarea,[contenteditable="true"]')) return;
            event.preventDefault();
            beginRef.current();
        };
        window.addEventListener('keydown', onKey, { capture: true });
        return () => window.removeEventListener('keydown', onKey, { capture: true });
    }, [waiting, present]);

    // Un tap pendant l'attente lance l'amorce ; pendant l'amorce, il allume tout de suite l'écran, sans changer de page.
    const skip = (event: MouseEvent<HTMLDivElement>) => {
        if (event.target instanceof Element && event.target.closest('button,a')) return;
        if (waiting) {
            begin();
            return;
        }
        // Minuteur en retard sur la lumière (fil principal chargé) : elle est déjà allumée, on ne la rallume pas.
        if (performance.now() - startedAt.current >= end * 1000) {
            setCounting(false);
            return;
        }
        timers.current.forEach(window.clearTimeout);
        timers.current.length = 0;
        wrappedHaptic('reveal');
        setPhase('skip');
        setCounting(false);
        setDone(true);
    };

    // « Commencer » est un geste : la musique part avec lui si le membre l'a choisie. Sur
    // l'écran d'attente, il lance l'amorce ; après, il passe directement à la suite.
    const start = () => {
        sound.unlock();
        if (waiting) begin();
        else onStart();
    };

    // L'allure du tunnel suit le film : calme en attendant, vive pendant l'amorce, un grand coup à
    // l'éclair, puis un rythme de croisière. Le tunnel change d'allure sans sauter.
    const tunnelRef = useRef<HTMLDivElement>(null);
    const rate = useRef(1);
    const pace = waiting ? 'wait' : counting ? 'roll' : phase === 'lit' ? 'rest' : 'burst';
    useEffect(() => {
        const tunnel = tunnelRef.current;
        if (plan.reduced || !tunnel) return undefined;
        let frame = 0, timer = 0;
        const ramp = (target: number, duration: number) => {
            window.cancelAnimationFrame(frame);
            const from = rate.current, started = performance.now();
            const tick = (now: number) => {
                const progress = duration ? Math.min(1, (now - started) / duration) : 1;
                rate.current = from + (target - from) * (1 - (1 - progress) ** 3);
                setWrappedTunnelRate(tunnel, rate.current);
                if (progress < 1) frame = window.requestAnimationFrame(tick);
            };
            if (from !== target) frame = window.requestAnimationFrame(tick);
        };
        if (pace === 'burst') {
            ramp(...PACE.burst);
            timer = window.setTimeout(() => ramp(...PACE.rest), BURST_HOLD);
        } else ramp(PACE[pace][0], pace === 'rest' ? 0 : PACE[pace][1]);
        return () => {
            window.cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [pace, plan.reduced]);

    // Le regard, à la souris seulement : il rejoint le pointeur en douceur, puis s'arrête. Quand la souris
    // sort de l'écran, il reste où il est : revenir au centre décalait tout le décor d'un coup.
    const tiltRef = useRef<HTMLDivElement>(null);
    const look = useRef({ x: 0, y: 0, toX: 0, toY: 0, frame: 0 });
    const lookAt = (x: number, y: number) => {
        const state = look.current;
        state.toX = x;
        state.toY = y;
        if (state.frame) return;
        const follow = () => {
            state.x += (state.toX - state.x) * 0.08;
            state.y += (state.toY - state.y) * 0.08;
            paintLook(tiltRef.current, tunnelRef.current, state.x, state.y);
            state.frame = Math.abs(state.toX - state.x) + Math.abs(state.toY - state.y) > 0.002 ? window.requestAnimationFrame(follow) : 0;
        };
        state.frame = window.requestAnimationFrame(follow);
    };
    const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'mouse') return;
        const box = event.currentTarget.getBoundingClientRect();
        if (box.width && box.height) lookAt((event.clientX - box.left) / box.width * 2 - 1, (event.clientY - box.top) / box.height * 2 - 1);
    };
    useEffect(() => {
        const state = look.current;
        return () => window.cancelAnimationFrame(state.frame);
    }, []);
    // Passée d'un tap, l'amorce laisse renaître le mur : il reprend le regard en cours.
    useLayoutEffect(() => {
        paintLook(tiltRef.current, tunnelRef.current, look.current.x, look.current.y);
    }, [phase, done]);

    // Les tailles de la page sont des centièmes de sa boîte : on la mesure, avant la première image puis à chaque changement.
    const rootRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        const measure = () => {
            const { width, height } = root.getBoundingClientRect();
            if (!width || !height) return;
            for (const [name, value] of [['--iw', width], ['--ih', height], ['--imin', Math.min(width, height)], ['--imax', Math.max(width, height)]] as const) root.style.setProperty(name, `${value / 100}px`);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(root);
        return () => observer.disconnect();
    }, []);

    const colors = useMemo(() => wrappedIntroColors(theme), [theme]);
    const [lean] = useState(() => wrappedLeanScreen({ coarse: window.matchMedia('(pointer: coarse)').matches, width: window.innerWidth, height: window.innerHeight }));
    // Les affiches du fond d'abord : sans relief (vieux navigateur), celles de devant restent devant.
    const wall = useMemo(() => wrappedIntroFan(data.topContent.length).sort((a, b) => Math.abs(b.offset) - Math.abs(a.offset)), [data.topContent.length]);
    // Ni défilé en mouvement réduit, ni au retour sur la page : l'écran y est déjà allumé.
    // Sur téléphone, on allège le vol (8 vignettes w185 au lieu de 16 w500) pour éviter le pic RAM/GPU à l'éclair.
    const flyers = useMemo(() => {
        if (plan.reduced || plan.start === null) return [];
        const list = wrappedIntroFlyby(data);
        if (!lean) return list;
        return list.filter((_, i) => i % 2 === 0).map(flyer => ({ ...flyer, src: flyer.src.replace('/w500/', '/w185/') }));
    }, [data, plan, lean]);
    // Elles se chargent pendant l'attente et l'amorce : à l'éclair, elles sont là.
    useEffect(() => {
        const images = [...new Set(flyers.map(flyer => flyer.src))].map(src => {
            const image = new Image();
            image.decoding = 'async';
            image.src = src;
            return image;
        });
        return () => images.forEach(image => image.removeAttribute('src'));
    }, [flyers]);

    const vars = {
        ...colors,
        '--intro-start': `${plan.start ?? 0}s`,
        '--intro-step': `${WRAPPED_COUNTDOWN_STEP}s`,
        // Passée d'un tap, la lumière s'allume tout de suite ; revenue, elle l'est depuis longtemps.
        // Ses éléments renaissent alors (clé `phase`) avec ce nouveau temps.
        '--intro-lit': `${phase === 'skip' ? 0 : phase === 'lit' ? LIT_LONG_AGO : end}s`,
    } as CSSProperties;
    // Le trait de lumière n'est posé qu'à l'éclair, le voile et le mur d'affiches qu'une fois
    // l'amorce effacée : en attente derrière le compte, ils occupaient chacun un calque de la
    // mémoire graphique pour rien (scintillement sur téléphone). Leur départ compte donc du
    // moment où ils sont posés, comme les affiches qui traversent l'écran.
    const fromFlash = phase === 'count' ? { '--intro-lit': '0s' } as CSSProperties : undefined;
    const fromLeaderGone = phase === 'count' ? { '--intro-lit': `${-LEADER_FADE}s` } as CSSProperties : undefined;
    const soundLabel = t(sound.enabled ? 'wrappedIntro.musicOff' : 'wrappedIntro.musicOn');
    const soundIcon = sound.enabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />;

    // Le récit laisse à l'attente et à l'amorce leurs taps (pas leurs touches : les flèches changent
    // toujours de page). Quittée en plein compte, la page se fige ; quittée allumée, elle finit son mouvement.
    return <div ref={rootRef} className="wrapped-intro" data-phase={phase} data-counting={counting ? 'true' : undefined} data-leaving={!present && counting ? 'true' : undefined}
        data-wrapped-own-tap={live ? 'true' : undefined} onClick={live ? skip : undefined}
        onPointerMove={plan.reduced ? undefined : onPointerMove} style={vars}>
        <WrappedStage label={t('wrappedStory.scenes.intro')} className="wrapped-intro-column" backdrop={<>
            <div className="wrapped-intro-ground" />
            <WrappedTunnel ref={tunnelRef} />
            {waiting && <div className="wrapped-intro-scrim" data-for="gate" />}
            {!done && <div className="wrapped-intro-scrim" data-for="count" />}
            {done && <div key={`veil-${phase}`} className="wrapped-intro-scrim" data-for="lit" style={fromLeaderGone} />}
            <div className="wrapped-intro-lamp" />
            {!counting && <div key={`flare-${phase}`} className="wrapped-intro-flare" style={fromFlash} />}
            {/* L'amorce est déjà là pendant l'attente, à l'arrêt : le projecteur est chargé. */}
            {!done && <div className="wrapped-intro-leader">
                <span className="wrapped-intro-cross" data-axis="x" />
                <span className="wrapped-intro-cross" data-axis="y" />
                <span className="wrapped-intro-circle" />
                <span className="wrapped-intro-circle" data-outer="" />
                <div className="wrapped-intro-perfs" data-side="left"><span /></div>
                <div className="wrapped-intro-perfs" data-side="right"><span /></div>
                <p className="wrapped-intro-mark" data-side="left">{t('wrappedIntro.leaderLeft', { year: data.year })}</p>
                <p className="wrapped-intro-mark" data-side="right">{t('wrappedIntro.leaderRight')}</p>
                <span className="wrapped-intro-sweep" />
                <span className="wrapped-intro-scratch" />
                <span className="wrapped-intro-scratch" data-second="" />
                <span className="wrapped-intro-flicker" />
                <p className="wrapped-intro-hint">
                    <span className="wrapped-intro-hint-touch">{t('wrappedIntro.skipTouch')}</span>
                    <span className="wrapped-intro-hint-click">{t('wrappedIntro.skipClick')}</span>
                </p>
            </div>}
            {/* Le film n'est monté qu'après « Commencer » : ses animations partent de ce moment. */}
            {!waiting && <div key={`scene-${phase}`} className="wrapped-intro-scene">
                {/* Posées à l'éclair seulement (leur départ compte donc de zéro) : pendant le compte, elles
                    ne faisaient qu'occuper la mémoire graphique. Les images sont déjà chargées plus haut. */}
                {phase !== 'lit' && !counting && !spent && flyers.map((flyer, index) => <img key={index} className="wrapped-intro-fly" src={flyer.src} alt="" decoding="async" draggable={false}
                    onLoad={event => event.currentTarget.setAttribute('data-ready', '')}
                    style={{ '--x': flyer.x, '--y': flyer.y, '--r': `${flyer.tilt}deg`, '--dl': `${flyer.delay}ms`, '--intro-lit': '0s' } as CSSProperties} />)}
                {done && <div className="wrapped-intro-arc" style={fromLeaderGone}>
                    <div ref={tiltRef} className="wrapped-intro-tilt">
                        {wall.map(slot => {
                            const item = data.topContent[slot.rank], side = Math.sign(slot.offset), place = WALL[Math.abs(slot.offset)];
                            return <div key={wrappedMediaKey(item)} className="wrapped-intro-slot" data-rank={slot.rank}
                                style={{
                                    '--tx': side * place.x, '--tz': place.z, '--ry': `${-side * place.turn}deg`, '--fr': `${(side || 1) * place.spin}deg`,
                                    '--shade': place.shade, '--d': Math.abs(slot.offset), '--n': slot.rank,
                                } as CSSProperties}>
                                <div className="wrapped-intro-card"><WrappedPoster item={item} shared={false} className="w-full" /></div>
                            </div>;
                        })}
                    </div>
                </div>}
            </div>}
            {/* Le dernier chiffre (1) est aussi l'image fixe du mouvement réduit. */}
            {!waiting && !done && <div className="wrapped-intro-digits">
                {WRAPPED_COUNTDOWN_DIGITS.map((digit, index) => <span key={digit} className="wrapped-intro-digit" style={{ '--i': index } as CSSProperties}>{digit}</span>)}
            </div>}
            {!waiting && !plan.reduced && phase !== 'lit' && !spent && <div key={`flash-${phase}`} className="wrapped-intro-flash" />}
            {!done && <div className="wrapped-intro-grain" data-live="" />}
            <div className="wrapped-intro-grain" />
        </>}>
            {/* L'écran de départ : rien du compte, un tap n'importe où (hors boutons) vaut « Commencer ». */}
            {waiting && <div className="wrapped-intro-gate" data-leaving={gateLeaving ? 'true' : undefined}>
                <p className="wrapped-intro-eyebrow">{t('wrappedIntro.presents')}</p>
                <h1 className="wrapped-intro-gate-title">{t('wrappedIntro.gateTitle', { year: data.year })}</h1>
                <p className="wrapped-intro-gate-caption">{t(sound.enabled ? 'wrappedIntro.gateCaption' : 'wrappedIntro.gateCaptionMuted')}</p>
                <div className="wrapped-intro-gate-actions">
                    <button type="button" className="wrapped-intro-pill" data-kind="main" onClick={start}>{t('wrappedStory.start')}</button>
                    <button type="button" className="wrapped-intro-pill" data-kind="quiet" data-wrapped-no-unlock onClick={sound.toggle}>{soundIcon}{soundLabel}</button>
                </div>
            </div>}
            {/* Le titre de l'écran allumé : caché pendant le compte, il entre après l'éclair. */}
            {!waiting && <div key={`copy-${phase}`} className="wrapped-intro-copy">
                <p className="wrapped-intro-eyebrow">{t('wrappedIntro.presents')}</p>
                <h1 className="wrapped-intro-title">
                    <span className="wrapped-intro-line"><span>{t('wrappedIntro.title')}</span></span>{' '}
                    <span className="wrapped-intro-year">{data.year}</span>
                </h1>
                <div className="wrapped-intro-below">
                    <p className="wrapped-intro-tagline">{t(`wrappedMotion.intro.${wrappedStoryMode(data)}`)}</p>
                    <div className="wrapped-intro-actions">
                        <button type="button" className="wrapped-intro-pill" data-kind="main" onClick={start}>{t(begun ? 'wrappedStory.next' : 'wrappedStory.start')}</button>
                        <button type="button" className="wrapped-intro-pill" data-kind="quiet" data-wrapped-no-unlock onClick={sound.toggle}>{soundIcon}{soundLabel}</button>
                        <button type="button" className="wrapped-intro-pill" data-kind="round" aria-label={soundLabel} data-wrapped-no-unlock onClick={sound.toggle}>{soundIcon}</button>
                    </div>
                </div>
            </div>}
        </WrappedStage>
    </div>;
}
