/**
 * Page « Ton temps » du Wrapped (3.2) : le total sur un panneau à palettes,
 * une comparaison parlante, la part de chaque format, puis le classement dans
 * une salle de 100 sièges. Fonctions pures, testées sans navigateur.
 */
import type { WrappedData, WrappedTypeStats } from '../services/wrappedService';
import type { WrappedScene } from '../types/wrapped';
import { wrappedTopPercent } from './wrappedPresentation.ts';

/** Durée d'une chute de palette en début de course (s) ; les dernières sont plus lentes. */
export const WRAPPED_FLAP_STEP = 0.07;
export const WRAPPED_FLAP_DIGITS = '0123456789';
export const WRAPPED_FLAP_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Durée de la page quand le classement s'ajoute au total (ms). */
export const WRAPPED_TIME_SCENE_MS = 12000;

/** Salle du classement : 10 rangs de 10, le rang 0 au pied de la scène, l'allée entre les places 4 et 5. */
export const WRAPPED_HALL_ROWS = 10;
export const WRAPPED_HALL_COLUMNS = 10;
export const WRAPPED_HALL_SEATS = WRAPPED_HALL_ROWS * WRAPPED_HALL_COLUMNS;
/** Ton siège : 5e rang depuis la scène, deuxième place à droite de l'allée. */
export const WRAPPED_HALL_MINE = 4 * WRAPPED_HALL_COLUMNS + 6;

const round = (value: number) => Math.round(value * 1000) / 1000;

export interface WrappedTimeTotal {
    value: number;
    unit: 'hours' | 'minutes';
}

/** Ce que le panneau affiche : les heures pleines, ou les minutes sous la première heure. */
export function wrappedTimeTotal(totalMinutes: number): WrappedTimeTotal {
    const total = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
    const hours = Math.floor(total / 60);
    return hours > 0 ? { value: hours, unit: 'hours' } : { value: total, unit: 'minutes' };
}

/**
 * Signes qu'une palette montre avant de s'arrêter sur `target`, le dernier :
 * elle part `flips` crans plus tôt dans son alphabet et avance dans l'ordre,
 * comme un vrai panneau. Un signe hors de l'alphabet (accent, espace) ne tourne pas.
 */
export function wrappedFlapSequence(target: string, flips: number, alphabet: string = WRAPPED_FLAP_DIGITS): string[] {
    const index = target.length === 1 ? alphabet.indexOf(target) : -1;
    const count = Number.isFinite(flips) ? Math.max(0, Math.floor(flips)) : 0;
    if (index < 0 || !count) return [target];
    const size = alphabet.length;
    return Array.from({ length: count + 1 }, (_, k) => alphabet[(((index - count + k) % size) + size) % size]);
}

export interface WrappedFlap {
    /** Départ de la chute, depuis le départ de la palette (s). */
    at: number;
    /** Chute complète : la moitié haute tombe, puis la moitié basse se pose (s). */
    duration: number;
}

/** Chutes successives d'une palette : vives au début, puis de plus en plus lentes, comme un panneau qui s'arrête. */
export function wrappedFlapTimes(flips: number, step = WRAPPED_FLAP_STEP): WrappedFlap[] {
    const count = Number.isFinite(flips) ? Math.max(0, Math.floor(flips)) : 0;
    const list: WrappedFlap[] = [];
    let at = 0;
    for (let k = 1; k <= count; k++) {
        const duration = step * (1 + 1.6 * (k / count) ** 2);
        list.push({ at: round(at), duration: round(duration) });
        at += duration;
    }
    return list;
}

export interface WrappedBoardTile {
    /** Signes montrés l'un après l'autre ; le dernier reste. */
    glyphs: string[];
    flaps: WrappedFlap[];
    /** Départ de la palette depuis le départ du panneau (s). */
    start: number;
}

export interface WrappedBoard {
    digits: WrappedBoardTile[];
    letters: WrappedBoardTile[];
    /** La dernière palette est posée (s, depuis le départ du panneau). */
    settle: number;
}

function tile(target: string, flips: number, alphabet: string, start: number): WrappedBoardTile {
    const glyphs = wrappedFlapSequence(target, flips, alphabet);
    return { glyphs, flaps: wrappedFlapTimes(glyphs.length - 1), start };
}

