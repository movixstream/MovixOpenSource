/**
 * Dessins des deux pages rendues en 3D, pour l'image partagée : la façade du
 * cinéma (l'heure préférée) et la piste de la course. Chacun reprend le rendu
 * de la page, teinté à l'ambiance, et y pose ce que la page y pose : les
 * lettres de l'enseigne, les 24 ampoules et le ticket du jour record ; le
 * tableau du portique et les affiches debout sur leur couloir.
 */
import { drawCanvasImage, drawRoundedRectPath } from '@/utils/wrappedCanvasLayout';
import { WRAPPED_FACADE_TILE_GAP, wrappedFacadeQuadSize, wrappedFacadeSign, type WrappedFacadeLine, type WrappedFacadeMeta, type WrappedFacadeQuad } from '@/utils/wrappedFacade';
import { type Box, type Part, fit, fontString, mix, paint, rgba } from '@/utils/wrappedPageCardKit';
import type { WrappedPageFacade, WrappedPageRunner, WrappedPageTicket, WrappedPageTrack } from '@/utils/wrappedPageShare';
import { WRAPPED_POSTER_RADIUS_RATIO } from '@/utils/wrappedPosterGeometry';
import { wrappedRoomMesh, wrappedTriangleTransform, type WrappedRoomQuad } from '@/utils/wrappedRoom';
import type { WrappedPalette } from '@/utils/wrappedTheme';
import { wrappedTrackBannerQuad, wrappedTrackCamera, wrappedTrackGroundQuad, wrappedTrackPosterQuad, wrappedTrackProject, type WrappedTrackMeta } from '@/utils/wrappedTrack';

type Picture = HTMLImageElement | HTMLCanvasElement;
type Sheet = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
/** Où poser un rendu dans l'image : le pixel (u, v) du rendu se dessine en (x + u × scale, y + v × scale). */
export interface WrappedPlaceFrame { scale: number; x: number; y: number }

const TURN = Math.PI * 2;
const pictureSize = (picture: Picture): [number, number] => (picture instanceof HTMLImageElement
    ? [picture.naturalWidth || picture.width, picture.naturalHeight || picture.height]
    : [picture.width, picture.height]);

/** Un calque de travail ; `null` si le navigateur n'en donne plus. */
function sheet(width: number, height: number): Sheet | null {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    const ctx = canvas.getContext('2d');
    return ctx ? { canvas, ctx } : null;
}
/** Rend tout de suite la mémoire d'un calque. */
const release = (layer: Sheet) => { layer.canvas.width = 0; layer.canvas.height = 0; };

/**
 * Pose `picture` en perspective sur `quad` (pixels de l'image partagée). Le
 * Canvas 2D n'a pas de `matrix3d` : l'image est découpée en triangles
 * (`wrappedRoomMesh`), additionnés sur un calque. L'addition fait qu'à la
 * couture de deux triangles leurs bords lissés se complètent : ni fente, ni
 * filet, même pour une image à moitié transparente. Le calque se fond ensuite
 * d'un seul tenant dans l'image, avec le mélange demandé.
 */
