/**
 * Page 3.9 du Wrapped, « La course » : les affiches des titres courent sur une
 * piste de nuit rendue dans Blender (`brand/wrapped-track/`), mois par mois,
 * jusqu'à la photo-finish. Tout ce que la page calcule sans React ni
 * navigateur : contrat du JSON des rendus, projection de la piste, cadrage du
 * rendu dans la page, course (couloirs, avancée de chaque titre, ordre) et
 * durées.
 *
 * Le calcul de la course ne change pas : ce sont les minutes cumulées de
 * `wrappedRaceFrames`, celles de l'ancienne course à barres. Seul le dessin
 * change : une barre devient une distance sur la piste.
 */
import type { WrappedData, WrappedTopContent } from '@/services/wrappedService';
import { wrappedRaceFrames } from './wrappedStory.ts';
import { wrappedRoomMatrix, type WrappedRoomQuad } from './wrappedRoom.ts';

/** Les deux caméras du rendu : paysage (ordinateur) et portrait (téléphone). */
export type WrappedTrackKind = 'wide' | 'tall';
/** Mise en page : une colonne à gauche de la piste, ou des blocs empilés. */
export type WrappedTrackLayout = 'wide' | 'tall';
export type WrappedTrackPoint = [number, number];

/** `track-<caméra>.json`, écrit par `brand/wrapped-track/encode.py`. Toutes les mesures sont en pixels du rendu entier. */
export interface WrappedTrackMeta {
    /** Taille du rendu. */
    size: [number, number];
    /** Taille de la version « sm ». */
    small?: [number, number];
    /** Ce qui doit rester visible : tableau, couloirs à l'arrivée, sol devant la ligne (gauche, haut, droite, bas). */
    focus: [number, number, number, number];
    /** Caméra, 3 lignes de 4 : (s, p, z, 1) → (u·w, v·w, w). s en mètres vers la droite de l'image, p de 0 (départ) à 1 (arrivée), z la hauteur. */
    matrix: number[][];
    /** Milieu de chaque couloir (s), de gauche à droite. */
    lanes: number[];
    laneWidth: number;
    /** Largeur et hauteur d'une affiche debout (mètres). */
    poster: [number, number];
    /** Coins du tableau du portique : haut-gauche, haut-droit, bas-droit, bas-gauche. */
    banner: WrappedTrackPoint[];
    /** Coins d'une affiche à chaque position : `stops[couloir][position]`, 13 positions du départ à l'arrivée. */
    stops: WrappedTrackPoint[][][];
    /** Aperçu flou en ligne, montré le temps que le rendu arrive. */
    placeholder?: string;
}

export const WRAPPED_TRACK_LANES = 5;
export const WRAPPED_TRACK_STOPS = 13;
/**
 * Couloir de chaque place finale, comme en athlétisme : le meilleur au milieu,
 * les suivants de part et d'autre. Avec moins de cinq titres, les couloirs du
 * bord restent vides.
 */
export const WRAPPED_TRACK_SEEDS: readonly number[] = [2, 3, 1, 4, 0];
/** La course part seule, une fois les affiches posées sur la ligne de départ (ms). */
export const WRAPPED_TRACK_START_MS = 900;
/** Durée de la course entière quand l'année a assez de mois (ms) : photo-finish vers 10,3 s, la page en dure 14. */
export const WRAPPED_TRACK_RUN_MS = 9400;
/** Un mois ne passe ni trop vite pour être lu, ni trop lentement quand il y en a peu (ms). */
export const WRAPPED_TRACK_STEP_MS: readonly [number, number] = [650, 1400];
/** L'éclair de la photo-finish : un seul, très bref (ms). */
export const WRAPPED_TRACK_FLASH_MS = 120;
/**
 * Part de la piste que tout titre lancé parcourt au fil des mois, même sans
 * être regardé : le peloton avance toujours. Le reste se gagne en minutes.
 */
export const WRAPPED_TRACK_DRIFT = 0.3;
/** Le curseur des mois tire les affiches vers le mois choisi : temps de réponse (ms). */
export const WRAPPED_TRACK_SCRUB_MS = 150;
/** On rogne jusqu'à un dixième de la boîte `focus` avant de réduire le rendu. */
export const WRAPPED_TRACK_SQUEEZE = 0.9;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPoint = (value: unknown): value is WrappedTrackPoint => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// ─── Projection ──────────────────────────────────────────────────────────────

