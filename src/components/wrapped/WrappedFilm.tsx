import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Download, Loader2, RotateCcw, Share2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useReducedMotion } from 'framer-motion';
import type { WrappedThemeId } from '@/types/wrapped';
import { wrappedFilmClock } from '@/utils/wrappedFilmClock';
import { baseMimeType, saveWrappedFile, shareWrappedFile } from '@/utils/wrappedShareFile';
import { playWrappedFilm, wrappedFilmRecorderMime, type WrappedFilmFile, type WrappedFilmRun } from './film/player';
import type { WrappedFilmReel } from './useWrappedFilm';
import { useWrappedSound } from './wrappedSoundContext';
import WrappedThemePicker from './WrappedThemePicker';
import { WRAPPED_SHARE_ACTION as action, WRAPPED_SHARE_CHIP as chip, WRAPPED_SHARE_LINK as link } from './wrappedShareClasses';

/** Entrée de la page, en millisecondes : le film attend qu'elle soit posée. */
const ENTRANCE_MS = 900;

/** La feuille de partage du système accepte ce fichier. */
function canShareFile(file: WrappedFilmFile): boolean {
    // Les deux fonctions manquent sur bien des navigateurs, quoi qu'en disent leurs types.
    const system: { share?: unknown; canShare?: (data: { files: File[] }) => boolean } = navigator;
    try {
        return typeof system.share === 'function' && Boolean(system.canShare?.({ files: [new File([file.blob], `film.${file.extension}`, { type: baseMimeType(file.mime) })] }));
    } catch {
        return false;
    }
}

/**
 * Le film de fin, « la bande-annonce de ton année », et ses deux boutons. Il
 * se lance seul à l'arrivée et s'enregistre pendant qu'il joue : à la fin,
 * « Partager mon film » est prêt. Sur un téléphone il prend toute la hauteur,
 * puis laisse la place aux boutons quand il s'achève.
 */