function warp(ctx: CanvasRenderingContext2D, picture: Picture, quad: WrappedRoomQuad, options: { steps?: number; blend?: GlobalCompositeOperation; alpha?: number } = {}) {
    const [sourceWidth, sourceHeight] = pictureSize(picture);
    if (!sourceWidth || !sourceHeight) return;
    const xs = quad.map(point => point[0]), ys = quad.map(point => point[1]);
    const left = Math.floor(Math.min(...xs)) - 1, top = Math.floor(Math.min(...ys)) - 1;
    const layer = sheet(Math.ceil(Math.max(...xs)) + 1 - left, Math.ceil(Math.max(...ys)) + 1 - top);
    if (!layer) return;
    const pen = layer.ctx;
    pen.imageSmoothingEnabled = true;
    pen.imageSmoothingQuality = 'high';
    pen.globalCompositeOperation = 'lighter';
    const local: WrappedRoomQuad = [[quad[0][0] - left, quad[0][1] - top], [quad[1][0] - left, quad[1][1] - top], [quad[2][0] - left, quad[2][1] - top], [quad[3][0] - left, quad[3][1] - top]];
    for (const { from, to } of wrappedRoomMesh(sourceWidth, sourceHeight, local, options.steps ?? 3)) {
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
    ctx.save();
    ctx.globalCompositeOperation = options.blend ?? 'source-over';
    ctx.globalAlpha = options.alpha ?? 1;
    ctx.drawImage(layer.canvas, left, top);
    ctx.restore();
    release(layer);
}

/** Ligne de base d'un texte dont la boîte de ligne (hauteur = corps) est centrée sur `middle`, comme en CSS avec `line-height: 1`. */
function baseline(pen: CanvasRenderingContext2D, middle: number, body: number): number {
    const metrics = pen.measureText('H');
    const ascent = metrics.fontBoundingBoxAscent, descent = metrics.fontBoundingBoxDescent;
    if (ascent > 0 && descent >= 0) return middle + (ascent - descent) / 2;
    // Navigateur sans ces mesures : les capitales au milieu.
    return middle + (metrics.actualBoundingBoxAscent || body * 0.7) / 2;
}

const placed = (frame: WrappedPlaceFrame, quad: readonly (readonly [number, number])[]): WrappedRoomQuad => {
    const at = (point: readonly [number, number]): [number, number] => [frame.x + point[0] * frame.scale, frame.y + point[1] * frame.scale];
    return [at(quad[0]), at(quad[1]), at(quad[2]), at(quad[3])];
};

// ─── La façade du cinéma ─────────────────────────────────────────────────────

export interface WrappedFacadeImages {
    meta: WrappedFacadeMeta;
    /** La nuit, marquise éteinte ; puis les deux passes de lumière (hall et vitrines, marquise). */
    base: HTMLImageElement;
    glow: HTMLImageElement | null;
    lights: HTMLImageElement | null;
    /** Les affiches des deux vitrines. */
    posters: (HTMLImageElement | null)[];
}

/** Le verre allumé d'une plaque de lettre, quand la lumière de la marquise manque (`--facade-lamp`). */
const LAMP = '#f7e9d6';

/**
 * Cadre le rendu dans l'image : il la couvre, la marquise au milieu de la
 * largeur et le centre du caisson à la hauteur `center`, sans jamais découvrir
 * un bord.
 */
export function facadeFrame(meta: WrappedFacadeMeta, width: number, height: number, center: number): WrappedPlaceFrame {
    const [renderWidth, renderHeight] = meta.size;
    const scale = Math.max(width / renderWidth, height / renderHeight);
    const xs = [...meta.sign, ...meta.blade].map(point => point[0]);
    const signY = meta.sign.reduce((sum, point) => sum + point[1], 0) / 4;
    const hold = (value: number, low: number) => Math.min(0, Math.max(low, value));
    return {
        scale,
        x: hold(width / 2 - (Math.min(...xs) + Math.max(...xs)) / 2 * scale, width - renderWidth * scale),
        y: hold(center - signY * scale, height - renderHeight * scale),
    };
}

/** L'enseigne à plat, à `density` pixels par pixel du rendu : des lettres noires, comme sur le caisson allumé. */
function signSheet(tone: WrappedPalette, meta: WrappedFacadeMeta, texts: readonly [string, string], language: string, density: number, lit: boolean): Sheet | null {
    const flat = wrappedFacadeQuadSize(meta.sign);
    const width = flat.width * density, height = flat.height * density;
    const layer = sheet(width, height);
    if (!layer) return null;
    const pen = layer.ctx;
    const sign = wrappedFacadeSign(texts[0], texts[1], meta.signAspect, language);
    if (!sign.main) return layer;
    pen.textAlign = 'center';
    pen.textBaseline = 'alphabetic';
    const line = (entry: WrappedFacadeLine, left: number, top: number) => {
        const plate = entry.height * height, body = plate * entry.font;
        pen.font = fontString({ size: body, display: true });
        const base = baseline(pen, top + plate / 2, body);
        let x = left;
        for (const tile of entry.tiles) {
            const tileWidth = tile.width * body;
            if (!tile.space) {
                // Marquise restée éteinte : chaque lettre garde son petit caisson allumé, le titre se lit.
                if (!lit) {
                    drawRoundedRectPath(pen, x, top, tileWidth, plate, body * 0.045);
                    pen.fillStyle = LAMP;
                    pen.fill();
                }
                pen.fillStyle = tone.ink;
                pen.fillText(tile.char, x + tileWidth / 2, base);
            }
            x += tileWidth + WRAPPED_FACADE_TILE_GAP * body;
        }
    };
    const main = sign.main, mainWidth = main.width * height, mainHeight = main.height * height;
    if (sign.layout === 'row') {
        // Les petits mots empilés à gauche, calés contre le titre, qui prend la hauteur du caisson.
        const sideWidth = Math.max(0, ...sign.side.map(entry => entry.width * height));
        const sideHeight = sign.side.reduce((sum, entry) => sum + entry.height * height, 0) + Math.max(0, sign.side.length - 1) * sign.gap * height;
        const left = (width - (sideWidth + sign.gutter * height + mainWidth)) / 2;
        let top = (height - sideHeight) / 2;
        for (const entry of sign.side) {
            line(entry, left + sideWidth - entry.width * height, top);
            top += (entry.height + sign.gap) * height;
        }
        line(main, left + sideWidth + sign.gutter * height, (height - mainHeight) / 2);
    } else {
        // La petite ligne au-dessus du titre.
        const lines = [...sign.side, main];
        let top = (height - lines.reduce((sum, entry) => sum + entry.height * height, 0) - (lines.length - 1) * sign.gap * height) / 2;
        for (const entry of lines) {
            line(entry, (width - entry.width * height) / 2, top);
            top += (entry.height + sign.gap) * height;
        }
    }
    return layer;
}

/** La lecture japonaise du nom, et sa police : les six signes embarqués par la page (`wrappedFacade.css`), puis celles du système. */
const BLADE_KANA = 'ムービックス';
export const WRAPPED_KANA_FONT = "'Movix Kana', 'Hiragino Sans', 'Yu Gothic', 'Noto Sans JP', sans-serif";

/** L'enseigne verticale à plat : « MOVIX », lettre sous lettre, en néon, et sa lecture en japonais en petit dessous. */
function bladeSheet(tone: WrappedPalette, quad: WrappedFacadeQuad, density: number, lit: boolean): Sheet | null {
    const flat = wrappedFacadeQuadSize(quad);
    const width = flat.width * density, height = flat.height * density;
    if (!(width > 1) || !(height > 1)) return null;
    const layer = sheet(width, height);
    if (!layer) return null;
    const pen = layer.ctx;
    const letters = Array.from('MOVIX');
    // Les mesures de la page : lettres serrées au milieu de l'enseigne, les kana juste dessous.
    const body = width * 0.57, kana = width * 0.135, kanaGap = kana * 0.22;
    const top = (height - width * 0.05 - (letters.length * body + kanaGap + kana)) / 2;
    pen.textAlign = 'center';
    const neon = (text: string, size: number, y: number) => {
        if (!lit) {
            pen.fillStyle = rgba(tone.paper, 0.13);
            pen.fillText(text, width / 2, y);
            return;
        }
        // Le tube allumé : trois halos de plus en plus larges, puis la lettre presque blanche.
        const glass = mix(tone.highlight, '#ffffff', 0.34);
        for (const [blur, strength] of [[1.1, 0.55], [0.42, 0.9], [0.1, 1]] as const) {
            pen.shadowColor = rgba(tone.highlight, strength);
            pen.shadowBlur = blur * size;
            pen.fillStyle = glass;
            pen.fillText(text, width / 2, y);
        }
        pen.shadowColor = 'transparent';
        pen.shadowBlur = 0;
    };
    pen.font = fontString({ size: body, display: true });
    pen.textBaseline = 'alphabetic';
    letters.forEach((letter, index) => neon(letter, body, baseline(pen, top + body * (index + 0.5), body)));
    pen.font = `700 ${kana}px ${WRAPPED_KANA_FONT}`;
    pen.textBaseline = 'middle';
    neon(BLADE_KANA, kana, top + letters.length * body + kanaGap + kana / 2);
    return layer;
}

/** Une ampoule des heures : le globe de verre éteint, puis sa lumière, d'autant plus vive que l'heure compte. */
function hourBulb(ctx: CanvasRenderingContext2D, tone: WrappedPalette, x: number, y: number, r: number, level: number, peak: boolean) {
    const radius = r * 1.25;
    const disc = (target: CanvasRenderingContext2D, cx: number, cy: number, size: number, fill: string | CanvasGradient) => {
        target.fillStyle = fill;
        target.beginPath();
        target.arc(cx, cy, size, 0, TURN);
        target.fill();
    };
    const radial = (target: CanvasRenderingContext2D, cx: number, cy: number, size: number, stops: readonly (readonly [number, string])[]) => {
        const gradient = target.createRadialGradient(cx, cy, 0, cx, cy, size);
        for (const [at, color] of stops) gradient.addColorStop(at, color);
        return gradient;
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = r * 0.5;
    ctx.shadowOffsetY = r * 0.2;
    disc(ctx, x, y, radius, radial(ctx, x, y, radius, [[0, mix(tone.primary, tone.ink, 0.3)], [0.8, tone.ink], [1, '#000000']]));
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TURN);
    ctx.clip();
    ctx.fillStyle = radial(ctx, x - radius * 0.28, y - radius * 0.4, radius * 1.9, [[0, 'rgba(255,255,255,0.42)'], [0.15, 'rgba(255,255,255,0.1)'], [0.32, 'rgba(255,255,255,0)']]);
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
    if (!(level > 0)) return;

    // La lumière : braise orangée, puis l'or, puis le blanc, dosés par l'éclat ; le tout s'ajoute au rendu.
    const strength = peak ? 1 : 0.7 + 0.25 * level;
    const gold = level * (0.4 + 0.6 * level), hot = level ** 3;
    const ember = mix(tone.highlight, '#ff6210', 0.3);
    const core = peak ? radius * 1.16 : radius, half = Math.ceil(core) + 1;
    const lamp = sheet(half * 2, half * 2);
    if (lamp) {
        const pen = lamp.ctx;
        pen.save();
        pen.beginPath();
        pen.arc(half, half, radius, 0, TURN);
        pen.clip();
        pen.fillStyle = radial(pen, half, half - radius * 0.12, radius * 1.5, [[0, ember], [0.58, mix(ember, '#5a1a00', 0.78)], [1, mix(ember, '#1c0700', 0.34)]]);
        pen.fillRect(0, 0, half * 2, half * 2);
        pen.fillStyle = radial(pen, half, half, radius, [[0, rgba(tone.highlight, gold)], [0.72, rgba(tone.highlight, 0.8 * gold)], [1, rgba(tone.highlight, 0)]]);
        pen.fillRect(0, 0, half * 2, half * 2);
        pen.fillStyle = radial(pen, half, half, radius, [[0, `rgba(255,255,255,${hot})`], [0.46, `rgba(255,255,255,${0.8 * hot})`], [1, 'rgba(255,255,255,0)']]);
        pen.fillRect(0, 0, half * 2, half * 2);
        pen.restore();
        // L'heure préférée : chauffée à blanc, elle déborde de son verre.
        if (peak) disc(pen, half, half, core, radial(pen, half, half, core, [[0, '#ffffff'], [0.64, '#ffffff'], [1, 'rgba(255,255,255,0)']]));
    }
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    // Le halo, troué à la taille du globe : ceux de deux heures voisines très regardées se rejoignent.
    const reach = radius + r * (peak ? 8.5 : 3.6);
    ctx.globalAlpha = peak ? 1 : strength * level;
    ctx.fillStyle = radial(ctx, x, y, reach, peak
        ? [[0, rgba(tone.highlight, 0)], [0.1, rgba(tone.highlight, 0)], [0.14, rgba(tone.highlight, 0.85)], [0.3, rgba(tone.highlight, 0.4)], [0.6, rgba(tone.highlight, 0.12)], [1, rgba(tone.highlight, 0)]]
        : [[0, rgba(tone.highlight, 0)], [0.2, rgba(tone.highlight, 0)], [0.26, rgba(tone.highlight, 0.72)], [0.44, rgba(tone.highlight, 0.34)], [0.7, rgba(tone.highlight, 0.1)], [1, rgba(tone.highlight, 0)]]);
    ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    if (lamp) {
        ctx.globalAlpha = strength;
        ctx.drawImage(lamp.canvas, x - half, y - half);
        release(lamp);
    }
    if (peak) {
        // Le trait horizontal d'un reflet d'objectif.
        ctx.globalAlpha = 1;
        ctx.translate(x, y);
        ctx.scale(42 * r, 0.8 * r);
        ctx.fillStyle = radial(ctx, 0, 0, 1, [[0, '#ffffff'], [0.16, mix(tone.highlight, '#ffffff', 0.6)], [0.42, rgba(tone.highlight, 0.5)], [1, rgba(tone.highlight, 0)]]);
        ctx.fillRect(-1, -1, 2, 2);
    }
    ctx.restore();
}

/**
 * La façade sur toute l'image : le rendu de nuit teinté à l'ambiance, ses deux
 * passes de lumière, les affiches des vitrines, le néon « MOVIX », les lettres
 * de l'enseigne et les 24 ampoules des heures, comme la page une fois la
 * marquise allumée.
 */
export function drawFacade(ctx: CanvasRenderingContext2D, tone: WrappedPalette, images: WrappedFacadeImages, visual: WrappedPageFacade, language: string, frame: WrappedPlaceFrame, width: number, height: number) {
    const { meta } = images;
    const renderWidth = meta.size[0] * frame.scale, renderHeight = meta.size[1] * frame.scale;
    const lit = Boolean(images.lights);
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(images.base, frame.x, frame.y, renderWidth, renderHeight);
    ctx.save();
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = tone.primary;
    ctx.fillRect(frame.x, frame.y, renderWidth, renderHeight);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'screen';
    for (const light of [images.glow, images.lights]) if (light) ctx.drawImage(light, frame.x, frame.y, renderWidth, renderHeight);
    ctx.restore();

    // Une affiche en vitrine se multiplie avec le rendu : elle prend la lumière de sa rampe.
    meta.showcases.forEach((quad, index) => {
        const poster = images.posters[index], flat = wrappedFacadeQuadSize(quad);
        const glass = poster && flat.width > 1 ? sheet(flat.width * frame.scale * 2, flat.height * frame.scale * 2) : null;
        if (!poster || !glass) return;
        drawCanvasImage(glass.ctx, poster, 0, 0, glass.canvas.width, glass.canvas.height, 'cover');
        warp(ctx, glass.canvas, placed(frame, quad), { steps: 2, blend: 'multiply' });
        release(glass);
    });
    const density = Math.max(1, frame.scale) * 2;
    const blade = bladeSheet(tone, meta.blade, density, lit);
    if (blade) {
        warp(ctx, blade.canvas, placed(frame, meta.blade), { steps: 3 });
        release(blade);
    }
    const sign = signSheet(tone, meta, visual.sign, language, density, lit);
    if (sign) {
        warp(ctx, sign.canvas, placed(frame, meta.sign), { steps: 6 });
        release(sign);
    }
    meta.hours.forEach(([x, y, r], hour) => hourBulb(ctx, tone, frame.x + x * frame.scale, frame.y + y * frame.scale, r * frame.scale, visual.levels[hour] ?? 0, hour === visual.peak));

    // Voiles : le texte se lit dans le ciel, le ticket et le pseudo sur la chaussée.
    for (const [from, to, strength] of [[0, height * 0.34, 0.7], [height, height * 0.7, 0.6]] as const) {
        const veil = ctx.createLinearGradient(0, from, 0, to);
        veil.addColorStop(0, rgba(tone.ink, strength));
        veil.addColorStop(1, rgba(tone.ink, 0));
        ctx.fillStyle = veil;
        ctx.fillRect(0, Math.min(from, to), width, Math.abs(to - from));
    }
}

/** Le ticket du jour record : papier à l'or de l'ambiance, bord déchiré, souche perforée, penché comme sur la page. */
export function ticketPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, ticket: WrappedPageTicket, language: string, center: number, size: number, tilt = -4): Part {
    const tw = size, angle = tilt * Math.PI / 180;
    const left = tw * 0.064, bodyWidth = tw * 0.79 - left - tw * 0.03;
    const kicker = fit(ctx, ticket.kicker.toLocaleUpperCase(language), bodyWidth, 1, { size: Math.max(9, tw * 0.034), weight: 800, tracking: Math.max(9, tw * 0.034) * 0.2 }, 8, 1);
    const day = ticket.day ? fit(ctx, ticket.day.charAt(0).toLocaleUpperCase(language) + ticket.day.slice(1), bodyWidth, 1, { size: tw * 0.046, weight: 700 }, 10, 1) : null;
    // La date : aussi grande que la ligne le permet, d'après son nombre de signes.
    const dateSize = Math.min(tw * 0.15, tw * 0.66 / (Math.max(6, Array.from(ticket.date).length) * 0.62));
    const date = fit(ctx, ticket.date, bodyWidth, 1, { size: dateSize, display: true, tracking: -0.015 * dateSize }, 12, 1);
    const detail = fit(ctx, ticket.detail, bodyWidth, 1, { size: tw * 0.046, weight: 600 }, 10, 1);
    // Les boîtes de ligne de la page, de haut en bas : chaque texte y est centré par ses capitales.
    const rows: [typeof kicker, number, number][] = [];
    let cursor = tw * 0.062;
    const row = (block: typeof kicker | null, box: number, after: number) => {
        if (!block) return;
        rows.push([block, cursor + (box - block.cap) / 2, block === kicker ? 0.72 : 1]);
        cursor += box + after;
    };
    row(kicker, Math.max(9, tw * 0.034), tw * 0.036);
    row(day, tw * 0.046 * 1.1, tw * 0.012);
    row(date, dateSize * 0.98, tw * 0.03);
    row(detail, tw * 0.046 * 1.2, tw * 0.058);
    const paperHeight = cursor;
    const admit = fit(ctx, ticket.admit.toLocaleUpperCase(language), paperHeight * 0.84, 1, { size: tw * 0.052, display: true, tracking: tw * 0.052 * 0.08 }, 10, 1);
    const number = ticket.number ? fit(ctx, ticket.number, paperHeight * 0.84, 1, { size: Math.max(8, tw * 0.03), weight: 700, tracking: Math.max(8, tw * 0.03) * 0.12 }, 8, 1) : null;

    /** Le papier : bord droit déchiré, deux encoches au bout de la ligne de perforation. */
    const paper = () => {
        const notch = tw * 0.021, at = tw * 0.79;
        const torn = [[97.2, 0], [99.1, 7], [96.6, 13], [99.6, 22], [97.3, 30], [100, 39], [96.9, 47], [99.3, 56], [97, 64], [99.8, 73], [96.7, 82], [98.9, 91], [97.5, 100]];
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(at - notch, 0);
        ctx.arc(at, 0, notch, Math.PI, 0, true);
        for (const [x, y] of torn) ctx.lineTo(tw * x / 100, paperHeight * y / 100);
        ctx.lineTo(at + notch, paperHeight);
        ctx.arc(at, paperHeight, notch, 0, Math.PI, true);
        ctx.lineTo(0, paperHeight);
        ctx.closePath();
    };
    const lean = Math.abs(Math.sin(angle)) * tw;
    return {
        height: paperHeight + lean,
        draw(top) {
            ctx.save();
            // Il tourne autour d'un point de son tiers gauche, comme sur la page.
            ctx.translate(center - tw / 2 + tw * 0.3, top + lean / 2 + paperHeight * 0.6);
            ctx.rotate(angle);
            ctx.translate(-tw * 0.3, -paperHeight * 0.6);
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = tw * 0.045;
            ctx.shadowOffsetY = tw * 0.025;
            paper();
            ctx.fillStyle = tone.highlight;
            ctx.fill();
            ctx.restore();
            ctx.save();
            paper();
            ctx.clip();
            // Le reflet du papier, à 118°.
            const slant = 118 * Math.PI / 180, dx = Math.sin(slant), dy = -Math.cos(slant), span = Math.abs(dx) * tw + Math.abs(dy) * paperHeight;
            const sheen = ctx.createLinearGradient(tw / 2 - dx * span / 2, paperHeight / 2 - dy * span / 2, tw / 2 + dx * span / 2, paperHeight / 2 + dy * span / 2);
            sheen.addColorStop(0, 'rgba(255,255,255,0.34)');
            sheen.addColorStop(0.42, 'rgba(255,255,255,0)');
            sheen.addColorStop(1, 'rgba(0,0,0,0.16)');
            ctx.fillStyle = sheen;
            ctx.fillRect(0, 0, tw, paperHeight);
            ctx.restore();
            // Le filet imprimé, puis les perforations de la souche.
            const inset = tw * 0.022;
            drawRoundedRectPath(ctx, inset, inset, tw * (1 - 0.234) - inset, paperHeight - inset * 2, tw * 0.012);
            ctx.lineWidth = Math.max(1, tw * 0.003);
            ctx.strokeStyle = rgba(tone.ink, 0.34);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(tw * 0.79, tw * 0.03);
            ctx.lineTo(tw * 0.79, paperHeight - tw * 0.03);
            ctx.lineWidth = Math.max(1.5, tw * 0.005);
            ctx.setLineDash([tw * 0.012, tw * 0.01]);
            ctx.strokeStyle = rgba(tone.ink, 0.52);
            ctx.stroke();
            ctx.setLineDash([]);
            for (const [block, y, strength] of rows) paint(ctx, block, left, y, rgba(tone.ink, strength), 'left');
            // La souche : texte couché, de bas en haut ; « Entrée », puis son numéro à droite.
            const gap = tw * 0.014, thick = admit.cap + (number ? gap + number.cap : 0);
            ctx.translate(tw * 0.88, paperHeight / 2);
            ctx.rotate(-Math.PI / 2);
            paint(ctx, admit, 0, -thick / 2, tone.ink, 'center');
            if (number) paint(ctx, number, 0, -thick / 2 + admit.cap + gap, rgba(tone.ink, 0.7), 'center');
            ctx.restore();
        },
    };
}

