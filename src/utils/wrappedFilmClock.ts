/**
 * Horloge du film de fin : elle pose le film, écrit à 120 battements par minute
 * (une mesure dure deux secondes), sur la musique de l'ambiance.
 *
 * Chaque mesure du film reçoit un nombre entier de temps de la musique : quatre
 * quand la musique va à peu près au pas du film, trois quand elle est plus
 * lente. Le film commence sur le premier temps de la boucle ; ses changements
 * de plan, qui tombent tous sur un début de mesure, tombent donc sur un temps.
 * Entre deux temps l'horloge avance droit : une musique jouée librement, dont
 * les mesures n'ont pas toutes la même durée, emmène le film avec elle.
 *
 * Ce module ne fait que des calculs, sans fichier ni navigateur.
 */
import { wrappedMusicBeats, wrappedMusicLoopEnd, type WrappedMusicMeta } from './wrappedMusic.ts';

/** Une mesure du film, en secondes écrites : chaque plan en dure un nombre entier. */
export const WRAPPED_FILM_BAR = 2;
/**
 * Durée réelle acceptée pour une mesure du film, en secondes. En dessous, le
 * film irait trop vite pour qu'on lise ses textes ; au-dessus, il traînerait.
 */
const BAR_SHORTEST = 1.45, BAR_LONGEST = 2.2;
/** Temps de musique possibles pour une mesure du film, le plus simple d'abord. */
const BEAT_COUNTS = [4, 3, 6, 2, 8] as const;
/** Le carton final reste au moins ce temps à l'écran ; plus court, il garde une mesure de plus. */
const END_HOLD = 1.8;

export interface WrappedFilmClock {
    /** Durée réelle du film, en secondes de musique. */
    duration: number;
    /** Durée écrite parcourue, la mesure de plus du carton final comprise. */
    written: number;
    /** Temps de musique par mesure du film ; 0 sans musique. */
    beats: number;
    /** Position dans la boucle où le film commence, en secondes : le premier temps de la musique. */
    start: number;
    /**
     * Instant écrit du film quand la musique a joué `real` secondes depuis
     * `start`. Après la fin, l'horloge garde son dernier pas : le carton final
     * continue de vivre.
     */
    filmTime: (real: number) => number;
    /** Secondes de musique depuis `start` quand le film en est à l'instant écrit `written`. */
    realTime: (written: number) => number;
}

/** Temps de musique donnés à chaque mesure du film, pour qu'elle dure à peu près ses deux secondes. */
export function wrappedFilmBeatsPerBar(meta: Pick<WrappedMusicMeta, 'bpm'>): number {
    const beat = 60 / meta.bpm;
    return BEAT_COUNTS.find(count => count * beat >= BAR_SHORTEST && count * beat <= BAR_LONGEST)
        ?? Math.max(1, Math.round(WRAPPED_FILM_BAR / beat));
}

/**
 * L'horloge d'un film de `written` secondes écrites (un nombre entier de
 * mesures, dont la dernière est le carton final) sur la musique `meta`. Sans
 * musique, le film va à son pas d'origine.
 */
export function wrappedFilmClock(meta: WrappedMusicMeta | null | undefined, written: number): WrappedFilmClock {
    const bars = Math.max(1, Math.round(written / WRAPPED_FILM_BAR));
    const grid = meta ? wrappedMusicBeats(meta) : [];
    if (!meta || !grid.length) {
        const length = bars * WRAPPED_FILM_BAR;
        return { duration: length, written: length, beats: 0, start: 0, filmTime: real => Math.max(0, real), realTime: time => Math.max(0, time) };
    }

    const loop = wrappedMusicLoopEnd(meta);
    const beats = wrappedFilmBeatsPerBar(meta);
    /** Instant du temps de rang `index` depuis le départ du film, tours de boucle compris. */
    const beatAt = (index: number) => Math.floor(index / grid.length) * loop + grid[index % grid.length] - grid[0];
    const endHold = beatAt(bars * beats) - beatAt((bars - 1) * beats);
    const total = (bars + (endHold < END_HOLD ? 1 : 0)) * beats;
    // Un temps de plus que le film : de quoi continuer au même pas après la fin.
    const knots = Array.from({ length: total + 2 }, (_, index) => beatAt(index));
    const perBeat = WRAPPED_FILM_BAR / beats;

    return {
        duration: knots[total],
        written: total * perBeat,
        beats,
        start: grid[0],
        filmTime(real) {
            if (!(real > 0)) return 0;
            // Dernier temps déjà passé ; après la fin, le dernier intervalle sert de pas.
            let low = 0, high = total;
            while (low < high) {
                const middle = (low + high + 1) >> 1;
                if (knots[middle] <= real) low = middle; else high = middle - 1;
            }
            return (low + (real - knots[low]) / (knots[low + 1] - knots[low])) * perBeat;
        },
        realTime(time) {
            if (!(time > 0)) return 0;
            const position = time / perBeat;
            const index = Math.min(total, Math.floor(position));
            return knots[index] + (position - index) * (knots[index + 1] - knots[index]);
        },
    };
}
