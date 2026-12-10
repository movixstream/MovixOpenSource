import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { wrappedLeanScreen } from '@/utils/wrappedMotion';
import { formatWrappedDuration, wrappedDate } from '@/utils/wrappedPresentation';
import { wrappedRoomMatrixCss } from '@/utils/wrappedRoom';
import {
    formatWrappedFacadeTime, wrappedFacadeBareMeta, wrappedFacadeClock, wrappedFacadeCopy, wrappedFacadeFit, wrappedFacadeFocus, wrappedFacadeLevels, wrappedFacadeNamedHour, wrappedFacadePeriod,
    wrappedFacadePeriodShare, wrappedFacadePlan, wrappedFacadeQuadSize, wrappedFacadeRecord, wrappedFacadeSign, wrappedFacadeTicketNumber, wrappedFacadeTicketSide, wrappedFacadeTime,
    wrappedFacadeTopHours, wrappedFacadeWeekday, type WrappedFacadeLine, type WrappedFacadeQuad,
} from '@/utils/wrappedFacade';
import { useWrappedBeatDelay } from './wrappedSoundContext';
import { wrappedFacadeAsset, wrappedFacadePosters, wrappedFacadeView, type WrappedFacadeAsset, type WrappedFacadeView } from './wrappedFacadeAssets';
import WrappedPage from './WrappedPage';
import './wrappedFacade.css';

/** Une lettre dessinée ne dépasse pas ce nombre de pixels : au-delà, elle coûte en mémoire sans gagner en netteté. */
const GLYPH_MAX_PIXELS = 1_200_000;
const LEAN_GLYPH_MAX_PIXELS = 350_000;

/** Le nom du cinéma, lettre sous lettre sur l'enseigne verticale. */
const BLADE = Array.from('MOVIX');
/** Sa lecture en japonais, en petit sous la dernière lettre, comme sur une enseigne de Tokyo. */
const BLADE_KANA = 'ムービックス';

interface Frame { box: readonly [number, number]; view: WrappedFacadeView; asset: WrappedFacadeAsset | null }

const frameFor = (width: number, height: number, previous?: Frame): Frame => {
    const view = wrappedFacadeView(width, height);
    // Le rendu ne change que si l'écran bascule entre paysage et portrait : pas de rechargement à chaque redimensionnement.
    const asset = previous && previous.view === view ? previous.asset : wrappedFacadeAsset(width, height, window.devicePixelRatio || 1);
    return { box: [width, height], view, asset };
};

/**
 * Page 3.4, « Ton rythme », plein cadre : la façade d'un cinéma, la nuit. Le
 * rendu 3D couvre l'écran, teinté à l'ambiance ; l'enseigne est le titre de la
 * page. Ses lettres, posées sur des plaques comme sur une vraie marquise,
 * s'allument une à une (« Séance de 21 h », l'heure préférée du membre), puis
 * toute la marquise s'embrase. Sous le caisson, 24 ampoules : une par heure de
 * la journée, d'autant plus vive que le membre regarde à cette heure-là. Le
 * jour record arrive ensuite, sur un ticket déchiré. Tout le mouvement est en
 * CSS (`wrappedFacade.css`), hors du fil principal ; les lettres sont dessinées
 * dans des toiles (`Glyph`), car le texte sous perspective casse dans Firefox.
 */