// ─── La piste de la course ───────────────────────────────────────────────────

export interface WrappedTrackImages {
    meta: WrappedTrackMeta;
    plate: HTMLImageElement;
    /** Les affiches, dans l'ordre d'arrivée. */
    posters: (HTMLImageElement | null)[];
}

/** Cadre le rendu de la piste : il couvre l'image, centré sur ses couloirs, le haut du tableau du portique à la hauteur `boardTop`. */
export function trackFrame(meta: WrappedTrackMeta, width: number, height: number, boardTop: number): WrappedPlaceFrame {
    const [renderWidth, renderHeight] = meta.size;
    const scale = Math.max(width / renderWidth, height / renderHeight);
    const hold = (value: number, low: number) => Math.min(0, Math.max(low, value));
    return {
        scale,
        x: hold(width / 2 - (meta.focus[0] + meta.focus[2]) / 2 * scale, width - renderWidth * scale),
        y: hold(boardTop - meta.banner[0][1] * scale, height - renderHeight * scale),
    };
}

/** La boîte droite du tableau du portique dans l'image (son trapèze, à quelques pixels près). */
export function trackBoard(meta: WrappedTrackMeta, frame: WrappedPlaceFrame): Box {
    const quad = wrappedTrackBannerQuad(meta, frame);
    const left = Math.max(quad[0][0], quad[3][0]), right = Math.min(quad[1][0], quad[2][0]);
    return { x: left, y: quad[0][1], width: right - left, height: quad[3][1] - quad[0][1] };
}

