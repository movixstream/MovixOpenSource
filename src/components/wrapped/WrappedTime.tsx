import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useIsPresent, useReducedMotion } from 'framer-motion';
import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import { formatWrappedDuration, wrappedTopPercent } from '@/utils/wrappedPresentation';
import {
    WRAPPED_HALL_MINE, WRAPPED_HALL_SWEEP, wrappedFormatShares, wrappedHallBeam, wrappedHallCues, wrappedHallSeats, wrappedHallSeed, wrappedHallTimes,
    wrappedTimeBoard, wrappedTimeComparison, wrappedTimeTotal, type WrappedBoardTile,
} from '@/utils/wrappedTime';
import { useWrappedBeatDelay, useWrappedSound } from './wrappedSoundContext';
import { WRAPPED_HALL_MAX_WIDTH, wrappedHallAsset, type WrappedHallAsset } from './wrappedHallAssets';
import WrappedPage from './WrappedPage';
import { WrappedGlow } from './WrappedStage';
import './wrappedTime.css';

/** Couleur de chaque format, du plus regardé au moins regardé. */
const FORMAT_COLORS = ['var(--wrapped-primary)', 'var(--wrapped-light)', 'var(--wrapped-highlight)', 'var(--wrapped-muted)'];

/** Au-delà, la comparaison prend une ligne de plus : son titre rétrécit pour tenir sous le panneau. */
const LONG_LEAD = 32;

/** La flaque de lumière déborde du pied du cône sur les fauteuils voisins : son halo, en largeurs de cône. */
const POOL_SPILL = 2.3;

/**
 * Page 3.2, « Ton temps », plein cadre. Premier temps : le grand panneau à
 * volets d'un hall de cinéma traverse l'écran et tourne jusqu'au total ; une
 * comparaison tombe sur un temps de la musique, avec la part de chaque format.
 * Quand le classement est connu, un second temps montre une salle de
 * 100 sièges vue depuis la scène, sur toute la hauteur de l'écran : autant de
 * sièges s'allument que le pourcentage, puis le projecteur de la cabine balaie
 * la rangée et se pose sur le tien. Tout le mouvement est en CSS
 * (`wrappedTime.css`), hors du fil principal ; le récit passe d'un temps à
 * l'autre (`beat`).
 */
