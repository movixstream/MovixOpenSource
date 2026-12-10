/**
 * Dessins des pages refaites, pour l'image partagée : la bande de pellicule des
 * époques et des mois, la scène aux rideaux du quiz, l'affiche de la critique,
 * la statuette du profil. Chacun reprend ce que sa page montre à l'écran.
 */
import type { WrappedStatuetteAsset } from '@/components/wrapped/wrappedStatuetteAssets';
import { drawCanvasImage, drawRoundedRectPath } from '@/utils/wrappedCanvasLayout';
import { type Block, type Box, type Part, barsPart, drawPoster, fit, fontString, glow, mix, paint, rgba, setTracking } from '@/utils/wrappedPageCardKit';
import type { WrappedPageBars, WrappedPageFrame, WrappedPageQuote } from '@/utils/wrappedPageShare';
import { WRAPPED_POSTER_RADIUS_RATIO } from '@/utils/wrappedPosterGeometry';
import { WRAPPED_REVIEW_STARS, wrappedLaurel } from '@/utils/wrappedReview';
import { wrappedStatuetteCell, wrappedStatuetteFrame } from '@/utils/wrappedStatuette';
import type { WrappedPalette } from '@/utils/wrappedTheme';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// ─── La bande de pellicule ───────────────────────────────────────────────────

type FilmFrame = { at: number; length: number; label: string };

/**
 * La pellicule, dessinée couchée : `length` dans le sens du défilement,
 * `breadth` en travers. Deux rangs de perforations, et dans les marges les
 * repères dorés d'une vraie bande : la marque, le numéro de chaque vue.
 */
function drawFilm(ctx: CanvasRenderingContext2D, tone: WrappedPalette, length: number, breadth: number, rail: number, frames: FilmFrame[], edge: string) {
    const band = rail * 0.27, hole = { width: rail * 0.38, height: rail * 0.46 }, pitch = rail * 0.95;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = rail * 0.6;
    ctx.fillStyle = mix(tone.night, tone.ink, 0.72);
    ctx.fillRect(0, 0, length, breadth);
    ctx.restore();
    // Le support brille un peu sur ses deux bords.
    const sheen = ctx.createLinearGradient(0, 0, 0, breadth);
    sheen.addColorStop(0, rgba(tone.paper, 0.12));
    sheen.addColorStop(0.05, rgba(tone.paper, 0));
    sheen.addColorStop(0.95, rgba(tone.paper, 0));
    sheen.addColorStop(1, rgba(tone.paper, 0.08));
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, length, breadth);

    // Les perforations laissent passer la lumière de l'ambiance.
    const count = Math.max(1, Math.floor(length / pitch));
    const first = (length - count * pitch) / 2 + (pitch - hole.width) / 2;
    const inset = (rail - band - hole.height) / 2;
    ctx.fillStyle = rgba(tone.primary, 0.82);
    for (let index = 0; index < count; index += 1) {
        for (const across of [band + inset, breadth - rail + inset]) {
            drawRoundedRectPath(ctx, first + index * pitch, across, hole.width, hole.height, hole.width * 0.24);
            ctx.fill();
        }
    }

    const size = Math.max(9, Math.round(band * 0.6));
    ctx.save();
    ctx.font = fontString({ size, weight: 800 });
    setTracking(ctx, size * 0.2);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = rgba(tone.highlight, 0.9);
    ctx.textAlign = 'left';
    ctx.fillText(edge, frames[0]?.at ?? pitch, band / 2 + 1);
    const unit = Math.max(1, band * 0.07);
    const ticks = [2, 1, 1, 3, 1, 2, 1, 1, 2, 3, 1, 1, 2, 1, 3, 1, 2, 1];
    const code = ticks.reduce((sum, tick) => sum + tick + 1, -1) * unit;
    for (const frame of frames) {
        ctx.textAlign = 'left';
        ctx.fillText(frame.label, frame.at + size * 0.4, breadth - band / 2 + 1);
        ctx.textAlign = 'right';
        ctx.fillText(`${frame.label}A`, frame.at + frame.length - size * 0.4, breadth - band / 2 + 1);
        // Le code-barres du bord, au milieu de la vue : il lui faut la place entre les deux numéros.
        if (frame.length < code + size * 10) continue;
        let at = frame.at + (frame.length - code) / 2;
        ctx.save();
        ctx.globalAlpha = 0.62;
        for (const tick of ticks) {
            ctx.fillRect(at, breadth - band * 0.82, tick * unit, band * 0.64);
            at += (tick + 1) * unit;
        }
        ctx.restore();
    }
    ctx.restore();
}

/** L'image réduite à quelques pixels : agrandie, elle devient une lumière floue (le flou du canevas manque à Safari). */
function blurred(image: HTMLImageElement): HTMLCanvasElement | null {
    const shrink = (source: CanvasImageSource, fromWidth: number, fromHeight: number, width: number, height: number) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const pen = canvas.getContext('2d');
        if (!pen) return null;
        pen.imageSmoothingQuality = 'high';
        pen.drawImage(source, 0, 0, fromWidth, fromHeight, 0, 0, width, height);
        return canvas;
    };
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    const half = shrink(image, width, height, 60, 90);
    return half && shrink(half, 60, 90, 8, 12);
}

/** Une vue de la bande : son image, coupée aux coins arrondis, et les repères dorés aux quatre angles. */
function drawWindow(ctx: CanvasRenderingContext2D, tone: WrappedPalette, box: Box, content: () => void) {
    ctx.save();
    drawRoundedRectPath(ctx, box.x, box.y, box.width, box.height, Math.min(box.width, box.height) * 0.03);
    ctx.clip();
    ctx.fillStyle = tone.ink;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    content();
    ctx.restore();
    const arm = Math.min(box.width, box.height) * 0.07, away = Math.max(4, arm * 0.2);
    ctx.save();
    ctx.strokeStyle = rgba(tone.highlight, 0.9);
    ctx.lineWidth = Math.max(2, arm * 0.1);
    ctx.lineCap = 'square';
    for (const [sideX, sideY] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = sideX < 0 ? box.x - away : box.x + box.width + away, y = sideY < 0 ? box.y - away : box.y + box.height + away;
        ctx.beginPath();
        ctx.moveTo(x - sideX * arm, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y - sideY * arm);
        ctx.stroke();
    }
    ctx.restore();
}

/** Un mot composé peut passer à la ligne après son trait d'union, comme à l'écran (« Science- », « fiction »). */
const hyphenated = (text: string) => text.replace(/(\p{L})-(?=\p{L})/gu, '$1- ');
const rejoined = (block: Block): Block => ({ ...block, lines: block.lines.map(line => line.replace(/- /g, '-')) });