/** Cadrage du rendu dans la page : le pixel (u, v) du rendu se dessine en (x + u × scale, y + v × scale). */
export interface WrappedTrackStage {
    scale: number;
    x: number;
    y: number;
    /** Taille du rendu à l'écran. */
    width: number;
    height: number;
    /** Le rendu ne couvre pas toute la largeur (ou la hauteur) : ses bords découverts se fondent dans la nuit. */
    bleedX: boolean;
    bleedY: boolean;
}

/** Caméra prête à projeter, 12 coefficients (3 lignes de 4), cadrage de la page compris. */
export type WrappedTrackCamera = readonly number[];

/** Caméra du rendu ; avec `stage`, elle projette directement en pixels de la page. */
export function wrappedTrackCamera(meta: Pick<WrappedTrackMeta, 'matrix'>, stage?: Pick<WrappedTrackStage, 'scale' | 'x' | 'y'>): WrappedTrackCamera {
    const [a, b, c] = meta.matrix;
    if (!stage) return [...a, ...b, ...c];
    return [...a.map((value, index) => value * stage.scale + c[index] * stage.x), ...b.map((value, index) => value * stage.scale + c[index] * stage.y), ...c];
}

/** Un point de la piste dans l'image : [x, y, w]. `w` est la distance à la caméra, le long de son axe (plus petit = plus près). */
export function wrappedTrackProject(camera: WrappedTrackCamera, s: number, p: number, z: number): [number, number, number] {
    const w = camera[8] * s + camera[9] * p + camera[10] * z + camera[11];
    return [(camera[0] * s + camera[1] * p + camera[2] * z + camera[3]) / w, (camera[4] * s + camera[5] * p + camera[6] * z + camera[7]) / w, w];
}

const corner = (camera: WrappedTrackCamera, s: number, p: number, z: number): [number, number] => {
    const [x, y] = wrappedTrackProject(camera, s, p, z);
    return [x, y];
};

/**
 * Coins d'une affiche debout au milieu de son couloir, à l'avancée `p` :
 * haut-gauche, haut-droit, bas-droit, bas-gauche. Ses pieds sont sur la piste.
 */
export function wrappedTrackPosterQuad(camera: WrappedTrackCamera, meta: Pick<WrappedTrackMeta, 'lanes' | 'poster'>, lane: number, p: number): WrappedRoomQuad {
    const s = meta.lanes[lane], half = meta.poster[0] / 2, height = meta.poster[1];
    return [corner(camera, s - half, p, height), corner(camera, s + half, p, height), corner(camera, s + half, p, 0), corner(camera, s - half, p, 0)];
}

/**
 * Un rectangle couché sur la piste, pour l'ombre d'une affiche ou le trait de
 * la photo-finish : `halfWidth` de chaque côté de `s` (mètres), de `from` à
 * `to` le long de la piste (même unité que `p`). Le bord `from` est le haut de
 * l'élément.
 */
export function wrappedTrackGroundQuad(camera: WrappedTrackCamera, s: number, halfWidth: number, from: number, to: number): WrappedRoomQuad {
    return [corner(camera, s - halfWidth, from, 0), corner(camera, s + halfWidth, from, 0), corner(camera, s + halfWidth, to, 0), corner(camera, s - halfWidth, to, 0)];
}

/** Coins du tableau du portique, en pixels de la page. */
export function wrappedTrackBannerQuad(meta: Pick<WrappedTrackMeta, 'banner'>, stage: Pick<WrappedTrackStage, 'scale' | 'x' | 'y'>): WrappedRoomQuad {
    const [a, b, c, d] = meta.banner.map(([u, v]): [number, number] => [stage.x + u * stage.scale, stage.y + v * stage.scale]);
    return [a, b, c, d];
}

/** `matrix3d(…)` qui pose un élément de `width` × `height` (origine en haut à gauche) sur les quatre coins. */
export function wrappedTrackMatrix(width: number, height: number, quad: WrappedRoomQuad): string {
    return `matrix3d(${wrappedRoomMatrix(width, height, quad).map(value => Number(value.toFixed(10))).join(',')})`;
}

