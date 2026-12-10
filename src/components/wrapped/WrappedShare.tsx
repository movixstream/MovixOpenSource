import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, Copy, Download, Loader2, Play, Share2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { motion, useReducedMotion } from 'framer-motion';
import type { WrappedShareCache, WrappedShareFormat, WrappedThemeId } from '@/types/wrapped';
import type { WrappedTopContent } from '@/services/wrappedService';
import { WRAPPED_SHARE_CARD_SIZES, WRAPPED_SHARE_POSTER_BOXES, wrappedShareBlob } from '@/utils/wrappedShareCards';
import { WRAPPED_EASE_MORPH, WRAPPED_FRAME_ANIMATION } from '@/utils/wrappedMotion';
import { copyText } from '@/utils/clipboard';
import { saveWrappedFile, shareWrappedFile } from '@/utils/wrappedShareFile';
import type { WrappedFilmReel } from './useWrappedFilm';
import WrappedFilm from './WrappedFilm';
import WrappedThemePicker from './WrappedThemePicker';
import WrappedTilt from './WrappedTilt';
import WrappedPoster from './WrappedPoster';
import { WRAPPED_SHARE_ACTION as action, WRAPPED_SHARE_CHIP as chip, WRAPPED_SHARE_LINK as link } from './wrappedShareClasses';

/** Formats proposés, l'Affiche d'abord ; « Ta salle » seulement quand la salle et un titre existent. */
const FORMATS: readonly WrappedShareFormat[] = ['poster', 'story', 'top-five', 'ticket', 'room'];
/** Impression de l'affiche à sa première venue : durée, et attente de la fin du raccord de page. */
const PRINT_SECONDS = 2.6;
const PRINT_AFTER = 0.8;

/** Les deux faces de la dernière page : le film, ou les images à partager. */
export type WrappedShareView = 'film' | 'cards';

interface CardsProps {
    /** Données et images de la fin, gardées par le récit : un aller-retour ne redessine rien. */
    cache: WrappedShareCache;
    /** Format choisi, gardé lui aussi par le récit ; l'Affiche quand il n'est pas proposé. */
    format: WrappedShareFormat; onFormat: (format: WrappedShareFormat) => void;
    favorite?: WrappedTopContent; onDetails: () => void;
    theme?: WrappedThemeId; autoTheme?: WrappedThemeId; onTheme?: (id: WrappedThemeId) => void;
    /** La première image ne s'est pas encore imprimée depuis l'arrivée sur la page : elle le fait, une seule fois. */
    reveal?: boolean; onRevealed?: () => void;
}

/**
 * Dernière page du Wrapped. Le film de fin d'abord : il se lance seul et se
 * partage d'un bouton. Derrière « Mon affiche », les images à partager. Sans
 * film (images manquantes, animations réduites), les images viennent seules.
 */
export default function WrappedShare({ reel, view, onView, autoplay, onPlayed, active, onFilmProgress, ...cards }: CardsProps & {
    /** Le film de fin, préparé une page avant par le récit. */
    reel: WrappedFilmReel;
    view: WrappedShareView; onView: (view: WrappedShareView) => void;
    /** Le film n'a pas encore joué depuis l'arrivée sur la page. */
    autoplay: boolean; onPlayed: () => void;
    /** La page est devant : onglet visible, aucune feuille par-dessus. */
    active: boolean;
    onFilmProgress?: (part: number) => void;
}) {
    const { t } = useTranslation();
    const { data } = cards.cache;
    const mountedAt = useRef(performance.now());
    const text = [t('wrapped.shareTitle', { year: data.year }), data.watchTime, data.items[0]?.title, data.persona, `https://${data.domain}/wrapped/${data.year}`].filter(Boolean).join('\n');
    const failed = reel.status === 'failed';

    // Le film n'a pas pu se charger : les images prennent sa place, et « Mon film » le redemandera.
    useEffect(() => {
        if (!failed || view !== 'film') return;
        toast.error(t('wrappedFinish.filmError'));
        onView('cards');
    }, [failed, view, onView, t]);

    const copy = async () => {
        if (await copyText(text)) {
            toast.success(t('wrapped.textCopied'));
        } else {
            toast.error(t('wrapped.shareError'));
        }
    };

    if (view === 'film' && !failed) return <WrappedFilm reel={reel} year={data.year} text={text} autoplay={autoplay} onPlayed={onPlayed} active={active}
        onPoster={() => onView('cards')} onDetails={cards.onDetails} onCopy={copy} onProgress={onFilmProgress} theme={cards.theme} autoTheme={cards.autoTheme} onTheme={cards.onTheme} />;
    return <WrappedShareCards {...cards} text={text} onCopy={copy} since={mountedAt.current} onFilm={() => {
        if (failed) reel.retry();
        onView('film');
    }} />;
}

