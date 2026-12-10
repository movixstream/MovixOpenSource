/**
 * Plan 1 du film : la façade du cinéma, la nuit. La caméra part du hall, qui
 * s'allume en clignotant, remonte et recule ; sur le temps, la marquise s'allume
 * d'un coup : « À l'affiche en 2026 », et le pseudo en grandes lettres. Les
 * ampoules courent autour du caisson, puis la caméra plonge dans sa lumière.
 * Le rendu, ses trois couches et ses lettres sont ceux de la page « Ton rythme »
 * (`drawFacade`) : seuls le texte de l'enseigne et le mouvement changent.
 */
import { wrappedFacadeAsset } from '@/components/wrapped/wrappedFacadeAssets';
import type { WrappedFacadeMeta } from '@/utils/wrappedFacade';
import { WRAPPED_KANA_FONT, drawFacade, type WrappedFacadeImages } from '@/utils/wrappedPageCardPlaces';
import { wrappedPageFacts } from '@/utils/wrappedPageShare';
import { H, W, breathe, clamp, ease, halo, lerp, pulse, rgbOf, sheet, release, span, veil, wobble, type Env, type Plan } from './kit';

export function createFacadePlan(): Plan {
    const T0 = 0, HALL_AT = 0.05, ON_AT = 0.5, HOURS_AT = 1.2, DIVE_AT = 3.6, END = 4;
    /** Un tube qui s'allume : il hésite, puis tient. Couples (secondes après l'allumage, éclat). */
    const HALL_FLICKER: [number, number][] = [[0, 0.75], [0.035, 0.12], [0.07, 0.9], [0.1, 0.4], [0.135, 1]];
    const ON_FLICKER: [number, number][] = [[0, 1], [0.035, 0.3], [0.065, 1], [0.1, 0.62], [0.13, 1]];
    const flicker = (table: [number, number][], since: number) => (since < 0 ? 0 : table.reduce((value, [at, level]) => (since >= at ? level : value), 0));

    let meta: WrappedFacadeMeta;
    /** Le rendu entier, à quatre moments : la nuit, le hall allumé, la marquise allumée, puis ses 24 ampoules. */
    let night: HTMLCanvasElement | null = null, hall: HTMLCanvasElement | null = null, lit: HTMLCanvasElement | null = null, full: HTMLCanvasElement | null = null;
    let scale = 1;
    /** Hauteur du rendu une fois posé sur la largeur du film. */
    let tall = H;
    /** Centre du caisson lumineux (pixels du rendu). */
    let sign: [number, number] = [540, 1229];

    async function prepare(env: Env) {
        const asset = wrappedFacadeAsset(1080, 1920, 1);
        if (!asset) throw new Error('façade : rendu absent');
        meta = asset.meta;
        const facts = wrappedPageFacts('rhythm', env.data, env.t, env.language);
        const visual = facts.visual?.kind === 'facade' ? facts.visual : null;
        const kana = document.fonts.load(`700 20px ${WRAPPED_KANA_FONT}`, 'ムービックス').catch(() => []);
        const [base, glow, lights, ...posters] = await Promise.all([env.load(asset.base), env.load(asset.glow), env.load(asset.lights), ...(visual?.posters ?? [null, null]).map(src => env.load(src))]);
        await kana;
        if (!base || !glow || !lights) throw new Error('façade : image absente');

        scale = W / meta.size[0];
        tall = meta.size[1] * scale;
        const year = env.data.year;
        // L'enseigne annonce le film : l'année du membre, et son pseudo en vedette (sans pseudo : « Mon année »).
        const words: [string, string] = [env.t('wrappedFilm.nowShowing', { year }), env.name ?? env.t('wrappedStage.card.introTitle')];
        const dark: [string, string] = ['', ''];
        const none = Array.from({ length: 24 }, () => 0);
        // Chaque moment est peint une fois, à la finesse de la toile : `sharp` dit combien la caméra le grossit.
        const still = (images: WrappedFacadeImages, text: [string, string], levels: number[], peak: number | null, sharp: number) => {
            const fine = Math.min(1, env.density * sharp);
            const layer = sheet(Math.round(W * fine), Math.round(tall * fine));
            layer.ctx.scale(layer.canvas.width / W, layer.canvas.height / tall);
            drawFacade(layer.ctx, env.tone, images, { sign: text, levels, peak, posters: [], ticket: null }, env.language, { scale, x: 0, y: 0 }, W, tall);
            return layer.canvas;
        };
        dispose();
        // Le hall se regarde de près (la caméra part serrée sur lui), la marquise presque à sa taille.
        night = still({ meta, base, glow: null, lights: null, posters }, dark, none, null, 1.25);
        await breathe(env);
        hall = still({ meta, base, glow, lights: null, posters }, dark, none, null, 1.25);
        await breathe(env);
        lit = still({ meta, base, glow, lights, posters }, words, none, null, 1);
        await breathe(env);
        full = still({ meta, base, glow, lights, posters }, words, visual?.levels ?? none.map(() => 0.6), visual?.peak ?? null, 1);
        sign = [meta.sign.reduce((sum, point) => sum + point[0], 0) / 4 * scale, meta.sign.reduce((sum, point) => sum + point[1], 0) / 4 * scale];
    }

    /** La caméra : le point du rendu au milieu de l'image, et son grossissement. */
    function camera(t: number): { x: number; y: number; zoom: number } {
        // La grue : partie du trottoir mouillé, serrée sur le hall, elle monte et recule ; elle se pose quand la marquise s'allume.
        const rise = ease.cam(span(t, T0, ON_AT + 0.1));
        let zoom = lerp(1.7, 1, rise), y = lerp(sign[1] + 540, sign[1], rise);
        // Elle encaisse l'allumage, puis avance sans s'arrêter vers le caisson, en se centrant sur lui…
        const push = span(t, ON_AT, DIVE_AT);
        zoom += 0.035 * pulse(t, ON_AT, 7) + 0.014 * pulse(t, HOURS_AT, 8) + 0.13 * push;
        let x = lerp(W / 2, sign[0], ease.soft(push));
        // … et plonge dans sa lumière.
        const dive = ease.exit(span(t, DIVE_AT, END));
        zoom *= 1 + 2.4 * dive;
        y = lerp(y, sign[1], dive);
        const hit = 7 * pulse(t, ON_AT, 10);
        x += (hit * wobble(t * 12, 71) + 2.5 * wobble(t * 1.3, 72)) / zoom;
        y += (hit * wobble(t * 13, 73) + 2.5 * wobble(t * 1.7, 74)) / zoom;
        // Elle ne sort jamais du rendu.
        const halfX = W / 2 / zoom, halfY = H / 2 / zoom;
        return { x: clamp(x, halfX, W - halfX), y: clamp(y, halfY, tall - halfY), zoom };
    }

    function draw(ctx: CanvasRenderingContext2D, t: number, env: Env) {
        if (!night || !hall || !lit || !full) return;
        const { tone } = env;
        const whole = full;
        const paper = '255,255,255', gold = rgbOf(tone.highlight);
        const on = flicker(ON_FLICKER, t - ON_AT), lobby = flicker(HALL_FLICKER, t - HALL_AT);
        const place = (view: { x: number; y: number; zoom: number }) => {
            ctx.translate(W / 2, H / 2);
            ctx.scale(view.zoom, view.zoom);
            ctx.translate(-view.x, -view.y);
        };
        const now = camera(t);

        ctx.save();
        place(now);
        if (on < 1) {
            ctx.drawImage(night, 0, 0, W, tall);
            if (lobby > 0) {
                ctx.globalAlpha = lobby;
                ctx.drawImage(hall, 0, 0, W, tall);
            }
        }
        if (on > 0) {
            ctx.globalAlpha = on;
            ctx.drawImage(lit, 0, 0, W, tall);
            // Les 24 ampoules des heures s'allument de gauche à droite, sur le temps suivant.
            const wipe = span(t, HOURS_AT, HOURS_AT + 0.3);
            if (wipe > 0) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, W * wipe, tall);
                ctx.clip();
                ctx.drawImage(whole, 0, 0, W, tall);
                ctx.restore();
            }
            ctx.globalAlpha = 1;
            // Le chenillard : une ampoule sur quatre brille fort, les deux suivantes s'éteignent, et le motif court autour du caisson.
            const bulbs = meta.bulbs ?? [], step = Math.floor((t - ON_AT) * 16);
            bulbs.forEach(([x, y, r], index) => {
                const lead = (((index - step) % 4) + 4) % 4;
                if (lead === 0) halo(ctx, x * scale, y * scale, r * scale * 5.4, paper, 0.95 * on);
                else if (lead === 3) halo(ctx, x * scale, y * scale, r * scale * 3.2, gold, 0.5 * on);
                else {
                    ctx.beginPath();
                    ctx.arc(x * scale, y * scale, r * scale * 1.55, 0, Math.PI * 2);
                    ctx.fillStyle = `rgba(14,10,6,${0.66 * on})`;
                    ctx.fill();
                }
            });
        }
        ctx.restore();

        // La plongée : plusieurs poses dans la même image, pour un filé de zoom.
        const dive = span(t, DIVE_AT, END);
        if (dive > 0) {
            const before = camera(t - 0.5 * env.step), samples = clamp(Math.round((now.zoom / before.zoom - 1) * 260), 0, 7);
            for (let sample = 1; sample <= samples; sample += 1) {
                const part = sample / samples;
                ctx.save();
                ctx.globalAlpha = 1 / (sample + 1);
                place({ x: lerp(now.x, before.x, part), y: lerp(now.y, before.y, part), zoom: lerp(now.zoom, before.zoom, part) });
                ctx.drawImage(whole, 0, 0, W, tall);
                ctx.restore();
            }
        }

        // L'éclat de l'allumage, autour du caisson.
        const signX = W / 2 + (sign[0] - now.x) * now.zoom, signY = H / 2 + (sign[1] - now.y) * now.zoom;
        halo(ctx, signX, signY, 1000, gold, 0.55 * pulse(t, ON_AT, 5));
        // La lumière du caisson gagne toute l'image.
        const bloom = ease.exit(dive);
        halo(ctx, signX, signY, 700 + 2600 * bloom, paper, 1.7 * bloom);
        veil(ctx, '#ffffff', span(t, END - 0.12, END - 0.01) ** 1.4);
        // L'image sort du noir.
        veil(ctx, tone.ink, 1 - span(t, T0 - 0.03, T0 + 0.1));
    }

    function dispose() {
        release(night, hall, lit, full);
        night = hall = lit = full = null;
    }

    return { name: 'façade', from: T0, to: END, prepare, draw, dispose };
}