/**
 * Le JSON tient-il le contrat ? Tailles, cinq couloirs de gauche à droite,
 * treize positions par couloir, et surtout : la matrice redonne les coins
 * écrits (à un demi-pixel près). Une matrice et des coins qui ne viendraient
 * pas du même rendu poseraient les affiches à côté de leur couloir.
 */
export function wrappedTrackMetaValid(meta: unknown): meta is WrappedTrackMeta {
    if (!meta || typeof meta !== 'object') return false;
    const { size, small, focus, matrix, lanes, laneWidth, poster, banner, stops } = meta as Partial<WrappedTrackMeta>;
    if (!isPoint(size) || size[0] <= 0 || size[1] <= 0) return false;
    if (small !== undefined && (!isPoint(small) || small[0] <= 0 || small[0] > size[0])) return false;
    if (!Array.isArray(focus) || focus.length !== 4 || !focus.every(isNumber) || focus[2] <= focus[0] || focus[3] <= focus[1]) return false;
    if (!Array.isArray(matrix) || matrix.length !== 3 || !matrix.every(row => Array.isArray(row) && row.length === 4 && row.every(isNumber))) return false;
    if (!Array.isArray(lanes) || lanes.length !== WRAPPED_TRACK_LANES || !lanes.every(isNumber) || lanes.some((s, index) => index > 0 && s <= lanes[index - 1])) return false;
    if (!isNumber(laneWidth) || laneWidth <= 0 || !isPoint(poster) || poster[0] <= 0 || poster[0] > laneWidth || poster[1] <= 0) return false;
    if (!Array.isArray(banner) || banner.length !== 4 || !banner.every(isPoint)) return false;
    if (!Array.isArray(stops) || stops.length !== WRAPPED_TRACK_LANES) return false;
    const camera = wrappedTrackCamera({ matrix });
    return stops.every((lane, index) => Array.isArray(lane) && lane.length === WRAPPED_TRACK_STOPS && lane.every((quad, stop) => {
        if (!Array.isArray(quad) || quad.length !== 4 || !quad.every(isPoint)) return false;
        const expected = wrappedTrackPosterQuad(camera, { lanes, poster }, index, stop / (WRAPPED_TRACK_STOPS - 1));
        return quad.every((point, k) => Math.abs(point[0] - expected[k][0]) <= 0.5 && Math.abs(point[1] - expected[k][1]) <= 0.5);
    }));
}

// ─── Cadrage dans la page ────────────────────────────────────────────────────

export interface WrappedTrackBox { x: number; y: number; width: number; height: number }

/** Écran large : la piste à droite d'une colonne de texte. Écran haut ou presque carré (6 / 5, comme le socle) : on empile. */
export const wrappedTrackLayout = (width: number, height: number): WrappedTrackLayout => (width * 5 > height * 6 ? 'wide' : 'tall');

/**
 * Place le rendu dans la page. Il la couvre en entier tant que sa boîte
 * `focus` tient, à un dixième près, dans `slot` (la place que le texte laisse
 * à la piste) ; sinon il rétrécit, et ses bords découverts se fondent dans la
 * nuit (`bleedX`, `bleedY`). Il s'arrête d'abord à la taille où il touche
 * encore deux bords opposés de la page (un bandeau, même tolérance d'un
 * dixième), et ne descend plus bas que s'il le faut pour que `focus` tienne.
 * Le milieu de `focus` se pose au milieu de `slot`, sans jamais découvrir un
 * bord que le rendu peut couvrir. Une exception, avec `anchor` à `right`
 * (écran large, texte à gauche) : un rendu trop étroit se cale contre le bord
 * droit de la page si le vide qu'il laisse à gauche tient sous la colonne de
 * texte. Plus aucun bord ne se voit alors.
 */