export default function WrappedFilm({ reel, year, text, autoplay, onPlayed, active, onPoster, onDetails, onCopy, onProgress, theme, autoTheme, onTheme }: {
    reel: WrappedFilmReel;
    year: number;
    /** Texte joint au partage. */
    text: string;
    /** Le film n'a pas encore joué depuis l'arrivée sur la page : il se lance seul. */
    autoplay: boolean;
    /** Un passage est allé au bout. */
    onPlayed: () => void;
    /** La page est devant : onglet visible, aucune feuille par-dessus. */
    active: boolean;
    onPoster: () => void;
    onDetails: () => void;
    onCopy: () => void;
    /** Part du film jouée, de 0 à 1 : la barre du récit la montre. */
    onProgress?: (part: number) => void;
    theme?: WrappedThemeId; autoTheme?: WrappedThemeId; onTheme?: (id: WrappedThemeId) => void;
}) {
    const { t } = useTranslation();
    const reduced = useReducedMotion();
    const sound = useWrappedSound();
    const host = useRef<HTMLDivElement>(null);
    const fill = useRef<HTMLSpanElement>(null);
    const run = useRef<WrappedFilmRun | null>(null);
    const ticket = useRef(0);
    const mountedAt = useRef(performance.now());
    const [phase, setPhase] = useState<'idle' | 'waiting' | 'playing'>('idle');
    /** Le passage en cours s'enregistre. */
    const [taping, setTaping] = useState(false);
    /** Ce que le membre attend du passage en cours. */
    const [asked, setAsked] = useState<'share' | 'save' | null>(null);
    const starts = autoplay && !reduced;
    /** Les boutons sont dépliés ; sur un téléphone ils attendent la fin du premier passage. */
    const [settled, setSettled] = useState(!starts);
    const [moreOpen, setMoreOpen] = useState(false);
    const moreId = useId();
    const titleId = useId();
    const canRecord = useMemo(() => wrappedFilmRecorderMime() !== null, []);
    const { film, canvas, meta } = reel;
    const seconds = Math.round(wrappedFilmClock(meta, film?.duration ?? 22).duration);
    // Un fichier sans musique ne se partage que si un passage lancé par un geste n'a pas fait mieux.
    const good = reel.file && (reel.file.sound || reel.gestured) ? reel.file : null;
    const busy = taping && phase !== 'idle';

    const deliver = async (kind: 'share' | 'save', file: WrappedFilmFile) => {
        const name = `movix-wrapped-${year}.${file.extension}`;
        // Dans l'application, un téléchargement ne produit aucun fichier : le dire plutôt que de ne rien faire.
        if (kind === 'save') {
            if (!saveWrappedFile(file.blob, name)) toast.error(t('wrapped.appSaveUnavailable'));
            return;
        }
        try {
            const outcome = await shareWrappedFile({ blob: file.blob, name, type: file.mime, title: t('wrapped.shareTitle', { year }), text });
            if (outcome === 'downloaded') toast.success(t('wrappedFinish.filmShareFallback'));
            else if (outcome === 'unavailable') toast.error(t('wrapped.appSaveUnavailable'));
        } catch {
            toast.error(t('wrapped.shareError'));
        }
    };
    // Lus au moment où un passage en a besoin : couper le son en route ne relance pas le film.
    const live = useRef({ sound, reel, onPlayed, onProgress, deliver, t, starts, good });
    live.current = { sound, reel, onPlayed, onProgress, deliver, t, starts, good };

    const play = useCallback((options: { record: boolean; gesture: boolean; delay?: number; then?: 'share' | 'save' }) => {
        const source = live.current.reel;
        if (!source.film || !source.canvas) return;
        const mine = ++ticket.current;
        run.current?.stop();
        run.current = null;
        setPhase('waiting');
        setTaping(options.record);
        setAsked(options.then ?? null);
        fill.current?.style.setProperty('--wrapped-reel-part', '0');
        live.current.onProgress?.(0);
        const clock = wrappedFilmClock(source.meta, source.film.duration);
        const called = performance.now();
        // Appelé dans le geste, s'il y en a un : le navigateur laisse alors partir la musique.
        void live.current.sound.film({ duration: clock.start + clock.duration, gesture: options.gesture }).catch(() => null).then(session => {
            if (mine !== ticket.current || !source.film || !source.canvas) {
                session?.end();
                return;
            }
            const pass = playWrappedFilm({
                canvas: source.canvas, film: source.film, meta: source.meta, sound: session, record: options.record, onBeat: true, slow: source.slow,
                delay: Math.max(0, (options.delay ?? 0) - (performance.now() - called)),
                onStart: () => { if (mine === ticket.current) setPhase('playing'); },
                onProgress: part => {
                    if (mine !== ticket.current) return;
                    fill.current?.style.setProperty('--wrapped-reel-part', part.toFixed(3));
                    live.current.onProgress?.(part);
                },
            });
            run.current = pass;
            void pass.done.then(outcome => {
                // Un autre passage l'a remplacé, ou la page est partie : son issue ne compte plus.
                if (mine !== ticket.current) return;
                run.current = null;
                source.keep(outcome, options.gesture);
                setPhase('idle');
                setTaping(false);
                setAsked(null);
                if (!outcome.finished) return;
                setSettled(true);
                live.current.onPlayed();
                if (!options.then) return;
                if (!outcome.file) toast.error(live.current.t('wrapped.shareError'));
                // Le geste du membre a expiré pendant le film : la feuille de partage demande un second appui.
                else if (options.then === 'share' && canShareFile(outcome.file)) toast.success(live.current.t('wrappedFinish.filmReady'));
                else void live.current.deliver(options.then, outcome.file);
            });
        });
    }, []);

    // La toile du film vit hors de React : la page la pose, et la retrouve telle quelle au retour.
    useLayoutEffect(() => {
        const box = host.current;
        if (!box || !canvas) return;
        canvas.className = 'block h-full w-full';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', live.current.t('wrappedFinish.filmAlt', { year }));
        box.append(canvas);
        return () => canvas.remove();
    }, [canvas, year]);

    // Déjà vu (retour de « Tous mes chiffres ») : la toile montre le carton final.
    useLayoutEffect(() => {
        if (!film || !canvas || live.current.starts) return;
        const ctx = canvas.getContext('2d');
        if (ctx) film.draw(ctx, wrappedFilmClock(live.current.reel.meta, film.duration).written);
    }, [film, canvas]);
    // Et la barre du récit est pleine. Après la mise en page : le récit vient de la remettre à zéro pour sa page.
    useEffect(() => {
        if (film && !live.current.starts) live.current.onProgress?.(1);
    }, [film]);

    // Tout passage s'arrête quand la page n'est plus devant ou que le film change : son fichier serait troué.
    useEffect(() => () => {
        ticket.current += 1;
        run.current?.stop();
        run.current = null;
        setPhase('idle');
        setTaping(false);
        setAsked(null);
    }, [active, film]);

    useEffect(() => {
        if (!active || !film || !starts) return;
        // Un fichier déjà bon (retour de « Mon affiche ») : le film rejoue sans se réenregistrer.
        play({ record: canRecord && !live.current.good, gesture: false, delay: ENTRANCE_MS - (performance.now() - mountedAt.current) });
    }, [active, film, starts, canRecord, play]);

    const share = () => {
        if (busy) return;
        if (good) void deliver('share', good);
        else play({ record: true, gesture: true, then: 'share' });
    };
    const save = () => {
        if (busy) return;
        if (good) void deliver('save', good);
        else play({ record: true, gesture: true, then: 'save' });
    };
    const replay = () => play({ record: canRecord && !good, gesture: true });
    // Pendant le premier passage, toucher le film fait venir les boutons ; ensuite, il le relance.
    const touch = () => {
        if (!settled) setSettled(true);
        else if (phase === 'idle') replay();
    };

    return (
        <section className="wrapped-share" data-view="film" data-settled={settled} aria-labelledby={titleId}>
            {/* Le titre reste lu sur téléphone ; il s'affiche à côté du film sur un écran large. */}
            <header className="wrapped-share-header sr-only">
                <h2 id={titleId} className="wrapped-heading font-['Archivo_Black'] leading-[1.06] tracking-[-0.035em]">{t('wrappedFinish.filmTitle')}</h2>
                <p className="mt-4 max-w-md text-sm leading-relaxed text-white/60">{t('wrappedFinish.filmCaption', { count: seconds })}</p>
            </header>
            <div className="wrapped-share-stage flex w-full items-center justify-center" aria-busy={reel.status !== 'ready'}>
                <div className="wrapped-reel" data-wrapped-interactive>
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-black shadow-[0_24px_48px_rgba(0,0,0,0.45)]" />
                    <div ref={host} className="absolute inset-0 overflow-hidden rounded-lg" />
                    {reel.status !== 'ready'
                        ? <p className="absolute inset-0 flex items-center justify-center gap-2 p-5 text-sm text-white/80" role="status"><Loader2 className="h-5 w-5 text-white opacity-80 motion-safe:animate-spin" aria-hidden="true" />{t('wrappedFinish.filmLoading')}</p>
                        : (!settled || phase === 'idle') && <button type="button" onClick={touch} aria-label={t(settled ? 'wrappedFinish.replayFilm' : 'wrappedFinish.showButtons')}
                            className="absolute inset-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" />}
                </div>
            </div>
            <div className="wrapped-reel-fold" data-wrapped-interactive>
                <div className="wrapped-share-controls flex w-full flex-col items-center px-1 pb-1">
                    <div className={`mt-4 grid w-full max-w-[24rem] gap-2.5 ${canRecord ? 'grid-cols-[1.35fr_1fr]' : 'grid-cols-1'}`}>
                        {canRecord && <button type="button" onClick={share} aria-disabled={busy} aria-busy={busy}
                            className={`${action} relative overflow-hidden ${busy ? 'cursor-default bg-white/[0.14] text-white active:scale-100' : 'bg-[var(--wrapped-paper)] text-[var(--wrapped-ink)] hover:bg-white'}`}>
                            {/* Le bouton se remplit pendant que le film s'enregistre. */}
                            <span ref={fill} aria-hidden="true" className={`wrapped-reel-fill ${busy ? 'opacity-100' : 'opacity-0'}`} />
                            <span className="relative flex items-center gap-2 whitespace-nowrap">
                                {asked ? <Loader2 className="h-[18px] w-[18px] shrink-0 motion-safe:animate-spin" aria-hidden="true" /> : <Share2 className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />}
                                {t(asked ? 'wrappedFinish.filmPreparing' : 'wrappedFinish.shareFilm')}
                            </span>
                        </button>}
                        <button type="button" onClick={onPoster} className={`${action} whitespace-nowrap ${canRecord ? 'bg-white/[0.12] text-white hover:bg-white/20' : 'bg-[var(--wrapped-paper)] text-[var(--wrapped-ink)] hover:bg-white'}`}>{t('wrappedFinish.myPoster')}</button>
                    </div>
                    <div className="wrapped-share-links mt-2 flex flex-wrap items-center justify-center gap-x-5">
                        <button type="button" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen(value => !value)} className={`${link} text-white/80`}>
                            {t('wrappedFinish.more')}<ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${moreOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                        </button>
                    </div>
                    <div id={moreId} hidden={!moreOpen} className="w-full max-w-md space-y-2 pt-1">
                        <div className="wrapped-share-formats flex flex-wrap justify-center gap-2">
                            <button type="button" onClick={replay} disabled={!film} className={`${chip} bg-white/10 text-white hover:bg-white/[0.16] disabled:opacity-40`}><RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />{t('wrappedFinish.replayFilm')}</button>
                            {canRecord && <button type="button" onClick={save} disabled={!film || busy} className={`${chip} bg-white/10 text-white hover:bg-white/[0.16] disabled:opacity-40`}><Download className="h-4 w-4 shrink-0" aria-hidden="true" />{t('wrappedFinish.saveFilm')}</button>}
                        </div>
                        <div className="wrapped-share-links flex flex-wrap items-center justify-center gap-x-5">
                            <button type="button" onClick={onDetails} className={`${link} text-white`}>{t('wrappedFinish.allNumbers')}</button>
                            <button type="button" onClick={onCopy} className={`${link} font-semibold text-white/80`}><Copy className="h-4 w-4 shrink-0" aria-hidden="true" />{t('wrapped.copyText')}</button>
                        </div>
                        {theme && onTheme && <WrappedThemePicker value={theme} auto={autoTheme || theme} onChange={onTheme} />}
                    </div>
                </div>
            </div>
        </section>
    );
}