/** Une affiche à plat : son image, la lumière des projecteurs qui tombe d'en haut, et un cran d'ombre derrière le gagnant. */
function runnerSheet(ctx: CanvasRenderingContext2D, tone: WrappedPalette, runner: WrappedPageRunner, image: HTMLImageElement | null, width: number, winner: boolean): Sheet | null {
    const height = width * 1.5;
    const layer = sheet(width, height);
    if (!layer) return null;
    const pen = layer.ctx;
    drawRoundedRectPath(pen, 0, 0, layer.canvas.width, layer.canvas.height, width * WRAPPED_POSTER_RADIUS_RATIO);
    pen.clip();
    pen.fillStyle = tone.night;
    pen.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
    if (image) drawCanvasImage(pen, image, 0, 0, layer.canvas.width, layer.canvas.height, 'cover');
    else {
        // Affiche introuvable : le titre à sa place.
        const title = fit(ctx, runner.title, width * 0.8, 4, { size: Math.round(width * 0.13), display: true }, Math.round(width * 0.08), 1.1);
        paint(pen, title, width / 2, (height - title.height) / 2, rgba(tone.paper, 0.86), 'center');
    }
    const light = pen.createLinearGradient(0, 0, 0, height);
    light.addColorStop(0, 'rgba(255,255,255,0.17)');
    light.addColorStop(0.24, 'rgba(255,255,255,0)');
    light.addColorStop(0.58, 'rgba(0,0,0,0)');
    light.addColorStop(1, 'rgba(0,0,0,0.36)');
    pen.fillStyle = light;
    pen.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
    if (!winner) {
        pen.fillStyle = 'rgba(0,0,0,0.4)';
        pen.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
    }
    drawRoundedRectPath(pen, 0.5, 0.5, layer.canvas.width - 1, layer.canvas.height - 1, width * WRAPPED_POSTER_RADIUS_RATIO);
    pen.lineWidth = Math.max(1, width * 0.006);
    pen.strokeStyle = 'rgba(255,255,255,0.18)';
    pen.stroke();
    return layer;
}

