// Règles pures de l'historique (aucune base, aucune entrée/sortie) :
// lecture des clés et valeurs de synchro, des anciens formats de
// `continueWatching`, seuil « fini » et calcul de l'épisode suivant.

// Seuil « fini », le même que `Library.FINISHED_RATIO` et `HLSPlayer`.
const FINISHED_RATIO = 0.95;

// Bornes des colonnes SQL (INT pour tmdb_id, SMALLINT pour saison/épisode).
const MAX_INT = 2147483647;
const MAX_SMALLINT = 32767;

const MOVIE_KEY_RE = /^progress_(\d+)$/;
const EPISODE_KEY_RE = /^progress_tv_(\d+)_s(\d+)_e(\d+)$/;

// Marques « Déjà vu » du site : listes de titres et épisodes cochés d'une série.
const MARK_LIST_KEYS = { watched_movie: 'movie', watched_tv: 'tv' };
const EPISODE_MARKS_KEY_RE = /^watched_episodes_tv_(\d+)$/;
// Ancienne clé, encore lue par le site : `[{ id, episodeInfo: { season, episode }, addedAt }]`.
const LEGACY_EPISODE_LIST_KEY = 'watched_tv_episodes';
// « À voir » : listes de titres, et anciennes clés d'épisodes (voir `storage.ts` du site).
const WATCHLIST_KEYS = { watchlist_movie: 'movie', watchlist_tv: 'tv', watchlist_tv_episodes: 'tv' };
const WATCHLIST_EPISODES_PREFIX = 'watchlist_episodes_tv_';
const EPISODE_MARK_RE = /^S(\d+)E(\d+)$/i;

// Entier dans [min, max], donné en nombre ou en chaîne de chiffres ; sinon null.
function toBoundedInt(value, min, max) {
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    n = Number(value.trim());
  } else {
    return null;
  }
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function toTmdbId(value) {
  return toBoundedInt(value, 1, MAX_INT);
}

// Date valide ou null (chaîne ISO ou horodatage en millisecondes).
function toDate(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function safeJsonParse(raw) {
  if (typeof raw !== 'string') return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * `progress_550` → film 550 (saison 0, épisode 0) ;
 * `progress_tv_94997_s2_e3` → épisode S2E3 de la série 94997 ; sinon null.
 */
function parseProgressKey(key) {
  if (typeof key !== 'string') return null;

  const movie = MOVIE_KEY_RE.exec(key);
  if (movie) {
    const tmdbId = toTmdbId(movie[1]);
    return tmdbId ? { mediaType: 'movie', tmdbId, season: 0, episode: 0 } : null;
  }

  const episode = EPISODE_KEY_RE.exec(key);
  if (episode) {
    const tmdbId = toTmdbId(episode[1]);
    const seasonNumber = toBoundedInt(episode[2], 0, MAX_SMALLINT);
    const episodeNumber = toBoundedInt(episode[3], 1, MAX_SMALLINT);
    if (!tmdbId || seasonNumber === null || episodeNumber === null) return null;
    return { mediaType: 'tv', tmdbId, season: seasonNumber, episode: episodeNumber };
  }

  return null;
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Objet `{position, duration, timestamp}` déjà lu → `{position, duration, updatedAt}` ou null.
function progressOf(data) {
  if (!isPlainRecord(data)) return null;

  const { position, duration } = data;
  if (typeof position !== 'number' || !Number.isFinite(position) || position < 0) return null;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) return null;

  const updatedAt = toDate(data.timestamp);
  if (!updatedAt) return null;

  return { position, duration, updatedAt };
}

/**
 * JSON `{position, duration, timestamp}` → `{position, duration, updatedAt}`.
 * Position ou durée non finie ou négative, ou date absente/invalide → null.
 */
function parseProgressValue(raw) {
  return progressOf(safeJsonParse(raw));
}

// Renvoi d'une progression sans nouveauté : position à 5 s près, durée à
// 1 s près, horodatage avancé de moins de 2 min.
const HEARTBEAT_POSITION_SECONDS = 5;
const HEARTBEAT_DURATION_SECONDS = 1;
const HEARTBEAT_MAX_AGE_MS = 2 * 60 * 1000;
const PROGRESS_FIELDS = new Set(['position', 'duration', 'timestamp']);

/**
 * Vrai si `nextRaw` ne fait que redire `previousRaw` : lecteur en pause ou
 * onglet resté ouvert, qui réécrit la même position avec un horodatage neuf.
 * Conditions : deux valeurs de progression lisibles, mêmes champs, aucun
 * autre champ changé, position à 5 s près, durée à 1 s près, même état
 * « fini », horodatage plus récent de moins de 2 min. Une pause qui dure
 * repasse donc au plus une fois toutes les 2 min, et une reprise plus tard
 * (autre appareil, autre jour) passe toujours.
 */
function isProgressHeartbeat(previousRaw, nextRaw) {
  if (typeof previousRaw !== 'string' || typeof nextRaw !== 'string' || previousRaw === nextRaw) return false;
  const before = safeJsonParse(previousRaw);
  const after = safeJsonParse(nextRaw);
  const previous = progressOf(before);
  const next = progressOf(after);
  if (!previous || !next) return false;

  const fields = Object.keys(after);
  if (fields.length !== Object.keys(before).length) return false;
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(before, field)) return false;
    if (PROGRESS_FIELDS.has(field)) continue;
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) return false;
  }

  if (Math.abs(next.position - previous.position) >= HEARTBEAT_POSITION_SECONDS) return false;
  if (Math.abs(next.duration - previous.duration) >= HEARTBEAT_DURATION_SECONDS) return false;
  if (isFinished(previous.position, previous.duration) !== isFinished(next.position, next.duration)) return false;
  const elapsed = next.updatedAt.getTime() - previous.updatedAt.getTime();
  return elapsed >= 0 && elapsed < HEARTBEAT_MAX_AGE_MS;
}

