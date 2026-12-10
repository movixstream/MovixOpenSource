/**
 * La piste qui défile : la course du film de fin et de la page « La course ».
 * Trois caméras rendues dans Blender (`brand/wrapped-run/`) : la grille de
 * départ (une image nette), la poursuite (vue d'en haut en portrait, de trois
 * quarts en paysage) et le duel au ras du sol (deux boucles de quinze images,
 * le décor se répète tous les six mètres).
 * Ce module ne fait que des calculs : le contrat du JSON des rendus et la mise
 * en image de la course selon le cadrage (portrait ou paysage).
 */

/** Cadrage des rendus : portrait (le film, le téléphone) ou paysage (l'ordinateur). */
export type WrappedRunKind = 'tall' | 'wide';
export type WrappedRunCamera = 'grid' | 'lead' | 'duel';
export const WRAPPED_RUN_CAMERAS: readonly WrappedRunCamera[] = ['grid', 'lead', 'duel'];
/** Images d'une boucle : le temps, à 60 images par seconde, d'avancer d'une période du décor. */
export const WRAPPED_RUN_FRAMES = 15;

/** `run-<cadrage>-<caméra>.json`, écrit par `brand/wrapped-run/encode.py`. Les mesures sont en pixels du rendu d'origine (`size`) et en mètres. */
export interface WrappedRunMeta {
    size: [number, number];
    /** Taille des images livrées au site. */
    image: [number, number];
    /** Caméra, 3 lignes de 4 : (s, p, z, 1) → (u·w, v·w, w). s en mètres vers la droite, p en mètres devant l'origine du peloton, z la hauteur. */
    matrix: number[][];
    /** Milieu de chaque couloir (s), de gauche à droite. */
    lanes: number[];
    /** Largeur et hauteur d'une affiche debout (mètres). */
    poster: [number, number];
    /** Le décor se répète tous les `period` mètres, en `frames` images. */
    period: number;
    frames: number;
    /** Le tableau noir d'un portique : demi-largeur, bas et haut, avancée de sa face. */
    board: { half: number; z: [number, number]; p: number };
    /** Les cinq feux du départ : leur place en travers, leur hauteur, leur avancée, leur rayon. */
    lights: { s: number[]; z: number; p: number; r: number };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPair = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(isNumber);

/** Le JSON tient-il le contrat ? Cinq couloirs de gauche à droite, une matrice de 3 × 4, la boucle de quinze images. */
export function wrappedRunMetaValid(meta: unknown): meta is WrappedRunMeta {
    if (!meta || typeof meta !== 'object') return false;
    const { size, image, matrix, lanes, poster, period, frames, board, lights } = meta as Partial<WrappedRunMeta>;
    if (!isPair(size) || size[0] <= 0 || size[1] <= 0 || !isPair(image) || image[0] <= 0 || image[1] <= 0) return false;
    if (!Array.isArray(matrix) || matrix.length !== 3 || !matrix.every(row => Array.isArray(row) && row.length === 4 && row.every(isNumber))) return false;
    if (!Array.isArray(lanes) || lanes.length !== 5 || !lanes.every(isNumber) || lanes.some((s, index) => index > 0 && s <= lanes[index - 1])) return false;
    if (!isPair(poster) || poster[0] <= 0 || poster[1] <= 0) return false;
    if (!isNumber(period) || period <= 0 || frames !== WRAPPED_RUN_FRAMES) return false;
    if (!board || !isNumber(board.half) || !isPair(board.z) || !isNumber(board.p)) return false;
    return Boolean(lights && Array.isArray(lights.s) && lights.s.length === 5 && lights.s.every(isNumber) && isNumber(lights.z) && isNumber(lights.p) && isNumber(lights.r));
}

/**
 * Instants de la course, en secondes du film de fin (elle en est le plan 3) :
 * le plan commence à `from`, le départ est donné à `go`, la photo-finish tombe
 * à `finish`, le plan se fige à `to`. `lead` et `duel` : l'entrée des deux
 * caméras qui roulent (la poursuite, puis le duel).
 */
export const WRAPPED_RACE_TIMES = { from: 4, go: 6, lead: 6.25, duel: 8, finish: 9.25, to: 10 } as const;

/**
 * Portiques passés pendant la course. Le décor en dresse un tous les six
 * mètres et le premier court toujours la même distance : douze portiques, le
 * dernier sur la ligne d'arrivée.
 */
export const WRAPPED_RUN_GANTRIES = 12;

/**
 * Le portique (de 1 à 12) où finit chaque mois couru. Le premier mois se court
 * sur l'élan du départ et finit sous le premier portique ; le dernier finit sur
 * la ligne. Douze mois : un portique par mois. Moins de mois (un membre arrivé
 * en cours d'année) : ils se partagent les douze portiques, au plus juste.
 */
export function wrappedRunMarks(months: number): number[] {
    const count = Math.max(1, Math.min(WRAPPED_RUN_GANTRIES, Math.round(months) || 1));
    return Array.from({ length: count }, (_, index) => (count > 1 ? 1 + Math.round(index * (WRAPPED_RUN_GANTRIES - 1) / (count - 1)) : 1));
}

/**
 * Curseur des mois (1 à la fin du premier, n à la fin du n-ième) quand le
 * premier est à la hauteur du portique `gantry` (1 sous le premier ; entre
 * deux portiques, un nombre à virgule).
 */
export function wrappedRunCursor(marks: readonly number[], gantry: number): number {
    const last = marks.length - 1;
    if (last < 1 || !(gantry > marks[0])) return 1;
    if (gantry >= marks[last]) return marks.length;
    let index = 0;
    while (index < last - 1 && gantry >= marks[index + 1]) index += 1;
    return index + 1 + (gantry - marks[index]) / (marks[index + 1] - marks[index]);
}

/**
 * Mise en image de la course pour un cadrage : la taille de l'image, où la
 * caméra grossit dans chaque plan, et où se posent les mots, le compteur de
 * mois et le nom du premier. Tout est en pixels de cette image.
 */
export interface WrappedRunLayout {
    kind: WrappedRunKind;
    width: number;
    height: number;
    /** Hauteur du point autour duquel la caméra grossit : grille, poursuite, duel ; et où elle pose les deux premiers à l'arrêt sur image. */
    pivot: { start: number; lead: number; duel: number; finish: number };
    /** Un mot de portique s'efface entre ces deux hauteurs : plus haut, le compteur de mois prend le relais. */
    boards: [number, number];
    /** Bas du voile calme sous le compteur, et haut du voile sous le nom du premier. */
    calm: number;
    veil: number;
    /** Les mots du départ : leur ligne et leur largeur maximale. `halo` : une ombre dense les détache d'un décor chargé. */
    words: { y: number; width: number; halo?: boolean };
    /** Haut du compteur de mois. */
    counter: number;
    /** « Photo-finish », puis l'écart en heures : leurs lignes. */
    verdict: [number, number];
    /** La pastille du premier : ses bords gauche et droit, son haut. */
    chip: { left: number; right: number; top: number };
    /** La pastille s'efface à l'arrêt sur image : la page écrit son classement à sa place. */
    chipLeaves?: boolean;
    /**
     * À l'arrêt sur image, quand le classement de la page prend un côté de
     * l'écran : les deux premiers, « Photo-finish » et l'écart se décalent de
     * `x` pixels, et ces mots tiennent dans `width`.
     */
    aside?: { x: number; width: number };
    /** Finesse des images des deux boucles par rapport à la toile (0,75 sans indication : leur flou de vitesse cache le détail). */
    loop?: number;
}

/** Portrait, 1080 × 1920 : le cadrage du film. Les textes tiennent entre 220 et 1620, hors des boutons des applis de partage. */
export const WRAPPED_RUN_TALL: WrappedRunLayout = {
    kind: 'tall', width: 1080, height: 1920,
    pivot: { start: 523, lead: 960, duel: 1000, finish: 1010 },
    boards: [380, 560], calm: 340, veil: 1340,
    words: { y: 350, width: 940 }, counter: 258, verdict: [318, 470],
    chip: { left: 56, right: 1024, top: 1486 },
};

/**
 * La page « La course » : un cadrage, et ce que l'écran ne doit jamais couper
 * (`safe` : les mots, le compteur, la pastille, les deux premiers à l'arrivée).
 * L'image couvre l'écran ; elle ne rétrécit que si ce cadre sûr n'y tient pas.
 */
export interface WrappedRunStage {
    layout: WrappedRunLayout;
    safe: { left: number; top: number; right: number; bottom: number };
    /** Où commence le classement à l'arrivée : sous les pieds des deux premiers (portrait, une hauteur) ou à leur droite (paysage, une abscisse). */
    board: number;
}

export const WRAPPED_RUN_STAGES: Record<WrappedRunKind, WrappedRunStage> = {
    // Téléphone : le cadrage du film, resserré. L'écran rogne les côtés, et à l'arrivée les deux premiers
    // montent pour laisser le bas de l'écran au classement.
    tall: {
        layout: {
            ...WRAPPED_RUN_TALL,
            pivot: { ...WRAPPED_RUN_TALL.pivot, finish: 850 },
            words: { y: 350, width: 800 }, verdict: [290, 410],
            chip: { left: 130, right: 950, top: 1486 }, chipLeaves: true,
        },
        safe: { left: 110, top: 240, right: 970, bottom: 1610 },
        board: 1232,
    },
    // Ordinateur, 1920 × 1080 : la grille de face, la poursuite de trois quarts, le duel au ras du sol.
    // À l'arrivée les deux premiers glissent à gauche : le classement prend la droite.
    wide: {
        layout: {
            kind: 'wide', width: 1920, height: 1080,
            pivot: { start: 600, lead: 580, duel: 600, finish: 596 },
            boards: [200, 250], calm: 300, veil: 760,
            words: { y: 462, width: 1040, halo: true }, counter: 104, verdict: [166, 276],
            chip: { left: 120, right: 880, top: 852 }, chipLeaves: true,
            aside: { x: -210, width: 860 },
            loop: 1,
        },
        safe: { left: 100, top: 100, right: 1830, bottom: 964 },
        board: 1290,
    },
};

/** Le cadrage d'un écran : paysage dès qu'il est nettement plus large que haut (même seuil que la mise en page des pages). */
export const wrappedRunKind = (width: number, height: number): WrappedRunKind => (width * 5 > height * 6 ? 'wide' : 'tall');

/** Tant que le cadre sûr tient à 6 % près, l'image couvre tout l'écran : un liseré de quelques pixels serait pire que ce qu'il sauve. */
export const WRAPPED_RUN_COVER_SLACK = 0.94;
/**
 * La barre du bas (pause, flèches) est presque transparente : le cadre sûr peut
 * y entrer d'un quart. Celle du haut, non : les traits de progression sont à
 * son pied, et un mot posé dessus se lit barré. Le cadre sûr reste sous elle,
 * avec un petit jour.
 */
const BAR_SHARE = 0.75;
export const WRAPPED_RUN_TOP_GAP = 6;

export interface WrappedRunFrame {
    /** Pixels de l'écran pour un pixel du cadrage. */
    scale: number;
    x: number;
    y: number;
    width: number;
    height: number;
    /** L'image est plus étroite (ou plus basse) que la page : ses bords découverts se fondent dans la nuit. */
    bleedX: boolean;
    bleedY: boolean;
}

/**
 * Place de l'image de la course dans la page. `bars` : la hauteur des barres
 * du récit, en haut et en bas. L'image couvre la page ; si le cadre sûr n'y
 * tient pas (écran presque carré, ou très allongé), elle rétrécit jusqu'à ce
 * qu'il tienne entre les barres, et se centre.
 */
export function wrappedRunFrame(stage: WrappedRunStage, page: { width: number; height: number }, bars: { top: number; bottom: number }): WrappedRunFrame {
    const { layout: { width: W, height: H }, safe } = stage;
    const top = Math.max(0, bars.top) + WRAPPED_RUN_TOP_GAP, room = Math.max(1, page.height - top - Math.max(0, bars.bottom) * BAR_SHARE);
    const cover = Math.max(page.width / W, page.height / H);
    const fit = Math.min(page.width / (safe.right - safe.left), room / (safe.bottom - safe.top));
    const scale = fit >= cover * WRAPPED_RUN_COVER_SLACK ? cover : fit;
    const width = W * scale, height = H * scale;
    // Le cadre sûr au milieu de la place libre, sans jamais découvrir un bord que l'image peut couvrir.
    const place = (size: number, full: number, wanted: number) => (size >= full ? Math.min(0, Math.max(full - size, wanted)) : (full - size) / 2);
    return {
        scale, width, height,
        x: place(width, page.width, page.width / 2 - (safe.left + safe.right) / 2 * scale),
        y: place(height, page.height, top + room / 2 - (safe.top + safe.bottom) / 2 * scale),
        bleedX: width < page.width - 0.5, bleedY: height < page.height - 0.5,
    };
}

export interface WrappedRunBox { x: number; y: number; width: number; height: number }

/**
 * Place du classement à l'arrivée, en pixels de la page : à droite des deux
 * premiers (paysage) ou sous leurs pieds (portrait). Il reste entre les barres
 * du récit, dans les marges de la page (`side`) et dans le cadre sûr de l'image.
 */
export function wrappedRunPanel(stage: WrappedRunStage, frame: Pick<WrappedRunFrame, 'scale' | 'x' | 'y'>, page: { width: number; height: number }, bars: { top: number; bottom: number }, side: number): WrappedRunBox {
    const { layout, safe, board } = stage;
    const wide = layout.kind === 'wide';
    const left = Math.max(side, frame.x + (wide ? board : safe.left) * frame.scale), right = Math.min(page.width - side, frame.x + safe.right * frame.scale);
    const top = Math.max(bars.top, frame.y + (wide ? safe.top : board) * frame.scale);
    // En portrait le classement descend jusqu'à la barre du bas : sous les pieds des premiers, tout est à lui.
    const bottom = Math.min(page.height - bars.bottom, wide ? frame.y + safe.bottom * frame.scale : page.height);
    return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** Finesses de la toile de la course : pixels de la toile pour un pixel du cadrage. */
export const WRAPPED_RUN_DENSITIES: readonly number[] = [1 / 2, 2 / 3, 1];

/**
 * Finesse de la toile pour cet écran. `shown` : pixels réels de l'écran pour
 * un pixel du cadrage (l'échelle de l'image × la densité de l'écran) ; la
 * toile n'en a jamais davantage. Un petit appareil prend une toile plus
 * légère, qui tient dans sa mémoire : les trente et une images de la piste
 * sont décodées à cette finesse.
 */
export function wrappedRunDensity(shown: number, device: { memory?: number; cores?: number; coarse?: boolean } = {}): number {
    const { memory, cores = 4, coarse = false } = device;
    const most = (memory !== undefined && memory <= 2) || cores <= 2 ? 1 / 2 : coarse || (memory !== undefined && memory <= 4) ? 2 / 3 : 1;
    // 15 % de marge : une toile à peine trop petite ne se voit pas, une toile trop grande coûte à chaque image.
    const wanted = WRAPPED_RUN_DENSITIES.find(density => density * 1.15 >= shown) ?? 1;
    return Math.min(most, wanted);
}
