/**
 * Film de fin du Wrapped, « la bande-annonce de ton année ». Cinq plans, écrits
 * sur une grille à 120 battements par minute (une mesure dure deux secondes) :
 * la façade du cinéma, le compteur d'heures, le rideau du n° 1, le trophée, le
 * carton final. Chaque plan tient au moins deux mesures : le temps de lire ce
 * qu'il dit avant le suivant. La course n'y est plus : elle a sa page, et
 * dans le film elle prenait la place des autres sans qu'on la comprenne.
 * Un plan que les données du membre ne permettent pas (pas de n° 1) saute :
 * les suivants avancent d'autant, le film reste sur ses mesures.
 * Ce module ne connaît ni l'heure ni la musique : celui qui joue le film lui
 * donne l'instant à peindre (voir `wrappedFilmClock.ts` pour le caler sur la
 * musique de l'ambiance) et une toile de mêmes proportions que 1080 × 1920,
 * large de 1080 × `density` pixels.
 */
import type { TFunction } from 'i18next';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedThemeId } from '@/types/wrapped';
import { ensureShareFonts, loadSiteImage } from '@/utils/wrappedCanvas';
import { wrappedLeanScreen } from '@/utils/wrappedMotion';
import { drawWrappedGrain } from '@/utils/wrappedTexture';
import { WRAPPED_RUN_FRAMES, type WrappedRunLayout } from '@/utils/wrappedRun';
import { wrappedThemePalette } from '@/utils/wrappedTheme';
import { createCurtainPlan } from './curtain';
import { createEndcardPlan } from './endcard';
import { createFacadePlan } from './facade';
import { createFlapsPlan } from './flaps';
import { FPS, H, W, clamp, type Env, type Plan } from './kit';
import { createRacePlan, WRAPPED_RACE_TIMES } from './race';
import { createTrophyPlan } from './trophy';

/** L'espace dans lequel le film est écrit : la toile qui le reçoit garde ces proportions. */
export const WRAPPED_FILM_SIZE = { width: W, height: H } as const;

export interface WrappedFilmOptions {
    data: WrappedData;
    theme: WrappedThemeId;
    language: string;
    t: TFunction;
    /** Pseudo du profil, s'il en a un : il s'écrit sur l'enseigne et sur la plaque du prix. */
    name: string | null;
    /** Adresse du site, écrite sur le carton final. */
    domain: string;
    /**
     * Pixels de la toile pour un pixel du film : 1 (par défaut) pour une toile
     * de 1080 × 1920, 2/3 pour 720 × 1280. Le film prépare ses images à cette
     * finesse : sur un téléphone, une toile plus petite tient dans sa mémoire.
     */
    density?: number;
}

export interface WrappedFilm {
    /** Durée écrite du film, en secondes : un nombre entier de mesures. */
    duration: number;
    /**
     * Peint l'instant `time` (secondes écrites) sur toute la toile. `step` :
     * secondes de film depuis l'image d'avant, la pose du flou de mouvement.
     * Au-delà de la fin, le carton final continue de vivre.
     */
    draw: (ctx: CanvasRenderingContext2D, time: number, step?: number) => void;
    /**
     * Peint une première fois chaque plan, quelques images par mesure, sur une
     * toile que personne ne voit encore : le navigateur décode ses images,
     * les envoie à la carte graphique et prépare ses mélanges. Sans cela, la
     * première image de chaque plan fait attendre le film. Rend la main entre
     * deux images (`rest` : comment attendre, par défaut le temps d'une tâche) ;
     * la toile finit sur la première image du film.
     */
    warm: (ctx: CanvasRenderingContext2D, signal?: AbortSignal, rest?: () => Promise<void>) => Promise<void>;
    /** Rend la mémoire des images et des toiles. Le film ne se peint plus ensuite. */
    dispose: () => void;
}

