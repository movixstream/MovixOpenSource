/**
 * Surveille les créations de hls.js par source.
 *
 * Le 2026-11-29, des spectateurs Safari (Mac et iPhone) redemandaient le même
 * manifeste Vodix 400 à 550 fois par minute, pendant des dizaines de minutes.
 * hls.js ne relit le manifeste maître que sur `loadSource`, donc chaque
 * demande venait d'un lecteur recréé ; la lecture du code n'a pas trouvé quel
 * changement relançait l'effet. Ce relevé le dit depuis le terrain : au-delà
 * de RELOAD_LIMIT créations de la même source en une minute, il envoie une
 * fois par source et par page la liste des dépendances qui ont bougé.
 */
import { capturePlaybackAnomaly } from './errorTracking';

const WINDOW_MS = 60_000;
const RELOAD_LIMIT = 10;

class HlsReloadLoop extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HlsReloadLoop';
  }
}

const creations = new Map<string, number[]>();
const reported = new Set<string>();
let previous: Record<string, unknown> | null = null;
const changeCounts = new Map<string, Map<string, number>>();

/** Hôte et forme du chemin, sans jeton ni requête : rien de personnel. */
const describeSource = (src: string): string => {
  try {
    const url = new URL(src, window.location.href);
    const shape = url.pathname
      .split('/')
      .filter(Boolean)
      .map((part, index, parts) => (index === parts.length - 1 ? part : ':'))
      .join('/');
    return `${url.host}/${shape}`;
  } catch {
    return 'invalide';
  }
};

/**
 * À appeler juste avant `new Hls(...)` de l'effet principal, avec ses
 * dépendances. Ne change rien à la lecture.
 */
export const noteHlsCreation = (src: string, deps: Record<string, unknown>): void => {
  const now = Date.now();
  const changed = previous
    ? Object.keys(deps).filter((key) => !Object.is(deps[key], previous?.[key]))
    : [];
  previous = deps;

  const counts = changeCounts.get(src) ?? new Map<string, number>();
  for (const key of changed) counts.set(key, (counts.get(key) ?? 0) + 1);
  changeCounts.set(src, counts);

  const recent = (creations.get(src) ?? []).filter((time) => now - time < WINDOW_MS);
  recent.push(now);
  creations.set(src, recent);
  // La table ne garde que les sources de la dernière minute.
  for (const [key, times] of creations) {
    if (key !== src && now - times[times.length - 1] >= WINDOW_MS) {
      creations.delete(key);
      changeCounts.delete(key);
    }
  }

  if (recent.length < RELOAD_LIMIT || reported.has(src)) return;
  reported.add(src);
  const changes = Object.fromEntries(counts);
  console.warn('[HLSPlayer] hls.js recréé en boucle pour la même source', changes);
  capturePlaybackAnomaly(
    new HlsReloadLoop(`hls.js recréé ${recent.length} fois en une minute pour la même source`),
    {
      source: describeSource(src),
      creationsPerMinute: recent.length,
      changedDependencies: changes,
      visibility: document.visibilityState,
    },
  );
};
