'use strict';

// « Moments les plus vus » : le lecteur HLS du site découpe chaque film ou
// épisode en 100 tranches et signale celles qu'il vient de lire, dans le même
// envoi que le temps du Wrapped (POST /api/wrapped/track). Ici : le contrôle
// de ce qui arrive, l'écriture des compteurs et le calcul de la courbe.
//
// La courbe ne montre pas « combien de gens ont vu ce passage » : le début
// d'un film est toujours le plus vu (tout le monde commence, beaucoup essaient
// plusieurs sources), et le dessin serait une pente dans tous les cas. Elle
// compare chaque passage à ce qui l'entoure : une scène revue plusieurs fois
// monte, un passage que l'on saute (générique, longueur) descend.

const { HEAT_BUCKET_COUNT, bucketColumns } = require('../db/schema/watchHeat');

const HEAT_CONTENT_TYPES = Object.freeze(['movie', 'tv', 'anime']);
// Bornes des colonnes (INT et SMALLINT signés).
const TMDB_ID_MAX = 2147483647;
const EPISODE_NUMBER_MAX = 32767;

// En dessous de 30 lectures pour la tranche médiane, le hasard dessine des
// bosses à lui seul, et la courbe trahirait les habitudes de quelques membres.
const MIN_TYPICAL_VIEWS = 30;
// Un « moment fort » dépasse d'au moins 25 % ce qui l'entoure ; sinon, pas de
// courbe du tout plutôt qu'un trait plat.
const MIN_PEAK_RATIO = 1.25;
// Voisinage comparé : 12 tranches de chaque côté (un quart du film).
const BASELINE_RADIUS = 12;
// Hauteur d'un passage regardé « comme autour ». Le dessin ondule autour de
// cette ligne : les moments forts montent au-dessus, jusqu'au sommet pour le
// plus fort ; les passages sautés descendent en dessous.
const BASELINE_HEIGHT = 0.25;
// Un passage regardé 30 % de moins que son voisinage touche le bas.
const DIP_FLOOR_RATIO = 0.7;
const SMOOTHING_KERNEL = Object.freeze([1, 4, 6, 4, 1]);

const COLUMN_LIST = bucketColumns.join(', ');
// Texte SQL fixe, quelles que soient les tranches envoyées : mysql2 garde une
// requête préparée par texte, et un texte par combinaison de tranches en
// créerait des milliers. Les noms de colonnes viennent du schéma, jamais du
// client.
const UPSERT_SQL = `INSERT INTO watch_heat (content_type, tmdb_id, season, episode, ${COLUMN_LIST})
 VALUES (?, ?, ?, ?, ${bucketColumns.map(() => '?').join(', ')})
 ON DUPLICATE KEY UPDATE ${bucketColumns.map((name) => `${name} = ${name} + VALUES(${name})`).join(', ')}`;
const SELECT_SQL = `SELECT ${COLUMN_LIST} FROM watch_heat
 WHERE content_type = ? AND tmdb_id = ? AND season = ? AND episode = ? LIMIT 1`;

function positiveInteger(value, max) {
  const number = typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : value;
  return Number.isInteger(number) && number >= 1 && number <= max ? number : null;
}

/**
 * Titre visé par la courbe, ou null s'il ne peut pas en avoir (TV en direct,
 * épisode sans numéro, identifiant hors bornes).
 * @returns {{ contentType: string, tmdbId: number, season: number, episode: number } | null}
 */
function normalizeHeatTarget({ contentType, contentId, seasonNumber, episodeNumber } = {}) {
  if (!HEAT_CONTENT_TYPES.includes(contentType)) return null;
  const tmdbId = positiveInteger(contentId, TMDB_ID_MAX);
  if (tmdbId === null) return null;
  if (contentType === 'movie') return { contentType, tmdbId, season: 0, episode: 0 };
  const season = positiveInteger(seasonNumber, EPISODE_NUMBER_MAX);
  const episode = positiveInteger(episodeNumber, EPISODE_NUMBER_MAX);
  if (season === null || episode === null) return null;
  return { contentType, tmdbId, season, episode };
}

/**
 * Tranches lues annoncées par le navigateur : des entiers de 0 à 99, sans
 * doublon, triés. Un envoi mal formé ne compte pas du tout. `maxCount` borne le
 * nombre de tranches au temps réellement crédité (une par seconde au plus) :
 * un envoi ne peut pas remplir la courbe d'un titre à lui seul.
 * @returns {number[]}
 */
