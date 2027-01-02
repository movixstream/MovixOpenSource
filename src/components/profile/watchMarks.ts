// Marques « Vu » posées depuis l'onglet « En cours ». Mêmes clés et
// même forme que la fiche film (MovieDetails), la fiche série (TVDetails) et
// le panneau des épisodes (TvEpisodePanel) :
// - `watched_movie` / `watched_tv` : tableaux de { id, type, title,
//   poster_path, addedAt } ; une série dans `watched_tv` = tous ses épisodes
//   diffusés sont vus, et ils sont aussi marqués un par un ;
// - `watched_episodes_tv_<id>` : objet { "S1E3": true, … }.
// Ces clés partent sur /api/sync et le serveur les recopie dans watch_marks.
//
// Module pur : chaque marque rend les valeurs à écrire (`after`, par
// localStorage.setItem, intercepté par la synchro) et `undo`, l'opération
// inverse calculée sur le stockage AU MOMENT de l'annulation : elle ne
// retire que ce que cette action a ajouté (ou remet ce qu'elle a retiré),
// sans écraser les marques posées depuis. Testé par node --test.

export type ReadStorage = (key: string) => string | null;

/** Écritures d'une marque et son annulation (null = retirer la clé). */
export interface StorageChange {
  after: Record<string, string | null>;
  undo: (read: ReadStorage) => Record<string, string | null>;
}

export interface MarkedTitle {
  id: number;
  title: string;
  posterPath: string | null;
}

export interface EpisodeRef {
  season: number;
  episode: number;
}

const listKey = (type: 'movie' | 'tv') => (type === 'movie' ? 'watched_movie' : 'watched_tv');
const episodesKey = (showId: number) => `watched_episodes_tv_${showId}`;

