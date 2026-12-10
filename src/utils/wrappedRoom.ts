/**
 * Salle 3D du Wrapped : un panorama rendu dans Blender (brand/wrapped-rooms),
 * où le n°1 du membre passe à l'écran et ses n°2 à n°5 sont au mur.
 *
 * Le panorama est cylindrique : regarder autour revient à faire glisser
 * l'image. Les cadres sont rendus en blanc lumineux ; le site y pose les vraies
 * images par une homographie (CSS matrix3d) puis les multiplie par le rendu,
 * pour qu'elles prennent la lumière de la salle.
 */
import type { WrappedThemeId } from '../types/wrapped';

export type WrappedRoomId = 'cinema' | 'basement' | 'garage' | 'bedroom' | 'spaceship' | 'tokyo' | 'livingroom' | 'latenight';
export type WrappedRoomPoint = readonly [number, number];
/** Coins haut-gauche, haut-droit, bas-droit, bas-gauche, en pixels du panorama. */
export type WrappedRoomQuad = readonly [WrappedRoomPoint, WrappedRoomPoint, WrappedRoomPoint, WrappedRoomPoint];

/** Fichier écrit par brand/wrapped-rooms/encode.py à côté du panorama. */
export interface WrappedRoomMeta {
    room: string;
    theme: string;
    /** Largeur et hauteur du panorama en pleine taille. */
    size: readonly [number, number];
    /** Largeur de la petite version (1200 px de haut). */
    smallWidth?: number;
    frames: Record<string, WrappedRoomQuad>;
    /** Écart en pixels entre un bord horizontal courbé et la droite entre ses coins. */
    bulge?: Record<string, number>;
    /** Rapport largeur / hauteur réel de chaque cadre dans la salle. */
    aspect?: Record<string, number>;
    /** Vignette minuscule à montrer pendant le chargement. */
    placeholder?: string;
}

export const WRAPPED_ROOM_BY_THEME: Readonly<Record<WrappedThemeId, WrappedRoomId>> = {
    electric: 'cinema', thrill: 'basement', rush: 'garage', heart: 'bedroom',
    cosmos: 'spaceship', neon: 'tokyo', sun: 'livingroom', night: 'latenight',
};

/** Le n°1 à l'écran, les n°2 à n°5 aux murs. */
export const WRAPPED_ROOM_SLOTS = ['screen', 'poster2', 'poster3', 'poster4', 'poster5'] as const;
export type WrappedRoomSlot = (typeof WRAPPED_ROOM_SLOTS)[number];
/** Ordre des cadres de gauche à droite, vérifié par encode.py. */
export const WRAPPED_ROOM_LEFT_TO_RIGHT: readonly WrappedRoomSlot[] = ['poster2', 'poster3', 'screen', 'poster4', 'poster5'];

export const wrappedRoomSlot = (rank: number): WrappedRoomSlot => (rank <= 1 ? 'screen' : `poster${Math.min(5, rank)}`) as WrappedRoomSlot;
export const wrappedRoomRank = (slot: WrappedRoomSlot): number => (slot === 'screen' ? 1 : Number(slot.slice(6)));

/**
 * Coefficients CSS `matrix3d` (par colonnes) qui posent un élément de
 * `width` × `height`, origine en haut à gauche, sur le quadrilatère.
 * Homographie carré → quadrilatère de Heckbert, mise à l'échelle de l'élément.
 */
export function wrappedRoomMatrix(width: number, height: number, quad: WrappedRoomQuad): number[] {
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
    const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
    const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    let g = 0, h = 0;
    if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
        const det = dx1 * dy2 - dx2 * dy1;
        g = (dx3 * dy2 - dx2 * dy3) / det;
        h = (dx1 * dy3 - dx3 * dy1) / det;
    }
    const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3;
    const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
    return [a / width, d / width, 0, g / width, b / height, e / height, 0, h / height, 0, 0, 1, 0, x0, y0, 0, 1];
}

export const wrappedRoomMatrixCss = (width: number, height: number, quad: WrappedRoomQuad): string =>
    `matrix3d(${wrappedRoomMatrix(width, height, quad).map(value => Number(value.toFixed(12))).join(',')})`;