/** Le reflet d'une affiche dans le sol : la même image renversée, qui s'éteint en s'éloignant de ses pieds. */
function mirrorSheet(image: HTMLImageElement, width: number): Sheet | null {
    const height = width * 1.5;
    const layer = sheet(width, height);
    if (!layer) return null;
    const pen = layer.ctx;
    pen.save();
    pen.translate(0, layer.canvas.height);
    pen.scale(1, -1);
    drawCanvasImage(pen, image, 0, 0, layer.canvas.width, layer.canvas.height, 'cover');
    pen.restore();
    const fade = pen.createLinearGradient(0, 0, 0, height);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.22, 'rgba(0,0,0,0.5)');
    fade.addColorStop(0.62, 'rgba(0,0,0,0)');
    pen.globalCompositeOperation = 'destination-in';
    pen.fillStyle = fade;
    pen.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
    return layer;
}

/** Le tableau du portique : le mois en points lumineux, son rang et un trait par mois couru. */
function drawBoard(ctx: CanvasRenderingContext2D, tone: WrappedPalette, visual: WrappedPageTrack, box: Box) {
    const { width, height } = box;
    const layer = sheet(width, height);
    if (!layer) return;
    const pen = layer.ctx;
    const pad = width * 0.055;
    const count = fit(pen, visual.board[1], width * 0.3, 1, { size: height * 0.27, display: true }, 10, 1);
    const pip = { width: height * 0.05, height: height * 0.11, gap: height * 0.035 };
    const pips = Math.max(0, visual.months), pipsWidth = pips * pip.width + Math.max(0, pips - 1) * pip.gap;
    const side = Math.max(count.width, pipsWidth);
    const month = fit(pen, visual.board[0], width - pad * 2 - side - width * 0.04, 1, { size: height * 0.56, display: true, tracking: -0.01 * height * 0.56 }, 12, 1);
    paint(pen, month, pad, (height - month.cap) / 2, tone.paper, 'left');
    const sideHeight = count.cap + height * 0.1 + pip.height, sideTop = (height - sideHeight) / 2;
    paint(pen, count, width - pad, sideTop, tone.light, 'right');
    // Les lettres sont faites de points lumineux, entre lesquels la lumière bave un peu.
    const led = Math.max(4, Math.round(height / 28));
    const dot = sheet(led, led);
    if (dot) {
        const reach = led * Math.SQRT1_2;
        const glowing = dot.ctx.createRadialGradient(led / 2, led / 2, 0, led / 2, led / 2, reach);
        glowing.addColorStop(0, 'rgba(0,0,0,1)');
        glowing.addColorStop(0.38, 'rgba(0,0,0,1)');
        glowing.addColorStop(0.56, 'rgba(0,0,0,0.3)');
        glowing.addColorStop(1, 'rgba(0,0,0,0.3)');
        dot.ctx.fillStyle = glowing;
        dot.ctx.fillRect(0, 0, led, led);
        const pattern = pen.createPattern(dot.canvas, 'repeat');
        if (pattern) {
            pen.save();
            pen.globalCompositeOperation = 'destination-in';
            pen.fillStyle = pattern;
            pen.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
            pen.restore();
        }
        release(dot);
    }
    pen.fillStyle = tone.light;
    for (let index = 0; index < pips; index += 1) pen.fillRect(width - pad - pipsWidth + index * (pip.width + pip.gap), sideTop + count.cap + height * 0.1, pip.width, pip.height);

    ctx.save();
    // La lueur de l'ambiance derrière les lettres, puis les lettres et leur halo.
    ctx.translate(box.x + width / 2, box.y + height / 2);
    ctx.scale(width * 0.6, height * 1.3);
    const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    haze.addColorStop(0, rgba(tone.primary, 0.26));
    haze.addColorStop(0.72, rgba(tone.primary, 0));
    ctx.fillStyle = haze;
    ctx.beginPath();
    ctx.rect(-width / 2 / (width * 0.6), -height / 2 / (height * 1.3), 1 / 0.6, 1 / 1.3);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.shadowColor = rgba(tone.light, 0.5);
    ctx.shadowBlur = height * 0.06;
    ctx.drawImage(layer.canvas, box.x, box.y);
    ctx.restore();
    release(layer);
}

