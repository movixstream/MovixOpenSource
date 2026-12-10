/**
 * Plan 3 du film : « Mon n° 1 ». La scène aux rideaux de la page « Devine ton
 * numéro 1 » (rendu en couches, `wrappedCurtainsAssets.ts`), cadrée sur la travée
 * du milieu. Le rideau s'ouvre sur les 24 images de la page ; ici l'affiche du
 * n° 1 attend derrière lui : elle se découvre dans la fente, puis le projecteur
 * s'allume sur le temps et le titre tombe sous la scène.
 * Les mélanges sont ceux de `wrappedCurtains.css` : velours gris multiplié par la
 * couleur de l'ambiance, cadre de scène tel quel, gloire d'or en mode « écran ».
 * Devant la scène, le sol verni renvoie son image : le bas du cadre n'est pas noir.
 */
import { wrappedCurtainsAsset } from '@/components/wrapped/wrappedCurtainsAssets';
import { drawCanvasImage } from '@/utils/wrappedCanvasLayout';
import type { WrappedCurtainsMeta } from '@/utils/wrappedCurtains';
import { fit, mix, paint, rgba, type Block } from '@/utils/wrappedPageCardKit';
import { WRAPPED_POSTER_RADIUS_RATIO } from '@/utils/wrappedPosterGeometry';
import { formatWrappedDuration, wrappedImageUrl } from '@/utils/wrappedPresentation';
import { H, W, breathe, canBlur, drawRoundedRectPath, ease, halo, lerp, pictureSize, pulse, release, rgbOf, shade, sheet, slam, span, veil, vignette, wobble, type Decoded, type Env, type Plan, type Sheet } from './kit';