export default function WrappedFacade({ data }: { data: WrappedData; onExplore: (active: boolean) => void }) {
    const { t, i18n } = useTranslation();
    const language = i18n.language;
    const reduced = Boolean(useReducedMotion());
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    const page = useRef<HTMLElement>(null);
    const [lean] = useState(() => wrappedLeanScreen({ coarse: window.matchMedia('(pointer: coarse)').matches, width: window.innerWidth, height: window.innerHeight }));
    const [frame, setFrame] = useState(() => frameFor(window.innerWidth, window.innerHeight));
    // Si la lumière de la marquise ne se charge pas, les plaques des lettres restent allumées : le titre se lit quand même.
    const [unlit, setUnlit] = useState(false);

    // La page se mesure hors transformation, comme `useWrappedUnits` : pendant un raccord, son rectangle à l'écran mentirait.
    useLayoutEffect(() => {
        const node = page.current;
        if (!node) return undefined;
        const measure = () => {
            const width = node.offsetWidth, height = node.offsetHeight;
            if (width && height) setFrame(previous => previous.box[0] === width && previous.box[1] === height ? previous : frameFor(width, height, previous));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    const { box, view, asset } = frame;
    const tall = view === 'tall';
    const meta = useMemo(() => asset?.meta ?? wrappedFacadeBareMeta(tall), [asset, tall]);
    const fit = useMemo(() => wrappedFacadeFit(box, meta, wrappedFacadeFocus(meta)), [box, meta]);

    // Ce que dit l'enseigne : l'heure préférée ; à défaut le jour record ; à défaut l'année.
    const time = wrappedFacadeTime(data);
    const record = wrappedFacadeRecord(data);
    const named = time && wrappedFacadeNamedHour(time);
    const timeText = time ? named ? t(`wrappedFacade.${named}`) : formatWrappedFacadeTime(time, language) : '';
    const recordDate = record ? wrappedDate(record.date, language) : '';
    const [signTop, signMain, title] = time ? [t('wrappedFacade.signTop'), timeText, t('wrappedFacade.title', { time: timeText })]
        : record ? [t('wrappedFacade.recordTop'), recordDate, t('wrappedFacade.recordTitle', { date: recordDate })]
            : [t('wrappedFacade.emptyTop'), String(data.year), t('wrappedFacade.emptyTitle', { year: data.year })];
    const sign = useMemo(() => wrappedFacadeSign(signTop, signMain, meta.signAspect, language), [signTop, signMain, meta.signAspect, language]);

    // Les 24 heures : l'éclat de chaque ampoule, la part du moment de la journée pour la phrase.
    const minutes = useMemo(() => wrappedFacadeClock(data.listeningClock), [data.listeningClock]);
    const levels = useMemo(() => wrappedFacadeLevels(minutes, time?.hour ?? null), [minutes, time?.hour]);
    const period = time ? wrappedFacadePeriod(time.hour) : null;
    const share = period ? wrappedFacadePeriodShare(minutes, period) : null;
    const caption = time ? share !== null ? t(`wrappedFacade.caption.${period}`, { percent: share }) : t('wrappedFacade.caption.plain')
        : record ? t('wrappedFacade.caption.record') : '';
    const topHours = wrappedFacadeTopHours(minutes).map(hour => formatWrappedFacadeTime({ hour, minutes: 0 }, language)).join(', ');

    // Calé sur la musique à l'arrivée : la première plaque s'allume sur un temps. Figé au montage, la page ne rejoue pas son entrée.
    const start = useWrappedBeatDelay(0.4);
    const plan = useMemo(() => wrappedFacadePlan(sign.count, start), [sign.count, start]);

    // La marquise qui s'embrase et le ticket qui se pose font vibrer le téléphone, tant que la page est à l'écran.
    const hasTicket = Boolean(record);
    // Une fois la marquise embrasée et les plaques fondues dans le verre, on retire leurs pseudo-éléments invisibles.
    const [lit, setLit] = useState(reduced);
    useEffect(() => {
        if (reduced || unlit) {
            setLit(reduced);
            return undefined;
        }
        const timer = window.setTimeout(() => setLit(true), (plan.lights + 0.72) * 1000);
        return () => window.clearTimeout(timer);
    }, [plan.lights, reduced, unlit]);
    useEffect(() => {
        if (reduced) return undefined;
        const timers = [window.setTimeout(() => { if (presentRef.current) wrappedHaptic('reveal'); }, plan.lights * 1000)];
        if (hasTicket) timers.push(window.setTimeout(() => { if (presentRef.current) wrappedHaptic('tick'); }, (plan.ticket + 0.35) * 1000));
        return () => timers.forEach(timer => window.clearTimeout(timer));
    }, [plan, reduced, hasTicket]);

    // Le caisson à plat, à sa taille dans le rendu : la matrice le couche ensuite sur ses quatre coins.
    const flat = useMemo(() => {
        const size = wrappedFacadeQuadSize(meta.sign);
        return { ...size, matrix: wrappedRoomMatrixCss(size.width, size.height, meta.sign) };
    }, [meta]);
    // Le chenillard regroupe les ~57 ampoules en 4 calques par phase (au lieu d'un calque GPU par ampoule).
    const bulbGroups = useMemo(() => {
        if (!asset || !meta.bulbs?.length) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [x, y, radius] of meta.bulbs) {
            const pad = radius * 3.5;
            if (x - pad < minX) minX = x - pad;
            if (y - pad < minY) minY = y - pad;
            if (x + pad > maxX) maxX = x + pad;
            if (y + pad > maxY) maxY = y + pad;
        }
        const left = Math.floor(minX), top = Math.floor(minY);
        const width = Math.ceil(maxX - left), height = Math.ceil(maxY - top);
        const phases: (readonly [number, number, number])[][] = [[], [], [], []];
        meta.bulbs.forEach((bulb, index) => phases[index % 4].push([bulb[0] - left, bulb[1] - top, bulb[2]]));
        return { left, top, width, height, phases };
    }, [asset, meta.bulbs]);
    const posters = useMemo(() => wrappedFacadePosters(data), [data]);
    // Définition des lettres dessinées : pixels d'écran par pixel du rendu, plafonnée sur téléphone.
    const density = Math.min(lean ? 1.5 : 2.5, Math.max(0.5, fit.scale * (window.devicePixelRatio || 1) * (lean ? 1 : 1.2)));
    const maxGlyphPixels = lean ? LEAN_GLYPH_MAX_PIXELS : GLYPH_MAX_PIXELS;

    // Où tombe la marquise à l'écran : le texte se range à sa gauche, à la hauteur de son bord haut, ou au-dessus d'elle.
    const copy = useMemo(() => wrappedFacadeCopy(box, meta, fit, tall), [box, meta, fit, tall]);
    // Le ticket : du côté où il cache le moins une vitrine (sur un écran haut, il est au milieu de la chaussée).
    const ticket = useMemo(() => wrappedFacadeTicketSide(box[0], meta, fit), [box, meta, fit]);
    const style = {
        '--facade-room': `${Math.round(copy.room)}px`,
        '--facade-sign-top': `${Math.round(fit.y + meta.sign[0][1] * fit.scale)}px`,
        '--facade-ticket-room': `${Math.round(ticket.room)}px`,
        '--facade-letters': `${plan.letters}s`, '--facade-step': `${plan.step}s`, '--facade-lights': `${plan.lights}s`,
        '--facade-hours': `${plan.hours}s`, '--facade-hour-step': `${plan.hourStep}s`, '--facade-peak': `${plan.peak}s`, '--facade-ticket': `${plan.ticket}s`,
    } as CSSProperties;

    return <WrappedPage ref={page} name="facade" label={t('wrappedStory.scenes.rhythm')} className="wrapped-facade" data-view={view} data-copy={copy.layout} data-ticket={tall ? undefined : ticket.side}
        data-record={record ? '' : undefined} data-bare={asset ? undefined : ''} data-unlit={unlit || undefined} data-lit={lit && !unlit ? '' : undefined} style={style}>
        <div className="wrapped-page-backdrop" aria-hidden="true">
            <div className="wrapped-facade-camera" style={{ transformOrigin: `${fit.x + (meta.sign[0][0] + meta.sign[2][0]) / 2 * fit.scale}px ${fit.y + (meta.sign[0][1] + meta.sign[2][1]) / 2 * fit.scale}px` }}>
                <div className="wrapped-facade-plate" style={{ width: meta.size[0], height: meta.size[1], transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})`, backgroundImage: meta.placeholder ? `url("${meta.placeholder}")` : undefined }}>
                    {asset && <>
                        <img src={asset.base} alt="" decoding="async" draggable={false} className="wrapped-facade-layer" data-layer="base" />
                        <div className="wrapped-facade-tint" />
                        <img src={asset.glow} alt="" decoding="async" draggable={false} className="wrapped-facade-layer" data-layer="glow" />
                        <img src={asset.lights} alt="" decoding="async" draggable={false} onError={() => setUnlit(true)} className="wrapped-facade-layer" data-layer="lights" />
                        {meta.showcases.map((quad, index) => <Showcase key={index} quad={quad} src={posters[index]} />)}
                        <Blade quad={meta.blade} density={density} maxPixels={maxGlyphPixels} />
                    </>}
                    <div className="wrapped-facade-sign" style={{ width: flat.width, height: flat.height, fontSize: flat.height, transform: flat.matrix }}>
                        <div className="wrapped-facade-lines" data-layout={sign.layout} style={{ gap: `${sign.layout === 'row' ? sign.gutter : sign.gap}em` }}>
                            {sign.side.length > 0 && <div className="wrapped-facade-side" style={{ gap: `${sign.gap}em` }}>
                                {sign.side.map((line, index) => <SignLine key={index} line={line} density={density} maxPixels={maxGlyphPixels} />)}
                            </div>}
                            {sign.main && <SignLine line={sign.main} density={density} maxPixels={maxGlyphPixels} main />}
                        </div>
                    </div>
                    {/* Le chenillard : sur le tour du caisson, une petite ampoule sur quatre prend tour à tour un éclat de plus (4 calques groupés par phase). */}
                    {bulbGroups && bulbGroups.phases.map((bulbs, phase) => <div key={phase} className="wrapped-facade-bulbs"
                        style={{ left: bulbGroups.left, top: bulbGroups.top, width: bulbGroups.width, height: bulbGroups.height, '--p': phase } as CSSProperties}>
                        {bulbs.map(([x, y, radius], index) => <i key={index} className="wrapped-facade-bulb" style={{ left: x, top: y, '--r': `${radius}px` } as CSSProperties} />)}
                    </div>)}
                    {/* Chaque heure : un globe éteint, posé sur celui du rendu, et sa lumière par-dessus, à l'éclat de l'heure. */}
                    {meta.hours.map(([x, y, radius], hour) => <i key={hour} className="wrapped-facade-hour" data-peak={hour === time?.hour || undefined}
                        style={{ left: x, top: y, '--r': `${radius}px`, '--level': levels[hour], '--i': hour } as CSSProperties}>
                        {levels[hour] > 0 && <b />}
                    </i>)}
                </div>
            </div>
            <div className="wrapped-facade-shade" />
        </div>
        <div className="wrapped-facade-copy">
            <p className="wrapped-page-kicker wrapped-facade-kicker">{t('wrappedFacade.kicker')}</p>
            {/* L'enseigne joue le titre en lettres de lumière ; le vrai titre se lit d'un trait (et s'affiche sur téléphone, où l'enseigne est petite). */}
            <h2 className="wrapped-page-title wrapped-facade-title">{title}</h2>
            {caption && <p className="wrapped-page-caption wrapped-facade-caption">{caption}</p>}
            {minutes && <p className="wrapped-facade-legend">{t('wrappedFacade.legend')}</p>}
            {topHours && <p className="sr-only">{t('wrappedFacade.hoursLabel', { hours: topHours })}</p>}
        </div>
        {record && <Ticket date={recordDate} weekday={wrappedFacadeWeekday(record.date, language)} duration={formatWrappedDuration(record.minutes, language)} number={wrappedFacadeTicketNumber(record.date)} />}
    </WrappedPage>;
}

/**
 * Une ligne de l'enseigne. Chaque lettre a sa plaque : éteinte, elle se devine
 * à peine sur le verre sombre ; sa face allumée vient par-dessus, à son tour.
 * Quand la marquise s'embrase, les plaques se fondent dans le verre allumé : il
 * reste des lettres noires sur le caisson, comme sur une vraie marquise.
 */
function SignLine({ line, density, maxPixels, main = false }: { line: WrappedFacadeLine; density: number; maxPixels: number; main?: boolean }) {
    return <div className="wrapped-facade-line" data-line={main ? 'main' : 'side'} style={{ fontSize: `${line.height * line.font}em`, height: `${1 / line.font}em` }}>
        {line.tiles.map((tile, index) => <span key={index} className="wrapped-facade-tile" data-space={tile.space || undefined} style={{ width: `${tile.width}em` }}>
            {!tile.space && <span className="wrapped-facade-letter" style={{ '--i': tile.order } as CSSProperties}>
                {tile.char}
                <Glyph text={tile.char} density={density} maxPixels={maxPixels} />
            </span>}
        </span>)}
    </div>;
}

/** L'enseigne verticale : des lettres de néon, éteintes puis allumées avec la marquise. */
function Blade({ quad, density, maxPixels }: { quad: WrappedFacadeQuad; density: number; maxPixels: number }) {
    const { width, height } = wrappedFacadeQuadSize(quad);
    return <div className="wrapped-facade-blade" style={{ width, height, fontSize: width, transform: wrappedRoomMatrixCss(width, height, quad) }}>
        {BLADE.map((letter, index) => <span key={index} className="wrapped-facade-neon">
            {letter}
            <Glyph text={letter} density={density} maxPixels={maxPixels} />
            <b style={{ '--i': index } as CSSProperties}>{letter}<Glyph text={letter} density={density} maxPixels={maxPixels} glow /></b>
        </span>)}
        <span className="wrapped-facade-neon wrapped-facade-kana" lang="ja">
            {BLADE_KANA}
            <Glyph text={BLADE_KANA} density={density} maxPixels={maxPixels} />
            <b style={{ '--i': BLADE.length } as CSSProperties}>{BLADE_KANA}<Glyph text={BLADE_KANA} density={density} maxPixels={maxPixels} glow /></b>
        </span>
    </div>;
}

/**
 * Le texte de l'enseigne, dessiné dans une toile. Sous la perspective de la
 * façade (`matrix3d`), Zen et Firefox découpent les grands glyphes : il ne
 * restait sur le caisson que des morceaux de « 21 h » et de « MOVIX ». Une
 * image, elle, se déforme sans défaut (les affiches des vitrines le montrent) :
 * la lettre devient donc une image, à la définition de l'écran. Le texte reste
 * dans la page, transparent : c'est lui qui donne sa taille à la boîte.
 *
 * Elle se cale comme le texte en CSS : centrée dans sa boîte, ligne haute d'un
 * corps (`line-height: 1`), même fonte, même couleur. `glow` : le halo du néon
 * (les trois `text-shadow` que la feuille de style donnait au texte).
 */
function Glyph({ text, density, maxPixels, glow = false }: { text: string; density: number; maxPixels: number; glow?: boolean }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const canvas = ref.current;
        const box = canvas?.parentElement;
        if (!canvas || !box) return undefined;
        let alive = true;
        let font = '';
        const draw = () => {
            const context = canvas.getContext('2d');
            const style = getComputedStyle(canvas);
            const size = parseFloat(style.fontSize);
            const width = box.offsetWidth, height = box.offsetHeight;
            if (!alive || !context || !size || !width || !height) return;
            font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
            // De la marge autour de la boîte : pour le halo, et pour un glyphe qui déborderait un peu de sa chasse.
            const pad = size * (glow ? 1.7 : 0.15);
            const outerWidth = width + 2 * pad, outerHeight = height + 2 * pad;
            const scale = Math.min(density, Math.sqrt(maxPixels / (outerWidth * outerHeight)));
            canvas.width = Math.max(1, Math.round(outerWidth * scale));
            canvas.height = Math.max(1, Math.round(outerHeight * scale));
            Object.assign(canvas.style, { left: `${-pad}px`, top: `${-pad}px`, width: `${outerWidth}px`, height: `${outerHeight}px` });
            const sx = canvas.width / outerWidth;
            context.setTransform(sx, 0, 0, canvas.height / outerHeight, 0, 0);
            context.clearRect(0, 0, outerWidth, outerHeight);
            context.font = font;
            context.textAlign = 'center';
            context.textBaseline = 'alphabetic';
            // Ligne haute d'un corps, centrée : la ligne de base tombe à mi-hauteur, décalée de (ascendante − descendante) / 2.
            const metrics = context.measureText(text);
            const ascent = metrics.fontBoundingBoxAscent ?? size * 0.9, descent = metrics.fontBoundingBoxDescent ?? size * 0.22;
            const x = pad + width / 2, y = pad + height / 2 + (ascent - descent) / 2;
            context.fillStyle = style.color;
            if (glow) {
                const rgb = style.getPropertyValue('--wrapped-highlight-rgb').trim() || '255, 255, 255';
                // Du halo le plus large au plus serré, comme CSS empile ses ombres ; le flou d'une toile se compte en pixels de la toile.
                for (const [blur, alpha] of [[1.1, 0.55], [0.42, 0.9], [0.1, 1]] as const) {
                    context.shadowColor = `rgba(${rgb}, ${alpha})`;
                    context.shadowBlur = blur * size * sx;
                    context.fillText(text, x, y);
                }
                context.shadowColor = 'transparent';
                context.shadowBlur = 0;
            }
            context.fillText(text, x, y);
        };
        draw();
        // La fonte arrive peut-être après le premier dessin : on redessine quand elle est là.
        const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
        if (fonts && font) void fonts.load(font, text).then(draw, () => undefined);
        fonts?.addEventListener?.('loadingdone', draw);
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
        observer?.observe(box);
        return () => {
            alive = false;
            fonts?.removeEventListener?.('loadingdone', draw);
            observer?.disconnect();
            canvas.width = 0;
            canvas.height = 0;
        };
    }, [text, density, maxPixels, glow]);
    return <canvas ref={ref} className="wrapped-facade-glyph" aria-hidden="true" />;
}

/** Une vitrine : l'affiche d'un des deux premiers titres du membre, éclairée par le rendu (elle se multiplie avec lui). */
function Showcase({ quad, src }: { quad: WrappedFacadeQuad; src: string | null }) {
    const [failed, setFailed] = useState(false);
    const { width, height } = wrappedFacadeQuadSize(quad);
    if (!src || failed) return null;
    return <div className="wrapped-facade-case" style={{ width, height, transform: wrappedRoomMatrixCss(width, height, quad) }}>
        <img src={src} alt="" decoding="async" draggable={false} onError={() => setFailed(true)} />
    </div>;
}

/** Le ticket du jour record, déchiré à la souche : tout en CSS. La souche est un décor. */
function Ticket({ date, weekday, duration, number }: { date: string; weekday: string; duration: string; number: string }) {
    const { t } = useTranslation();
    return <div className="wrapped-facade-ticket" style={{ '--chars': Math.max(6, Array.from(date).length) } as CSSProperties}>
        <div className="wrapped-facade-ticket-paper">
            <div className="wrapped-facade-ticket-body">
                <p className="wrapped-facade-ticket-kicker">{t('wrappedFacade.ticket.kicker')}</p>
                <p className="wrapped-facade-ticket-date">
                    {weekday && <span className="wrapped-facade-ticket-day">{weekday} </span>}
                    {date}
                </p>
                <p className="wrapped-facade-ticket-duration">{t('wrappedFacade.ticket.duration', { duration })}</p>
            </div>
            <div className="wrapped-facade-ticket-stub" aria-hidden="true">
                <span>{t('wrappedFacade.ticket.admit')}</span>
                {number && <span>{t('wrappedFacade.ticket.number', { number })}</span>}
            </div>
        </div>
    </div>;
}