// La ligne `watch_history` d'un titre en cours de lecture est réécrite au
// premier envoi de chaque tranche de 2 min (voir isHistoryRowFresh).
const HISTORY_REFRESH_MS = 2 * 60 * 1000;

/**
 * Vrai si la ligne `watch_history` du titre n'a pas besoin d'être réécrite
 * pour cette nouvelle position de la clé `key` : la valeur précédente de la
 * clé était déjà la progression la plus récente du titre dans `profileBefore`
 * (données du profil d'avant l'envoi), donc la ligne pointe déjà cet
 * épisode ; même état « fini » ; les deux horodatages tombent dans la même
 * tranche de 2 min. La tranche (et non l'écart entre deux envois, toujours
 * court pendant une lecture) garantit une réécriture par tranche : seul
 * `last_watched_at` aurait bougé, il prend au plus 2 min de retard.
 * Une progression illisible d'un autre épisode est ignorée (jamais recopiée).
 */
function isHistoryRowFresh(key, previousRaw, nextRaw, profileBefore) {
  const target = parseProgressKey(key);
  if (!target) return false;
  const previous = parseProgressValue(previousRaw);
  const next = parseProgressValue(nextRaw);
  if (!previous || !next) return false;
  if (isFinished(previous.position, previous.duration) !== isFinished(next.position, next.duration)) return false;
  const previousAt = previous.updatedAt.getTime();
  const nextAt = next.updatedAt.getTime();
  if (nextAt < previousAt) return false;
  if (Math.floor(previousAt / HISTORY_REFRESH_MS) !== Math.floor(nextAt / HISTORY_REFRESH_MS)) return false;

  if (target.mediaType === 'tv') {
    const prefix = `progress_tv_${target.tmdbId}_`;
    for (const otherKey of Object.keys(isPlainRecord(profileBefore) ? profileBefore : {})) {
      if (otherKey === key || !otherKey.startsWith(prefix)) continue;
      const other = parseProgressKey(otherKey);
      if (!other || other.tmdbId !== target.tmdbId) continue;
      const value = parseProgressValue(profileBefore[otherKey]);
      if (value && value.updatedAt.getTime() >= previousAt) return false;
    }
  }
  return true;
}

// Pointeur d'épisode d'une entrée série ; incomplet ou invalide → nulls.
function readEpisodePointer(item) {
  const current = item && typeof item === 'object' ? item.currentEpisode : null;
  if (!current || typeof current !== 'object') return { season: null, episode: null };
  const season = toBoundedInt(current.season, 0, MAX_SMALLINT);
  const episode = toBoundedInt(current.episode, 1, MAX_SMALLINT);
  if (season === null || episode === null) return { season: null, episode: null };
  return { season, episode };
}