/** Point (x, y) de l'élément une fois posé : sert aux tests et à vérifier la matrice. */
export function applyWrappedRoomMatrix(matrix: number[], x: number, y: number): WrappedRoomPoint {
    const w = matrix[3] * x + matrix[7] * y + matrix[15];
    return [(matrix[0] * x + matrix[4] * y + matrix[12]) / w, (matrix[1] * x + matrix[5] * y + matrix[13]) / w];
}

/** Agrandit un cadre : `dx` à gauche et à droite, `dy` en haut et en bas (bords courbés du panorama). */
export function growWrappedRoomQuad(quad: WrappedRoomQuad, dx: number, dy: number): WrappedRoomQuad {
    const [tl, tr, br, bl] = quad;
    return [[tl[0] - dx, tl[1] - dy], [tr[0] + dx, tr[1] - dy], [br[0] + dx, br[1] + dy], [bl[0] - dx, bl[1] + dy]];
}

export type WrappedRoomTriangle = readonly [WrappedRoomPoint, WrappedRoomPoint, WrappedRoomPoint];
/** Coefficients (a, b, c, d, e, f) d'un `setTransform` du Canvas 2D. */
export type WrappedRoomAffine = readonly [number, number, number, number, number, number];

/** Transformation affine qui envoie le triangle `from` exactement sur `to` ; null si `from` est plat. */
export function wrappedTriangleTransform(from: WrappedRoomTriangle, to: WrappedRoomTriangle): WrappedRoomAffine | null {
    const [[x0, y0], [x1, y1], [x2, y2]] = from;
    const [[u0, v0], [u1, v1], [u2, v2]] = to;
    const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(det) < 1e-12) return null;
    const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / det;
    const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / det;
    const c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / det;
    const d = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / det;
    return [a, b, c, d, u0 - a * x0 - c * y0, v0 - b * x0 - d * y0];
}

/**
 * Le Canvas 2D n'a pas de matrix3d : une image `width` × `height` posée sur
 * `quad` est découpée en `steps` × `steps` cases de deux triangles, chacun
 * assez petit pour qu'une transformation affine suive la perspective.
 */
export function wrappedRoomMesh(width: number, height: number, quad: WrappedRoomQuad, steps = 8): { from: WrappedRoomTriangle; to: WrappedRoomTriangle }[] {
    const matrix = wrappedRoomMatrix(width, height, quad);
    const count = Math.max(1, Math.round(steps));
    const grid = Array.from({ length: count + 1 }, (_, row) => Array.from({ length: count + 1 }, (_, column) => {
        const x = width * column / count, y = height * row / count;
        return { source: [x, y] as WrappedRoomPoint, target: applyWrappedRoomMatrix(matrix, x, y) };
    }));
    const triangles: { from: WrappedRoomTriangle; to: WrappedRoomTriangle }[] = [];
    for (let row = 0; row < count; row++) {
        for (let column = 0; column < count; column++) {
            const a = grid[row][column], b = grid[row][column + 1], c = grid[row + 1][column + 1], d = grid[row + 1][column];
            triangles.push({ from: [a.source, b.source, c.source], to: [a.target, b.target, c.target] });
            triangles.push({ from: [a.source, c.source, d.source], to: [a.target, c.target, d.target] });
        }
    }
    return triangles;
}

export function wrappedRoomBox(quad: WrappedRoomQuad) {
    const xs = quad.map(point => point[0]), ys = quad.map(point => point[1]);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    return { left, right, top, bottom, width: right - left, height: bottom - top, x: (left + right) / 2, y: (top + bottom) / 2 };
}

/**
 * Cadrage du panorama pour une image fixe de `width` px de large (image « Ta
 * salle ») : tous les cadres et leurs plaques en entier, avec une marge, et
 * autant de hauteur de salle que `maxHeight` le permet, centrée sur les cadres.
 */