export default function WrappedTime({ data, beat }: { data: WrappedData; beat: number }) {
    const { t, i18n } = useTranslation();
    const { beatDelay } = useWrappedSound();
    const prefersReduced = Boolean(useReducedMotion());
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    const beatRef = useRef(beat);
    beatRef.current = beat;
    const total = wrappedTimeTotal(data.stats.totalMinutes);
    const word = t(total.unit === 'hours' ? 'wrappedTime.hours' : 'wrappedTime.minutes', { count: total.value }).toLocaleUpperCase(i18n.language);
    const board = useMemo(() => wrappedTimeBoard(total.value, word), [total.value, word]);
    // Figé au montage : le panneau tourne une fois, part sur un temps de la musique et la comparaison tombe sur le suivant.
    const [plan] = useState(() => {
        const start = beatDelay(0.35);
        return { reduced: prefersReduced, start, after: beatDelay(start + board.settle + 0.1) };
    });
    // Une fois posé, le panneau ne garde que le dernier signe de chaque palette : bien moins
    // de couches à l'écran, et la bonne valeur même si les animations CSS ne tournent pas.
    const [settled, setSettled] = useState(false);
    const still = plan.reduced || settled;
    // Revenir de la salle au panneau se dit aussi au lecteur d'écran.
    const [visited, setVisited] = useState(beat === 1);
    if (beat === 1 && !visited) setVisited(true);
    const comparison = wrappedTimeComparison(data.stats.totalMinutes);
    const shares = wrappedFormatShares(data.byType);
    const topPercent = wrappedTopPercent(data.stats.percentile);
    // La salle à la taille de cet écran, choisie une fois ; sans rendu, le classement s'affiche seul.
    const [hall] = useState(() => topPercent === null ? null : wrappedHallAsset(Math.min(window.innerWidth, WRAPPED_HALL_MAX_WIDTH), window.devicePixelRatio || 1));
    const percent = topPercent === null ? '' : new Intl.NumberFormat(i18n.language).format(topPercent);
    const boardLabel = t('wrappedTime.boardLabel', { year: data.year, duration: formatWrappedDuration(data.stats.totalMinutes, i18n.language) });
    const compareLead = comparison ? t(`wrappedTime.compare.${comparison.lead.key}`, { count: comparison.lead.count }) : '';
    const rankText = topPercent === null ? '' : `${t('wrappedTime.rankTitle', { percent })}. ${t('wrappedTime.rankCaption', { count: topPercent })}`;
    const announcement = beat === 1 ? rankText : visited ? [boardLabel, compareLead].filter(Boolean).join('. ') : '';
    // Sans comparaison (moins d'un épisode), le surtitre sert de titre à la page.
    const Kicker = comparison ? 'p' : 'h2';

    // Le dernier chiffre posé fait vibrer le téléphone, sauf si la page est partie ou si la salle a déjà pris sa place.
    useEffect(() => {
        if (plan.reduced) return undefined;
        const end = plan.start + board.settle;
        const buzz = window.setTimeout(() => { if (presentRef.current && beatRef.current === 0) wrappedHaptic('reveal'); }, end * 1000);
        const rest = window.setTimeout(() => setSettled(true), (end + 0.25) * 1000);
        return () => { window.clearTimeout(buzz); window.clearTimeout(rest); };
    }, [plan, board.settle]);

    const state = (index: number) => index === beat ? 'active' : index < beat ? 'past' : 'next';
    return <WrappedPage name="time" label={t('wrappedStory.scenes.time')} className="wrapped-time" data-beat={beat} style={{ '--time-after': `${plan.after}s` } as CSSProperties}>
        <div className="wrapped-page-backdrop" aria-hidden="true">
            <div className="wrapped-time-haze" data-for="board" />
            <div className="wrapped-time-haze" data-for="hall" />
        </div>
        <div className="wrapped-time-beat" data-scene="board" data-state={state(0)} aria-hidden={beat !== 0 || undefined}>
            <Kicker className="wrapped-page-kicker wrapped-time-kicker">{t('wrappedTime.kicker')}</Kicker>
            {/* Chiffres et lettres connaissent le nombre de palettes des deux rangées : sur écran large, elles se partagent la même ligne. */}
            <div className="wrapped-time-board" role="img" aria-label={boardLabel} style={{ '--nd': board.digits.length, '--nl': Math.max(1, board.letters.length) } as CSSProperties}>
                <div className="wrapped-time-board-head">
                    <span>{t('wrappedTime.boardTotal', { year: data.year })}</span>
                    <span className="wrapped-time-board-room"><Clock strokeWidth={2.4} aria-hidden="true" />{t('wrappedTime.boardRoom')}</span>
                </div>
                <div className="wrapped-time-row" data-kind="digits">
                    {board.digits.map((tile, index) => <FlapTile key={index} tile={tile} start={plan.start} still={still} />)}
                </div>
                <div className="wrapped-time-row" data-kind="letters">
                    {board.letters.map((tile, index) => <FlapTile key={index} tile={tile} start={plan.start} still={still} />)}
                </div>
            </div>
            <div className="wrapped-time-after">
                {comparison && <WrappedGlow className="wrapped-time-rise wrapped-time-lead">
                    <h2 className="wrapped-page-title wrapped-time-compare" data-long={compareLead.length > LONG_LEAD || undefined}>{compareLead}</h2>
                    {comparison.extra && <p className="wrapped-page-caption wrapped-time-extra">{t(`wrappedTime.compare.${comparison.extra.key}`, { count: comparison.extra.count })}</p>}
                </WrappedGlow>}
                {shares.length > 0 && <div className="wrapped-time-rise wrapped-time-formats">
                    <p className="wrapped-time-formats-label" aria-hidden="true">{t('wrappedTime.formats')}</p>
                    {/* La barre se dévoile de gauche à droite : la fenêtre glisse, son contenu glisse d'autant en sens inverse et reste en place. */}
                    <div className="wrapped-time-bar" aria-hidden="true">
                        <div className="wrapped-time-bar-window">
                            <div className="wrapped-time-bar-fill">
                                {shares.map((share, index) => <span key={share.type} style={{ width: `${share.percent}%`, background: FORMAT_COLORS[index % FORMAT_COLORS.length] }} />)}
                            </div>
                        </div>
                    </div>
                    <ul className="wrapped-time-legend" aria-label={t('wrappedTime.formats')}>
                        {shares.map((share, index) => <li key={share.type}>
                            <i aria-hidden="true" style={{ background: FORMAT_COLORS[index % FORMAT_COLORS.length] }} />
                            {t('wrappedTime.share', { format: t(`wrappedTime.format.${share.type}`), percent: share.percent })}
                        </li>)}
                    </ul>
                </div>}
            </div>
        </div>
        {topPercent !== null && <div className="wrapped-time-beat" data-scene="hall" data-state={state(1)} data-hall={hall ? undefined : 'none'} aria-hidden={beat !== 1 || undefined}>
            <div className="wrapped-time-rank-copy">
                <WrappedGlow className="wrapped-time-rank-glow">
                    <p className="wrapped-page-kicker">{t('wrappedTime.rankKicker')}</p>
                    <h2 className="wrapped-time-rank">{t('wrappedTime.rankTitle', { percent })}</h2>
                    <p className="wrapped-page-caption wrapped-time-rank-caption">{t('wrappedTime.rankCaption', { count: topPercent })}</p>
                </WrappedGlow>
            </div>
            {hall && <WrappedHall asset={hall} data={data} percent={topPercent} lit={beat === 1} label={t('wrappedTime.hallLabel', { count: topPercent })} />}
        </div>}
        {/* Le récit annonce la page ; ses temps forts s'annoncent ici quand on passe de l'un à l'autre. */}
        <p className="sr-only" role="status">{announcement}</p>
    </WrappedPage>;
}