/** La vue d'une époque : sa période en doré, son nom en grand, sa part du temps, l'affiche qui l'illustre. */
function drawEraFrame(ctx: CanvasRenderingContext2D, tone: WrappedPalette, frame: WrappedPageFrame, image: HTMLImageElement | null, box: Box, language: string) {
    const wash = ctx.createLinearGradient(box.x, box.y, box.x + box.width, box.y + box.height);
    wash.addColorStop(0, mix(tone.primary, tone.night, 0.34));
    wash.addColorStop(1, tone.night);
    ctx.fillStyle = wash;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    const kicker = frame.kicker?.toLocaleUpperCase(language);

    if (box.width >= box.height * 1.15) {
        // Vue large, comme sur un grand écran : le texte à gauche, l'affiche à droite, sa lumière floue derrière.
        const pad = Math.round(box.height * 0.085), posterHeight = box.height - pad * 2, posterWidth = posterHeight * 2 / 3;
        const poster = frame.poster ? { x: box.x + box.width - pad - posterWidth, y: box.y + pad, width: posterWidth, height: posterHeight } : null;
        const light = image && blurred(image);
        if (light) {
            ctx.save();
            ctx.globalAlpha = 0.62;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(light, box.x, box.y, box.width, box.height);
            ctx.restore();
            const shade = ctx.createLinearGradient(box.x, 0, box.x + box.width, 0);
            shade.addColorStop(0, rgba(tone.ink, 0.74));
            shade.addColorStop(1, rgba(tone.ink, 0.2));
            ctx.fillStyle = shade;
            ctx.fillRect(box.x, box.y, box.width, box.height);
        }
        const left = box.x + Math.round(pad * 1.5), room = (poster ? poster.x - pad : box.x + box.width - pad) - left;
        const kickerSize = Math.round(clamp(box.height * 0.062, 15, 28));
        const head = kicker ? fit(ctx, kicker, room, 1, { size: kickerSize, weight: 800, tracking: Math.round(kickerSize * 0.18) }, 12, 1) : null;
        const title = rejoined(fit(ctx, hyphenated(frame.title), room, 2, { size: Math.round(box.height * 0.2), display: true }, 20, 1.04));
        const detail = frame.detail ? fit(ctx, frame.detail, room, 1, { size: Math.round(clamp(box.height * 0.072, 16, 30)), weight: 600 }, 13, 1) : null;
        const headGap = Math.round(box.height * 0.062), detailGap = Math.round(box.height * 0.058);
        let top = box.y + (box.height - ((head ? head.height + headGap : 0) + title.height + (detail ? detailGap + detail.height : 0))) / 2;
        if (head) {
            paint(ctx, head, left, top, tone.highlight, 'left');
            top += head.height + headGap;
        }
        paint(ctx, title, left, top, tone.paper, 'left');
        if (detail) paint(ctx, detail, left, top + title.height + detailGap, rgba(tone.paper, 0.8), 'left');
        if (poster) drawPoster(ctx, tone, image, poster);
        return;
    }

    // Vue étroite, comme sur un téléphone : l'affiche en plein cadre, le texte en bas.
    if (image) drawCanvasImage(ctx, image, box.x, box.y, box.width, box.height, 'cover');
    const shade = ctx.createLinearGradient(0, box.y, 0, box.y + box.height);
    shade.addColorStop(0, rgba(tone.ink, 0.3));
    shade.addColorStop(0.36, rgba(tone.ink, 0.12));
    shade.addColorStop(0.7, rgba(tone.ink, 0.86));
    shade.addColorStop(1, rgba(tone.ink, 0.96));
    ctx.fillStyle = shade;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    const pad = Math.round(box.width * 0.08), room = box.width - pad * 2, kickerSize = Math.round(clamp(box.width * 0.052, 11, 18));
    const detail = frame.detail ? fit(ctx, frame.detail, room, 2, { size: Math.round(clamp(box.width * 0.064, 13, 24)), weight: 600 }, 12, 1.25) : null;
    const title = rejoined(fit(ctx, hyphenated(frame.title), room, 2, { size: Math.round(box.width * 0.13), display: true }, 14, 1.04));
    const head = kicker ? fit(ctx, kicker, room, 2, { size: kickerSize, weight: 800, tracking: Math.round(kickerSize * 0.14) }, 10, 1.3) : null;
    let bottom = box.y + box.height - pad;
    if (detail) {
        paint(ctx, detail, box.x + pad, bottom - detail.height, rgba(tone.paper, 0.82), 'left');
        bottom -= detail.height + Math.round(box.width * 0.045);
    }
    paint(ctx, title, box.x + pad, bottom - title.height, tone.paper, 'left');
    if (head) paint(ctx, head, box.x + pad, bottom - title.height - Math.round(box.width * 0.045) - head.height, tone.highlight, 'left');
}