export function wrappedRoomCrop(meta: WrappedRoomMeta, width: number, maxHeight: number) {
    // Sans cadre connu, tout le panorama.
    const boxes = Object.values(meta.frames).map(wrappedRoomBox);
    if (!boxes.length) boxes.push(wrappedRoomBox([[0, 0], [meta.size[0], 0], [meta.size[0], meta.size[1]], [0, meta.size[1]]]));
    const left = Math.min(...boxes.map(box => box.left)), right = Math.max(...boxes.map(box => box.right));
    const top = Math.min(...boxes.map(box => box.top)), bottom = Math.max(...boxes.map(box => box.bottom));
    const margin = (right - left) * 0.04;
    const x = Math.max(0, left - margin);
    const sourceWidth = Math.min(meta.size[0], right + margin) - x;
    const scale = width / sourceWidth;
    const height = Math.min(maxHeight, meta.size[1] * scale);
    const sourceHeight = height / scale;
    const y = clamp((top + bottom) / 2 - sourceHeight / 2, 0, meta.size[1] - sourceHeight);
    return { x, y, width: sourceWidth, height: sourceHeight, scale, outputHeight: height };
}

/** Centre de la vue en pixels du panorama, et grossissement au-delà du panorama plein cadre. */
export interface WrappedRoomCamera { x: number; y: number; zoom: number }
export interface WrappedRoomView { width: number; height: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Échelle où le panorama couvre toute la fenêtre. */
export const wrappedRoomBaseScale = (view: WrappedRoomView, size: readonly [number, number]) =>
    Math.max(view.width / size[0], view.height / size[1]);

/** Limites du centre de la vue : jamais de bord du panorama dans la fenêtre. */
export function wrappedRoomBounds(view: WrappedRoomView, size: readonly [number, number], zoom: number) {
    const scale = wrappedRoomBaseScale(view, size) * Math.max(1, zoom);
    const halfWidth = Math.min(size[0] / 2, view.width / scale / 2);
    const halfHeight = Math.min(size[1] / 2, view.height / scale / 2);
    return { minX: halfWidth, maxX: size[0] - halfWidth, minY: halfHeight, maxY: size[1] - halfHeight };
}

export function clampWrappedRoomCamera(camera: WrappedRoomCamera, view: WrappedRoomView, size: readonly [number, number]): WrappedRoomCamera {
    const zoom = Math.max(1, camera.zoom);
    const bounds = wrappedRoomBounds(view, size, zoom);
    return { x: clamp(camera.x, bounds.minX, bounds.maxX), y: clamp(camera.y, bounds.minY, bounds.maxY), zoom };
}

/** Transformation du panorama (origine en haut à gauche) pour une caméra. */
export function wrappedRoomTransform(camera: WrappedRoomCamera, view: WrappedRoomView, size: readonly [number, number]): string {
    const scale = wrappedRoomBaseScale(view, size) * camera.zoom;
    const round = (value: number) => Math.round(value * 100) / 100;
    return `translate(${round(view.width / 2 - camera.x * scale)}px, ${round(view.height / 2 - camera.y * scale)}px) scale(${Number(scale.toFixed(5))})`;
}

/** Cadrage d'un cadre : l'écran presque en entier, une affiche (et sa plaque) bien visible. */
export function wrappedRoomShot(meta: WrappedRoomMeta, slot: WrappedRoomSlot, view: WrappedRoomView): WrappedRoomCamera {
    const box = wrappedRoomBox(meta.frames[slot]);
    const base = wrappedRoomBaseScale(view, meta.size);
    if (slot === 'screen') {
        const wanted = Math.min(view.width * 0.9 / box.width, view.height * 0.5 / box.height);
        return clampWrappedRoomCamera({ x: box.x, y: box.y, zoom: clamp(wanted / base, 1, 1.35) }, view, meta.size);
    }
    const plate = meta.frames[`plate${wrappedRoomRank(slot)}`];
    const bottom = plate ? Math.max(box.bottom, wrappedRoomBox(plate).bottom) : box.bottom;
    const wanted = view.height * 0.42 / (bottom - box.top);
    return clampWrappedRoomCamera({ x: box.x, y: (box.top + bottom) / 2, zoom: clamp(wanted / base, 1, 2) }, view, meta.size);
}

/** Plan d'ouverture : la salle entière, centrée sur l'écran. */
export const wrappedRoomEstablishing = (meta: WrappedRoomMeta, view: WrappedRoomView): WrappedRoomCamera =>
    clampWrappedRoomCamera({ x: wrappedRoomBox(meta.frames.screen).x, y: meta.size[1] / 2, zoom: 1 }, view, meta.size);

/**
 * Visite automatique, en millisecondes depuis l'arrivée dans la salle :
 * lente avancée vers l'écran, puis les affiches n°2 à n°5, puis retour à l'écran.
 */
export const WRAPPED_ROOM_TOUR: readonly { slot: WrappedRoomSlot; at: number; duration: number }[] = [
    { slot: 'screen', at: 0, duration: 2600 },
    { slot: 'poster2', at: 3000, duration: 1100 },
    { slot: 'poster3', at: 5400, duration: 900 },
    { slot: 'poster4', at: 7600, duration: 1200 },
    { slot: 'poster5', at: 10100, duration: 900 },
    { slot: 'screen', at: 12300, duration: 1200 },
];
/** Durée de la scène dans le récit : la visite, un temps sur l'écran, et le fondu d'entrée. */
export const WRAPPED_ROOM_SCENE_MS = 14500;

// Proche de cubic-bezier(0.65, 0, 0.35, 1) : un mouvement de caméra posé.
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

/** Entre deux plans ; un long panoramique recule un peu au milieu, comme un cadreur. */
export function mixWrappedRoomCamera(from: WrappedRoomCamera, to: WrappedRoomCamera, progress: number, panoramaWidth: number): WrappedRoomCamera {
    const p = easeInOut(clamp(progress, 0, 1));
    const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * p);
    const pullBack = Math.min(0.2, Math.abs(to.x - from.x) / panoramaWidth * 0.6) * Math.sin(Math.PI * p);
    return { x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p, zoom: Math.max(1, zoom * (1 - pullBack)) };
}