// Une entrée (objet `{id, …}` ou nombre seul) d'un type connu → entrée normalisée ou null.
function normalizeEntry(item, mediaType) {
  if (typeof item === 'number' || typeof item === 'string') {
    const tmdbId = toTmdbId(item);
    return tmdbId ? { mediaType, tmdbId, season: null, episode: null, lastAccessed: null } : null;
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;

  const tmdbId = toTmdbId(item.id);
  if (!tmdbId) return null;

  const pointer = mediaType === 'tv' ? readEpisodePointer(item) : { season: null, episode: null };
  return {
    mediaType,
    tmdbId,
    season: pointer.season,
    episode: pointer.episode,
    lastAccessed: toDate(item.lastAccessed),
  };
}

/**
 * Lit `continueWatching` sous tous ses formats connus (voir la migration de
 * `src/pages/Home.tsx`) :
 * - `{movies: [{id, lastAccessed} | id], tv: [{id, currentEpisode, lastAccessed} | id]}` ;
 * - ancien tableau plat `[{id, media_type | type, currentEpisode?, lastAccessed?}]`.
 * Les entrées illisibles sont ignorées ; JSON invalide → `[]`.
 * `lastAccessed` absent ou invalide → null (l'import choisit la date de repli).
 */
function parseContinueWatching(raw) {
  const data = safeJsonParse(raw);
  const entries = [];

  if (Array.isArray(data)) {
    for (const item of data) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const kind = item.media_type ?? item.type;
      if (kind !== 'movie' && kind !== 'tv') continue;
      const entry = normalizeEntry(item, kind);
      if (entry) entries.push(entry);
    }
    return entries;
  }

  if (!data || typeof data !== 'object') return entries;

  for (const [field, mediaType] of [['movies', 'movie'], ['tv', 'tv']]) {
    const list = data[field];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const entry = normalizeEntry(item, mediaType);
      if (entry) entries.push(entry);
    }
  }
  return entries;
}

/**
 * Clé de marques « Déjà vu » :
 * - `watched_movie` / `watched_tv` → `{ kind: 'titles', mediaType }` ;
 * - `watched_episodes_tv_1399` → `{ kind: 'episodes', tmdbId: 1399 }` ;
 * - `watched_tv_episodes` (ancienne clé) → `{ kind: 'episodeList' }` ;
 * - autre clé (ou id invalide) → null.
 */
function parseMarksKey(key) {
  if (typeof key !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(MARK_LIST_KEYS, key)) return { kind: 'titles', mediaType: MARK_LIST_KEYS[key] };
  if (key === LEGACY_EPISODE_LIST_KEY) return { kind: 'episodeList' };
  const match = EPISODE_MARKS_KEY_RE.exec(key);
  if (!match) return null;
  const tmdbId = toTmdbId(match[1]);
  return tmdbId ? { kind: 'episodes', tmdbId } : null;
}

function markId(mediaType, tmdbId, season, episode) {
  return `${mediaType}:${tmdbId}:${season}:${episode}`;
}

/**
 * Marques d'une clé « Déjà vu », clé `type:id:saison:épisode` →
 * `{ mediaType, tmdbId, season, episode, markedAt }` :
 * - `watched_movie` / `watched_tv` : tableau `[{ id, addedAt, … }]` (ou ids
 *   seuls) → une marque de titre (saison/épisode 0/0), `markedAt` = `addedAt` ;
 * - `watched_episodes_tv_<id>` : objet `{ "S1E2": true }` → une marque par
 *   épisode à `true`, `markedAt` null (heure de l'insertion).
 * Date absente ou invalide → `markedAt` null. Valeur illisible ou d'une autre
 * forme → null (valeur inconnue, à ne pas prendre pour « aucune marque »).
 */
function parseMarks(key, raw) {
  const target = parseMarksKey(key);
  if (!target) return null;
  const data = safeJsonParse(raw);
  const marks = new Map();

  // Ancienne clé : une entrée par épisode vu ; sans episodeInfo valide → ignorée.
  if (target.kind === 'episodeList') {
    if (!Array.isArray(data)) return null;
    for (const item of data) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const tmdbId = toTmdbId(item.id);
      const info = item.episodeInfo && typeof item.episodeInfo === 'object' ? item.episodeInfo : null;
      const season = info ? toBoundedInt(info.season, 0, MAX_SMALLINT) : null;
      const episode = info ? toBoundedInt(info.episode, 1, MAX_SMALLINT) : null;
      if (!tmdbId || season === null || episode === null) continue;
      const markedAt = toDate(item.addedAt);
      const id = markId('tv', tmdbId, season, episode);
      const known = marks.get(id);
      if (known && !(markedAt && (!known.markedAt || markedAt > known.markedAt))) continue;
      marks.set(id, { mediaType: 'tv', tmdbId, season, episode, markedAt });
    }
    return marks;
  }

  if (target.kind === 'titles') {
    if (!Array.isArray(data)) return null;
    for (const item of data) {
      const isObject = Boolean(item) && typeof item === 'object' && !Array.isArray(item);
      const tmdbId = toTmdbId(isObject ? item.id : item);
      if (!tmdbId) continue;
      const markedAt = isObject ? toDate(item.addedAt) : null;
      const id = markId(target.mediaType, tmdbId, 0, 0);
      const known = marks.get(id);
      // Doublon : la date la plus récente.
      if (known && !(markedAt && (!known.markedAt || markedAt > known.markedAt))) continue;
      marks.set(id, { mediaType: target.mediaType, tmdbId, season: 0, episode: 0, markedAt });
    }
    return marks;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  for (const [episodeKey, value] of Object.entries(data)) {
    if (value !== true) continue;
    const match = EPISODE_MARK_RE.exec(episodeKey);
    if (!match) continue;
    const season = toBoundedInt(match[1], 0, MAX_SMALLINT);
    const episode = toBoundedInt(match[2], 1, MAX_SMALLINT);
    if (season === null || episode === null) continue;
    marks.set(markId('tv', target.tmdbId, season, episode), { mediaType: 'tv', tmdbId: target.tmdbId, season, episode, markedAt: null });
  }
  return marks;
}