/** La vue du mois record : un soleil et ses rayons, le mois en grand, sa durée en doré, les douze mois dessous. */
function drawSunFrame(ctx: CanvasRenderingContext2D, tone: WrappedPalette, frame: WrappedPageFrame, bars: WrappedPageBars | undefined, box: Box) {
    const sky = ctx.createLinearGradient(box.x, box.y, box.x + box.width * 0.5, box.y + box.height);
    sky.addColorStop(0, mix(tone.primary, tone.night, 0.5));
    sky.addColorStop(1, mix(tone.deep, tone.ink, 0.34));
    ctx.fillStyle = sky;
    ctx.fillRect(box.x, box.y, box.width, box.height);

    // Vue large (image carrée) : le soleil dans le coin, le texte à sa gauche, des barres plus hautes.
    const wide = box.width >= box.height * 1.4;
    const pad = Math.round(Math.min(box.width, box.height) * 0.075), room = box.width - pad * 2;
    const chart = bars ? Math.round(box.height * (wide ? 0.4 : 0.27)) : 0;
    const size = Math.round(Math.min(box.width * 0.19, box.height * 0.2));
    const copyBottom = box.y + box.height - pad - (bars ? chart + pad : 0);
    const corner = box.height * 0.2;
    const copyRoom = wide ? room - corner * 2.9 : room;
    const month = fit(ctx, frame.title, copyRoom, 1, { size, display: true }, 30, 1);
    const detail = frame.detail ? fit(ctx, frame.detail, copyRoom, 1, { size: Math.round(size * 0.52), display: true }, 20, 1) : null;
    const gap = Math.round(size * 0.28);
    const copyTop = copyBottom - month.height - (detail ? gap + detail.height : 0);

    // Vue haute : le soleil prend la place qui reste au-dessus du texte. Ses rayons débordent, comme à l'écran.
    const free = copyTop - box.y;
    const radius = wide ? corner : Math.min(box.width * 0.2, free * 0.34);
    const cx = box.x + box.width - pad - radius * 1.45, cy = wide ? box.y + pad + radius : box.y + free * 0.5;
    glow(ctx, cx, cy, radius * 3.2, tone.highlight, 0.4);
    ctx.save();
    ctx.strokeStyle = rgba(tone.highlight, 0.55);
    ctx.lineWidth = Math.max(2, radius * 0.045);
    ctx.lineCap = 'round';
    for (let index = 0; index < 32; index += 1) {
        const angle = index * Math.PI / 16, reach = radius * (index % 2 ? 1.5 : 1.82);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * radius * 1.14, cy + Math.sin(angle) * radius * 1.14);
        ctx.lineTo(cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach);
        ctx.stroke();
    }
    ctx.restore();
    const disc = ctx.createRadialGradient(cx - radius * 0.12, cy - radius * 0.12, 0, cx, cy, radius);
    disc.addColorStop(0, mix(tone.highlight, '#ffffff', 0.25));
    disc.addColorStop(0.6, tone.highlight);
    disc.addColorStop(1, mix(tone.highlight, tone.deep, 0.74));
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = disc;
    ctx.fill();
    ctx.lineWidth = Math.max(2, radius * 0.05);
    ctx.strokeStyle = rgba(tone.highlight, 0.34);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.07, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = size * 0.2;
    paint(ctx, month, box.x + pad, copyTop, tone.paper, 'left');
    if (detail) paint(ctx, detail, box.x + pad, copyTop + month.height + gap, tone.highlight, 'left');
    ctx.restore();
    if (bars) barsPart(ctx, tone, bars, box.x + pad, room, chart).draw(box.y + box.height - pad - chart);
}

/**
 * La bande de pellicule : debout sur une image haute (les vues l'une sous
 * l'autre), couchée sur une image carrée (les vues côte à côte), les
 * perforations de chaque côté. Une vue par époque, ou la vue du mois record.
 */
export function stripPart(
    ctx: CanvasRenderingContext2D, tone: WrappedPalette, card: { year: number; language: string },
    visual: { frames: WrappedPageFrame[]; bars?: WrappedPageBars; sun?: boolean },
    posters: (HTMLImageElement | null)[], left: number, column: number, room: number, upright: boolean,
): Part {
    const frames = visual.frames, count = Math.max(1, frames.length);
    const lead = Math.round(column * (upright ? 0.034 : 0.026)), gap = Math.round(column * 0.03);
    const label = (index: number) => String(visual.sun ? (visual.bars ? visual.bars.peak + 1 : 1) : index + 1);
    const content = (index: number, box: Box) => drawWindow(ctx, tone, box, () => {
        const frame = frames[index];
        if (!frame) return;
        if (visual.sun) drawSunFrame(ctx, tone, frame, visual.bars, box);
        else drawEraFrame(ctx, tone, frame, posters[index] ?? null, box, card.language);
    });
    const marks = (size: number): FilmFrame[] => Array.from({ length: count }, (_, index) => ({ at: lead + index * (size + gap), length: size, label: label(index) }));
    const edge = `MOVIX ${card.year}`;

    if (upright) {
        const rail = Math.round(column * 0.094);
        // Une vue d'époque reste nettement plus large que haute : son texte garde la place de s'écrire en grand à côté de l'affiche.
        const tallest = visual.sun ? 1120 : count <= 2 ? 480 : 430;
        const size = clamp((room - lead * 2 - gap * (count - 1)) / count, 120, tallest);
        const length = lead * 2 + size * count + gap * (count - 1);
        return {
            height: length,
            draw(top) {
                // La bande est dessinée couchée, puis tournée d'un quart de tour.
                ctx.save();
                ctx.translate(left + column, top);
                ctx.rotate(Math.PI / 2);
                drawFilm(ctx, tone, length, column, rail, marks(size), edge);
                ctx.restore();
                for (let index = 0; index < count; index += 1) content(index, { x: left + rail, y: top + lead + index * (size + gap), width: column - rail * 2, height: size });
            },
        };
    }

    const size = (column - lead * 2 - gap * (count - 1)) / count;
    // Trois vues et plus : chacune a la forme d'une affiche. Moins : elles prennent la hauteur qu'on leur laisse.
    const breadth = Math.max(180, Math.min(room, visual.sun || count <= 2 ? 580 : size * 1.5 + 124));
    const rail = Math.round(Math.min(breadth * 0.12, 62));
    return {
        height: breadth,
        draw(top) {
            ctx.save();
            ctx.translate(left, top);
            drawFilm(ctx, tone, column, breadth, rail, marks(size), edge);
            ctx.restore();
            for (let index = 0; index < count; index += 1) content(index, { x: left + lead + index * (size + gap), y: top + rail, width: size, height: breadth - rail * 2 });
        },
    };
}

// ─── La scène aux rideaux ────────────────────────────────────────────────────

/** Du velours plissé : un pli par valeur de `folds`, large en proportion. */
function velvet(ctx: CanvasRenderingContext2D, tone: WrappedPalette, x: number, y: number, width: number, height: number, folds: number[]) {
    const total = folds.reduce((sum, fold) => sum + fold, 0);
    const dark = mix(tone.deep, tone.ink, 0.42), mid = mix(tone.primary, tone.deep, 0.62), bright = mix(tone.primary, tone.light, 0.86);
    let at = x;
    for (const fold of folds) {
        const size = width * fold / total;
        const shade = ctx.createLinearGradient(at, 0, at + size, 0);
        shade.addColorStop(0, dark);
        shade.addColorStop(0.32, mid);
        shade.addColorStop(0.5, bright);
        shade.addColorStop(0.68, mid);
        shade.addColorStop(1, dark);
        ctx.fillStyle = shade;
        ctx.fillRect(at, y, size + 1, height);
        at += size;
    }
}

