/**
 * Page « La course » (le film ne la montre plus) : une vraie course, montée comme à la
 * télévision, avec trois caméras rendues dans Blender (`brand/wrapped-run/run.py`) :
 *   1. la grille : les affiches tombent sur la ligne, cinq feux rouges, « À vos marques »,
 *      « Prêts ? », « Partez ! » — seuls les titres regardés dès le début s'élancent ;
 *   2. la poursuite vue d'en haut : la piste file sous les affiches, un portique par mois ;
 *      un titre commencé tard entre dans la course, à l'arrière, quand son mois arrive ;
 *   3. le duel au ras du sol : ralenti, damier, photo-finish.
 * Un seul départ : les feux ne se rallument jamais au milieu de la course.
 * Le classement vient de `wrappedTrackRace` : les minutes cumulées de chaque titre, mois
 * par mois. La caméra roule avec le premier ; les autres sont derrière lui d'autant de
 * mètres que leur retard. Le cadrage (portrait pour le film, paysage sur un écran large)
 * est un paramètre : mêmes plans, mêmes instants. En paysage la poursuite est filmée de
 * trois quarts : rien ici ne suppose une caméra de face, tout passe par sa matrice.
 */
import { wrappedRunAsset } from '@/components/wrapped/wrappedRunAssets';
import { drawCanvasImage } from '@/utils/wrappedCanvasLayout';
import { fit, fontString, paint, rgba, type Block } from '@/utils/wrappedPageCardKit';
import { WRAPPED_POSTER_RADIUS_RATIO } from '@/utils/wrappedPosterGeometry';
import { wrappedImageUrl } from '@/utils/wrappedPresentation';
import type { WrappedRoomQuad } from '@/utils/wrappedRoom';
import { WRAPPED_RACE_TIMES, WRAPPED_RUN_GANTRIES, WRAPPED_RUN_TALL, wrappedRunCursor, wrappedRunMarks, type WrappedRunCamera, type WrappedRunLayout, type WrappedRunMeta } from '@/utils/wrappedRun';
import { wrappedTrackAt, wrappedTrackCamera, wrappedTrackFinish, wrappedTrackMinutes, wrappedTrackProject, wrappedTrackRace, type WrappedTrackCamera, type WrappedTrackRace } from '@/utils/wrappedTrack';
import type { WrappedPalette } from '@/utils/wrappedTheme';
import { breathe, clamp, drawRoundedRectPath, ease, halo, lerp, monthLabels, pulse, quadPath, random, release, repose, rgbOf, shade, sheet, smooth, span, tabular, view, warp, warpSheet, wobble, type Env, type Plan, type Sheet } from './kit';

export { WRAPPED_RACE_TIMES };