// Id d'une entrée de liste (`{ id }` ou id seul), en nombre ; sinon null.
function entryId(item) {
  return toTmdbId(item && typeof item === 'object' && !Array.isArray(item) ? item.id : item);
}

// Retire d'une valeur JSON (tableau) les entrées du titre ; valeur
// illisible ou rien à retirer → null (clé inchangée).
function withoutEntries(raw, keep) {
  const data = safeJsonParse(raw);
  if (!Array.isArray(data)) return null;
  const next = data.filter(keep);
  return next.length === data.length ? null : JSON.stringify(next);
}

/**
 * « Supprimer de l'historique » : retire un titre des données de synchro du
 * profil (modifiées en place).
 * - film : `progress_<id>`, son entrée dans `continueWatching` et `watched_movie` ;
 * - série : toutes les `progress_tv_<id>_s*_e*`, son entrée dans
 *   `continueWatching` et `watched_tv`, la clé `watched_episodes_tv_<id>` et
 *   ses entrées dans l'ancienne clé `watched_tv_episodes`.
 * Une valeur illisible est laissée telle quelle.
 * @returns {boolean} vrai si quelque chose a été retiré
 */
function removeTitleFromProfile(data, mediaType, tmdbId) {
  if (!data || typeof data !== 'object') return false;
  const isTv = mediaType === 'tv';
  let changed = false;
  const set = (key, value) => {
    if (value === null) return;
    data[key] = value;
    changed = true;
  };
  const remove = (key) => {
    if (!Object.prototype.hasOwnProperty.call(data, key)) return;
    delete data[key];
    changed = true;
  };

  if (isTv) {
    const prefix = `progress_tv_${tmdbId}_`;
    for (const key of Object.keys(data)) {
      const target = key.startsWith(prefix) ? parseProgressKey(key) : null;
      if (target && target.tmdbId === tmdbId) remove(key);
    }
    remove(`watched_episodes_tv_${tmdbId}`);
    set(LEGACY_EPISODE_LIST_KEY, withoutEntries(data[LEGACY_EPISODE_LIST_KEY], (item) => entryId(item) !== tmdbId));
    set('watched_tv', withoutEntries(data.watched_tv, (item) => entryId(item) !== tmdbId));
  } else {
    remove(`progress_${tmdbId}`);
    set('watched_movie', withoutEntries(data.watched_movie, (item) => entryId(item) !== tmdbId));
  }

  // continueWatching : `{ movies, tv }`, ou ancien tableau plat avec `media_type` / `type`.
  const continueWatching = safeJsonParse(data.continueWatching);
  if (Array.isArray(continueWatching)) {
    set('continueWatching', withoutEntries(data.continueWatching, (item) => (
      !(entryId(item) === tmdbId && item && (item.media_type ?? item.type) === mediaType)
    )));
  } else if (continueWatching && typeof continueWatching === 'object') {
    const field = isTv ? 'tv' : 'movies';
    if (Array.isArray(continueWatching[field])) {
      const next = continueWatching[field].filter((item) => entryId(item) !== tmdbId);
      if (next.length !== continueWatching[field].length) {
        set('continueWatching', JSON.stringify({ ...continueWatching, [field]: next }));
      }
    }
  }
  return changed;
}

/** Fini = position ≥ 95 % d'une durée connue. */
function isFinished(position, duration) {
  return duration > 0 && position / duration >= FINISHED_RATIO;
}

// Plus courte, la vidéo est un message d'erreur filmé (« fichier supprimé ») :
// elle ne marque pas le titre « Vu ».
const MIN_MARKED_DURATION_SECONDS = 60;

