// API principale (VITE_MAIN_API) et proxy d'extraction en données fictives. Ni
// compte ni lecture ne sont simulés : une route absente de OVERRIDES répond 404,
// comme quand l'API est indisponible, ce que le site sait déjà afficher.

// [méthode, chemin sous /api, corps renvoyé en 200]
const OVERRIDES = [];

const NOT_SIMULATED = { status: 404, body: { error: 'Route non simulée (données fictives)' }, unknownRoute: true };

export function handleMainApi(method, pathname) {
  const override = OVERRIDES.find(([m, pattern]) => m === method && pattern.test(pathname));
  return override ? { status: 200, body: override[2] } : NOT_SIMULATED;
}
