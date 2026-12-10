/**
 * Page « Devine ton numéro 1 » : la part sans React. Les mesures de la scène
 * rendue en 3D (boîtes en pixels du rendu) et le déroulé de la révélation.
 */

/** Écran haut ou presque carré, comme le socle des pages : trois rideaux étroits au lieu de trois larges. */
export const WRAPPED_CURTAINS_TALL = '(max-aspect-ratio: 6 / 5)';

/** Boîte dans le rendu : x, y, largeur, hauteur (px du rendu entier). */
export type WrappedCurtainsBox = [number, number, number, number];

export type WrappedCurtainsLayout = 'lg' | 'sm';

export interface WrappedCurtainsMeta {
    /** `lg` : paysage ; `sm` : portrait, trois rideaux étroits et un grand plancher. */
    layout: WrappedCurtainsLayout;
    /** Taille du rendu entier (px). */
    size: [number, number];
    /** Zone utile : la page la fait tenir entre ses barres, le reste du rendu est de la marge. */
    safe: WrappedCurtainsBox;
    /** Bandeau du lambrequin où se pose le titre. */
    title: WrappedCurtainsBox;
    /** Bande de plancher où se posent la consigne, le verdict et le bouton. */
    floor: WrappedCurtainsBox;
    /** Ouverture visible de chaque travée, de gauche à droite. */
    bays: [WrappedCurtainsBox, WrappedCurtainsBox, WrappedCurtainsBox];
    /** Place de l'image d'une paire de rideaux, pour la travée du milieu. */
    frame: WrappedCurtainsBox;
    /** Décalage (px) de cette image pour une travée de côté. */
    frameShift: number;
    /** Place de la lumière du gagnant, pour la travée du milieu. */
    glory: WrappedCurtainsBox;
    /** Place du lambrequin de velours. */
    pelmet: WrappedCurtainsBox;
    /** Nombre d'images de l'ouverture, côte à côte dans la planche. */
    frames: number;
    /** Gris (en pour cent) du haut du lambrequin : la page le prolonge en aplat au-dessus du rendu. */
    tone: number;
    /** Largeur (px) sur laquelle les côtés du rendu s'éteignent au noir. */
    fade: number;
}

const isBox = (value: unknown): value is WrappedCurtainsBox =>
    Array.isArray(value) && value.length === 4 && value.every(part => typeof part === 'number' && Number.isFinite(part)) && value[2] > 0 && value[3] > 0;

/** Le JSON du rendu tient-il son contrat ? Sinon la page se passe des images. */
export function wrappedCurtainsMetaValid(meta: unknown): meta is WrappedCurtainsMeta {
    if (!meta || typeof meta !== 'object') return false;
    const value = meta as Partial<Record<keyof WrappedCurtainsMeta, unknown>>;
    const size = value.size;
    if (value.layout !== 'lg' && value.layout !== 'sm') return false;
    if (!Array.isArray(size) || size.length !== 2 || !size.every(part => typeof part === 'number' && part > 0)) return false;
    if (!isBox(value.safe) || !isBox(value.title) || !isBox(value.floor) || !isBox(value.frame) || !isBox(value.glory) || !isBox(value.pelmet)) return false;
    if (!Array.isArray(value.bays) || value.bays.length !== 3 || !value.bays.every(isBox)) return false;
    if (typeof value.frameShift !== 'number' || !Number.isFinite(value.frameShift)) return false;
    if (typeof value.tone !== 'number' || !(value.tone >= 0 && value.tone <= 100)) return false;
    if (typeof value.fade !== 'number' || !(value.fade >= 0 && value.fade * 2 < size[0])) return false;
    return typeof value.frames === 'number' && Number.isInteger(value.frames) && value.frames >= 2;
}

/**
 * Mesures de secours, les mêmes que celles du rendu : si ses fichiers manquent,
 * la page garde sa mise en place et dessine des rideaux en CSS.
 */
export const WRAPPED_CURTAINS_FALLBACK: Record<WrappedCurtainsLayout, WrappedCurtainsMeta> = {
    lg: {
        layout: 'lg', size: [2800, 1650], safe: [401, 345, 1998, 998], title: [497, 353, 1806, 164], floor: [497, 1205, 1806, 97],
        bays: [[519, 582, 514, 599], [1137, 582, 526, 599], [1767, 582, 514, 599]],
        frame: [1097, 531, 606, 654], frameShift: 605.35, glory: [1097, 531, 606, 769], pelmet: [0, 0, 2800, 574], frames: 24,
        tone: 41.6, fade: 150,
    },
    sm: {
        layout: 'sm', size: [1152, 1872], safe: [181, 288, 790, 1325], title: [195, 293, 762, 246], floor: [195, 1249, 762, 364],
        bays: [[202, 589, 224, 636], [462, 589, 228, 636], [726, 589, 224, 636]],
        frame: [448, 550, 256, 679], frameShift: 256, glory: [448, 550, 256, 823], pelmet: [0, 0, 1152, 585], frames: 24,
        tone: 31.8, fade: 60,
    },
};