// Un titre est « En cours » à partir de 5 % : en dessous, il reste « À voir ».
const STARTED_PERCENT = 5;

/** Commencé = position ≥ 5 % d'une vraie vidéo. */
function isStarted(position, duration) {
  return duration >= MIN_MARKED_DURATION_SECONDS && position * 100 >= STARTED_PERCENT * duration;
}

function isStartedValue(raw) {
  const progress = parseProgressValue(raw);
  return Boolean(progress) && isStarted(progress.position, progress.duration);
}

function isFinishedValue(raw) {
  const progress = parseProgressValue(raw);
  return Boolean(progress) && progress.duration >= MIN_MARKED_DURATION_SECONDS
    && isFinished(progress.position, progress.duration);
}

/**
 * Ajoute des marques « Vu » aux données du profil (modifiées en place) :
 * - film ou série entière (saison et épisode 0) : entrée en tête de
 *   `watched_movie` ou `watched_tv`, au format des fiches ;
 * - épisode : `"S1E2": true` dans `watched_episodes_tv_<id>`.
 * Marque déjà présente ou valeur de marques illisible → rien.
 * @param {{ mediaType: string, tmdbId: number, season: number, episode: number, markedAt: Date|null }[]} marks
 * @returns {{ previous: Map<string, string|undefined>, added: object[] }}
 *   clés de marques modifiées → valeur d'avant, et marques ajoutées
 */
function addMarksToProfile(data, marks) {
  const previous = new Map();
  const added = [];
  const byKey = new Map();
  for (const mark of marks) {
    const key = marksKeyOf(mark);
    byKey.set(key, [...(byKey.get(key) || []), mark]);
  }

  for (const [key, list] of byKey) {
    const titleType = MARK_LIST_KEYS[key];
    const raw = data[key];
    const current = raw === undefined ? (titleType ? [] : {}) : safeJsonParse(raw);
    if (titleType ? !Array.isArray(current) : !isPlainRecord(current)) continue;
    const known = new Set(titleType
      ? current.map(entryId)
      : Object.keys(current).filter((name) => current[name] === true).map((name) => name.toUpperCase()));
    const fresh = list.filter((mark) => {
      const id = titleType ? mark.tmdbId : `S${mark.season}E${mark.episode}`;
      return !known.has(id) && known.add(id);
    });
    if (fresh.length === 0) continue;

    previous.set(key, raw);
    if (titleType) {
      const entries = fresh.map(({ tmdbId, markedAt }) => (
        { id: tmdbId, type: titleType, title: '', poster_path: '', addedAt: markedAt.toISOString() }
      ));
      data[key] = JSON.stringify([...entries, ...current]);
      added.push(...entries.map(({ id, addedAt }) => ({ mediaType: titleType, tmdbId: id, addedAt })));
    } else {
      data[key] = JSON.stringify({ ...current, ...Object.fromEntries(fresh.map((mark) => [`S${mark.season}E${mark.episode}`, true])) });
      added.push(...fresh.map(({ tmdbId, season, episode }) => ({ mediaType: 'tv', tmdbId, season, episode })));
    }
  }
  return { previous, added };
}

function marksKeyOf({ mediaType, tmdbId, episode }) {
  if (mediaType === 'movie') return 'watched_movie';
  return episode === 0 ? 'watched_tv' : `watched_episodes_tv_${tmdbId}`;
}

// Lecteur des épisodes marqués d'une série, par ses deux clés (null si
// illisibles). L'ancienne liste, commune à toutes les séries, est lue une fois.
function episodeMarksReader(data) {
  const legacy = new Map();
  for (const [id, mark] of parseMarks(LEGACY_EPISODE_LIST_KEY, data[LEGACY_EPISODE_LIST_KEY] ?? '[]') || []) {
    if (!legacy.has(mark.tmdbId)) legacy.set(mark.tmdbId, []);
    legacy.get(mark.tmdbId).push([id, mark]);
  }
  return (tmdbId) => {
    const marks = parseMarks(`watched_episodes_tv_${tmdbId}`, data[`watched_episodes_tv_${tmdbId}`] ?? '{}');
    for (const [id, mark] of (marks && legacy.get(tmdbId)) || []) marks.set(id, mark);
    return marks;
  };
}

const seriesMarksOf = (data) => parseMarks('watched_tv', data.watched_tv ?? '[]');
const seriesMarkId = (tmdbId) => markId('tv', tmdbId, 0, 0);