const tileEnd = (item: WrappedBoardTile) => item.start + item.flaps.reduce((sum, flap) => sum + flap.duration, 0);

/**
 * Le panneau entier : les chiffres partent ensemble et tournent d'autant plus
 * longtemps qu'ils sont à droite ; les lettres de l'unité tournent un peu,
 * l'une après l'autre. `word` arrive déjà en capitales.
 */
export function wrappedTimeBoard(value: number, word: string): WrappedBoard {
    const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    const digits = [...String(safe)].map((digit, i) => tile(digit, 5 + 2 * i, WRAPPED_FLAP_DIGITS, 0));
    const letters = [...word].map((letter, j) => tile(letter, 3 + (j % 2), WRAPPED_FLAP_LETTERS, round(0.12 + j * 0.05)));
    const settle = round(Math.max(0, ...digits.map(tileEnd), ...letters.map(tileEnd)));
    return { digits, letters, settle };
}

export interface WrappedTimeComparison {
    lead: { key: 'days' | 'films' | 'episodes'; count: number };
    extra: { key: 'tokyo' | 'nights'; count: number } | null;
}

/**
 * Le total ramené à une image : des jours sans dormir et des allers-retours
 * Paris–Tokyo (14 h de vol chaque fois) au-delà d'une journée, des films de deux
 * heures et des nuits de sommeil au-delà de deux heures, sinon des épisodes de
 * sitcom (22 min). Moins d'un épisode : rien à comparer. Toujours arrondi vers
 * le bas, pour ne jamais gonfler le total, et à partir des minutes arrondies
 * comme sur le panneau : « 2 HEURES » vaut bien un film.
 */
export function wrappedTimeComparison(totalMinutes: number): WrappedTimeComparison | null {
    const minutes = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
    const hours = minutes / 60;
    if (hours >= 24) {
        const trips = Math.floor(hours / 28);
        return { lead: { key: 'days', count: Math.floor(hours / 24) }, extra: trips >= 1 ? { key: 'tokyo', count: trips } : null };
    }
    if (hours >= 2) {
        const nights = Math.floor(hours / 8);
        return { lead: { key: 'films', count: Math.floor(hours / 2) }, extra: nights >= 1 ? { key: 'nights', count: nights } : null };
    }
    const episodes = Math.floor(minutes / 22);
    return episodes >= 1 ? { lead: { key: 'episodes', count: episodes }, extra: null } : null;
}

export interface WrappedFormatShare {
    type: WrappedTypeStats['type'];
    minutes: number;
    percent: number;
}

/**
 * Part de chaque format en pour cent entiers qui font toujours 100 (méthode
 * des plus forts restes), du plus regardé au moins regardé. Un format qui
 * reçoit 0 % dans ce partage (il pèse moins d'un pour cent) disparaît plutôt
 * que d'afficher « 0 % ».
 */
export function wrappedFormatShares(items: readonly WrappedTypeStats[]): WrappedFormatShare[] {
    const valid = items.filter(item => Number.isFinite(item.minutes) && item.minutes > 0);
    const total = valid.reduce((sum, item) => sum + item.minutes, 0);
    if (!total) return [];
    const shares = valid.map(item => {
        const exact = item.minutes / total * 100;
        return { type: item.type, minutes: item.minutes, percent: Math.floor(exact), rest: exact - Math.floor(exact) };
    });
    let missing = 100 - shares.reduce((sum, share) => sum + share.percent, 0);
    for (const share of [...shares].sort((a, b) => b.rest - a.rest)) {
        if (missing <= 0) break;
        share.percent += 1;
        missing -= 1;
    }
    return shares.filter(share => share.percent > 0).sort((a, b) => b.minutes - a.minutes)
        .map(({ type, minutes, percent }) => ({ type, minutes, percent }));
}

