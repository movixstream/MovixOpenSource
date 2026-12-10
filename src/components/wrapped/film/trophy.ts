/**
 * Plan 4 du film : le prix. La salle et la statuette de la page « Ton profil »
 * (`drawPrizeRoom`, `drawStatuetteBase`) : elle sort de l'éclair d'or en tournant
 * vite, ralentit et s'arrête de face quand le nom du profil tombe. Un reflet la
 * traverse, puis la caméra descend d'un coup sur la plaque gravée au pseudo, et
 * plonge dans son or.
 */
import { wrappedStatuetteAsset, type WrappedStatuetteAsset } from '@/components/wrapped/wrappedStatuetteAssets';
import { fit, paint, type Block, type Box } from '@/utils/wrappedPageCardKit';
import { drawPrizeRoom, drawStatuetteBase, statuetteWidth } from '@/utils/wrappedPageCardScenes';
import { wrappedPageFacts } from '@/utils/wrappedPageShare';
import { wrappedStatuetteCell, wrappedStatuetteEngraving, wrappedStatuetteFrame } from '@/utils/wrappedStatuette';
import { H, W, breathe, clamp, ease, halo, lerp, pulse, release, rgbOf, shade, sheet, slam, span, veil, vignette, wobble, type Decoded, type Env, type Plan, type Sheet } from './kit';

