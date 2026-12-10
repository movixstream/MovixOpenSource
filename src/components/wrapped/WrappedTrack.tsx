import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedThemeId } from '@/types/wrapped';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { formatWrappedDuration, wrappedMediaKey } from '@/utils/wrappedPresentation';
import { WRAPPED_RACE_TIMES, WRAPPED_RUN_STAGES, wrappedRunFrame, wrappedRunKind, wrappedRunPanel, type WrappedRunKind } from '@/utils/wrappedRun';
import { wrappedThemeFor } from '@/utils/wrappedTheme';
import { wrappedTrackFinish, wrappedTrackMinutes, wrappedTrackRace } from '@/utils/wrappedTrack';
import type { WrappedRaceShot } from './film';
import { useWrappedBeatDelay, useWrappedSound } from './wrappedSoundContext';
import WrappedPage from './WrappedPage';
import WrappedPoster from './WrappedPoster';
import { wrappedRunScreen } from './wrappedRunAssets';
import './wrappedTrack.css';

/** Un titre se pose tel quel dans une phrase : React échappe déjà ce qu'il affiche. */
const RAW = { interpolation: { escapeValue: false } } as const;
const { from: T0, go: GO, lead: LEAD, finish: FINISH, to: END } = WRAPPED_RACE_TIMES;
/** De l'apparition de la grille au départ (s) : les affiches tombent, les feux s'allument un à un. */
const GRID_S = GO - T0;
/** Le carton du titre reste seul ce temps-là, raccord compris, avant que la grille n'apparaisse (s). */
const INTRO_S = 3;
/**
 * La course est écrite pour le film (six secondes, calées sur la musique). Sur
 * la page, la grille et le départ gardent leur rythme, mais la poursuite et le
 * duel passent à cette allure : douze mois en six secondes, qu'on a le temps de
 * suivre.
 */
export const WRAPPED_TRACK_CHASE_PACE = 0.5;
/** Allure de la course à l'instant `at` (secondes du film). */
const paceAt = (at: number) => (at >= LEAD && at < FINISH ? WRAPPED_TRACK_CHASE_PACE : 1);
/** Course rejouée : sa photo-finish reste à l'écran ce temps-là avant que le récit reparte (ms). */
const REPLAY_REST = 2400;
/** Entre deux images, jamais plus (ms) : un onglet resté caché ne fait pas sauter la course. */
const FRAME_MAX = 100;
/** Sous cette hauteur par ligne (px), le classement se passe des petites affiches. */
const ROW_SLIM = 34;
/** Au-delà de ce nombre de signes, la phrase du gagnant s'écrit plus petit. */
const VERDICT_LONG = 46;

/** `intro` : le carton du titre. `running` : la course se joue. `finished` : la photo est prise, le classement s'écrit. */
type Phase = 'intro' | 'running' | 'finished';

/**
 * Page 3.9, « La course » : la course du film de fin, jouée en direct. Les
 * affiches du top s'alignent sur une grille de nuit, cinq feux, « Partez ! »,
 * la piste file sous elles mois après mois, puis le ralenti et la
 * photo-finish. C'est le plan 3 du film (`film/race.ts`, rendus de
 * `brand/wrapped-run/`), peint sur une toile dans le cadrage de l'écran :
 * portrait sur un téléphone, paysage sur un ordinateur.
 *
 * La page ne fait que la mettre en scène : un carton de titre, le départ calé
 * sur un temps de la musique, puis le classement écrit à côté des deux
 * premiers (ou sous leurs pieds) et « Rejouer la course ». La course vit hors
 * de React : une seule boucle peint la toile à chaque image.
 */