/**
 * Caméra et cadre regardé à l'instant `time` de la visite. `instant` (mouvement
 * réduit) passe d'un plan à l'autre sans trajet, en partant de l'écran.
 */
export function wrappedRoomTourAt(meta: WrappedRoomMeta, view: WrappedRoomView, time: number, instant = false): { camera: WrappedRoomCamera; slot: WrappedRoomSlot; done: boolean } {
    let from = instant ? wrappedRoomShot(meta, 'screen', view) : wrappedRoomEstablishing(meta, view);
    let slot: WrappedRoomSlot = 'screen';
    for (const step of WRAPPED_ROOM_TOUR) {
        if (time < step.at) return { camera: from, slot, done: false };
        const to = wrappedRoomShot(meta, step.slot, view);
        if (!instant && time < step.at + step.duration) {
            const camera = mixWrappedRoomCamera(from, to, (time - step.at) / step.duration, meta.size[0]);
            return { camera: clampWrappedRoomCamera(camera, view, meta.size), slot: step.slot, done: false };
        }
        from = to;
        slot = step.slot;
    }
    return { camera: from, slot, done: true };
}

/** Cadre le plus proche du centre de la vue. */
export function nearestWrappedRoomSlot(meta: WrappedRoomMeta, x: number): WrappedRoomSlot {
    let best: WrappedRoomSlot = 'screen';
    for (const slot of WRAPPED_ROOM_SLOTS) {
        if (Math.abs(wrappedRoomBox(meta.frames[slot]).x - x) < Math.abs(wrappedRoomBox(meta.frames[best]).x - x)) best = slot;
    }
    return best;
}

/** Cadre voisin à gauche (-1) ou à droite (1), sans dépasser les bords. */
export function neighbourWrappedRoomSlot(slot: WrappedRoomSlot, direction: -1 | 1): WrappedRoomSlot {
    const index = WRAPPED_ROOM_LEFT_TO_RIGHT.indexOf(slot);
    return WRAPPED_ROOM_LEFT_TO_RIGHT[clamp(index + direction, 0, WRAPPED_ROOM_LEFT_TO_RIGHT.length - 1)];
}

/** La petite version (1200 px de haut) suffit-elle à cet écran, zoom des affiches compris ? */
export function wrappedRoomNeedsFullSize(meta: WrappedRoomMeta, viewHeight: number, pixelRatio: number): boolean {
    if (!meta.smallWidth) return true;
    const smallHeight = meta.size[1] * meta.smallWidth / meta.size[0];
    return viewHeight * Math.max(1, pixelRatio) * 1.3 > smallHeight * 1.05;
}
