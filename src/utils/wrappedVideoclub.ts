/**
 * Page 3.3, « Ton vidéoclub » : un rayon par genre, d'autant plus long que le
 * genre a été regardé. Calculs purs, sans DOM : les genres et les titres qui
 * leur vont, la mise en place des rayons (taille des jaquettes, longueur de
 * chaque rayon, cassettes rangées sur la tranche qui le finissent), puis le
 * minutage de l'ouverture et de la visite le long des rayons.
 */
import type { WrappedData, WrappedTopContent } from '../services/wrappedService';
import { wrappedMediaKey } from './wrappedPresentation.ts';
import { wrappedGenreKey } from './wrappedStory.ts';

/** Au plus cinq rayons, comme le top des genres. */
export const WRAPPED_SHELVES_MAX = 5;
/** Jaquettes posées de face sur un même rayon, au plus. */
export const WRAPPED_SHELF_COVERS_MAX = 5;

const positive = (value: number | null | undefined) => Number.isFinite(value) ? Math.max(0, value as number) : 0;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Identifiant d'un genre reçu en français ou en anglais ; à défaut, son nom réduit à ses lettres. */
const genreId = (name: string) => wrappedGenreKey(name)
    ?? name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Genres doubles des séries : un titre « Action et aventure » a aussi sa place au rayon Action. */
const PARTS: Readonly<Record<string, readonly string[]>> = {
    actionAdventure: ['action', 'adventure'],
    scifiFantasy: ['scifi', 'fantasy'],
    warPolitics: ['war'],
};
const related = (a: string, b: string) => Boolean(PARTS[a]?.includes(b) || PARTS[b]?.includes(a));

export interface WrappedShelfGenre {
    /** Nom du genre tel que reçu ; traduit à l'affichage. */
    name: string;
    minutes: number;
    /** Part du temps total (0 à 100). Un titre a souvent plusieurs genres : le total dépasse 100. */
    percent: number;
    /** Titres du membre qui vont à ce rayon, du plus regardé au moins regardé ; ceux du genre exact d'abord. */
    candidates: WrappedTopContent[];
}

/**
 * Titres connus du membre, sans doublon : son top d'abord, puis ceux de la
 * course, des époques et des gagnants par format, du plus regardé au moins
 * regardé. La télévision en direct n'a pas de genre.
 */
export function wrappedShelfPool(data: WrappedData): WrappedTopContent[] {
    const seen = new Set<string>();
    const pool: WrappedTopContent[] = [];
    const add = (item: WrappedTopContent | null | undefined) => {
        if (!item?.title?.trim() || item.type === 'live-tv') return;
        const key = wrappedMediaKey(item);
        if (seen.has(key)) return;
        seen.add(key);
        pool.push(item);
    };
    data.topContent.forEach(add);
    const story = data.story;
    [...(story?.race?.items ?? []), ...(story?.eras ?? []).map(era => era.title), ...(story?.formatWinners ?? [])]
        .sort((a, b) => positive(b?.minutes) - positive(a?.minutes))
        .forEach(add);
    return pool;
}

/**
 * Les rayons : les genres regardés (au plus cinq, du plus long au plus court),
 * chacun avec les titres du membre qui lui vont.
 */
export function wrappedShelfGenres(data: WrappedData): WrappedShelfGenre[] {
    const seen = new Set<string>();
    const genres = (data.topGenres ?? [])
        .filter(genre => genre?.name?.trim() && positive(genre.minutes) > 0)
        .sort((a, b) => positive(b.minutes) - positive(a.minutes))
        .filter(genre => {
            const id = genreId(genre.name);
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
        })
        .slice(0, WRAPPED_SHELVES_MAX);
    const pool = wrappedShelfPool(data).map(item => ({ item, ids: (item.genres ?? []).filter(Boolean).map(genreId) }));
    return genres.map(genre => {
        const id = genreId(genre.name);
        const exact = pool.filter(entry => entry.ids.includes(id));
        const near = pool.filter(entry => !entry.ids.includes(id) && entry.ids.some(other => related(id, other)));
        return {
            name: genre.name.trim(),
            minutes: positive(genre.minutes),
            percent: positive(genre.percent),
            candidates: [...exact, ...near].map(entry => entry.item),
        };
    });
}

/**
 * Jaquettes de chaque rayon, dans l'ordre des rayons : un titre va de
 * préférence à un rayon qui ne l'a pas encore montré, et chaque rayon garde
 * l'ordre de ses titres. `capacity` donne la place de chacun.
 */
