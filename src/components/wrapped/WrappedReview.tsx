import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { wrappedLeanScreen } from '@/utils/wrappedMotion';
import { wrappedDate } from '@/utils/wrappedPresentation';
import {
    WRAPPED_REVIEW_STARS, WRAPPED_REVIEW_TALL, wrappedLargestFit, wrappedLaurel, wrappedReviewArt, wrappedReviewCast, wrappedReviewCounts, wrappedReviewCutAfter, wrappedReviewEchoes,
    wrappedReviewFeatured, wrappedReviewLineOf, wrappedReviewLineStep, wrappedReviewLines, wrappedReviewName, wrappedReviewQuote, wrappedReviewSubject, wrappedReviewTimes,
    type WrappedReviewArt, type WrappedReviewCastItem,
} from '@/utils/wrappedReview';
import { useWrappedBeatDelay } from './wrappedSoundContext';
import WrappedPage from './WrappedPage';
import './wrappedReview.css';

const LAUREL = wrappedLaurel();
const STAR = 'M12 1.9l3.1 6.5 7 .9-5.1 4.9 1.3 7L12 17.8l-6.3 3.4 1.3-7L1.9 9.3l7-.9z';
const LINE_KEYS = { comments: 'lineComments', replies: 'lineReplies', titles: 'lineTitles' } as const;
/** Nombre de mots au-delà duquel la citation n'entre plus mot à mot, mais d'un bloc. */
const DENSE_WORDS = 60;
const LEAN_DENSE_WORDS = 15;
/** Place d'une valeur dans une phrase traduite : la valeur (pseudo, titre) est posée à part, comme du texte. */
const SLOT = '\u0001';
const RAW = { escapeValue: false };

function around(text: string): [string, string] {
    const at = text.indexOf(SLOT);
    return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + SLOT.length)];
}

/**
 * Page 3.10, « la critique de presse » : l'écran entier est une affiche de
 * cinéma. L'image du titre commenté couvre tout, teintée à l'ambiance ; le
 * commentaire phare du membre s'y compose comme une citation de presse, sous
 * des lauriers et cinq étoiles, signé « pseudo, critique Movix » ; ses chiffres
 * de l'année traversent l'écran en bandeau. Sans commentaire phare, les
 * chiffres deviennent le texte de l'affiche et les titres les plus discutés
 * sa distribution. Mouvement en CSS (`wrappedReview.css`).
 */