export function createRacePlan(layout: WrappedRunLayout = WRAPPED_RUN_TALL): Plan {
    const { width: W, height: H } = layout;
    /** Pas de temps pour mesurer une vitesse (secondes du film). */
    const TICK = 1 / 60;
    // ─── Le déroulé (secondes du film) ───────────────────────────────────────────
    const { from: T0, go: GO, lead: LEAD_AT, duel: DUEL_AT, finish: FINISH, to: END } = WRAPPED_RACE_TIMES;
    const SLOW_AT = 8.75;
    /** Feux rouges, de gauche à droite : deux, puis deux, puis le dernier. Chaque allumage est un coup. */
    const LIGHTS_AT = [4.5, 4.5, 5, 5, 5.5], HITS = [4.5, 5, 5.5];
    const SPEED = 24, PERIOD = 6, LOOP = 15;
    /**
     * Finesse des trente images des deux boucles, par rapport à celle de la
     * toile : la piste file et son flou de vitesse cache le détail. La grille de
     * départ, immobile deux secondes, garde toute sa finesse. Sur un grand écran
     * (la page, en paysage), le cadrage demande les boucles entières.
     */
    const LOOP_FINE = layout.loop ?? 0.75;
    /** À l'arrêt sur image : de combien les deux premiers et leurs mots se décalent (la page y loge son classement). */
    const ASIDE = layout.aside?.x ?? 0;
    /** Mètres pour toute la piste ; au-delà de FAR mètres de retard, les écarts se tassent (tout le monde reste à l'image). */
    const SPREAD = 22, FAR = 9;
    /** Où se tient le premier, devant l'origine du peloton, selon la caméra. */
    const LEAD_P = { lead: 0.2, duel: 0.8 };
    /** Fin du ralenti : la piste ne file plus qu'à 1,5 m/s. */
    const SLOW_END = 1.5;
    /** Ordre d'arrivée des affiches sur la grille : du milieu vers les bords. */
    const DROP = [2, 1, 3, 0, 4];
    /** La bande à damier : de 20 cm derrière les pieds du premier à 1 m devant lui, à l'arrêt sur image. */
    const LINE = { back: 0.2, front: 1, cell: 0.4 };
    const RED = '255,52,44', GREEN = '64,232,120';

    type PlateName = WrappedRunCamera;
    type Scene = 'start' | 'lead' | 'duel';
    const PLATE: Record<Scene, PlateName> = { start: 'grid', lead: 'lead', duel: 'duel' };
    const FROM: Record<Scene, number> = { start: T0, lead: LEAD_AT, duel: DUEL_AT };

    // ─── Ce que le plan charge ───────────────────────────────────────────────────
    type Plate = ImageBitmap | HTMLImageElement;
    interface Shot { meta: WrappedRunMeta; camera: WrappedTrackCamera; plates: Plate[] }
    interface Card { poster: HTMLCanvasElement; mirror: HTMLCanvasElement | null; title: string; upper: string }

    const shots = {} as Record<PlateName, Shot>;
    let field: WrappedTrackRace;
    let cards: Card[] = [];
    let names: string[] = [];
    /** Le mot de chaque portique, du premier au dernier (`null` : son tableau reste noir). */
    let boards: (HTMLCanvasElement | null)[] = [];
    let yearBoard: HTMLCanvasElement | null = null;
    let steps = 12;
    /** Le portique où finit chaque mois couru, et la durée moyenne d'un mois (secondes). */
    let marks: number[] = wrappedRunMarks(12);
    let pace = 0.25;
    /** Changements de tête : l'instant, le nouveau premier, l'ancien. */
    let changes: { t: number; leader: number; previous: number }[] = [];
    /** Pour chaque titre, les instants où il gagne une place. */
    let gains: number[][] = [];
    /** Pour chaque titre : l'instant où son premier mois commence ; il entre alors dans les plans de poursuite. */
    let starts: number[] = [];
    let margin = 0;
    let topStart = 1;
    /** Les textes déjà mis en ligne : mesurer un mot coûte, et les mêmes reviennent d'une image à l'autre. */
    const blocks = new Map<string, Block>();
    const lineOf = (ctx: CanvasRenderingContext2D, text: string, width: number, size: number, tracking: number, min: number): Block => {
        const key = `${text}|${Math.round(width)}|${size}|${tracking}|${min}`;
        let block = blocks.get(key);
        if (!block) {
            block = fit(ctx, text, width, 1, { size, display: true, tracking }, min, 1);
            blocks.set(key, block);
        }
        return block;
    };
    /** La toile où chaque affiche est habillée avant d'être posée sur la piste. */
    let scratch: Sheet | null = null;
    let ready = false;

    const sceneAt = (t: number): Scene => (t < LEAD_AT ? 'start' : t < DUEL_AT ? 'lead' : 'duel');

    // Du début du ralenti à la ligne : assez de mètres pour que le dernier portique soit au-dessus
    // du premier à l'arrêt sur image. Sous lui, le damier.
    const lastGantry = () => 3 + PERIOD * (WRAPPED_RUN_GANTRIES - 1);
    const slowRun = (elapsed: number, tau: number) => SLOW_END * elapsed + (SPEED - SLOW_END) * tau * (1 - Math.exp(-elapsed / tau));
    let tau = 0.22;
    function settle() {
        const from = 3 + SPEED * (SLOW_AT - LEAD_AT), wanted = lastGantry() - LEAD_P.duel - from;
        let low = 0.02, high = 2;
        for (let step = 0; step < 48; step += 1) {
            const middle = (low + high) / 2;
            if (slowRun(FINISH - SLOW_AT, middle) > wanted) high = middle;
            else low = middle;
        }
        tau = (low + high) / 2;
    }

    /** Mètres parcourus par le premier depuis le départ. */
    function distance(t: number): number {
        if (t <= GO) return 0;
        if (t <= LEAD_AT) return 48 * (t - GO) ** 2;
        if (t <= SLOW_AT) return 3 + SPEED * (t - LEAD_AT);
        return 3 + SPEED * (SLOW_AT - LEAD_AT) + slowRun(Math.min(t, FINISH) - SLOW_AT, tau);
    }
    const speed = (t: number) => (t <= GO ? 0 : t <= LEAD_AT ? 96 * (t - GO) : t <= SLOW_AT ? SPEED : t < FINISH ? SLOW_END + (SPEED - SLOW_END) * Math.exp(-(t - SLOW_AT) / tau) : 0);
    /** Curseur des mois : 0 sur la grille, 1 à la fin du premier mois… Un portique tous les six mètres ; `marks` dit lesquels ferment un mois. */
    const cursor = (t: number) => (t <= GO ? 0 : t <= LEAD_AT ? (t - GO) / (LEAD_AT - GO) : wrappedRunCursor(marks, 1 + (distance(t) - 3) / PERIOD));
    /** Nom du mois en cours quand le curseur est à `c`. */
    const monthAt = (c: number) => names[(field.months[clamp(Math.floor(c), 0, steps - 1)] ?? 1) - 1] ?? '';

    function posterSheet(env: Env, title: string, image: HTMLImageElement | null): HTMLCanvasElement {
        const width = 360, height = 540, layer = sheet(width, height), pen = layer.ctx;
        drawRoundedRectPath(pen, 0, 0, width, height, width * WRAPPED_POSTER_RADIUS_RATIO);
        pen.clip();
        pen.fillStyle = env.tone.night;
        pen.fillRect(0, 0, width, height);
        if (image) drawCanvasImage(pen, image, 0, 0, width, height, 'cover');
        else {
            const block = fit(pen, title, width * 0.8, 4, { size: 46, display: true }, 28, 1.1);
            paint(pen, block, width / 2, (height - block.height) / 2, rgba(env.tone.paper, 0.86), 'center');
        }
        const light = pen.createLinearGradient(0, 0, 0, height);
        light.addColorStop(0, 'rgba(255,255,255,0.16)');
        light.addColorStop(0.24, 'rgba(255,255,255,0)');
        light.addColorStop(0.6, 'rgba(0,0,0,0)');
        light.addColorStop(1, 'rgba(0,0,0,0.34)');
        pen.fillStyle = light;
        pen.fillRect(0, 0, width, height);
        drawRoundedRectPath(pen, 1.25, 1.25, width - 2.5, height - 2.5, width * WRAPPED_POSTER_RADIUS_RATIO);
        pen.lineWidth = 2.5;
        pen.strokeStyle = 'rgba(255,255,255,0.24)';
        pen.stroke();
        return layer.canvas;
    }

    /** Le reflet d'une affiche dans le sol mouillé : la même image renversée, qui s'éteint en s'éloignant des pieds. */
    function mirrorSheet(image: HTMLImageElement): HTMLCanvasElement {
        const width = 240, height = 360, layer = sheet(width, height), pen = layer.ctx;
        pen.save();
        pen.translate(0, height);
        pen.scale(1, -1);
        drawCanvasImage(pen, image, 0, 0, width, height, 'cover');
        pen.restore();
        const fade = pen.createLinearGradient(0, 0, 0, height);
        fade.addColorStop(0, 'rgba(0,0,0,1)');
        fade.addColorStop(0.22, 'rgba(0,0,0,0.5)');
        fade.addColorStop(0.62, 'rgba(0,0,0,0)');
        pen.globalCompositeOperation = 'destination-in';
        pen.fillStyle = fade;
        pen.fillRect(0, 0, width, height);
        return layer.canvas;
    }

    /** Un mot en lettres de lumière, à poser sur le tableau noir d'un portique. */
    function boardSheet(tone: WrappedPalette, label: string): HTMLCanvasElement {
        const width = 920, height = 192, layer = sheet(width, height), pen = layer.ctx;
        pen.font = fontString({ size: 138, display: true });
        pen.textAlign = 'center';
        pen.textBaseline = 'alphabetic';
        const cap = pen.measureText('H').actualBoundingBoxAscent || 100;
        pen.fillStyle = tone.paper;
        pen.shadowColor = rgba(tone.light, 0.95);
        pen.shadowBlur = 30;
        pen.fillText(label, width / 2, height / 2 + cap / 2);
        pen.shadowBlur = 0;
        pen.fillText(label, width / 2, height / 2 + cap / 2);
        return layer.canvas;
    }

    // ─── Le classement ───────────────────────────────────────────────────────────
    const places = (c: number) => field.runners.map(runner => wrappedTrackAt(runner, c));
    /** Retard de chaque titre sur la tête (mètres). La tête est lissée : un dépassement ne fait pas sauter la caméra. */
    function gaps(c: number): number[] {
        const at = places(c), top = Math.log(at.reduce((sum, value) => sum + Math.exp(40 * value), 0)) / 40;
        return at.map(value => FAR * Math.tanh((top - value) * SPREAD / FAR));
    }
    /** Du premier au dernier : indices dans `field.runners`. */
    function standings(c: number): number[] {
        const at = places(c);
        return at.map((_, index) => index).sort((a, b) => at[b] - at[a] || a - b);
    }

    /** Place d'un titre le long de la piste, en mètres : devant la ligne de départ (grille) ou devant l'origine du peloton. */
    function along(index: number, t: number, scene: Scene, gap: number[] | null): number {
        if (scene === 'start') {
            if (t <= GO || starts[index] > LEAD_AT) return 0;
            const run = clamp((t - GO) / (LEAD_AT - GO));
            return (1.6 + 2.4 * Math.min(1, wrappedTrackAt(field.runners[index], 2) / topStart)) * run * run;
        }
        return LEAD_P[PLATE[scene] as 'lead' | 'duel'] - (gap ? gap[index] : 0);
    }

    interface Runner { index: number; s: number; p: number; z: number; lean: number; alpha: number; rel: number; dim: number }
    function pack(t: number, scene: Scene): Runner[] {
        const lanes = shots[PLATE[scene]].meta.lanes, chase = scene !== 'start';
        const now = chase ? gaps(cursor(t)) : null, before = chase ? gaps(cursor(t - TICK)) : null;
        const list: Runner[] = [];
        field.runners.forEach((runner, index) => {
            if (chase && t < starts[index]) return;
            const p = along(index, t, scene, now), rel = (p - along(index, t - TICK, scene, before)) / TICK;
            let z = 0, alpha = 1, lean = 0.06, sway = 0, dim = 0;
            if (scene === 'start') {
                const at = T0 + DROP.indexOf(runner.lane) * 0.06, goes = starts[index] <= LEAD_AT;
                z = 3.4 * (1 - ease.out(span(t, at, at + 0.32)));
                alpha = span(t, at, at + 0.07);
                const tense = t < GO ? span(t, 5.5, GO) : 0;
                sway = 0.016 * tense * Math.sin(t * 95 + index * 2.1);
                lean = t < GO ? -0.08 * tense : goes ? 0.42 * span(t, GO, GO + 0.1) : 0.03;
                // Ceux dont le mois n'est pas encore venu restent sur la ligne, éteints.
                dim = goes ? 0 : 0.52 * span(t, GO, GO + 0.1);
            } else {
                sway = 0.07 * wobble(t * 1.7 + index * 3.1, 11 + index);
                lean = clamp(0.07 + 0.045 * rel, 0, 0.44);
                alpha = starts[index] <= FROM[scene] ? 1 : span(t, starts[index], starts[index] + 0.15);
            }
            list.push({ index, s: lanes[runner.lane] + sway, p, z, lean, alpha, rel, dim });
        });
        return list;
    }

    /** Où regarde la caméra du haut : vers le couloir du premier, d'un mouvement souple à chaque changement de tête. */
    function leadFocus(t: number): number {
        const laneX = (index: number) => wrappedTrackProject(shots.lead.camera, shots.lead.meta.lanes[field.runners[index].lane], LEAD_P.lead, 1)[0];
        if (!changes.length) return W / 2;
        let x = laneX(changes[0].leader);
        for (let index = 1; index < changes.length; index += 1) x = lerp(x, laneX(changes[index].leader), ease.soft(span(t, changes[index].t - 0.1, changes[index].t + 0.3)));
        return x;
    }

    // ─── Chargement ──────────────────────────────────────────────────────────────
    async function prepare(env: Env) {
        dispose();
        const found = wrappedTrackRace(env.data);
        if (!found) throw new Error('course : pas de course dans les données');
        field = found;
        steps = field.months.length;
        marks = wrappedRunMarks(steps);
        pace = 0.25 * (WRAPPED_RUN_GANTRIES - 1) / Math.max(1, steps - 1);
        settle();
        topStart = Math.max(1e-6, ...field.runners.map(runner => wrappedTrackAt(runner, 2)));
        margin = wrappedTrackFinish(field)?.margin ?? 0;

        const asset = wrappedRunAsset(layout.kind);
        if (!asset) throw new Error('course : rendus absents');
        // Une image décodée une fois pour toutes, à la finesse de la toile : la boucle en montre soixante par seconde,
        // et trente et une images décodées en grand pèsent plus de cent mégaoctets.
        const plate = async (src: string, fine: number, [wide, tall]: readonly [number, number]): Promise<Plate> => {
            const ready = await env.bitmap(src, fine < 0.99 ? { width: Math.max(1, Math.round(wide * fine)), height: Math.max(1, Math.round(tall * fine)) } : undefined);
            const image = ready ?? await env.load(src);
            if (!image) throw new Error('course : rendu absent');
            return image;
        };
        const loaded = await Promise.all((['grid', 'lead', 'duel'] as const).map(async name => {
            const { meta, frames } = asset[name];
            const shot: Shot = { meta, camera: wrappedTrackCamera(meta, { scale: W / meta.size[0], x: 0, y: 0 }), plates: await Promise.all(frames.map(src => plate(src, Math.min(1, env.density * (frames.length > 1 ? LOOP_FINE : 1)), meta.image))) };
            return [name, shot] as const;
        }));
        for (const [name, shot] of loaded) shots[name] = shot;
        scratch = sheet(360, 540);

        const images = await Promise.all(field.runners.map(runner => env.load(wrappedImageUrl(runner.item.poster_path, 'w500'))));
        // Une affiche, puis la main rendue : la course se prépare pendant que la page d'avant s'anime.
        cards = [];
        for (const [index, runner] of field.runners.entries()) {
            const image = images[index];
            cards.push({ poster: posterSheet(env, runner.item.title, image), mirror: image ? mirrorSheet(image) : null, title: runner.item.title, upper: runner.item.title.toLocaleUpperCase(env.language) });
            await breathe(env);
        }
        names = monthLabels(env.language);
        // On passe sous le nom d'un mois au moment où il commence ; le dernier portique est l'arrivée.
        boards = Array.from({ length: WRAPPED_RUN_GANTRIES }, () => null);
        for (let stop = 1; stop < steps; stop += 1) {
            boards[marks[stop - 1] - 1] = boardSheet(env.tone, names[field.months[stop] - 1] ?? '');
            if (stop % 4 === 0) await breathe(env);
        }
        boards[WRAPPED_RUN_GANTRIES - 1] = boardSheet(env.tone, env.t('wrappedFilm.finishLine').toLocaleUpperCase(env.language));
        yearBoard = boardSheet(env.tone, String(env.data.year));
        await breathe(env);

        // Chaque titre se met à courir au début de son premier mois regardé : quand le premier passe sous le portique qui ferme le mois d'avant.
        const firstStop = (index: number) => Math.max(1, field.runners[index].minutes.findIndex((value, stop) => stop > 0 && value > 0));
        starts = field.runners.map((_, index) => {
            const stop = firstStop(index);
            return stop < 2 ? GO : LEAD_AT + (marks[stop - 2] - 1) * PERIOD / SPEED;
        });

        // Les changements de place, relevés d'avance : la caméra et les numéros y réagissent.
        changes = [];
        gains = field.runners.map(() => []);
        let before: number[] | null = null;
        for (let t = LEAD_AT; t <= FINISH; t += 1 / 240) {
            const order = standings(cursor(t)), seen = order.filter(index => starts[index] <= t);
            if (!changes.length || order[0] !== changes[changes.length - 1].leader) changes.push({ t, leader: order[0], previous: changes.length ? changes[changes.length - 1].leader : -1 });
            if (before && before.length === seen.length) for (const index of seen) if (seen.indexOf(index) < before.indexOf(index)) gains[index].push(t);
            before = seen;
        }
        ready = true;
    }

    /** Rend les images décodées et les toiles : la course ne garde rien après elle. */
    function dispose() {
        for (const shot of Object.values(shots)) for (const plate of shot.plates) if ('close' in plate) plate.close();
        for (const name of Object.keys(shots) as PlateName[]) delete (shots as Partial<Record<PlateName, Shot>>)[name];
        release(...cards.flatMap(card => [card.poster, card.mirror]), ...boards, yearBoard, scratch);
        cards = [];
        boards = [];
        yearBoard = null;
        scratch = null;
        blocks.clear();
        ready = false;
    }

    // ─── Dessin ──────────────────────────────────────────────────────────────────
    function draw(ctx: CanvasRenderingContext2D, t: number, env: Env) {
        const work = scratch;
        if (!ready || !work) return;
        const { tone } = env;
        const scene = sceneAt(t), shot = shots[PLATE[scene]], chase = scene !== 'start', since = FROM[scene];
        // Le monde s'arrête à la photo-finish ; la caméra et les textes, eux, continuent.
        const world = Math.min(t, FINISH), frozen = t >= FINISH;
        const D = distance(world), c = cursor(world), v = speed(world);
        const project = (s: number, p: number, z: number) => wrappedTrackProject(shot.camera, s, p, z);
        const flat = (s: number, p: number, z: number): [number, number] => { const [x, y] = project(s, p, z); return [x, y]; };
        const runners = pack(world, scene), earlier = pack(world - 0.5 * env.step, scene);
        const order = standings(c);
        const leader = chase ? order[0] : -1;
        const [posterWidth, posterHeight] = shot.meta.poster;
        const light = rgbOf(tone.light), gold = rgbOf(tone.highlight);
        const passes = gains.flat().filter(at => at >= since), leads = changes.slice(1).map(change => change.t).filter(at => at >= since);
        const kick = 0.5 * passes.reduce((sum, at) => sum + pulse(t, at, 9), 0) + leads.reduce((sum, at) => sum + pulse(t, at, 7), 0);
        const shake = (amount: number, seed: number): [number, number] => [amount * wobble(t * 12, seed), amount * wobble(t * 13, seed + 1)];
        const greenOn = !chase && t >= GO;
        const redOn = chase || greenOn ? 0 : LIGHTS_AT.filter(at => t >= at).length;

        // ── La caméra, en deux dimensions : elle pousse, tremble, suit le premier, encaisse chaque dépassement.
        // `frame` garde le rendu bord à bord : le décalage ne dépasse jamais ce que le zoom a rogné.
        const frame = (zoom: number, cx: number, cy: number, panX: number, panY: number, tilt = 0) => {
            const edge = tilt ? 14 : 2;
            view(ctx, zoom, cx, cy, clamp(panX, -(W - cx) * (zoom - 1) + edge, cx * (zoom - 1) - edge), clamp(panY, -(H - cy) * (zoom - 1) + edge, cy * (zoom - 1) - edge), tilt);
        };
        ctx.save();
        if (scene === 'start') {
            // Un cran de zoom à chaque feu, puis elle recule d'un coup quand ça part.
            let zoom = 1.03 + 0.02 * span(t, T0, GO);
            for (const at of HITS) zoom += 0.1 * ease.out(span(t, at, at + 0.16));
            zoom = lerp(zoom, 1.05, ease.out(span(t, GO, GO + 0.12)));
            const hit = HITS.reduce((sum, at) => sum + pulse(t, at, 12), 0) + 1.6 * pulse(t, GO, 9);
            const [dx, dy] = shake(7 * hit + (t < GO ? 1.6 * span(t, 5.5, GO) : 0), 21);
            frame(zoom, W / 2, layout.pivot.start, dx, dy);
        } else if (scene === 'lead') {
            const [dx, dy] = shake(2.2, 31);
            frame(1.12 + 0.04 * span(t, LEAD_AT, DUEL_AT) + 0.03 * kick, W / 2, layout.pivot.lead,
                (W / 2 - leadFocus(t)) * 0.2 + 7 * wobble(t * 1.3, 3) + dx, 6 * wobble(t * 1.7, 4) + dy, 0.006 * wobble(t * 0.9, 5));
        } else {
            // À l'arrêt sur image, elle recadre sur les deux premiers.
            const still = ease.out(span(t, FINISH, FINISH + 0.5));
            const first = runners.find(runner => runner.index === order[0]), second = runners.find(runner => runner.index === order[1]);
            let cx = W / 2, cy = layout.pivot.duel, panX = 0, panY = 0;
            let zoom = 1.05 + 0.05 * span(t, DUEL_AT, FINISH) + 0.03 * kick + 0.14 * still;
            if (first && second) {
                const a = flat(first.s, first.p, 1), b = flat(second.s, second.p, 1), px = (a[0] + b[0]) / 2, py = (a[1] + b[1]) / 2;
                cx = lerp(cx, px, still);
                cy = lerp(cy, py, still);
                panX = (W / 2 + ASIDE - px) * still;
                panY = (layout.pivot.finish - py) * still;
                // L'écart en heures s'écrit au-dessus d'eux : le haut des deux affiches, pastille comprise, reste sous
                // ses chiffres avec un jour. La caméra serre moins, puis, s'il le faut encore, les descend.
                const top = Math.min(...[first, second].map(runner => {
                    const left = flat(runner.s - posterWidth / 2, runner.p + runner.lean, runner.z + posterHeight);
                    const right = flat(runner.s + posterWidth / 2, runner.p + runner.lean, runner.z + posterHeight);
                    return left[1] - 0.7 * clamp(Math.abs(right[0] - left[0]) * 0.17, 15, 46);
                }));
                const clear = layout.verdict[1] + 34 + 40, reach = py - top;
                if (reach > 0) {
                    const fit = Math.max(1.16, (layout.pivot.finish - clear) / reach);
                    zoom -= Math.max(0, zoom - fit) * still;
                    panY += Math.max(0, clear - (layout.pivot.finish - reach * zoom)) * still;
                }
            }
            const [dx, dy] = shake(2.2 * smooth(v, 2, 16), 51);
            frame(zoom, cx, cy,
                panX + 8 * wobble(world * 1.3, 6) + dx, panY + 6 * wobble(world * 1.7, 7) + dy, 0.005 * wobble(world * 0.9, 8));
        }

        // ── Le rendu : une image fixe sur la grille, la boucle de quinze images ensuite.
        const scale = W / shot.meta.size[0];
        if (!chase) ctx.drawImage(shot.plates[0], 0, 0, W, shot.meta.size[1] * scale);
        else {
            const phase = Math.round((((D - 3) % PERIOD) + PERIOD) % PERIOD / PERIOD * LOOP * 1e5) / 1e5;
            const first = Math.floor(phase) % LOOP, blend = phase - Math.floor(phase);
            ctx.drawImage(shot.plates[first], 0, 0, W, shot.meta.size[1] * scale);
            if (blend > 0.02) {
                ctx.globalAlpha = blend;
                ctx.drawImage(shot.plates[(first + 1) % LOOP], 0, 0, W, shot.meta.size[1] * scale);
                ctx.globalAlpha = 1;
            }
        }

        // Le rendu, gris, prend la couleur de l'ambiance sans perdre ses lumières (comme sur la page).
        ctx.save();
        ctx.globalCompositeOperation = 'color';
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = tone.primary;
        ctx.fillRect(0, 0, W, shot.meta.size[1] * scale);
        ctx.restore();

        // ── Les mots de lumière sur les tableaux : l'année sur la grille, puis un mois par portique.
        const shutter = chase ? v * 0.9 * env.step : 0;
        const board = (picture: HTMLCanvasElement, p: number, strength: number) => {
            const { half, z, p: face } = shot.meta.board;
            const at = (where: number): WrappedRoomQuad | null => {
                const points = [project(-half * 0.92, where + face, z[1] - 0.06), project(half * 0.92, where + face, z[1] - 0.06), project(half * 0.92, where + face, z[0] + 0.06), project(-half * 0.92, where + face, z[0] + 0.06)];
                if (points.some(point => point[2] < 0.5)) return null;
                return [[points[0][0], points[0][1]], [points[1][0], points[1][1]], [points[2][0], points[2][1]], [points[3][0], points[3][1]]];
            };
            const middle = at(p);
            if (!middle || middle[3][1] < -60 || middle[0][1] > H + 60) return;
            // En haut de l'image, le compteur de mois prend le relais : le mot du tableau s'efface derrière lui.
            if (chase) strength *= smooth((middle[0][1] + middle[3][1]) / 2, layout.boards[0], layout.boards[1]);
            if (strength < 0.02) return;
            const later = at(p - shutter);
            const travel = later ? Math.hypot(later[0][0] - middle[0][0], later[0][1] - middle[0][1]) : 0;
            const samples = clamp(Math.round(travel / 3), 1, 12);
            // Mis en perspective une fois ; le flou n'est que ce calque, reposé le long du trajet.
            const warped = warpSheet(picture, middle, 2);
            if (!warped) return;
            for (let index = 0; index < samples; index += 1) {
                const quad = samples > 1 ? at(p + (index / (samples - 1) - 0.5) * shutter) : middle;
                if (quad) repose(ctx, warped, middle, quad, strength * (samples > 1 ? 1.25 / samples : 1));
            }
            release(warped.canvas);
        };
        if (!chase) { if (yearBoard) board(yearBoard, 0, 0.92); } else {
            for (let gantry = Math.max(1, Math.ceil((D - 78) / PERIOD + 1)); gantry <= WRAPPED_RUN_GANTRIES; gantry += 1) {
                const p = 3 + PERIOD * (gantry - 1) - D, picture = boards[gantry - 1];
                if (p > 4.4) break;
                if (picture) board(picture, p, clamp(1.2 + p / 46, 0.25, 1));
            }
        }

        // ── La ligne d'arrivée : le damier arrive sous la caméra pendant le ralenti.
        if (scene === 'duel') {
            const line = lastGantry() - D;
            if (line - LINE.back < 3.2) {
                const rows = Math.round((LINE.back + LINE.front) / LINE.cell), samples = clamp(Math.round(shutter / 0.06), 1, 6);
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.fillStyle = `rgba(255,255,255,${0.86 / samples})`;
                for (let sample = 0; sample < samples; sample += 1) {
                    const shift = samples > 1 ? (sample / (samples - 1) - 0.5) * shutter : 0;
                    // Les cases d'une pose ne se touchent que par les coins : un seul tracé les peint toutes.
                    ctx.beginPath();
                    for (let row = 0; row < rows; row += 1) {
                        for (let column = 0; column < 20; column += 1) {
                            if ((row + column) % 2) continue;
                            const s = -4 + column * LINE.cell, near = line + shift + LINE.front - row * LINE.cell, far = near - LINE.cell;
                            const corners = [project(s, far, 0.004), project(s + LINE.cell, far, 0.004), project(s + LINE.cell, near, 0.004), project(s, near, 0.004)];
                            if (corners.some(point => point[2] < 0.5)) continue;
                            corners.forEach(([x, y], corner) => (corner ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
                            ctx.closePath();
                        }
                    }
                    ctx.fill();
                }
                ctx.restore();
            }
        }

        // ── Les affiches, de la plus lointaine à la plus proche.
        const quadOf = (runner: Pick<Runner, 's' | 'p' | 'z' | 'lean'>): WrappedRoomQuad | null => {
            const half = posterWidth / 2;
            const points = [project(runner.s - half, runner.p + runner.lean, runner.z + posterHeight), project(runner.s + half, runner.p + runner.lean, runner.z + posterHeight),
                project(runner.s + half, runner.p, runner.z), project(runner.s - half, runner.p, runner.z)];
            if (points.some(point => point[2] < 0.55)) return null;
            return [[points[0][0], points[0][1]], [points[1][0], points[1][1]], [points[2][0], points[2][1]], [points[3][0], points[3][1]]];
        };
        // De la plus lointaine à la plus proche, vues de la caméra : de face c'est l'ordre de la piste, de trois quarts le couloir compte aussi.
        const depth = new Map(runners.map(runner => [runner.index, project(runner.s, runner.p, 0)[2]]));
        const back = [...runners].sort((a, b) => depth.get(b.index)! - depth.get(a.index)!);
        const quads = new Map(back.map(runner => [runner.index, quadOf(runner)]));

        for (const runner of back) {
            const quad = quads.get(runner.index);
            if (!quad || runner.alpha <= 0) continue;
            // L'ombre, couchée sur la piste sous les pieds.
            const [x, y] = flat(runner.s, runner.p, 0), wide = Math.abs(quad[2][0] - quad[3][0]);
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(Math.atan2(quad[2][1] - quad[3][1], quad[2][0] - quad[3][0]));
            ctx.scale(wide * 0.66, Math.max(3, wide * 0.13));
            const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
            const dark = 0.78 * runner.alpha * (1 - 0.7 * clamp(runner.z / 3.4));
            shadow.addColorStop(0, `rgba(0,0,0,${dark})`);
            shadow.addColorStop(0.5, `rgba(0,0,0,${dark * 0.5})`);
            shadow.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = shadow;
            ctx.fillRect(-1, -1, 2, 2);
            ctx.restore();
        }

        for (const runner of back) {
            const quad = quads.get(runner.index), card = cards[runner.index], index = runner.index;
            if (!quad || runner.alpha <= 0) continue;
            const half = posterWidth / 2, wide = Math.abs(quad[1][0] - quad[0][0]);
            const boost = chase ? smooth(runner.rel, 1.2, 4.5) : starts[index] <= LEAD_AT ? span(t, GO, GO + 0.1) : 0;

            // L'élan : des traits de lumière derrière celle qui remonte ou qui s'élance.
            if (boost > 0.04) {
                const next = random(300 + index);
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.lineCap = 'round';
                for (let line = 0; line < 11; line += 1) {
                    const ds = (next() * 2 - 1) * half, z = 0.12 + next() * (posterHeight - 0.2), length = (1 + 2.8 * boost) * (0.6 + next() * 0.8);
                    const head = project(runner.s + ds, runner.p - 0.04, runner.z + z), tail = project(runner.s + ds, runner.p - 0.04 - length, runner.z + z);
                    if (head[2] < 0.6) continue;
                    const stroke = ctx.createLinearGradient(head[0], head[1], tail[0], tail[1]);
                    stroke.addColorStop(0, `rgba(${index === leader ? gold : light},${0.55 * boost})`);
                    stroke.addColorStop(1, `rgba(${light},0)`);
                    ctx.strokeStyle = stroke;
                    ctx.lineWidth = Math.max(1.5, wide * 0.014);
                    ctx.beginPath();
                    ctx.moveTo(head[0], head[1]);
                    ctx.lineTo(tail[0], tail[1]);
                    ctx.stroke();
                }
                ctx.restore();
            }

            // Le reflet dans la piste mouillée.
            if (card.mirror && runner.z < 0.02) {
                const low = [project(runner.s + half, runner.p, -posterHeight), project(runner.s - half, runner.p, -posterHeight)];
                if (low.every(point => point[2] > 0.55)) warp(ctx, card.mirror, [quad[3], quad[2], [low[0][0], low[0][1]], [low[1][0], low[1][1]]], { steps: 2, alpha: 0.26 * runner.alpha });
            }

            // L'affiche habillée pour cette image : éteinte, sous une lampe, sous les feux du départ.
            const pen = work.ctx;
            pen.save();
            pen.globalCompositeOperation = 'copy';
            pen.globalAlpha = 1;
            pen.drawImage(card.poster, 0, 0);
            pen.globalCompositeOperation = 'source-atop';
            if (runner.dim > 0.01) {
                pen.fillStyle = rgba(tone.ink, runner.dim);
                pen.fillRect(0, 0, 360, 540);
            }
            let lamp = 0;
            if (chase) for (let month = Math.floor((D + runner.p - 3) / PERIOD) - 1; month <= Math.floor((D + runner.p - 3) / PERIOD) + 3; month += 1) {
                const pool = 3 + PERIOD * (month - 1) - D + 2.3;
                lamp += Math.exp(-(((runner.p - pool) / 1.5) ** 2));
            }
            const wash = (rgb: string, strength: number, reach: number) => {
                if (strength <= 0.005) return;
                const veil = pen.createLinearGradient(0, 0, 0, 540 * reach);
                veil.addColorStop(0, `rgba(${rgb},${strength})`);
                veil.addColorStop(1, `rgba(${rgb},0)`);
                pen.fillStyle = veil;
                pen.fillRect(0, 0, 360, 540 * reach);
            };
            const gain = Math.max(0, ...gains[index].filter(at => at >= since).map(at => pulse(t, at, 7)));
            wash('255,255,255', 0.22 * Math.min(1, lamp), 0.7);
            wash(RED, 0.07 * redOn * (1 - runner.dim), 0.8);
            wash(GREEN, greenOn ? 0.3 * (1 - 1.6 * runner.dim) : 0, 0.8);
            wash('255,255,255', 0.4 * gain, 1);
            pen.restore();

            // Vite devant la caméra, elle laisse un flou : plusieurs poses dans la même image.
            const old = earlier.find(other => other.index === index), oldQuad = old ? quadOf(old) : null;
            const move = oldQuad ? Math.max(...quad.map((point, corner) => Math.hypot(point[0] - oldQuad[corner][0], point[1] - oldQuad[corner][1]))) : 0;
            const poses = clamp(Math.ceil(move / 2.5), 1, 24);
            if (poses === 1) {
                ctx.save();
                ctx.shadowColor = 'rgba(0,0,0,0.5)';
                ctx.shadowBlur = shade(ctx, wide * 0.1, W);
                ctx.globalAlpha = runner.alpha;
                quadPath(ctx, quad);
                ctx.fillStyle = tone.ink;
                ctx.fill();
                ctx.restore();
            }
            // Mise en perspective une fois ; chaque pose du flou n'est que ce calque, reposé un peu plus loin.
            const warped = warpSheet(work.canvas, quad, 2);
            if (warped) {
                for (let pose = 0; pose < poses; pose += 1) {
                    const part = poses > 1 ? pose / (poses - 1) : 0;
                    const shape = part && old ? quadOf({ s: lerp(runner.s, old.s, part), p: lerp(runner.p, old.p, part), z: lerp(runner.z, old.z, part), lean: lerp(runner.lean, old.lean, part) }) : quad;
                    if (shape) repose(ctx, warped, quad, shape, runner.alpha / (pose + 1));
                }
                release(warped.canvas);
            }

            // L'or du premier.
            if (index === leader) {
                const born = changes.reduce<number>((last, change) => (change.t <= t && change.leader === index ? change.t : last), LEAD_AT);
                ctx.save();
                ctx.lineJoin = 'round';
                ctx.shadowColor = `rgba(${gold},0.7)`;
                ctx.shadowBlur = shade(ctx, wide * (0.22 + 0.5 * pulse(t, Math.max(born, since), 6)), W);
                ctx.strokeStyle = tone.highlight;
                ctx.lineWidth = Math.max(2.5, wide * 0.026);
                quadPath(ctx, quad);
                ctx.stroke();
                ctx.restore();
            }

            // Le numéro : la place du titre, accroché au coin de son affiche. Celui du premier est en or.
            if (chase) {
                const bump = Math.max(0, ...gains[index].filter(at => at >= since).map(at => pulse(t, at, 9)));
                const radius = clamp(wide * 0.17, 15, 46) * (1 + 0.45 * bump) * (starts[index] <= since ? 1 : ease.back(span(t, starts[index], starts[index] + 0.2)));
                if (radius > 3) {
                    const x = quad[0][0] + radius * 0.3, y = quad[0][1] + radius * 0.3, first = index === leader;
                    ctx.save();
                    ctx.globalAlpha = runner.alpha;
                    ctx.shadowColor = first ? `rgba(${gold},0.6)` : 'rgba(0,0,0,0.5)';
                    ctx.shadowBlur = shade(ctx, radius * 0.7, W);
                    ctx.beginPath();
                    ctx.arc(x, y, radius, 0, Math.PI * 2);
                    ctx.fillStyle = first ? tone.highlight : rgba(tone.ink, 0.94);
                    ctx.fill();
                    ctx.shadowBlur = 0;
                    if (!first) {
                        ctx.lineWidth = Math.max(1.5, radius * 0.08);
                        ctx.strokeStyle = 'rgba(255,255,255,0.42)';
                        ctx.stroke();
                    }
                    ctx.font = fontString({ size: radius * 1.12, display: true });
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'alphabetic';
                    ctx.fillStyle = first ? tone.ink : tone.paper;
                    ctx.fillText(String(order.indexOf(index) + 1), x, y + (ctx.measureText('H').actualBoundingBoxAscent || radius * 0.8) / 2);
                    ctx.restore();
                }
            }
        }

        // ── Les cinq feux du départ, sous le tableau.
        if (!chase) {
            const { s: across, z, p, r } = shot.meta.lights;
            [...across].sort((a, b) => a - b).forEach((s, index) => {
                const lit = LIGHTS_AT[index];
                if (!greenOn && t < lit) return;
                const rgb = greenOn ? GREEN : RED, hit = pulse(t, greenOn ? GO : lit, 9);
                const [x, y] = flat(s, p, z), [edge] = flat(s + r, p, z), radius = Math.abs(edge - x);
                halo(ctx, x, y, radius * (7 + 5 * hit), rgb, 0.5 + 0.4 * hit);
                const core = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.12);
                core.addColorStop(0, 'rgba(255,255,255,0.98)');
                core.addColorStop(0.42, `rgba(${rgb},1)`);
                core.addColorStop(0.9, `rgba(${rgb},0.9)`);
                core.addColorStop(1, `rgba(${rgb},0)`);
                ctx.fillStyle = core;
                ctx.beginPath();
                ctx.arc(x, y, radius * 1.12, 0, Math.PI * 2);
                ctx.fill();
            });
            // Leur lueur sur la piste, devant les affiches.
            const [gx, gy] = flat(0, 2.6, 0);
            if (redOn) halo(ctx, gx, gy, 760, RED, 0.05 * redOn, 'screen');
            if (greenOn) halo(ctx, gx, gy, 820, GREEN, 0.3, 'screen');
        }

        ctx.restore();

        // ── Le regard serré sur la piste, et un voile sous les textes du bas.
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.scale(W * 1.2, H);
        const vignette = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        vignette.addColorStop(0.56, rgba(tone.ink, 0));
        vignette.addColorStop(1, rgba(tone.ink, 0.66));
        ctx.fillStyle = vignette;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
        if (chase) {
            // Un haut d'image calme derrière le compteur de mois.
            const calm = ctx.createLinearGradient(0, 0, 0, layout.calm);
            calm.addColorStop(0, rgba(tone.ink, 0.88));
            calm.addColorStop(1, rgba(tone.ink, 0));
            ctx.fillStyle = calm;
            ctx.fillRect(0, 0, W, layout.calm);
        }
        if (t >= LEAD_AT) {
            const veil = ctx.createLinearGradient(0, layout.veil, 0, H);
            veil.addColorStop(0, rgba(tone.ink, 0));
            veil.addColorStop(1, rgba(tone.ink, 0.8));
            ctx.fillStyle = veil;
            ctx.fillRect(0, layout.veil, W, H - layout.veil);
        }

        // ── Les éclairs : l'entrée, le départ, chaque changement de caméra, la photo.
        if (t < T0 + 0.1) {
            ctx.fillStyle = rgba(tone.ink, 1 - span(t, T0, T0 + 0.1));
            ctx.fillRect(0, 0, W, H);
        }
        const flash = Math.max(
            t < LEAD_AT ? 0.8 * span(t, LEAD_AT - 0.07, LEAD_AT) ** 2 : 0,
            0.75 * pulse(t, LEAD_AT, 13),
            0.55 * pulse(t, DUEL_AT, 14));
        if (flash > 0.01) {
            ctx.fillStyle = `rgba(${light},${flash})`;
            ctx.fillRect(0, 0, W, H);
        }
        if (frozen) {
            ctx.fillStyle = `rgba(255,255,255,${t - FINISH < 1.5 * env.step ? 1 : 0.9 * Math.exp(-(t - FINISH) * 9)})`;
            ctx.fillRect(0, 0, W, H);
        }

        // ── Les mots du haut : le départ, puis le mois qui passe, puis la photo-finish.
        const upper = (key: string) => env.t(key).toLocaleUpperCase(env.language);
        const word = (text: string, from: number, to: number, size: number, y = layout.words.y, hard = false, x = W / 2, width = layout.words.width) => {
            if (t < from || t >= to + 0.1) return;
            const enter = ease.out(span(t, from, from + 0.14)), leave = span(t, to, to + 0.1);
            const block = lineOf(ctx, text, width, size, -0.012 * size, 60);
            const halo = layout.words.halo === true;
            ctx.save();
            ctx.globalAlpha = (hard ? 1 : span(t, from, from + 0.05)) * (1 - leave);
            ctx.translate(x, y);
            const grow = lerp(1.13, 1, enter) * (1 + 0.12 * leave);
            ctx.scale(grow, grow);
            ctx.shadowColor = halo ? 'rgba(0,0,0,0.9)' : 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = shade(ctx, halo ? 54 : 30, W);
            // Sur un décor chargé (les portiques derrière la grille, en paysage), une première passe épaissit l'ombre.
            if (halo) paint(ctx, block, 0, -block.cap / 2, tone.paper, 'center');
            paint(ctx, block, 0, -block.cap / 2, tone.paper, 'center');
            ctx.restore();
        };
        word(upper('wrappedFilm.marks'), 4.5, 4.9, 122);
        word(upper('wrappedFilm.set'), 5, 5.88, 204);
        word(upper('wrappedFilm.go'), GO, 6.4, 204, layout.words.y, true);

        // Le compteur de mois, comme un compteur de tours : le mois en cours et un cran par mois.
        const counter = ease.out(span(t, 6.5, 6.66)) * (1 - span(t, FINISH - 0.03, FINISH + 0.03));
        if (counter > 0.01) {
            const label = monthAt(c), done = c;
            const fresh = pulse((c - Math.floor(c)) * pace, 0, 16) * smooth(v, 6, 18);
            const width = 384, height = 140, left = (W - width) / 2, top = layout.counter;
            ctx.save();
            ctx.globalAlpha = counter;
            ctx.translate(W / 2, top + height / 2);
            ctx.scale(lerp(0.88, 1, counter), lerp(0.88, 1, counter));
            ctx.translate(-W / 2, -(top + height / 2));
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = shade(ctx, 30, W);
            drawRoundedRectPath(ctx, left, top, width, height, 30);
            ctx.fillStyle = rgba(tone.ink, 0.86);
            ctx.fill();
            ctx.restore();
            drawRoundedRectPath(ctx, left + 1, top + 1, width - 2, height - 2, 29);
            ctx.lineWidth = 2;
            ctx.strokeStyle = `rgba(255,255,255,${0.14 + 0.5 * fresh})`;
            ctx.stroke();
            const block = lineOf(ctx, label, width - 70, 72, 1, 40);
            ctx.save();
            ctx.translate(W / 2, top + 56);
            ctx.scale(1 + 0.12 * fresh, 1 + 0.12 * fresh);
            paint(ctx, block, 0, -block.cap / 2, tone.paper, 'center');
            ctx.restore();
            const tick = 20, gap = 6, total = steps * tick + (steps - 1) * gap;
            for (let index = 0; index < steps; index += 1) {
                const x = W / 2 - total / 2 + index * (tick + gap), y = top + 106, part = clamp(done - index);
                drawRoundedRectPath(ctx, x, y, tick, 7, 3.5);
                ctx.fillStyle = 'rgba(255,255,255,0.22)';
                ctx.fill();
                if (part > 0.02) {
                    drawRoundedRectPath(ctx, x, y, Math.max(7, tick * part), 7, 3.5);
                    ctx.fillStyle = tone.paper;
                    ctx.fill();
                }
            }
            ctx.restore();
        }

        // L'arrêt sur image : le mot, et ce que vaut l'écart en heures.
        if (frozen) {
            word(upper('wrappedTrack.photoFinish'), FINISH + 0.04, END + 1, 132, layout.verdict[0], true, W / 2 + ASIDE, layout.aside?.width ?? layout.words.width);
            const show = ease.out(span(t, FINISH + 0.14, FINISH + 0.34));
            if (show > 0.01 && margin > 0) {
                const count = Math.round(margin * ease.out(span(t, FINISH + 0.14, FINISH + 0.56)));
                ctx.save();
                ctx.globalAlpha = show;
                ctx.translate(W / 2 + ASIDE, layout.verdict[1]);
                ctx.scale(lerp(1.2, 1, show), lerp(1.2, 1, show));
                ctx.shadowColor = 'rgba(0,0,0,0.55)';
                ctx.shadowBlur = shade(ctx, 26, W);
                tabular(ctx, `+${Math.floor(count / 60)} H ${String(count % 60).padStart(2, '0')} MIN`, 0, 34, fontString({ size: 94, display: true }), tone.highlight, 'center');
                ctx.restore();
            }
        }

        // ── En bas : qui mène, et ses heures qui tournent.
        if (t >= LEAD_AT + 0.15 && changes.length) {
            const appear = ease.out(span(t, LEAD_AT + 0.15, LEAD_AT + 0.45)) * (layout.chipLeaves ? 1 - span(t, FINISH, FINISH + 0.3) : 1);
            const now = [...changes].reverse().find(change => change.t <= t) ?? changes[0], age = t - now.t;
            const { left, right, top } = layout.chip, tall = 108, middle = top + tall / 2;
            ctx.save();
            ctx.globalAlpha = appear;
            ctx.translate(0, (1 - appear) * 46);
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = shade(ctx, 34, W);
            drawRoundedRectPath(ctx, left, top, right - left, tall, tall / 2);
            ctx.fillStyle = rgba(tone.ink, 0.84);
            ctx.fill();
            ctx.restore();
            drawRoundedRectPath(ctx, left + 1, top + 1, right - left - 2, tall - 2, tall / 2);
            ctx.lineWidth = 2;
            ctx.strokeStyle = `rgba(${gold},${0.22 + 0.7 * pulse(age, 0, 5)})`;
            ctx.stroke();
            // La pastille d'or du premier.
            ctx.save();
            ctx.shadowColor = `rgba(${gold},0.55)`;
            ctx.shadowBlur = shade(ctx, 18 + 40 * pulse(age, 0, 6), W);
            ctx.fillStyle = tone.highlight;
            ctx.beginPath();
            ctx.arc(left + tall / 2, middle, 36, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            ctx.font = fontString({ size: 44, display: true });
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = tone.ink;
            ctx.fillText('1', left + tall / 2, middle + (ctx.measureText('H').actualBoundingBoxAscent || 32) / 2);
            // Ses heures, à droite : le compteur tourne avec les mois.
            const hours = Math.floor(wrappedTrackMinutes(field.runners[now.leader], frozen ? steps : c) / 60);
            const hoursFont = fontString({ size: 56, display: true });
            ctx.font = hoursFont;
            const hoursCap = ctx.measureText('H').actualBoundingBoxAscent || 40;
            const hoursWidth = tabular(ctx, `${hours} H`, right - 42, middle + hoursCap / 2, hoursFont, tone.highlight, 'right');
            // Son titre : il chasse celui d'avant.
            const from = left + tall + 6, room = right - 42 - hoursWidth - 30 - from;
            const title = (index: number, alpha: number, shift: number) => {
                if (alpha <= 0.01) return;
                const block = lineOf(ctx, cards[index].upper, room, 50, -0.4, 28);
                ctx.save();
                ctx.globalAlpha = appear * alpha;
                paint(ctx, block, from, middle - block.cap / 2 + shift, tone.paper, 'left');
                ctx.restore();
            };
            ctx.save();
            ctx.beginPath();
            ctx.rect(from - 6, top + 6, room + 12, tall - 12);
            ctx.clip();
            title(now.leader, span(age, 0.02, 0.14), (1 - ease.out(span(age, 0, 0.22))) * 46);
            if (now.previous >= 0) title(now.previous, 1 - span(age, 0, 0.1), -52 * ease.soft(span(age, 0, 0.14)));
            ctx.restore();
            ctx.restore();
        }
    }

    return { name: 'course', from: T0, to: END, prepare, draw, dispose };
}
