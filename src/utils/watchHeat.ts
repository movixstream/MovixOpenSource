// « Moments les plus vus » côté site.
//
// Le lecteur HLS découpe le film ou l'épisode en 100 tranches et retient
// celles qu'il vient vraiment de lire. Le suivi du Wrapped
// (hooks/useWrappedTracker.ts) les joint à son envoi périodique : aucune
// requête de plus. Le serveur en tire la courbe dessinée au-dessus de la barre
// de progression (services/watchHeatService.ts, components/HLSSeekBar.tsx).
//
// Qui fait quoi :
// - la page de lecture, par son suivi Wrapped, dit quel titre est en cours ;
// - le lecteur ne connaît pas ce titre : il signale seulement sa position ;
// - un lecteur embed ne signale rien, sa position n'est pas lisible depuis le site.
//
// Sans React ni DOM, pour être testé à la main (tests/watchHeat.test.ts).

export const HEAT_BUCKETS = 100;
/** Trop court pour 100 tranches utiles (bande-annonce, extrait). */
const MIN_DURATION_SECONDS = 180;
/**
 * Écart maximal, en secondes de film, entre deux relevés d'une lecture
 * continue à vitesse normale. Au-delà, c'est un saut dans la barre.
 */
const MAX_STEP_SECONDS = 2;

export interface HeatTarget {
    contentType: 'movie' | 'tv' | 'anime';
    contentId: string;
    seasonNumber?: number;
    episodeNumber?: number;
}

interface ViewingLike {
    contentType: string;
    contentId: string;
    seasonNumber?: number;
    episodeNumber?: number;
}

const isEpisodeNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1;

/** Titre qui peut avoir une courbe : film, ou épisode avec ses deux numéros. */
export function toHeatTarget(viewing: ViewingLike | null | undefined): HeatTarget | null {
    if (!viewing || !/^\d{1,10}$/.test(String(viewing.contentId))) return null;
    const contentId = String(viewing.contentId);
    if (viewing.contentType === 'movie') return { contentType: 'movie', contentId };
    if (viewing.contentType !== 'tv' && viewing.contentType !== 'anime') return null;
    if (!isEpisodeNumber(viewing.seasonNumber) || !isEpisodeNumber(viewing.episodeNumber)) return null;
    return {
        contentType: viewing.contentType,
        contentId,
        seasonNumber: viewing.seasonNumber,
        episodeNumber: viewing.episodeNumber,
    };
}

export function heatKey(target: HeatTarget): string {
    return [target.contentType, target.contentId, target.seasonNumber ?? 0, target.episodeNumber ?? 0].join(':');
}

export interface HeatRecorder {
    /**
     * Un relevé de position (`timeupdate`). `playing` : la vidéo avance pour de
     * bon, ni en pause ni en plein saut.
     */
    note: (time: number, duration: number, playing: boolean, rate?: number) => void;
    /** Tranches lues depuis le dernier appel, triées. Elles sont retirées. */
    take: () => number[];
    /** Remet des tranches dont l'envoi a raté. */
    restore: (buckets: readonly number[]) => void;
    reset: () => void;
}

/**
 * Une tranche compte quand la moitié de sa durée a été lue en continu. Le
 * compteur repart alors d'une tranche entière en arrière : finir la tranche ne
 * la compte pas deux fois, la revoir la compte de nouveau. Traverser la barre
 * en la faisant glisser ne compte rien.
 */
export function createHeatRecorder(): HeatRecorder {
    const watched = new Float64Array(HEAT_BUCKETS);
    const pending = new Set<number>();
    let lastTime: number | null = null;

    return {
        note(time, duration, playing, rate = 1) {
            if (!playing || !Number.isFinite(time) || !Number.isFinite(duration) || duration < MIN_DURATION_SECONDS) {
                lastTime = null;
                return;
            }
            const previous = lastTime;
            lastTime = time;
            if (previous === null) return;
            const step = time - previous;
            const speed = Number.isFinite(rate) && rate > 1 ? rate : 1;
            if (step <= 0 || step > MAX_STEP_SECONDS * speed) return;

            const bucketLength = duration / HEAT_BUCKETS;
            const bucket = Math.min(HEAT_BUCKETS - 1, Math.max(0, Math.floor(time / bucketLength)));
            watched[bucket] += step;
            if (watched[bucket] >= bucketLength / 2) {
                watched[bucket] -= bucketLength;
                pending.add(bucket);
            }
        },
        take() {
            const buckets = [...pending].sort((a, b) => a - b);
            pending.clear();
            return buckets;
        },
        restore(buckets) {
            for (const bucket of buckets) {
                if (Number.isInteger(bucket) && bucket >= 0 && bucket < HEAT_BUCKETS) pending.add(bucket);
            }
        },
        reset() {
            watched.fill(0);
            pending.clear();
            lastTime = null;
        },
    };
}