/**
 * Garde d'accord « série vue » et épisodes vus après une modification du
 * profil (`after` modifié en place) : série décochée → ses épisodes aussi,
 * sauf si la modification les a changés elle-même ; épisode décoché → la
 * série n'est plus vue.
 * @returns {{ previous: Map<string, string|undefined>, unmarked: object[], toCheck: number[] }}
 *   clés modifiées → valeur d'avant, marques retirées, et séries à passer à
 *   `reconcileSeries` (série cochée ou épisode ajouté)
 */
function settleSeriesMarks(before, after) {
  const previous = new Map();
  const unmarked = [];
  const toCheck = new Set();
  const result = () => ({ previous, unmarked, toCheck: [...toCheck] });
  const seriesBefore = seriesMarksOf(before);
  const seriesAfter = seriesMarksOf(after);
  if (!seriesBefore || !seriesAfter) return result();

  const reopened = new Set();
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const target = parseMarksKey(key);
    if (!target || target.kind !== 'episodes' || before[key] === after[key]) continue;
    const was = parseMarks(key, before[key]) || new Map();
    const now = parseMarks(key, after[key] ?? '{}');
    if (!now) continue;
    if ([...now.keys()].some((id) => !was.has(id))) toCheck.add(target.tmdbId);
    const id = seriesMarkId(target.tmdbId);
    if (seriesBefore.has(id) && seriesAfter.has(id) && [...was.keys()].some((mark) => !now.has(mark))) reopened.add(target.tmdbId);
  }
  for (const [id, { tmdbId }] of seriesAfter) if (!seriesBefore.has(id)) toCheck.add(tmdbId);

  if (reopened.size > 0) {
    previous.set('watched_tv', after.watched_tv);
    after.watched_tv = withoutEntries(after.watched_tv, (item) => !reopened.has(entryId(item)));
    unmarked.push(...[...reopened].map((tmdbId) => ({ mediaType: 'tv', tmdbId })));
  }
  const episodeMarksOf = episodeMarksReader(after);
  const cleared = new Set();
  for (const [id, { tmdbId }] of seriesBefore) {
    const key = `watched_episodes_tv_${tmdbId}`;
    if (seriesAfter.has(id) || before[key] !== after[key]) continue;
    const episodes = episodeMarksOf(tmdbId);
    if (!episodes || episodes.size === 0) continue;
    if (after[key] !== undefined) {
      previous.set(key, after[key]);
      delete after[key];
    }
    cleared.add(tmdbId);
    for (const { season, episode } of episodes.values()) unmarked.push({ mediaType: 'tv', tmdbId, season, episode });
  }
  const legacy = cleared.size > 0 ? withoutEntries(after[LEGACY_EPISODE_LIST_KEY], (item) => !cleared.has(entryId(item))) : null;
  if (legacy !== null) {
    previous.set(LEGACY_EPISODE_LIST_KEY, after[LEGACY_EPISODE_LIST_KEY]);
    after[LEGACY_EPISODE_LIST_KEY] = legacy;
  }
  return result();
}

/**
 * Une série est « Vu » quand tous ses épisodes diffusés le sont (`data`
 * modifié en place). Sa marque couvre les épisodes diffusés jusqu'à sa date :
 * ils deviennent vus ; un épisode plus récent la fait partir. Sans marque,
 * une série dont tout est vu la reçoit.
 * @param {Map<number, { season: number, episode: number, airedOn: string|null }[]>} airedBySeries
 *   épisodes déjà diffusés (voir `getAiredEpisodes` de mediaStore)
 * @param {Date} now
 * @returns {{ previous: Map<string, string|undefined>, marked: object[], unmarked: object[] }}
 */
function reconcileSeries(data, airedBySeries, now) {
  const series = seriesMarksOf(data);
  const additions = [];
  const reopened = new Set();
  const episodeMarksOf = episodeMarksReader(data);
  for (const [tmdbId, aired] of series ? airedBySeries : []) {
    const seen = episodeMarksOf(tmdbId);
    if (!seen || aired.length === 0) continue;
    const missing = aired.filter(({ season, episode }) => !seen.has(markId('tv', tmdbId, season, episode)));
    const mark = series.get(seriesMarkId(tmdbId));
    if (!mark) {
      if (missing.length === 0) additions.push({ mediaType: 'tv', tmdbId, season: 0, episode: 0, markedAt: now });
      continue;
    }
    const day = mark.markedAt && mark.markedAt.toISOString().slice(0, 10);
    const covered = missing.filter(({ airedOn }) => !airedOn || !day || airedOn <= day);
    additions.push(...covered.map(({ season, episode }) => ({ mediaType: 'tv', tmdbId, season, episode, markedAt: null })));
    if (covered.length < missing.length) reopened.add(tmdbId);
  }

  const { previous, added } = addMarksToProfile(data, additions);
  if (reopened.size > 0) {
    if (!previous.has('watched_tv')) previous.set('watched_tv', data.watched_tv);
    data.watched_tv = withoutEntries(data.watched_tv, (item) => !reopened.has(entryId(item)));
  }
  return { previous, marked: added, unmarked: [...reopened].map((tmdbId) => ({ mediaType: 'tv', tmdbId })) };
}