export function wrappedTrackStage(meta: Pick<WrappedTrackMeta, 'size' | 'focus'>, page: { width: number; height: number }, slot: WrappedTrackBox, anchor: 'center' | 'right' = 'center'): WrappedTrackStage {
    const [width, height] = meta.size;
    const [left, top, right, bottom] = meta.focus;
    const cover = Math.max(page.width / width, page.height / height);
    const band = Math.min(page.width / width, page.height / height);
    const fit = Math.min(slot.width / (right - left), slot.height / (bottom - top));
    const scale = !(cover > 0) ? 1 : !(fit > 0) || fit >= cover * WRAPPED_TRACK_SQUEEZE ? cover : fit < band && fit >= band * WRAPPED_TRACK_SQUEEZE ? band : fit;
    const place = (size: number, room: number, wanted: number) => (size >= room ? clamp(wanted, room - size, 0) : clamp(wanted, 0, room - size));
    const shown = { width: width * scale, height: height * scale };
    const gap = page.width - shown.width;
    return {
        scale,
        x: anchor === 'right' && gap > 0 && gap <= slot.x ? gap : place(shown.width, page.width, slot.x + slot.width / 2 - (left + right) / 2 * scale),
        y: place(shown.height, page.height, slot.y + slot.height / 2 - (top + bottom) / 2 * scale),
        ...shown,
        bleedX: shown.width < page.width - 0.5,
        bleedY: shown.height < page.height - 0.5,
    };
}

/** Largeur à l'écran d'une affiche sur la ligne d'arrivée (couloir du milieu) : la plus grande de la course. */
export function wrappedTrackPosterWidth(meta: Pick<WrappedTrackMeta, 'stops'>, scale: number): number {
    const quad = meta.stops[Math.floor(WRAPPED_TRACK_LANES / 2)][WRAPPED_TRACK_STOPS - 1];
    return (quad[1][0] - quad[0][0]) * scale;
}

/**
 * Choisit la caméra et son cadrage. Écran large : la caméra paysage. Écran
 * haut : la caméra portrait si elle couvre la page (un téléphone d'aujourd'hui) ;
 * sinon, entre deux rendus qui laissent des bords, celui qui montre les plus
 * grandes affiches (tablette debout, petit téléphone : la caméra paysage, en bandeau).
 */
export function wrappedTrackView(metas: Partial<Record<WrappedTrackKind, WrappedTrackMeta | null>>, layout: WrappedTrackLayout, page: { width: number; height: number }, slot: WrappedTrackBox): { kind: WrappedTrackKind; stage: WrappedTrackStage } | null {
    const order: WrappedTrackKind[] = layout === 'wide' ? ['wide', 'tall'] : ['tall', 'wide'];
    const views = order.flatMap(kind => {
        const meta = metas[kind];
        return meta ? [{ kind, stage: wrappedTrackStage(meta, page, slot, layout === 'wide' ? 'right' : 'center'), meta }] : [];
    });
    if (!views.length) return null;
    const [first, second] = views;
    const bleeds = (view: typeof first) => view.stage.bleedX || view.stage.bleedY;
    const pick = layout === 'wide' || !second || !bleeds(first) ? first
        : !bleeds(second) || wrappedTrackPosterWidth(second.meta, second.stage.scale) > wrappedTrackPosterWidth(first.meta, first.stage.scale) ? second : first;
    return { kind: pick.kind, stage: pick.stage };
}

/** La version « sm » suffit-elle ? Oui tant que le rendu affiché (× densité de pixels) ne la dépasse pas de plus de 10 %. */
export function wrappedTrackSmall(meta: Pick<WrappedTrackMeta, 'size' | 'small'>, displayWidth: number, pixelRatio: number): boolean {
    const smallWidth = meta.small?.[0] ?? meta.size[0] / 2;
    return displayWidth * Math.max(1, pixelRatio) <= smallWidth * 1.1;
}

// ─── Course ──────────────────────────────────────────────────────────────────

export interface WrappedTrackRunner {
    item: WrappedTopContent;
    /** Indice du titre dans `story.race.items` : il départage les ex æquo, comme dans `wrappedRaceFrames`. */
    index: number;
    /** Place à l'arrivée, 0 pour le vainqueur. */
    rank: number;
    /** Couloir, 0 à gauche de l'image. */
    lane: number;
    /** Minutes cumulées à chaque repère : 0 sur la ligne de départ, puis une valeur par mois couru. */
    minutes: number[];
    /** Avancée sur la piste aux mêmes repères, de 0 (départ) à 1 (arrivée). */
    positions: number[];
    /** Vitesse à chaque repère (par mois), pour passer d'un repère à l'autre sans à-coup. */
    slopes: number[];
}