/** Un gland doré, pendu au lambrequin. */
function tassel(ctx: CanvasRenderingContext2D, tone: WrappedPalette, x: number, y: number, scale: number) {
    const gold = ctx.createLinearGradient(x - 11 * scale, 0, x + 11 * scale, 0);
    gold.addColorStop(0, mix(tone.highlight, tone.ink, 0.5));
    gold.addColorStop(0.5, tone.highlight);
    gold.addColorStop(1, mix(tone.highlight, tone.ink, 0.46));
    ctx.save();
    ctx.fillStyle = gold;
    ctx.fillRect(x - 1.5 * scale, y, 3 * scale, 12 * scale);
    ctx.beginPath();
    ctx.arc(x, y + 17 * scale, 7 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 6 * scale, y + 23 * scale);
    ctx.lineTo(x + 6 * scale, y + 23 * scale);
    ctx.lineTo(x + 11 * scale, y + 52 * scale);
    ctx.lineTo(x - 11 * scale, y + 52 * scale);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

/**
 * Le théâtre du quiz, sur toute l'image : le lambrequin festonné et ses glands
 * en haut (son bord passe à `pelmet`), un rideau de chaque côté, les rayons
 * dorés derrière l'affiche, le plancher à partir de `floor` et la rampe à `apron`.
 */
export function drawStage(ctx: CanvasRenderingContext2D, tone: WrappedPalette, width: number, height: number, pelmet: number, floor: number, apron: number, poster: Box, upright: boolean) {
    const cx = width / 2, cy = poster.y + poster.height / 2;
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, 0, width, height);

    // Le fond de scène : un halo doré, et des rayons qui partent de l'affiche.
    glow(ctx, cx, cy, width * 0.72, tone.highlight, 0.22);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pelmet, width, floor - pelmet);
    ctx.clip();
    ctx.fillStyle = rgba(tone.highlight, 0.075);
    const reach = Math.hypot(width, floor - pelmet);
    for (let index = 0; index < 18; index += 1) {
        const angle = index * Math.PI / 9 + 0.12, spread = Math.PI / 38;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(angle - spread) * reach, cy + Math.sin(angle - spread) * reach);
        ctx.lineTo(cx + Math.cos(angle + spread) * reach, cy + Math.sin(angle + spread) * reach);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();

    // Le plancher : des lames qui fuient vers le fond, une flaque de lumière au pied de l'affiche.
    const boards = ctx.createLinearGradient(0, floor, 0, apron);
    boards.addColorStop(0, mix(tone.highlight, tone.ink, 0.3));
    boards.addColorStop(1, mix(tone.highlight, tone.ink, 0.1));
    ctx.fillStyle = boards;
    ctx.fillRect(0, floor, width, apron - floor);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, floor, width, apron - floor);
    ctx.clip();
    ctx.strokeStyle = rgba(tone.ink, 0.4);
    ctx.lineWidth = 2;
    const vanish = floor - width * 0.5, spread = (apron - vanish) / (floor - vanish);
    for (let index = -14; index <= 14; index += 1) {
        ctx.beginPath();
        ctx.moveTo(cx + index * 44, floor);
        ctx.lineTo(cx + index * 44 * spread, apron);
        ctx.stroke();
    }
    ctx.translate(cx, floor);
    ctx.scale(1, 0.3);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.5);
    pool.addColorStop(0, rgba(tone.highlight, 0.75));
    pool.addColorStop(1, rgba(tone.highlight, 0));
    ctx.fillStyle = pool;
    ctx.fillRect(-width * 0.5, 0, width, width * 0.5);
    ctx.restore();

    // Les deux rideaux, ouverts sur l'affiche.
    const side = clamp(poster.x - (upright ? 70 : 96), 56, width * 0.2);
    const folds = [1, 0.8, 1.15, 0.85, 1.05];
    const drop = floor - pelmet + 14;
    velvet(ctx, tone, 0, pelmet - 4, side, drop, folds);
    velvet(ctx, tone, width - side, pelmet - 4, side, drop, [...folds].reverse());
    const fall = ctx.createLinearGradient(0, pelmet, 0, pelmet + drop);
    fall.addColorStop(0, rgba(tone.ink, 0.08));
    fall.addColorStop(1, rgba(tone.ink, 0.6));
    ctx.fillStyle = fall;
    ctx.fillRect(0, pelmet - 4, side, drop);
    ctx.fillRect(width - side, pelmet - 4, side, drop);
    // Leur ombre sur le fond de scène.
    for (const [from, to] of [[side, side + 80], [width - side, width - side - 80]]) {
        const shade = ctx.createLinearGradient(from, 0, to, 0);
        shade.addColorStop(0, rgba(tone.ink, 0.62));
        shade.addColorStop(1, rgba(tone.ink, 0));
        ctx.fillStyle = shade;
        ctx.fillRect(Math.min(from, to), pelmet, 80, floor - pelmet);
    }

    // L'avant-scène dans le noir, et la rampe : un liseré doré, une rangée de lampes.
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, apron, width, height - apron);
    ctx.fillStyle = rgba(tone.highlight, 0.55);
    ctx.fillRect(0, apron - 3, width, 3);
    const lamps = upright ? 7 : 9, lamp = upright ? 9 : 7;
    for (let index = 0; index < lamps; index += 1) {
        const x = width * (index + 0.5) / lamps;
        glow(ctx, x, apron - lamp * 0.6, lamp * 6, tone.paper, 0.5);
        ctx.beginPath();
        ctx.arc(x, apron, lamp, Math.PI, 0);
        ctx.fillStyle = tone.paper;
        ctx.fill();
    }

    // Le lambrequin : du velours jusqu'à son bord festonné, un galon doré, un gland entre deux festons.
    const scallops = 5, span = width / scallops, depth = upright ? 62 : 44;
    const trace = () => {
        ctx.lineTo(0, pelmet);
        for (let index = 0; index < scallops; index += 1) ctx.quadraticCurveTo((index + 0.5) * span, pelmet + depth * 2, (index + 1) * span, pelmet);
    };
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    trace();
    ctx.lineTo(width, 0);
    ctx.closePath();
    ctx.clip();
    velvet(ctx, tone, 0, 0, width, pelmet + depth, [1, 0.9, 1.1, 0.85, 1, 1.1, 0.9, 1.05, 0.95, 1]);
    const dusk = ctx.createLinearGradient(0, 0, 0, pelmet + depth);
    dusk.addColorStop(0, rgba(tone.ink, 0.74));
    dusk.addColorStop(0.7, rgba(tone.ink, 0.16));
    dusk.addColorStop(1, rgba(tone.ink, 0));
    ctx.fillStyle = dusk;
    ctx.fillRect(0, 0, width, pelmet + depth);
    ctx.restore();
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.beginPath();
    trace();
    ctx.lineWidth = upright ? 10 : 8;
    ctx.strokeStyle = mix(tone.highlight, tone.ink, 0.5);
    ctx.stroke();
    ctx.translate(0, -3);
    ctx.beginPath();
    trace();
    ctx.lineWidth = upright ? 5 : 4;
    ctx.strokeStyle = tone.highlight;
    ctx.stroke();
    ctx.restore();
    for (let index = 1; index < scallops; index += 1) tassel(ctx, tone, index * span, pelmet, upright ? 1 : 0.74);
}

