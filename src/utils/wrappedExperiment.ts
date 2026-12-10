import type { WrappedVersion } from '@/types/wrapped';

/** En janvier, la campagne annuelle reste celle de l'année terminée. */
export function defaultWrappedYear(now = new Date()): number {
    return Math.max(2024, now.getFullYear() - (now.getMonth() === 0 ? 1 : 0));
}

/** Sélection explicite par URL ; aucune affectation aléatoire ni persistance. */
export function getWrappedExperiment(search: string): { test: boolean; version: WrappedVersion } {
    const params = new URLSearchParams(search);
    return {
        test: params.get('test') === 'true',
        version: params.get('version')?.toUpperCase() === 'A' ? 'A' : 'B',
    };
}

/**
 * Profil de spectateur demandé pour les données d'essai (`?test=true&persona=horror`),
 * de quoi regarder la statuette de chaque profil. `null` sans demande valable.
 */
export function wrappedTestPersona(search: string): string | null {
    const persona = new URLSearchParams(search).get('persona')?.trim().toLowerCase() ?? '';
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(persona) && persona.length <= 32 ? persona : null;
}

/**
 * Spectateur d'essai demandé (`?test=true&profil=anime`) : son nom seulement,
 * les données de `src/data/wrappedTestData.ts` ne chargent qu'en mode test.
 */
export function wrappedTestProfileName(search: string): string | null {
    const name = new URLSearchParams(search).get('profil')?.trim().toLowerCase() ?? '';
    return /^[a-z]{1,24}$/.test(name) ? name : null;
}

export function isWrappedTestRoute(pathname: string, search: string): boolean {
    return /^\/wrapped(?:\/[^/]+)?\/?$/.test(pathname) && getWrappedExperiment(search).test;
}