export default function WrappedTrack({ data, onExplore, theme, suspended = false }: {
    data: WrappedData;
    onExplore: (active: boolean) => void;
    /** Ambiance du membre : la piste en prend la couleur. */
    theme?: WrappedThemeId | null;
    /** Récit suspendu (doigt posé, onglet caché, partage) : la course s'arrête sur son image. */
    suspended?: boolean;
}) {
    const { t, i18n } = useTranslation();
    const reduced = Boolean(useReducedMotion());
    const present = useIsPresent();
    const { beatDelay } = useWrappedSound();
    const race = useMemo(() => wrappedTrackRace(data), [data]);
    const finish = useMemo(() => (race ? wrappedTrackFinish(race) : null), [race]);
    const count = race?.months.length ?? 0;
    const rows = race?.runners.length ?? 0;
    const tone = useMemo(() => theme ?? wrappedThemeFor(data), [theme, data]);
    // Calé sur la musique : « Partez ! » tombe sur un temps.
    const goDelay = useWrappedBeatDelay(INTRO_S + GRID_S);

    const pageRef = useRef<HTMLElement>(null);
    const screenRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const probeRef = useRef<HTMLSpanElement>(null);
    const mounted = useRef(performance.now());
    // L'état de la course vit hors de React : la boucle le lit et l'écrit à chaque image.
    const engine = useRef({
        shot: null as WrappedRaceShot | null, ctx: null as CanvasRenderingContext2D | null,
        /** Secondes de course depuis l'apparition de la grille. */
        time: 0,
        /** La grille est apparue : la course a commencé (ou fini). */
        started: false,
        /** L'heure du départ est passée : il ne manque que les images. */
        due: false,
        finished: false, replaying: false, held: false,
        frame: 0, last: 0, start: 0, rest: 0,
    });

    const [kind, setKind] = useState<WrappedRunKind>(() => wrappedRunKind(window.innerWidth, window.innerHeight));
    // Sans animation, la page montre d'emblée l'arrivée.
    const [phase, setPhase] = useState<Phase>(reduced ? 'finished' : 'intro');
    // La toile est peinte et peut se montrer.
    const [ready, setReady] = useState(false);
    // Les images de la piste ne sont pas venues : la page donne le classement sur la nuit.
    const [failed, setFailed] = useState(false);
    const [slim, setSlim] = useState(false);

    const live = useRef({ present, reduced, suspended, failed, rows, onExplore, t, beatDelay });
    live.current = { present, reduced, suspended, failed, rows, onExplore, t, beatDelay };

    // Le récit s'arrête tant que la page le retient (images en retard, course rejouée), et repart quand elle le rend.
    const explore = useCallback((active: boolean) => {
        const state = engine.current;
        if (state.held === active) return;
        state.held = active;
        live.current.onExplore(active);
    }, []);

    const paint = useCallback((step?: number) => {
        const { shot, ctx, time } = engine.current;
        if (shot && ctx) shot.draw(ctx, Math.min(END, T0 + time), step);
    }, []);

    // Une image de la course. La boucle s'arrête d'elle-même une fois l'arrêt sur image posé.
    const tick = (now: number) => {
        const state = engine.current;
        state.frame = 0;
        const step = Math.min(FRAME_MAX, Math.max(0, now - state.last)) / 1000 * paceAt(T0 + state.time);
        state.last = now;
        state.time = Math.min(END - T0, state.time + step);
        paint(step || undefined);
        if (!state.finished && state.time >= FINISH - T0) {
            // La photo-finish : l'image se fige sous un seul éclair, le classement peut s'écrire.
            state.finished = true;
            setPhase('finished');
            if (live.current.present) wrappedHaptic('success');
            // Course rejouée : le récit attendait cette arrivée ; il la laisse voir, puis repart.
            if (state.replaying) {
                state.replaying = false;
                state.rest = window.setTimeout(() => { state.rest = 0; explore(false); }, REPLAY_REST);
            }
        }
        if (state.time < END - T0) state.frame = requestAnimationFrame(next => loop.current(next));
    };
    const loop = useRef(tick);
    loop.current = tick;
    const run = useCallback(() => {
        const state = engine.current, { present: shown, reduced: still, suspended: paused } = live.current;
        if (state.frame || !state.shot || !state.started || state.time >= END - T0 || !shown || still || paused) return;
        state.last = performance.now();
        state.frame = requestAnimationFrame(now => loop.current(now));
    }, []);
    const halt = useCallback(() => {
        const state = engine.current;
        if (state.frame) cancelAnimationFrame(state.frame);
        state.frame = 0;
    }, []);

    // Le départ : la grille apparaît, deux secondes plus tard les feux passent au vert.
    const begin = useCallback(() => {
        const state = engine.current;
        state.start = 0;
        // Les images sont en train d'être refaites (écran tourné) : la course partira dès qu'elles seront là.
        if (!state.shot) { state.due = true; state.started = false; return; }
        halt();
        state.time = 0;
        state.finished = false;
        state.started = true;
        paint();
        setPhase('running');
        // Le récit n'attendait que le départ ; une course rejouée le retient jusqu'à sa nouvelle arrivée.
        if (!state.replaying) explore(false);
        run();
    }, [halt, paint, explore, run]);

    // La place de l'image dans la page, et celle du classement ; tout se repose à chaque changement de taille.
    const measure = useCallback(() => {
        const page = pageRef.current, screen = screenRef.current, probe = probeRef.current;
        if (!page || !screen || !probe) return;
        const size = { width: page.offsetWidth, height: page.offsetHeight };
        if (!(size.width > 0) || !(size.height > 0)) return;
        const next = wrappedRunKind(size.width, size.height), stage = WRAPPED_RUN_STAGES[next];
        // La sonde porte les barres du récit et la marge de la page, en pixels.
        const bars = { top: probe.offsetWidth, bottom: probe.offsetHeight };
        const side = (probe.firstElementChild as HTMLElement | null)?.offsetWidth ?? 16;
        const frame = wrappedRunFrame(stage, size, bars);
        const column = Math.min(size.width - 2 * side, 560);
        // Sans piste, le classement prend le milieu de la page.
        const panel = live.current.failed
            ? { x: (size.width - column) / 2, y: bars.top, width: column, height: Math.max(0, size.height - bars.top - bars.bottom) }
            : wrappedRunPanel(stage, frame, size, bars, side);
        const vars: Record<string, number> = {
            '--run-x': frame.x, '--run-y': frame.y, '--run-w': frame.width, '--run-h': frame.height, '--run-u': frame.scale,
            '--run-panel-x': panel.x, '--run-panel-y': panel.y, '--run-panel-w': panel.width, '--run-panel-h': panel.height,
        };
        for (const [name, value] of Object.entries(vars)) page.style.setProperty(name, `${Math.round(value * 1e4) / 1e4}px`);
        screen.toggleAttribute('data-bleed-x', frame.bleedX);
        screen.toggleAttribute('data-bleed-y', frame.bleedY);
        setKind(next);
        // La phrase du gagnant et le bouton prennent leur part de la hauteur : le reste va aux lignes.
        const reserve = next === 'wide' ? 150 : 52;
        setSlim(live.current.rows > 0 && (panel.height - reserve) / live.current.rows < ROW_SLIM);
    }, []);
    useLayoutEffect(() => {
        measure();
        const page = pageRef.current;
        if (!page || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(page);
        return () => observer.disconnect();
    }, [measure, failed, rows]);

    // Les images de la course, dans le cadrage de l'écran. Le moteur est celui du film : il ne se charge qu'ici.
    // Le récit a déjà préparé cette course pendant la page d'avant (`holdWrappedRace`) : la page la reprend telle quelle.
    useEffect(() => {
        const canvas = canvasRef.current, state = engine.current;
        if (!race || !canvas) return undefined;
        const controller = new AbortController();
        let release: (() => void) | null = null;
        setReady(false);
        void (async () => {
            try {
                const film = await import('./film');
                if (controller.signal.aborted) return;
                const { layout } = WRAPPED_RUN_STAGES[kind];
                const { density } = wrappedRunScreen();
                const held = film.holdWrappedRace({ data, theme: tone, language: i18n.language, t: live.current.t, name: null, domain: '', density }, layout);
                release = held.release;
                const prepared = await held.shot;
                if (controller.signal.aborted) return;
                canvas.width = Math.round(layout.width * density);
                canvas.height = Math.round(layout.height * density);
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Toile indisponible');
                // Pendant le carton du titre, la toile est encore cachée : chaque image de la piste y passe une fois.
                await prepared.warm(ctx, controller.signal);
                if (controller.signal.aborted) return;
                state.shot = prepared;
                state.ctx = ctx;
                setFailed(false);
                setReady(true);
            } catch {
                if (!controller.signal.aborted) setFailed(true);
            }
        })();
        return () => {
            controller.abort();
            halt();
            state.shot = null;
            state.ctx = null;
            // La course reste prête un moment pour un retour en arrière ; elle rend sa mémoire d'elle-même.
            release?.();
            // Une toile vidée rend sa mémoire tout de suite.
            canvas.width = canvas.height = 0;
        };
    }, [race, data, tone, i18n.language, kind, halt]);

    // L'heure du départ, fixée à l'arrivée sur la page. Si les images tardent, le récit les attend.
    useEffect(() => {
        const state = engine.current;
        if (!race || reduced) return undefined;
        const timer = window.setTimeout(() => {
            state.due = true;
            if (state.shot) begin();
            else if (!live.current.failed) explore(true);
        }, Math.max(0, (goDelay - GRID_S) * 1000 - (performance.now() - mounted.current)));
        return () => window.clearTimeout(timer);
    }, [race, reduced, goDelay, begin, explore]);

    // Les images sont prêtes : la course part, reprend, ou montre son arrivée.
    useEffect(() => {
        const state = engine.current;
        if (!ready) return undefined;
        if (live.current.reduced) {
            state.time = END - T0;
            state.started = state.finished = true;
            paint();
            return undefined;
        }
        // Images refaites en cours de route (écran tourné) : la course reprend où elle en était.
        if (state.started) { paint(); run(); return undefined; }
        if (!state.due) return undefined;
        // Arrivées après l'heure : le départ se recale sur le prochain temps.
        state.start = window.setTimeout(begin, Math.max(0, live.current.beatDelay(GRID_S + 0.12) - GRID_S) * 1000);
        return () => { window.clearTimeout(state.start); state.start = 0; };
    }, [ready, begin, paint, run]);

    // Sans piste, ou sans animation : le classement tout de suite, et le récit n'attend plus rien.
    useEffect(() => {
        if (!failed && !reduced) return;
        const state = engine.current;
        halt();
        window.clearTimeout(state.start);
        state.start = 0;
        state.replaying = false;
        if (reduced && state.shot) {
            state.time = END - T0;
            state.started = state.finished = true;
            paint();
        }
        setPhase('finished');
        explore(false);
    }, [failed, reduced, halt, paint, explore]);

    // Doigt posé, onglet caché, page qui sort : la course s'arrête sur son image, puis reprend.
    useEffect(() => {
        if (suspended || !present) halt();
        else run();
    }, [suspended, present, halt, run]);

    useEffect(() => {
        const state = engine.current;
        return () => {
            window.clearTimeout(state.start);
            window.clearTimeout(state.rest);
            state.start = state.rest = 0;
        };
    }, []);

    // Rejouer : la course repart de la grille, sur un temps. Le récit attend la nouvelle arrivée.
    const replay = useCallback(() => {
        const state = engine.current;
        if (!state.shot || state.replaying || live.current.reduced) return;
        window.clearTimeout(state.rest);
        state.rest = 0;
        state.replaying = true;
        explore(true);
        setPhase('running');
        window.clearTimeout(state.start);
        state.start = window.setTimeout(begin, Math.max(0, live.current.beatDelay(GRID_S + 0.1) - GRID_S) * 1000);
    }, [begin, explore]);

    const runners = race?.runners ?? [];
    const finished = phase === 'finished';
    const duration = (minutes: number) => formatWrappedDuration(minutes, i18n.language);
    const winner = finish?.winner.item.title ?? '';
    const verdict = !finish ? '' : !finish.second ? t('wrappedTrack.finishSolo', { title: winner, ...RAW })
        : finish.margin > 0 ? t('wrappedTrack.finish', { title: winner, margin: duration(finish.margin), ...RAW })
            : t('wrappedTrack.finishTie', { title: winner, ...RAW });

    return <WrappedPage ref={pageRef} name="track" label={t('wrappedStory.scenes.race')} className="wrapped-track" data-kind={kind} data-phase={phase}
        data-shown={(ready && phase !== 'intro') || undefined} data-plain={failed || undefined} data-slim={slim || undefined}>
        <div className="wrapped-page-backdrop" aria-hidden="true">
            <div className="wrapped-track-night" />
            <div ref={screenRef} className="wrapped-track-screen"><canvas ref={canvasRef} /></div>
            <div className="wrapped-track-scrim" />
        </div>
        <header className="wrapped-track-card">
            <h2 className="wrapped-page-title wrapped-track-title">{t('wrappedTrack.title')}</h2>
            <p className="wrapped-page-caption wrapped-track-caption">{t('wrappedTrack.caption')}</p>
        </header>
        {race && <div className="wrapped-track-results" style={{ '--run-count': runners.length } as CSSProperties}>
            <p className="wrapped-track-verdict" role="status" data-long={verdict.length > VERDICT_LONG || undefined}>{finished && verdict && <span>{verdict}</span>}</p>
            {finished && <ol className="wrapped-track-list" aria-label={t('wrappedMotion.raceRanking')}>
                {runners.map((runner, place) => <li key={`${wrappedMediaKey(runner.item)}:${place}`} data-first={place === 0 || undefined} style={{ '--run-place': place } as CSSProperties}>
                    <b className="wrapped-track-row-rank" aria-hidden="true">{place + 1}</b>
                    <span className="wrapped-track-row-poster" aria-hidden="true"><WrappedPoster item={runner.item} shared={false} /></span>
                    <span className="wrapped-track-row-title">{runner.item.title}</span>
                    <span className="wrapped-track-row-time">{duration(wrappedTrackMinutes(runner, count))}</span>
                </li>)}
            </ol>}
            {finished && ready && !reduced && <button type="button" className="wrapped-track-replay" onClick={replay} aria-label={t('wrappedMotion.replayRace')} title={t('wrappedMotion.replayRace')}>
                <RotateCcw aria-hidden="true" /><span>{t('wrappedMotion.replayRace')}</span>
            </button>}
        </div>}
        <span ref={probeRef} className="wrapped-track-probe" aria-hidden="true"><i /></span>
    </WrappedPage>;
}