/**
 * La piste sur toute l'image, à la photo-finish : le rendu de nuit teinté à
 * l'ambiance, le tableau du portique, puis chaque affiche debout sur son
 * couloir avec son ombre, son reflet et son dossard ; le gagnant porte l'or.
 */
export function drawTrack(ctx: CanvasRenderingContext2D, tone: WrappedPalette, images: WrappedTrackImages, visual: WrappedPageTrack, frame: WrappedPlaceFrame, width: number, height: number, flag: number) {
    const { meta } = images;
    const renderWidth = meta.size[0] * frame.scale, renderHeight = meta.size[1] * frame.scale;
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(images.plate, frame.x, frame.y, renderWidth, renderHeight);
    ctx.save();
    // La couleur de l'ambiance passe sur les gris du rendu sans toucher à ses lumières.
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = 0.46;
    ctx.fillStyle = tone.primary;
    ctx.fillRect(frame.x, frame.y, renderWidth, renderHeight);
    ctx.restore();
    // Un vignettage serre le regard sur la piste.
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(width * 1.2, height);
    const vignette = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    vignette.addColorStop(0.58, rgba(tone.ink, 0));
    vignette.addColorStop(1, rgba(tone.ink, 0.62));
    ctx.fillStyle = vignette;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    drawBoard(ctx, tone, visual, trackBoard(meta, frame));

    const camera = wrappedTrackCamera(meta, frame);
    const half = meta.poster[0] / 2, tall = meta.poster[1];
    // Du plus loin au plus proche : le titre le plus avancé passe devant.
    const order = visual.runners.map((runner, index) => ({ runner, index })).filter(entry => entry.runner.lane >= 0 && entry.runner.lane < meta.lanes.length).sort((a, b) => a.runner.place - b.runner.place);
    const quads = new Map(order.map(({ runner, index }) => [index, wrappedTrackPosterQuad(camera, meta, runner.lane, runner.place)]));
    for (const { runner } of order) {
        // L'ombre, couchée sur la piste sous les pieds de l'affiche.
        const ground = wrappedTrackGroundQuad(camera, meta.lanes[runner.lane], meta.poster[0] * 0.66, runner.place - 0.018, runner.place + 0.036);
        const xs = ground.map(point => point[0]), ys = ground.map(point => point[1]);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale((Math.max(...xs) - Math.min(...xs)) / 2, Math.max(1, (Math.max(...ys) - Math.min(...ys)) / 2));
        const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        shadow.addColorStop(0, 'rgba(0,0,0,0.8)');
        shadow.addColorStop(0.46, 'rgba(0,0,0,0.44)');
        shadow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = shadow;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
    }
    for (const { runner, index } of order) {
        const quad = quads.get(index);
        if (!quad) continue;
        const image = images.posters[index] ?? null, winner = index === 0;
        const span = Math.max(48, Math.ceil((quad[1][0] - quad[0][0]) * 2));
        const s = meta.lanes[runner.lane];
        if (image) {
            const mirror = mirrorSheet(image, span);
            if (mirror) {
                const under = (side: number, z: number): [number, number] => {
                    const [x, y] = wrappedTrackProject(camera, s + side, runner.place, z);
                    return [x, y];
                };
                warp(ctx, mirror.canvas, [under(-half, 0), under(half, 0), under(half, -tall), under(-half, -tall)], { steps: 2, alpha: 0.3 });
                release(mirror);
            }
        }
        const poster = runnerSheet(ctx, tone, runner, image, span, winner);
        if (poster) {
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = (quad[1][0] - quad[0][0]) * 0.12;
            ctx.beginPath();
            quad.forEach(([x, y], corner) => (corner ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.closePath();
            ctx.fillStyle = tone.ink;
            ctx.fill();
            ctx.restore();
            warp(ctx, poster.canvas, quad, { steps: 2 });
            release(poster);
        }
        if (winner) {
            // Le cadre d'or du gagnant.
            const posterWidth = quad[1][0] - quad[0][0], out = posterWidth * 0.035;
            const left = Math.min(quad[0][0], quad[3][0]) - out, right = Math.max(quad[1][0], quad[2][0]) + out;
            const top = Math.min(quad[0][1], quad[1][1]) - out, bottom = Math.max(quad[2][1], quad[3][1]) + out;
            ctx.save();
            ctx.shadowColor = rgba(tone.highlight, 0.5);
            ctx.shadowBlur = posterWidth * 0.32;
            drawRoundedRectPath(ctx, left, top, right - left, bottom - top, posterWidth * 0.075);
            ctx.lineWidth = posterWidth * 0.024;
            ctx.strokeStyle = tone.highlight;
            ctx.stroke();
            ctx.restore();
        }
    }
    // Les dossards : la place de chaque titre, au-dessus de son affiche ; ils ne suivent pas la perspective.
    for (const { index } of order) {
        const quad = quads.get(index);
        if (!quad) continue;
        const winner = index === 0;
        const x = (quad[0][0] + quad[1][0]) / 2, bottom = Math.min(quad[0][1], quad[1][1]) - flag * 0.22;
        const rank = fit(ctx, String(index + 1), flag * 2, 1, { size: flag * 0.56, display: true }, 10, 1);
        const label = winner ? fit(ctx, visual.winner, flag * 6, 1, { size: flag * 0.44, weight: 800 }, 10, 1) : null;
        const inner = rank.width + (label ? flag * 0.28 + label.width : 0);
        const chip = Math.max(flag, inner + flag * (label ? 0.8 : 0.62));
        ctx.save();
        if (winner) {
            ctx.shadowColor = rgba(tone.highlight, 0.5);
            ctx.shadowBlur = flag * 0.7;
        }
        drawRoundedRectPath(ctx, x - chip / 2, bottom - flag, chip, flag, flag / 2);
        ctx.fillStyle = winner ? tone.highlight : rgba(tone.ink, 0.84);
        ctx.fill();
        ctx.restore();
        if (!winner) {
            drawRoundedRectPath(ctx, x - chip / 2 + 0.75, bottom - flag + 0.75, chip - 1.5, flag - 1.5, flag / 2);
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(255,255,255,0.28)';
            ctx.stroke();
        }
        const ink = winner ? tone.ink : tone.paper;
        paint(ctx, rank, x - inner / 2, bottom - flag / 2 - rank.cap / 2, ink, 'left');
        if (label) paint(ctx, label, x + inner / 2, bottom - flag / 2 - label.cap / 2, ink, 'right');
    }
}

/**
 * Sous le tableau, sur la piste laissée vide derrière le gagnant : le libellé
 * de l'image, puis la phrase de la photo-finish. Renvoie le bas du texte.
 */
export function drawTrackVerdict(ctx: CanvasRenderingContext2D, tone: WrappedPalette, kicker: string, visual: WrappedPageTrack, board: Box, kickerSize: number): number {
    const width = board.width * 0.94;
    const head = fit(ctx, kicker, width, 1, { size: kickerSize, weight: 800, tracking: Math.round(kickerSize * 0.26) }, Math.round(kickerSize * 0.7), 1);
    const size = board.height * 0.335, font = { size, display: true, tracking: -0.015 * size };
    // Une seule ligne si la phrase y tient à peine réduite, sinon deux : jamais un mot seul à la ligne.
    const single = fit(ctx, visual.verdict, width, 1, font, Math.round(size * 0.76), 1.04);
    const verdict = single.lines[0]?.endsWith('…') ? fit(ctx, visual.verdict, width, 2, font, Math.round(size * 0.6), 1.04) : single;
    const top = board.y + board.height * 1.16, gap = kickerSize * 0.7;
    const total = head.height + gap + verdict.height;
    // Un voile d'encre derrière le texte : la piste est claire sous les projecteurs.
    ctx.save();
    ctx.translate(board.x + board.width / 2, top + total / 2);
    ctx.scale(board.width * 0.55, total * 0.84);
    const veil = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    veil.addColorStop(0, rgba(tone.ink, 0.74));
    veil.addColorStop(0.46, rgba(tone.ink, 0.58));
    veil.addColorStop(1, rgba(tone.ink, 0));
    ctx.fillStyle = veil;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    const middle = board.x + board.width / 2;
    paint(ctx, head, middle, top, tone.highlight, 'center');
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = size * 0.5;
    ctx.shadowOffsetY = size * 0.06;
    paint(ctx, verdict, middle, top + head.height + gap, tone.paper, 'center');
    ctx.restore();
    return top + total;
}

/** Le classement à l'arrivée, sur deux colonnes : la place, le titre, sa durée. Le premier porte l'or. */
export function trackListPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, runners: readonly WrappedPageRunner[], left: number, column: number, row: number): Part {
    const lines = Math.ceil(runners.length / 2), gutter = row * 0.9;
    const cell = runners.length > lines ? (column - gutter) / 2 : column;
    return {
        height: lines * row,
        draw(top) {
            runners.forEach((runner, index) => {
                const x = left + Math.floor(index / lines) * (cell + gutter), y = top + (index % lines) * row;
                const rank = fit(ctx, String(index + 1), row, 1, { size: row * 0.62, display: true }, 12, 1);
                const detail = fit(ctx, runner.detail, cell * 0.42, 1, { size: row * 0.5, weight: 600 }, 12, 1);
                const from = x + row * 0.86;
                const title = fit(ctx, runner.title, cell - row * 0.86 - detail.width - row * 0.3, 1, { size: row * 0.6, display: true }, Math.round(row * 0.5), 1);
                const base = y + (row + rank.cap) / 2;
                paint(ctx, rank, x, base - rank.cap, index === 0 ? tone.highlight : rgba(tone.paper, 0.55), 'left');
                paint(ctx, title, from, base - title.cap, tone.paper, 'left');
                paint(ctx, detail, from + title.width + row * 0.3, base - detail.cap, rgba(tone.paper, 0.66), 'left');
            });
        },
    };
}