export default function WrappedReview({ data, community, onExplore, profileName = null }: {
    data: WrappedData;
    community: NonNullable<WrappedData['community']>;
    onExplore: (active: boolean) => void;
    /** Pseudo du profil, qui signe la citation ; `null` s'il n'y en a pas. */
    profileName?: string | null;
}) {
    const { t, i18n } = useTranslation();
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    // Un commentaire sans mots (une image seule) ne fait pas une citation : l'affiche passe aux chiffres.
    const featured = useMemo(() => wrappedReviewFeatured(community), [community]);
    const quote = useMemo(() => wrappedReviewQuote(featured?.content), [featured]);
    // Le spoiler se dévoile pour ce commentaire-là seulement, et seulement si le membre le demande.
    const [revealedFor, setRevealedFor] = useState<typeof featured>(null);
    const revealed = featured !== null && revealedFor === featured;
    const veiled = Boolean(featured?.isSpoiler) && !revealed;
    // La première étoile tombe sur un temps de la musique ; le reste de l'entrée la suit.
    const starsAt = useWrappedBeatDelay(1);
    const times = useMemo(() => wrappedReviewTimes(featured ? WRAPPED_REVIEW_STARS : 0, starsAt), [featured, starsAt]);
    const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
    const counts = useMemo(() => wrappedReviewCounts(community), [community]);
    const cast = useMemo(() => featured ? [] : wrappedReviewCast(community), [featured, community]);
    // Le bandeau ne nomme que les titres dont on connaît le nom : un nombre de contributions seul ne dirait rien.
    const billed = useMemo(() => cast.filter(item => item.title !== null), [cast]);
    const art = useMemo(() => featured ? wrappedReviewArt(data, featured) : null, [data, featured]);
    const lines = useMemo(() => featured
        ? wrappedReviewLines(quote)
        : counts.map(item => wrappedReviewLines(t(`wrappedReview.${LINE_KEYS[item.key]}`, { count: item.value, n: number.format(item.value) })).flat()),
    [featured, quote, counts, t, number]);

    const name = wrappedReviewName(profileName) ?? t('wrappedReview.you');
    const [signBefore, signAfter] = around(t('wrappedReview.signature', { name: SLOT, interpolation: RAW }));
    const subject = featured ? wrappedReviewSubject(featured) : null;
    const stamp = featured && featured.createdAt > 0 ? new Date(featured.createdAt) : null;
    const date = stamp && !Number.isNaN(stamp.getTime()) ? wrappedDate(stamp.toISOString(), i18n.language) : null;
    const about: [string, string] | null = subject && date ? around(t('wrappedReview.about', { title: SLOT, date, interpolation: RAW }))
        : subject ? around(t('wrappedReview.aboutTitle', { title: SLOT, interpolation: RAW }))
        : date ? [t('wrappedReview.aboutDate', { date, interpolation: RAW }), ''] : null;
    const echoes = featured ? wrappedReviewEchoes(featured) : [];
    const castLabel = t('wrappedReview.cast', { count: billed.length });

    const reveal = () => {
        setRevealedFor(featured);
        wrappedHaptic('tick');
        // Le membre lit : le récit l'attend.
        onExplore(true);
    };

    // La citation qui se pose fait vibrer le téléphone, tant que la page est à l'écran.
    useEffect(() => {
        if (!featured || featured.isSpoiler) return undefined;
        const timer = window.setTimeout(() => { if (presentRef.current) wrappedHaptic('reveal'); }, times.quote * 1000);
        return () => window.clearTimeout(timer);
    }, [featured, times.quote]);

    const style = {
        '--review-crest-at': `${times.crest}s`, '--review-stars-at': `${times.stars}s`, '--review-star-step': `${times.starStep}s`,
        '--review-credit-at': `${times.credit}s`, '--review-band-at': `${times.band}s`,
    } as CSSProperties;

    return <WrappedPage name="review" label={t('wrappedStory.scenes.community')} className="wrapped-review" data-variant={featured ? 'quote' : 'plain'} style={style}>
        <ReviewBackdrop art={art} cast={cast} />
        <header className="wrapped-review-crest">
            <ReviewLaurel side="left" />
            <div className="wrapped-review-award">
                <h2 className="wrapped-review-title">{t(featured ? 'wrappedReview.title' : 'wrappedReview.plainTitle')}</h2>
                {echoes.length > 0 && <p className="wrapped-review-echo">
                    {echoes.map(item => <span key={item.key}>{t(item.key === 'reactions' ? 'wrappedMotion.receivedReactions' : 'wrappedMotion.receivedReplies', { count: item.count })}</span>)}
                </p>}
            </div>
            <ReviewLaurel side="right" />
        </header>
        {/* Les étoiles habillent la citation comme sur une affiche : elles ne disent aucune note. */}
        {featured && <div className="wrapped-review-stars" aria-hidden="true">
            {Array.from({ length: WRAPPED_REVIEW_STARS }, (_, index) => <svg key={index} className="wrapped-review-star" viewBox="0 0 24 24" focusable="false" style={{ '--i': index } as CSSProperties}><path d={STAR} /></svg>)}
        </div>}
        <figure className="wrapped-review-figure">
            <ReviewText key={featured ? featured.id : 'plain'} lines={lines} open={featured ? t('wrappedReview.open') : undefined} close={featured ? t('wrappedReview.close') : undefined}
                at={revealed ? 0.1 : times.quote} veiled={veiled} onReveal={reveal} onExplore={onExplore} />
            <figcaption className="wrapped-review-credit">
                <p className="wrapped-review-signature">
                    <span>{signBefore}</span><span className="wrapped-review-name">{name}</span><span className="wrapped-review-role">{signAfter}</span>
                </p>
                {about && <p className="wrapped-review-about">{about[0]}{subject && <cite>{subject}</cite>}{about[1]}</p>}
            </figcaption>
        </figure>
        {featured ? counts.length > 0 && <div className="wrapped-review-band" role="group" aria-label={t('wrappedReview.bandLabel')}>
            <dl className="wrapped-review-counts">
                {counts.map((item, index) => <div key={item.key} className="wrapped-review-count" style={{ '--i': index } as CSSProperties}>
                    <dt>{t(`wrappedReview.${item.key}`, { count: item.value })}</dt>
                    <dd>{number.format(item.value)}</dd>
                </div>)}
            </dl>
        </div> : billed.length > 0 && <div className="wrapped-review-band" role="group" aria-label={castLabel}>
            <p className="wrapped-review-legend" aria-hidden="true">{castLabel}</p>
            <ul className="wrapped-review-counts wrapped-review-cast">
                {billed.map((item, index) => <li key={item.key} className="wrapped-review-count" style={{ '--i': index } as CSSProperties}>
                    <span className="wrapped-review-cast-title">{item.title}</span>
                    <span className="wrapped-review-cast-count">{t('wrappedCinema.contributions', { count: item.contributions })}</span>
                </li>)}
            </ul>
        </div>}
        <p className="sr-only" role="status">{revealed && featured?.isSpoiler ? t('wrappedReview.revealed') : ''}</p>
    </WrappedPage>;
}