/**
 * Fin de lecture : pose « Vu » pour chaque progression de l'envoi qui passe le
 * seuil (avant non finie, après finie). Une progression déjà finie ne remarque
 * rien : un « Vu » retiré à la main ne revient qu'à la prochaine lecture finie.
 * Rien si l'historique est désactivé ou si l'envoi touche déjà cette clé de
 * marques (la valeur du client gagne).
 * @param {object} data données du profil après l'envoi
 * @param {Map<string, string|undefined>} previousValues clés de l'envoi → valeur d'avant
 * @returns {ReturnType<typeof addMarksToProfile>}
 */
function markFinishedProgress(data, previousValues) {
  const marks = [];
  if (data && data.settings_disable_history !== 'true') {
    for (const [key, before] of previousValues) {
      const target = parseProgressKey(key);
      if (!target || !isFinishedValue(data[key]) || isFinishedValue(before)) continue;
      if (previousValues.has(marksKeyOf(target))) continue;
      marks.push({ ...target, markedAt: parseProgressValue(data[key]).updatedAt });
    }
  }
  return addMarksToProfile(data, marks);
}

/**
 * Titres qui avancent entre deux versions du profil, d'après les clés `keys` :
 * progression changée et à 5 % ou plus (sauf historique désactivé), ou marque
 * « Vu » ajoutée (film, série, épisode).
 * @returns {{ mediaType: string, tmdbId: number }[]}
 */
function advancedTitles(before, after, keys) {
  const titles = [];
  for (const key of keys) {
    if (before[key] === after[key]) continue;
    const played = parseProgressKey(key);
    if (played) {
      if (after.settings_disable_history !== 'true' && isStartedValue(after[key])) titles.push(played);
      continue;
    }
    const known = parseMarks(key, before[key]) || new Map();
    for (const [id, mark] of parseMarks(key, after[key]) || []) if (!known.has(id)) titles.push(mark);
  }
  return titles;
}

/**
 * Un titre a un seul état à la fois : ceux de `titles`, « En cours » ou « Vu »,
 * quittent « À voir » (`data` modifié en place). Les anciennes clés d'épisodes
 * « À voir » d'une série partent avec elle, sinon elles la feraient revenir.
 * @returns {{ previous: Map<string, string|undefined>, left: { mediaType: string, tmdbId: number }[] }}
 *   clés modifiées → valeur d'avant, et titres retirés
 */
function leaveWatchlist(data, titles) {
  const previous = new Map();
  const left = new Map();
  const leave = (mediaType, tmdbId) => left.set(`${mediaType}:${tmdbId}`, { mediaType, tmdbId });
  const ids = { movie: new Set(), tv: new Set() };
  for (const { mediaType, tmdbId } of titles) ids[mediaType].add(tmdbId);

  for (const [key, mediaType] of Object.entries(WATCHLIST_KEYS)) {
    const next = withoutEntries(data[key], (item) => {
      const id = entryId(item);
      if (!ids[mediaType].has(id)) return true;
      leave(mediaType, id);
      return false;
    });
    if (next === null) continue;
    previous.set(key, data[key]);
    data[key] = next;
  }
  for (const tmdbId of ids.tv) {
    const key = `${WATCHLIST_EPISODES_PREFIX}${tmdbId}`;
    if (data[key] === undefined) continue;
    previous.set(key, data[key]);
    delete data[key];
    leave('tv', tmdbId);
  }
  return { previous, left: [...left.values()] };
}

/** Clés « À voir » du profil, pour la copie faite avant le premier rangement. */
function watchlistOf(data) {
  return Object.fromEntries(Object.entries(data)
    .filter(([key]) => WATCHLIST_KEYS[key] || key.startsWith(WATCHLIST_EPISODES_PREFIX)));
}