function parseArray(raw: string | null): unknown[] {
  try {
    const value = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function parseRecord(raw: string | null): Record<string, unknown> {
  try {
    const value = raw ? JSON.parse(raw) : {};
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const hasId = (entry: unknown, id: number) =>
  typeof entry === 'object' && entry !== null && (entry as { id?: unknown }).id === id;

/**
 * Film vu (en tête de `watched_movie`, comme la fiche film) ou série entière
 * vue (en fin de `watched_tv`, comme la fiche série).
 * @returns null si le titre est déjà marqué.
 */
export function markTitle(read: ReadStorage, type: 'movie' | 'tv', item: MarkedTitle, now: string): StorageChange | null {
  const key = listKey(type);
  const list = parseArray(read(key));
  if (list.some((entry) => hasId(entry, item.id))) return null;
  const entry = { id: item.id, type, title: item.title, poster_path: item.posterPath ?? '', addedAt: now };
  const next = type === 'movie' ? [entry, ...list] : [...list, entry];
  return {
    after: { [key]: JSON.stringify(next) },
    // Annuler : retirer ce titre de la liste telle qu'elle est maintenant.
    undo: (current) => ({ [key]: JSON.stringify(parseArray(current(key)).filter((value) => !hasId(value, item.id))) }),
  };
}

/**
 * Retire un film, ou une série avec ses épisodes, de « Vu ».
 * @returns null s'il n'y était pas.
 */
export function unmarkTitle(read: ReadStorage, type: 'movie' | 'tv', id: number): StorageChange | null {
  const key = listKey(type);
  const list = parseArray(read(key));
  const removed = list.map((entry, index) => ({ entry, index })).filter(({ entry }) => hasId(entry, id));
  if (removed.length === 0) return null;
  const episodes = type === 'tv' ? episodeCleanup(read, id) : {};
  const episodesBefore = Object.fromEntries(Object.keys(episodes).map((name) => [name, read(name)]));
  return {
    after: { [key]: JSON.stringify(list.filter((entry) => !hasId(entry, id))), ...episodes },
    // Annuler : remettre l'entrée à son ancienne place, sauf si le titre est
    // déjà revenu (remarqué ailleurs entre-temps).
    undo: (current) => {
      const now = parseArray(current(key));
      if (now.some((entry) => hasId(entry, id))) return { [key]: JSON.stringify(now) };
      const restored = [...now];
      for (const { entry, index } of removed) restored.splice(Math.min(index, restored.length), 0, entry);
      return { [key]: JSON.stringify(restored), ...episodesBefore };
    },
  };
}

// Écritures qui effacent les épisodes vus d'une série, dans les deux formats.
function episodeCleanup(read: ReadStorage, showId: number): Record<string, string | null> {
  const writes: Record<string, string | null> = {};
  if (read(episodesKey(showId)) !== null) writes[episodesKey(showId)] = null;
  const legacy = parseArray(read('watched_tv_episodes'));
  const kept = legacy.filter((entry) => !hasId(entry, showId));
  if (kept.length !== legacy.length) writes.watched_tv_episodes = JSON.stringify(kept);
  return writes;
}

// Épisodes de l'ancien format `watched_tv_episodes` (tableau d'éléments avec
// episodeInfo), encore lu par le panneau des épisodes.
function legacyEpisodeNames(read: ReadStorage, showId: number): string[] {
  return parseArray(read('watched_tv_episodes')).flatMap((entry) => {
    if (!hasId(entry, showId)) return [];
    const info = (entry as { episodeInfo?: { season?: unknown; episode?: unknown } }).episodeInfo;
    return info && typeof info.season === 'number' && typeof info.episode === 'number' ? [`S${info.season}E${info.episode}`] : [];
  });
}

/**
 * Épisodes de l'ancienne clé recopiés dans celle de leur série, que la fiche et les télés lisent.
 * L'ancienne clé est retirée : sinon un épisode démarqué sur une télé reviendrait.
 */
export function migrateLegacyEpisodes(read: ReadStorage): Record<string, string | null> {
  const legacy = parseArray(read('watched_tv_episodes'));
  const writes: Record<string, string | null> = {};
  const shows = new Set(legacy.map((entry) => Number((entry as { id?: unknown } | null)?.id)));
  for (const id of shows) {
    if (legacyEpisodeNames(read, id).length === 0) continue;
    writes[episodesKey(id)] = JSON.stringify(Object.fromEntries([...seenEpisodes(read, id)].map((name) => [name, true])));
  }
  if (Object.keys(writes).length === 0) return {};
  const kept = legacy.filter((entry) => !((entry as { episodeInfo?: unknown } | null)?.episodeInfo));
  writes.watched_tv_episodes = kept.length > 0 ? JSON.stringify(kept) : null;
  return writes;
}

/** Épisodes vus d'une série (« S1E3 »), anciens formats compris. */
export function seenEpisodes(read: ReadStorage, showId: number): Set<string> {
  const record = parseRecord(read(episodesKey(showId)));
  return new Set([
    ...Object.keys(record).filter((name) => record[name]),
    ...legacyEpisodeNames(read, showId),
  ].map((name) => name.toUpperCase()));
}

/** Anti-spoil : ce détail d'un épisode est masqué si le réglage est allumé et l'épisode pas encore vu. */
export function hidesSpoiler<K extends string>(settings: { enabled: boolean } & Record<K, boolean>, what: K, seen: boolean): boolean {
  return settings.enabled && settings[what] && !seen;
}

/**
 * Épisodes vus (`S1E3: true`). Un épisode déjà vu — clé de n'importe quelle
 * casse (« s1e3 » des anciennes versions) ou ancien tableau
 * `watched_tv_episodes` — n'est ni réécrit ni compté.
 */
export function markEpisodes(read: ReadStorage, showId: number, episodes: EpisodeRef[]): { change: StorageChange | null; added: number } {
  const key = episodesKey(showId);
  const record = parseRecord(read(key));
  const present = seenEpisodes(read, showId);
  const next: Record<string, unknown> = { ...record };
  const created: string[] = [];
  for (const { season, episode } of episodes) {
    const name = `S${season}E${episode}`;
    if (present.has(name.toUpperCase())) continue;
    present.add(name.toUpperCase());
    next[name] = true;
    created.push(name);
  }
  if (created.length === 0) return { change: null, added: 0 };
  return {
    change: {
      after: { [key]: JSON.stringify(next) },
      // Annuler : retirer seulement les clés créées par cette action ; un
      // objet vide fait disparaître la clé.
      undo: (current) => {
        const now = parseRecord(current(key));
        for (const name of created) delete now[name];
        return { [key]: Object.keys(now).length > 0 ? JSON.stringify(now) : null };
      },
    },
    added: created.length,
  };
}

/** Retire un épisode de « Vu » : la série n'est plus vue en entier non plus. */
export function unmarkEpisode(read: ReadStorage, showId: number, { season, episode }: EpisodeRef): Record<string, string> {
  const writes: Record<string, string> = {};
  const name = `S${season}E${episode}`;
  const record = parseRecord(read(episodesKey(showId)));
  const kept = Object.entries(record).filter(([key]) => key.toUpperCase() !== name);
  if (kept.length !== Object.keys(record).length) writes[episodesKey(showId)] = JSON.stringify(Object.fromEntries(kept));
  const legacy = parseArray(read('watched_tv_episodes'));
  const keptLegacy = legacy.filter((entry) => {
    const info = (entry as { episodeInfo?: { season?: unknown; episode?: unknown } } | null)?.episodeInfo;
    return !(hasId(entry, showId) && info?.season === season && info?.episode === episode);
  });
  if (keptLegacy.length !== legacy.length) writes.watched_tv_episodes = JSON.stringify(keptLegacy);
  const series = parseArray(read('watched_tv'));
  if (series.some((entry) => hasId(entry, showId))) {
    writes.watched_tv = JSON.stringify(series.filter((entry) => !hasId(entry, showId)));
  }
  return writes;
}

// --- Série vue = tous ses épisodes diffusés vus (mêmes règles que le serveur) --------

export interface AiredEpisode extends EpisodeRef {
  /** Jour de diffusion ; null : date inconnue d'une série terminée. */
  airedOn: string | null;
}

/** Épisodes déjà diffusés d'une série, saison 0 exclue. @param seasons réponses TMDB `/tv/{id}/season/{n}` */
export function airedEpisodes(seasons: unknown[], ended: boolean, now: string): AiredEpisode[] {
  const today = now.slice(0, 10);
  return seasons.flatMap((data) => {
    const { season_number: season, episodes } = (data ?? {}) as { season_number?: number; episodes?: unknown };
    if (!isCount(season, 1)) return [];
    const dates = new Map((Array.isArray(episodes) ? episodes : []).map((entry) => [entry?.episode_number, entry?.air_date || null]));
    return seasonEpisodes(season, data)
      .map((episode) => ({ ...episode, airedOn: dates.get(episode.episode) as string | null }))
      .filter(({ airedOn }) => (airedOn === null ? ended : airedOn <= today));
  });
}

/** Épisodes déjà diffusés d'une série, lus par [get] (chemin TMDB → réponse, ou null) ; null si TMDB ne les donne pas tous. */
export async function readAiredEpisodes(showId: number, get: (path: string) => Promise<unknown>): Promise<AiredEpisode[] | null> {
  const show = await get(`/tv/${showId}`) as { status?: string; seasons?: Array<{ season_number: number; episode_count?: number }> } | null;
  if (!Array.isArray(show?.seasons)) return null;
  const numbers = show.seasons.filter((season) => season.season_number > 0 && season.episode_count !== 0).map((season) => season.season_number);
  const seasons = await Promise.all(numbers.map((number) => get(`/tv/${showId}/season/${number}`)));
  if (seasons.some((season) => season === null)) return null;
  return airedEpisodes(seasons, show.status === 'Ended' || show.status === 'Canceled', new Date().toISOString());
}

/**
 * Remet d'accord une série et ses épisodes. Sa marque couvre les épisodes
 * diffusés jusqu'à sa date : ils deviennent vus ; un épisode plus récent la
 * retire. Sans marque, une série dont tout est vu la reçoit.
 */
export function settleSeries(read: ReadStorage, item: MarkedTitle, aired: AiredEpisode[], now: string): Record<string, string> {
  if (aired.length === 0) return {};
  const list = parseArray(read('watched_tv'));
  const mark = list.find((entry) => hasId(entry, item.id)) as { addedAt?: unknown } | undefined;
  if (!mark) {
    if (markEpisodes(read, item.id, aired).added > 0) return {};
    return markTitle(read, 'tv', item, now)?.after as Record<string, string>;
  }
  const day = typeof mark.addedAt === 'string' ? mark.addedAt.slice(0, 10) : null;
  const covered = aired.filter(({ airedOn }) => !airedOn || !day || airedOn <= day);
  const writes = { ...markEpisodes(read, item.id, covered).change?.after } as Record<string, string>;
  const current: ReadStorage = (key) => writes[key] ?? read(key);
  if (markEpisodes(current, item.id, aired).added > 0) {
    writes.watched_tv = JSON.stringify(list.filter((entry) => !hasId(entry, item.id)));
  }
  return writes;
}

/**
 * Série cochée : tous ses épisodes diffusés aussi. « Annuler » rend ceux qui
 * étaient vus avant. @returns null si la série est déjà marquée.
 */
export function markSeries(read: ReadStorage, item: MarkedTitle, aired: AiredEpisode[], now: string): StorageChange | null {
  const series = markTitle(read, 'tv', item, now);
  if (!series) return null;
  const key = episodesKey(item.id);
  const before = read(key);
  const episodes = markEpisodes(read, item.id, aired).change;
  return {
    after: { ...series.after, ...episodes?.after },
    undo: (current) => ({ ...series.undo(current), [key]: before }),
  };
}

// --- « À voir » : un titre a un seul état à la fois ------------------------------------

/** Un film, ou une série avec ses épisodes, quitte « À voir ». Rien à retirer : aucune écriture. */
export function leaveWatchlist(read: ReadStorage, type: 'movie' | 'tv', id: number): Record<string, string | null> {
  const writes: Record<string, string | null> = {};
  for (const key of type === 'movie' ? ['watchlist_movie'] : ['watchlist_tv', 'watchlist_tv_episodes']) {
    const list = parseArray(read(key));
    const kept = list.filter((entry) => Number(entryId(entry)) !== id);
    if (kept.length !== list.length) writes[key] = JSON.stringify(kept);
  }
  // Sans ces clés d'épisodes, la série reviendrait dans la liste.
  if (type === 'tv' && read(`watchlist_episodes_tv_${id}`) !== null) writes[`watchlist_episodes_tv_${id}`] = null;
  return writes;
}

/** Date de la lecture si au moins 5 % sont vus (`isStarted` du serveur), sinon null. */
function startedAt(raw: string | null): number | null {
  const { position, duration, timestamp } = parseRecord(raw) as { position?: unknown; duration?: unknown; timestamp?: string | number };
  if (typeof position !== 'number' || typeof duration !== 'number' || duration < 60 || position / duration < 0.05) return null;
  return new Date(timestamp ?? NaN).getTime() || Infinity;
}

const playedKeys = (keys: string[], type: 'movie' | 'tv', id: number): string[] =>
  (type === 'movie' ? [`progress_${id}`] : keys.filter((key) => key.startsWith(`progress_tv_${id}_s`)));

/**
 * « En cours » pour une fiche : ce qu'en dit le serveur, sinon la progression locale.
 * Un titre retiré d'« En cours » n'a plus d'état jusqu'à la prochaine lecture.
 */
export function isTitleInProgress(
  server: { status: string; retired: boolean } | null,
  keys: string[], read: ReadStorage, type: 'movie' | 'tv', id: number,
): boolean {
  if (server) return server.status === 'in_progress' && !server.retired;
  return playedKeys(keys, type, id).some((key) => startedAt(read(key)) !== null);
}

/**
 * Sans compte, personne d'autre ne range « À voir » : les titres commencés
 * depuis leur ajout, ou vus, en partent. Pour un compte, le serveur le fait
 * (`leftWatchlist`). Mêmes cas que les télés : tests/fixtures/quitte-a-voir.json.
 */
export function settleWatchlist(keys: string[], read: ReadStorage): Record<string, string | null> {
  const writes: Record<string, string | null> = {};
  for (const type of ['movie', 'tv'] as const) {
    const watched = parseArray(read(listKey(type)));
    for (const entry of parseArray(read(`watchlist_${type}`))) {
      const id = Number(entryId(entry));
      const addedAt = Date.parse((entry as { addedAt?: string } | null)?.addedAt ?? '') || 0;
      const played = playedKeys(keys, type, id);
      if (!watched.some((mark) => hasId(mark, id)) && !played.some((key) => (startedAt(read(key)) ?? 0) > addedAt)) continue;
      Object.assign(writes, leaveWatchlist((key) => writes[key] ?? read(key), type, id));
    }
  }
  return writes;
}

/** Écritures qui retirent d'« À voir » les titres que le serveur dit partis (réponse de `/api/sync`). */
export function leftWatchlistWrites(read: ReadStorage, answer: { leftWatchlist?: unknown } | null | undefined): Record<string, string | null> {
  const writes: Record<string, string | null> = {};
  for (const title of Array.isArray(answer?.leftWatchlist) ? answer.leftWatchlist : []) {
    if ((title?.mediaType !== 'movie' && title?.mediaType !== 'tv') || !isCount(title.tmdbId, 1)) continue;
    Object.assign(writes, leaveWatchlist((key) => writes[key] ?? read(key), title.mediaType, title.tmdbId));
  }
  return writes;
}

// --- Marques venues du serveur --------------------------------------------------------

/** Marque « Vu » posée ou retirée par le serveur (réponse de `/api/sync`) ; série sans épisode = série entière. */
export type ServerMark =
  | { mediaType: 'movie'; tmdbId: number; addedAt?: string }
  | { mediaType: 'tv'; tmdbId: number; season?: undefined; episode?: undefined; addedAt?: string }
  | { mediaType: 'tv'; tmdbId: number; season: number; episode: number };

const isCount = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min;

function isServerMark(value: unknown): value is ServerMark {
  if (typeof value !== 'object' || value === null) return false;
  const mark = value as Record<string, unknown>;
  if (!isCount(mark.tmdbId, 1)) return false;
  if (mark.mediaType === 'movie') return true;
  if (mark.mediaType !== 'tv') return false;
  return (mark.season === undefined && mark.episode === undefined) || (isCount(mark.season, 0) && isCount(mark.episode, 1));
}

/**
 * Écritures qui appliquent au stockage les marques posées (`marked`) puis
 * retirées (`unmarked`) par le serveur. Titre et affiche sont complétés à
 * l'affichage ; une marque déjà présente n'est pas réécrite.
 */
export function serverMarkWrites(read: ReadStorage, answer: { marked?: unknown; unmarked?: unknown } | null | undefined): Record<string, string> {
  const writes: Record<string, string> = {};
  const current: ReadStorage = (key) => writes[key] ?? read(key);
  const valid = (list: unknown) => (Array.isArray(list) ? list.filter(isServerMark) : []);
  for (const mark of valid(answer?.marked)) {
    const change = mark.mediaType === 'tv' && mark.season !== undefined
      ? markEpisodes(current, mark.tmdbId, [mark]).change
      : markTitle(current, mark.mediaType, { id: mark.tmdbId, title: '', posterPath: null }, mark.addedAt ?? new Date().toISOString());
    if (change) Object.assign(writes, change.after);
  }
  for (const mark of valid(answer?.unmarked)) {
    if (mark.mediaType === 'tv' && mark.season !== undefined) {
      Object.assign(writes, unmarkEpisode(current, mark.tmdbId, mark));
      continue;
    }
    // La série seule : le serveur donne aussi les épisodes à retirer, s'il y en a.
    const key = listKey(mark.mediaType);
    const list = parseArray(current(key));
    const kept = list.filter((entry) => !hasId(entry, mark.tmdbId));
    if (kept.length !== list.length) writes[key] = JSON.stringify(kept);
  }
  return writes;
}

/**
 * Écritures qui remplacent les listes « Vu » et « À voir » d'ici par celles du
 * profil sur le serveur (titres avancés sur un autre appareil). Une liste absente
 * de la réponse ne vide rien : réponse douteuse, comme au chargement du profil.
 */
export function serverStorageWrites(keys: string[], read: ReadStorage, data: unknown): Record<string, string | null> {
  const writes: Record<string, string | null> = {};
  for (const prefix of ['watched_', 'watchlist_']) {
    const server = Object.fromEntries(Object.entries((data ?? {}) as Record<string, unknown>)
      .filter((entry): entry is [string, string] => entry[0].startsWith(prefix) && typeof entry[1] === 'string'));
    if (Object.keys(server).length === 0) continue;
    for (const key of new Set([...keys.filter((name) => name.startsWith(prefix)), ...Object.keys(server)])) {
      const value = server[key] ?? null;
      if (value !== read(key)) writes[key] = value;
    }
  }
  return writes;
}

/** Vrai si l'historique du serveur et le stockage d'ici ne donnent pas les mêmes « Vu » pour ce titre. */
export function marksDiffer(read: ReadStorage, server: {
  mediaType: 'movie' | 'tv'; tmdbId: number; markedWatched: boolean; animeMode: boolean;
  episodes: Array<EpisodeRef & { marked: boolean }>;
}): boolean {
  // Épisodes numérotés autrement (anime-sama).
  if (server.animeMode) return false;
  const marked = parseArray(read(listKey(server.mediaType))).some((entry) => hasId(entry, server.tmdbId));
  if (marked !== server.markedWatched) return true;
  return markEpisodes(read, server.tmdbId, server.episodes.filter((episode) => episode.marked)).added > 0;
}

/** Épisodes d'une saison TMDB (`/tv/{id}/season/{n}`), triés, sans doublon. */
export function seasonEpisodes(season: number, data: unknown): EpisodeRef[] {
  const episodes = typeof data === 'object' && data !== null ? (data as { episodes?: unknown }).episodes : null;
  if (!Array.isArray(episodes)) return [];
  const numbers = new Set<number>();
  for (const entry of episodes) {
    const number = typeof entry === 'object' && entry !== null ? (entry as { episode_number?: unknown }).episode_number : null;
    if (typeof number === 'number' && Number.isInteger(number) && number >= 1) numbers.add(number);
  }
  return [...numbers].sort((a, b) => a - b).map((episode) => ({ season, episode }));
}

// --- « Supprimer de l'historique » ---------------------------------------------------

function entryId(entry: unknown): unknown {
  if (typeof entry === 'number' || typeof entry === 'string') return entry;
  return typeof entry === 'object' && entry !== null ? (entry as { id?: unknown }).id : undefined;
}

/**
 * Clés locales à effacer après une suppression acceptée par le serveur
 * (mêmes clés que celles qu'il retire du fichier du profil, sinon le
 * navigateur les renverrait) : film → `progress_<id>` ; série → toutes les
 * `progress_tv_<id>_s*_e*`, `watched_episodes_tv_<id>` et ses entrées de
 * l'ancien `watched_tv_episodes` ; les deux → l'entrée de `continueWatching`
 * et de `watched_movie` / `watched_tv`. Seules les clés qui changent sont
 * rendues ; une valeur abîmée n'est pas réécrite.
 * @param keys toutes les clés du stockage (pour trouver les épisodes).
 */
export function titleCleanup(keys: string[], read: ReadStorage, type: 'movie' | 'tv', id: number): Record<string, string | null> {
  const writes: Record<string, string | null> = {};
  if (type === 'movie') {
    if (keys.includes(`progress_${id}`)) writes[`progress_${id}`] = null;
  } else {
    const pattern = new RegExp(`^progress_tv_${id}_s\\d+_e\\d+$`);
    for (const key of keys) if (pattern.test(key)) writes[key] = null;
    Object.assign(writes, episodeCleanup(read, id));
  }

  const list = parseArray(read(listKey(type)));
  const keptList = list.filter((entry) => !hasId(entry, id));
  if (keptList.length !== list.length) writes[listKey(type)] = JSON.stringify(keptList);

  const raw = read('continueWatching');
  if (raw) {
    const record = parseRecord(raw);
    const field = type === 'movie' ? 'movies' : 'tv';
    const entries = record[field];
    if (Array.isArray(entries)) {
      // Number() : les anciennes données ont parfois l'identifiant en chaîne (« 550 »).
      const kept = entries.filter((entry) => Number(entryId(entry)) !== id);
      if (kept.length !== entries.length) writes.continueWatching = JSON.stringify({ ...record, [field]: kept });
    }
  }
  return writes;
}

/** Écrit des valeurs (null = retirer la clé) : `after` pour marquer, `undo(read)` pour annuler. */
export function applyValues(
  storage: { setItem: (key: string, value: string) => void; removeItem: (key: string) => void },
  values: Record<string, string | null>,
): void {
  for (const [key, value] of Object.entries(values)) {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  }
}

// --- Actions d'une ligne -----------------------------------------------------------

export type MarkAction = 'markMovie' | 'markEpisode' | 'markSeason' | 'markSeries' | 'unmark';

interface ActionTarget {
  mediaType: 'movie' | 'tv';
  season: number | null;
  episode: number | null;
  animeMode: boolean;
  markedWatched: boolean;
}

const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/**
 * Actions du menu d'une ligne. Titre marqué → « Retirer de « Vu » ». Film →
 * « Marquer comme vu ». Série → épisode (s'il est connu), saison (sauf en
 * mode animé : la numérotation anime-sama ne suit pas les saisons TMDB),
 * série entière.
 */
export function rowActions(item: ActionTarget): MarkAction[] {
  if (item.markedWatched) return ['unmark'];
  if (item.mediaType === 'movie') return ['markMovie'];
  const seasonKnown = isInteger(item.season) && item.season >= 0;
  const episodeKnown = seasonKnown && isInteger(item.episode) && item.episode >= 1;
  const actions: MarkAction[] = [];
  if (episodeKnown) actions.push('markEpisode');
  if (seasonKnown && !item.animeMode) actions.push('markSeason');
  actions.push('markSeries');
  return actions;
}

// --- Mise à jour optimiste ---------------------------------------------------------

interface ListItemShape {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  markedWatched?: boolean;
  episodesWatched?: number | null;
  episodesTotal?: number | null;
}

interface ListShape<T extends ListItemShape> {
  items: T[];
  total: number;
  counts: { inProgress: number; finished: number; notStarted: number };
  stats: { moviesFinished: number; episodesFinished: number };
}

export type ListStatus = 'in_progress' | 'finished' | 'not_started';
export type MarkEffect = { finished: true } | { episodesAdded: number } | { removed: true };

const COUNT_FIELD: Record<ListStatus, 'inProgress' | 'finished' | 'notStarted'> = {
  in_progress: 'inProgress',
  finished: 'finished',
  not_started: 'notStarted',
};

/**
 * Applique tout de suite l'effet d'une marque à la page affichée, en
 * attendant la relecture du serveur. Titre terminé : il quitte « En cours »
 * (compteurs mis à jour) ; déjà dans « Vu », il reste, marqué. Épisodes : leur nombre augmente, borné au total connu.
 */
export function optimisticUpdate<T extends ListItemShape, L extends ListShape<T>>(
  data: L,
  status: ListStatus,
  target: { mediaType: 'movie' | 'tv'; tmdbId: number },
  effect: MarkEffect,
): L {
  const same = (item: T) => item.mediaType === target.mediaType && item.tmdbId === target.tmdbId;
  const index = data.items.findIndex(same);
  if (index < 0) return data;
  const item = data.items[index];

  // Supprimé de l'historique : la ligne part, seul son statut perd un titre.
  if ('removed' in effect) {
    const field = COUNT_FIELD[status];
    return {
      ...data,
      items: data.items.filter((entry) => !same(entry)),
      total: Math.max(0, data.total - 1),
      counts: { ...data.counts, [field]: Math.max(0, data.counts[field] - 1) },
    };
  }

  if ('finished' in effect) {
    if (status === 'finished') {
      return { ...data, items: data.items.map((entry) => (same(entry) ? { ...entry, markedWatched: true } : entry)) };
    }
    const field = COUNT_FIELD[status];
    return {
      ...data,
      items: data.items.filter((entry) => !same(entry)),
      total: Math.max(0, data.total - 1),
      counts: { ...data.counts, [field]: Math.max(0, data.counts[field] - 1), finished: data.counts.finished + 1 },
      stats: { ...data.stats, moviesFinished: data.stats.moviesFinished + (item.mediaType === 'movie' ? 1 : 0) },
    };
  }

  const total = typeof item.episodesTotal === 'number' && item.episodesTotal > 0 ? item.episodesTotal : Infinity;
  const previous = typeof item.episodesWatched === 'number' ? item.episodesWatched : 0;
  const watched = Math.max(previous, Math.min(total, previous + effect.episodesAdded));
  return {
    ...data,
    items: data.items.map((entry) => (same(entry) ? { ...entry, episodesWatched: watched } : entry)),
    // Même hausse que la ligne : pas de dérive quand elle est bornée au total.
    stats: { ...data.stats, episodesFinished: data.stats.episodesFinished + (watched - previous) },
  };
}

/**
 * « Annuler » : défait tout de suite l'effet d'optimisticUpdate sur la page
 * affichée. `original` est la ligne telle qu'elle était avant l'action et
 * `index` sa place. Ligne déjà revenue (relecture entre-temps) : rien ne change.
 */
export function revertOptimistic<T extends ListItemShape, L extends ListShape<T>>(
  data: L,
  status: ListStatus,
  original: T,
  index: number,
  effect: MarkEffect,
): L {
  const same = (item: T) => item.mediaType === original.mediaType && item.tmdbId === original.tmdbId;
  const current = data.items.find(same);

  if ('finished' in effect) {
    if (status === 'finished') {
      if (!current) return data;
      return { ...data, items: data.items.map((entry) => (same(entry) ? { ...entry, markedWatched: original.markedWatched ?? false } : entry)) };
    }
    if (current) return data;
    const field = COUNT_FIELD[status];
    const items = [...data.items];
    items.splice(Math.min(index, items.length), 0, original);
    return {
      ...data,
      items,
      total: data.total + 1,
      counts: { ...data.counts, [field]: data.counts[field] + 1, finished: Math.max(0, data.counts.finished - 1) },
      stats: { ...data.stats, moviesFinished: Math.max(0, data.stats.moviesFinished - (original.mediaType === 'movie' ? 1 : 0)) },
    };
  }

  if (!current) return data;
  const before = typeof original.episodesWatched === 'number' ? original.episodesWatched : 0;
  const now = typeof current.episodesWatched === 'number' ? current.episodesWatched : 0;
  return {
    ...data,
    items: data.items.map((entry) => (same(entry) ? { ...entry, episodesWatched: original.episodesWatched ?? null } : entry)),
    stats: { ...data.stats, episodesFinished: Math.max(0, data.stats.episodesFinished - Math.max(0, now - before)) },
  };
}
