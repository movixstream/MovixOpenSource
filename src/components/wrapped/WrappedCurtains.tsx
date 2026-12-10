import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import { formatWrappedDuration, wrappedMediaKey, wrappedQuizOptions } from '@/utils/wrappedPresentation';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import {
    WRAPPED_CURTAINS_FALLBACK, WRAPPED_CURTAINS_LONG_WORD, WRAPPED_CURTAINS_TALL, wrappedCurtainsLongestWord, wrappedCurtainsNeighbour, wrappedCurtainsPlace,
    wrappedCurtainsReveal, wrappedCurtainsShift,
} from '@/utils/wrappedCurtains';
import WrappedPage from './WrappedPage';
import WrappedPoster from './WrappedPoster';
import { wrappedCurtainsAsset } from './wrappedCurtainsAssets';
import './wrappedCurtains.css';

const subscribeTall = (notify: () => void) => {
    const query = window.matchMedia(WRAPPED_CURTAINS_TALL);
    query.addEventListener('change', notify);
    return () => query.removeEventListener('change', notify);
};

/** Vrai quand toutes ces images sont arrivées et décodées (jamais si l'une manque). Libérées au démontage. */
function useImagesReady(urls: readonly string[]): boolean {
    const key = urls.join('\n');
    const [ready, setReady] = useState<string | null>(null);
    useEffect(() => {
        if (!key) return undefined;
        let alive = true;
        const images: HTMLImageElement[] = [];
        void Promise.all(key.split('\n').map(url => new Promise<boolean>(resolve => {
            const image = new Image();
            image.decoding = 'async';
            images.push(image);
            image.onload = () => {
                // Décodée d'avance : le rideau ouvert ne doit pas attendre son décodage.
                if (typeof image.decode === 'function') image.decode().then(() => resolve(true), () => resolve(true));
                else resolve(true);
            };
            image.onerror = () => resolve(false);
            image.src = url;
        }))).then(results => { if (alive && results.every(Boolean)) setReady(key); });
        return () => {
            alive = false;
            images.forEach(image => image.removeAttribute('src'));
        };
    }, [key]);
    return key !== '' && ready === key;
}

/**
 * Page 3.6, « Devine ton numéro 1 » : une scène de théâtre rendue en 3D, trois
 * rideaux de velours, un titre accroché devant chacun. Le rideau choisi
 * s'ouvre : sur la lumière si c'est le bon, sur le vide sinon, et le bon
 * s'ouvre alors à son tour. La page n'avance jamais seule.
 */