/** L'affiche du n°1 dans son cadre doré, sa pastille à cheval sur le haut. */
export function drawStagePoster(ctx: CanvasRenderingContext2D, tone: WrappedPalette, image: HTMLImageElement | null, badge: string, box: Box) {
    const rim = Math.max(5, box.width * 0.016), radius = box.width * WRAPPED_POSTER_RADIUS_RATIO;
    ctx.save();
    ctx.shadowColor = rgba(tone.highlight, 0.6);
    ctx.shadowBlur = box.width * 0.16;
    drawRoundedRectPath(ctx, box.x - rim, box.y - rim, box.width + rim * 2, box.height + rim * 2, radius + rim);
    const gold = ctx.createLinearGradient(box.x, box.y, box.x + box.width, box.y + box.height);
    gold.addColorStop(0, tone.highlight);
    gold.addColorStop(0.5, mix(tone.highlight, tone.ink, 0.6));
    gold.addColorStop(1, tone.highlight);
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.restore();
    ctx.save();
    drawRoundedRectPath(ctx, box.x, box.y, box.width, box.height, radius);
    ctx.clip();
    ctx.fillStyle = tone.night;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    if (image) drawCanvasImage(ctx, image, box.x, box.y, box.width, box.height, 'cover');
    ctx.restore();

    const size = Math.round(box.width * 0.09);
    const label = fit(ctx, badge, box.width * 0.6, 1, { size, display: true }, 14, 1);
    const pill = { width: label.width + size * 1.3, height: label.cap + size * 0.9 };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = size * 0.5;
    ctx.shadowOffsetY = size * 0.15;
    drawRoundedRectPath(ctx, box.x + (box.width - pill.width) / 2, box.y - pill.height / 2, pill.width, pill.height, pill.height / 2);
    ctx.fillStyle = tone.highlight;
    ctx.fill();
    ctx.restore();
    paint(ctx, label, box.x + box.width / 2, box.y - label.cap / 2, tone.ink, 'center');
}

// ─── L'affiche de la critique ────────────────────────────────────────────────

const LAUREL = wrappedLaurel();
/** L'étoile de la page, dans un carré de 24. */
const STAR = 'M12 1.9l3.1 6.5 7 .9-5.1 4.9 1.3 7L12 17.8l-6.3 3.4 1.3-7L1.9 9.3l7-.9z';

function drawLaurel(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, height: number, mirrored: boolean) {
    const scale = height / LAUREL.height;
    ctx.save();
    ctx.translate(mirrored ? x + LAUREL.width * scale : x, y);
    ctx.scale(mirrored ? -scale : scale, scale);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.lineCap = 'round';
    ctx.stroke(new Path2D(LAUREL.stem));
    for (const leaf of LAUREL.leaves) {
        ctx.save();
        ctx.translate(leaf.x, leaf.y);
        ctx.rotate(leaf.angle * Math.PI / 180);
        ctx.fill(new Path2D(leaf.d));
        ctx.restore();
    }
    ctx.restore();
}

/** L'écusson : le titre entre deux branches de laurier, et ce que le commentaire a reçu. */
function crestPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, visual: WrappedPageQuote, language: string, width: number, column: number, upright: boolean): Part {
    const laurel = upright ? 196 : 128, branch = laurel * LAUREL.width / LAUREL.height, reach = Math.round(laurel * 0.14);
    const room = column - (branch + reach) * 2;
    const title = fit(ctx, visual.crest.toLocaleUpperCase(language), room, 2, { size: upright ? 48 : 34, display: true }, 22, 1.12);
    const echo = visual.echo ? fit(ctx, visual.echo, room, 1, { size: upright ? 30 : 22, weight: 700 }, 15, 1) : null;
    const gap = upright ? 22 : 14, copy = title.height + (echo ? gap + echo.height : 0);
    const height = Math.max(laurel, copy);
    return {
        height,
        draw(top) {
            const middle = top + height / 2, half = Math.max(title.width, echo?.width ?? 0) / 2 + reach;
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = laurel * 0.12;
            paint(ctx, title, width / 2, middle - copy / 2, tone.paper, 'center');
            if (echo) paint(ctx, echo, width / 2, middle - copy / 2 + title.height + gap, tone.highlight, 'center');
            drawLaurel(ctx, tone.highlight, width / 2 - half - branch, middle - laurel / 2, laurel, false);
            drawLaurel(ctx, tone.highlight, width / 2 + half, middle - laurel / 2, laurel, true);
            ctx.restore();
        },
    };
}

function starsPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, width: number, size: number): Part {
    const gap = Math.round(size * 0.3), total = WRAPPED_REVIEW_STARS * size + (WRAPPED_REVIEW_STARS - 1) * gap;
    return {
        height: size,
        draw(top) {
            const star = new Path2D(STAR);
            ctx.save();
            ctx.fillStyle = tone.highlight;
            ctx.shadowColor = rgba(tone.highlight, 0.5);
            ctx.shadowBlur = size * 0.3;
            for (let index = 0; index < WRAPPED_REVIEW_STARS; index += 1) {
                ctx.save();
                ctx.translate((width - total) / 2 + index * (size + gap), top);
                ctx.scale(size / 24, size / 24);
                ctx.fill(star);
                ctx.restore();
            }
            ctx.restore();
        },
    };
}

/** Coupe en lignes aux espaces simples : un mot garde son espace insécable (« mot », mot !). */
function wrapWords(ctx: CanvasRenderingContext2D, words: string[], maxWidth: number): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (!line || ctx.measureText(next).width <= maxWidth) line = next;
        else {
            lines.push(line);
            line = word;
        }
    }
    if (line) lines.push(line);
    return lines;
}

/**
 * La citation, aussi grande que la place le permet : elle rétrécit de
 * `sizes.max` à `sizes.min`, puis s'arrête sur un mot entier, points de
 * suspension avant le guillemet. Les guillemets sont dorés.
 */