/** Les images à partager : l'Affiche, la story, le top 5, le billet, la salle. */
function WrappedShareCards({ cache, format: chosen, onFormat, favorite, onDetails, theme, autoTheme, onTheme, reveal = false, onRevealed, text, onCopy, since, onFilm }: CardsProps & {
    /** Texte joint au partage. */
    text: string; onCopy: () => void;
    /** Arrivée sur la page, à l'horloge de la page : l'impression attend la fin du raccord. */
    since: number;
    onFilm: () => void;
}) {
    const { t } = useTranslation();
    const reduced = useReducedMotion();
    const { data } = cache;
    const [moreOpen, setMoreOpen] = useState(false);
    const moreId = useId();
    const titleId = useId();
    const [retry, setRetry] = useState(0);
    const [preview, setPreview] = useState<{ format: WrappedShareFormat; url: string; blob: Blob } | null>(null);
    const [failed, setFailed] = useState(false);
    const [print, setPrint] = useState<{ url: string; delay: number } | null>(null);
    const formats = FORMATS.filter(value => value !== 'room' || Boolean(data.room && data.items.length));
    const format = formats.includes(chosen) ? chosen : 'poster';
    const ready = preview?.format === format ? preview : null;
    const printing = Boolean(ready && print?.url === ready.url);
    const filename = `movix-wrapped-${data.year}-${format}.png`;
    const printed = useRef(false);
    const revealing = useRef(false);
    revealing.current = reveal && !reduced;
    const revealed = useRef(onRevealed);
    revealed.current = onRevealed;

    useEffect(() => {
        let cancelled = false;
        let url: string | null = null;
        setPreview(null);
        setFailed(false);
        wrappedShareBlob(cache, format).then(blob => {
            if (cancelled) return;
            url = URL.createObjectURL(blob);
            // La première image s'imprime, dans le même rendu que son apparition.
            if (revealing.current && !printed.current) {
                printed.current = true;
                setPrint({ url, delay: Math.max(0, PRINT_AFTER - (performance.now() - since) / 1000) });
                revealed.current?.();
            }
            setPreview({ format, url, blob });
        }).catch(() => {
            if (!cancelled) setFailed(true);
        });
        return () => {
            cancelled = true;
            if (url) URL.revokeObjectURL(url);
        };
    }, [cache, format, retry, since]);

    // Filet de sécurité : l'impression se termine même si la fin d'animation n'arrive jamais.
    useEffect(() => {
        if (!print) return;
        const timer = window.setTimeout(() => setPrint(null), (print.delay + PRINT_SECONDS) * 1000 + 300);
        return () => window.clearTimeout(timer);
    }, [print]);

    const choose = (value: WrappedShareFormat) => {
        onFormat(value);
        setPrint(null);
    };

    const share = async () => {
        if (!ready) return;
        try {
            const outcome = await shareWrappedFile({ blob: ready.blob, name: filename, type: 'image/png', title: t('wrapped.shareTitle', { year: data.year }), text });
            if (outcome === 'downloaded') toast.success(t('wrapped.imageShareFallback'));
            else if (outcome === 'unavailable') toast.error(t('wrapped.appSaveUnavailable'));
        } catch {
            toast.error(t('wrapped.shareError'));
        }
    };

    // Dans l'application, un téléchargement ne produit aucun fichier : le dire plutôt que de ne rien faire.
    const save = () => {
        if (ready && !saveWrappedFile(ready.blob, filename)) toast.error(t('wrapped.appSaveUnavailable'));
    };

    // L'affiche volante se pose sur le rectangle exact où le PNG peint le n°1 ; le billet et la salle n'en ont pas.
    const cardSize = WRAPPED_SHARE_CARD_SIZES[format];
    const posterBox = format === 'ticket' || format === 'room' ? null : WRAPPED_SHARE_POSTER_BOXES[format];
    const left = (posterBox?.x ?? 0) / cardSize.width * 100, top = (posterBox?.y ?? 0) / cardSize.height * 100;
    const right = left + (posterBox?.width ?? 0) / cardSize.width * 100, bottom = top + (posterBox?.height ?? 0) / cardSize.height * 100;
    const posterPosition = { left: `${left}%`, top: `${top}%`, width: `${right - left}%`, height: `${bottom - top}%` };
    // La photo peinte dans le PNG s'efface sous l'affiche volante, aussi au retour.
    const posterCutout = posterBox ? `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${left}% ${top}%, ${left}% ${bottom}%, ${right}% ${bottom}%, ${right}% ${top}%, ${left}% ${top}%)` : 'none';
    const printDelay = printing && print ? { animationDelay: `${print.delay.toFixed(2)}s` } : undefined;

    return (
        <section className="wrapped-share" data-view="cards" aria-labelledby={titleId}>
            {/* Le titre reste lu sur téléphone ; il s'affiche à côté de l'image sur un écran large. */}
            <header className="wrapped-share-header sr-only">
                <h2 id={titleId} className="wrapped-heading font-['Archivo_Black'] leading-[1.06] tracking-[-0.035em]">{t('wrappedFinish.closingTitle')}</h2>
                <p className="mt-4 max-w-md text-sm leading-relaxed text-white/60">{t('wrappedFinish.shareCaption')}</p>
            </header>
            {/* Centrée sans étirement : la carte garde son format même quand la colonne est plus haute. */}
            <div className="wrapped-share-stage flex w-full items-center justify-center" aria-busy={!ready && !failed}>
                <div data-wrapped-card data-format={format} className="wrapped-share-preview group relative" style={{ '--wrapped-poster-cutout': posterCutout } as CSSProperties}>
                    <WrappedTilt surfaceClassName="absolute inset-0" className="h-full w-full">
                        {/* L'ombre vit à part : le masque de l'impression la couperait. */}
                        <div aria-hidden="true" className={`pointer-events-none absolute inset-0 rounded-lg shadow-[0_24px_48px_rgba(0,0,0,0.45)] transition-opacity duration-500 ${ready && !printing ? 'opacity-100' : 'opacity-0'}`} />
                        {ready ? <motion.img {...WRAPPED_FRAME_ANIMATION} data-wrapped-card-preview key={ready.url} src={ready.url} alt={t('wrappedStory.previewAlt', { year: data.year })}
                            initial={reduced || printing ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : 0.16, ease: [...WRAPPED_EASE_MORPH] }}
                            onAnimationEnd={event => { if (event.animationName === 'wrapped-print') setPrint(null); }} style={printDelay}
                            className={`relative h-full w-full rounded-lg object-contain group-data-[wrapped-flight=true]:[clip-path:var(--wrapped-poster-cutout)] ${printing ? 'wrapped-print' : ''}`} /> : failed ? (
                            <div className="relative space-y-3 p-5" role="alert">
                                <p>{t('wrapped.shareError')}</p>
                                <button type="button" onClick={() => setRetry(value => value + 1)} className="min-h-11 underline underline-offset-4">{t('wrappedStory.retry')}</button>
                            </div>
                        ) : <p className="relative flex h-full items-center justify-center gap-2 p-5 text-sm text-white/80" role="status"><Loader2 className="h-5 w-5 text-white opacity-80 motion-safe:animate-spin" aria-hidden="true" />{t('wrapped.generatingImage')}</p>}
                        {favorite && posterBox && <WrappedPoster key={format} item={favorite} className="pointer-events-none absolute" style={posterPosition} settle={Boolean(ready && !printing) || failed} />}
                        {printDelay && <div aria-hidden="true" className="wrapped-print-head" style={printDelay} />}
                    </WrappedTilt>
                </div>
            </div>
            <div className="wrapped-share-controls flex w-full flex-col items-center" data-wrapped-interactive>
                <div className="wrapped-share-formats mt-5 flex flex-wrap justify-center gap-2" role="group" aria-label={t('wrapped.shareFormatsTitle')}>
                    {formats.map(value => <button key={value} type="button" aria-pressed={format === value} onClick={() => choose(value)}
                        className={`${chip} ${format === value ? 'bg-[var(--wrapped-paper)] text-[var(--wrapped-ink)]' : 'bg-white/10 text-white hover:bg-white/[0.16]'}`}>
                        {t(`wrappedStory.formats.${value}`)}
                        {value === 'room' && <span className="rounded-full bg-[var(--wrapped-highlight)] px-1.5 py-0.5 text-[10px] font-extrabold uppercase leading-none tracking-[0.04em] text-[#1a1308]">{t('wrappedFinish.new')}</span>}
                    </button>)}
                </div>
                <div className="mt-4 grid w-full max-w-[22rem] grid-cols-2 gap-2.5">
                    <button type="button" onClick={share} disabled={!ready} className={`${action} bg-[var(--wrapped-paper)] text-[var(--wrapped-ink)] hover:bg-white`}><Share2 className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />{t('wrappedStory.share')}</button>
                    <button type="button" onClick={save} disabled={!ready} className={`${action} bg-white/[0.12] text-white hover:bg-white/20`}><Download className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />{t('wrappedFinish.save')}</button>
                </div>
                <div className="wrapped-share-links mt-2 flex flex-wrap items-center justify-center gap-x-5">
                    <button type="button" onClick={onFilm} className={`${link} text-white`}><Play className="h-3.5 w-3.5 shrink-0 fill-current" aria-hidden="true" />{t('wrappedFinish.myFilm')}</button>
                    <button type="button" onClick={onDetails} className={`${link} text-white/80`}>{t('wrappedFinish.allNumbers')}</button>
                    <button type="button" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen(value => !value)} className={`${link} text-white/80`}>
                        {t('wrappedFinish.more')}<ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${moreOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                </div>
                <div id={moreId} hidden={!moreOpen} className="w-full max-w-md space-y-2 pt-1">
                    {theme && onTheme && <WrappedThemePicker value={theme} auto={autoTheme || theme} onChange={onTheme} />}
                    <button type="button" onClick={onCopy} className={`${link} font-semibold text-white/80`}><Copy className="h-4 w-4 shrink-0" aria-hidden="true" />{t('wrapped.copyText')}</button>
                </div>
            </div>
        </section>
    );
}
