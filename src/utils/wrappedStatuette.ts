/**
 * Page 3.11 du Wrapped, « Ton profil » : la statuette. Tout ce que la page
 * calcule sans React ni navigateur : contrat du JSON des rendus, vue à dessiner
 * pour un angle, rotation (seule, à la main, lancée, au clavier), gravure du
 * pseudo sur la plaque, mise en forme du titre et des preuves.
 */

/** Boîte dans la composition : x, y, largeur, hauteur (px du rendu). */
export type WrappedStatuetteBox = [number, number, number, number];

/** Une planche de vues : `frames` vues rangées en lignes de `columns`, chacune dans une case `cell`. */
export interface WrappedStatuetteSheet {
    frames: number;
    columns: number;
    rows: number;
    cell: [number, number];
}

/** `statuette.json`, écrit par `brand/wrapped-statuette/encode.py`. */
export interface WrappedStatuetteMeta {
    /** Taille de la composition (socle + figure), en pixels du rendu. */
    size: [number, number];
    /** Ligne où le socle touche le sol (y). */
    ground: number;
    /** Place du socle, d'une vue de la figure et de la face de la plaque. */
    base: WrappedStatuetteBox;
    figure: WrappedStatuetteBox;
    plaque: WrappedStatuetteBox;
    /** Degrés couverts par une planche : la figure est identique à elle-même tournée d'autant. */
    turn: number;
    /** Angle de la vue montrée à l'arrêt. */
    rest: number;
    /** Planche des grands écrans, puis celle des téléphones : la même grille pour tous les trophées. */
    sheet: WrappedStatuetteSheet;
    small: WrappedStatuetteSheet;
    /**
     * Les trophées rendus : un par profil de spectateur, du nom de ce profil
     * (`trophy-<nom>.webp`, `trophy-<nom>-sm.webp`). Seul l'objet levé change.
     */
    trophies: string[];
    /** Le trophée d'un profil sans objet à lui : la bobine de film. */
    default: string;
    /** Aperçu flou en ligne, montré le temps que les rendus arrivent. */
    placeholder?: string;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isBox = (value: unknown): value is WrappedStatuetteBox => Array.isArray(value) && value.length === 4 && value.every(isNumber) && value[2] > 0 && value[3] > 0;

function sheetValid(value: unknown): value is WrappedStatuetteSheet {
    if (!value || typeof value !== 'object') return false;
    const sheet = value as Partial<WrappedStatuetteSheet>;
    return Number.isInteger(sheet.frames) && Number.isInteger(sheet.columns) && Number.isInteger(sheet.rows)
        && (sheet.frames as number) >= 2 && (sheet.columns as number) >= 1 && (sheet.columns as number) * (sheet.rows as number) >= (sheet.frames as number)
        && Array.isArray(sheet.cell) && sheet.cell.length === 2 && sheet.cell.every(side => isNumber(side) && side > 0);
}

/**
 * Le JSON tient-il le contrat ? Sinon la page se passe de la statuette : mieux
 * vaut un prix sans image qu'une image découpée de travers.
 */
export function wrappedStatuetteMetaValid(value: unknown): value is WrappedStatuetteMeta {
    if (!value || typeof value !== 'object') return false;
    const meta = value as Partial<WrappedStatuetteMeta>;
    if (!Array.isArray(meta.size) || meta.size.length !== 2 || !meta.size.every(side => isNumber(side) && side > 0)) return false;
    if (!isBox(meta.base) || !isBox(meta.figure) || !isBox(meta.plaque)) return false;
    if (!isNumber(meta.ground) || !isNumber(meta.turn) || meta.turn <= 0 || !isNumber(meta.rest)) return false;
    const [width, height] = meta.size;
    const inside = (box: WrappedStatuetteBox) => box[0] >= 0 && box[1] >= 0 && box[0] + box[2] <= width + 0.5 && box[1] + box[3] <= height + 0.5;
    if (!inside(meta.base) || !inside(meta.figure) || !inside(meta.plaque) || !sheetValid(meta.sheet) || !sheetValid(meta.small)) return false;
    // Les noms des trophées font des noms de fichiers : minuscules, chiffres et traits d'union.
    const trophies: unknown = meta.trophies;
    return Array.isArray(trophies) && trophies.every(name => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
        && typeof meta.default === 'string' && trophies.includes(meta.default);
}

/**
 * Le trophée d'un profil de spectateur : la figure lève l'objet de ce profil.
 * Un profil absent, inconnu ou sans objet à lui reçoit la bobine de film.
 */
export function wrappedStatuetteTrophy(persona: string | null | undefined, meta: Pick<WrappedStatuetteMeta, 'trophies' | 'default'>): string {
    return persona && meta.trophies.includes(persona) ? persona : meta.default;
}

/** Les fichiers des deux planches d'un trophée : celle des grands écrans, celle des téléphones. */
export function wrappedStatuetteFiles(trophy: string): { sheet: string; small: string } {
    return { sheet: `trophy-${trophy}.webp`, small: `trophy-${trophy}-sm.webp` };
}

/**
 * Hauteur de la statuette à l'écran (px CSS), au plus : la règle de
 * `wrappedStatuette.css`. Écran large : 80 % de la hauteur, tant que les barres
 * du récit lui en laissent la place. Écran haut : 56 % de la hauteur et 118 % de
 * la largeur, moins si le texte posé dessous en demande plus.
 */
export function wrappedStatuetteHeight(width: number, height: number): number {
    if (!(width > 0) || !(height > 0)) return 0;
    if (width / height <= 6 / 5) return Math.min(height * 0.56, width * 1.18);
    // Les barres du récit : 94 et 74 px dès 1024 px de large, 76 et 62 px en dessous.
    const bars = width >= 1024 ? 168 : 138;
    return Math.max(0, Math.min(height * 0.8, height * 0.932 - bars));
}

/**
 * La planche des téléphones suffit-elle à cet écran ? Oui sur un téléphone (elle
 * pèse moins de 400 Kio), et sur tout écran où la figure n'est pas affichée
 * plus grande que ses vues, densité de pixels comprise : jamais d'image agrandie.
 */
export function wrappedStatuetteSmall(width: number, height: number, pixelRatio: number, meta: WrappedStatuetteMeta): boolean {
    if (Math.min(width, height) < 600) return true;
    const shown = wrappedStatuetteHeight(width, height) * (meta.figure[3] / meta.size[1]) * Math.max(1, pixelRatio || 1);
    return shown <= meta.small.cell[1];
}

/** Sous ce reste de fondu, une seule vue suffit : inutile de dessiner deux fois pour 2 % d'écart. */
const BLEND_FLOOR = 0.02;

/**
 * Vues à dessiner pour un angle (degrés, sans borne) : la vue `index`, et la
 * suivante fondue par-dessus à hauteur de `blend` (0 : la vue seule). Les vues
 * couvrent `turn` degrés et reviennent ensuite au début.
 */
export function wrappedStatuetteFrame(angle: number, frames: number, turn: number): { index: number; next: number; blend: number } {
    if (!(frames >= 1) || !(turn > 0) || !Number.isFinite(angle)) return { index: 0, next: 0, blend: 0 };
    const position = (((angle % turn) + turn) % turn) / turn * frames;
    let index = Math.floor(position) % frames;
    let blend = position - Math.floor(position);
    if (blend > 1 - BLEND_FLOOR) {
        index = (index + 1) % frames;
        blend = 0;
    } else if (blend < BLEND_FLOOR) blend = 0;
    return { index, next: (index + 1) % frames, blend };
}

/** Coin haut gauche d'une vue dans sa planche (px de la planche). */
export function wrappedStatuetteCell(index: number, sheet: WrappedStatuetteSheet): [number, number] {
    const safe = ((Math.floor(index) % sheet.frames) + sheet.frames) % sheet.frames;
    return [(safe % sheet.columns) * sheet.cell[0], Math.floor(safe / sheet.columns) * sheet.cell[1]];
}

// ─── Rotation ────────────────────────────────────────────────────────────────

/** Vitesse de la statuette quand elle tourne seule (degrés par seconde) : un tour en 16 s. */
export const WRAPPED_STATUETTE_SPIN = 22.5;
/** Un pas de flèche au clavier (degrés). */
export const WRAPPED_STATUETTE_KEY_STEP = 15;
/** Vitesse la plus forte qu'un geste puisse lui donner (degrés par seconde) : deux tours. */
export const WRAPPED_STATUETTE_MAX_SPEED = 720;
/** Sous cette vitesse au lâcher, le membre l'a posée : elle reste là un moment avant de repartir. */
const SETTLE_SPEED = 14;
/** Arrêt après une pose à la main (secondes). */
const SETTLE_HOLD = 1.8;
/** Arrêt après un pas au clavier (secondes) : le temps de regarder, puis elle repart et le récit aussi. */
export const WRAPPED_STATUETTE_KEY_HOLD = 2.6;

export interface WrappedStatuetteTurn {
    /** Angle de la figure (degrés, sans borne). */
    angle: number;
    /** Vitesse (degrés par seconde, signée). */
    velocity: number;
    /** Sens dans lequel elle tourne seule. */
    direction: 1 | -1;
    /** Secondes d'arrêt restantes avant qu'elle reparte. */
    hold: number;
    /** Angle visé par un pas au clavier, sinon `null`. */
    target: number | null;
}

export function wrappedStatuetteStart(angle: number): WrappedStatuetteTurn {
    return { angle, velocity: 0, direction: 1, hold: 0, target: null };
}

const approach = (elapsed: number, time: number) => 1 - Math.exp(-elapsed / time);

/**
 * Avance la rotation de `elapsed` secondes. `spin` est la vitesse de la
 * rotation libre (0 en mouvement réduit : la statuette ne bouge alors que sous
 * la main). Après un lancer, la vitesse retombe doucement vers `spin` dans le
 * sens du lancer ; un pas au clavier glisse vers sa cible.
 */
export function wrappedStatuetteAdvance(turn: WrappedStatuetteTurn, elapsed: number, spin: number): WrappedStatuetteTurn {
    const dt = Math.min(0.05, Math.max(0, elapsed));
    if (turn.target !== null) {
        const angle = turn.angle + (turn.target - turn.angle) * approach(dt, 0.11);
        return Math.abs(turn.target - angle) < 0.08
            ? { ...turn, angle: turn.target, velocity: 0, target: null, hold: WRAPPED_STATUETTE_KEY_HOLD }
            : { ...turn, angle, velocity: 0 };
    }
    if (turn.hold > 0) {
        const velocity = turn.velocity * (1 - approach(dt, 0.16));
        return { ...turn, angle: turn.angle + velocity * dt, velocity: Math.abs(velocity) < 0.05 ? 0 : velocity, hold: Math.max(0, turn.hold - dt) };
    }
    const goal = turn.direction * spin;
    // Un lancer retombe lentement (on le regarde tourner) ; la reprise après un arrêt est plus franche.
    const time = Math.abs(turn.velocity) > Math.abs(goal) ? 0.85 : 0.6;
    let velocity = turn.velocity + (goal - turn.velocity) * approach(dt, time);
    if (Math.abs(goal - velocity) < 0.05) velocity = goal;
    return { ...turn, angle: turn.angle + velocity * dt, velocity };
}

/** La rotation a-t-elle encore besoin d'images (boucle d'animation) ? */
export function wrappedStatuetteMoving(turn: WrappedStatuetteTurn, spin: number): boolean {
    return turn.target !== null || spin > 0 || Math.abs(turn.velocity) > 0.05;
}

/**
 * Le membre lâche la statuette avec la vitesse `velocity` : lancée, elle garde
 * son élan et son sens ; posée (presque sans vitesse), elle reste là un moment.
 * En mouvement réduit (`spin` nul), elle s'arrête où on la lâche.
 */
export function wrappedStatuetteRelease(turn: WrappedStatuetteTurn, velocity: number, spin: number): WrappedStatuetteTurn {
    if (!(spin > 0)) return { ...turn, velocity: 0, hold: 0, target: null };
    const speed = Math.max(-WRAPPED_STATUETTE_MAX_SPEED, Math.min(WRAPPED_STATUETTE_MAX_SPEED, Number.isFinite(velocity) ? velocity : 0));
    if (Math.abs(speed) < SETTLE_SPEED) return { ...turn, velocity: 0, hold: SETTLE_HOLD, target: null };
    return { ...turn, velocity: speed, direction: speed > 0 ? 1 : -1, hold: 0, target: null };
}

/**
 * Un pas au clavier (`steps` : +1 vers la droite, −1 vers la gauche) : la cible
 * avance d'un cran depuis la cible en cours, pour que des appuis rapprochés
 * s'additionnent. `instant` (mouvement réduit) pose la statuette sans glisser.
 */
export function wrappedStatuetteKey(turn: WrappedStatuetteTurn, steps: number, instant: boolean): WrappedStatuetteTurn {
    const from = turn.target ?? Math.round(turn.angle / WRAPPED_STATUETTE_KEY_STEP) * WRAPPED_STATUETTE_KEY_STEP;
    const target = from + steps * WRAPPED_STATUETTE_KEY_STEP;
    const direction = steps > 0 ? 1 : steps < 0 ? -1 : turn.direction;
    return instant
        ? { ...turn, angle: target, velocity: 0, direction, hold: 0, target: null }
        : { ...turn, velocity: 0, direction, hold: 0, target };
}

/** Retour à la vue de face la plus proche de `rest` (touche Début). */
export function wrappedStatuetteHome(turn: WrappedStatuetteTurn, rest: number, period: number, instant: boolean): WrappedStatuetteTurn {
    const target = rest + Math.round((turn.angle - rest) / period) * period;
    return instant ? { ...turn, angle: target, velocity: 0, hold: 0, target: null } : { ...turn, velocity: 0, hold: 0, target };
}

/**
 * Degrés par pixel de glissé : traverser la statuette du doigt lui fait faire
 * un peu moins d'un demi-tour, quelle que soit sa taille à l'écran.
 */
export function wrappedStatuetteDragRatio(width: number): number {
    return width > 0 ? Math.max(0.22, Math.min(0.9, 150 / width)) : 0.5;
}

/**
 * Vitesse au lâcher (degrés par seconde) d'après les derniers points du geste.
 * Un doigt resté immobile plus de 80 ms avant de se lever ne lance rien.
 */
export function wrappedStatuetteFling(samples: readonly { x: number; time: number }[], now: number, ratio: number): number {
    if (samples.length < 2) return 0;
    const first = samples[0], last = samples[samples.length - 1];
    if (!(last.time > first.time) || now - last.time > 80) return 0;
    const speed = (last.x - first.x) / (last.time - first.time) * 1000 * ratio;
    return Math.max(-WRAPPED_STATUETTE_MAX_SPEED, Math.min(WRAPPED_STATUETTE_MAX_SPEED, speed));
}

/**
 * Angle annoncé aux lecteurs d'écran : degrés entiers de 0 à `period` − 1. La
 * figure est identique à elle-même tournée de `period` degrés : l'angle annoncé
 * est celui de la vue, et la touche Début ramène toujours au même.
 */
export function wrappedStatuetteDegrees(angle: number, period = 360): number {
    const span = Number.isFinite(period) && period >= 1 ? Math.round(period) : 360;
    return Number.isFinite(angle) ? ((Math.round(angle) % span) + span) % span : 0;
}

// ─── Texte ───────────────────────────────────────────────────────────────────

/** Lettres qu'une ligne de la plaque porte à peu près à sa pleine taille ; la page mesure ensuite leur vraie largeur. */
export const WRAPPED_STATUETTE_PLAQUE_FIT = 9;
/** La gravure ne rétrécit pas en dessous : au-delà, le pseudo est coupé d'une ellipse. */
export const WRAPPED_STATUETTE_PLAQUE_MIN = 0.48;
/** Un pseudo plus long que ça ne tiendrait sur aucun écran : il est coupé avant même la plaque. */
const PLAQUE_MAX_LETTERS = 32;

export interface WrappedStatuetteEngraving {
    /** Pseudo à graver, ou `null` s'il n'y en a pas : la plaque porte alors le nom du prix. */
    name: string | null;
    /** Le pseudo entier, pour la description lue. */
    full: string | null;
    /** Taille de la gravure par rapport à sa pleine taille (1 pour un pseudo court). */
    scale: number;
}

/**
 * Ce que la plaque du socle porte. Un pseudo absent, vide ou fait d'espaces ne
 * grave rien de faux : `name` vaut `null`. Un pseudo long rétrécit, puis est
 * coupé d'une ellipse.
 */
export function wrappedStatuetteEngraving(profileName: string | null | undefined): WrappedStatuetteEngraving {
    const full = (profileName ?? '').replace(/\s+/gu, ' ').trim();
    if (!full) return { name: null, full: null, scale: 1 };
    const letters = Array.from(full);
    const name = letters.length > PLAQUE_MAX_LETTERS ? `${letters.slice(0, PLAQUE_MAX_LETTERS - 1).join('').trimEnd()}…` : full;
    const count = Math.min(letters.length, PLAQUE_MAX_LETTERS);
    return { name, full, scale: Math.max(WRAPPED_STATUETTE_PLAQUE_MIN, Math.min(1, WRAPPED_STATUETTE_PLAQUE_FIT / count)) };
}

/**
 * Taille et coupe d'une ligne gravée, d'après la largeur mesurée de ses lettres.
 * `ends[i]` est la fin de la lettre `i` à pleine taille, `ellipsis` la largeur
 * de l'ellipse, `room` la largeur libre de la plaque (même unité). La ligne
 * rétrécit jusqu'à `min` ; si elle déborde encore, `count` dit combien de
 * lettres garder devant l'ellipse (toutes, quand `count` vaut `ends.length`).
 */
export function wrappedStatuetteFit(ends: readonly number[], ellipsis: number, room: number, min: number): { scale: number; count: number } {
    const total = ends.length ? ends[ends.length - 1] : 0;
    if (!(total > 0) || !(room > 0)) return { scale: 1, count: ends.length };
    const floor = Math.max(0.05, Math.min(1, min));
    const scale = Math.min(1, room / total);
    if (scale >= floor) return { scale, count: ends.length };
    let count = 1;
    for (let index = 1; index < ends.length; index += 1) {
        if ((ends[index - 1] + Math.max(0, ellipsis)) * floor <= room) count = index;
    }
    return { scale: floor, count };
}

/** Largeur moyenne d'une lettre du titre (Archivo Black), en cadratins : de quoi estimer un mot avant de le mesurer. */
export const WRAPPED_STATUETTE_WORD_EM = 0.62;

/**
 * Le titre du prix, mot par mot : chaque mot reste d'un seul tenant à l'écran
 * (« touche-à-tout » ne se coupe pas à ses traits d'union). `longest` compte les
 * lettres du plus long : la page en tire sa largeur (estimée, puis mesurée) et
 * règle la taille du titre pour qu'il remplisse sa colonne sans en sortir.
 */
export function wrappedStatuetteTitle(title: string): { words: string[]; longest: number } {
    const words = title.split(/\s+/u).filter(Boolean);
    return { words, longest: words.reduce((max, word) => Math.max(max, Array.from(word).length), 1) };
}

/**
 * La preuve d'un trait commence par son chiffre (« 38 % de ton temps… »,
 * "38% of your…") : il est détaché pour être mis en avant. `null` si la phrase
 * ne commence pas par un nombre : elle s'affiche alors telle quelle.
 */
export function wrappedStatuetteEvidence(evidence: string): { figure: string; rest: string } | null {
    const match = /^(\d+(?:[.,\u00a0\u202f ]\d+)*(?:[\u00a0\u202f ]?%)?)\s+(\S.*)$/u.exec(evidence.trim());
    return match ? { figure: match[1], rest: match[2] } : null;
}