// ─── Titre en cours, partagé entre la page de lecture et le lecteur ─────────

const recorder = createHeatRecorder();
let currentTarget: HeatTarget | null = null;
let currentKey: string | null = null;
const listeners = new Set<() => void>();

/**
 * Appelé par le suivi Wrapped de la page de lecture, après l'envoi du reste de
 * l'ancien titre : ce qui est lu ensuite compte pour le nouveau.
 */
export function setHeatTarget(target: HeatTarget | null): void {
    const key = target ? heatKey(target) : null;
    if (key === currentKey) return;
    currentTarget = target;
    currentKey = key;
    recorder.reset();
    for (const listener of listeners) listener();
}

/** Même objet tant que le titre ne change pas (lu par `useSyncExternalStore`). */
export function getHeatTarget(): HeatTarget | null {
    return currentTarget;
}

export function subscribeHeatTarget(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** Relevé du lecteur HLS. Sans titre en cours (watch party, direct) : rien. */
export function noteHeatPlayback(video: Pick<HTMLVideoElement, 'currentTime' | 'duration' | 'paused' | 'seeking' | 'playbackRate'>): void {
    if (currentKey === null) return;
    recorder.note(video.currentTime, video.duration, !video.paused && !video.seeking, video.playbackRate);
}

/** Tranches à joindre à l'envoi du titre `key` ; vide si ce n'est plus lui. */
export function takeHeatBuckets(key: string): number[] {
    return key === currentKey ? recorder.take() : [];
}

export function restoreHeatBuckets(key: string, buckets: readonly number[]): void {
    if (key === currentKey) recorder.restore(buckets);
}

// ─── Lecture de la courbe ───────────────────────────────────────────────────

/** Adresse de la courbe d'un titre sur le Main API (`base` sans barre finale). */
export function heatCurveUrl(base: string, target: HeatTarget): string {
    const path = `${base}/api/watch-heat/${target.contentType}/${encodeURIComponent(target.contentId)}`;
    if (target.contentType === 'movie') return path;
    return `${path}?season=${target.seasonNumber}&episode=${target.episodeNumber}`;
}

/** Réponse du serveur → courbe sûre à dessiner, sinon `null`. */
export function parseHeatCurve(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length !== HEAT_BUCKETS) return null;
    const curve: number[] = [];
    for (const height of value) {
        if (typeof height !== 'number' || !Number.isFinite(height)) return null;
        curve.push(Math.max(0, Math.min(1, height)));
    }
    return curve.some((height) => height > 0) ? curve : null;
}

// ─── Dessin ─────────────────────────────────────────────────────────────────

/** Hauteur du repère du dessin ; la largeur vaut une unité par tranche. */
export const HEAT_PATH_HEIGHT = 10;
/** Liseré toujours visible, même au fond d'un creux : la vague ne se coupe jamais. */
const HEAT_PATH_FLOOR = 0.6;

const coordinate = (value: number) => String(Math.round(value * 100) / 100);

/**
 * Crête de la vague, de gauche à droite, dans un repère de
 * 100 × `HEAT_PATH_HEIGHT` étiré à la taille de la barre. Les sommets sont
 * arrondis en passant par le milieu de chaque paire de points.
 */