export function wrappedShelfPicks(genres: readonly WrappedShelfGenre[], capacity: readonly number[]): WrappedTopContent[][] {
    const used = new Map<string, number>();
    return genres.map((genre, index) => {
        const covers = genre.candidates
            .map((item, order) => ({ item, order, uses: used.get(wrappedMediaKey(item)) ?? 0 }))
            .sort((a, b) => a.uses - b.uses || a.order - b.order)
            .slice(0, Math.max(0, capacity[index] ?? 0))
            .sort((a, b) => a.order - b.order)
            .map(entry => entry.item);
        covers.forEach(item => used.set(wrappedMediaKey(item), (used.get(wrappedMediaKey(item)) ?? 0) + 1));
        return covers;
    });
}

/**
 * Jaquettes à charger une page avant le vidéoclub : celles que ses rayons
 * prendraient à pleine place, hors du top (ses affiches sont déjà chargées
 * en grand), sans doublon, quinze au plus.
 */
export function wrappedShelfPreload(data: WrappedData, limit = 15): WrappedTopContent[] {
    const genres = wrappedShelfGenres(data);
    const top = new Set(data.topContent.map(wrappedMediaKey));
    const seen = new Set<string>();
    return wrappedShelfPicks(genres, genres.map(() => WRAPPED_SHELF_COVERS_MAX)).flat().filter(item => {
        const key = wrappedMediaKey(item);
        if (top.has(key) || seen.has(key) || !item.poster_path?.trim()) return false;
        seen.add(key);
        return true;
    }).slice(0, limit);
}

/** Mesures des pièces rendues dans Blender, en px du rendu (voir `videoclub.json`). */
export interface WrappedShelfMetrics {
    /** Hauteur d'une boîte VHS debout : l'unité d'échelle des pièces. */
    box: number;
    /** Planche sous la ligne où posent les boîtes : dessus et tranche, sans l'ombre. */
    below: number;
    /** Ombre de la planche sur le mur, sous `below` : elle tombe dans l'écart avec le rayon suivant. */
    shadow: number;
    /** Bouts gauche et droit de la planche. */
    ends: readonly [number, number];
    /** Largeur d'une cassette rangée sur la tranche. */
    pitch: number;
    /** Cassettes de la bande avant qu'elle ne se répète. */
    count: number;
}

/** Pièces dessinées en CSS, le temps que les rendus existent. */
export const WRAPPED_SHELF_FALLBACK: WrappedShelfMetrics = { box: 240, below: 44, shadow: 0, ends: [16, 16], pitch: 32, count: 40 };

export interface WrappedShelfRow {
    /** Longueur du rayon, bouts compris (px CSS). */
    length: number;
    /** Jaquettes posées de face, de gauche à droite. */
    covers: WrappedTopContent[];
    /** Cassettes rangées sur la tranche, après les jaquettes. */
    spines: number;
    /** Première cassette prise dans la bande : deux rayons ne commencent pas pareil. */
    spineOffset: number;
}

export interface WrappedVideoclubLayout {
    /** Début des rayons (px) : aligné sur la colonne du texte, ou à droite du titre quand il se range à côté. */
    inset: number;
    /** Largeur de rayon visible sans glisser (px). */
    visible: number;
    /** Hauteur d'une jaquette, et d'une cassette (px). */
    cover: number;
    /** Échelle des pièces rendues : px CSS par px du rendu. */
    scale: number;
    /** Largeur d'une jaquette, boîtier compris, et écart entre deux jaquettes (px). */
    coverWidth: number;
    coverGap: number;
    /** Bord du boîtier autour de l'affiche (px). */
    rim: number;
    /** Corps du nom des enseignes, hauteur de leur ligne et écart avec le rayon (px). */
    sign: number;
    signLine: number;
    signGap: number;
    /** Écart entre deux rayons, où tombe l'ombre de la planche du dessus (px). */
    rowGap: number;
    /** Ombre de la dernière planche, gardée sous la pile (px). */
    shadow: number;
    /**
     * Un rayon par genre, du plus regardé au moins regardé. Sur un écran trop
     * bas, même pour les plus petites jaquettes, les derniers cèdent leur
     * place : il en reste toujours deux.
     */
    rows: WrappedShelfRow[];
    /** Course du glisser : jusqu'où les rayons peuvent partir vers la gauche (px). */
    range: number;
    /** Hauteur de la pile de rayons (px). */
    height: number;
}

