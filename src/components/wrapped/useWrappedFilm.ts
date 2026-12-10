import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedThemeId } from '@/types/wrapped';
import type { WrappedMusicMeta } from '@/utils/wrappedMusic';
import type { WrappedFilm } from './film';
import type { WrappedFilmFile, WrappedFilmOutcome } from './film/player';
import { wrappedMusicAsset } from './wrappedMusicAssets';

/** Le film de fin, prêt à jouer, et ce que ses passages ont donné. */
export interface WrappedFilmReel {
    /** `idle` : pas demandé. `loading` : ses images arrivent. `failed` : une image manque (réseau). */
    status: 'idle' | 'loading' | 'ready' | 'failed';
    film: WrappedFilm | null;
    /** La toile du film, déjà échauffée : la page n'a qu'à la poser. */
    canvas: HTMLCanvasElement | null;
    /** Musique de l'ambiance : le film est monté dessus. */
    meta: WrappedMusicMeta;
    /** Fichier du dernier passage enregistré. */
    file: WrappedFilmFile | null;
    /** Un passage lancé par un geste a déjà été enregistré : un fichier sans musique est alors le mieux qu'on aura. */
    gestured: boolean;
    /** Appareil vu trop lent : les passages suivants partent à une image sur deux. */
    slow: boolean;
    /** Range ce qu'un passage a donné. */
    keep: (outcome: WrappedFilmOutcome, gesture: boolean) => void;
    /** Redemande les images après un échec. */
    retry: () => void;
}

/**
 * Pixels de la toile pour un pixel du film. Le fichier fait 720 pixels de
 * large : la toile n'en a davantage que sur un écran qui montre le film plus
 * grand. Un petit appareil prend une toile plus légère, qui tient dans sa mémoire.
 */
function filmDensity(): number {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const cores = navigator.hardwareConcurrency || 4;
    if ((memory !== undefined && memory <= 2) || cores <= 2) return 1 / 2;
    if (window.matchMedia('(pointer: coarse)').matches || (memory !== undefined && memory <= 4)) return 2 / 3;
    // Hauteur du film à l'écran, en pixels réels : la fenêtre moins les barres du Wrapped.
    const shown = Math.max(0, window.innerHeight - 170) * (window.devicePixelRatio || 1);
    return shown > 1280 * 1.08 ? 1 : 2 / 3;
}

/** Attend un temps mort de la page : l'échauffement ne prend rien aux animations de la page d'avant. */
function idle(): Promise<void> {
    return new Promise(resolve => {
        const request = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
        if (request) request(() => resolve(), { timeout: 120 });
        else setTimeout(resolve, 40);
    });
}

/**
 * Prépare le film de fin dès que `wanted` (une page avant la sienne) : ses
 * images, sa toile, une première peinture de chaque plan. Le film pèse plus de
 * cent mégaoctets : il est rendu dès qu'on s'en éloigne, et refait quand
 * l'ambiance ou les données changent. `urgent` : le membre est devant, plus
 * question d'attendre les temps morts.
 */
export function useWrappedFilm({ wanted, urgent, data, theme, language, t, name, domain }: {
    wanted: boolean;
    urgent: boolean;
    data: WrappedData;
    theme: WrappedThemeId;
    language: string;
    t: TFunction;
    name: string | null;
    domain: string;
}): WrappedFilmReel {
    const [stock, setStock] = useState<Pick<WrappedFilmReel, 'status' | 'film' | 'canvas'>>({ status: 'idle', film: null, canvas: null });
    const [taken, setTaken] = useState<{ file: WrappedFilmFile | null; gestured: boolean }>({ file: null, gestured: false });
    const [attempt, setAttempt] = useState(0);
    const slow = useRef(false);
    const latest = useRef({ t, urgent });
    latest.current = { t, urgent };
    const meta = useMemo(() => wrappedMusicAsset(theme).meta, [theme]);

    useEffect(() => {
        if (!wanted) return;
        const controller = new AbortController();
        let film: WrappedFilm | null = null;
        let canvas: HTMLCanvasElement | null = null;
        setStock({ status: 'loading', film: null, canvas: null });
        setTaken({ file: null, gestured: false });
        void (async () => {
            try {
                // Le moteur du film ne se charge qu'ici : il ne pèse rien sur l'ouverture du Wrapped.
                const engine = await import('./film');
                if (controller.signal.aborted) return;
                const density = filmDensity();
                const prepared = await engine.prepareWrappedFilm({ data, theme, language, t: latest.current.t, name, domain, density }, controller.signal);
                if (controller.signal.aborted) {
                    prepared.dispose();
                    return;
                }
                film = prepared;
                canvas = document.createElement('canvas');
                canvas.width = Math.round(engine.WRAPPED_FILM_SIZE.width * density);
                canvas.height = Math.round(engine.WRAPPED_FILM_SIZE.height * density);
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Toile indisponible');
                await prepared.warm(ctx, controller.signal, () => (latest.current.urgent ? new Promise<void>(resolve => { setTimeout(resolve, 0); }) : idle()));
                if (!controller.signal.aborted) setStock({ status: 'ready', film: prepared, canvas });
            } catch {
                if (!controller.signal.aborted) setStock({ status: 'failed', film: null, canvas: null });
            }
        })();
        return () => {
            controller.abort();
            film?.dispose();
            // Une toile vidée rend sa mémoire tout de suite.
            if (canvas) canvas.width = canvas.height = 0;
            setStock({ status: 'idle', film: null, canvas: null });
            setTaken({ file: null, gestured: false });
        };
    }, [wanted, data, theme, language, name, domain, attempt]);

    const keep = useCallback((outcome: WrappedFilmOutcome, gesture: boolean) => {
        if (outcome.slow) slow.current = true;
        if (!outcome.finished) return;
        // Un passage sans fichier ne retire pas celui d'avant.
        setTaken(current => ({ file: outcome.file ?? current.file, gestured: current.gestured || (gesture && Boolean(outcome.file)) }));
    }, []);
    const retry = useCallback(() => {
        // Dans le même rendu que la demande : la page ne voit plus l'échec d'avant.
        setStock({ status: 'loading', film: null, canvas: null });
        setAttempt(value => value + 1);
    }, []);

    return useMemo(() => ({
        ...stock, meta, ...taken,
        get slow() {
            return slow.current;
        },
        keep, retry,
    }), [stock, meta, taken, keep, retry]);
}
