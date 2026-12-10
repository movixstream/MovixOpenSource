import { useEffect, useState, useSyncExternalStore } from 'react';
import { fetchHeatCurve, type HeatCurve } from '../services/watchHeatService';
import { demoHeatCurve, getHeatTarget, subscribeHeatTarget, type HeatTarget } from '../utils/watchHeat';

/** Laisse le démarrage de la lecture tranquille avant de demander la courbe. */
const IDLE_DELAY_MS = 1500;

/** Aperçu du dessin sans données : `localStorage.watch_heat_preview = '1'`, puis recharger. */
const PREVIEW_STORAGE_KEY = 'watch_heat_preview';

function readPreviewCurve(): HeatCurve | null {
    try {
        return localStorage.getItem(PREVIEW_STORAGE_KEY) === '1' ? demoHeatCurve() : null;
    } catch {
        return null;
    }
}

const noTarget = () => null;

/**
 * Courbe « moments les plus vus » du titre en cours, pour la barre du lecteur
 * HLS. Le titre vient de la page de lecture (utils/watchHeat.ts) : sans lui
 * (watch party, TV en direct), pas de courbe.
 *
 * `ready` ne retarde que la première demande (lecture lancée) : une fois la
 * courbe reçue, changer de source pour le même titre ne la fait pas clignoter.
 */
export function useWatchHeatCurve(ready: boolean): HeatCurve | null {
    // Même objet tant que le titre ne change pas : il sert de clé tel quel.
    const target = useSyncExternalStore(subscribeHeatTarget, getHeatTarget, noTarget);
    const [loaded, setLoaded] = useState<{ target: HeatTarget; curve: HeatCurve | null } | null>(null);
    const alreadyLoaded = loaded !== null && loaded.target === target;
    const [previewCurve] = useState(readPreviewCurve);

    useEffect(() => {
        if (!ready || !target || alreadyLoaded) return;
        const controller = new AbortController();
        let cancelled = false;
        const timer = setTimeout(() => {
            void fetchHeatCurve(target, controller.signal).then((curve) => {
                if (!cancelled) setLoaded({ target, curve });
            });
        }, IDLE_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
            controller.abort();
        };
    }, [ready, target, alreadyLoaded]);

    // La courbe d'un autre titre ne reste jamais affichée.
    if (previewCurve) return previewCurve;
    return alreadyLoaded ? loaded.curve : null;
}

export default useWatchHeatCurve;