/** Générateur pseudo-aléatoire à graine (mulberry32) : le même tirage pour la même graine. */
function seeded(seed: number) {
    let state = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = state;
        mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Sièges allumés pour un « top X % » : X sièges sur 100, le tien compris et
 * allumé en dernier ; les autres tirés au hasard, toujours les mêmes pour une
 * même graine (le récit rejoué rallume la même salle).
 */
export function wrappedHallSeats(percent: number, seed: number): number[] {
    const count = Number.isFinite(percent) ? Math.max(1, Math.min(WRAPPED_HALL_SEATS, Math.round(percent))) : 1;
    const others = Array.from({ length: WRAPPED_HALL_SEATS }, (_, i) => i).filter(i => i !== WRAPPED_HALL_MINE);
    const next = seeded(seed);
    for (let i = 0; i < count - 1; i++) {
        const j = i + Math.floor(next() * (others.length - i));
        [others[i], others[j]] = [others[j], others[i]];
    }
    return [...others.slice(0, count - 1), WRAPPED_HALL_MINE];
}

/** Attente avant ton siège, une fois les autres allumés (s) : le temps que le projecteur balaie la rangée et te trouve. */
export const WRAPPED_HALL_PAUSE = 0.9;

/**
 * Instants où les sièges s'allument (s), dans l'ordre de `wrappedHallSeats` :
 * les autres l'un après l'autre en 1,6 s au plus (le projecteur prend la suite),
 * le tien après un temps.
 */
export function wrappedHallTimes(count: number): number[] {
    const total = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
    const gap = total > 2 ? Math.min(0.32, 1.6 / (total - 2)) : 0;
    const others = Array.from({ length: total - 1 }, (_, i) => round(i * gap));
    const last = others.length ? others[others.length - 1] + WRAPPED_HALL_PAUSE : 0.2;
    return [...others, round(last)];
}

/** Durée du balayage du projecteur, de son allumage au fauteuil où il se pose (s). */
export const WRAPPED_HALL_SWEEP = 0.72;

export interface WrappedHallCues {
    /** Le projecteur de la cabine s'allume et commence à balayer la rangée. */
    beam: number;
    /** Il s'est posé : ton siège s'allume. */
    mine: number;
    /** L'étiquette « Toi » se pose au pied du siège. */
    pin: number;
}

/**
 * Le final de la salle, en secondes depuis le premier siège (`times` vient de
 * `wrappedHallTimes`) : une fois les autres allumés, le projecteur s'allume,
 * balaie la rangée et se pose ; ton siège s'allume alors, puis son étiquette.
 * Seul dans la salle, ton siège attend quand même que le projecteur l'ait trouvé.
 */
export function wrappedHallCues(times: readonly number[]): WrappedHallCues {
    const last = times.length ? times[times.length - 1] : 0;
    const beam = times.length > 1 ? times[times.length - 2] + 0.14 : 0.1;
    const mine = Math.max(last, beam + WRAPPED_HALL_SWEEP);
    return { beam: round(beam), mine: round(mine), pin: round(mine + 0.16) };
}

/**
 * La lentille du projecteur, dans la fenêtre de la cabine : part de la largeur
 * et de la hauteur du rendu (805,5 × 141,8 px sur 1600 × 2000, mesurés sur
 * l'image). Le JSON de la salle ne la donne pas.
 */
export const WRAPPED_HALL_LENS: readonly [number, number] = [0.5034, 0.0709];

export interface WrappedHallBeam {
    /** Le sommet du cône : la lentille (px du rendu). */
    origin: [number, number];
    /** Le point visé : le milieu du dossier (px du rendu). */
    target: [number, number];
    /** De la lentille au point visé (px du rendu). */
    length: number;
    /** Rotation CSS (°) qui amène sur le fauteuil un cône dessiné vers le bas : négative vers la droite de l'image. */
    angle: number;
    /** Demi-ouverture du cône (°) : sa lumière couvre le fauteuil et déborde sur ses voisins. */
    half: number;
    /** Diamètre de la flaque de lumière sur le fauteuil (px du rendu). */
    pool: number;
    /** Angle d'où part le balayage (°) : du côté de l'allée, pour traverser la rangée avant de se poser. */
    from: number;
    /** Longueur dessinée (px du rendu) : le cône dépasse le fauteuil et s'y éteint en fondu, sans bord. */
    reach: number;
    /** Largeur de la boîte qui contient tout le cône (px du rendu) : il la touche à ses deux coins du bas. */
    width: number;
}

/** Le cône se dessine un peu plus loin que le fauteuil : il s'éteint en fondu au lieu de s'arrêter net. */
export const WRAPPED_HALL_BEAM_OVER = 1.16;

const degrees = (radians: number) => radians * 180 / Math.PI;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Le faisceau qui part de la cabine et tombe sur un fauteuil, où qu'il soit :
 * `size` est la taille du rendu, `box` la boîte du fauteuil (x, y, largeur,
 * hauteur, comme dans le JSON). Le cône se dessine vers le bas depuis la
 * lentille, puis tourne de `angle` : son axe passe alors par le dossier.
 */
export function wrappedHallBeam(size: readonly [number, number], box: readonly [number, number, number, number], lens: readonly [number, number] = WRAPPED_HALL_LENS): WrappedHallBeam {
    const origin: [number, number] = [size[0] * lens[0], size[1] * lens[1]];
    const target: [number, number] = [box[0] + box[2] / 2, box[1] + box[3] * 0.4];
    const dx = target[0] - origin[0];
    // Un fauteuil est toujours sous la cabine ; une boîte fausse ne retourne pas le cône.
    const dy = Math.max(1, target[1] - origin[1]);
    const length = Math.hypot(dx, dy);
    const angle = -degrees(Math.atan2(dx, dy));
    // Un cône étroit se lit comme un rayon qui te désigne : le plein de sa lumière couvre ton fauteuil, sa pénombre touche les voisins.
    const pool = box[2] * 1.9;
    const half = clamp(degrees(Math.atan2(pool / 2, length)), 3.5, 16);
    // Le balayage part du côté de l'allée (au-delà, pour un fauteuil proche du centre), d'assez loin pour qu'on le voie tourner.
    const travel = clamp(Math.abs(angle) * 1.6, 14, 30);
    // Arrondis d'abord : la boîte se calcule sur les valeurs que la page reçoit, elle leur reste fidèle.
    const opening = round(half);
    const reach = round(length * WRAPPED_HALL_BEAM_OVER);
    return {
        origin: [round(origin[0]), round(origin[1])],
        target: [round(target[0]), round(target[1])],
        length: round(length),
        angle: round(angle),
        half: opening,
        pool: round(pool),
        from: round(angle + (angle <= 0 ? travel : -travel)),
        reach,
        // Les deux bords du cône, à ±half de l'axe, arrivent aux coins du bas de la boîte.
        width: round(2 * reach * Math.tan(opening * Math.PI / 180)),
    };
}

/** Graine de la salle, tirée de l'année et du total : le récit rejoué rallume la même salle. */
export function wrappedHallSeed(data: Pick<WrappedData, 'year' | 'stats'>): number {
    const minutes = Number.isFinite(data.stats.totalMinutes) ? Math.round(data.stats.totalMinutes) : 0;
    return Math.imul(data.year || 0, 2654435761) ^ minutes;
}

/** Ce que le JSON de la salle doit tenir pour que le compte des sièges soit juste. */
export interface WrappedHallLayout {
    rows: number;
    columns: number;
    seats: readonly { row: number; column: number }[];
}

/**
 * La salle rendue tient le contrat : 10 rangs de 10, rangée par rangée (l'indice
 * d'un siège vaut rang × colonnes + place). Sinon les sièges tirés tomberaient à
 * côté et « Toi » sur un autre siège : mieux vaut alors le classement seul.
 */
export function wrappedHallLayoutValid<T extends WrappedHallLayout>(layout: T | null | undefined): layout is T {
    if (!layout || layout.rows !== WRAPPED_HALL_ROWS || layout.columns !== WRAPPED_HALL_COLUMNS || !Array.isArray(layout.seats)) return false;
    return layout.seats.length === WRAPPED_HALL_SEATS
        && layout.seats.every((seat, index) => seat?.row * WRAPPED_HALL_COLUMNS + seat?.column === index);
}

const SINGLE_BEAT: readonly number[] = [0];
const TIME_BEATS: readonly number[] = [0, 0.46];

/**
 * Temps forts d'une page, chacun par son départ en part de la durée de la page.
 * « Ton temps » en a deux quand le classement est connu : le panneau, puis la
 * salle. Toucher ou flécher passe d'abord d'un temps à l'autre.
 */
export function wrappedSceneBeats(scene: WrappedScene, data: Pick<WrappedData, 'stats'>): readonly number[] {
    return scene === 'time' && wrappedTopPercent(data.stats.percentile) !== null ? TIME_BEATS : SINGLE_BEAT;
}

/** Temps fort atteint à cette part de la page. */
export function wrappedBeatAt(beats: readonly number[], fraction: number): number {
    let reached = 0;
    beats.forEach((start, index) => { if (fraction >= start) reached = index; });
    return reached;
}