/** Colonne du texte des pages plein cadre : 36rem, marges de 1,5rem comprises. */
const COLUMN = 576;
const PAD = 24;
const COVER_MIN = 40;
const COVER_MAX = 140;
/** Le plus long rayon dépasse l'écran d'un téléphone : on le longe en glissant. */
const LONGEST_FACTOR = 1.6;
const LONGEST_CAP = 1100;

/**
 * Écran large : le titre se range à gauche des rayons au lieu de se poser
 * au-dessus. Les rayons gagnent toute la hauteur de la page, leurs jaquettes
 * grandissent, et le tiers gauche de l'écran n'est plus un mur vide.
 */
export const WRAPPED_VIDEOCLUB_ASIDE = '(min-width: 1024px) and (min-aspect-ratio: 6/5)';
/** Part de la largeur que le titre occupe alors, marges comprises : les rayons commencent juste après. */
export const WRAPPED_VIDEOCLUB_ASIDE_SHARE = 0.37;

function rhythm(cover: number) {
    const sign = Math.round(clamp(cover * 0.2 + 4, 13, 20));
    return { sign, signLine: Math.round(sign * 1.25), signGap: Math.round(clamp(cover * 0.08, 4, 10)), rowGap: Math.round(clamp(cover * 0.16, 8, 22)) };
}

/**
 * Mise en place des rayons dans la zone qui leur revient (`view`, px CSS) :
 * la plus grande jaquette qui laisse tenir tous les rayons en hauteur, puis
 * la longueur de chaque rayon, proportionnelle au temps passé dans le genre.
 * Si même les plus petites jaquettes ne laissent pas tout tenir, les genres
 * les moins regardés n'ont pas de rayon (deux restent toujours).
 * Les jaquettes du membre se posent d'abord (un même titre va de préférence
 * à un seul rayon), les cassettes sur la tranche remplissent le reste : un
 * rayon n'a jamais de trou, et n'est jamais plus long que celui du dessus.
 * `aside` : le titre est à gauche des rayons (écran large). Ils commencent
 * après lui et tiennent tous à l'écran : rien ne glisse sous le titre.
 */
export function wrappedVideoclubLayout(
    view: { width: number; height: number },
    genres: readonly WrappedShelfGenre[],
    metrics: WrappedShelfMetrics = WRAPPED_SHELF_FALLBACK,
    aside = false,
): WrappedVideoclubLayout {
    const width = positive(view.width), height = positive(view.height);
    const inset = aside ? Math.max(PAD, Math.round(width * WRAPPED_VIDEOCLUB_ASIDE_SHARE)) : Math.max(PAD, (width - COLUMN) / 2 + PAD);
    const visible = Math.max(120, width - inset - PAD);
    const shadowOf = (cover: number) => positive(metrics.shadow) * cover / metrics.box;
    const gapOf = (cover: number) => Math.max(rhythm(cover).rowGap, shadowOf(cover));
    // Hauteur de `count` rayons : l'ombre d'une planche tombe dans l'écart qui la suit, celle du dernier sous la pile.
    const stack = (count: number, cover: number) => {
        if (!count) return 0;
        const r = rhythm(cover);
        return count * (r.signLine + r.signGap + cover * (1 + metrics.below / metrics.box)) + (count - 1) * gapOf(cover) + shadowOf(cover);
    };
    let count = genres.length;
    while (count > 2 && stack(count, COVER_MIN) > height) count -= 1;
    const shown = genres.slice(0, count);
    let cover = COVER_MAX;
    if (stack(count, COVER_MAX) > height) {
        let low = COVER_MIN, high = COVER_MAX;
        for (let step = 0; step < 24; step += 1) {
            const middle = (low + high) / 2;
            if (stack(count, middle) > height) high = middle; else low = middle;
        }
        cover = low;
    }
    cover = Math.floor(cover * 2) / 2;
    const { sign, signLine, signGap } = rhythm(cover);
    const rowGap = gapOf(cover), shadow = shadowOf(cover);
    const scale = cover / metrics.box;
    const rim = Math.max(1.5, cover * 0.025);
    const coverWidth = (cover - 2 * rim) * 2 / 3 + 2 * rim;
    const coverGap = Math.max(4, cover * 0.1);
    const step = coverWidth + coverGap;
    const ends = (metrics.ends[0] + metrics.ends[1]) * scale;
    const pitch = metrics.pitch * scale;

    const longest = aside ? visible : Math.min(visible * LONGEST_FACTOR, Math.max(visible, LONGEST_CAP));
    const top = Math.max(1, ...shown.map(genre => positive(genre.minutes)));
    const floor = Math.min(longest, Math.max(ends + step + 3 * pitch, longest * 0.18));
    const targets = shown.map(genre => Math.max(floor, longest * positive(genre.minutes) / top));
    // Les jaquettes prennent au plus 60 % d'un rayon, mais un rayon en a au moins une s'il en a.
    const capacity = targets.map(target => clamp(Math.floor((target - ends) * 0.6 / step), 1, WRAPPED_SHELF_COVERS_MAX));

    // À côté du titre, un rayon ne dépasse jamais la largeur visible : la dernière cassette entière, pas la plus proche.
    const fit = aside ? Math.floor : Math.round;
    let previous = Number.POSITIVE_INFINITY;
    const rows = wrappedShelfPicks(shown, capacity).map((covers, index): WrappedShelfRow => {
        const shelved = covers.length * step;
        let spines = Math.max(covers.length ? 0 : 3, fit((targets[index] - ends - shelved) / pitch));
        let length = ends + shelved + spines * pitch;
        while (length > previous + 0.01 && spines > 0) {
            spines -= 1;
            length -= pitch;
        }
        previous = length;
        return { length, covers, spines, spineOffset: (index * 13 + 5) % Math.max(1, metrics.count) };
    });
    const range = rows.length && !aside ? Math.max(0, inset + rows[0].length + PAD - width) : 0;
    return { inset, visible, cover, scale, coverWidth, coverGap, rim, sign, signLine, signGap, rowGap, shadow, rows, range, height: stack(count, cover) };
}

