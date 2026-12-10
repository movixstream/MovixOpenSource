// Courbe « moments les plus vus » d'un film ou d'un épisode, calculée par le
// Main API (GET /api/watch-heat/...). 100 hauteurs de 0 à 1, ou `null` quand
// le titre n'a pas assez de lectures ou aucun moment qui ressort.

import { MAIN_API } from '../config/runtime';
import { heatCurveUrl, heatKey, parseHeatCurve, type HeatTarget } from '../utils/watchHeat';

export type HeatCurve = readonly number[];

/** Une courbe bouge lentement : inutile de la redemander à chaque source. */
const SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 50;
const cache = new Map<string, { curve: HeatCurve | null; at: number }>();

/** Jamais d'exception : sans réponse exploitable, il n'y a pas de courbe. */
export async function fetchHeatCurve(target: HeatTarget, signal?: AbortSignal): Promise<HeatCurve | null> {
    const key = heatKey(target);
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < SESSION_TTL_MS) return cached.curve;

    try {
        const response = await fetch(heatCurveUrl(MAIN_API, target), { signal });
        if (!response.ok) return null;
        const body: unknown = await response.json();
        const curve = parseHeatCurve((body as { curve?: unknown } | null)?.curve);
        if (cache.size >= MAX_ENTRIES) cache.clear();
        cache.set(key, { curve, at: Date.now() });
        return curve;
    } catch {
        return null;
    }
}
