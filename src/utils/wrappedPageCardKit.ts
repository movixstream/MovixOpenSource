/**
 * Outils de dessin des images partagées depuis une page du Wrapped : texte
 * mesuré puis posé, halo, affiche, barres. Les dessins des pages s'en servent
 * tous (`wrappedPageCard.ts`, `wrappedPageCardScenes.ts`).
 */
import { WRAPPED_DISPLAY_FONT, WRAPPED_TEXT_FONT } from '@/utils/wrappedBrand';
import { drawCanvasImage, drawRoundedRectPath, wrapCanvasText } from '@/utils/wrappedCanvasLayout';
import type { WrappedPageBars } from '@/utils/wrappedPageShare';
import { WRAPPED_POSTER_RADIUS_RATIO } from '@/utils/wrappedPosterGeometry';
import { type WrappedPalette, wrappedRgb } from '@/utils/wrappedTheme';

export type Box = { x: number; y: number; width: number; height: number };
export type Font = { size: number; display?: boolean; weight?: number; tracking?: number };
/** Texte mesuré : `cap` est la hauteur des capitales, `pitch` l'écart entre deux lignes. */
export type Block = { lines: string[]; font: string; tracking: number; cap: number; pitch: number; height: number; width: number };
/** Un morceau de l'image, empilé avec les autres : sa hauteur, et son dessin à partir de `top`. */
export type Part = { height: number; draw: (top: number) => void };

export const rgba = (hex: string, value: number) => `rgba(${wrappedRgb(hex)},${value})`;
export const hasTracking = (ctx: CanvasRenderingContext2D) => 'letterSpacing' in ctx;

/** Mélange de deux couleurs #rrggbb : `share` de la première, le reste de la seconde. */
export function mix(first: string, second: string, share: number): string {
    const from = wrappedRgb(first).split(',').map(Number), to = wrappedRgb(second).split(',').map(Number);
    return `#${from.map((value, index) => Math.round(value * share + to[index] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
}

export function fontString({ size, display = false, weight = 800 }: Font): string {
    return display ? `400 ${size}px ${WRAPPED_DISPLAY_FONT}` : `${weight} ${size}px ${WRAPPED_TEXT_FONT}`;
}

export function setTracking(ctx: CanvasRenderingContext2D, value: number) {
    // Sans prise en charge, le texte reste simplement moins espacé.
    if (hasTracking(ctx)) ctx.letterSpacing = `${value}px`;
}

/**
 * Plus grande taille, de `font.size` à `min`, où chaque mot tient entier et le
 * texte en `maxLines` lignes. Au plancher, la dernière ligne est abrégée.
 */
export function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number, font: Font, min: number, leading: number): Block {
    const source = text.replace(/\s+/g, ' ').trim();
    const tracking = font.tracking ?? 0;
    ctx.save();
    setTracking(ctx, tracking);
    let size = Math.max(min, font.size);
    let lines: string[];
    for (;;) {
        ctx.font = fontString({ ...font, size });
        lines = wrapCanvasText(ctx, source, maxWidth);
        const whole = source.split(' ').every(word => ctx.measureText(word).width <= maxWidth);
        if ((whole && lines.length <= maxLines) || size <= min) break;
        size = Math.max(min, size - 2);
    }
    if (lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        let last = lines[maxLines - 1];
        while (last && ctx.measureText(`${last}…`).width > maxWidth) last = Array.from(last).slice(0, -1).join('').trimEnd();
        lines[maxLines - 1] = `${last}…`;
    }
    const ascent = ctx.measureText('H').actualBoundingBoxAscent;
    const cap = ascent > 0 ? ascent : size * 0.72;
    // L'espacement s'ajoute aussi après la dernière lettre : il ne compte pas dans la largeur visible.
    const trailing = hasTracking(ctx) ? tracking : 0;
    const width = Math.max(0, ...lines.map(line => ctx.measureText(line).width - trailing));
    const result = ctx.font;
    ctx.restore();
    const pitch = Math.round(size * leading);
    return { lines, font: result, tracking, cap, pitch, height: cap + (lines.length - 1) * pitch, width };
}

/** `top` : haut des capitales de la première ligne. */
export function paint(ctx: CanvasRenderingContext2D, block: Block, x: number, top: number, color: string | CanvasGradient, align: CanvasTextAlign) {
    ctx.save();
    ctx.font = block.font;
    setTracking(ctx, block.tracking);
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = color;
    const shift = hasTracking(ctx) ? (align === 'center' ? block.tracking / 2 : align === 'right' ? block.tracking : 0) : 0;
    block.lines.forEach((line, index) => ctx.fillText(line, x + shift, top + block.cap + index * block.pitch));
    ctx.restore();
}

export function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, strength: number) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, rgba(color, strength));
    gradient.addColorStop(0.45, rgba(color, strength * 0.4));
    gradient.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** Une affiche, ou sa place vide si l'image n'a pas pu être chargée. */
export function drawPoster(ctx: CanvasRenderingContext2D, tone: WrappedPalette, image: HTMLImageElement | null, box: Box) {
    const radius = box.width * WRAPPED_POSTER_RADIUS_RATIO;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = box.width * 0.14;
    ctx.shadowOffsetY = box.width * 0.05;
    drawRoundedRectPath(ctx, box.x, box.y, box.width, box.height, radius);
    ctx.fillStyle = tone.night;
    ctx.fill();
    ctx.restore();
    if (!image) return;
    ctx.save();
    drawRoundedRectPath(ctx, box.x, box.y, box.width, box.height, radius);
    ctx.clip();
    drawCanvasImage(ctx, image, box.x, box.y, box.width, box.height, 'cover');
    ctx.restore();
}

/** Des barres par mois ou par heure ; la plus haute, celle du record, est allumée. */
export function barsPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, visual: WrappedPageBars, left: number, column: number, height: number): Part {
    const count = visual.values.length, max = Math.max(1, ...visual.values);
    const step = column / count, bar = Math.min(step * 0.66, 64), labels = Math.round(Math.min(30, step * 0.7)), plot = height - labels * 2;
    return {
        height,
        draw(top) {
            visual.values.forEach((value, index) => {
                const x = left + step * index + (step - bar) / 2, size = Math.max(bar * 0.5, plot * value / max), peak = index === visual.peak;
                ctx.save();
                if (peak) {
                    ctx.shadowColor = rgba(tone.highlight, 0.8);
                    ctx.shadowBlur = bar * 0.9;
                }
                drawRoundedRectPath(ctx, x, top + plot - size, bar, size, Math.min(bar / 2, 14));
                ctx.fillStyle = peak ? tone.highlight : rgba(tone.light, 0.42);
                ctx.fill();
                ctx.restore();
                if (visual.labels[index]) {
                    const label = fit(ctx, visual.labels[index], step * 2, 1, { size: labels, weight: 700 }, 12, 1);
                    paint(ctx, label, x + bar / 2, top + height - label.cap, peak ? tone.highlight : rgba(tone.paper, 0.6), 'center');
                }
            });
        },
    };
}