function quotePart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, quote: { text: string; open: string; close: string }, width: number, column: number, room: number, sizes: { max: number; min: number }): Part {
    const words = quote.text.split(/[ \t\r\n]+/).filter(Boolean);
    let size = sizes.max, lines: string[] = [], cap = 0, pitch = 0;
    const measure = () => {
        ctx.font = fontString({ size, display: true });
        const tokens = words.length ? [...words] : [''];
        tokens[0] = quote.open + tokens[0];
        tokens[tokens.length - 1] += quote.close;
        lines = wrapWords(ctx, tokens, column);
        cap = ctx.measureText('H').actualBoundingBoxAscent || size * 0.72;
        pitch = Math.round(size * 1.1);
        return cap + (lines.length - 1) * pitch <= room && lines.every(line => ctx.measureText(line).width <= column);
    };
    ctx.save();
    while (!measure() && size > sizes.min) size = Math.max(sizes.min, size - 2);
    const keep = Math.max(1, Math.floor((room - cap) / pitch) + 1);
    if (lines.length > keep) {
        lines = lines.slice(0, keep);
        let last = lines[keep - 1].split(' ');
        while (last.length > 1 && ctx.measureText(`${last.join(' ')}…${quote.close}`).width > column) last = last.slice(0, -1);
        lines[keep - 1] = `${last.join(' ').replace(/[\s.,;:!?…]+$/u, '')}…${quote.close}`;
    }
    // Un mot plus large que l'image (une adresse, un cri) : sa ligne est abrégée.
    lines = lines.map(line => {
        let text = line;
        while (text.length > 1 && ctx.measureText(text === line ? text : `${text}…`).width > column) text = Array.from(text).slice(0, -1).join('');
        return text === line ? line : `${text}…`;
    });
    const font = ctx.font;
    ctx.restore();
    return {
        height: cap + (lines.length - 1) * pitch,
        draw(top) {
            ctx.save();
            ctx.font = font;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = size * 0.24;
            ctx.shadowOffsetY = size * 0.04;
            lines.forEach((line, index) => {
                let body = line;
                const parts: [string, string][] = [];
                if (index === 0 && quote.open && body.startsWith(quote.open)) {
                    parts.push([quote.open, tone.highlight]);
                    body = body.slice(quote.open.length);
                }
                const closing = index === lines.length - 1 && Boolean(quote.close) && body.endsWith(quote.close);
                if (closing) body = body.slice(0, body.length - quote.close.length);
                parts.push([body, tone.paper]);
                if (closing) parts.push([quote.close, tone.highlight]);
                let x = (width - ctx.measureText(line).width) / 2;
                for (const [text, color] of parts) {
                    ctx.fillStyle = color;
                    ctx.fillText(text, x, top + cap + index * pitch);
                    x += ctx.measureText(text).width;
                }
            });
            ctx.restore();
        },
    };
}

/** Sans citation : un chiffre par ligne, le nombre en doré. */
function linesPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, lines: string[], width: number, column: number, room: number, sizes: { max: number; min: number }): Part {
    let size = sizes.max, cap = 0, pitch = 0;
    ctx.save();
    for (;;) {
        ctx.font = fontString({ size, display: true });
        cap = ctx.measureText('H').actualBoundingBoxAscent || size * 0.72;
        pitch = Math.round(size * 1.2);
        if ((cap + (lines.length - 1) * pitch <= room && lines.every(line => ctx.measureText(line).width <= column)) || size <= sizes.min) break;
        size = Math.max(sizes.min, size - 2);
    }
    const font = ctx.font;
    ctx.restore();
    return {
        height: cap + (lines.length - 1) * pitch,
        draw(top) {
            ctx.save();
            ctx.font = font;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = size * 0.24;
            lines.forEach((line, index) => {
                const match = /^([\d\s.,]*\d)(.*)$/u.exec(line);
                let x = (width - ctx.measureText(line).width) / 2;
                for (const [text, color] of match ? [[match[1], tone.highlight], [match[2], tone.paper]] : [[line, tone.paper]]) {
                    ctx.fillStyle = color;
                    ctx.fillText(text, x, top + cap + index * pitch);
                    x += ctx.measureText(text).width;
                }
            });
            ctx.restore();
        },
    };
}

/** « — Pseudo, critique Movix » : le pseudo dans les lettres du titre, le reste en doré. */
function signaturePart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, visual: WrappedPageQuote, name: string | null | undefined, width: number, column: number, size: number): Part {
    const bold = fontString({ size, display: true }), plain = fontString({ size: Math.round(size * 0.92), weight: 600 });
    let who = name?.replace(/\s+/g, ' ').trim() || visual.me;
    ctx.save();
    ctx.font = plain;
    const tail = ctx.measureText(visual.signature[1]).width;
    ctx.font = bold;
    const cap = ctx.measureText('H').actualBoundingBoxAscent || size * 0.72;
    // Un pseudo trop long est abrégé : le « critique Movix » reste entier.
    let letters = Array.from(who);
    while (letters.length > 3 && ctx.measureText(visual.signature[0] + who).width + tail > column) {
        letters = letters.slice(0, -1);
        who = `${letters.join('').trimEnd()}…`;
    }
    const lead = ctx.measureText(visual.signature[0] + who).width;
    ctx.restore();
    return {
        height: cap,
        draw(top) {
            const x = (width - lead - tail) / 2;
            ctx.save();
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = size * 0.3;
            ctx.font = bold;
            ctx.fillStyle = tone.paper;
            ctx.fillText(visual.signature[0] + who, x, top + cap);
            ctx.font = plain;
            ctx.fillStyle = tone.highlight;
            ctx.fillText(visual.signature[1], x + lead, top + cap);
            ctx.restore();
        },
    };
}

/** Le bandeau des chiffres, entre deux filets. Image haute : le nombre au-dessus de son libellé ; carrée : côte à côte. */
function countsPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, counts: WrappedPageQuote['counts'], left: number, column: number, upright: boolean): Part {
    const height = upright ? 176 : 96, cell = column / counts.length;
    return {
        height,
        draw(top) {
            ctx.fillStyle = rgba(tone.paper, 0.22);
            ctx.fillRect(left, top, column, 2);
            ctx.fillRect(left, top + height - 2, column, 2);
            counts.forEach((item, index) => {
                const middle = left + cell * (index + 0.5);
                if (index) {
                    ctx.fillStyle = rgba(tone.paper, 0.18);
                    ctx.fillRect(left + cell * index - 1, top + height * 0.24, 2, height * 0.52);
                }
                const figure = fit(ctx, item.value, cell - 24, 1, { size: upright ? 70 : 48, display: true }, 24, 1);
                if (upright) {
                    const label = fit(ctx, item.label, cell - 24, 2, { size: 24, weight: 600 }, 16, 1.2);
                    const block = figure.height + 20 + label.height, start = top + (height - block) / 2;
                    paint(ctx, figure, middle, start, tone.paper, 'center');
                    paint(ctx, label, middle, start + figure.height + 20, rgba(tone.paper, 0.78), 'center');
                    return;
                }
                const label = fit(ctx, item.label, cell - figure.width - 44, 2, { size: 19, weight: 600 }, 13, 1.2);
                const start = middle - (figure.width + 14 + label.width) / 2;
                paint(ctx, figure, start, top + (height - figure.height) / 2, tone.paper, 'left');
                paint(ctx, label, start + figure.width + 14, top + (height - label.height) / 2, rgba(tone.paper, 0.78), 'left');
            });
        },
    };
}

