/**
 * Film de fin du Wrapped, « la bande-annonce de ton année » : outils communs
 * des plans (temps, courbes, calques, pose en perspective). Tout se dessine
 * dans un espace de 1080 × 1920 ; celui qui joue le film le met à l'échelle de
 * sa toile.
 */
import { drawRoundedRectPath } from '@/utils/wrappedCanvasLayout';
import { wrappedRoomMesh, wrappedTriangleTransform, type WrappedRoomQuad } from '@/utils/wrappedRoom';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedThemeId } from '@/types/wrapped';
import type { WrappedPalette } from '@/utils/wrappedTheme';
import type { TFunction } from 'i18next';

export const W = 1080, H = 1920;
/** Cadence à laquelle le film est écrit : les palettes du compteur tournent à ce rythme. */
export const FPS = 60;
/** Le film est écrit à 120 battements par minute : un temps dure une demi-seconde, une mesure deux secondes. */
export const BEAT = 0.5;

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Avancement de 0 à 1 entre deux instants. */
export const span = (t: number, from: number, to: number) => clamp((t - from) / (to - from));
/** Un coup : 1 à l'instant `at`, puis il retombe. */
export const pulse = (t: number, at: number, decay = 8) => (t < at ? 0 : Math.exp(-(t - at) * decay));