function normalizeHeatBuckets(raw, maxCount = HEAT_BUCKET_COUNT) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > HEAT_BUCKET_COUNT) return [];
  const seen = new Set();
  for (const value of raw) {
    if (!Number.isInteger(value) || value < 0 || value >= HEAT_BUCKET_COUNT) return [];
    seen.add(value);
  }
  const limit = Math.max(0, Math.min(HEAT_BUCKET_COUNT, Math.floor(Number(maxCount) || 0)));
  return [...seen].sort((a, b) => a - b).slice(0, limit);
}

/** Ajoute 1 à chaque tranche lue, en une seule requête. */
async function recordWatchHeat(pool, target, buckets) {
  if (!pool || !target || !Array.isArray(buckets) || buckets.length === 0) return false;
  const flags = new Array(HEAT_BUCKET_COUNT).fill(0);
  for (const bucket of buckets) flags[bucket] = 1;
  await pool.execute(UPSERT_SQL, [target.contentType, target.tmdbId, target.season, target.episode, ...flags]);
  return true;
}

/** Les 100 compteurs d'un titre, ou null s'il n'a encore aucune ligne. */
async function readWatchHeatCounts(pool, target) {
  const [rows] = await pool.execute(SELECT_SQL, [target.contentType, target.tmdbId, target.season, target.episode]);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  return bucketColumns.map((name) => Number(row[name]) || 0);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Moyenne pondérée sur 5 tranches ; aux extrémités, la tranche du bord est répétée.
function smooth(counts) {
  const reach = SMOOTHING_KERNEL.length >> 1;
  const weightSum = SMOOTHING_KERNEL.reduce((sum, weight) => sum + weight, 0);
  return counts.map((_, index) => {
    let total = 0;
    for (let offset = -reach; offset <= reach; offset += 1) {
      const at = Math.max(0, Math.min(counts.length - 1, index + offset));
      total += counts[at] * SMOOTHING_KERNEL[offset + reach];
    }
    return total / weightSum;
  });
}

/**
 * Courbe à dessiner : 100 hauteurs de 0 à 1, ou null quand il n'y a pas assez
 * de lectures ou aucun moment qui ressort. Un passage ordinaire vaut
 * `BASELINE_HEIGHT`, le moment le plus fort 1, un passage très sauté 0.
 *
 * Chaque tranche est comparée à la médiane de son voisinage, pris à la même
 * distance des deux côtés. Sur une pente régulière (les gens qui abandonnent
 * en route), cette médiane vaut la tranche elle-même : la pente ne dessine
 * rien. Le pic du tout début (les essais de sources) ne pèse pas non plus sur
 * ses voisines, une médiane ignorant les valeurs isolées.
 * @param {number[]} counts
 * @returns {number[] | null}
 */
function buildHeatCurve(counts) {
  if (!Array.isArray(counts) || counts.length !== HEAT_BUCKET_COUNT) return null;
  if (counts.some((value) => !Number.isFinite(value) || value < 0)) return null;
  if (median(counts) < MIN_TYPICAL_VIEWS) return null;

  const smoothed = smooth(counts);
  const ratios = smoothed.map((value, index) => {
    const radius = Math.min(BASELINE_RADIUS, index, smoothed.length - 1 - index);
    const baseline = median(smoothed.slice(index - radius, index + radius + 1));
    return baseline > 0 ? value / baseline : 1;
  });

  const peak = Math.max(...ratios);
  if (peak < MIN_PEAK_RATIO) return null;
  return ratios.map((ratio) => {
    const height = ratio >= 1
      ? BASELINE_HEIGHT + (1 - BASELINE_HEIGHT) * ((ratio - 1) / (peak - 1))
      : BASELINE_HEIGHT * ((ratio - DIP_FLOOR_RATIO) / (1 - DIP_FLOOR_RATIO));
    return Math.round(Math.max(0, Math.min(1, height)) * 100) / 100;
  });
}

module.exports = {
  HEAT_BUCKET_COUNT,
  HEAT_CONTENT_TYPES,
  MIN_TYPICAL_VIEWS,
  MIN_PEAK_RATIO,
  BASELINE_HEIGHT,
  normalizeHeatTarget,
  normalizeHeatBuckets,
  recordWatchHeat,
  readWatchHeatCounts,
  buildHeatCurve,
};