export interface WrappedTrackRace {
    /** Mois courus (1 à 12), dans l'ordre : ceux de l'ancienne course, à partir du premier mois regardé. */
    months: number[];
    /** Les titres, dans l'ordre d'arrivée. */
    runners: WrappedTrackRunner[];
}

/**
 * Pentes d'une courbe qui passe par tous les repères sans jamais reculer ni
 * dépasser (interpolation cubique monotone de Fritsch et Carlson, repères
 * espacés d'un mois). Départ arrêté : la première pente est nulle. La
 * dernière ne l'est pas : la photo-finish fige les affiches en pleine course.
 */
export function wrappedTrackSlopes(points: readonly number[]): number[] {
    const count = points.length;
    if (count < 2) return points.map(() => 0);
    const deltas = points.slice(1).map((value, index) => value - points[index]);
    const slopes = points.map((_, index) => (index === 0 ? 0 : index === count - 1 ? deltas[count - 2] : deltas[index - 1] * deltas[index] > 0 ? (deltas[index - 1] + deltas[index]) / 2 : 0));
    deltas.forEach((delta, index) => {
        if (delta === 0) { slopes[index] = 0; slopes[index + 1] = 0; return; }
        const a = slopes[index] / delta, b = slopes[index + 1] / delta, norm = a * a + b * b;
        if (norm > 9) { const ratio = 3 / Math.sqrt(norm); slopes[index] = ratio * a * delta; slopes[index + 1] = ratio * b * delta; }
    });
    return slopes;
}

/**
 * La course du membre sur la piste, ou `null` s'il n'y en a pas. Les minutes
 * sont celles de `wrappedRaceFrames` (l'ancienne course), à partir du premier
 * mois regardé. L'avancée d'un titre à un repère ne dépend que de ses minutes
 * cumulées (et du mois, le même pour tous) : l'ordre sur la piste est donc, à
 * chaque mois, celui du classement, et le vainqueur touche la ligne au
 * dernier repère. La racine carrée resserre le peloton : un titre quatre fois
 * moins regardé que le premier finit à mi-piste, pas au quart.
 */
export function wrappedTrackRace(data: WrappedData): WrappedTrackRace | null {
    const frames = wrappedRaceFrames(data).filter(frame => frame.entries[0]?.minutes > 0);
    const last = frames[frames.length - 1];
    if (!last) return null;
    const best = last.entries[0].minutes;
    const steps = frames.length;
    const runners = last.entries.slice(0, WRAPPED_TRACK_LANES).map((entry, rank): WrappedTrackRunner => {
        const minutes = [0, ...frames.map(frame => frame.entries.find(other => other.index === entry.index)?.minutes ?? 0)];
        const positions = minutes.map((value, stop) => (value > 0 ? WRAPPED_TRACK_DRIFT * stop / steps + (1 - WRAPPED_TRACK_DRIFT) * Math.sqrt(value / best) : 0));
        return { item: entry.item, index: entry.index, rank, lane: WRAPPED_TRACK_SEEDS[rank], minutes, positions, slopes: wrappedTrackSlopes(positions) };
    });
    return { months: frames.map(frame => frame.month), runners };
}

/** Avancée d'un titre (0 à 1) quand le curseur de la course est à `cursor` : 0 sur la ligne de départ, n à la fin du n-ième mois. */
export function wrappedTrackAt(runner: Pick<WrappedTrackRunner, 'positions' | 'slopes'>, cursor: number): number {
    const { positions, slopes } = runner;
    const last = positions.length - 1;
    if (last < 1 || !(cursor > 0)) return positions[0] ?? 0;
    if (cursor >= last) return positions[last];
    const index = Math.floor(cursor), t = cursor - index, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * positions[index] + (t3 - 2 * t2 + t) * slopes[index] + (-2 * t3 + 3 * t2) * positions[index + 1] + (t3 - t2) * slopes[index + 1];
}