/** Courbe de Bézier cubique, comme `cubic-bezier()` en CSS. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (u: number) => ((ax * u + bx) * u + cx) * u, sy = (u: number) => ((ay * u + by) * u + cy) * u;
    return (x: number) => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let u = x;
        for (let step = 0; step < 8; step += 1) {
            const slope = (3 * ax * u + 2 * bx) * u + cx;
            if (Math.abs(slope) < 1e-6) break;
            u -= (sx(u) - x) / slope;
        }
        return sy(clamp(u));
    };
}

export const ease = {
    out: bezier(0.16, 1, 0.3, 1),
    inOut: bezier(0.87, 0, 0.13, 1),
    cam: bezier(0.48, 0.1, 0, 0.9),
    exit: bezier(0.55, 0.055, 0.675, 0.19),
    soft: bezier(0.4, 0, 0.2, 1),
    back: bezier(0.34, 1.56, 0.64, 1),
};

/** Suite de nombres au hasard, toujours la même pour une même graine. */
export function random(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

/** Bruit doux entre −1 et 1 : le tremblement de la caméra. */
export function wobble(t: number, seed: number): number {
    const at = (index: number) => random(seed * 7919 + index)() * 2 - 1;
    const base = Math.floor(t), part = t - base, smooth = part * part * (3 - 2 * part);
    return lerp(at(base), at(base + 1), smooth);
}

export type Sheet = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
/** Une toile de travail. `read` : on en relira les pixels, le navigateur la garde alors hors de la carte graphique. */
export function sheet(width: number, height: number, read = false): Sheet {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    return { canvas, ctx: canvas.getContext('2d', read ? { willReadFrequently: true } : undefined)! };
}

/** Une image prête à dessiner : décodée pour de bon (`ImageBitmap`), ou celle de la page si le navigateur ne sait pas. */
export type Decoded = ImageBitmap | HTMLImageElement;
type Picture = HTMLImageElement | HTMLCanvasElement;
/** Largeur et hauteur d'une image ou d'une toile, en pixels. */
export const pictureSize = (picture: Picture | ImageBitmap): [number, number] => ('naturalWidth' in picture
    ? [picture.naturalWidth || picture.width, picture.naturalHeight || picture.height] : [picture.width, picture.height]);

/** Une image déjà mise en perspective : son calque, et où le poser. */
export interface Warped { canvas: HTMLCanvasElement; left: number; top: number }

/**
 * Met `picture` en perspective sur `quad`, dans un calque à part (même découpe
 * en triangles que `wrappedPageCardPlaces.ts`). Les triangles s'additionnent :
 * leurs bords adoucis se complètent, sans couture. Celui qui reçoit le calque
 * le rend avec `release`.
 */
export function warpSheet(picture: Picture, quad: WrappedRoomQuad, steps = 3): Warped | null {
    const [sourceWidth, sourceHeight] = pictureSize(picture);
    if (!sourceWidth || !sourceHeight) return null;
    const xs = quad.map(point => point[0]), ys = quad.map(point => point[1]);
    const left = Math.floor(Math.min(...xs)) - 1, top = Math.floor(Math.min(...ys)) - 1;
    const width = Math.ceil(Math.max(...xs)) + 1 - left, height = Math.ceil(Math.max(...ys)) + 1 - top;
    if (!(width > 0) || !(height > 0) || width > 6000 || height > 6000) return null;
    const layer = sheet(width, height);
    const pen = layer.ctx;
    pen.imageSmoothingEnabled = true;
    pen.imageSmoothingQuality = 'medium';
    pen.globalCompositeOperation = 'lighter';
    const local: WrappedRoomQuad = [[quad[0][0] - left, quad[0][1] - top], [quad[1][0] - left, quad[1][1] - top], [quad[2][0] - left, quad[2][1] - top], [quad[3][0] - left, quad[3][1] - top]];
    for (const { from, to } of wrappedRoomMesh(sourceWidth, sourceHeight, local, steps)) {
        const transform = wrappedTriangleTransform(from, to);
        if (!transform) continue;
        pen.save();
        pen.beginPath();
        pen.moveTo(to[0][0], to[0][1]);
        pen.lineTo(to[1][0], to[1][1]);
        pen.lineTo(to[2][0], to[2][1]);
        pen.closePath();
        pen.clip();
        pen.setTransform(transform[0], transform[1], transform[2], transform[3], transform[4], transform[5]);
        pen.drawImage(picture, 0, 0, sourceWidth, sourceHeight);
        pen.restore();
    }
    return { canvas: layer.canvas, left, top };
}

/** Pose `picture` en perspective sur `quad`. */
export function warp(ctx: CanvasRenderingContext2D, picture: Picture, quad: WrappedRoomQuad, options: { steps?: number; blend?: GlobalCompositeOperation; alpha?: number } = {}) {
    const warped = warpSheet(picture, quad, options.steps ?? 3);
    if (!warped) return;
    ctx.save();
    ctx.globalCompositeOperation = options.blend ?? 'source-over';
    ctx.globalAlpha = (options.alpha ?? 1) * ctx.globalAlpha;
    ctx.drawImage(warped.canvas, warped.left, warped.top);
    ctx.restore();
    release(warped.canvas);
}

/**
 * Repose une image déjà mise en perspective sur `from` à la place `to` : une
 * autre pose du même objet, toute proche (le flou de mouvement en empile
 * plusieurs). Un simple déplacement du calque, sans rien redessiner : trois
 * coins tombent juste, le quatrième à un cheveu près.
 */
export function repose(ctx: CanvasRenderingContext2D, warped: Warped, from: WrappedRoomQuad, to: WrappedRoomQuad, alpha = 1) {
    const move = from === to ? null : wrappedTriangleTransform([from[0], from[1], from[3]], [to[0], to[1], to[3]]);
    ctx.save();
    ctx.globalAlpha = alpha * ctx.globalAlpha;
    if (move) ctx.transform(move[0], move[1], move[2], move[3], move[4], move[5]);
    ctx.drawImage(warped.canvas, warped.left, warped.top);
    ctx.restore();
}

/** La caméra en deux dimensions : grossit autour du point (x, y), puis décale et penche. */
export function view(ctx: CanvasRenderingContext2D, scale: number, x: number, y: number, shiftX = 0, shiftY = 0, tilt = 0) {
    ctx.translate(x + shiftX, y + shiftY);
    if (tilt) ctx.rotate(tilt);
    ctx.scale(scale, scale);
    ctx.translate(-x, -y);
}

export { drawRoundedRectPath };

/** Un halo de lumière, ajouté à l'image : du centre vers le bord. */
export function halo(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, rgb: string, alpha: number, blend: GlobalCompositeOperation = 'lighter') {
    if (!(radius > 0) || !(alpha > 0)) return;
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, `rgba(${rgb},${alpha})`);
    light.addColorStop(0.4, `rgba(${rgb},${alpha * 0.32})`);
    light.addColorStop(1, `rgba(${rgb},0)`);
    ctx.save();
    ctx.globalCompositeOperation = blend;
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
}