export function createTrophyPlan(): Plan {
    const T0 = 12, STILL_AT = 13.3, TITLE_AT = 13, DETAIL_AT = 13.5, GLINT_AT = 14.5, PLAQUE_AT = 15.5, OUT = 17.5, END = 18;
    /** Tours faits avant l'arrêt, en degrés (la planche se répète tous les 180°). */
    const SPIN = 540;
    /** La caméra grossit deux fois sur la plaque : le pied est peint deux fois plus fin que la toile. */
    const CLOSE = 2;

    let asset: WrappedStatuetteAsset | null = null;
    /** La planche de la figure, décodée une fois pour toutes : sa première image ne fait pas attendre le plan. */
    let figures: Decoded | null = null;
    let box: Box = { x: 0, y: 0, width: 0, height: 0 };
    let room: HTMLCanvasElement | null = null;
    /** Le pied (socle teinté, plaque gravée), peint une fois ; le calque du reflet qui traverse la figure. */
    let foot: Sheet | null = null, glint: Sheet | null = null;
    /** Pixels de ces deux calques par pixel du film. */
    let close = CLOSE, sharp = 1;
    let title: Block, detail: Block;

    /** Où se pose une partie de la statuette (pixels de son rendu) dans l'image. */
    const part = (area: readonly number[]): Box => {
        const scale = box.height / (asset?.meta.size[1] ?? 1);
        return { x: box.x + area[0] * scale, y: box.y + area[1] * scale, width: area[2] * scale, height: area[3] * scale };
    };

    async function prepare(env: Env) {
        const facts = wrappedPageFacts('persona', env.data, env.t, env.language);
        const visual = facts.visual?.kind === 'statuette' ? facts.visual : null;
        const large = wrappedStatuetteAsset(2560, 1440, 2, visual?.persona ?? null);
        if (!large || !visual) throw new Error('trophée : rendu absent');

        const pen = document.createElement('canvas').getContext('2d')!;
        title = fit(pen, facts.value.toLocaleUpperCase(env.language), 940, 2, { size: 128, display: true }, 64, 1.02);
        detail = fit(pen, facts.kicker.toLocaleUpperCase(env.language), 900, 1, { size: 34, weight: 800, tracking: 8 }, 22, 1);
        // Le titre en haut, la statuette dessous : elle prend la place qui reste, le sol vers 1560.
        const top = 262, copy = title.height + 34 + detail.height, ground = 1562;
        const size = clamp(ground - (top + copy + 56), 480, 1080);
        const { meta } = large;
        // La grande planche (des vues de 948 px de haut) ou celle des téléphones (626 px) : la plus légère qui suffit à la toile.
        const shown = size * (meta.figure[3] / meta.size[1]) * 1.1 * env.density;
        const chosen = shown <= meta.small.cell[1] ? wrappedStatuetteAsset(320, 568, 1, visual.persona) ?? large : large;
        const [ready, base, mask] = await Promise.all([env.bitmap(chosen.figure), env.load(chosen.base), env.load(chosen.mask)]);
        const figure = ready ?? await env.load(chosen.figure);
        if (!figure || !base) {
            release(figure);
            throw new Error('trophée : image absente');
        }

        dispose();
        asset = chosen;
        figures = figure;
        const statue = { asset: chosen, base, mask };
        const width = statuetteWidth(statue, size);
        box = { x: (W - width) / 2, y: ground - size, width, height: size };
        const engraved = wrappedStatuetteEngraving(env.name).name ?? visual.award;
        await breathe(env);

        sharp = Math.min(1, env.density);
        const layer = sheet(Math.round(W * sharp), Math.round(H * sharp));
        layer.ctx.scale(layer.canvas.width / W, layer.canvas.height / H);
        drawPrizeRoom(layer.ctx, env.tone, W, H, box);
        room = layer.canvas;
        await breathe(env);

        close = Math.min(CLOSE, env.density * CLOSE);
        const plinth = part(meta.base);
        foot = sheet(plinth.width * close, plinth.height * close);
        foot.ctx.scale(close, close);
        foot.ctx.translate(-plinth.x, -plinth.y);
        drawStatuetteBase(foot.ctx, env.tone, statue, box, engraved, visual.plaque.toLocaleUpperCase(env.language));
        glint = sheet(box.width * sharp, box.height * sharp);
    }

    function draw(ctx: CanvasRenderingContext2D, t: number, env: Env) {
        if (!asset || !figures || !room || !foot || !glint) return;
        const { tone } = env;
        const { meta, sheet: grid } = asset;
        const sprite = figures;
        const gold = rgbOf(tone.highlight);
        const figure = part(meta.figure), plate = part(meta.plaque), plinth = part(meta.base);
        const leave = ease.exit(span(t, OUT, END));
        /** Angle de la figure : elle tourne vite, ralentit, s'arrête sur sa vue de repos. */
        const angleAt = (at: number) => meta.rest - SPIN * (1 - span(at, T0, STILL_AT)) ** 3;

        // ── La caméra : elle avance doucement, descend d'un coup sur la plaque gravée au pseudo, puis plonge dans son or.
        const near = ease.cam(span(t, PLAQUE_AT, PLAQUE_AT + 0.45));
        const middle = box.y + box.height * 0.46, plaqueY = plate.y + plate.height / 2;
        // Le point de la scène que l'on vise, et l'endroit de l'image où il se pose.
        const focusY = lerp(middle, plaqueY, near), anchorY = lerp(middle, 1130, near);
        const zoom = (1 + 0.075 * span(t, T0, PLAQUE_AT) + 0.025 * pulse(t, TITLE_AT, 7) + 0.9 * near + 0.06 * span(t, PLAQUE_AT + 0.45, OUT)) * (1 + 3.2 * leave);
        const hit = 4 * pulse(t, TITLE_AT, 10);
        ctx.save();
        ctx.translate(W / 2 + hit * wobble(t * 12, 111) + 2 * wobble(t * 1.1, 112), anchorY + hit * wobble(t * 13, 113) + 2 * wobble(t * 1.4, 114));
        ctx.scale(zoom, zoom);
        ctx.translate(-W / 2, -focusY);
        ctx.drawImage(room, 0, 0, W, H);

        // ── La statuette : son pied, puis la figure à son angle.
        ctx.drawImage(foot.canvas, plinth.x, plinth.y, foot.canvas.width / close, foot.canvas.height / close);
        const cell = (index: number, alpha: number) => {
            if (alpha <= 0.01) return;
            const [x, y] = wrappedStatuetteCell(index, grid);
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprite, x, y, grid.cell[0], grid.cell[1], figure.x, figure.y, figure.width, figure.height);
            ctx.globalAlpha = 1;
        };
        // Entre deux vues, la suivante se fond par-dessus ; quand elle tourne vite, plusieurs poses font le filé.
        const angle = angleAt(t), now = wrappedStatuetteFrame(angle, grid.frames, meta.turn);
        cell(now.index, 1);
        cell(now.next, now.blend);
        const sweep = angle - angleAt(t - 0.5 * env.step), poses = clamp(Math.round(Math.abs(sweep) / 4), 0, 5);
        for (let pose = 1; pose <= poses; pose += 1) {
            const view = wrappedStatuetteFrame(angle - sweep * pose / poses, grid.frames, meta.turn);
            cell(view.index, 1 / (pose + 1));
        }

        // ── Un reflet traverse la figure, de bas en haut, une fois arrêtée.
        const pass = span(t, GLINT_AT, GLINT_AT + 0.55);
        if (pass > 0 && pass < 1) {
            const pen = glint.ctx, rest = wrappedStatuetteFrame(meta.rest, grid.frames, meta.turn), [x, y] = wrappedStatuetteCell(rest.index, grid);
            pen.setTransform(sharp, 0, 0, sharp, 0, 0);
            pen.globalCompositeOperation = 'source-over';
            pen.clearRect(0, 0, box.width + 2, box.height + 2);
            pen.drawImage(sprite, x, y, grid.cell[0], grid.cell[1], figure.x - box.x, figure.y - box.y, figure.width, figure.height);
            pen.globalCompositeOperation = 'source-in';
            const at = lerp(1.15, -0.15, ease.soft(pass)) * box.height;
            const band = pen.createLinearGradient(0, at - 150, 90, at + 150);
            band.addColorStop(0, 'rgba(255,255,255,0)');
            band.addColorStop(0.5, 'rgba(255,255,255,0.85)');
            band.addColorStop(1, 'rgba(255,255,255,0)');
            pen.fillStyle = band;
            pen.fillRect(0, 0, box.width + 2, box.height + 2);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.7;
            ctx.drawImage(glint.canvas, box.x, box.y, glint.canvas.width / sharp, glint.canvas.height / sharp);
            ctx.restore();
        }
        // La plaque prend la lumière : c'est le pseudo qui est gravé dessus. Puis un reflet la traverse.
        halo(ctx, plate.x + plate.width / 2, plate.y + plate.height / 2, plate.width * 0.9, gold, 0.34 * pulse(t, PLAQUE_AT, 3.2));
        const shine = span(t, PLAQUE_AT + 0.4, PLAQUE_AT + 0.95);
        if (shine > 0 && shine < 1) {
            const across = plate.x + lerp(-0.3, 1.3, ease.soft(shine)) * plate.width;
            const band = ctx.createLinearGradient(across - 46, plate.y, across + 46, plate.y + 40);
            band.addColorStop(0, 'rgba(255,255,255,0)');
            band.addColorStop(0.5, 'rgba(255,255,255,0.5)');
            band.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.save();
            ctx.beginPath();
            ctx.rect(plate.x, plate.y, plate.width, plate.height);
            ctx.clip();
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = band;
            ctx.fillRect(plate.x, plate.y, plate.width, plate.height);
            ctx.restore();
        }
        ctx.restore();

        // ── Le nom du profil, puis ce qu'il est : ils laissent la place quand la caméra descend sur la plaque.
        vignette(ctx, tone.ink, 0.5);
        const top = 262, fade = 1 - span(t, PLAQUE_AT - 0.14, PLAQUE_AT + 0.03);
        ctx.save();
        ctx.globalAlpha = fade;
        slam(ctx, t, TITLE_AT, W / 2, top + title.height / 2, () => {
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.6)';
            ctx.shadowBlur = shade(ctx, 30);
            ctx.shadowOffsetY = shade(ctx, 5);
            paint(ctx, title, W / 2, top, tone.paper, 'center');
            ctx.restore();
        });
        slam(ctx, t, DETAIL_AT, W / 2, top + title.height + 34 + detail.cap / 2, () => paint(ctx, detail, W / 2, top + title.height + 34, tone.highlight, 'center'), 1.08);
        ctx.restore();

        // On sort de l'or du n° 1, on repart dans l'or du prix.
        veil(ctx, tone.highlight, pulse(t, T0, 12));
        veil(ctx, tone.highlight, leave ** 1.2);
    }

    function dispose() {
        release(room, foot, glint, figures);
        asset = null;
        figures = null;
        room = null;
        foot = glint = null;
    }

    return { name: 'trophée', from: T0, to: END, prepare, draw, dispose };
}