/** Les plans dans l'ordre. `needs` : ce que les données doivent contenir pour que le plan existe. */
const SEQUENCE: readonly { create: () => Plan; needs?: (data: WrappedData) => boolean }[] = [
    { create: createFacadePlan },
    { create: createFlapsPlan },
    { create: createCurtainPlan, needs: data => Boolean(data.topContent[0]) },
    { create: createTrophyPlan },
    { create: createEndcardPlan },
];

/**
 * Une image du site décodée hors du fil de la page. `createImageBitmap` ne
 * décode ailleurs que ce qu'on lui donne en fichier : une image déjà dans la
 * page, il la décode sur place, et la page attend (64 ms pour la planche du
 * trophée). On relit donc le fichier, que le cache du navigateur a déjà.
 */
async function siteBitmap(src: string | null | undefined, size?: { width: number; height: number }): Promise<ImageBitmap | null> {
    if (!src || typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return null;
    try {
        const response = await fetch(src);
        if (!response.ok) return null;
        const file = await response.blob();
        return await createImageBitmap(file, size ? { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'medium' } : undefined);
    } catch {
        return null;
    }
}

/** Ce que les plans reçoivent : la palette de l'ambiance, les données, de quoi charger une image. */
export function wrappedFilmEnv(options: WrappedFilmOptions, signal?: AbortSignal): Env {
    return {
        tone: wrappedThemePalette(options.theme),
        theme: options.theme,
        language: options.language,
        t: options.t,
        data: options.data,
        name: options.name?.trim() || null,
        domain: options.domain,
        // Chaque image arrive déjà décodée : la décoder au premier dessin bloquerait la page le temps de le faire.
        load: async src => {
            const image = src ? await loadSiteImage(src).catch(() => null) : null;
            if (image && typeof image.decode === 'function') await image.decode().catch(() => undefined);
            return image;
        },
        bitmap: siteBitmap,
        step: 1 / FPS,
        density: clamp(options.density || 1, 0.25, 2),
        signal,
    };
}

/** Écart entre deux images de l'échauffement, en secondes de film : chaque plan en reçoit huit par mesure. */
const WARM_STEP = 0.25;

const aborted = () => new DOMException('Film abandonné', 'AbortError');

/**
 * Charge et prépare tout le film. Rejette si une image manque (le réseau, ou
 * un dépôt sans les rendus) ou si `signal` annule : rien n'est alors gardé en
 * mémoire.
 */
export async function prepareWrappedFilm(options: WrappedFilmOptions, signal?: AbortSignal): Promise<WrappedFilm> {
    if (signal?.aborted) throw aborted();
    const env = wrappedFilmEnv(options, signal);
    const plans = SEQUENCE.filter(entry => !entry.needs || entry.needs(options.data)).map(entry => entry.create());
    const release = () => { for (const plan of plans) plan.dispose(); };
    await ensureShareFonts();
    const results = await Promise.allSettled(plans.map(plan => plan.prepare(env)));
    const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure || signal?.aborted) {
        release();
        throw failure ? failure.reason : aborted();
    }

    // Chaque plan garde ses instants d'origine : on lui donne l'heure qu'il aurait eue si aucun plan n'avait sauté.
    let cursor = 0;
    const reel = plans.map(plan => {
        const entry = { plan, start: cursor, shift: plan.from - cursor };
        cursor += plan.to - plan.from;
        return entry;
    });
    const duration = cursor;
    let disposed = false;

    const film: WrappedFilm = {
        duration,
        draw(ctx, time, step = 1 / FPS) {
            if (disposed) return;
            const at = Math.max(0, time);
            let entry = reel[0];
            for (const next of reel) if (at >= next.start) entry = next;
            // Une pose trop longue (l'onglet a dormi) ferait baver toute l'image.
            env.step = clamp(step, 1 / 240, 1 / 20);
            const scale = ctx.canvas.width / W;
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
            ctx.imageSmoothingQuality = 'medium';
            ctx.fillStyle = env.tone.ink;
            ctx.fillRect(0, 0, W, H);
            ctx.save();
            entry.plan.draw(ctx, at + entry.shift, env);
            ctx.restore();
            // Le grain change à chaque image, comme une pellicule.
            drawWrappedGrain(ctx, W, H, 0.045, Math.round(at * FPS));
        },
        async warm(ctx, stop, rest = () => new Promise<void>(resolve => { setTimeout(resolve, 0); })) {
            for (let at = 0.02; at < duration; at += WARM_STEP) {
                if (disposed || stop?.aborted) return;
                film.draw(ctx, at);
                await rest();
            }
            if (!disposed && !stop?.aborted) film.draw(ctx, 0);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            release();
        },
    };
    return film;
}