/**
 * Une palette du panneau, comme sur un tableau de gare : la moitié haute du
 * signe tombe et découvre le suivant, puis la moitié basse du suivant se pose.
 * Les plus anciennes moitiés hautes sont au-dessus, les plus récentes moitiés
 * basses aussi. En mouvement réduit, et une fois la palette posée, seul le
 * dernier signe est là.
 */
function FlapTile({ tile, start, still }: { tile: WrappedBoardTile; start: number; still: boolean }) {
    const glyphs = still ? tile.glyphs.slice(-1) : tile.glyphs;
    const last = glyphs.length - 1;
    return <span className="wrapped-time-tile">
        {glyphs.map((glyph, k) => {
            const fall = k < last ? tile.flaps[k] : undefined;
            const land = k > 0 ? tile.flaps[k - 1] : undefined;
            return <Fragment key={k}>
                <span className="wrapped-time-half" data-half="top" data-flap={fall ? 'fall' : undefined}
                    style={{ zIndex: last - k + 1, ...(fall && { animationDelay: `${start + tile.start + fall.at}s`, animationDuration: `${fall.duration / 2}s` }) }}>
                    <span>{glyph}</span>
                </span>
                <span className="wrapped-time-half" data-half="bottom" data-flap={land ? 'land' : undefined}
                    style={{ zIndex: k + 1, ...(land && { animationDelay: `${start + tile.start + land.at + land.duration / 2}s`, animationDuration: `${land.duration / 2}s` }) }}>
                    <span>{glyph}</span>
                </span>
            </Fragment>;
        })}
    </span>;
}

/**
 * La salle de 100 sièges, vue depuis la scène. Le rendu éteint prend la
 * couleur de l'ambiance ; les sièges allumés sont découpés dans l'atlas et
 * s'allument un à un quand le second temps arrive (et de nouveau à chaque
 * retour sur ce temps). Ils restent allumés pendant que le temps s'efface.
 */
function WrappedHall({ asset, data, percent, lit, label }: { asset: WrappedHallAsset; data: WrappedData; percent: number; lit: boolean; label: string }) {
    const seats = useMemo(() => wrappedHallSeats(percent, wrappedHallSeed(data)), [percent, data]);
    // Chaque arrivée sur le second temps rallume la salle depuis le noir.
    const [entry, setEntry] = useState({ lit, visits: lit ? 1 : 0 });
    if (entry.lit !== lit) setEntry({ lit, visits: entry.visits + (lit ? 1 : 0) });
    const [width, height] = asset.meta.size;
    const image = useRef<HTMLImageElement>(null);
    // Le rendu se décode pendant le premier temps : tant que la salle est invisible, le navigateur attend,
    // et elle arriverait floue (son aperçu) le temps du décodage.
    useEffect(() => {
        const node = image.current;
        if (node && typeof node.decode === 'function') node.decode().catch(() => undefined);
    }, []);
    return <div className="wrapped-time-hall" role="img" aria-label={label}>
        <div className="wrapped-time-room" style={{ aspectRatio: `${width} / ${height}`, backgroundImage: asset.meta.placeholder ? `url("${asset.meta.placeholder}")` : undefined }}>
            <img ref={image} src={asset.room} alt="" decoding="async" draggable={false} className="wrapped-time-room-image" />
            <div className="wrapped-time-room-tint" />
            {entry.visits > 0 && <HallLights key={entry.visits} asset={asset} seats={seats} lit={lit} />}
        </div>
    </div>;
}