export default function WrappedCurtains({ data, picked, onPick, onNext, assemble = false }: {
    data: WrappedData;
    /** Clé (`wrappedMediaKey`) du titre choisi, ou `null` tant que rien n'est choisi. */
    picked: string | null;
    onPick: (key: string) => void;
    /** « Passer » avant le choix, « Continuer » après. */
    onNext: () => void;
    /** Arrivée par le raccord « galerie » : les trois propositions se mettent en place. */
    assemble?: boolean;
}) {
    const { t, i18n } = useTranslation();
    const reduced = Boolean(useReducedMotion());
    const tall = useSyncExternalStore(subscribeTall, () => window.matchMedia(WRAPPED_CURTAINS_TALL).matches, () => false);
    const asset = useMemo(() => wrappedCurtainsAsset(tall), [tall]);
    const meta = asset?.meta ?? WRAPPED_CURTAINS_FALLBACK[tall ? 'sm' : 'lg'];
    // Le décor d'abord ; l'ouverture ensuite (vidéo, rideau ouvert, lumière), le temps que le membre lise et choisisse.
    const decorReady = useImagesReady(asset ? [asset.stage, asset.pelmet, asset.closed] : []);
    const endsReady = useImagesReady(asset ? [asset.open, asset.glory] : []);
    const opening = reduced ? null : asset?.opening ?? null;
    // Une vidéo par travée, chargée dès l'arrivée : au choix, elle n'a plus qu'à partir.
    const [videosReady, setVideosReady] = useState<{ src: string | null; count: number }>({ src: null, count: 0 });
    const videoReady = (src: string) => setVideosReady(seen => ({ src, count: seen.src === src ? seen.count + 1 : 1 }));
    const motionReady = endsReady && opening !== null && videosReady.src === opening && videosReady.count >= meta.bays.length;

    const top = data.topContent[0];
    const options = useMemo(() => wrappedQuizOptions(data.topContent), [data.topContent]);
    const keys = useMemo(() => options.map(wrappedMediaKey), [options]);
    const winnerKey = top ? wrappedMediaKey(top) : '';
    // On revient sur la page, le choix est déjà fait : l'état final, sans rejouer le suspense.
    const [instant] = useState(picked !== null);
    // Les images de l'ouverture ne servent que si elles sont là au moment du choix ; sinon un fondu.
    const [filmed, setFilmed] = useState(false);
    const reveal = wrappedCurtainsReveal(keys, winnerKey, picked, { instant, fade: !filmed });
    const mode = instant ? 'instant' : filmed ? 'film' : 'fade';

    const nextRef = useRef<HTMLButtonElement>(null);
    const pickedAt = useRef(0);
    const pick = (key: string, winner: boolean) => {
        if (picked !== null) return;
        wrappedHaptic(winner ? 'success' : 'tick');
        pickedAt.current = performance.now();
        setFilmed(motionReady && !reduced);
        onPick(key);
    };
    // Les trois boutons viennent d'être désactivés : le clavier passe à « Continuer », même s'il
    // n'apparaît qu'après la révélation. Sans cela, plus aucune touche n'arriverait à la page.
    useLayoutEffect(() => {
        if (picked !== null && pickedAt.current) nextRef.current?.focus({ preventScroll: true });
    }, [picked]);
    const next = () => {
        // Entrée maintenue sur un rideau : sa répétition ne doit pas valider « Continuer » dans la foulée.
        if (performance.now() - pickedAt.current < 500) return;
        onNext();
    };
    const arrows = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = buttons.findIndex(button => button === document.activeElement);
        if (index < 0) return;
        event.preventDefault();
        buttons[wrappedCurtainsNeighbour(index, buttons.length, event.key === 'ArrowRight' ? 1 : -1)]?.focus();
    };

    const place = (box: [number, number, number, number]) => wrappedCurtainsPlace(box, meta.size);
    const ms = (value: number) => `${value}ms`;
    const vars = {
        '--cu-w': meta.size[0], '--cu-h': meta.size[1],
        '--cu-sx': meta.safe[0], '--cu-sy': meta.safe[1], '--cu-sw': meta.safe[2], '--cu-sh': meta.safe[3],
        '--cu-pelmet': meta.pelmet[3], '--cu-open': ms(reveal.openMs), '--cu-glory-at': ms(reveal.gloryAt),
        '--cu-verdict-at': ms(reveal.verdictAt), '--cu-next-at': ms(reveal.nextAt),
        '--cu-tone': `${meta.tone}%`, '--cu-fade': meta.fade,
    } as CSSProperties;
    const image = (url: string | undefined) => url ? { backgroundImage: `url("${url}")` } : undefined;
    const answered = picked !== null;
    // « 38 h » ne se coupe pas en fin de ligne : sur téléphone, le « h » partait seul à la ligne suivante.
    const duration = top ? formatWrappedDuration(top.minutes, i18n.language).replace(/ /g, '\u00a0') : '';

    return (
        <WrappedPage name="curtains" label={t('wrappedFinish.guessTitle')} className="wrapped-curtains-page" style={vars}
            data-layout={meta.layout} data-mode={mode} data-answered={answered || undefined} data-assemble={assemble && !instant || undefined}
            data-decor={decorReady || undefined}>
            <div className="wrapped-page-backdrop wrapped-curtains-backdrop" aria-hidden="true" />
            <div className="wrapped-curtains-plane wrapped-curtains-scene" aria-hidden="true">
                {meta.bays.map((_, index) => {
                    const openAt = reveal.opens[index] ?? null;
                    const delay = { '--cu-open-at': ms(openAt ?? 0) } as CSSProperties;
                    return (
                        <div key={index} className="wrapped-curtains-drape" data-open={openAt !== null || undefined}
                            style={{ ...place(wrappedCurtainsShift(meta.frame, meta, index)), ...delay }}>
                            {/* Rideau dessiné en CSS : il tient la place tant que le rendu n'est pas arrivé, ou s'il manque. */}
                            <div className="wrapped-curtains-flat" />
                            {asset && <div className="wrapped-curtains-cloth" style={image(asset.closed)} />}
                            {opening && !instant && (picked === null || (mode === 'film' && openAt !== null)) && (
                                <CurtainsVideo src={opening} delay={mode === 'film' ? openAt : null} onReady={() => videoReady(opening)} />
                            )}
                            {asset && openAt !== null && <div className="wrapped-curtains-cloth" data-kind="open" style={image(asset.open)} />}
                        </div>
                    );
                })}
                <div className="wrapped-curtains-pelmet" style={{ ...place(meta.pelmet), ...(asset ? { '--cu-image': `url("${asset.pelmet}")` } as CSSProperties : null) }} />
                {asset && <div className="wrapped-curtains-stage" style={image(asset.stage)} />}
                {meta.bays.map((bay, index) => (
                    <div key={index} className="wrapped-curtains-sheen" data-open={reveal.opens[index] != null || undefined}
                        style={{ ...place([bay[0], bay[1] + bay[3], bay[2], meta.floor[1] + meta.floor[3] - bay[1] - bay[3]]), '--cu-open-at': ms(reveal.opens[index] ?? 0) } as CSSProperties} />
                ))}
                {reveal.winner !== null && (
                    <div className="wrapped-curtains-glory" style={{ ...place(wrappedCurtainsShift(meta.glory, meta, reveal.winner)), ...image(asset?.glory) }} />
                )}
            </div>

            <div className="wrapped-curtains-plane wrapped-curtains-front">
                <header className="wrapped-curtains-head" style={place(meta.title)}>
                    <p className="wrapped-page-kicker">{t('wrappedFinish.guessKicker')}</p>
                    <h2 className="wrapped-page-title">{t('wrappedFinish.guessTitle')}</h2>
                </header>

                <div className="wrapped-curtains-choices" role="group" aria-label={t('wrappedCurtains.choices')} data-wrapped-interactive onKeyDown={arrows}>
                    {options.map((item, index) => {
                        const key = keys[index];
                        const winner = key === winnerKey;
                        const result = !answered ? undefined : winner ? 'won' : picked === key ? 'lost' : 'passed';
                        const bay = meta.bays[index] ?? meta.bays[1];
                        return (
                            <button key={key} type="button" className="wrapped-curtains-choice" aria-label={item.title} aria-pressed={picked === key}
                                disabled={answered} data-result={result} onClick={() => pick(key, winner)}
                                style={{ ...place(bay), '--cu-order': Math.abs(index - 1), '--cu-open-at': ms(reveal.opens[index] ?? 0) } as CSSProperties}>
                                {result === 'won' && <span className="wrapped-curtains-rays" aria-hidden="true" />}
                                <span className="wrapped-curtains-hang">
                                    <span className="wrapped-curtains-wires" aria-hidden="true" />
                                    {result === 'won' && <span className="wrapped-curtains-halo" aria-hidden="true" />}
                                    {/* Seule l'affiche du numéro 1 continue vers la page suivante. */}
                                    <WrappedPoster item={item} shared={winner} className="wrapped-curtains-poster" />
                                    {result === 'won' && <span className="wrapped-curtains-medal" aria-hidden="true">{t('wrappedCurtains.first')}</span>}
                                </span>
                                {/* Mauvais rideau : son affiche remonte dans les cintres, il ne reste que la scène vide. */}
                                {result === 'lost' && <span className="wrapped-curtains-missed" aria-hidden="true">{t('wrappedCurtains.missed')}</span>}
                                <span className="wrapped-curtains-plate" aria-hidden="true">
                                    <span className="wrapped-curtains-name" data-long={wrappedCurtainsLongestWord(item.title) >= WRAPPED_CURTAINS_LONG_WORD || undefined}>
                                        <span>{item.title}</span>
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>

                <div className="wrapped-curtains-foot" style={place(meta.floor)}>
                    {!answered && <p className="wrapped-curtains-hint">{t('wrappedCurtains.caption')}</p>}
                    {/* La zone d'annonce existe avant le choix : les lecteurs d'écran lisent ce qui vient s'y écrire. */}
                    <p className="wrapped-curtains-verdict" role="status">
                        {answered && top ? t(reveal.right ? 'wrappedFinish.guessCorrect' : 'wrappedFinish.guessWrong', { title: top.title, duration }) : ''}
                    </p>
                    <button ref={nextRef} type="button" className="wrapped-curtains-next" data-kind={answered ? 'continue' : 'skip'} onClick={next}>
                        {t(answered ? 'wrappedFinish.guessContinue' : 'wrappedFinish.guessSkip')}
                    </button>
                </div>
            </div>
        </WrappedPage>
    );
}

/**
 * L'ouverture d'un rideau : la vidéo du rendu, 60 images par seconde, lue par
 * la puce vidéo (la planche de 24 images, fondues l'une dans l'autre,
 * saccadait). Elle attend, cachée sur sa première image (le rideau fermé),
 * puis part `delay` ms après le choix. Son gris est multiplié par la couleur
 * de l'ambiance (fond de velours et `mix-blend-mode`, voir la feuille de
 * style). Jamais de son : le fichier n'a pas de piste, et la vidéo est muette.
 */
function CurtainsVideo({ src, delay, onReady }: { src: string; delay: number | null; onReady: () => void }) {
    const ref = useRef<HTMLVideoElement>(null);
    const ready = useRef(onReady);
    ready.current = onReady;
    const [spent, setSpent] = useState(false);
    useEffect(() => {
        const video = ref.current;
        if (!video) return undefined;
        video.muted = true;
        video.volume = 0;
        let told = false;
        let settleFrame = 0;
        const tell = () => {
            if (told || video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) return;
            told = true;
            ready.current();
        };
        // Une fois le rideau ouvert posé par-dessus (90 ms de fondu), on libère le décodeur vidéo matériel.
        const onEnded = () => {
            const until = performance.now() + 200;
            const finish = (now: number) => {
                if (now < until) { settleFrame = requestAnimationFrame(finish); return; }
                setSpent(true);
            };
            settleFrame = requestAnimationFrame(finish);
        };
        video.addEventListener('canplaythrough', tell);
        video.addEventListener('ended', onEnded);
        tell();
        return () => {
            cancelAnimationFrame(settleFrame);
            video.removeEventListener('canplaythrough', tell);
            video.removeEventListener('ended', onEnded);
            video.pause();
            video.removeAttribute('src');
            video.load();
        };
    }, [src]);
    useEffect(() => {
        const video = ref.current;
        if (!video || delay === null) return undefined;
        // L'heure de départ attendue au rythme de l'écran : la vidéo part avec une image, pas entre deux.
        const at = performance.now() + delay;
        let frame = 0;
        const wait = (now: number) => {
            if (now < at) { frame = requestAnimationFrame(wait); return; }
            video.currentTime = 0;
            // Lecture refusée (économie d'énergie sur iPhone…) : la vidéo reste cachée, le rideau ouvert prend le relais à l'heure.
            void video.play().then(() => { if (video.parentElement) video.parentElement.dataset.playing = ''; }, () => undefined);
        };
        frame = requestAnimationFrame(wait);
        return () => cancelAnimationFrame(frame);
    }, [delay]);
    if (spent) return null;
    return (
        <div className="wrapped-curtains-film">
            <video ref={ref} src={src} muted playsInline preload="auto" disablePictureInPicture disableRemotePlayback
                tabIndex={-1} aria-hidden="true" />
        </div>
    );
}