/**
 * L'affiche de la critique, de haut en bas : l'écusson, les étoiles, la
 * citation (ou les chiffres, un par ligne), la signature, le titre commenté,
 * le bandeau des chiffres. La citation prend la hauteur que les autres laissent.
 */
export function quoteParts(
    ctx: CanvasRenderingContext2D, tone: WrappedPalette, card: { language: string; name?: string | null },
    visual: WrappedPageQuote, width: number, left: number, column: number, room: number, upright: boolean,
): [number, Part][] {
    const gaps = upright ? { stars: 46, body: 64, signature: 58, about: 26, counts: 66 } : { stars: 22, body: 32, signature: 30, about: 16, counts: 30 };
    const crest = crestPart(ctx, tone, visual, card.language, width, column, upright);
    const stars = visual.quote ? starsPart(ctx, tone, width, upright ? 60 : 36) : null;
    const signature = signaturePart(ctx, tone, visual, card.name, width, column, upright ? 42 : 30);
    const aboutBlock = visual.about ? fit(ctx, visual.about, column, 1, { size: upright ? 30 : 22, weight: 600 }, 16, 1) : null;
    const about: Part | null = aboutBlock && { height: aboutBlock.height, draw: top => paint(ctx, aboutBlock, width / 2, top, rgba(tone.paper, 0.76), 'center') };
    const counts = visual.counts.length ? countsPart(ctx, tone, visual.counts, left, column, upright) : null;
    const fixed = crest.height + (stars ? gaps.stars + stars.height : 0) + gaps.body + gaps.signature + signature.height
        + (about ? gaps.about + about.height : 0) + (counts ? gaps.counts + counts.height : 0);
    const space = Math.max(upright ? 160 : 90, room - fixed);
    const body = visual.quote
        ? quotePart(ctx, tone, visual.quote, width, column, space, upright ? { max: 108, min: 44 } : { max: 72, min: 30 })
        : linesPart(ctx, tone, visual.lines, width, column, space, upright ? { max: 96, min: 40 } : { max: 66, min: 28 });
    const parts: [number, Part][] = [[0, crest]];
    if (stars) parts.push([gaps.stars, stars]);
    parts.push([gaps.body, body], [gaps.signature, signature]);
    if (about) parts.push([gaps.about, about]);
    if (counts) parts.push([gaps.counts, counts]);
    return parts;
}

/**
 * Le fond de l'affiche : l'image du titre commenté sur toute l'image, passée
 * en noir et blanc, assombrie, puis teintée aux couleurs de l'ambiance.
 */
export function drawQuoteArt(ctx: CanvasRenderingContext2D, tone: WrappedPalette, image: HTMLImageElement, width: number, height: number) {
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, 0, width, height);
    drawCanvasImage(ctx, image, 0, 0, width, height, 'cover');
    ctx.save();
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = 0.9;
    const tint = ctx.createLinearGradient(0, 0, width * 0.58, height);
    tint.addColorStop(0, tone.primary);
    tint.addColorStop(0.82, tone.deep);
    tint.addColorStop(1, tone.deep);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    // Les ombres de l'affiche : le haut et le bas dans l'encre, un voile sous le texte.
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, rgba(tone.ink, 0.8));
    shade.addColorStop(0.24, rgba(tone.ink, 0.26));
    shade.addColorStop(0.5, rgba(tone.ink, 0.3));
    shade.addColorStop(0.76, rgba(tone.ink, 0.86));
    shade.addColorStop(0.88, rgba(tone.ink, 0.95));
    shade.addColorStop(1, rgba(tone.ink, 0.98));
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
}

// ─── La statuette ────────────────────────────────────────────────────────────

/** Les rendus de la statuette, chargés : la planche de la figure, le socle, et où le teinter. */
export interface WrappedStatueImages {
    asset: WrappedStatuetteAsset;
    figure: HTMLImageElement;
    base: HTMLImageElement;
    mask: HTMLImageElement | null;
}
/** Ce qu'il faut pour peindre le pied de la statuette : tout, sauf la planche de la figure. */
export type WrappedStatueBase = Omit<WrappedStatueImages, 'figure'>;

/** Largeur de la statuette pour une hauteur donnée. */
export function statuetteWidth(statue: Pick<WrappedStatueImages, 'asset'>, height: number): number {
    return height * statue.asset.meta.size[0] / statue.asset.meta.size[1];
}

/** Le socle, sa laque teintée aux couleurs de l'ambiance : la teinte se multiplie à la laque, le masque épargne l'or. */
function tintedBase(tone: WrappedPalette, statue: WrappedStatueBase, width: number, height: number): HTMLCanvasElement | null {
    const sheet = (): [HTMLCanvasElement, CanvasRenderingContext2D] | null => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const pen = canvas.getContext('2d');
        return pen ? [canvas, pen] : null;
    };
    const base = sheet();
    if (!base) return null;
    base[1].drawImage(statue.base, 0, 0, width, height);
    const tint = statue.mask && sheet();
    if (statue.mask && tint) {
        tint[1].fillStyle = mix(tone.primary, tone.light, 0.58);
        tint[1].fillRect(0, 0, width, height);
        tint[1].globalCompositeOperation = 'destination-in';
        tint[1].drawImage(statue.mask, 0, 0, width, height);
        tint[1].drawImage(statue.base, 0, 0, width, height);
        base[1].globalCompositeOperation = 'multiply';
        base[1].globalAlpha = 0.92;
        base[1].drawImage(tint[0], 0, 0);
        tint[0].width = 0;
        tint[0].height = 0;
    }
    return base[0];
}

