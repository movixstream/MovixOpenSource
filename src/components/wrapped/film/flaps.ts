/**
 * Plan 2 du film : le temps regardé. On sort de la lumière de la marquise dans le
 * tunnel de l'ambiance, qui file ; au milieu, le panneau à palettes de la page
 * « Le temps regardé » (`flapsPart`) tourne, puis ses palettes se calent une à
 * une, de gauche à droite, sur les doubles croches. La légende arrive sur le temps.
 */
import { fit, fontString, paint, rgba, type Block } from '@/utils/wrappedPageCardKit';
import { wrappedPageFacts } from '@/utils/wrappedPageShare';
import { FPS, W, clamp, drawRoundedRectPath, ease, halo, lerp, pulse, random, rgbOf, shade, slam, span, veil, vignette, view, type Env, type Plan } from './kit';
import { holdTunnel, scrim, tunnel } from './tunnel';

export function createFlapsPlan(): Plan {
    const T0 = 2, LOCK = 2.25, STEP = 0.125, CAPTION_AT = 3.5, OUT = 5.75, END = 6;
    /** Taille d'une palette, au plus ; le panneau tient dans cette largeur. */
    const TILE = 200, COLUMN = 900;
    /** Milieu du panneau dans l'image. */
    const CENTER = 900;
    /** Une palette change de signe toutes les quatre images. */
    const FLIP = 4;
    const DIGITS = '0123456789', LETTERS = 'ABCDEFGHIJKLMNOPRSTUV';

    interface Tile { char: string; x: number; y: number; order: number; pool: string }
    let tiles: Tile[] = [];
    let size = TILE, width = TILE * 0.74, cap = 100, panel = { top: 0, height: 0 };
    let caption: Block;
    let lastLock = LOCK;
    let freeTunnel: (() => void) | null = null;

    async function prepare(env: Env) {
        freeTunnel?.();
        freeTunnel = holdTunnel(env.theme, env.density);
        const facts = wrappedPageFacts('time', env.data, env.t, env.language);
        const words = facts.value.toLocaleUpperCase(env.language).split(/\s+/).filter(Boolean).map(word => Array.from(word));
        // La mise en place de `flapsPart` : deux lignes au plus, coupées au milieu des mots, puis des palettes plus petites.
        const gap = (side: number) => Math.round(side * 0.1), space = (side: number) => Math.round(side * 0.42);
        const rowWidth = (row: string[][], side: number) => row.reduce((sum, word) => sum + word.length * side * 0.74 + (word.length - 1) * gap(side), 0) + (row.length - 1) * space(side);
        const half = Math.ceil(words.length / 2);
        let rows = [words];
        size = TILE;
        if (rowWidth(words, size) > COLUMN && words.length > 1) rows = [words.slice(0, half), words.slice(half)];
        while (size > 40 && Math.max(...rows.map(row => rowWidth(row, size))) > COLUMN) size -= 4;
        width = size * 0.74;
        const rowGap = Math.round(size * 0.16);
        panel = { top: CENTER - (rows.length * size + (rows.length - 1) * rowGap) / 2 - 40, height: rows.length * size + (rows.length - 1) * rowGap };
        tiles = [];
        rows.forEach((row, line) => {
            let x = (W - rowWidth(row, size)) / 2;
            for (const word of row) {
                for (const char of word) {
                    tiles.push({ char, x, y: panel.top + line * (size + rowGap), order: tiles.length, pool: /\d/.test(char) ? DIGITS : LETTERS });
                    x += width + gap(size);
                }
                x += space(size) - gap(size);
            }
        });
        lastLock = LOCK + (tiles.length - 1) * STEP;

        const pen = document.createElement('canvas').getContext('2d')!;
        pen.font = fontString({ size: Math.round(size * 0.58), display: true });
        cap = pen.measureText('H').actualBoundingBoxAscent || size * 0.5;
        // La légende : ce que le chiffre compte.
        caption = fit(pen, env.t('wrappedFilm.screenTime', { year: env.data.year }).toLocaleUpperCase(env.language), COLUMN, 1, { size: 44, weight: 800, tracking: 9 }, 28, 1);
    }

    function draw(ctx: CanvasRenderingContext2D, t: number, env: Env) {
        const { tone } = env;
        const light = rgbOf(tone.light);
        const arrive = ease.out(span(t, T0, T0 + 0.5)), leave = ease.exit(span(t, OUT, END));
        const locks = tiles.map(tile => LOCK + tile.order * STEP);
        const tick = locks.reduce((sum, at) => sum + pulse(t, at, 14), 0);
        const zoom = lerp(1.3, 1, arrive) * (1 + 2.8 * leave) + 0.012 * tick + 0.03 * pulse(t, lastLock, 6);
        // Le tunnel file : quatre anneaux par seconde, plus vite à l'arrivée et au départ.
        const phase = 4 * (t - T0) + 2.4 * (1 - Math.exp(-(t - T0) * 5)) + 0.9 * (1 - Math.exp(-Math.max(0, t - lastLock) * 6)) + 3.5 * leave;
        const middle = panel.top + panel.height / 2 + 40;

        ctx.save();
        view(ctx, zoom, W / 2, middle);
        tunnel(ctx, env, W / 2, middle, W * 0.2, phase);
        scrim(ctx, env, W / 2, middle, W * 0.74, panel.height * 0.5 + 250);
        // Le panneau s'éclaire quand la dernière palette se cale.
        halo(ctx, W / 2, middle, 760, light, 0.3 * pulse(t, lastLock, 4));

        ctx.font = fontString({ size: Math.round(size * 0.58), display: true });
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        const frame = Math.floor((t - T0) * FPS + 1e-6), turn = Math.floor(frame / FLIP), part = (frame % FLIP) / FLIP;
        const enter = span(t, T0 + 0.02, T0 + 0.16);
        for (const tile of tiles) {
            const at = locks[tile.order], locked = t >= at;
            const pick = (round: number) => tile.pool[Math.floor(random(tile.order * 977 + round * 131 + 5)() * tile.pool.length)];
            const top = locked ? tile.char : pick(turn), bottom = locked ? tile.char : part >= 0.5 ? top : pick(turn - 1);
            const fold = locked ? 0 : part < 0.5 ? 1 - part * 2 : 0;
            const hit = pulse(t, at, 11), grow = 1 + 0.1 * hit;
            const cx = tile.x + width / 2, cy = tile.y + size / 2;
            ctx.save();
            ctx.globalAlpha = enter;
            ctx.translate(cx, cy);
            ctx.scale(grow, grow);
            ctx.translate(-cx, -cy);
            // L'ombre portée, puis la palette : le fond de nuit et son reflet de papier.
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = shade(ctx, size * 0.12);
            ctx.shadowOffsetY = shade(ctx, size * 0.04);
            drawRoundedRectPath(ctx, tile.x, tile.y, width, size, size * 0.1);
            ctx.fillStyle = tone.night;
            ctx.fill();
            ctx.restore();
            const face = ctx.createLinearGradient(0, tile.y, 0, tile.y + size);
            face.addColorStop(0, rgba(tone.paper, 0.16));
            face.addColorStop(0.5, rgba(tone.paper, 0.1));
            face.addColorStop(0.5, rgba(tone.paper, 0.06));
            face.addColorStop(1, rgba(tone.paper, 0.1));
            drawRoundedRectPath(ctx, tile.x, tile.y, width, size, size * 0.1);
            ctx.fillStyle = face;
            ctx.fill();
            // Le signe : la moitié haute, puis la moitié basse (encore l'ancien signe tant que la palette tombe).
            const base = tile.y + size / 2 + cap / 2;
            const letter = (char: string, from: number, tall: number) => {
                ctx.save();
                ctx.beginPath();
                ctx.rect(tile.x - 4, from, width + 8, tall);
                ctx.clip();
                ctx.fillStyle = locked ? tone.paper : rgba(tone.paper, 0.82);
                ctx.fillText(char, cx, base);
                ctx.restore();
            };
            letter(top, tile.y, size / 2);
            letter(bottom, tile.y + size / 2, size / 2);
            if (fold > 0.02) {
                // La palette qui tombe : son ombre couvre le bas, de moins en moins.
                ctx.fillStyle = rgba(tone.ink, 0.5);
                ctx.fillRect(tile.x, tile.y + size / 2, width, size / 2 * fold);
            }
            // La charnière : le trait sombre qui coupe chaque palette en deux.
            ctx.fillStyle = rgba(tone.ink, 0.85);
            ctx.fillRect(tile.x, tile.y + size / 2 - Math.max(1, size * 0.012), width, Math.max(2, size * 0.024));
            if (hit > 0.02) {
                // Calée : elle prend la lumière un instant.
                drawRoundedRectPath(ctx, tile.x, tile.y, width, size, size * 0.1);
                ctx.fillStyle = rgba(tone.paper, 0.5 * hit);
                ctx.fill();
            }
            ctx.restore();
        }

        // La légende, sous le panneau.
        const captionTop = panel.top + panel.height + 62;
        slam(ctx, t, CAPTION_AT, W / 2, captionTop + caption.cap / 2, () => paint(ctx, caption, W / 2, captionTop, tone.light, 'center'), 1.1);
        ctx.restore();

        vignette(ctx, tone.ink, 0.5);
        // On arrive de la lumière de la marquise, on repart dans le noir vers le rideau.
        veil(ctx, '#ffffff', pulse(t, T0, 8));
        veil(ctx, tone.ink, clamp(span(t, OUT + 0.08, END - 0.01)) ** 1.6);
    }

    // Des mots et des palettes dessinées à chaque image : seuls les anneaux du tunnel sont à rendre.
    const dispose = () => {
        freeTunnel?.();
        freeTunnel = null;
    };

    return { name: 'compteur', from: T0, to: END, prepare, draw, dispose };
}