/**
 * Attend que la page ait peint son image suivante. Une boucle de `setTimeout`
 * enchaîne plusieurs dessins entre deux images, et l'animation d'à côté
 * saute ; ici, un dessin par image. Onglet caché : au plus 100 ms.
 */
function nextFrame(): Promise<void> {
    return new Promise(resolve => {
        let done = false;
        const go = () => { if (!done) { done = true; resolve(); } };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { setTimeout(go, 0); });
        setTimeout(go, 100);
    });
}

export interface WrappedRaceShot {
    /**
     * Peint l'instant `time` de la course sur toute la toile, en secondes du
     * film (voir `WRAPPED_RACE_TIMES` : la grille à `from`, la photo-finish à
     * `finish`). `step` : secondes depuis l'image d'avant, la pose du flou.
     */
    draw: (ctx: CanvasRenderingContext2D, time: number, step?: number) => void;
    /**
     * Peint une première fois, sur une toile que personne ne voit encore, la
     * grille, les mots du départ, chaque image des deux boucles et l'arrêt sur
     * image : le navigateur envoie ses images à la carte graphique avant le
     * départ, pas pendant. Une seule image de course par image de la page (par
     * défaut) : le carton du titre, qui s'anime pendant ce temps, ne saute pas.
     * La toile finit sur la première image.
     */
    warm: (ctx: CanvasRenderingContext2D, signal?: AbortSignal, rest?: () => Promise<void>) => Promise<void>;
    /** Rend la mémoire des images et des toiles. La course ne se peint plus ensuite. */
    dispose: () => void;
}

/**
 * La course seule, pour la page « La course » : la course écrite pour le film, dans le
 * cadrage de l'écran (`layout`). La toile garde les proportions du cadrage,
 * large de `layout.width × density` pixels. Rejette s'il n'y a pas de course
 * dans les données, si un rendu manque ou si `signal` annule.
 */
export async function prepareWrappedRace(options: WrappedFilmOptions, layout: WrappedRunLayout, signal?: AbortSignal): Promise<WrappedRaceShot> {
    if (signal?.aborted) throw aborted();
    const env = wrappedFilmEnv(options, signal);
    const plan = createRacePlan(layout);
    try {
        await ensureShareFonts();
        await plan.prepare(env);
    } catch (error) {
        plan.dispose();
        throw error;
    }
    if (signal?.aborted) {
        plan.dispose();
        throw aborted();
    }
    const { width, height } = layout;
    const { from, go, lead, duel, finish } = WRAPPED_RACE_TIMES;
    // Les deux caméras qui roulent montrent une image de leur boucle par soixantième de seconde.
    const loop = (since: number) => Array.from({ length: WRAPPED_RUN_FRAMES }, (_, index) => since + index / FPS);
    // La grille, « Prêts ? », « Partez ! », la poursuite et son compteur de mois, le duel, la photo-finish.
    const warmAt = [from + 0.6, go - 0.6, go + 0.1, ...loop(lead), lead + 0.45, ...loop(duel), finish + 0.4];
    let disposed = false;
    const shot: WrappedRaceShot = {
        draw(ctx, time, step = 1 / FPS) {
            if (disposed) return;
            env.step = clamp(step, 1 / 240, 1 / 20);
            const scale = ctx.canvas.width / width;
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
            ctx.imageSmoothingQuality = 'medium';
            ctx.fillStyle = env.tone.ink;
            ctx.fillRect(0, 0, width, height);
            ctx.save();
            plan.draw(ctx, time, env);
            ctx.restore();
            drawWrappedGrain(ctx, width, height, 0.045, Math.round(time * FPS));
        },
        async warm(ctx, stop, rest = nextFrame) {
            for (const at of warmAt) {
                if (disposed || stop?.aborted) return;
                shot.draw(ctx, at);
                await rest();
            }
            if (!disposed && !stop?.aborted) shot.draw(ctx, from);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            plan.dispose();
        },
    };
    return shot;
}

