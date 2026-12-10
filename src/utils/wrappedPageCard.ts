/**
 * Image partagée depuis une page du Wrapped. Elle reprend ce que la page montre
 * à l'écran : le tunnel de lumière de l'ambiance autour, et au milieu le dessin
 * de la page (affiches en éventail, panneau à palettes, classement, rayons de
 * genres, bande de pellicule). Cinq pages ont leur propre décor sur toute
 * l'image : la scène aux rideaux, l'affiche de la critique, la salle de la
 * statuette, la façade du cinéma, la piste de la course. Le pseudo en bas, rien
 * d'autre. Story 9:16 ou carré 1:1.
 */
import { wrappedFacadeAsset } from '@/components/wrapped/wrappedFacadeAssets';
import { wrappedStatuetteAsset } from '@/components/wrapped/wrappedStatuetteAssets';
import { wrappedTrackAsset } from '@/components/wrapped/wrappedTrackAssets';
import type { WrappedThemeId } from '@/types/wrapped';
import { ensureShareFonts, loadCanvasImage } from '@/utils/wrappedCanvas';
import { drawRoundedRectPath } from '@/utils/wrappedCanvasLayout';
import { wrappedIntroColors, wrappedIntroFan, wrappedTunnelStops } from '@/utils/wrappedIntro';
import { type Box, type Font, type Part, drawPoster, fit, fontString, glow, paint, rgba } from '@/utils/wrappedPageCardKit';
import { type WrappedFacadeImages, type WrappedTrackImages, WRAPPED_KANA_FONT, drawFacade, drawTrack, drawTrackVerdict, facadeFrame, ticketPart, trackBoard, trackFrame, trackListPart } from '@/utils/wrappedPageCardPlaces';
import { type WrappedStatueImages, drawPrizeRoom, drawQuoteArt, drawStage, drawStagePoster, drawStatuette, quoteParts, statuetteWidth, stripPart } from '@/utils/wrappedPageCardScenes';
import type { WrappedPageFacts, WrappedPageRow } from '@/utils/wrappedPageShare';
import { wrappedStatuetteEngraving } from '@/utils/wrappedStatuette';
import { drawWrappedGrain } from '@/utils/wrappedTexture';
import { type WrappedPalette, wrappedThemePalette } from '@/utils/wrappedTheme';

export type WrappedPageCardFormat = 'story' | 'square';

export const WRAPPED_PAGE_CARD_SIZES: Readonly<Record<WrappedPageCardFormat, Readonly<{ width: number; height: number }>>> = {
    story: { width: 1080, height: 1920 },
    square: { width: 1080, height: 1080 },
};

export interface WrappedPageCard extends WrappedPageFacts {
    year: number;
    theme?: WrappedThemeId | null;
    language: string;
    /** Pseudo du profil ; sans pseudo, l'image ne porte aucun nom. */
    name?: string | null;
    domain: string;
}

/** Les anneaux du tunnel, du centre vers le bord : mêmes familles et même pas qu'à l'écran. */
const RING_KINDS = ['band', 'turn', 'thin', 'band', 'neon', 'turn', 'band'] as const;
/** Chaque anneau est 1,645 fois plus grand que le précédent (sept anneaux pour un grossissement de 32,7). */
const RING_STEP = 1.645;

