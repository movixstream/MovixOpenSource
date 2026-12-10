/**
 * Plan 5 du film : le carton final. On sort de l'or du prix dans le tunnel de
 * l'ambiance, qui tourne maintenant au ralenti : « Mon année », puis l'année en
 * très grand sur le temps, puis la marque et l'adresse. La dernière seconde ne
 * bouge presque plus : c'est l'image que l'on retient.
 */
import { wrappedIntroColors } from '@/utils/wrappedIntro';
import { fit, paint, rgba, type Block } from '@/utils/wrappedPageCardKit';
import { W, ease, halo, pulse, rgbOf, shade, slam, span, veil, vignette, view, type Env, type Plan } from './kit';
import { holdTunnel, scrim, tunnel } from './tunnel';

export function createEndcardPlan(): Plan {
    const T0 = 16, YEAR_AT = 16.5, MARK_AT = 17, END = 20;
    const CENTER = 900;

    let lead: Block, year: Block, mark: Block, tag: Block, domain: Block;
    let yearTint = '255,255,255';
    let freeTunnel: (() => void) | null = null;

    async function prepare(env: Env) {
        freeTunnel?.();
        freeTunnel = holdTunnel(env.theme, env.density);
        const pen = document.createElement('canvas').getContext('2d')!;
        lead = fit(pen, env.t('wrappedStage.card.introTitle').toLocaleUpperCase(env.language), 900, 1, { size: 112, display: true }, 60, 1);
        year = fit(pen, String(env.data.year), 940, 1, { size: 340, display: true, tracking: -6 }, 200, 1);
        mark = fit(pen, 'MOVIX', 400, 1, { size: 68, display: true }, 40, 1);
        tag = fit(pen, 'WRAPPED', 400, 1, { size: 38, weight: 800, tracking: 9 }, 24, 1);
        domain = fit(pen, env.domain, 600, 1, { size: 36, weight: 800, tracking: 2 }, 24, 1);
        yearTint = wrappedIntroColors(env.theme)['--intro-year-rgb'];
    }

    function draw(ctx: CanvasRenderingContext2D, t: number, env: Env) {
        const { tone } = env;
        const light = rgbOf(tone.light);
        // Le tunnel : il arrive encore lancé, prend un coup d'accélérateur quand l'année tombe, puis presque rien.
        // (Il part de 2 : ce sont les anneaux bleus qui bordent l'image d'un bout à l'autre du plan.)
        const phase = 2 + 0.3 * (t - T0) + 0.5 * (1 - Math.exp(-(t - T0) * 4)) + 0.6 * (1 - Math.exp(-Math.max(0, t - YEAR_AT) * 5));
        const zoom = 1.06 - 0.06 * ease.out(span(t, T0, T0 + 0.6)) + 0.03 * pulse(t, YEAR_AT, 7) + 0.022 * span(t, MARK_AT, END);

        ctx.save();
        view(ctx, zoom, W / 2, CENTER);
        tunnel(ctx, env, W / 2, CENTER, W * 0.2, phase);
        scrim(ctx, env, W / 2, CENTER, W * 0.78, 620);
        halo(ctx, W / 2, CENTER, 820, light, 0.3 * pulse(t, YEAR_AT, 4));

        // « Mon année », l'année, puis la marque : une pile centrée sur le milieu du tunnel.
        const gap = 60, lockGap = 96, markGap = 22;
        const lockup = mark.width + 22 + tag.width;
        const total = lead.cap + gap + year.cap + lockGap + mark.cap + markGap + domain.cap;
        const top = CENTER - total / 2;
        slam(ctx, t, T0 + 0.04, W / 2, top + lead.cap / 2, () => paint(ctx, lead, W / 2, top, tone.paper, 'center'), 1.1);
        const yearTop = top + lead.cap + gap;
        slam(ctx, t, YEAR_AT, W / 2, yearTop + year.cap / 2, () => {
            const fill = ctx.createLinearGradient(0, yearTop, 0, yearTop + year.cap);
            fill.addColorStop(0, tone.paper);
            fill.addColorStop(1, `rgb(${yearTint})`);
            ctx.save();
            ctx.shadowColor = rgba(tone.primary, 0.55);
            ctx.shadowBlur = shade(ctx, 60);
            paint(ctx, year, W / 2, yearTop, fill, 'center');
            ctx.restore();
        }, 1.12, 0.26);
        const markTop = yearTop + year.cap + lockGap;
        slam(ctx, t, MARK_AT, W / 2, markTop + mark.cap / 2, () => {
            const left = (W - lockup) / 2;
            paint(ctx, mark, left, markTop, tone.paper, 'left');
            paint(ctx, tag, left + mark.width + 22, markTop + mark.cap - tag.cap, tone.light, 'left');
        }, 1.08);
        const domainTop = markTop + mark.cap + markGap;
        slam(ctx, t, MARK_AT + 0.25, W / 2, domainTop + domain.cap / 2, () => paint(ctx, domain, W / 2, domainTop, rgba(tone.paper, 0.74), 'center'), 1.06);
        ctx.restore();

        vignette(ctx, tone.ink, 0.5);
        // L'or du prix s'éteint en quelques images : un éclair, pas un fondu.
        veil(ctx, tone.highlight, pulse(t, T0, 18));
    }

    // Des mots mesurés, et les anneaux du tunnel.
    const dispose = () => {
        freeTunnel?.();
        freeTunnel = null;
    };

    return { name: 'carton final', from: T0, to: END, prepare, draw, dispose };
}
