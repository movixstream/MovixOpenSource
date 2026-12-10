/**
 * Page « Ton rythme » du Wrapped : la façade d'un cinéma, la nuit (rendu 3D de
 * `brand/wrapped-facade`). L'enseigne affiche l'heure préférée du membre en
 * lettres posées sur des plaques, comme sur une vraie marquise ; sous elle,
 * 24 ampoules, une par heure de la journée ; le jour record est un ticket.
 *
 * Ici, tout ce qui se calcule sans écran : l'heure et son écriture, la mise en
 * place des lettres dans le caisson, l'éclat des ampoules, le cadrage du rendu
 * et le déroulé de l'entrée.
 */
import type { WrappedData } from '@/services/wrappedService';

export type WrappedFacadePoint = readonly [number, number];
/** Coins d'un cadre dans le rendu (px) : haut gauche, haut droit, bas droit, bas gauche. */
export type WrappedFacadeQuad = readonly [WrappedFacadePoint, WrappedFacadePoint, WrappedFacadePoint, WrappedFacadePoint];
/** Une ampoule dans le rendu (px) : centre x, centre y, rayon. */
export type WrappedFacadeBulb = readonly [number, number, number];

/** Géométrie d'un rendu de la façade (`facade.json`, `facade-sm.json`), en pixels de l'image entière. */
export interface WrappedFacadeMeta {
    size: readonly [number, number];
    /** Point du rendu qui reste en place quand l'écran le rogne (parts de 0 à 1), comme `object-position`. */
    anchor: readonly [number, number];
    /** Verre du caisson lumineux, vide dans le rendu : le site y pose les lettres. */
    sign: WrappedFacadeQuad;
    /** Largeur ÷ hauteur du caisson, vu de face. */
    signAspect: number;
    /** Panneau de l'enseigne verticale. */
    blade: WrappedFacadeQuad;
    bladeAspect: number;
    /** Les deux vitrines à affiches, gauche puis droite. */
    showcases: readonly [WrappedFacadeQuad, WrappedFacadeQuad];
    /** Les 24 ampoules des heures, de 0 h (à gauche) à 23 h. */
    hours: readonly WrappedFacadeBulb[];
    /** Petites ampoules du tour du caisson, dans l'ordre d'un chenillard. */
    bulbs?: readonly WrappedFacadeBulb[];
    /** Taille des images « md » (vue large seulement) ; les coordonnées restent celles de l'image entière. */
    small?: readonly [number, number];
    /** Aperçu flou en ligne, montré le temps que le rendu arrive. */
    placeholder?: string;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPoint = (value: unknown, length = 2): boolean => Array.isArray(value) && value.length >= length && value.slice(0, length).every(isNumber);
const isQuad = (value: unknown): boolean => Array.isArray(value) && value.length === 4 && value.every(point => isPoint(point));

/** Le JSON tient-il le contrat ? Sinon la page se passe du rendu plutôt que de poser ses lettres n'importe où. */
export function wrappedFacadeMetaValid(meta: unknown): meta is WrappedFacadeMeta {
    if (!meta || typeof meta !== 'object') return false;
    const { size, anchor, sign, signAspect, blade, bladeAspect, showcases, hours, bulbs } = meta as Record<string, unknown>;
    return isPoint(size) && (size as number[]).every(value => value > 0)
        && isPoint(anchor)
        && isQuad(sign) && isNumber(signAspect) && signAspect > 0
        && isQuad(blade) && isNumber(bladeAspect) && bladeAspect > 0
        && Array.isArray(showcases) && showcases.length === 2 && showcases.every(isQuad)
        && Array.isArray(hours) && hours.length === 24 && hours.every(bulb => isPoint(bulb, 3))
        && (bulbs === undefined || (Array.isArray(bulbs) && bulbs.every(bulb => isPoint(bulb, 3))));
}

/**
 * Sans rendu (image absente, JSON hors contrat) : la même page sur un décor nu.
 * Un caisson droit au milieu de l'écran et sa rangée d'ampoules ; l'enseigne
 * verticale et les vitrines n'existent pas (cadres vides, que la page ne dessine pas).
 */
export function wrappedFacadeBareMeta(tall: boolean): WrappedFacadeMeta {
    const size = tall ? [1080, 2340] as const : [2400, 1400] as const;
    const signAspect = 3.857;
    const width = size[0] * (tall ? 0.86 : 0.56), height = width / signAspect;
    const left = (size[0] - width) / 2, top = size[1] * (tall ? 0.4 : 0.34);
    const rect = (x: number, y: number, w: number, h: number): WrappedFacadeQuad => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const none = rect(left, top, 0, 0);
    const radius = width / 130;
    return {
        size, anchor: [0.5, (top + height / 2) / size[1]], sign: rect(left, top, width, height), signAspect, blade: none, bladeAspect: 1, showcases: [none, none],
        hours: Array.from({ length: 24 }, (_, hour) => [left + width * (hour + 0.5) / 24, top + height * 1.13, radius] as const),
    };
}

// ─── L'heure ──────────────────────────────────────────────────────────────────

export interface WrappedFacadeTime { hour: number; minutes: number }

/** Minutes regardées à chaque heure (24 valeurs), ou `null` si l'horloge est vide. */
export function wrappedFacadeClock(clock: WrappedData['listeningClock']): number[] | null {
    const minutes = Array.from({ length: 24 }, () => 0);
    for (const entry of clock ?? []) {
        if (Number.isInteger(entry?.hour) && entry.hour >= 0 && entry.hour < 24 && isNumber(entry.minutes) && entry.minutes > 0) minutes[entry.hour] += entry.minutes;
    }
    return minutes.some(value => value > 0) ? minutes : null;
}

/**
 * L'heure à écrire sur l'enseigne : celle de l'API, arrondie à cinq minutes si
 * elle porte une fraction ; à défaut l'heure la plus regardée de l'horloge.
 * `null` quand aucune des deux n'existe (la page tient alors sur le jour record).
 */
export function wrappedFacadeTime(data: Pick<WrappedData, 'peakHour' | 'listeningClock'>): WrappedFacadeTime | null {
    const { peakHour } = data;
    if (isNumber(peakHour) && peakHour >= 0 && peakHour < 24) {
        const total = (Math.round(peakHour * 12) * 5) % 1440;
        return { hour: Math.floor(total / 60), minutes: total % 60 };
    }
    const minutes = wrappedFacadeClock(data.listeningClock);
    return minutes ? { hour: minutes.indexOf(Math.max(...minutes)), minutes: 0 } : null;
}

const isFrench = (language: string) => language.toLowerCase().startsWith('fr');
const twoDigits = (value: number) => String(value).padStart(2, '0');

/**
 * « 21 h » et « 22 h 30 » en français, « 9 PM » et « 10:30 PM » ailleurs. Écrit à
 * la main : selon sa version, Intl rend « 00 h », « 12 AM » ou une espace fine.
 * Les espaces sont insécables.
 */
export function formatWrappedFacadeTime(time: WrappedFacadeTime, language: string): string {
    const { hour, minutes } = time;
    if (isFrench(language)) return `${hour}\u00a0h${minutes ? `\u00a0${twoDigits(minutes)}` : ''}`;
    return `${hour % 12 || 12}${minutes ? `:${twoDigits(minutes)}` : ''}\u00a0${hour < 12 ? 'AM' : 'PM'}`;
}

/** Minuit et midi pile ont un nom : « Séance de minuit » vaut mieux que « Séance de 0 h ». */
export function wrappedFacadeNamedHour(time: WrappedFacadeTime): 'midnight' | 'noon' | null {
    if (time.minutes !== 0) return null;
    return time.hour === 0 ? 'midnight' : time.hour === 12 ? 'noon' : null;
}

export type WrappedFacadePeriod = 'night' | 'morning' | 'afternoon' | 'evening';
const PERIODS: readonly WrappedFacadePeriod[] = ['night', 'morning', 'afternoon', 'evening'];

/** Moment de la journée d'une heure : nuit (0-5 h), matin (6-11 h), après-midi (12-17 h), soir (18-23 h). */
export const wrappedFacadePeriod = (hour: number): WrappedFacadePeriod => PERIODS[Math.min(3, Math.max(0, Math.floor(hour / 6)))];

/** En dessous, « Le soir, c'est 4 % de ton année » ne dit rien : la phrase s'en passe. */
const MIN_PERIOD_SHARE = 10;

/** Part de l'année (en %) regardée à ce moment de la journée ; `null` sans horloge ou si elle est trop mince. */
export function wrappedFacadePeriodShare(minutes: readonly number[] | null, period: WrappedFacadePeriod): number | null {
    if (!minutes) return null;
    const total = minutes.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return null;
    const from = PERIODS.indexOf(period) * 6;
    const percent = Math.round(minutes.slice(from, from + 6).reduce((sum, value) => sum + value, 0) / total * 100);
    return percent >= MIN_PERIOD_SHARE ? percent : null;
}

/** Les heures les plus regardées, de la première à la troisième, pour le lecteur d'écran. */
export function wrappedFacadeTopHours(minutes: readonly number[] | null, count = 3): number[] {
    if (!minutes) return [];
    return minutes.map((value, hour) => ({ value, hour })).filter(entry => entry.value > 0)
        .sort((a, b) => b.value - a.value || a.hour - b.hour).slice(0, count).map(entry => entry.hour);
}

// ─── Les 24 ampoules ──────────────────────────────────────────────────────────

/** Une heure à peine regardée reste visible : son ampoule rougeoie. */
const LEVEL_FLOOR = 0.14;
/** Sans horloge, la rangée n'est qu'un décor : toutes les ampoules à cet éclat. */
const LEVEL_IDLE = 0.3;

/**
 * Éclat de chaque ampoule, de 0 (éteinte, heure jamais regardée) à 1. L'heure
 * préférée brille toujours à plein, même si l'horloge et l'API ne s'accordent pas.
 */
export function wrappedFacadeLevels(minutes: readonly number[] | null, peak: number | null): number[] {
    const max = minutes ? Math.max(...minutes) : 0;
    return Array.from({ length: 24 }, (_, hour) => {
        if (hour === peak) return 1;
        if (!minutes || max <= 0) return LEVEL_IDLE;
        const share = minutes[hour] / max;
        return share > 0 ? Math.round((LEVEL_FLOOR + (1 - LEVEL_FLOOR) * share ** 0.85) * 1000) / 1000 : 0;
    });
}

// ─── Les lettres de l'enseigne ────────────────────────────────────────────────

export interface WrappedFacadeTile {
    char: string;
    /** Une espace : de la largeur, pas de plaque. */
    space: boolean;
    /** Largeur de la plaque, en corps de lettre (em). */
    width: number;
    /** Rang d'allumage dans toute l'enseigne ; -1 pour une espace. */
    order: number;
}

export interface WrappedFacadeLine {
    tiles: WrappedFacadeTile[];
    /** Hauteur des plaques, en hauteurs de caisson. */
    height: number;
    /** Corps de la lettre, en hauteurs de plaque. */
    font: number;
    /** Largeur de la ligne, en hauteurs de caisson. */
    width: number;
}

export interface WrappedFacadeSign {
    /**
     * `stack` : la petite ligne au-dessus de la grande. `row` : les petits mots
     * empilés à gauche, la grande ligne à droite sur toute la hauteur du caisson.
     */
    layout: 'stack' | 'row';
    /** Les petites lignes : une seule en pile, une par mot en rangée. */
    side: WrappedFacadeLine[];
    /** La grande ligne, le titre de la page ; `null` si l'enseigne n'a rien à écrire. */
    main: WrappedFacadeLine | null;
    /** Écart entre deux lignes empilées, en hauteurs de caisson. */
    gap: number;
    /** En rangée : écart entre les petits mots et la grande ligne. */
    gutter: number;
    /** Nombre de plaques à allumer. */
    count: number;
}

/**
 * Chasses d'Archivo Black, en millièmes du corps (lues dans la fonte) : chaque
 * plaque a la largeur de sa lettre, pour que l'enseigne garde le rythme d'un
 * vrai titre et non celui d'une machine à écrire.
 */
const ADVANCES: Readonly<Record<string, number>> = {
    A: 778, B: 778, C: 778, D: 778, E: 722, F: 667, G: 833, H: 833, I: 389, J: 667, K: 833, L: 667, M: 944, N: 833, O: 833, P: 722, Q: 833, R: 778, S: 722,
    T: 722, U: 833, V: 778, W: 1000, X: 778, Y: 778, Z: 722, ':': 333, '.': 333, ',': 333, '-': 333, '\'': 278, '’': 278,
};
const DIGIT_ADVANCE = 667;
/** Entre deux mots : un peu moins que l'espace de la fonte, les plaques s'écartent déjà. */
const SPACE_ADVANCE = 280;
/** Signe inconnu de la table : la chasse d'une capitale moyenne. */
const OTHER_ADVANCE = 778;
/** Air que la plaque laisse autour de sa lettre (les deux côtés ensemble), en corps de lettre. */
const TILE_PAD = 0.07;
/** Écart entre deux plaques, en corps de lettre ; `wrappedFacade.css` le reprend (`.wrapped-facade-line`). */
export const WRAPPED_FACADE_TILE_GAP = 0.03;
/** Hauteur d'une capitale d'Archivo Black, en corps de lettre. */
const CAP_HEIGHT = 0.688;
/** Part de la plaque que prend la capitale : moins s'il faut loger un accent au-dessus. */
const CAP_PLAIN = 0.72;
const CAP_ACCENT = 0.6;
/** Marges du caisson (en hauteurs de caisson) : les lettres ne touchent pas son cadre. */
const SIGN_PAD_X = 0.12;
const SIGN_PAD_Y = 0.09;
/** En pile : hauteur de plaque de la petite ligne, puis de la grande, et l'écart entre elles. */
const STACK_HEIGHTS = [0.18, 0.58] as const;
const STACK_GAP = 0.06;
/** En rangée : hauteur de plaque des petits mots, écart entre eux, écart avec la grande ligne, nombre de mots au plus. */
const ROW_SIDE = 0.17;
const ROW_SIDE_GAP = 0.045;
const ROW_GUTTER = 0.2;
const ROW_WORDS = 3;
/** La rangée ne l'emporte que si elle grandit franchement le titre. */
const ROW_GAIN = 1.1;

const isSpace = (char: string) => /\s/u.test(char);
const hasAccent = (char: string) => char.normalize('NFD').length > 1;

/** Largeur de la plaque d'un signe (capitale, chiffre, ponctuation), en corps de lettre. */
export function wrappedFacadeTileWidth(char: string): number {
    if (isSpace(char)) return SPACE_ADVANCE / 1000;
    const advance = /\p{Nd}/u.test(char) ? DIGIT_ADVANCE : ADVANCES[char.normalize('NFD')[0]] ?? OTHER_ADVANCE;
    return Math.round(advance + TILE_PAD * 1000) / 1000;
}

/** Largeur d'une suite de plaques, en corps de lettre. */
export const wrappedFacadeLineEms = (tiles: readonly Pick<WrappedFacadeTile, 'width'>[]): number =>
    tiles.reduce((sum, tile) => sum + tile.width, 0) + Math.max(0, tiles.length - 1) * WRAPPED_FACADE_TILE_GAP;

/** Une ligne à plat : ses signes, le corps de ses lettres, et sa largeur pour une plaque haute de 1. */
interface Draft { chars: string[]; font: number; perHeight: number }
const draft = (text: string): Draft => {
    const chars = Array.from(text);
    const font = (chars.some(hasAccent) ? CAP_ACCENT : CAP_PLAIN) / CAP_HEIGHT;
    return { chars, font, perHeight: wrappedFacadeLineEms(chars.map(char => ({ width: wrappedFacadeTileWidth(char) }))) * font };
};

/**
 * Compose l'enseigne dans le caisson (`aspect` = largeur ÷ hauteur) : un petit
 * texte (« Séance de ») et le grand, le titre de la page (« 21 h »). Deux
 * mises en place, et celle qui donne les plus grandes lettres au titre gagne :
 * en pile, le petit texte au-dessus ; en rangée, ses mots empilés à gauche et
 * le titre sur toute la hauteur du caisson (une heure courte y devient
 * énorme). Une ligne trop longue rétrécit jusqu'à tenir : « 21 h » comme
 * « 10:30 PM » ou « 30 septembre » tiennent toujours. Les lettres passent en
 * capitales de la langue.
 */
export function wrappedFacadeSign(small: string, large: string, aspect: number, language: string): WrappedFacadeSign {
    const clean = (text: string) => text.trim().replace(/\s+/gu, ' ').toLocaleUpperCase(language);
    const smallText = clean(small), largeText = clean(large);
    const room = Math.max(0.1, aspect - 2 * SIGN_PAD_X);
    const tall = 1 - 2 * SIGN_PAD_Y;
    if (!largeText) return { layout: 'stack', side: [], main: null, gap: STACK_GAP, gutter: ROW_GUTTER, count: 0 };
    const title = draft(largeText);
    const words = smallText ? smallText.split(' ') : [];

    // En pile : la petite ligne d'un seul tenant, le titre dessous.
    const top = smallText ? draft(smallText) : null;
    const stack = { side: top ? [{ line: top, height: Math.min(STACK_HEIGHTS[0], room / top.perHeight) }] : [], main: Math.min(top ? STACK_HEIGHTS[1] : tall, room / title.perHeight) };

    // En rangée : un mot par ligne à gauche ; le titre prend la hauteur du caisson, ou ce que la largeur lui laisse.
    const sideDrafts = words.map(draft);
    const sideHeight = Math.min(ROW_SIDE, ...sideDrafts.map(line => room * 0.4 / line.perHeight));
    const sideWidth = Math.max(0, ...sideDrafts.map(line => line.perHeight * sideHeight));
    const rowMain = words.length > 0 && words.length <= ROW_WORDS ? Math.min(tall, (room - sideWidth - ROW_GUTTER) / title.perHeight) : 0;
    const row = rowMain > stack.main * ROW_GAIN;

    let order = 0;
    const lay = (line: Draft, height: number): WrappedFacadeLine => ({
        tiles: line.chars.map(char => {
            const space = isSpace(char);
            return { char: space ? ' ' : char, space, width: wrappedFacadeTileWidth(char), order: space ? -1 : order++ };
        }),
        height, font: line.font, width: line.perHeight * height,
    });
    const side = row ? sideDrafts.map(line => lay(line, sideHeight)) : stack.side.map(entry => lay(entry.line, entry.height));
    const main = lay(title, row ? rowMain : stack.main);
    return { layout: row ? 'row' : 'stack', side, main, gap: row ? ROW_SIDE_GAP : STACK_GAP, gutter: ROW_GUTTER, count: order };
}

// ─── Le cadrage du rendu ──────────────────────────────────────────────────────

export interface WrappedFacadeFit { scale: number; x: number; y: number }
/** Zone du rendu à garder à l'écran quand il est rogné : gauche, haut, droite, bas (px de l'image). */
export type WrappedFacadeFocus = readonly [number, number, number, number];

/**
 * Le sujet de la page dans le rendu : le caisson, l'enseigne verticale et les
 * vitrines, avec un peu d'air (le cadre de la marquise à gauche, le trottoir en bas).
 */
export function wrappedFacadeFocus(meta: Pick<WrappedFacadeMeta, 'size' | 'sign' | 'blade' | 'showcases'>): WrappedFacadeFocus {
    const points = [...meta.sign, ...meta.blade, ...meta.showcases[0], ...meta.showcases[1]];
    const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
    const [width, height] = meta.size;
    return [
        Math.max(0, Math.min(...xs) - 0.03 * width), Math.max(0, Math.min(...ys) - 0.02 * height),
        Math.min(width, Math.max(...xs) + 0.012 * width), Math.min(height, Math.max(...ys) + 0.06 * height),
    ];
}

/**
 * Pose le rendu (à sa taille d'origine, coin haut gauche à l'origine) pour
 * qu'il couvre la page : `translate(x, y) scale(scale)`. Rogné, il garde son
 * point d'ancrage en place, comme `object-position` ; puis il glisse juste
 * assez pour que le sujet (`focus`) reste entier, ou centré s'il ne tient pas.
 */
export function wrappedFacadeFit(box: readonly [number, number], meta: Pick<WrappedFacadeMeta, 'size' | 'anchor'>, focus?: WrappedFacadeFocus): WrappedFacadeFit {
    const [boxWidth, boxHeight] = box;
    const [width, height] = meta.size;
    const scale = Math.max(boxWidth / width, boxHeight / height);
    const along = (view: number, image: number, anchor: number, low?: number, high?: number) => {
        const seen = view / scale;
        let start = anchor * (image - seen);
        if (low !== undefined && high !== undefined) start = high - low >= seen ? (low + high - seen) / 2 : Math.min(Math.max(start, high - seen), low);
        // « || 0 » : pas de zéro négatif dans un style.
        return -Math.min(Math.max(start, 0), Math.max(0, image - seen)) * scale || 0;
    };
    return { scale, x: along(boxWidth, width, meta.anchor[0], focus?.[0], focus?.[2]), y: along(boxHeight, height, meta.anchor[1], focus?.[1], focus?.[3]) };
}

/** Longueur moyenne de deux côtés opposés d'un cadre : la taille à plat de ce qu'on y pose. */
export function wrappedFacadeQuadSize(quad: WrappedFacadeQuad): { width: number; height: number } {
    const [tl, tr, br, bl] = quad;
    const span = (a: WrappedFacadePoint, b: WrappedFacadePoint) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { width: (span(tl, tr) + span(bl, br)) / 2, height: (span(tl, bl) + span(tr, br)) / 2 };
}

// ─── La place du texte ────────────────────────────────────────────────────────

/**
 * Où ranger le texte autour de la marquise :
 * - `stack` : écran haut, dans le ciel au-dessus de la façade ;
 * - `side` : à gauche de la marquise, sur la rue ;
 * - `top` : paysage trop étroit pour une colonne, sur une ligne au-dessus de la marquise ;
 * - `narrow` : ni l'un ni l'autre (téléphone couché), une colonne serrée à gauche, en petit.
 */
export type WrappedFacadeCopy = 'stack' | 'side' | 'top' | 'narrow';

/** Largeur (px) d'une colonne où la phrase se lit à son corps normal ; puis la plus étroite où elle se lit encore, en petit. */
const SIDE_ROOM = 190;
const NARROW_ROOM = 96;
/** Hauteur (px) qu'il faut au-dessus du cadre de la marquise pour y loger les barres du récit, le surtitre et une ligne. */
const TOP_ROOM = 150;

/**
 * La place du texte pour cet écran, et `room` : l'abscisse (px d'écran) où
 * commence le cadre de la marquise, que la colonne de gauche ne dépasse pas.
 */
export function wrappedFacadeCopy(box: readonly [number, number], meta: Pick<WrappedFacadeMeta, 'size' | 'sign'>, fit: WrappedFacadeFit, tall: boolean): { layout: WrappedFacadeCopy; room: number } {
    // Le verre du caisson, plus son cadre d'ampoules (3 % de l'image).
    const room = fit.x + (meta.sign[0][0] - 0.03 * meta.size[0]) * fit.scale;
    if (tall) return { layout: 'stack', room };
    const column = room - Math.max(16, 0.05 * box[0]);
    if (column >= SIDE_ROOM) return { layout: 'side', room };
    // La marquise monte vers la droite : c'est son coin haut droit qui borne la ligne du dessus.
    const above = fit.y + (meta.sign[1][1] - 0.03 * meta.size[1]) * fit.scale;
    return { layout: above >= TOP_ROOM || column < NARROW_ROOM ? 'top' : 'narrow', room };
}

// ─── L'entrée ─────────────────────────────────────────────────────────────────

export interface WrappedFacadePlan {
    /** Première plaque, puis l'écart entre deux plaques (s). */
    letters: number;
    step: number;
    /** La marquise s'allume : ampoules, caisson, reflets (s). */
    lights: number;
    /** Balayage des 24 ampoules : la première, puis l'écart entre deux (s). */
    hours: number;
    hourStep: number;
    /** L'ampoule de l'heure préférée prend son plein éclat (s). */
    peak: number;
    /** Le ticket du jour record glisse au premier plan (s). */
    ticket: number;
}

/** Les plaques s'allument une à une sans jamais traîner : au-delà de cette durée, elles se serrent. */
const LETTERS_SPAN = 1.05;
const LETTER_STEP = { min: 0.03, max: 0.075 };
const HOUR_STEP = 0.03;

/**
 * Le déroulé de l'entrée, en secondes depuis l'arrivée sur la page : les
 * plaques s'allument une à une, la marquise s'embrase, les 24 ampoules
 * défilent, l'heure préférée brille, le ticket arrive. Tout est posé en moins
 * de cinq secondes, quelle que soit la longueur de l'enseigne.
 */
export function wrappedFacadePlan(count: number, start = 0.4): WrappedFacadePlan {
    const tiles = Math.max(1, count);
    const step = Math.min(LETTER_STEP.max, Math.max(LETTER_STEP.min, LETTERS_SPAN / tiles));
    const round = (value: number) => Math.round(value * 1000) / 1000;
    const lights = start + (tiles - 1) * step + 0.3;
    const hours = lights + 0.55;
    const peak = hours + 23 * HOUR_STEP + 0.12;
    return { letters: round(start), step: round(step), lights: round(lights), hours: round(hours), hourStep: HOUR_STEP, peak: round(peak), ticket: round(peak + 0.18) };
}

// ─── Le ticket du jour record ─────────────────────────────────────────────────

export interface WrappedFacadeRecord { date: string; minutes: number }

/** Le jour record, s'il est exploitable : une vraie date et du temps regardé. */
export function wrappedFacadeRecord(data: Pick<WrappedData, 'recordDay'>): WrappedFacadeRecord | null {
    const record = data.recordDay;
    if (!record || typeof record.date !== 'string' || !isNumber(record.minutes) || record.minutes <= 0) return null;
    return Number.isNaN(new Date(record.date).getTime()) ? null : { date: record.date, minutes: record.minutes };
}

/**
 * En paysage, de quel côté poser le ticket : là où il reste le plus de large
 * entre le bord de l'écran et une vitrine, pour qu'il ne cache pas une affiche.
 * `room` : cette largeur, en pixels d'écran. Sans vitrines (décor nu), à gauche.
 */
export function wrappedFacadeTicketSide(boxWidth: number, meta: Pick<WrappedFacadeMeta, 'showcases'>, fit: WrappedFacadeFit): { side: 'left' | 'right'; room: number } {
    if (meta.showcases.every(quad => wrappedFacadeQuadSize(quad).width <= 0)) return { side: 'left', room: boxWidth };
    const xs = meta.showcases.flat().map(point => fit.x + point[0] * fit.scale);
    const left = Math.min(...xs), right = boxWidth - Math.max(...xs);
    return right > left ? { side: 'right', room: right } : { side: 'left', room: left };
}

/** Numéro imprimé sur la souche : le mois et le jour (« 1230 » pour le 30 décembre). */
export function wrappedFacadeTicketNumber(date: string): string {
    const day = new Date(date);
    return Number.isNaN(day.getTime()) ? '' : `${twoDigits(day.getUTCMonth() + 1)}${twoDigits(day.getUTCDate())}`;
}

/** Jour de la semaine du record, en toutes lettres (« mercredi ») ; vide si la date ne se lit pas. */
export function wrappedFacadeWeekday(date: string, locale: string): string {
    const day = new Date(date);
    if (Number.isNaN(day.getTime())) return '';
    try {
        return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(day);
    } catch {
        return '';
    }
}