/** Le décor de l'ouverture : l'encre, puis les anneaux de lumière autour du point `(x, y)`. */
function ground(ctx: CanvasRenderingContext2D, tone: WrappedPalette, theme: WrappedThemeId | null | undefined, width: number, height: number, x: number, y: number, base: number) {
    ctx.fillStyle = tone.ink;
    ctx.fillRect(0, 0, width, height);
    glow(ctx, x, y, Math.max(width, height) * 0.7, tone.deep, 0.3);

    const colors = wrappedIntroColors(theme);
    const deep = colors['--intro-ring-deep'], vivid = colors['--intro-ring-vivid'], light = colors['--intro-ring-light'], core = colors['--intro-ring-core'], turn = colors['--intro-ring-turn'];
    const far = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
    ctx.save();
    ctx.globalAlpha = 0.86;
    for (let index = 0, radius = base; radius * 0.54 < far; index += 1, radius *= RING_STEP) {
        const kind = RING_KINDS[index % RING_KINDS.length];
        const ring = ctx.createRadialGradient(x, y, 0, x, y, radius);
        const stops = wrappedTunnelStops(kind, { deep, vivid, light, core, turn });
        ring.addColorStop(0, stops[0][1]);
        for (const [at, color] of stops) ring.addColorStop(at, color);
        ctx.fillStyle = ring;
        ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
}

/** Voile d'encre en ellipse sous le contenu, comme sous le texte de l'ouverture : les anneaux restent sur les bords. */
function scrim(ctx: CanvasRenderingContext2D, tone: WrappedPalette, x: number, y: number, rx: number, ry: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const veil = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    veil.addColorStop(0, rgba(tone.ink, 0.92));
    veil.addColorStop(0.6, rgba(tone.ink, 0.74));
    veil.addColorStop(1, rgba(tone.ink, 0));
    ctx.fillStyle = veil;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
    ctx.restore();
}

/** Les images déjà chargées : l'affiche du n°1, celles d'une liste, le fond de l'affiche de la critique, la statuette, la façade, la piste. */
type Images = {
    poster: HTMLImageElement | null; list: (HTMLImageElement | null)[]; art: HTMLImageElement | null; statue: WrappedStatueImages | null;
    facade: WrappedFacadeImages | null; track: WrappedTrackImages | null;
};

/** Le mur de l'ouverture : l'affiche n°1 au milieu, les autres en éventail derrière elle. */
function fanPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, images: (HTMLImageElement | null)[], width: number, height: number): Part {
    const slots = wrappedIntroFan(images.length);
    const posterHeight = slots.length > 1 ? height * 0.9 : height, posterWidth = posterHeight * 2 / 3;
    return {
        height,
        draw(top) {
            // Du bord vers le milieu : le n°1 passe devant.
            for (const slot of [...slots].sort((a, b) => Math.abs(b.offset) - Math.abs(a.offset))) {
                const away = Math.abs(slot.offset), scale = 1 - away * 0.15;
                ctx.save();
                ctx.translate(width / 2 + slot.offset * posterWidth * 0.43, top + height / 2 + away * away * posterHeight * 0.025);
                ctx.rotate(slot.offset * 5.5 * Math.PI / 180);
                ctx.globalAlpha = 1 - away * 0.1;
                drawPoster(ctx, tone, images[slot.rank], { x: -posterWidth * scale / 2, y: -posterHeight * scale / 2, width: posterWidth * scale, height: posterHeight * scale });
                ctx.restore();
            }
        },
    };
}

/** Le panneau à palettes : une palette par caractère, un mot par groupe, une ligne tant que ça tient. */
function flapsPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, card: WrappedPageCard, width: number, column: number, tile: number): Part {
    const words = card.value.toLocaleUpperCase(card.language).split(/\s+/).filter(Boolean).map(word => Array.from(word));
    const gap = (size: number) => Math.round(size * 0.1), space = (size: number) => Math.round(size * 0.42);
    const rowWidth = (row: string[][], size: number) => row.reduce((sum, word) => sum + word.length * size * 0.74 + (word.length - 1) * gap(size), 0) + (row.length - 1) * space(size);
    // Deux lignes au plus : on coupe au milieu des mots, puis on rétrécit les palettes.
    const half = Math.ceil(words.length / 2);
    let rows = [words], size = tile;
    if (rowWidth(words, size) > column && words.length > 1) rows = [words.slice(0, half), words.slice(half)];
    while (size > 40 && Math.max(...rows.map(row => rowWidth(row, size))) > column) size -= 4;
    const tileWidth = size * 0.74, rowGap = Math.round(size * 0.16);
    return {
        height: rows.length * size + (rows.length - 1) * rowGap,
        draw(top) {
            ctx.save();
            ctx.font = fontString({ size: Math.round(size * 0.58), display: true });
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            const cap = ctx.measureText('H').actualBoundingBoxAscent || size * 0.5;
            rows.forEach((row, line) => {
                let x = (width - rowWidth(row, size)) / 2;
                const y = top + line * (size + rowGap);
                for (const word of row) {
                    for (const letter of word) {
                        const face = ctx.createLinearGradient(0, y, 0, y + size);
                        face.addColorStop(0, rgba(tone.paper, 0.16));
                        face.addColorStop(0.5, rgba(tone.paper, 0.1));
                        face.addColorStop(0.5, rgba(tone.paper, 0.06));
                        face.addColorStop(1, rgba(tone.paper, 0.1));
                        drawRoundedRectPath(ctx, x, y, tileWidth, size, size * 0.1);
                        ctx.fillStyle = tone.night;
                        ctx.fill();
                        ctx.fillStyle = face;
                        ctx.fill();
                        ctx.fillStyle = tone.paper;
                        ctx.fillText(letter, x + tileWidth / 2, y + size / 2 + cap / 2);
                        // La charnière : le trait sombre qui coupe chaque palette en deux.
                        ctx.fillStyle = rgba(tone.ink, 0.85);
                        ctx.fillRect(x, y + size / 2 - Math.max(1, size * 0.012), tileWidth, Math.max(2, size * 0.024));
                        x += tileWidth + gap(size);
                    }
                    x += space(size) - gap(size);
                }
            });
            ctx.restore();
        },
    };
}

