// API principale (VITE_MAIN_API) et proxy d'extraction en données fictives. Seule
// la lecture est simulée, par le chemin le plus court : les liens communautaires
// rendent un MP4 direct, que le lecteur joue sans extraction. Une route absente
// de OVERRIDES répond 404, comme quand l'API est indisponible, ce que le site
// sait déjà afficher.

// Vidéo de test servie par Vite depuis ce dossier (licence dans le README).
export const TEST_VIDEO = '/tools/mock/media/big-buck-bunny-360p-10s.mp4';

// Les liens se terminant par .mp4 deviennent la source « mp4 » du lecteur.
const LINK = { url: TEST_VIDEO, label: 'Vidéo de test', language: 'Français', isVip: false };

// [méthode, chemin sous /api, corps renvoyé en 200]
const OVERRIDES = [
  ['GET', /^\/api\/links\/movie\/\d+$/, { success: true, data: { links: [LINK] } }],
  // Série : un tableau d'épisodes ; saison et épisode (paramètres) sont ignorés.
  ['GET', /^\/api\/links\/tv\/\d+$/, { success: true, data: [{ links: [LINK] }] }],
];

const NOT_SIMULATED = { status: 404, body: { error: 'Route non simulée (données fictives)' }, unknownRoute: true };

export function handleMainApi(method, pathname) {
  const override = OVERRIDES.find(([m, pattern]) => m === method && pattern.test(pathname));
  return override ? { status: 200, body: override[2] } : NOT_SIMULATED;
}