/** Une branche de laurier ; celle de droite est la même, retournée par la feuille de style. */
function ReviewLaurel({ side }: { side: 'left' | 'right' }) {
    return <svg className="wrapped-review-laurel" data-side={side} viewBox={`0 0 ${LAUREL.width} ${LAUREL.height}`} aria-hidden="true" focusable="false">
        <path className="wrapped-review-stem" d={LAUREL.stem} />
        {LAUREL.leaves.map((leaf, index) => <g key={index} transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.angle})`}>
            <path className="wrapped-review-leaf" d={leaf.d} style={{ '--i': index } as CSSProperties} />
        </g>)}
    </svg>;
}

type ReviewImageState = 'on' | 'off';

/**
 * Le fond de l'affiche : l'image du titre commenté (photo large sur un écran
 * large, affiche sur un écran haut), ou les affiches des titres les plus
 * discutés côte à côte. Une image qui manque ou qui échoue laisse voir les
 * rubans du Wrapped derrière le voile : la page reste lisible.
 */
function ReviewBackdrop({ art, cast }: { art: WrappedReviewArt | null; cast: WrappedReviewCastItem[] }) {
    const [states, setStates] = useState<Record<string, ReviewImageState>>({});
    const mark = useCallback((src: string, state: ReviewImageState) => setStates(current => current[src] === state ? current : { ...current, [src]: state }), []);
    const wide = art?.wide ?? art?.tall ?? null;
    const single = wide && states[wide] !== 'off' ? wide : null;
    const strips = art ? [] : cast.flatMap(item => item.poster && states[item.poster] !== 'off' ? [{ key: item.key, src: item.poster }] : []);
    const lit = single ? states[single] === 'on' : strips.some(item => states[item.src] === 'on');
    return <div className="wrapped-page-backdrop wrapped-review-backdrop" aria-hidden="true" data-lit={lit}>
        {single && <picture className="wrapped-review-picture">
            {art?.tall && art.tall !== single && <source media={WRAPPED_REVIEW_TALL} srcSet={art.tall} />}
            <ReviewImage src={single} loaded={states[single] === 'on'} onState={mark} />
        </picture>}
        {strips.length > 0 && <div className="wrapped-review-strips">
            {strips.map((item, index) => <span key={item.key} className="wrapped-review-strip" style={{ '--i': index } as CSSProperties}>
                <ReviewImage src={item.src} loaded={states[item.src] === 'on'} onState={mark} />
            </span>)}
        </div>}
        <div className="wrapped-review-tint" />
        <div className="wrapped-review-shade" />
        <div className="wrapped-review-grain" />
    </div>;
}

function ReviewImage({ src, loaded, onState }: { src: string; loaded: boolean; onState: (src: string, state: ReviewImageState) => void }) {
    const ref = useRef<HTMLImageElement>(null);
    // Image déjà en cache : son chargement a pu finir avant que React n'écoute.
    useLayoutEffect(() => {
        if (ref.current?.complete && ref.current.naturalWidth > 0) onState(src, 'on');
    }, [src, onState]);
    return <img ref={ref} className="wrapped-review-art" src={src} alt="" decoding="async" draggable={false} data-loaded={loaded}
        onLoad={() => onState(src, 'on')} onError={() => onState(src, 'off')} />;
}

type ReviewMode = 'fit' | 'clamped' | 'open';

/**
 * Le grand texte de l'affiche : la citation (entre guillemets) ou, sans
 * commentaire phare, les chiffres. Chaque mot est posé comme du texte, jamais
 * lu comme du HTML. À chaque taille d'écran, le composant cherche la plus
 * grande taille de lettres qui tient dans la zone : trois mots deviennent une
 * accroche géante, un long commentaire un pavé serré. S'il ne tient pas même au
 * plus petit, il est coupé après un mot entier, et un bouton l'ouvre en
 * lecture dans la même zone. Un spoiler n'est pas dans la page tant que le
 * membre n'a pas choisi de le voir.
 */
function ReviewText({ lines, open, close, at, veiled, onReveal, onExplore }: {
    lines: string[][];
    /** Guillemets de la langue ; absents pour l'affiche sans citation, où chaque ligne commence par son chiffre. */
    open?: string;
    close?: string;
    /** Attente avant la première ligne, en secondes. */
    at: number;
    veiled: boolean;
    onReveal: () => void;
    onExplore: (active: boolean) => void;
}) {
    const { t } = useTranslation();
    const zoneRef = useRef<HTMLDivElement>(null);
    const frameRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const probeRef = useRef<HTMLSpanElement>(null);
    // Lecture ouverte au clavier : le focus ira au texte, pour que les flèches le fassent défiler.
    const focusReading = useRef(false);
    const textRef = useRef<HTMLElement | null>(null);
    const setText = useCallback((node: HTMLElement | null) => { textRef.current = node; }, []);
    const [mode, setMode] = useState<ReviewMode>('fit');
    // Nouvelle mesure quand la zone change de taille ou quand la police d'affiche arrive.
    const [tick, setTick] = useState(0);
    // Entrée jouée : ensuite, plus aucun mot ne rejoue son arrivée.
    const [settled, setSettled] = useState(false);
    const [swapped, setSwapped] = useState(false);
    const wasVeiled = useRef(veiled);
    const quoted = open !== undefined;

    useEffect(() => {
        const zone = zoneRef.current;
        if (!zone) return undefined;
        let live = true;
        const again = () => { if (live) setTick(value => value + 1); };
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(again);
        observer?.observe(zone);
        void document.fonts?.ready.then(again);
        return () => { live = false; observer?.disconnect(); };
    }, []);

    useLayoutEffect(() => {
        const frame = frameRef.current, text = textRef.current, probe = probeRef.current;
        const holder = text?.querySelector<HTMLElement>('[data-words]');
        if (!frame || !text || !probe || !holder) return;
        const nodes = Array.from(holder.children) as HTMLElement[];
        const units = nodes.filter(node => node.hasAttribute('data-unit'));
        const words = units.map(unit => unit.lastElementChild as HTMLElement);
        const more = nodes.find(node => node.hasAttribute('data-more'));
        // Garde les `count` premiers mots ; les retours à la ligne qui suivent le dernier mot gardé s'effacent avec le reste.
        const show = (count: number) => {
            let seen = 0;
            for (const node of nodes) {
                if (node.hasAttribute('data-unit')) { seen += 1; node.hidden = seen > count; }
                else if (node.hasAttribute('data-break')) node.hidden = seen >= count;
            }
            if (more) more.hidden = count >= units.length;
        };
        const fitsHeight = () => text.offsetHeight <= frame.clientHeight + 0.5;
        show(units.length);
        if (mode === 'open') text.style.fontSize = '';
        else {
            const min = probe.offsetHeight, max = probe.offsetWidth;
            const size = (value: number) => { text.style.fontSize = `${value}px`; };
            // D'abord sans couper un mot en deux ; un mot plus large que l'affiche (une adresse) en a ensuite le droit.
            // Le chiffre qui ouvre une ligne peut être composé plus gros que le reste (écran haut) : sa hauteur se juge à sa propre taille.
            const lead = units.find(unit => unit.hasAttribute('data-lead'));
            const leadScale = lead ? parseFloat(getComputedStyle(lead).fontSize) / parseFloat(getComputedStyle(text).fontSize) || 1 : 1;
            const whole = (value: number) => words.every((word, index) => word.offsetHeight <= value * 1.7 * (units[index].hasAttribute('data-lead') ? leadScale : 1));
            let best = wrappedLargestFit(min, max, value => { size(value); return fitsHeight() && whole(value); });
            if (!best.fits) best = wrappedLargestFit(min, max, value => { size(value); return fitsHeight(); });
            size(best.value);
            // Seule une citation se coupe : les chiffres de l'affiche sans citation restent entiers, à la plus petite taille.
            // Le bouton « lire en entier » prend sa place près du texte : la coupe se mesure au tour suivant.
            if (!best.fits && mode === 'fit' && quoted) { setMode('clamped'); return; }
            if (best.fits && mode === 'clamped') { setMode('fit'); return; }
            if (!best.fits && quoted) {
                let kept = wrappedLargestFit(1, units.length - 1, count => { show(count); return fitsHeight(); }).value;
                show(kept);
                // Les points de suspension ne restent pas seuls sur leur ligne, et ne suivent ni un point ni une virgule :
                // dans les deux cas la coupe recule d'un mot (quatre essais au plus, pour ne pas vider la citation).
                const alone = () => more !== undefined && more.offsetTop > words[kept - 1].offsetTop + words[kept - 1].offsetHeight / 2;
                for (let tries = 0; tries < 4 && kept > 1 && (alone() || !wrappedReviewCutAfter(words[kept - 1].textContent ?? '')); tries++) show(--kept);
            }
        }
        // La citation entre ligne par ligne : chaque mot apprend la sienne. Au-delà du seuil (`LEAN_DENSE_WORDS` sur
        // téléphone, `DENSE_WORDS` sur grand écran), elle entre d'un bloc : des dizaines de calques pèsent sur mobile.
        const visible = words.filter((_, index) => !units[index].hidden);
        const denseLimit = wrappedLeanScreen({ coarse: window.matchMedia('(pointer: coarse)').matches, width: window.innerWidth, height: window.innerHeight }) ? LEAN_DENSE_WORDS : DENSE_WORDS;
        text.toggleAttribute('data-dense', visible.length > denseLimit);
        const lineOf = wrappedReviewLineOf(visible.map(word => word.offsetTop));
        visible.forEach((word, index) => word.style.setProperty('--l', String(lineOf[index])));
        text.style.setProperty('--review-line-step', `${wrappedReviewLineStep(lineOf.length ? lineOf[lineOf.length - 1] + 1 : 1)}s`);
    }, [lines, mode, tick, veiled, quoted]);

    useEffect(() => {
        if (veiled) return undefined;
        const timer = window.setTimeout(() => setSettled(true), (at + 1.3) * 1000);
        return () => window.clearTimeout(timer);
    }, [veiled, at]);

    // Spoiler dévoilé : le bouton a disparu, le focus passe au texte qu'il vient d'ouvrir.
    useEffect(() => {
        if (wasVeiled.current && !veiled) textRef.current?.focus({ preventScroll: true });
        wasVeiled.current = veiled;
    }, [veiled]);

    const toggle = (event: MouseEvent<HTMLButtonElement>) => {
        // Replié, le texte redevient coupé, pas « à sa taille » : le bouton reste le même élément et garde le focus
        // (en repassant par « à sa taille », il était retiré puis remis, et le focus se perdait ; vu au clavier sur le banc).
        const next: ReviewMode = mode === 'open' ? 'clamped' : 'open';
        setSettled(true);
        setSwapped(true);
        // Un clic sans pointeur (`detail` à 0) vient du clavier ou d'un lecteur d'écran.
        focusReading.current = next === 'open' && event.detail === 0;
        setMode(next);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        // Lecture du commentaire entier : le récit attend ; replié, il repart.
        onExplore(next === 'open');
    };

    // Le texte déplié défile dans sa zone : ouvert au clavier, il reçoit le focus (Tab revient au bouton « Réduire »).
    // Ouvert à la souris, le focus reste sur le bouton : les flèches du clavier continuent de changer de page.
    useEffect(() => {
        if (mode === 'open' && focusReading.current) scrollRef.current?.focus({ preventScroll: true });
        focusReading.current = false;
    }, [mode]);

    const total = lines.reduce((sum, words) => sum + words.length, 0);
    // Le texte entier, lu d'une traite par un lecteur d'écran : la composition mot à mot, faite de petits
    // blocs, le ferait s'arrêter à chaque mot. Il ne dépend pas de la coupe : rien à déplier pour l'entendre.
    const spoken = lines.map(words => words.join(' ')).join(' ');
    let placed = 0;
    const body = <>
        <span className="sr-only">{spoken}</span>
        <span data-words="" aria-hidden="true">
            {lines.map((words, line) => <Fragment key={line}>
                {line > 0 && <br data-break="" />}
                {words.map((word, position) => {
                    const first = placed === 0, last = placed === total - 1;
                    placed += 1;
                    return <span key={position} data-unit="" data-lead={!quoted && position === 0 ? true : undefined}>
                        {position > 0 && ' '}
                        <span className="wrapped-review-word">
                            {first && open && <span className="wrapped-review-mark">{open}</span>}
                            {word}
                            {last && close && <span className="wrapped-review-mark">{close}</span>}
                        </span>
                    </span>;
                })}
            </Fragment>)}
            {quoted && <span className="wrapped-review-more" data-more="" hidden>…{close && <span className="wrapped-review-mark">{close}</span>}</span>}
        </span>
    </>;
    const textProps = {
        ref: setText, tabIndex: -1, className: 'wrapped-review-quote',
        'data-still': settled || mode === 'open' || undefined, 'data-swap': swapped || undefined,
    };
    const reading = mode === 'open' ? { tabIndex: 0, role: 'group', 'aria-label': t('wrappedReview.fullLabel'), 'data-wrapped-interactive': '' } : {};

    return <div ref={zoneRef} className="wrapped-review-zone" data-mode={veiled ? 'veiled' : mode} style={{ '--review-quote-at': `${at}s` } as CSSProperties}>
        <span ref={probeRef} className="wrapped-review-probe" aria-hidden="true" />
        {veiled ? <div className="wrapped-review-veil">
            <div className="wrapped-review-redacted" aria-hidden="true">
                {[0, 1, 2].map(row => <i key={row} style={{ '--i': row } as CSSProperties} />)}
                <div className="wrapped-review-tape">{Array.from({ length: 15 }, (_, index) => <span key={index}>{t('wrappedReview.spoiler')}</span>)}</div>
            </div>
            <button type="button" className="wrapped-review-button" onClick={onReveal}>{t('wrappedMotion.revealSpoiler')}</button>
        </div> : <>
            {/* Le cadre est la boîte que l'on mesure, et celle qui porte l'anneau de focus. En lecture, c'est le
                défileur qui défile et reçoit le focus : son fondu haut et bas (un masque) effacerait son propre anneau. */}
            <div ref={frameRef} className="wrapped-review-frame">
                <div ref={scrollRef} className="wrapped-review-scroll" {...reading}>
                    {quoted
                        ? <blockquote key={mode === 'open' ? 'open' : 'closed'} {...textProps}>{body}</blockquote>
                        : <p key={mode === 'open' ? 'open' : 'closed'} {...textProps}>{body}</p>}
                </div>
            </div>
            {mode !== 'fit' && <button type="button" className="wrapped-review-button" aria-expanded={mode === 'open'} onClick={toggle}>
                {t(mode === 'open' ? 'wrappedMotion.less' : 'wrappedMotion.readComment')}
            </button>}
        </>}
    </div>;
}
