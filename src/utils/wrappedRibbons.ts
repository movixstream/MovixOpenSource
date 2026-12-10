/**
 * Rubans du Wrapped : de larges bandes de lumière aux couleurs de l'ambiance
 * coulent derrière les pages, changent de forme d'une page à l'autre et se
 * tordent sous le doigt. Ici, seulement le calcul (formes, couleurs, ressorts
 * du toucher), sans navigateur ; le rendu est dans `wrappedRibbonGl.ts` et
 * l'écoute des gestes dans `wrappedRibbonEngine.ts`.
 *
 * Repère : x et y partent du centre de l'écran, y vers le bas, la hauteur de
 * l'écran vaut 1 (le haut est à -0,5, le bas à 0,5).
 */
import type { WrappedThemeId } from '../types/wrapped';
import { wrappedThemePalette } from './wrappedTheme.ts';

export type WrappedRibbonShape = {
    /** 0 : bandes droites ; 1 : arcs autour d'un centre. */
    radial: number;
    /** 1 : les arcs s'enroulent en spirale. */
    spiral: number;
    /** Nombre de rubans sur une hauteur d'écran. */
    freq: number;
    /** Part de chaque période occupée par le ruban (le reste est noir). */
    duty: number;
    centerX: number;
    centerY: number;
    /** Écrasement des arcs : (0,5 ; 1) donne des ellipses couchées. */
    stretchX: number;
    stretchY: number;
    /** Sens des bandes droites, en radians. */
    angle: number;
    /** Présence des rubans en haut et en bas de l'écran, de 0 à 1. */
    top: number;
    bottom: number;
    /** Part de la hauteur où les rubans se voient depuis chaque bord : le milieu reste sombre pour le texte. */
    reach: number;
    /** Défilement, en périodes par seconde. */
    speed: number;
};

const SHAPE_KEYS: readonly (keyof WrappedRibbonShape)[] = ['radial', 'spiral', 'freq', 'duty', 'centerX', 'centerY', 'stretchX', 'stretchY', 'angle', 'top', 'bottom', 'reach', 'speed'];

const ARCS: WrappedRibbonShape = { radial: 1, spiral: 0, freq: 3, duty: 0.72, centerX: 0, centerY: 0, stretchX: 0.5, stretchY: 1, angle: 0, top: 1, bottom: 1, reach: 0.42, speed: 0.14 };
const SWEEP: WrappedRibbonShape = { radial: 1, spiral: 0, freq: 2, duty: 0.68, centerX: -0.7, centerY: -0.9, stretchX: 1, stretchY: 1, angle: 0, top: 1, bottom: 0.9, reach: 0.4, speed: 0.1 };
const BANDS: WrappedRibbonShape = { radial: 0, spiral: 0, freq: 1.7, duty: 0.7, centerX: 0, centerY: 0, stretchX: 1, stretchY: 1, angle: 1.05, top: 1, bottom: 1, reach: 0.38, speed: 0.09 };

/**
 * Une forme par page sans décor plein cadre : les scènes qui peignent leur
 * propre fond opaque (ouverture, temps, vidéoclub, façade, pellicule, rideaux,
 * salle, course, statuette) n'allument pas les rubans derrière elles.
 */
const SCENE_SHAPES: Readonly<Record<string, WrappedRibbonShape>> = {
    'top-five': ARCS,
    awards: { ...ARCS, freq: 2.5, stretchX: 0.62 },
    community: SWEEP,
    // La fin et « Tous tes chiffres » : plus calmes, l'image ou les chiffres passent devant.
    closing: { ...SWEEP, centerX: 0.6, centerY: 1, top: 0.85, bottom: 0.85, reach: 0.3, speed: 0.06 },
    details: { ...BANDS, angle: 0.7, top: 0.6, bottom: 0.6, reach: 0.24, speed: 0.05 },
};

/** Forme des rubans d'une page, ou `null` si la page a déjà son décor opaque. */
export function wrappedRibbonShape(scene: string): WrappedRibbonShape | null {
    return SCENE_SHAPES[scene] ?? null;
}