/** Le classement : rang, affiche, titre et durée. Le n°1 porte l'or de l'ambiance. */
function rankPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, rows: WrappedPageRow[], images: (HTMLImageElement | null)[], left: number, column: number, height: number): Part {
    const row = Math.min(height / rows.length, 250), posterHeight = row * 0.84, posterWidth = posterHeight * 2 / 3;
    const numberWidth = row * 0.5, textLeft = left + numberWidth + posterWidth + row * 0.18, textWidth = left + column - textLeft;
    return {
        height: row * rows.length,
        draw(top) {
            rows.forEach((item, index) => {
                const y = top + index * row, middle = y + row / 2;
                const rank = fit(ctx, String(index + 1), numberWidth, 1, { size: Math.round(row * 0.46), display: true }, 20, 1);
                paint(ctx, rank, left, middle - rank.cap / 2, index === 0 ? tone.highlight : rgba(tone.paper, 0.55), 'left');
                drawPoster(ctx, tone, images[index] ?? null, { x: left + numberWidth, y: middle - posterHeight / 2, width: posterWidth, height: posterHeight });
                const title = fit(ctx, item.title, textWidth, 2, { size: Math.round(row * (index === 0 ? 0.25 : 0.21)), display: true }, Math.round(row * 0.15), 1.08);
                const detail = item.detail ? fit(ctx, item.detail, textWidth, 1, { size: Math.round(row * 0.14), weight: 600 }, 16, 1) : null;
                const gap = row * 0.1, block = title.height + (detail ? gap + detail.height : 0);
                paint(ctx, title, textLeft, middle - block / 2, tone.paper, 'left');
                if (detail) paint(ctx, detail, textLeft, middle - block / 2 + title.height + gap, index === 0 ? tone.highlight : rgba(tone.paper, 0.68), 'left');
            });
        },
    };
}

/** Les rayons du vidéoclub : une enseigne néon par genre, un rayon long comme le temps passé. */
function meterPart(ctx: CanvasRenderingContext2D, tone: WrappedPalette, rows: WrappedPageRow[], left: number, column: number, height: number): Part {
    const row = Math.min(height / rows.length, 220), bar = Math.round(row * 0.16);
    return {
        height: row * rows.length,
        draw(top) {
            rows.forEach((item, index) => {
                const y = top + index * row;
                const detail = item.detail ? fit(ctx, item.detail, column * 0.3, 1, { size: Math.round(row * 0.2), weight: 800 }, 16, 1) : null;
                const name = fit(ctx, item.title, column - (detail ? detail.width + row * 0.2 : 0), 1, { size: Math.round(row * (index === 0 ? 0.34 : 0.28)), display: true }, Math.round(row * 0.16), 1);
                const base = y + row * 0.5;
                ctx.save();
                ctx.shadowColor = rgba(index === 0 ? tone.highlight : tone.light, 0.85);
                ctx.shadowBlur = row * 0.16;
                paint(ctx, name, left, base - name.cap, index === 0 ? tone.highlight : tone.light, 'left');
                ctx.restore();
                if (detail) paint(ctx, detail, left + column, base - detail.cap, rgba(tone.paper, 0.78), 'right');
                const length = Math.max(bar, column * Math.min(1, Math.max(0, item.share ?? 0)));
                drawRoundedRectPath(ctx, left, base + row * 0.12, column, bar, bar / 2);
                ctx.fillStyle = rgba(tone.paper, 0.1);
                ctx.fill();
                const fill = ctx.createLinearGradient(left, 0, left + length, 0);
                fill.addColorStop(0, tone.primary);
                fill.addColorStop(1, index === 0 ? tone.highlight : tone.light);
                drawRoundedRectPath(ctx, left, base + row * 0.12, length, bar, bar / 2);
                ctx.fillStyle = fill;
                ctx.fill();
            });
        },
    };
}