export function createCurtainPlan(): Plan {
    const T0 = 10, OPEN_AT = 10.25, OPEN_END = 10.9, GLORY_AT = 10.5, TITLE_AT = 11, END = 14;
    /** Le cadrage : un pixel du rendu en fait 1,26 à l'image, et le bord du plancher (x 1400, y 1320 du rendu) reste au point (540, 1470). */
    const SCALE = 1.26, PIN = { render: [1400, 1320], screen: [W / 2, 1470] } as const;
    /** Le calque de l'affiche : pixels par pixel du rendu, sur une toile de 1080 de large. */
    const DENSITY = 1.4;
    /** Marge autour de ce que voit la caméra, en pixels de l'image : ses secousses n'en sortent pas. */
    const SLACK = 16;
    /** L'affiche dans la travée (pixels du rendu) : sa largeur, et son haut sous le bord de la travée. */
    const POSTER = { width: 340, drop: 34 };
    /** Dernière ligne du plancher dans le rendu : l'axe du reflet. Puis la hauteur du reflet et sa marge, en pixels de l'image. */
    const EDGE = 1322, MIRROR = 440, MARGIN = 48;
    /** Le titre du plan sur le lambrequin : son milieu, en pixels du rendu (les festons commencent vers 524). */
    const HEAD_Y = 466;

    /** Un morceau du rendu gardé en mémoire, et où il se pose (pixels du rendu). */
    interface Piece { canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number }

    let meta: WrappedCurtainsMeta;
    /** Le cadre de scène et le lambrequin : seulement la partie que la caméra peut voir. */
    let stage: Piece | null = null, pelmet: Piece | null = null;
    let closed: HTMLCanvasElement | null = null, open: HTMLCanvasElement | null = null, glory: HTMLCanvasElement | null = null;
    /** Les images de l'ouverture, teintées, et pour chacune la fente entre les deux pans (le contour de ce qu'on voit de la scène). */
    let film: HTMLCanvasElement[] = [], gaps: Path2D[] = [];
    let poster: HTMLCanvasElement | null = null;
    let hang: Sheet | null = null, mask: Sheet | null = null;
    /** Pixels du calque de l'affiche par pixel du rendu : `DENSITY`, à la finesse de la toile. */
    let fine = DENSITY;
    /** Le plan entier, dessiné à part pour pouvoir le renvoyer dans le sol ; puis le pli (haut de l'axe + image retournée), le reflet flouté, et la petite toile du flou de secours. */
    let shot: Sheet | null = null, fold: Sheet | null = null, mirror: Sheet | null = null, dim: Sheet | null = null;
    let head: Block, title: Block, hours: Block;

    type Area = readonly [number, number, number, number];

    /**
     * Le morceau `area` d'une image (ses pixels), réduit de `sharp`. Avec une
     * couleur : du velours gris, multiplié par la couleur de l'ambiance ; `cut`
     * garde alors sa transparence.
     */
    function velvet(image: Decoded | HTMLCanvasElement, color: string | null, cut = false, area: Area = [0, 0, ...pictureSize(image)], sharp = 1): HTMLCanvasElement {
        const [left, top, wide, tall] = area;
        const width = Math.max(1, Math.round(wide * sharp)), height = Math.max(1, Math.round(tall * sharp));
        const layer = sheet(width, height), pen = layer.ctx;
        pen.drawImage(image, left, top, wide, tall, 0, 0, width, height);
        if (color) {
            pen.globalCompositeOperation = 'multiply';
            pen.fillStyle = color;
            pen.fillRect(0, 0, width, height);
            if (cut) {
                pen.globalCompositeOperation = 'destination-in';
                pen.drawImage(image, left, top, wide, tall, 0, 0, width, height);
            }
        }
        return layer.canvas;
    }

    /**
     * Ce que la caméra peut voir d'une image posée sur `box` (pixels du rendu) :
     * elle ne quitte jamais la travée du milieu, garder le reste du rendu ne
     * servirait à rien. `view` : la zone vue, en pixels du rendu.
     */
    function seen(image: Decoded, box: Area, view: Area, color: string | null, sharp: number): Piece | null {
        const x = Math.max(box[0], view[0]), y = Math.max(box[1], view[1]);
        const width = Math.min(box[0] + box[2], view[0] + view[2]) - x, height = Math.min(box[1] + box[3], view[1] + view[3]) - y;
        if (!(width > 0) || !(height > 0)) return null;
        const [wide, tall] = pictureSize(image), rx = wide / box[2], ry = tall / box[3];
        return { canvas: velvet(image, color, Boolean(color), [(x - box[0]) * rx, (y - box[1]) * ry, width * rx, height * ry], sharp), x, y, width, height };
    }

    /**
     * La fente d'une image de l'ouverture. Le velours est beige et clair, la scène
     * derrière lui noire ou d'un gris bleuté (le faisceau, la flaque de lumière) :
     * sur chaque ligne, la fente est la plus longue suite de points « pas du velours »
     * qui passe par le milieu. Un filtre médian sur sept lignes lisse ses bords.
     * On n'en garde que le contour : vingt-quatre toiles de plus pèseraient plus
     * de vingt mégaoctets, pour une demi-seconde de film.
     */
    function gapOf(pixels: Uint8ClampedArray, width: number, height: number): Path2D {
        const left = new Int16Array(height).fill(-1), right = new Int16Array(height).fill(-1);
        const from = Math.round(width * 0.08), to = Math.round(width * 0.92), core = [width * 0.4, width * 0.6];
        for (let y = 0; y < height; y += 1) {
            let best = 0, bestFrom = -1, run = 0, start = 0;
            for (let x = from; x <= to; x += 1) {
                const at = (y * width + x) * 4, r = pixels[at], b = pixels[at + 2];
                const cloth = x < to && r - b > 6 && 0.299 * r + 0.587 * pixels[at + 1] + 0.114 * b >= 22;
                if (!cloth && x < to) {
                    if (!run) start = x;
                    run += 1;
                } else {
                    if (run > best && start <= core[1] && start + run >= core[0]) { best = run; bestFrom = start; }
                    run = 0;
                }
            }
            if (best >= 3) { left[y] = bestFrom; right[y] = bestFrom + best; }
        }
        const median = (edge: Int16Array) => {
            const out = new Int16Array(height).fill(-1);
            for (let y = 0; y < height; y += 1) {
                const near: number[] = [];
                for (let other = Math.max(0, y - 3); other <= Math.min(height - 1, y + 3); other += 1) if (edge[other] >= 0) near.push(edge[other]);
                if (near.length >= 4) out[y] = near.sort((a, b) => a - b)[near.length >> 1];
            }
            return out;
        };
        const a = median(left), b = median(right);
        const outline = new Path2D();
        const row = (y: number) => y >= 0 && y < height && a[y] >= 0 && b[y] > a[y];
        for (let y = 0; y < height; y += 1) {
            if (!row(y) || row(y - 1)) continue;
            // Une suite de lignes ouvertes : on descend par le bord gauche, on remonte par le droit, d'un milieu de ligne au suivant.
            let last = y;
            while (row(last + 1)) last += 1;
            outline.moveTo(a[y], y);
            for (let line = y; line <= last; line += 1) outline.lineTo(a[line], line + 0.5);
            outline.lineTo(a[last], last + 1);
            outline.lineTo(b[last], last + 1);
            for (let line = last; line >= y; line -= 1) outline.lineTo(b[line], line + 0.5);
            outline.lineTo(b[y], y);
            outline.closePath();
        }
        return outline;
    }

    function posterSheet(env: Env, name: string, image: HTMLImageElement | null): HTMLCanvasElement {
        const width = 608, height = 912, sharp = Math.min(1, env.density);
        const layer = sheet(Math.round(width * sharp), Math.round(height * sharp)), pen = layer.ctx;
        pen.scale(layer.canvas.width / width, layer.canvas.height / height);
        drawRoundedRectPath(pen, 0, 0, width, height, width * WRAPPED_POSTER_RADIUS_RATIO);
        pen.clip();
        pen.fillStyle = env.tone.night;
        pen.fillRect(0, 0, width, height);
        if (image) drawCanvasImage(pen, image, 0, 0, width, height, 'cover');
        else {
            const block = fit(pen, name, width * 0.8, 4, { size: 76, display: true }, 44, 1.1);
            paint(pen, block, width / 2, (height - block.height) / 2, rgba(env.tone.paper, 0.86), 'center');
        }
        return layer.canvas;
    }

    async function prepare(env: Env) {
        const asset = wrappedCurtainsAsset(false);
        if (!asset) throw new Error('rideau : rendu absent');
        meta = asset.meta;
        const item = env.data.topContent[0];
        if (!item) throw new Error('rideau : pas de numéro 1 dans les données');
        // Les trois grandes images (le cadre, le lambrequin, la bande des 24 images) se décodent hors du fil de la page.
        const big = async (src: string): Promise<Decoded | null> => await env.bitmap(src) ?? await env.load(src);
        const [stageImage, pelmetImage, closedImage, openImage, sprite, gloryImage, art] = await Promise.all([
            big(asset.stage), big(asset.pelmet), env.load(asset.closed), env.load(asset.open), big(asset.sprite), env.load(asset.glory), env.load(wrappedImageUrl(item.poster_path, 'w500')),
        ]);
        if (!stageImage || !pelmetImage || !closedImage || !openImage || !sprite || !gloryImage) {
            release(stageImage, pelmetImage, sprite);
            throw new Error('rideau : image absente');
        }
        dispose();
        try {
            await build(env, { stageImage, pelmetImage, closedImage, openImage, sprite, gloryImage });
        } finally {
            // Elles n'ont servi qu'à peindre les calques.
            release(stageImage, pelmetImage, sprite);
        }
        poster = posterSheet(env, item.title, art);

        const pen = document.createElement('canvas').getContext('2d')!;
        head = fit(pen, env.t('wrappedFilm.myFirst').toLocaleUpperCase(env.language), 600, 1, { size: 104, display: true }, 56, 1);
        title = fit(pen, item.title.toLocaleUpperCase(env.language), 940, 1, { size: 104, display: true }, 52, 1);
        hours = fit(pen, formatWrappedDuration(item.minutes, env.language).toLocaleUpperCase(env.language), 600, 1, { size: 56, weight: 800, tracking: 8 }, 34, 1);
    }

    /** Peint les calques du plan à partir des images chargées. */
    async function build(env: Env, images: { stageImage: Decoded; pelmetImage: Decoded; closedImage: HTMLImageElement; openImage: HTMLImageElement; sprite: Decoded; gloryImage: HTMLImageElement }) {
        const { stageImage, pelmetImage, closedImage, openImage, sprite, gloryImage } = images;
        const { tone } = env;
        // Ce que la caméra voit du rendu, au plus large (elle ne fait qu'avancer) : la travée du milieu et ses voisines à moitié.
        const reach = (W / 2 + SLACK) / SCALE;
        const left = Math.max(0, Math.floor(PIN.render[0] - reach)), right = Math.min(meta.size[0], Math.ceil(PIN.render[0] + reach));
        const top = Math.max(0, Math.floor(PIN.render[1] - (PIN.screen[1] + SLACK) / SCALE)), bottom = Math.min(meta.size[1], Math.ceil(PIN.render[1] + (H - PIN.screen[1] + SLACK) / SCALE));
        const view: Area = [left, top, right - left, bottom - top];
        // Un pixel du rendu en couvre jusqu'à 1,46 à l'image : sur une toile plus petite, le cadre peut l'être aussi.
        const sharp = Math.min(1, env.density * SCALE * 1.16);
        stage = seen(stageImage, [0, 0, meta.size[0], meta.size[1]], view, null, sharp);
        await breathe(env);
        pelmet = seen(pelmetImage, meta.pelmet, view, tone.primary, sharp);
        closed = velvet(closedImage, tone.primary);
        open = velvet(openImage, tone.primary);
        glory = velvet(gloryImage, tone.highlight);
        await breathe(env);

        const [spriteWidth, frameHeight] = pictureSize(sprite), frameWidth = Math.floor(spriteWidth / meta.frames);
        // La bande entière, sur une toile dont on lit les pixels : chaque image de l'ouverture en est tirée.
        const reader = sheet(spriteWidth, frameHeight, true);
        try {
            reader.ctx.drawImage(sprite, 0, 0);
            await breathe(env);
            for (let index = 0; index < meta.frames; index += 1) {
                film.push(velvet(reader.canvas, tone.primary, false, [index * frameWidth, 0, frameWidth, frameHeight]));
                gaps.push(gapOf(reader.ctx.getImageData(index * frameWidth, 0, frameWidth, frameHeight).data, frameWidth, frameHeight));
                if (index % 3 === 2) await breathe(env);
            }
        } finally {
            release(reader);
        }
        fine = DENSITY * Math.min(1, env.density);
        mask = sheet(frameWidth, frameHeight);
        hang = sheet(meta.frame[2] * fine, meta.frame[3] * fine);
    }

    /** La caméra avance sans s'arrêter : doucement, puis d'un coup avec le rideau, puis doucement. */
    const zoomAt = (t: number) => SCALE * (1
        + 0.03 * span(t, T0, OPEN_AT) + 0.06 * ease.soft(span(t, OPEN_AT, OPEN_AT + 0.45)) + 0.03 * span(t, OPEN_AT + 0.45, END)
        + 0.02 * pulse(t, GLORY_AT, 7) + 0.022 * pulse(t, TITLE_AT, 7));

    /** Tout ce que voit la caméra : le velours, l'affiche derrière lui, le cadre de scène, le titre du plan. */
    function scene(ctx: CanvasRenderingContext2D, t: number, env: Env, zoom: number, shiftX: number, shiftY: number) {
        if (!closed || !open || !glory || !poster || !hang || !mask) return;
        const { tone } = env;
        const light = glory, card = poster, board = hang, slit = mask;
        const gold = rgbOf(tone.highlight);
        const [fx, fy, fw, fh] = meta.frame, [bx, by, bw, bh] = meta.bays[1];
        const opening = ease.soft(span(t, OPEN_AT, OPEN_END));
        const lit = ease.out(span(t, GLORY_AT, GLORY_AT + 0.24));
        const won = ease.back(span(t, TITLE_AT, TITLE_AT + 0.32));

        ctx.save();
        ctx.translate(PIN.screen[0] + shiftX, PIN.screen[1] + shiftY);
        ctx.scale(zoom, zoom);
        ctx.translate(-PIN.render[0], -PIN.render[1]);

        // ── Le velours : les travées de côté restent fermées, celle du milieu s'ouvre.
        for (const side of [-1, 1]) ctx.drawImage(closed, fx + side * meta.frameShift, fy, fw, fh);
        const at = opening * (meta.frames - 1), first = Math.min(meta.frames - 1, Math.floor(at)), blend = at - first;
        if (opening <= 0) ctx.drawImage(closed, fx, fy, fw, fh);
        else if (opening >= 1) ctx.drawImage(open, fx, fy, fw, fh);
        else {
            ctx.drawImage(film[first], fx, fy, fw, fh);
            if (blend > 0.02 && first + 1 < meta.frames) {
                ctx.globalAlpha = blend;
                ctx.drawImage(film[first + 1], fx, fy, fw, fh);
                ctx.globalAlpha = 1;
            }
        }
        // Avant l'ouverture, une poursuite cherche le rideau puis s'arrête dessus.
        if (opening < 1) {
            const seek = ease.out(span(t, T0, OPEN_AT));
            ctx.save();
            ctx.beginPath();
            ctx.rect(bx, by, bw, bh);
            ctx.clip();
            halo(ctx, lerp(bx + bw * 0.12, bx + bw / 2, seek), lerp(by + bh * 0.2, by + bh * 0.5, seek), 330, rgbOf(tone.light), 0.3 * (1 - opening) * span(t, T0, T0 + 0.1), 'screen');
            ctx.restore();
        }

        // ── La gloire : la lumière du projecteur, en or, derrière l'affiche.
        const [gx, gy, gw, gh] = meta.glory;
        const shine = (alpha: number) => {
            ctx.save();
            ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = alpha;
            ctx.drawImage(light, gx, gy, gw, gh);
            ctx.restore();
        };
        if (lit > 0) shine(lit);

        // ── L'affiche du n° 1, au bout de ses deux fils, derrière le rideau : on ne la voit que dans la fente.
        if (opening > 0) {
            // La fente fond d'une image de l'ouverture à la suivante, comme le velours.
            const pen = slit.ctx;
            pen.globalCompositeOperation = 'source-over';
            pen.globalAlpha = 1;
            pen.clearRect(0, 0, slit.canvas.width, slit.canvas.height);
            pen.globalCompositeOperation = 'lighter';
            pen.fillStyle = '#ffffff';
            if (opening >= 1) pen.fill(gaps[meta.frames - 1]);
            else {
                pen.globalAlpha = 1 - blend;
                pen.fill(gaps[first]);
                if (first + 1 < meta.frames) {
                    pen.globalAlpha = blend;
                    pen.fill(gaps[first + 1]);
                }
            }

            const layer = board.ctx;
            layer.setTransform(fine, 0, 0, fine, 0, 0);
            layer.globalCompositeOperation = 'source-over';
            layer.globalAlpha = 1;
            layer.clearRect(0, 0, fw, fh);
            const pw = POSTER.width, ph = pw * 1.5, px = bx - fx + (bw - pw) / 2, py = by - fy + POSTER.drop, cx = px + pw / 2;
            // Les rayons de la gloire tournent derrière elle, et flambent quand le titre tombe.
            if (lit > 0) {
                const reach = bw * 1.25, heart = py + ph * 0.45, turn = (t - GLORY_AT) * 26 * Math.PI / 180;
                const burst = 0.55 + 0.45 * pulse(t, TITLE_AT, 3.5);
                const rays = layer.createRadialGradient(cx, heart, reach * 0.08, cx, heart, reach * 0.64);
                rays.addColorStop(0, `rgba(${gold},${0.9 * lit * burst})`);
                rays.addColorStop(1, `rgba(${gold},0)`);
                layer.fillStyle = rays;
                for (let ray = 0; ray < 14; ray += 1) {
                    const from = turn + ray * Math.PI * 2 / 14;
                    layer.beginPath();
                    layer.moveTo(cx, heart);
                    layer.arc(cx, heart, reach, from, from + 10 * Math.PI / 180);
                    layer.closePath();
                    layer.fill();
                }
            }
            // Le n° 1 grandit d'un cran quand son titre tombe (comme sur la page), accroché par le haut.
            layer.save();
            layer.translate(cx, py);
            layer.scale(1 + 0.07 * won, 1 + 0.07 * won);
            layer.translate(-cx, -py);
            layer.strokeStyle = `rgba(${gold},0.55)`;
            layer.lineWidth = 1.2;
            for (const wire of [0.16, 0.84]) {
                layer.beginPath();
                layer.moveTo(px + pw * wire, py - POSTER.drop - 60);
                layer.lineTo(px + pw * wire, py);
                layer.stroke();
            }
            const radius = pw * WRAPPED_POSTER_RADIUS_RATIO;
            layer.save();
            layer.shadowColor = lit > 0 ? `rgba(${gold},${0.62 * lit})` : 'rgba(0,0,0,0.6)';
            layer.shadowBlur = (lit > 0 ? 64 + 60 * pulse(t, TITLE_AT, 5) : 44) * fine;
            drawRoundedRectPath(layer, px, py, pw, ph, radius);
            layer.fillStyle = tone.ink;
            layer.fill();
            layer.restore();
            layer.drawImage(card, px, py, pw, ph);
            // Dans le noir tant que le projecteur n'est pas allumé.
            if (lit < 1) {
                drawRoundedRectPath(layer, px, py, pw, ph, radius);
                layer.fillStyle = rgba(tone.ink, 0.8 * (1 - lit));
                layer.fill();
            }
            // Un reflet passe sur l'affiche quand son temps s'affiche.
            const pass = span(t, TITLE_AT + 0.25, TITLE_AT + 0.7);
            if (pass > 0 && pass < 1) {
                const across = px + lerp(-0.45, 1.45, ease.soft(pass)) * pw;
                const band = layer.createLinearGradient(across - 80, py, across + 80, py + 110);
                band.addColorStop(0, 'rgba(255,255,255,0)');
                band.addColorStop(0.5, 'rgba(255,255,255,0.55)');
                band.addColorStop(1, 'rgba(255,255,255,0)');
                layer.save();
                drawRoundedRectPath(layer, px, py, pw, ph, radius);
                layer.clip();
                layer.globalCompositeOperation = 'lighter';
                layer.fillStyle = band;
                layer.fillRect(px, py, pw, ph);
                layer.restore();
            }
            if (lit > 0) {
                layer.globalAlpha = lit;
                drawRoundedRectPath(layer, px - 2, py - 2, pw + 4, ph + 4, radius + 2);
                layer.lineWidth = 4;
                layer.strokeStyle = tone.highlight;
                layer.stroke();
                layer.globalAlpha = 1;
            }
            layer.restore();
            // Le rideau passe devant : tout le calque est coupé à la fente.
            layer.setTransform(1, 0, 0, 1, 0, 0);
            layer.globalCompositeOperation = 'destination-in';
            layer.drawImage(slit.canvas, 0, 0, board.canvas.width, board.canvas.height);
            ctx.drawImage(board.canvas, fx, fy, fw, fh);
        }

        // ── Le lambrequin, puis le cadre de scène tel quel.
        for (const piece of [pelmet, stage]) if (piece) ctx.drawImage(piece.canvas, piece.x, piece.y, piece.width, piece.height);
        // Le reflet des rideaux sur le plancher, teinté comme eux ; il s'efface quand le rideau s'ouvre.
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = lerp(1, 0.25, opening);
        const sheen = ctx.createLinearGradient(0, by + bh, 0, by + bh + 140);
        sheen.addColorStop(0, mix(tone.primary, '#ffffff', 0.7));
        sheen.addColorStop(0.8, '#ffffff');
        sheen.addColorStop(1, '#ffffff');
        ctx.fillStyle = sheen;
        ctx.fillRect(bx - bw * 1.2, by + bh, bw * 3.4, 140);
        ctx.restore();
        // La gloire éclaire aussi le plancher, devant la travée.
        if (lit > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(gx, by + bh, gw, gy + gh - by - bh);
            ctx.clip();
            shine(lit);
            ctx.restore();
        }

        // ── Le titre du plan, sur le lambrequin : il est là dès la première image.
        const headX = meta.size[0] / 2;
        slam(ctx, t, T0, headX, HEAD_Y, () => {
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = shade(ctx, 22 * zoom);
            ctx.shadowOffsetY = shade(ctx, 4 * zoom);
            paint(ctx, head, headX, HEAD_Y - head.cap / 2, tone.highlight, 'center');
            ctx.restore();
        });
        ctx.restore();
    }

    function draw(ctx: CanvasRenderingContext2D, t: number, env: Env) {
        const { tone } = env;
        // ── La caméra : elle encaisse la lumière puis le titre.
        const zoom = zoomAt(t);
        const hit = 5 * pulse(t, GLORY_AT, 10) + 4 * pulse(t, TITLE_AT, 10);
        const shiftX = hit * wobble(t * 12, 91) + 2 * wobble(t * 1.2, 92), shiftY = hit * wobble(t * 13, 93);

        // ── Le plan se dessine à part, à la taille de la sortie : on en renvoie le bas dans le sol.
        const density = ctx.getTransform().a || 1;
        const wide = Math.ceil(W * density);
        if (!shot || shot.canvas.width !== wide) {
            release(shot, fold, mirror, dim);
            shot = sheet(wide, H * density);
            fold = sheet(wide, (MIRROR + MARGIN) * density);
            mirror = sheet(wide, (MIRROR + MARGIN) * density);
            dim = null;
        }
        const pen = shot.ctx;
        pen.setTransform(density, 0, 0, density, 0, 0);
        pen.globalAlpha = 1;
        pen.globalCompositeOperation = 'source-over';
        pen.fillStyle = '#040404';
        pen.fillRect(0, 0, W, H);
        scene(pen, t, env, zoom, shiftX, shiftY);
        ctx.drawImage(shot.canvas, 0, 0, W, H);

        // ── Le sol verni, devant la scène : l'image retournée autour du bord du plancher, floue, qui s'éteint vers le bas.
        if (fold && mirror) {
            const edge = PIN.screen[1] + shiftY + (EDGE - PIN.render[1]) * zoom;
            const tall = MIRROR * density, pad = MARGIN * density;
            const crease = fold.ctx;
            crease.setTransform(1, 0, 0, 1, 0, 0);
            crease.clearRect(0, 0, fold.canvas.width, fold.canvas.height);
            // Au-dessus de l'axe, l'image telle quelle : le flou ne noircit pas le haut du reflet.
            crease.drawImage(shot.canvas, 0, (edge - MARGIN) * density, wide, pad, 0, 0, wide, pad);
            crease.save();
            crease.translate(0, pad + tall);
            crease.scale(1, -1);
            crease.drawImage(shot.canvas, 0, (edge - MIRROR) * density, wide, tall, 0, 0, wide, tall);
            crease.restore();
            const glass = mirror.ctx;
            glass.setTransform(1, 0, 0, 1, 0, 0);
            glass.globalCompositeOperation = 'source-over';
            glass.clearRect(0, 0, mirror.canvas.width, mirror.canvas.height);
            if (canBlur(glass)) {
                glass.filter = `blur(${(9 * density).toFixed(1)}px)`;
                glass.drawImage(fold.canvas, 0, 0);
                glass.filter = 'none';
            } else {
                // Safari ne floute pas une toile : on réduit le pli puis on le regrossit, le lissage fait le flou.
                const shrink = Math.max(2, 13.5 * density);
                const small = dim ?? (dim = sheet(fold.canvas.width / shrink, fold.canvas.height / shrink));
                small.ctx.imageSmoothingQuality = 'high';
                small.ctx.clearRect(0, 0, small.canvas.width, small.canvas.height);
                small.ctx.drawImage(fold.canvas, 0, 0, small.canvas.width, small.canvas.height);
                glass.drawImage(small.canvas, 0, 0, mirror.canvas.width, mirror.canvas.height);
            }
            glass.globalCompositeOperation = 'destination-in';
            const fade = glass.createLinearGradient(0, pad, 0, pad + tall);
            fade.addColorStop(0, 'rgba(0,0,0,0.5)');
            fade.addColorStop(0.3, 'rgba(0,0,0,0.24)');
            fade.addColorStop(1, 'rgba(0,0,0,0)');
            glass.fillStyle = fade;
            glass.fillRect(0, 0, mirror.canvas.width, mirror.canvas.height);
            ctx.drawImage(mirror.canvas, 0, pad, wide, tall, 0, edge, W, MIRROR);
        }

        // ── Sous la scène : le titre du n° 1, et son temps.
        vignette(ctx, '#000000', 0.5);
        const top = 1506;
        slam(ctx, t, TITLE_AT, W / 2, top + title.cap / 2, () => {
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.8)';
            ctx.shadowBlur = shade(ctx, 26);
            ctx.shadowOffsetY = shade(ctx, 4);
            paint(ctx, title, W / 2, top, tone.paper, 'center');
            ctx.restore();
        });
        slam(ctx, t, TITLE_AT + 0.25, W / 2, top + title.cap + 28 + hours.cap / 2, () => {
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.8)';
            ctx.shadowBlur = shade(ctx, 18);
            paint(ctx, hours, W / 2, top + title.cap + 28, tone.highlight, 'center');
            ctx.restore();
        }, 1.08);

        // On arrive d'un coup, sur le temps ; on repart dans l'or du trophée.
        veil(ctx, tone.highlight, ease.exit(span(t, END - 0.2, END)));
    }

    function dispose() {
        release(stage?.canvas, pelmet?.canvas, closed, open, glory, ...film, poster, hang, mask, shot, fold, mirror, dim);
        stage = pelmet = null;
        closed = open = glory = poster = null;
        hang = mask = shot = fold = mirror = dim = null;
        film = [];
        gaps = [];
    }

    return { name: 'rideau', from: T0, to: END, prepare, draw, dispose };
}