/** Minutes cumulées d'un titre à l'instant `cursor` : pendant un mois, elles montent d'un pas régulier jusqu'au total de ce mois. */
export function wrappedTrackMinutes(runner: Pick<WrappedTrackRunner, 'minutes'>, cursor: number): number {
    const { minutes } = runner;
    const last = minutes.length - 1;
    if (last < 1 || !(cursor > 0)) return minutes[0] ?? 0;
    if (cursor >= last) return minutes[last];
    const index = Math.floor(cursor);
    return minutes[index] + (minutes[index + 1] - minutes[index]) * (cursor - index);
}

/** Classement à l'instant `cursor` : indices dans `race.runners`, du premier au dernier. À égalité, l'ordre de `wrappedRaceFrames`. */
export function wrappedTrackOrder(race: WrappedTrackRace, cursor: number): number[] {
    const places = race.runners.map(runner => wrappedTrackAt(runner, cursor));
    return race.runners.map((_, index) => index).sort((a, b) => places[b] - places[a] || race.runners[a].index - race.runners[b].index);
}

/**
 * Case d'une place du classement quand l'écran est étroit : le premier seul sur sa ligne, où son titre et sa durée
 * s'écrivent en entier, les suivants deux par deux. Un dernier sans voisin prend lui aussi toute sa ligne.
 */
export function wrappedTrackCell(place: number, count: number): { col: number; line: number; wide: boolean } {
    if (!(place > 0)) return { col: 0, line: 0, wide: true };
    const col = (place - 1) % 2;
    return { col, line: 1 + Math.floor((place - 1) / 2), wide: col === 0 && place >= count - 1 };
}

/** Nombre de lignes que ce classement étroit occupe pour `count` titres. */
export const wrappedTrackLines = (count: number): number => (count > 0 ? 1 + Math.ceil((count - 1) / 2) : 0);

/** Mois en train de se courir (indice dans `race.months`) : pendant que les affiches vont du repère n au repère n + 1, c'est le mois n. */
export function wrappedTrackMonth(race: Pick<WrappedTrackRace, 'months'>, cursor: number): number {
    return clamp(Math.ceil(cursor - 1e-6) - 1, 0, Math.max(0, race.months.length - 1));
}

/** Rythme de la course : attente avant le départ, durée d'un mois, instant de la photo-finish (ms depuis l'arrivée sur la page). */
export function wrappedTrackTiming(months: number, start = WRAPPED_TRACK_START_MS): { start: number; step: number; finish: number } {
    const count = Math.max(1, Math.round(months));
    const step = clamp(WRAPPED_TRACK_RUN_MS / count, WRAPPED_TRACK_STEP_MS[0], WRAPPED_TRACK_STEP_MS[1]);
    return { start, step, finish: start + step * count };
}

/** Curseur de la course qui se joue seule, `elapsed` ms après l'arrivée sur la page. */
export function wrappedTrackCursor(elapsed: number, timing: { start: number; step: number }, months: number): number {
    return clamp((elapsed - timing.start) / timing.step, 0, Math.max(0, months));
}

/** Curseur tiré par le membre : il rejoint `target` en douceur, puis s'y pose exactement. */
export function wrappedTrackApproach(cursor: number, target: number, elapsed: number): number {
    const next = target + (cursor - target) * Math.exp(-Math.max(0, elapsed) / WRAPPED_TRACK_SCRUB_MS);
    return Math.abs(next - target) < 0.004 ? target : next;
}

/** L'arrivée : le vainqueur, son dauphin et l'avance en minutes (nulle à égalité : l'ordre du classement départage). */
export function wrappedTrackFinish(race: WrappedTrackRace): { winner: WrappedTrackRunner; second: WrappedTrackRunner | null; margin: number } | null {
    const [winner, second = null] = race.runners;
    if (!winner) return null;
    const total = (runner: WrappedTrackRunner) => runner.minutes[runner.minutes.length - 1] ?? 0;
    // À la minute près : deux totaux qui ne diffèrent que de quelques secondes sont à égalité (« gagne de 0 min » n'a pas de sens).
    return { winner, second, margin: second ? Math.max(0, Math.round(total(winner) - total(second))) : 0 };
}