function drawPageCard(ctx: CanvasRenderingContext2D, card: WrappedPageCard, format: WrappedPageCardFormat, images: Images) {
    const { width, height } = WRAPPED_PAGE_CARD_SIZES[format];
    const tone = wrappedThemePalette(card.theme);
    const story = format === 'story';
    const margin = story ? 96 : 72, column = width - margin * 2;
    // Sans leur rendu, la statuette, la façade et la piste ne se dessinent pas : l'image garde le texte seul.
    const bare = (card.visual?.kind === 'statuette' && !images.statue) || (card.visual?.kind === 'facade' && !images.facade) || (card.visual?.kind === 'track' && !images.track);
    const visual = bare ? undefined : card.visual;
    const poster = visual ? null : images.poster;
    // L'or est réservé au n°1 : une page qui montre une affiche parle de lui.
    const accent = poster ? tone.highlight : tone.light;

    // En-tête et pied : la marque en haut, le pseudo et l'adresse du site en bas.
    const headerTop = story ? 96 : 68;
    const mark = fit(ctx, 'MOVIX', 320, 1, { size: story ? 40 : 34, display: true }, 24, 1);
    const tag = fit(ctx, `WRAPPED ${card.year}`, width / 2, 1, { size: story ? 24 : 20, weight: 800, tracking: story ? 5 : 4 }, 14, 1);
    const footerBase = height - (story ? 96 : 64);
    const domain = fit(ctx, card.domain, width * 0.4, 1, { size: story ? 24 : 20, weight: 800, tracking: 1 }, 14, 1);
    const name = card.name ? fit(ctx, card.name, column - domain.width - 48, 1, { size: story ? 34 : 28, weight: 700 }, 18, 1) : null;
    const contentTop = headerTop + mark.cap + (story ? 96 : 52);
    const contentBottom = footerBase - (story ? 110 : 66);
    const available = contentBottom - contentTop;
    /** Hauteur où centrer le contenu : une scène qui pose son plancher en bas en laisse moins. */
    let room = available;

    const text = (value: string, lines: number, font: Font, min: number, color: string | CanvasGradient, leading = 1.04): Part => {
        const block = fit(ctx, value, column, lines, font, min, leading);
        return { height: block.height, draw: top => paint(ctx, block, width / 2, top, color, 'center') };
    };
    const kickerSize = story ? 32 : 24, captionSize = story ? 36 : 28;
    const kicker = () => text(card.kicker.toLocaleUpperCase(card.language), 2, { size: kickerSize, weight: 800, tracking: Math.round(kickerSize * 0.2) }, Math.round(kickerSize * 0.75), accent, 1.3);
    const caption = () => card.caption ? text(card.caption, 2, { size: captionSize, weight: 600 }, Math.round(captionSize * 0.75), rgba(tone.paper, 0.74), 1.3) : null;
    const value = (size: number, min: number, lines: number) => text(card.value, lines, { size, display: true }, min, tone.paper);

    // Les morceaux de l'image, de haut en bas, et l'écart au-dessus de chacun.
    const parts: [number, Part][] = [];
    const add = (gap: number, part: Part | null) => { if (part) parts.push([parts.length ? gap : 0, part]); };
    const used = () => parts.reduce((sum, [gap, part]) => sum + gap + part.height, 0);
    /** Carré : un dessin à droite, le texte à gauche. */
    let sideways: { draw: () => void; copy: [number, Part][] } | null = null;
    /** Le décor d'une page, à la place du tunnel ; il reçoit le haut de chaque morceau empilé. */
    let backdrop: ((tops: number[]) => void) | null = null;
    const leftText = (side: number) => (content: string, lines: number, font: Font, min: number, color: string, leading = 1.04): Part => {
        const block = fit(ctx, content, side, lines, font, min, leading);
        return { height: block.height, draw: top => paint(ctx, block, margin, top, color, 'left') };
    };

    if (visual?.kind === 'fan') {
        // L'ouverture : le mur d'affiches, « Mon année » puis l'année en très grand, comme à l'écran.
        const title = text(card.kicker, 1, { size: story ? 104 : 72, display: true }, 40, tone.paper);
        const yearSize = story ? 330 : 220;
        const block = fit(ctx, card.value, column, 1, { size: yearSize, display: true }, 80, 1);
        const year: Part = {
            height: block.height,
            draw(top) {
                const shade = ctx.createLinearGradient(0, top, 0, top + block.height);
                shade.addColorStop(0, tone.paper);
                shade.addColorStop(1, `rgb(${wrappedIntroColors(card.theme)['--intro-year-rgb']})`);
                paint(ctx, block, width / 2, top, shade, 'center');
            },
        };
        const line: Part = { height: 6, draw(top) { ctx.fillStyle = tone.light; ctx.fillRect(width / 2 - 70, top, 140, 6); } };
        const last = caption();
        const below = title.height + 34 + line.height + 34 + year.height + (last ? 40 + last.height : 0);
        add(0, fanPart(ctx, tone, images.list, width, Math.max(260, Math.min(story ? 760 : 380, available - below - (story ? 90 : 44)))));
        add(story ? 90 : 44, title);
        add(34, line);
        add(34, year);
        add(40, last);
    } else if (visual?.kind === 'flaps') {
        add(0, kicker());
        add(story ? 64 : 44, flapsPart(ctx, tone, card, width, column, story ? 250 : 170));
        add(story ? 60 : 40, caption());
    } else if (visual?.kind === 'rank' || visual?.kind === 'meter') {
        const head = kicker(), gap = story ? 76 : 40;
        add(0, head);
        add(gap, visual.kind === 'rank'
            ? rankPart(ctx, tone, visual.rows, images.list, margin, column, available - head.height - gap)
            : meterPart(ctx, tone, visual.rows, margin, column, available - head.height - gap));
    } else if (visual?.kind === 'facade' && images.facade) {
        // La façade du cinéma : son enseigne est le titre de l'image ; le libellé dans le ciel, le ticket du jour record sur la chaussée.
        const place = images.facade, facade = visual;
        const frame = facadeFrame(place.meta, width, height, story ? 1006 : 500);
        add(0, kicker());
        add(Math.round(captionSize * 0.8), caption());
        const copy = used();
        const ticket = facade.ticket ? ticketPart(ctx, tone, facade.ticket, card.language, width / 2, story ? 580 : 400) : null;
        // Le ticket se cale en bas ; sans ticket, un morceau vide garde le texte en haut.
        add(Math.max(story ? 60 : 30, available - copy - (ticket?.height ?? 0)), ticket ?? { height: 0, draw: () => undefined });
        backdrop = tops => {
            drawFacade(ctx, tone, place, facade, card.language, frame, width, height);
            // Carré : le texte passe devant le haut de la façade, un voile d'encre l'en détache.
            if (!story) scrim(ctx, tone, width / 2, tops[0] + copy / 2, width * 0.5, copy * 1.5);
        };
    } else if (visual?.kind === 'track' && images.track) {
        // La piste à la photo-finish : le verdict sous le tableau du portique, le classement devant la ligne d'arrivée.
        const place = images.track, track = visual;
        const frame = trackFrame(place.meta, width, height, story ? 250 : 134);
        const board = trackBoard(place.meta, frame);
        const list = story && track.runners.length > 1 ? trackListPart(ctx, tone, track.runners, margin, column, 42) : null;
        // Le verdict tient sa place du tableau, pas de la pile.
        add(0, { height: 0, draw: () => { drawTrackVerdict(ctx, tone, card.kicker.toLocaleUpperCase(card.language), track, board, kickerSize); } });
        if (list) add(available - list.height, list);
        backdrop = tops => {
            drawTrack(ctx, tone, place, track, frame, width, height, story ? 46 : 40);
            if (!list) return;
            // Le sol est clair devant la ligne d'arrivée : un voile d'encre sous le classement.
            const from = tops[1] - 44;
            const veil = ctx.createLinearGradient(0, from, 0, height);
            veil.addColorStop(0, rgba(tone.ink, 0));
            veil.addColorStop(Math.min(1, 56 / (height - from)), rgba(tone.ink, 0.84));
            veil.addColorStop(1, rgba(tone.ink, 0.92));
            ctx.fillStyle = veil;
            ctx.fillRect(0, from, width, height - from);
        };
    } else if (visual?.kind === 'strip') {
        // La bande de pellicule : debout sur l'image haute, couchée sur le carré.
        const head = kicker(), gap = story ? 60 : 34;
        add(0, head);
        add(gap, stripPart(ctx, tone, card, visual, images.list, margin, column, available - head.height - gap, story));
    } else if (visual?.kind === 'curtains') {
        // La scène du quiz, rideau ouvert : le libellé sur le lambrequin, l'affiche du n°1 dans son cadre doré.
        const apron = footerBase - (story ? 58 : 44), floor = apron - (story ? 120 : 76);
        room = floor - (story ? 34 : 22) - contentTop;
        const head = text(card.kicker.toLocaleUpperCase(card.language), 2, { size: kickerSize, weight: 800, tracking: Math.round(kickerSize * 0.2) }, Math.round(kickerSize * 0.75), tone.highlight, 1.3);
        const title = value(story ? 100 : 60, 40, 2), last = caption();
        const drop = story ? 190 : 122, titleGap = story ? 64 : 34, captionGap = story ? 30 : 18;
        const posterHeight = Math.max(260, Math.min(story ? 820 : 430, room - head.height - drop - titleGap - title.height - (last ? captionGap + last.height : 0)));
        const frame = (top: number): Box => ({ x: (width - posterHeight * 2 / 3) / 2, y: top, width: posterHeight * 2 / 3, height: posterHeight });
        add(0, head);
        add(drop, { height: posterHeight, draw: top => drawStagePoster(ctx, tone, images.poster, visual.badge, frame(top)) });
        add(titleGap, title);
        add(captionGap, last);
        backdrop = tops => drawStage(ctx, tone, width, height, tops[0] + head.height + (story ? 46 : 28), floor, apron, frame(tops[1]), story);
    } else if (visual?.kind === 'quote') {
        // L'affiche de la critique : l'image du titre commenté au fond, quand elle a pu être chargée.
        for (const [gap, part] of quoteParts(ctx, tone, card, visual, width, margin, column, available, story)) add(gap, part);
        const art = images.art;
        if (art) backdrop = () => drawQuoteArt(ctx, tone, art, width, height);
    } else if (visual?.kind === 'statuette' && images.statue) {
        // La statuette sous son faisceau, sa plaque gravée au pseudo.
        const statue = images.statue;
        const engraved = wrappedStatuetteEngraving(card.name).name ?? visual.award, plaque = visual.plaque.toLocaleUpperCase(card.language);
        const trophy = (box: Box) => drawStatuette(ctx, tone, statue, box, engraved, plaque);
        if (story) {
            const head = kicker(), title = value(124, 60, 2), last = caption();
            const copy = head.height + 40 + title.height + (last ? 36 + last.height : 0), gap = 64;
            const size = Math.max(480, Math.min(1080, available - copy - gap));
            const box = (top: number): Box => ({ x: (width - statuetteWidth(statue, size)) / 2, y: top, width: statuetteWidth(statue, size), height: size });
            add(0, head);
            add(40, title);
            add(36, last);
            add(gap, { height: size, draw: top => trophy(box(top)) });
            backdrop = tops => drawPrizeRoom(ctx, tone, width, height, box(tops[tops.length - 1]));
        } else {
            const size = Math.min(available, 760), box: Box = { x: width - margin - 24 - statuetteWidth(statue, size), y: contentTop + (available - size) / 2, width: statuetteWidth(statue, size), height: size };
            const write = leftText(box.x - 44 - margin);
            sideways = { draw: () => trophy(box), copy: [[0, write(card.kicker.toLocaleUpperCase(card.language), 2, { size: 24, weight: 800, tracking: 5 }, 18, accent, 1.3)], [30, write(card.value, 3, { size: 84, display: true }, 36, tone.paper)]] };
            if (card.caption) sideways.copy.push([30, write(card.caption, 2, { size: 28, weight: 600 }, 21, rgba(tone.paper, 0.74), 1.3)]);
            backdrop = () => drawPrizeRoom(ctx, tone, width, height, box);
        }
    } else if (poster && !story) {
        // Carré : l'affiche à droite, le texte à gauche.
        const posterHeight = Math.min(available, 560), posterWidth = posterHeight * 2 / 3;
        const box = { x: width - margin - posterWidth, y: contentTop + (available - posterHeight) / 2, width: posterWidth, height: posterHeight };
        const write = leftText(box.x - 56 - margin);
        sideways = { draw: () => drawPoster(ctx, tone, poster, box), copy: [[0, write(card.kicker.toLocaleUpperCase(card.language), 2, { size: 24, weight: 800, tracking: 5 }, 18, accent, 1.3)], [30, write(card.value, 3, { size: 88, display: true }, 40, tone.paper)]] };
        if (card.caption) sideways.copy.push([30, write(card.caption, 2, { size: 28, weight: 600 }, 21, rgba(tone.paper, 0.74), 1.3)]);
    } else if (poster) {
        const copy = [kicker(), value(112, 56, 2), caption()];
        const below = copy.reduce((sum, part) => sum + (part ? part.height + 40 : 0), 0);
        const posterHeight = Math.max(420, Math.min(860, available - below - 60));
        const posterWidth = posterHeight * 2 / 3;
        add(0, { height: posterHeight, draw: top => drawPoster(ctx, tone, poster, { x: (width - posterWidth) / 2, y: top, width: posterWidth, height: posterHeight }) });
        add(84, copy[0]);
        add(36, copy[1]);
        add(38, copy[2]);
    } else {
        add(0, kicker());
        add(Math.round(kickerSize * 1.2), value(story ? 168 : 132, story ? 72 : 56, 3));
        add(Math.round(captionSize * 1.1), caption());
    }

    const stack = sideways ? sideways.copy : parts;
    const total = stack.reduce((sum, [gap, part]) => sum + gap + part.height, 0);
    const start = contentTop + Math.max(0, (room - total) / 2);
    const middle = sideways ? height / 2 : start + total / 2;
    const tops: number[] = [];
    for (let index = 0, top = start; index < stack.length; index += 1) {
        top += stack[index][0];
        tops.push(top);
        top += stack[index][1].height;
    }

    if (backdrop) backdrop(tops);
    else {
        // Le tunnel autour, puis un voile d'encre sous le contenu.
        // Le pas des anneaux est réglé pour qu'un ruban large encadre le contenu : il passe près des bords de l'image.
        ground(ctx, tone, card.theme, width, height, width / 2, middle, width * (story ? 0.2 : 0.116));
        if (story) scrim(ctx, tone, width / 2, middle, width * 0.74, total * 0.5 + 240);
        else scrim(ctx, tone, width / 2, middle, width * 0.56, height * 0.56);
    }
    // Le grain sur tout le décor.
    drawWrappedGrain(ctx, width, height, 0.07, story ? 21 : 23);

    // Bandeaux sombres sous l'en-tête et le pied : la marque et le pseudo se lisent sur les anneaux.
    for (const [from, to] of [[0, contentTop], [height, footerBase - 90]] as const) {
        const band = ctx.createLinearGradient(0, from, 0, to);
        band.addColorStop(0, rgba(tone.ink, 0.82));
        band.addColorStop(1, rgba(tone.ink, 0));
        ctx.fillStyle = band;
        ctx.fillRect(0, Math.min(from, to), width, Math.abs(to - from));
    }
    paint(ctx, mark, margin, headerTop, tone.paper, 'left');
    paint(ctx, tag, width - margin, headerTop + mark.cap - tag.cap, tone.light, 'right');
    sideways?.draw();
    stack.forEach(([, part], index) => part.draw(tops[index]));
    paint(ctx, domain, width - margin, footerBase - domain.cap, rgba(tone.paper, 0.7), 'right');
    if (name) paint(ctx, name, margin, footerBase - name.cap, tone.paper, 'left');
}