/** Une boîte du rendu en pourcentages de celui-ci : de quoi placer un calque en CSS. */
export function wrappedCurtainsPlace(box: WrappedCurtainsBox, size: [number, number]): { left: string; top: string; width: string; height: string } {
    const percent = (value: number, total: number) => `${Math.round(value / total * 100000) / 1000}%`;
    return { left: percent(box[0], size[0]), top: percent(box[1], size[1]), width: percent(box[2], size[0]), height: percent(box[3], size[1]) };
}

/** Une boîte donnée pour la travée du milieu (rideaux, lumière), décalée vers la travée `bay` (0 à 2). */
export function wrappedCurtainsShift(box: WrappedCurtainsBox, meta: Pick<WrappedCurtainsMeta, 'frameShift'>, bay: number): WrappedCurtainsBox {
    return [box[0] + (bay - 1) * meta.frameShift, box[1], box[2], box[3]];
}

/**
 * Durée de l'ouverture d'un rideau (ms). Ses 24 images passent un peu plus
 * lentement qu'au cinéma : à 1 s pile le velours paraissait léger.
 */
export const WRAPPED_CURTAINS_OPEN_MS = 1100;
/** Mouvement réduit, ou images de l'ouverture pas encore arrivées : un fondu du fermé à l'ouvert. */
export const WRAPPED_CURTAINS_FADE_MS = 420;

export interface WrappedCurtainsReveal {
    /** Pour chaque rideau : le délai (ms) avant qu'il s'ouvre, `null` s'il reste fermé. */
    opens: (number | null)[];
    /** Indice du rideau du numéro 1, une fois révélé. */
    winner: number | null;
    /** La lumière du gagnant monte (ms). */
    gloryAt: number;
    /** Le verdict, puis le bouton « Continuer », apparaissent (ms). */
    verdictAt: number;
    nextAt: number;
    /** Durée d'une ouverture (ms). */
    openMs: number;
    /** Le membre a-t-il trouvé ? `null` tant qu'il n'a pas choisi. */
    right: boolean | null;
}

/**
 * Déroulé de la révélation. Bon choix : son rideau s'ouvre sur la lumière.
 * Mauvais choix : son rideau s'ouvre sur le vide, puis le bon s'ouvre à son
 * tour. `instant` : on revient sur la page, tout est déjà en place.
 * `fade` : pas d'images d'ouverture (mouvement réduit), un fondu plus court.
 */
export function wrappedCurtainsReveal(keys: readonly string[], winnerKey: string, picked: string | null,
    { instant = false, fade = false }: { instant?: boolean; fade?: boolean } = {}): WrappedCurtainsReveal {
    const openMs = instant ? 0 : fade ? WRAPPED_CURTAINS_FADE_MS : WRAPPED_CURTAINS_OPEN_MS;
    const closed: WrappedCurtainsReveal = { opens: keys.map(() => null), winner: null, gloryAt: 0, verdictAt: 0, nextAt: 0, openMs, right: null };
    const chosen = picked === null ? -1 : keys.indexOf(picked);
    const winner = keys.indexOf(winnerKey);
    if (picked === null || winner < 0) return closed;
    const right = chosen === winner;
    const opens: (number | null)[] = keys.map(() => null);
    if (instant) {
        if (chosen >= 0) opens[chosen] = 0;
        opens[winner] = 0;
        return { opens, winner, gloryAt: 0, verdictAt: 0, nextAt: 0, openMs, right };
    }
    // Un choix inconnu (les propositions ont changé) : on révèle le bon rideau, sans autre détour.
    const winnerAt = right || chosen < 0 ? 0 : openMs + 150;
    if (chosen >= 0) opens[chosen] = 0;
    opens[winner] = winnerAt;
    // La lumière passe dès que les pans s'écartent ; le verdict attend la fin de l'ouverture.
    const gloryAt = winnerAt + Math.round(openMs * 0.22);
    const verdictAt = winnerAt + openMs + 50;
    return { opens, winner, gloryAt, verdictAt, nextAt: verdictAt + 200, openMs, right };
}

/**
 * Sur les travées étroites, un mot plus long que la ligne du cartel est coupé
 * n'importe où (« Indestructible / s »). À partir de ce nombre de lettres, la
 * page compose le titre plus serré.
 */
export const WRAPPED_CURTAINS_LONG_WORD = 13;

/** Nombre de lettres du plus long mot d'un titre (espaces, tirets et barres séparent les mots). */
export function wrappedCurtainsLongestWord(title: string): number {
    return title.split(/[\s\-–—/]+/u).reduce((longest, word) => Math.max(longest, Array.from(word).length), 0);
}

/** Flèches gauche et droite : rideau voisin, sans faire le tour. */
export function wrappedCurtainsNeighbour(index: number, count: number, direction: -1 | 1): number {
    if (count <= 0) return 0;
    return Math.min(count - 1, Math.max(0, index + direction));
}