function heatRidge(curve: readonly number[]): string {
    const ys = curve.map((height) => {
        const clamped = Number.isFinite(height) ? Math.max(0, Math.min(1, height)) : 0;
        return HEAT_PATH_HEIGHT - (HEAT_PATH_FLOOR + clamped * (HEAT_PATH_HEIGHT - HEAT_PATH_FLOOR));
    });
    const parts = [`0,${coordinate(ys[0])}`];
    for (let index = 0; index < HEAT_BUCKETS - 1; index += 1) {
        const x = index + 0.5;
        parts.push(`Q${coordinate(x)},${coordinate(ys[index])} ${coordinate(x + 0.5)},${coordinate((ys[index] + ys[index + 1]) / 2)}`);
    }
    parts.push(`L${HEAT_BUCKETS},${coordinate(ys[HEAT_BUCKETS - 1])}`);
    return parts.join(' ');
}

const isHeatCurve = (curve: readonly number[] | null | undefined): curve is readonly number[] =>
    Array.isArray(curve) && curve.length === HEAT_BUCKETS;

/** Tracé SVG de la vague en surface pleine, fermée sur la piste. */
export function heatAreaPath(curve: readonly number[] | null | undefined): string | null {
    if (!isHeatCurve(curve)) return null;
    return `M0,${HEAT_PATH_HEIGHT} L${heatRidge(curve)} L${HEAT_BUCKETS},${HEAT_PATH_HEIGHT} Z`;
}

/** Tracé SVG de la crête seule : le trait net qui détoure la vague. */
export function heatLinePath(curve: readonly number[] | null | undefined): string | null {
    if (!isHeatCurve(curve)) return null;
    return `M${heatRidge(curve)}`;
}

/** Portion de la barre, en fractions de 0 à 1. */
export interface HeatRange {
    start: number;
    end: number;
}

/** Autour du pic, tout ce qui reste au-dessus de 80 % de sa hauteur en fait partie. */
const HEAT_TOP_SHARE = 0.8;

/**
 * Le sommet de la courbe : la portion de la barre où afficher « le plus revu ».
 * Au moins trois tranches de large, pour qu'une pointe fine reste facile à
 * viser à la souris.
 */
export function heatTopRange(curve: readonly number[] | null | undefined): HeatRange | null {
    if (!isHeatCurve(curve)) return null;
    let top = 0;
    for (let index = 1; index < HEAT_BUCKETS; index += 1) {
        if (curve[index] > curve[top]) top = index;
    }
    const peak = curve[top];
    if (!(peak > 0)) return null;

    const threshold = peak * HEAT_TOP_SHARE;
    let first = top;
    let last = top;
    while (first > 0 && curve[first - 1] >= threshold) first -= 1;
    while (last < HEAT_BUCKETS - 1 && curve[last + 1] >= threshold) last += 1;
    first = Math.max(0, Math.min(first, top - 1));
    last = Math.min(HEAT_BUCKETS - 1, Math.max(last, top + 1));
    return { start: first / HEAT_BUCKETS, end: (last + 1) / HEAT_BUCKETS };
}

/**
 * Courbe d'exemple, pour voir et régler le dessin sur un titre qui n'a pas
 * encore assez de lectures : `localStorage.watch_heat_preview = '1'`. Même
 * forme qu'une vraie : une vague autour de la ligne « comme autour » (0,25),
 * des scènes revues au-dessus, des passages sautés en dessous.
 */
export function demoHeatCurve(): number[] {
    const baseline = 0.25;
    const reliefs = [
        { at: 4, width: 3, height: 0.34 },
        { at: 13, width: 4, height: 0.16 },
        { at: 24, width: 3, height: 0.42 },
        { at: 33, width: 5, height: -0.15 },
        { at: 47, width: 4.5, height: 0.74 },
        { at: 58, width: 3, height: 0.2 },
        { at: 66, width: 5, height: -0.13 },
        { at: 75, width: 3.5, height: 0.5 },
        { at: 86, width: 4, height: 0.28 },
        { at: 95, width: 3, height: -0.16 },
    ];
    return Array.from({ length: HEAT_BUCKETS }, (_, index) => {
        const ripple = 0.04 * Math.sin(index / 3.1) + 0.025 * Math.sin(index / 1.3 + 1);
        const relief = reliefs.reduce((sum, { at, width, height }) => sum + height * Math.exp(-(((index - at) / width) ** 2)), 0);
        return Math.round(Math.max(0, Math.min(1, baseline + ripple + relief)) * 100) / 100;
    });
}