/** Le chemin d'un quadrilatère (haut-gauche, haut-droit, bas-droit, bas-gauche). */
export function quadPath(ctx: CanvasRenderingContext2D, quad: WrappedRoomQuad) {
    ctx.beginPath();
    quad.forEach(([x, y], corner) => (corner ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
}

/**
 * Un texte dont tous les chiffres ont la même largeur : un compteur qui tourne
 * ne tremble pas. Renvoie la largeur écrite.
 */
export function tabular(ctx: CanvasRenderingContext2D, text: string, x: number, baseline: number, font: string, color: string, align: 'left' | 'right' | 'center' = 'left', tracking = 0): number {
    ctx.save();
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    const cell = Math.max(...Array.from('0123456789').map(digit => ctx.measureText(digit).width));
    const letters = Array.from(text);
    const widths = letters.map(letter => (/\d/.test(letter) ? cell : ctx.measureText(letter).width) + tracking);
    const total = widths.reduce((sum, width) => sum + width, 0) - tracking;
    let left = align === 'left' ? x : align === 'right' ? x - total : x - total / 2;
    letters.forEach((letter, index) => {
        ctx.fillText(letter, left + (widths[index] - tracking) / 2, baseline);
        left += widths[index];
    });
    ctx.restore();
    return total;
}

/** Les mois en abrégé, en capitales, sans point : JANV, FÉVR, MARS… */
export function monthLabels(language: string): string[] {
    const format = new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' });
    return Array.from({ length: 12 }, (_, month) => format.format(new Date(Date.UTC(2026, month, 1))).replace(/\./g, '').toLocaleUpperCase(language));
}

/** Ce que tous les plans reçoivent. */
export interface Env {
    tone: WrappedPalette;
    theme: WrappedThemeId;
    language: string;
    t: TFunction;
    data: WrappedData;
    /** Pseudo du profil (`null` : aucun), adresse du site. */
    name: string | null;
    domain: string;
    load: (src: string | null | undefined) => Promise<HTMLImageElement | null>;
    /**
     * Une image du site décodée pour de bon, hors du fil de la page, réduite à
     * `size` si on le donne. `null` quand le navigateur ne sait pas faire :
     * on se rabat alors sur `load`. À rendre avec `release`.
     */
    bitmap: (src: string | null | undefined, size?: { width: number; height: number }) => Promise<ImageBitmap | null>;
    /**
     * Secondes de film entre deux images dessinées : la pose du flou de
     * mouvement. Celui qui joue le film la tient à jour (1/60 à vitesse normale).
     */
    step: number;
    /**
     * Pixels de la toile pour un pixel de l'espace du film : 1 pour une toile de
     * 1080 de large, 2/3 pour 720. Les plans préparent leurs calques à cette
     * finesse : garder plus fin que ce qui s'affiche ne ferait que remplir la mémoire.
     */
    density: number;
    /** Annule la préparation en cours. */
    signal?: AbortSignal;
}

/**
 * Rend la main au navigateur entre deux gros morceaux d'une préparation : la
 * page affichée continue de bouger. Rejette si la préparation est annulée.
 */
export function breathe(env: Env): Promise<void> {
    return new Promise((resolve, reject) => {
        setTimeout(() => (env.signal?.aborted ? reject(new DOMException('Film abandonné', 'AbortError')) : resolve()), 0);
    });
}

/**
 * Un plan du film. `prepare` charge et dessine d'avance tout ce que le plan
 * montre ; `draw` peint l'instant `t` (secondes du film) ; `dispose` rend la
 * mémoire des toiles et des images.
 */
export interface Plan {
    name: string;
    from: number;
    to: number;
    prepare: (env: Env) => Promise<void>;
    draw: (ctx: CanvasRenderingContext2D, t: number, env: Env) => void;
    dispose: () => void;
}

/**
 * Mesure d'une ombre portée (son flou, son décalage). Une toile ne met pas ses
 * ombres à l'échelle de son dessin : elles se comptent en pixels de la toile.
 * Celles du film sont écrites pour une toile de 720 de large, la taille de la
 * maquette ; on les rapporte ici à la toile qui reçoit le dessin. `width` :
 * largeur de l'espace dans lequel on dessine.
 */
export const shade = (ctx: CanvasRenderingContext2D, value: number, width = W) => value * 1.5 * ctx.canvas.width / width;

/** Cette toile sait-elle flouter ce qu'on y dessine (`filter`) ? Safari ne le sait pas. */
export const canBlur = (ctx: CanvasRenderingContext2D): boolean => 'filter' in ctx;

/** Vide des toiles : leur mémoire revient tout de suite, sans attendre le ramasse-miettes. */
export function release(...items: (HTMLCanvasElement | Sheet | Decoded | null | undefined)[]) {
    for (const item of items) {
        if (!item) continue;
        if ('close' in item) { item.close(); continue; }
        // Une image de la page : le navigateur s'en occupe.
        if ('naturalWidth' in item) continue;
        const canvas = 'canvas' in item ? item.canvas : item;
        canvas.width = 0;
        canvas.height = 0;
    }
}

/** « r,g,b » d'une couleur écrite #rrggbb, pour un `rgba()`. */
export function rgbOf(hex: string): string {
    const value = parseInt(hex.replace('#', ''), 16);
    return `${(value >> 16) & 255},${(value >> 8) & 255},${value & 255}`;
}

/** Un voile de couleur sur toute l'image : un éclair, un fondu au noir. À poser hors de la caméra du plan. */
export function veil(ctx: CanvasRenderingContext2D, color: string, alpha: number, blend: GlobalCompositeOperation = 'source-over') {
    if (!(alpha > 0.003)) return;
    ctx.save();
    ctx.globalCompositeOperation = blend;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = color;
    ctx.fillRect(-W, -H, W * 3, H * 3);
    ctx.restore();
}

/** Les bords de l'image s'assombrissent : le regard reste au milieu. */
export function vignette(ctx: CanvasRenderingContext2D, ink: string, strength = 0.6) {
    const rgb = rgbOf(ink);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(W * 1.2, H);
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, `rgba(${rgb},0)`);
    shade.addColorStop(0.58, `rgba(${rgb},0)`);
    shade.addColorStop(1, `rgba(${rgb},${strength})`);
    ctx.fillStyle = shade;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
}

/**
 * Un texte qui claque : à l'instant `at` il est là, net, un peu trop gros, et se
 * pose en quelques images autour du point (x, y). `paint` le dessine à sa place finale.
 */
export function slam(ctx: CanvasRenderingContext2D, t: number, at: number, x: number, y: number, paint: () => void, from = 1.13, time = 0.2) {
    if (t < at) return;
    const size = lerp(from, 1, ease.out(span(t, at, at + time)));
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.translate(-x, -y);
    ctx.globalAlpha *= clamp(0.4 + (t - at) / 0.03);
    paint();
    ctx.restore();
}

/** Passage doux de 0 à 1 entre deux bornes. */
export const smooth = (value: number, from: number, to: number) => {
    const part = clamp((value - from) / (to - from));
    return part * part * (3 - 2 * part);
};