function HallLights({ asset, seats, lit }: { asset: WrappedHallAsset; seats: number[]; lit: boolean }) {
    const { t } = useTranslation();
    const reduced = Boolean(useReducedMotion());
    const present = useIsPresent();
    const presentRef = useRef(present);
    presentRef.current = present;
    // Calé sur la musique à l'arrivée du temps : le premier siège s'allume sur un temps.
    const start = useWrappedBeatDelay(0.45);
    const times = useMemo(() => wrappedHallTimes(seats.length), [seats.length]);
    const cues = useMemo(() => wrappedHallCues(times), [times]);
    const { meta } = asset;
    const [width, height] = meta.size;
    const [atlasWidth, atlasHeight] = meta.atlas;
    const mine = meta.seats[WRAPPED_HALL_MINE];
    // Le faisceau part de la lentille de la cabine et vise ton siège, où qu'il soit dans le rendu.
    const beam = useMemo(() => mine ? wrappedHallBeam(meta.size, mine.box) : null, [meta, mine]);
    const mineAt = start + cues.mine;

    // Ton siège fait vibrer le téléphone, tant que la salle est à l'écran.
    useEffect(() => {
        if (reduced || !lit) return undefined;
        const timer = window.setTimeout(() => { if (presentRef.current) wrappedHaptic('reveal'); }, mineAt * 1000);
        return () => window.clearTimeout(timer);
    }, [mineAt, reduced, lit]);

    // Position en pour cent du rendu : la même mise en place tient à toutes les tailles de salle.
    const x = (value: number) => `${value / width * 100}%`;
    const y = (value: number) => `${value / height * 100}%`;
    // En mouvement réduit, rien n'attend : la salle est allumée d'emblée, le faisceau vient en fondu.
    const at = (seconds: number) => reduced ? undefined : `${Math.round((start + seconds) * 1000) / 1000}s`;
    // La boîte du cône part de la lentille, pointe vers le bas et tourne autour d'elle jusqu'à ton siège.
    const spot = beam && {
        left: x(beam.origin[0]), top: y(beam.origin[1]), width: x(beam.width), height: y(beam.reach),
        '--spot-to': `${beam.angle}deg`, '--spot-from': `${beam.from}deg`, '--spot-half': `${beam.half}deg`, '--spot-sweep': `${WRAPPED_HALL_SWEEP}s`,
        animationDelay: at(cues.beam),
    } as CSSProperties;
    return <>
        {/* La salle s'assombrit autour de ton siège quand le projecteur s'allume : les sièges dorés, posés au-dessus, ressortent. */}
        {beam && <span className="wrapped-time-room-dim" style={{ '--mine-x': x(beam.target[0]), '--mine-y': y(beam.target[1]), animationDelay: at(cues.beam) } as CSSProperties} />}
        {seats.map((index, order) => {
            const seat = meta.seats[index];
            if (!seat) return null;
            const [left, top, seatWidth, seatHeight] = seat.box;
            const [spriteX, spriteY] = seat.sprite;
            // Position en pour cent : le même découpage tient à toutes les tailles d'image.
            const offsetX = atlasWidth === seatWidth ? 0 : spriteX / (atlasWidth - seatWidth) * 100;
            const offsetY = atlasHeight === seatHeight ? 0 : spriteY / (atlasHeight - seatHeight) * 100;
            const isMine = index === WRAPPED_HALL_MINE;
            return <span key={index} className="wrapped-time-seat" data-mine={isMine || undefined} style={{
                left: x(left), top: y(top), width: x(seatWidth), height: y(seatHeight),
                backgroundImage: `url("${asset.seats}")`,
                backgroundSize: `${atlasWidth / seatWidth * 100}% ${atlasHeight / seatHeight * 100}%`,
                backgroundPosition: `${offsetX}% ${offsetY}%`,
                animationDelay: at(isMine ? cues.mine : times[order]),
            }} />;
        })}
        {/* Le faisceau : deux couches jumelles, même boîte et même balayage. D'abord un voile de lumière devant les sièges… */}
        {spot && <span className="wrapped-time-spot" data-layer="haze" style={spot}>
            <span className="wrapped-time-spot-cone" />
        </span>}
        {/* … puis l'éclat qui s'ajoute à la salle : le halo du cône et sa poussière, son cœur, la flaque sur ton siège. */}
        {spot && beam && <span className="wrapped-time-spot" data-layer="glow" style={spot}>
            <span className="wrapped-time-spot-shine"><i className="wrapped-time-spot-dust" /></span>
            <span className="wrapped-time-spot-core" />
            <span className="wrapped-time-spot-pool" style={{ top: `${beam.length / beam.reach * 100}%`, width: `${beam.pool * POOL_SPILL / beam.width * 100}%` }} />
        </span>}
        {beam && <span className="wrapped-time-lens" style={{ left: x(beam.origin[0]), top: y(beam.origin[1]), animationDelay: at(cues.beam) }} />}
        {/* L'étiquette se tient au pied de ton siège : au-dessus, elle couperait le faisceau juste avant qu'il n'arrive. */}
        {mine && <span className="wrapped-time-pin" style={{ left: x(mine.anchor[0]), top: y(mine.box[1] + mine.box[3]), animationDelay: at(cues.pin) }}>
            {t('wrappedTime.you')}
        </span>}
    </>;
}
