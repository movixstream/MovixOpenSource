/**
 * Vibrations du Wrapped, sur les téléphones qui savent vibrer (Android).
 * Ailleurs, ou si le membre a demandé moins d'animations, rien ne se passe.
 */
export type WrappedHapticKind = 'tick' | 'reveal' | 'success';

/** Durées en millisecondes : un tic sec, un coup franc, une double tape de victoire. */
export const WRAPPED_HAPTIC_PATTERNS: Readonly<Record<WrappedHapticKind, number | readonly number[]>> = {
    tick: 8,
    reveal: 18,
    success: [14, 70, 28],
};

export interface WrappedHapticEnv {
    vibrate: ((pattern: number | number[]) => boolean) | null;
    reducedMotion: () => boolean;
    /** Le navigateur refuse (et le signale en console) avant le premier geste du membre. */
    activated: () => boolean;
}

function browserEnv(): WrappedHapticEnv {
    const nav = typeof navigator === 'undefined' ? undefined : navigator as Navigator & { userActivation?: { hasBeenActive: boolean } };
    return {
        vibrate: typeof nav?.vibrate === 'function' ? nav.vibrate.bind(nav) : null,
        reducedMotion: () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
        activated: () => nav?.userActivation?.hasBeenActive ?? true,
    };
}

/** @returns `true` si le téléphone a vibré. */
export function wrappedHaptic(kind: WrappedHapticKind, env: WrappedHapticEnv = browserEnv()): boolean {
    if (!env.vibrate || env.reducedMotion() || !env.activated()) return false;
    const pattern = WRAPPED_HAPTIC_PATTERNS[kind];
    try {
        return env.vibrate(typeof pattern === 'number' ? pattern : [...pattern]);
    } catch {
        return false;
    }
}