/** Où se pose une partie de la statuette (`part`, en pixels de son rendu) quand elle tient dans `box`. */
function statuettePart(statue: Pick<WrappedStatueImages, 'asset'>, box: Box, part: readonly number[]): Box {
    const scale = box.height / statue.asset.meta.size[1];
    return { x: box.x + part[0] * scale, y: box.y + part[1] * scale, width: part[2] * scale, height: part[3] * scale };
}

/**
 * Le pied de la statuette dans `box`, sans la figure : le socle teinté et sa
 * plaque gravée (`main` en grand, `sub` dessous en capitales). Le film le
 * peint une fois, puis fait tourner la figure par-dessus.
 */
export function drawStatuetteBase(ctx: CanvasRenderingContext2D, tone: WrappedPalette, statue: WrappedStatueBase, box: Box, main: string, sub: string) {
    const { meta } = statue.asset;
    const plinth = statuettePart(statue, box, meta.base), plaque = statuettePart(statue, box, meta.plaque);

    const base = tintedBase(tone, statue, Math.max(1, Math.ceil(plinth.width)), Math.max(1, Math.ceil(plinth.height)));
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    if (base) {
        ctx.drawImage(base, plinth.x, plinth.y, plinth.width, plinth.height);
        base.width = 0;
        base.height = 0;
    } else ctx.drawImage(statue.base, plinth.x, plinth.y, plinth.width, plinth.height);
    ctx.restore();

    // La gravure : une arête claire sous la lettre, une ombre au-dessus, comme à l'écran.
    const room = plaque.width * (1 - 0.046 * 2), full = plaque.height * 0.4, small = Math.round(plaque.height * 0.17);
    const name = fit(ctx, main, room, 1, { size: Math.round(full), display: true }, Math.round(full * 0.48), 1);
    const line = fit(ctx, sub, room, 1, { size: small, weight: 800, tracking: Math.round(small * 0.16) }, Math.round(small * 0.7), 1);
    const gap = plaque.height * 0.11, top = plaque.y + (plaque.height - name.height - gap - line.height) / 2, middle = plaque.x + plaque.width / 2;
    const edge = Math.max(1, plaque.height * 0.012);
    for (const [block, y] of [[name, top], [line, top + name.height + gap]] as const) {
        paint(ctx, block, middle, y + edge, 'rgba(255,255,255,0.34)', 'center');
        paint(ctx, block, middle, y - edge, 'rgba(0,0,0,0.3)', 'center');
        paint(ctx, block, middle, y, rgba(tone.ink, 0.88), 'center');
    }
}

/**
 * La statuette dans `box` : le socle teinté, sa plaque gravée (`main` en grand,
 * `sub` dessous en capitales) et la figure dorée dans sa pose de repos. La
 * plaque est sous les pieds de la figure : l'ordre des deux ne change rien.
 */
export function drawStatuette(ctx: CanvasRenderingContext2D, tone: WrappedPalette, statue: WrappedStatueImages, box: Box, main: string, sub: string) {
    drawStatuetteBase(ctx, tone, statue, box, main, sub);
    const { meta, sheet } = statue.asset, figure = statuettePart(statue, box, meta.figure);
    const view = wrappedStatuetteFrame(meta.rest, sheet.frames, meta.turn);
    const [cellX, cellY] = wrappedStatuetteCell(view.index, sheet);
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(statue.figure, cellX, cellY, sheet.cell[0], sheet.cell[1], figure.x, figure.y, figure.width, figure.height);
    ctx.restore();
}

/**
 * La salle de la remise du prix, sur toute l'image : le rideau sombre au fond,
 * le faisceau qui tombe sur la statuette, le plancher qui la reflète.
 */
export function drawPrizeRoom(ctx: CanvasRenderingContext2D, tone: WrappedPalette, width: number, height: number, statue: Box) {
    const cx = statue.x + statue.width / 2, ground = statue.y + statue.height, horizon = ground - statue.height * 0.21;
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, 0, width, height);

    // Le rideau du fond : des plis à peine marqués.
    const folds = 13, fold = width / folds;
    for (let index = 0; index < folds; index += 1) {
        const shade = ctx.createLinearGradient(index * fold, 0, (index + 1) * fold, 0);
        shade.addColorStop(0, mix(tone.night, tone.ink, 0.45));
        shade.addColorStop(0.5, mix(tone.primary, tone.night, 0.3));
        shade.addColorStop(1, mix(tone.night, tone.ink, 0.45));
        ctx.fillStyle = shade;
        ctx.fillRect(index * fold, 0, fold + 1, horizon);
    }
    const dusk = ctx.createLinearGradient(0, 0, 0, horizon);
    dusk.addColorStop(0, rgba(tone.ink, 0.6));
    dusk.addColorStop(0.5, rgba(tone.ink, 0.18));
    dusk.addColorStop(1, rgba(tone.ink, 0.46));
    ctx.fillStyle = dusk;
    ctx.fillRect(0, 0, width, horizon);

    // Le faisceau : plusieurs cônes l'un dans l'autre, pour un bord doux.
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let index = 0; index < 10; index += 1) {
        const top = width * (0.03 + index * 0.008), foot = statue.width * (0.6 + index * 0.075);
        const beam = ctx.createLinearGradient(0, 0, 0, ground);
        beam.addColorStop(0, rgba(tone.light, 0.06));
        beam.addColorStop(1, rgba(tone.primary, 0.028));
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(cx - top, 0);
        ctx.lineTo(cx + top, 0);
        ctx.lineTo(cx + foot, ground);
        ctx.lineTo(cx - foot, ground);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
    glow(ctx, cx, statue.y + statue.height * 0.42, statue.height * 0.62, tone.primary, 0.42);

    // Le plancher lisse : il prend la lumière sous le socle, puis se perd dans le noir.
    const floor = ctx.createLinearGradient(0, horizon, 0, Math.min(height, ground + statue.height * 0.3));
    floor.addColorStop(0, mix(tone.primary, tone.ink, 0.3));
    floor.addColorStop(1, tone.ink);
    ctx.fillStyle = floor;
    ctx.fillRect(0, horizon, width, height - horizon);
    ctx.save();
    ctx.translate(cx, ground - statue.height * 0.03);
    ctx.scale(1, 0.16);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, statue.width * 1.25);
    pool.addColorStop(0, rgba(tone.light, 0.5));
    pool.addColorStop(0.5, rgba(tone.primary, 0.2));
    pool.addColorStop(1, rgba(tone.primary, 0));
    ctx.fillStyle = pool;
    ctx.fillRect(-statue.width * 1.25, -statue.width * 1.25, statue.width * 2.5, statue.width * 2.5);
    ctx.restore();
}