/**
 * Corps du nom sur l'enseigne : celui des rayons, réduit (11 px au plus
 * petit) pour qu'un long nom, comme « Science-fiction et fantastique »,
 * tienne dans la largeur visible.
 */
export function wrappedSignSize(label: string, base: number, available: number): number {
    const glyphs = [...label.trim()].length;
    if (!glyphs || available <= 0) return base;
    return Math.max(11, Math.min(base, Math.floor(available / (glyphs * 0.8) * 2) / 2));
}

/** Teinte de chaque enseigne : la lumière de l'ambiance et l'or, en alternance. */
export const wrappedShelfTone = (index: number): 'light' | 'highlight' => (index % 2 ? 'highlight' : 'light');

/** L'enseigne qui grésille : la troisième, comme dans tout vidéoclub qui se respecte. */
export const WRAPPED_SHELF_FLICKER = 2;

export interface WrappedShelfCue {
    /** Départ et durée du déroulé du rayon (s). */
    at: number;
    duration: number;
    /** L'enseigne s'allume (s). */
    lit: number;
}

/** Écart minimal entre deux enseignes qui s'allument (s) : chaque clac s'entend, chaque tic se sent. */
export const WRAPPED_SHELF_LIT_GAP = 0.16;

/**
 * Ouverture du vidéoclub : les rayons se déroulent l'un après l'autre, le
 * plus long le plus longtemps, et l'enseigne de chacun s'allume quand il
 * arrive au bout, de haut en bas : un rayon court, déroulé plus vite, attend
 * que celle du dessus soit allumée. `start` : départ du premier, calé sur la
 * musique (s).
 */
export function wrappedShelfCues(lengths: readonly number[], start: number): WrappedShelfCue[] {
    const longest = Math.max(1, ...lengths.map(positive));
    let previous = Number.NEGATIVE_INFINITY;
    return lengths.map((length, index) => {
        const at = start + index * 0.12;
        const duration = 0.38 + 0.72 * positive(length) / longest;
        const lit = Math.max(at + duration * 0.8, previous + WRAPPED_SHELF_LIT_GAP);
        previous = lit;
        return { at, duration, lit };
    });
}

/** Vitesse moyenne de la visite le long des rayons (px/s). */
export const WRAPPED_SHELF_TOUR_SPEED = 90;
/** Pause au bout du plus long rayon, avant le retour (s). */
const TOUR_HOLD = 0.5;