/** Rapproche `shape` de `target` ; `amount` de 0 (rien) à 1 (arrivé). Modifie `shape`. */
export function blendWrappedRibbonShape(shape: WrappedRibbonShape, target: WrappedRibbonShape, amount: number): void {
    for (const key of SHAPE_KEYS) shape[key] += (target[key] - shape[key]) * amount;
}

function channels(hex: string): [number, number, number] {
    const value = parseInt(hex.slice(1), 16);
    return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function blend(first: [number, number, number], second: [number, number, number], amount: number): [number, number, number] {
    return [0, 1, 2].map(i => first[i] + (second[i] - first[i]) * amount) as [number, number, number];
}

/** Tourne la teinte d'une couleur de `degrees` degrés, sans toucher à sa clarté ni à sa vivacité. */
function turnHue([r, g, b]: [number, number, number], degrees: number): [number, number, number] {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), lightness = (max + min) / 2, spread = max - min;
    if (!spread) return [r, g, b];
    const saturation = spread / (1 - Math.abs(2 * lightness - 1));
    const hue = ((max === r ? (g - b) / spread : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4) * 60 + degrees + 720) % 360;
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation, second = chroma * (1 - Math.abs(hue / 60 % 2 - 1)), base = lightness - chroma / 2;
    const [red, green, blue] = hue < 60 ? [chroma, second, 0] : hue < 120 ? [second, chroma, 0] : hue < 180 ? [0, chroma, second] : hue < 240 ? [0, second, chroma] : hue < 300 ? [second, 0, chroma] : [chroma, 0, second];
    return [red + base, green + base, blue + base];
}

/**
 * Les six couleurs d'un ruban, d'un bord à l'autre : profonde, vive, lumière,
 * cœur clair, accent du n°1, puis la couleur vive tournée d'un cran (le reflet
 * qui donne l'air irisé). Dix-huit nombres de 0 à 1.
 */
export function wrappedRibbonColors(theme: WrappedThemeId | null | undefined): number[] {
    const palette = wrappedThemePalette(theme);
    const deep = channels(palette.deep), primary = channels(palette.primary), light = channels(palette.light), highlight = channels(palette.highlight);
    const vivid = blend(primary, light, 0.18);
    // La lumière garde un peu de couleur vive : à demi transparente, une teinte trop pâle virerait au gris.
    return [blend(deep, primary, 0.35), vivid, blend(light, vivid, 0.28), blend(light, [1, 1, 1], 0.4), highlight, turnHue(vivid, 55)].flat();
}

/** Taille du rendu : les rubans sont flous par nature, une image deux fois plus petite que l'écran suffit. */
export function wrappedRibbonSize(width: number, height: number): [number, number] {
    const scale = Math.min(0.5, 720 / Math.max(width, height, 1));
    return [Math.max(2, Math.round(width * scale)), Math.max(2, Math.round(height * scale))];
}

/** Un tap sur les rubans : une touche brève, sans glissé. */
export const WRAPPED_RIBBON_TAP_MS = 300;
export const WRAPPED_RIBBON_TAP_SLOP = 8;
/** Durée de vie d'une onde, en secondes, et nombre d'ondes à la fois. */
export const WRAPPED_RIBBON_RIPPLE_S = 1.6;
export const WRAPPED_RIBBON_RIPPLES = 4;

export type WrappedRibbonRipple = { x: number; y: number; age: number; amp: number };

export type WrappedRibbonTouch = {
    /** Là où le doigt agit ; garde sa place après le relâchement, le temps que les rubans reviennent. */
    x: number;
    y: number;
    /** Les rubans tirés par le doigt, comme une gelée : déplacement et vitesse du ressort. */
    dragX: number;
    dragY: number;
    dragVX: number;
    dragVY: number;
    /** Tourbillon de l'appui long, en radians, et sa vitesse. */
    twist: number;
    twistV: number;
    /** Cible du tourbillon : monte tant qu'on appuie. */
    wind: number;
    /** Les rubans se montrent sous le doigt, même au milieu de l'écran : de 0 à 1. */
    reveal: number;
    ripples: WrappedRibbonRipple[];
};

