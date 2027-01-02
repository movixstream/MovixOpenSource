// Lecture en cours dans les lecteurs Movix, pour le temps regardé
// (hooks/useWrappedTracker.ts) : ni pause, ni chargement. Le lecteur se
// signale ici, la page n'a rien à lui passer. Un lecteur intégré d'un autre
// site ne se signale pas : sa pause est illisible.

const EVENTS = ['playing', 'pause', 'waiting', 'ended', 'emptied', 'timeupdate'];
const HAVE_FUTURE_DATA = 3;

const players = new Map<symbol, boolean>();
const listeners = new Set<() => void>();

type Video = Pick<HTMLVideoElement, 'paused' | 'ended' | 'readyState' | 'addEventListener' | 'removeEventListener'>;

/** `false` seulement si un lecteur Movix est ouvert et que son image n'avance pas. */
export function isPlaybackMoving(): boolean {
    return players.size === 0 || [...players.values()].includes(true);
}

export function subscribePlayback(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/**
 * Suit un lecteur Movix ; la fonction rendue arrête. `castPlaying` : état de
 * l'appareil quand la lecture est diffusée, la balise locale ne dit alors rien.
 */
export function followPlayback(video: Video | null, castPlaying?: boolean): () => void {
    if (!video && castPlaying === undefined) return () => {};
    const id = Symbol('lecteur');
    const update = () => {
        const moving = castPlaying ?? (!!video && !video.paused && !video.ended && video.readyState >= HAVE_FUTURE_DATA);
        if (players.get(id) === moving) return;
        players.set(id, moving);
        listeners.forEach((listener) => listener());
    };
    EVENTS.forEach((name) => video?.addEventListener(name, update));
    update();
    return () => {
        EVENTS.forEach((name) => video?.removeEventListener(name, update));
        players.delete(id);
        listeners.forEach((listener) => listener());
    };
}
