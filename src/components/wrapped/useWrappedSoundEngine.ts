import { useEffect, useMemo, useRef, useState } from 'react';
import type { WrappedThemeId } from '@/types/wrapped';
import { readWrappedSoundEnabled, WrappedSoundEngine, writeWrappedSoundEnabled, type WrappedSoundDeps } from '@/utils/wrappedSound';
import { decodeWrappedAudio } from '@/utils/wrappedVideoAudio';
import { wrappedMusicAsset } from './wrappedMusicAssets';
import type { WrappedSoundControls } from './wrappedSoundContext';

function localStore(): Storage | null {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

const browserDeps: WrappedSoundDeps = {
    // « playback » : de plus grands tampons, moins de batterie ; le calage des
    // temps lit l'horodatage de sortie, donc la latence ne décale rien.
    createContext: () => new AudioContext({ latencyHint: 'playback' }),
    // Chrome sait ouvrir un contexte sans sortie : la musique du film va dans son
    // fichier sans que rien ne s'entende, et sans couper la musique d'une autre appli.
    createSilentContext: () => typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype
        ? new AudioContext({ latencyHint: 'playback', sinkId: { type: 'none' } } as AudioContextOptions)
        : null,
    loadBuffer: decodeWrappedAudio,
    now: () => performance.now(),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: handle => window.clearTimeout(handle as number),
};

/**
 * Musique de l'ambiance pour toute la durée du Wrapped. Le moteur naît et
 * meurt avec l'écran ; la musique suit l'ambiance choisie et se tait quand la
 * page est cachée.
 */
export function useWrappedSoundEngine(theme: WrappedThemeId | null | undefined, visible: boolean): WrappedSoundControls {
    const [enabled, setEnabled] = useState(() => readWrappedSoundEnabled(localStore()));
    const engine = useRef<WrappedSoundEngine | null>(null);
    const track = useMemo(() => wrappedMusicAsset(theme), [theme]);
    const latest = useRef({ track, visible, enabled });
    latest.current = { track, visible, enabled };

    useEffect(() => {
        const current = new WrappedSoundEngine(browserDeps, latest.current.enabled);
        current.setTrack(latest.current.track);
        current.setHidden(!latest.current.visible);
        engine.current = current;
        return () => {
            current.dispose();
            if (engine.current === current) engine.current = null;
        };
    }, []);
    useEffect(() => { engine.current?.setTrack(track); }, [track]);
    useEffect(() => { engine.current?.setHidden(!visible); }, [visible]);

    return useMemo<WrappedSoundControls>(() => ({
        enabled,
        music: { title: track.meta.title, author: track.meta.author },
        toggle: () => {
            const next = !(engine.current?.isEnabled ?? enabled);
            engine.current?.setEnabled(next);
            if (next) engine.current?.unlock();
            writeWrappedSoundEnabled(localStore(), next);
            setEnabled(next);
        },
        unlock: () => engine.current?.unlock(),
        duck: (reason, on) => engine.current?.setDuck(reason, on),
        beatDelay: (earliest, options) => engine.current?.beatDelay(earliest, options) ?? earliest,
        film: async options => engine.current?.film(options) ?? null,
    }), [enabled, track]);
}