/** Durée de la visite, aller, pause et retour (s) : un trajet dure entre 1,2 et 2,4 s. */
export function wrappedShelfTourDuration(range: number): number {
    if (!(range > 0)) return 0;
    return 2 * clamp(range / WRAPPED_SHELF_TOUR_SPEED, 1.2, 2.4) + TOUR_HOLD;
}

/**
 * Visite le long des rayons quand le membre ne touche à rien : un aller
 * jusqu'au bout du plus long, une courte pause, puis le retour au début, où
 * toutes les enseignes sont en vue pour la fin de la page. Chaque trajet est
 * adouci aux deux bouts. `time` : secondes depuis le départ de la visite ;
 * renvoie le décalage des rayons (px, négatif vers la gauche).
 */
export function wrappedShelfTour(time: number, range: number): { x: number; done: boolean } {
    const total = wrappedShelfTourDuration(range);
    const elapsed = Math.max(0, time);
    if (!total || elapsed >= total) return { x: 0, done: true };
    const leg = (total - TOUR_HOLD) / 2;
    const ease = (progress: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(progress, 0, 1));
    const out = elapsed < leg + TOUR_HOLD ? ease(elapsed / leg) : 1 - ease((elapsed - leg - TOUR_HOLD) / leg);
    // `|| 0` : au départ, -0 deviendrait « translateX(-0px) », sans dommage mais trompeur dans les tests.
    return { x: -range * out || 0, done: false };
}

/** Résistance au-delà des bouts : plus on tire, moins ça suit, sans jamais bloquer net. */
export function wrappedRubber(over: number, span: number): number {
    if (!(over > 0) || !(span > 0)) return 0;
    return over * span * 0.55 / (span + over * 0.55);
}

/** Décalage du glisser (px) : libre entre les bouts, élastique au-delà. */
export function wrappedShelfDrag(x: number, range: number, span: number): number {
    const min = -Math.max(0, range);
    if (x > 0) return wrappedRubber(x, span);
    if (x < min) return min - wrappedRubber(min - x, span);
    return x;
}

/** Contrat du fichier `videoclub.json` écrit par `brand/wrapped-videoclub/encode.py`. */
export interface WrappedVideoclubMeta {
    box: number;
    /** `stand` : ligne où posent les boîtes ; `shadow` : lignes d'ombre au bas de l'image (0 si absent). */
    shelf: { size: [number, number]; ends: [number, number]; stand: number; shadow?: number };
    spines: { size: [number, number]; count: number; base: number };
    wall: { size: [number, number] };
}

const size = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2
    && value.every(item => Number.isInteger(item) && item > 0);

/** Le JSON tient-il le contrat ? Sinon la page dessine ses rayons en CSS. */
export function wrappedVideoclubMetaValid(meta: unknown): meta is WrappedVideoclubMeta {
    if (!meta || typeof meta !== 'object') return false;
    const { box, shelf, spines, wall } = meta as Partial<WrappedVideoclubMeta>;
    if (!Number.isFinite(box) || (box as number) <= 0) return false;
    if (!shelf || !size(shelf.size) || !Array.isArray(shelf.ends) || shelf.ends.length !== 2) return false;
    const [left, right] = shelf.ends;
    if (!Number.isInteger(left) || !Number.isInteger(right) || left < 0 || right < 0 || left + right >= shelf.size[0]) return false;
    if (!Number.isFinite(shelf.stand) || shelf.stand < 0 || shelf.stand >= shelf.size[1]) return false;
    const shadow = shelf.shadow ?? 0;
    if (!Number.isInteger(shadow) || shadow < 0 || shelf.stand + shadow >= shelf.size[1]) return false;
    if (!spines || !size(spines.size) || !Number.isInteger(spines.count) || spines.count <= 0 || spines.size[0] % spines.count !== 0) return false;
    if (!Number.isFinite(spines.base) || spines.base <= 0 || spines.base > spines.size[1]) return false;
    return Boolean(wall && size(wall.size));
}

/** Mesures utiles à la mise en place, tirées du JSON. */
export const wrappedVideoclubMetrics = (meta: WrappedVideoclubMeta): WrappedShelfMetrics => ({
    box: meta.box,
    below: meta.shelf.size[1] - meta.shelf.stand - (meta.shelf.shadow ?? 0),
    shadow: meta.shelf.shadow ?? 0,
    ends: meta.shelf.ends,
    pitch: meta.spines.size[0] / meta.spines.count,
    count: meta.spines.count,
});
