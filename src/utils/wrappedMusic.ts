/**
 * Musiques du Wrapped : une boucle par ambiance, avec le début de chaque
 * mesure, pour faire tomber les révélations sur un temps.
 *
 * Les morceaux (`src/assets/wrapped/music/<ambiance>.mp3` et `.json`) restent
 * dans le dépôt privé : sans eux, chaque ambiance reprend la musique CC0
 * `wrapped-score.mp3`, décrite par `WRAPPED_SCORE_MUSIC`. Ce module ne fait que
 * des calculs, sans fichier ni navigateur.
 */

export interface WrappedMusicMeta {
    title: string;
    author: string;
    /** Tempo moyen ; un morceau joué librement (piano, groupe) s'en écarte, d'où `downbeats`. */
    bpm: number;
    beatsPerBar: number;
    /** Durée du fichier décodé, en secondes. */
    duration: number;
    /** Fin de la boucle en secondes, la lecture reprend à 0 ; absente : tout le fichier. */
    loopEnd?: number;
    /** Début de chaque mesure en secondes, dans l'ordre, à l'intérieur de la boucle. */
    downbeats: number[];
}

/** Écart de calcul toléré quand une position tombe pile sur un temps. */
const BEAT_TOLERANCE = 0.001;
const SCORE_BAR = (4 * 60) / 114;

function round(seconds: number): number {
    return Math.round(seconds * 1000) / 1000;
}

/**
 * Musique CC0 de 18 s : huit mesures à 114 BPM, la première à 15 ms (mesuré
 * sur la grosse caisse), puis une fin qu'on ne boucle pas.
 */
export const WRAPPED_SCORE_MUSIC: Readonly<WrappedMusicMeta> = {
    title: 'Synthwave House Loop',
    author: 'Fupi',
    bpm: 114,
    beatsPerBar: 4,
    duration: 18,
    loopEnd: round(8 * SCORE_BAR),
    downbeats: Array.from({ length: 8 }, (_, bar) => round(0.015 + bar * SCORE_BAR)),
};

/** Fin de la boucle, en secondes. */
export function wrappedMusicLoopEnd(meta: WrappedMusicMeta): number {
    return meta.loopEnd ?? meta.duration;
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Fiche utilisable : tempo positif, mesures croissantes, toutes dans la boucle. */
export function isWrappedMusicMeta(value: unknown): value is WrappedMusicMeta {
    if (!value || typeof value !== 'object') return false;
    const meta = value as Partial<WrappedMusicMeta>;
    if (typeof meta.title !== 'string' || typeof meta.author !== 'string') return false;
    if (!isFiniteNumber(meta.bpm) || meta.bpm <= 0) return false;
    if (typeof meta.beatsPerBar !== 'number' || !Number.isInteger(meta.beatsPerBar) || meta.beatsPerBar < 1) return false;
    if (!isFiniteNumber(meta.duration) || meta.duration <= 0) return false;
    const loopEnd = meta.loopEnd ?? meta.duration;
    if (!isFiniteNumber(loopEnd) || loopEnd <= 0 || loopEnd > meta.duration) return false;
    const bars = meta.downbeats;
    if (!Array.isArray(bars) || bars.length === 0) return false;
    return bars.every((time, index) => isFiniteNumber(time) && time >= 0 && time < loopEnd && (index === 0 || time > bars[index - 1]));
}

/**
 * Tous les temps de la boucle, en secondes : chaque mesure est partagée en
 * `beatsPerBar` parts égales jusqu'au début de la suivante. La dernière va
 * jusqu'à la première mesure du tour suivant.
 */
export function wrappedMusicBeats(meta: WrappedMusicMeta): number[] {
    const loopEnd = wrappedMusicLoopEnd(meta);
    const bars = meta.downbeats;
    const beats: number[] = [];
    bars.forEach((start, index) => {
        const end = bars[index + 1] ?? loopEnd + bars[0];
        const step = (end - start) / meta.beatsPerBar;
        for (let beat = 0; beat < meta.beatsPerBar; beat += 1) {
            const time = round(start + beat * step);
            if (time < loopEnd) beats.push(time);
        }
    });
    return beats;
}

/**
 * Prochain temps de `grid` (les temps, ou `meta.downbeats` pour les seuls
 * débuts de mesure) à partir de `position` : secondes écoulées depuis le début
 * de la lecture, tours de boucle compris. Rend un instant sur la même échelle.
 */
export function nextWrappedBeat(meta: WrappedMusicMeta, position: number, grid: readonly number[] = wrappedMusicBeats(meta)): number {
    const loopEnd = wrappedMusicLoopEnd(meta);
    const lap = Math.max(0, Math.floor(position / loopEnd));
    const inLap = position - lap * loopEnd;
    const next = grid.find(time => time >= inLap - BEAT_TOLERANCE);
    return next === undefined ? (lap + 1) * loopEnd + grid[0] : lap * loopEnd + next;
}