/** Une course préparée, partagée entre le récit (qui la prépare une page avant) et la page qui la joue. */
interface HeldRace {
    key: string;
    data: WrappedData;
    shot: Promise<WrappedRaceShot>;
    controller: AbortController;
    /** Combien la tiennent encore. */
    holds: number;
    /** Une course plus récente l'a remplacée : elle part dès que plus personne ne la tient. */
    retired: boolean;
    timer: number;
}

/** Une course que plus personne ne tient reste prête ce temps-là : un retour en arrière la retrouve sans rien refaire (ms). */
const RACE_KEEP = 15_000;
/** Sur téléphone, les ~62 Mo d'ImageBitmap de la course sont rendus vite pour ne pas chevaucher la 3D de la statuette. */
const RACE_KEEP_LEAN = 2_000;
let heldRace: HeldRace | null = null;

function dropRace(entry: HeldRace) {
    if (heldRace === entry) heldRace = null;
    window.clearTimeout(entry.timer);
    entry.controller.abort();
    void entry.shot.then(shot => shot.dispose(), () => undefined);
}

/**
 * La course de ces données dans ce cadrage, préparée une seule fois pour tous
 * ceux qui la demandent. Le récit la demande pendant la page d'avant : quand
 * la page arrive, les images sont décodées et les affiches habillées, il ne
 * lui reste qu'à chauffer sa toile. Chacun rend sa part avec `release` ; la
 * dernière part rendue, la course attend un peu (un retour en arrière), puis
 * rend sa mémoire. La même `density` et les mêmes données (le même objet)
 * donnent la même course.
 */
export function holdWrappedRace(options: WrappedFilmOptions, layout: WrappedRunLayout): { shot: Promise<WrappedRaceShot>; release: () => void } {
    const key = [layout.kind, options.theme, options.language, options.density ?? 1].join('|');
    let entry = heldRace;
    if (!entry || entry.key !== key || entry.data !== options.data) {
        if (entry) {
            entry.retired = true;
            if (entry.holds === 0) dropRace(entry);
        }
        const controller = new AbortController();
        const fresh: HeldRace = { key, data: options.data, controller, holds: 0, retired: false, timer: 0, shot: prepareWrappedRace(options, layout, controller.signal) };
        // Une préparation ratée ne reste pas : la demande suivante réessaie.
        fresh.shot.catch(() => { if (heldRace === fresh) heldRace = null; });
        heldRace = entry = fresh;
    }
    const kept = entry;
    window.clearTimeout(kept.timer);
    kept.timer = 0;
    kept.holds += 1;
    let released = false;
    return {
        shot: kept.shot,
        release() {
            if (released) return;
            released = true;
            kept.holds -= 1;
            if (kept.holds > 0) return;
            if (kept.retired || heldRace !== kept) dropRace(kept);
            else {
                const lean = typeof window !== 'undefined' && wrappedLeanScreen({ coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false, width: window.innerWidth, height: window.innerHeight });
                kept.timer = window.setTimeout(() => { if (kept.holds === 0) dropRace(kept); }, lean ? RACE_KEEP_LEAN : RACE_KEEP);
            }
        },
    };
}

export { WRAPPED_FILM_BAR } from '@/utils/wrappedFilmClock';
export { createRacePlan, WRAPPED_RACE_TIMES } from './race';
export type { Env as WrappedFilmEnv, Plan as WrappedFilmPlan } from './kit';