export async function generateWrappedPageCard(card: WrappedPageCard, format: WrappedPageCardFormat): Promise<Blob> {
    const visual = card.visual;
    const sources = visual?.kind === 'fan' ? visual.posters
        : visual?.kind === 'rank' ? visual.rows.map(row => row.poster ?? null)
        : visual?.kind === 'strip' ? visual.frames.map(frame => frame.poster ?? null) : [];
    // Une affiche qui ne charge pas laisse sa place vide : l'image sort quand même.
    const load = (src: string | null | undefined) => src ? loadCanvasImage(src).catch(() => null) : Promise.resolve(null);
    // Le fond de la critique suit la forme de l'image : l'affiche du titre en hauteur, sa photo large en carré.
    const art = visual?.kind !== 'quote' ? null : format === 'story' ? visual.art?.tall ?? visual.art?.wide : visual.art?.wide ?? visual.art?.tall;
    // La statuette du profil : la planche que la page a déjà chargée pour cet écran.
    const asset = visual?.kind === 'statuette' ? wrappedStatuetteAsset(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, visual.persona) : null;
    const statue = (async (): Promise<WrappedStatueImages | null> => {
        if (!asset) return null;
        const [figure, base, mask] = await Promise.all([load(asset.figure), load(asset.base), load(asset.mask)]);
        return figure && base ? { asset, figure, base, mask } : null;
    })();
    // La façade : la vue haute du rendu pour les deux formats (le carré en montre le milieu).
    const facadeAsset = visual?.kind === 'facade' ? wrappedFacadeAsset(1080, 1920, 1) : null;
    const facade = (async (): Promise<WrappedFacadeImages | null> => {
        if (!facadeAsset || visual?.kind !== 'facade') return null;
        // Les kana de l'enseigne verticale : la police de la page si elle est déclarée, sinon celle du système.
        const kana = document.fonts.load(`700 20px ${WRAPPED_KANA_FONT}`, 'ムービックス').catch(() => []);
        const [base, glow, lights, ...posters] = await Promise.all([load(facadeAsset.base), load(facadeAsset.glow), load(facadeAsset.lights), ...visual.posters.map(load), kana.then(() => null)]);
        return base ? { meta: facadeAsset.meta, base, glow, lights, posters } : null;
    })();
    // La piste : la caméra portrait pour l'image haute, la caméra paysage pour le carré.
    const trackAsset = visual?.kind === 'track' ? wrappedTrackAsset(format === 'story' ? 'tall' : 'wide') : null;
    const track = (async (): Promise<WrappedTrackImages | null> => {
        if (!trackAsset || visual?.kind !== 'track') return null;
        const [plate, ...posters] = await Promise.all([load(trackAsset.image), ...visual.runners.map(runner => load(runner.poster))]);
        return plate ? { meta: trackAsset.meta, plate, posters } : null;
    })();
    // Sans le rendu de la piste, l'image retombe sur l'affiche du gagnant.
    const featured = !visual || visual.kind === 'curtains' || (visual.kind === 'track' && !trackAsset);
    const [, poster, backdrop, trophy, front, lanes, ...list] = await Promise.all([
        ensureShareFonts(), load(featured ? card.poster : null), load(art), statue, facade, track, ...sources.map(load),
    ]);
    const { width, height } = WRAPPED_PAGE_CARD_SIZES[format];
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    drawPageCard(ctx, card, format, { poster, list, art: backdrop, statue: trophy, facade: front, track: lanes });
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
        // Rend tout de suite la mémoire du canevas, comme les images récap.
        canvas.width = 0;
        canvas.height = 0;
        if (blob) resolve(blob);
        else reject(new Error('Canvas export failed'));
    }, 'image/png'));
}