export type WrappedRibbonInput = {
    x: number;
    y: number;
    /** Vitesse du doigt, en hauteurs d'écran par seconde. */
    vx: number;
    vy: number;
    /** Doigt posé ou souris au-dessus de la scène. */
    inside: boolean;
    pressed: boolean;
    /** Appui long en cours. */
    held: boolean;
};

export function createWrappedRibbonTouch(): WrappedRibbonTouch {
    return { x: 0, y: 0, dragX: 0, dragY: 0, dragVX: 0, dragVY: 0, twist: 0, twistV: 0, wind: 0, reveal: 0, ripples: [] };
}

/** Suivi sans rebond : `current` rejoint `target`, d'autant plus vite que `rate` est grand. */
export function wrappedFollow(current: number, target: number, rate: number, dt: number): number {
    return current + (target - current) * (1 - Math.exp(-dt * rate));
}

const MAX_DRAG = 0.16;
const MAX_TWIST = 2.8;

/** Avance le toucher de `dt` secondes. Modifie `touch`. */
export function stepWrappedRibbonTouch(touch: WrappedRibbonTouch, input: WrappedRibbonInput, dt: number): void {
    // Au-delà d'un trentième de seconde, les ressorts partiraient en vrille : on borne le pas.
    const step = Math.min(dt, 1 / 30);
    if (input.inside) {
        // Rallumé loin de sa dernière place, le toucher y saute au lieu de traverser l'écran.
        const far = touch.reveal < 0.02 && Math.abs(touch.twist) < 0.02;
        touch.x = far ? input.x : wrappedFollow(touch.x, input.x, 30, step);
        touch.y = far ? input.y : wrappedFollow(touch.y, input.y, 30, step);
    }
    // La gelée : le doigt qui bouge tire les rubans, plus fort s'il appuie ; lâchés, ils reviennent en rebondissant.
    const pull = !input.inside ? 0 : input.pressed ? 0.09 : 0.045;
    let targetX = input.vx * pull, targetY = input.vy * pull;
    const length = Math.hypot(targetX, targetY);
    if (length > MAX_DRAG) { targetX *= MAX_DRAG / length; targetY *= MAX_DRAG / length; }
    touch.dragVX += (-90 * (touch.dragX - targetX) - 9 * touch.dragVX) * step;
    touch.dragVY += (-90 * (touch.dragY - targetY) - 9 * touch.dragVY) * step;
    touch.dragX += touch.dragVX * step;
    touch.dragY += touch.dragVY * step;
    // Le tourbillon : il s'enroule tant qu'on appuie, puis se défait en oscillant.
    touch.wind = input.held ? Math.min(MAX_TWIST, touch.wind + step * 2.4) : 0;
    touch.twistV += (-40 * (touch.twist - touch.wind) - 5 * touch.twistV) * step;
    touch.twist += touch.twistV * step;
    const reveal = !input.inside ? 0 : input.pressed ? 1 : 0.55;
    touch.reveal = wrappedFollow(touch.reveal, reveal, reveal > touch.reveal ? 9 : 2.2, step);
    if (touch.ripples.length) {
        for (const ripple of touch.ripples) ripple.age += dt;
        touch.ripples = touch.ripples.filter(ripple => ripple.age < WRAPPED_RIBBON_RIPPLE_S);
    }
}

/** Une onde part de (x, y) : la plus ancienne laisse sa place s'il y en a déjà quatre. */
export function addWrappedRibbonRipple(touch: WrappedRibbonTouch, x: number, y: number, amp = 1): void {
    touch.ripples.push({ x, y, age: 0, amp });
    if (touch.ripples.length > WRAPPED_RIBBON_RIPPLES) touch.ripples.shift();
}

/** Angles du téléphone (degrés) vers une inclinaison de -1 à 1 ; tenu à 45°, il est « à plat ». */
export function wrappedTilt(beta: number | null, gamma: number | null): { x: number; y: number } {
    if (beta === null || gamma === null) return { x: 0, y: 0 };
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    return { x: clamp(gamma / 30), y: clamp((beta - 45) / 30) };
}