/** Remet dans « À voir » ce que `watchlistOf` avait gardé, sans toucher aux ajouts faits depuis. */
function restoreWatchlist(data, saved) {
  let changed = false;
  for (const [key, raw] of Object.entries(saved)) {
    const before = safeJsonParse(raw);
    const now = data[key] === undefined ? null : safeJsonParse(data[key]);
    let next = null;
    if (Array.isArray(before)) {
      const same = (a, b) => entryId(a) === entryId(b) && JSON.stringify(a?.episodeInfo) === JSON.stringify(b?.episodeInfo);
      const kept = Array.isArray(now) ? now : [];
      const missing = before.filter((item) => !kept.some((other) => same(item, other)));
      if (missing.length > 0) next = [...kept, ...missing];
    } else if (isPlainRecord(before) && now === null) next = before;
    if (!next) continue;
    data[key] = JSON.stringify(next);
    changed = true;
  }
  return changed;
}

/**
 * Pointeur de la carte « Reprendre » après une lecture.
 * - film : `finished` tel quel ;
 * - épisode non fini : même pointeur ;
 * - épisode fini, saisons connues : épisode suivant, sinon épisode 1 de la
 *   première saison suivante présente ; s'il n'y en a pas, la série est finie ;
 * - épisode fini sans saisons (TMDB indisponible) : la carte reste sur
 *   l'épisode plutôt que de faire sortir la série.
 */
function nextPointer({ mediaType, season, episode, finished, seasons }) {
  if (mediaType !== 'tv') return { season, episode, finished: Boolean(finished) };
  if (!finished) return { season, episode, finished: false };
  if (!Array.isArray(seasons)) return { season, episode, finished: false };

  const current = seasons.find((entry) => entry && entry.season === season);
  if (current && Number.isInteger(current.episodes) && episode < current.episodes) {
    return { season, episode: episode + 1, finished: false };
  }

  let nextSeason = null;
  for (const entry of seasons) {
    if (!entry || !Number.isInteger(entry.season) || entry.season <= season) continue;
    if (Number.isInteger(entry.episodes) && entry.episodes < 1) continue;
    if (nextSeason === null || entry.season < nextSeason) nextSeason = entry.season;
  }
  if (nextSeason !== null) return { season: nextSeason, episode: 1, finished: false };

  return { season, episode, finished: true };
}

/**
 * Série finie qui revient dans « Reprendre » : épisode suivant le dernier vu
 * (`nextPointer` avec les saisons à jour), s'il est déjà diffusé, donc pas
 * après `lastAired` (dernier épisode régulier diffusé, voir mediaStore).
 * Saisons sans saison 0 : jamais un épisode spécial. Saisons ou dernier
 * épisode diffusé inconnus, suite pas encore diffusée → null.
 */
function returningEpisode({ season, episode, seasons, lastAired }) {
  if (!Array.isArray(seasons) || !lastAired || season === null || episode === null) return null;
  const next = nextPointer({ mediaType: 'tv', season, episode, finished: true, seasons });
  if (next.finished) return null;
  const aired = next.season < lastAired.season
    || (next.season === lastAired.season && next.episode <= lastAired.episode);
  return aired ? { season: next.season, episode: next.episode } : null;
}

/**
 * Séries finies revenues dans « Reprendre » : leur « Vu » de série entière
 * (`watched_tv`) est retiré des données du profil, modifiées en place, s'il
 * date d'avant le jour du dernier épisode diffusé. Posé ce jour-là ou après,
 * il couvre cet épisode et reste ; jour inconnu : il reste aussi. Les marques
 * d'épisodes restent. Rien à retirer, valeur illisible → false.
 * @param {Map<number, string|null>} airedOn série → jour (AAAA-MM-JJ)
 */
function unmarkSeries(data, airedOn) {
  const next = withoutEntries(data && data.watched_tv, (item) => {
    const day = airedOn.get(entryId(item));
    const markedAt = toDate(item?.addedAt);
    return !day || (markedAt !== null && markedAt >= new Date(day));
  });
  if (next === null) return false;
  data.watched_tv = next;
  return true;
}

module.exports = {
  FINISHED_RATIO,
  MAX_INT,
  MAX_SMALLINT,
  toBoundedInt,
  toDate,
  parseProgressKey,
  parseProgressValue,
  isProgressHeartbeat,
  isHistoryRowFresh,
  parseContinueWatching,
  parseMarksKey,
  parseMarks,
  removeTitleFromProfile,
  isFinished,
  isStarted,
  STARTED_PERCENT,
  advancedTitles,
  leaveWatchlist,
  watchlistOf,
  restoreWatchlist,
  MIN_MARKED_DURATION_SECONDS,
  addMarksToProfile,
  settleSeriesMarks,
  reconcileSeries,
  markFinishedProgress,
  nextPointer,
  returningEpisode,
  unmarkSeries,
};
