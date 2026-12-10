import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Download, Link2, Loader2, Lock, Share2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { copyText } from '@/utils/clipboard';
import { generateWrappedPageCard, type WrappedPageCard, type WrappedPageCardFormat } from '@/utils/wrappedPageCard';
import { saveWrappedFile, shareWrappedFile } from '@/utils/wrappedShareFile';

const SHEET_EASE = [0.32, 0.72, 0, 1] as const;

/**
 * Feuille « Partager cette page » : aperçu de l'image, format Story ou carré,
 * puis partage, enregistrement ou lien. Le reste du Wrapped est rendu inerte
 * par son parent tant qu'elle est ouverte ; Échap la ferme.
 */
export default function WrappedPageShare({ card, slug, link, onClose }: {
    card: WrappedPageCard;
    /** Nom de la page dans le fichier enregistré. */
    slug: string;
    link: string;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const reduced = useReducedMotion();
    const titleId = useId();
    const panelRef = useRef<HTMLElement | null>(null);
    const [format, setFormat] = useState<WrappedPageCardFormat>('story');
    const [retry, setRetry] = useState(0);
    const [preview, setPreview] = useState<{ format: WrappedPageCardFormat; url: string; blob: Blob } | null>(null);
    const [failed, setFailed] = useState(false);
    const cache = useMemo(() => ({ card, blobs: new Map<WrappedPageCardFormat, Promise<Blob>>() }), [card]);
    const ready = preview?.format === format ? preview : null;
    const filename = `movix-wrapped-${card.year}-${slug}-${format}.png`;

    useEffect(() => {
        panelRef.current?.focus({ preventScroll: true });
    }, []);

    useEffect(() => {
        let cancelled = false;
        let url: string | null = null;
        setPreview(null);
        setFailed(false);
        let promise = cache.blobs.get(format);
        if (!promise) {
            promise = generateWrappedPageCard(cache.card, format);
            cache.blobs.set(format, promise);
        }
        promise.then(blob => {
            if (cancelled) return;
            url = URL.createObjectURL(blob);
            setPreview({ format, url, blob });
        }).catch(() => {
            cache.blobs.delete(format);
            if (!cancelled) setFailed(true);
        });
        return () => {
            cancelled = true;
            if (url) URL.revokeObjectURL(url);
        };
    }, [cache, format, retry]);

    const share = async () => {
        if (!ready) return;
        try {
            const outcome = await shareWrappedFile({ blob: ready.blob, name: filename, type: 'image/png', title: t('wrapped.shareTitle', { year: card.year }), text: t('wrappedStage.shareText', { kicker: card.kicker, value: card.value, url: link }) });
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

    const copy = async () => {
        if (await copyText(link)) toast.success(t('wrappedStage.linkCopied'));
        else toast.error(t('wrapped.shareError'));
    };

    const action = 'flex min-h-[4.25rem] flex-col items-center justify-center gap-1.5 rounded-2xl px-2 text-xs font-semibold transition-[background-color,transform] duration-150 active:scale-[0.97] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:active:scale-100';

    return <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6">
        <motion.div aria-hidden="true" className="absolute inset-0 bg-black/65" onClick={onClose}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.2 }} />
        <motion.section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
            initial={reduced ? { opacity: 0 } : { transform: 'translateY(100%)' }}
            animate={reduced ? { opacity: 1 } : { transform: 'translateY(0%)' }}
            exit={reduced ? { opacity: 0 } : { transform: 'translateY(100%)' }}
            transition={{ duration: reduced ? 0.15 : 0.36, ease: [...SHEET_EASE] }}
            className="relative max-h-[100dvh] w-full sm:max-h-[calc(100dvh-3rem)] max-w-[30rem] overflow-y-auto rounded-t-[1.75rem] bg-[var(--wrapped-night)] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2.5 text-[var(--wrapped-paper)] shadow-[0_-24px_64px_rgba(0,0,0,0.5)] outline-none sm:rounded-[1.75rem] sm:pb-5">
            <div aria-hidden="true" className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25 sm:hidden" />
            <header className="flex items-center justify-between gap-3">
                <h2 id={titleId} className="text-base font-bold">{t('wrappedStage.sharePage')}</h2>
                <button type="button" onClick={onClose} aria-label={t('wrappedStage.close')} className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"><X className="h-5 w-5" aria-hidden="true" /></button>
            </header>
            <div className="mt-2 flex justify-center">
                <div aria-busy={!ready && !failed} className={`relative overflow-hidden rounded-xl bg-black/30 shadow-[0_18px_40px_rgba(0,0,0,0.35)] ${format === 'story' ? 'aspect-[9/16] h-[min(42dvh,400px)]' : 'aspect-square h-[min(30dvh,300px)]'}`}>
                    {ready ? <img src={ready.url} alt={t('wrappedStage.preview', { title: card.kicker })} className="h-full w-full object-cover" /> : failed ? <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm">
                        <p>{t('wrapped.shareError')}</p>
                        <button type="button" onClick={() => setRetry(value => value + 1)} className="min-h-11 underline underline-offset-4">{t('wrappedStory.retry')}</button>
                    </div> : <p role="status" className="flex h-full items-center justify-center gap-2 p-4 text-sm text-white/75"><Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" />{t('wrapped.generatingImage')}</p>}
                </div>
            </div>
            <div role="group" aria-label={t('wrappedStage.formats')} className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-white/[0.07] p-1">
                {(['story', 'square'] as const).map(value => <button key={value} type="button" aria-pressed={format === value} onClick={() => setFormat(value)}
                    className={`min-h-10 rounded-full text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${format === value ? 'bg-[var(--wrapped-paper)] text-[var(--wrapped-ink)]' : 'text-white/70 hover:text-white'}`}>
                    {t(value === 'story' ? 'wrappedStage.formatStory' : 'wrappedStage.formatSquare')}
                </button>)}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
                <button type="button" onClick={share} disabled={!ready} className={`${action} bg-[var(--wrapped-primary)] text-white hover:brightness-110`}><Share2 className="h-5 w-5" aria-hidden="true" />{t('wrappedStage.share')}</button>
                <button type="button" onClick={save} disabled={!ready} className={`${action} bg-white/[0.08] hover:bg-white/[0.14]`}><Download className="h-5 w-5" aria-hidden="true" />{t('wrappedStage.save')}</button>
                <button type="button" onClick={copy} className={`${action} bg-white/[0.08] hover:bg-white/[0.14]`}><Link2 className="h-5 w-5" aria-hidden="true" />{t('wrappedStage.copyLink')}</button>
            </div>
            <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-white/55"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t(card.name ? 'wrappedStage.privacy' : 'wrappedStage.privacyNoName')}</p>
        </motion.section>
    </div>;
}
