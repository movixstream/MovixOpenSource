/**
 * Sync routes.
 * Extracted from server.js -- user data sync endpoints and graceful shutdown logic.
 * Mount point: app.use('/api', router)
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const path = require('path');
const crypto = require('crypto');
const fsp = require('fs').promises;
const writeFileAtomic = require('write-file-atomic');
const { v4: uuidv4 } = require('uuid');

const router = express.Router();

const { getAuthIfValid } = require('../middleware/auth');
const { createSyncBodyParsers, rejectOversizedSync, getParsedBodyBytes } = require('../middleware/bodyParsing');
const { jsonParseErrorHandler } = require('../middleware/security');
const { getPool, withMysqlAdvisoryLock } = require('../mysqlPool');
const { safeWriteFile, safeWriteJsonFile } = require('../utils/safeFile');
const { readAccountData } = require('../utils/accountDataCache');
const { logSyncErrorToDiscord } = require('../utils/discord');
const { createRedisRateLimitStore } = require('../utils/redisRateLimitStore');
const {
  applyMarkOps,
  ensureImported,
  marksOfProfile,
  mirrorSyncOps,
  pruneProgressKeys,
  touchesMarks,
} = require('../utils/historyImport');
const {
  addMarksToProfile,
  advancedTitles,
  isHistoryRowFresh,
  isProgressHeartbeat,
  leaveWatchlist,
  markFinishedProgress,
  parseMarksKey,
  parseProgressKey,
  reconcileSeries,
  removeTitleFromProfile,
  settleSeriesMarks,
  unmarkSeries,
  watchlistOf,
} = require('../utils/historyRules');
const { createHistoryStore } = require('../utils/historyStore');
const { createDefaultMediaStore } = require('../utils/mediaStore');
const {
  ALLOWED_SYNC_USER_TYPES,
  SYNC_LIMITS,
  SyncPolicyError,
  assertUserDataSize,
  ensureSafeProfileId,
  ensureSafeUserId,
  ensureValidUserType,
  getOwnedProfile,
  getProfileFilePath,
  getUserDataFilePath,
  getUtf8ByteLength,
  sanitizeLegacySyncData,
  sanitizeProfileData,
  validateAndNormalizeOps
} = require('../utils/syncPolicy');
const { EPISODE_ALERTS_KEY, moveOldTitleAlerts } = require('../utils/profileAlerts');

// === Data directories ===
const USER_DATA_DIR = path.join(__dirname, '..', 'data');
const GUESTS_DIR = path.join(USER_DATA_DIR, 'guests');
const USERS_DIR = path.join(USER_DATA_DIR, 'users');

// Ensure directories exist
(async () => {
  for (const dir of [USER_DATA_DIR, GUESTS_DIR, USERS_DIR]) {
    try {
      await fsp.access(dir);
    } catch {
      await fsp.mkdir(dir, { recursive: true });
    }
  }
})();

const syncRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  store: createRedisRateLimitStore({ prefix: 'rate-limit:sync:post:' }),
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Trop de synchronisations en peu de temps. Reessaie dans une minute.'
  },
  keyGenerator: (req) => req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || ipKeyGenerator(req.ip),
  validate: { xForwardedForHeader: false, ip: false }
});

const statsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  store: createRedisRateLimitStore({ prefix: 'rate-limit:sync:stats:' }),
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Trop de requetes de statistiques. Reessaie dans une minute.'
  },
  keyGenerator: (req) => req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || ipKeyGenerator(req.ip),
  validate: { xForwardedForHeader: false, ip: false }
});

// === Graceful Shutdown ===
let isShuttingDown = false;
let activeOperations = 0;

function startOperation() {
  if (isShuttingDown) throw new Error('Server is shutting down');
  activeOperations++;
}

function endOperation() {
  if (activeOperations > 0) {
    activeOperations--;
  }

  if (isShuttingDown && activeOperations === 0) {
    console.log('All operations completed, server can shutdown safely');
    process.exit(0);
  }
}

function waitForOperations() {
  return new Promise((resolve) => {
    if (activeOperations === 0) {
      resolve();
      return;
    }

    const checkInterval = setInterval(() => {
      if (activeOperations === 0) {
        clearInterval(checkInterval);
        resolve();
      }
    }, 100);
  });
}

// Graceful shutdown est gere par server.js (cluster worker).
process.on('message', (msg) => {
  if (msg === 'shutdown') {
    isShuttingDown = true;
  }
});

function normalizeStoredProfiles(data) {
  if (data.profiles && Array.isArray(data.profiles)) {
    data.profiles.forEach((profile) => {
      if (profile.avatar && !profile.avatar.startsWith('/avatars/') && profile.avatar !== '') {
        profile.avatar = '/avatars/disney/disney_avatar_1.png';
      }
    });
  }

  return data;
}

function safeParseStoredValue(rawValue, fallback) {
  if (typeof rawValue !== 'string') return fallback;
  try {
    return JSON.parse(rawValue);
  } catch {
    return fallback;
  }
}

function getArrayItemIdentity(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }

  if (typeof item.shareCode === 'string' && item.shareCode) {
    return `shareCode:${item.shareCode}`;
  }

  if (typeof item.key === 'string' && item.key) {
    return `key:${item.key}`;
  }

  const parts = [];

  if ((typeof item.type === 'string' || typeof item.type === 'number') && item.type !== '') {
    parts.push(`type:${String(item.type)}`);
  }

  if ((typeof item.id === 'string' || typeof item.id === 'number') && item.id !== '') {
    parts.push(`id:${String(item.id)}`);
  }

  if (item.episodeInfo && typeof item.episodeInfo === 'object') {
    const { season, episode } = item.episodeInfo;
    if (typeof season === 'number' || typeof season === 'string') {
      parts.push(`season:${String(season)}`);
    }
    if (typeof episode === 'number' || typeof episode === 'string') {
      parts.push(`episode:${String(episode)}`);
    }
  }

  return parts.length ? parts.join('|') : null;
}

function buildSyncLockName(userType, userId, profileId) {
  const digest = crypto
    .createHash('sha1')
    .update(`${userType}:${userId}:${profileId}`)
    .digest('hex');
  return `mainapi:sync:${digest}`;
}

async function withProfileSyncLock(userType, userId, profileId, task) {
  const pool = getPool();
  if (!pool) {
    throw new Error('MySQL pool not ready for sync lock');
  }

  return withMysqlAdvisoryLock(
    pool,
    buildSyncLockName(userType, userId, profileId),
    task,
    { timeoutSeconds: 30 }
  );
}

// === Historique (tables watch_progress / watch_history) ===
// La synchro recopie `progress_*` et `continueWatching` dans les tables « au
// mieux » : rien de ce bloc ne doit faire échouer ni ralentir la réponse.
let historyStore = null;

function getHistoryStore() {
  if (!historyStore) {
    const pool = getPool();
    historyStore = createHistoryStore({ pool, mediaStore: createDefaultMediaStore(pool) });
  }
  return historyStore;
}

// Construit le vrai magasin (et charge le cache TMDB) seulement au premier usage.
const lazyHistoryStore = {
  recordProgress: (...args) => getHistoryStore().recordProgress(...args),
  touch: (...args) => getHistoryStore().touch(...args),
  hide: (...args) => getHistoryStore().hide(...args),
  hideAll: (...args) => getHistoryStore().hideAll(...args),
  addMarks: (...args) => getHistoryStore().addMarks(...args),
  removeMarks: (...args) => getHistoryStore().removeMarks(...args),
  replaceMarks: (...args) => getHistoryStore().replaceMarks(...args),
};

// Profils dont les marques ont été recalées sur le fichier dans ce worker
// (au plus 10 000, le plus ancien sort en premier ; un accès le rafraîchit).
const MAX_VERIFIED_MARK_OWNERS = 10000;
const verifiedMarkOwners = new Set();

function markOwnerKey(owner) {
  return `${owner.userType}:${owner.userId}:${owner.profileId}`;
}

function rememberVerifiedMarks(key) {
  verifiedMarkOwners.delete(key);
  if (verifiedMarkOwners.size >= MAX_VERIFIED_MARK_OWNERS) {
    verifiedMarkOwners.delete(verifiedMarkOwners.values().next().value);
  }
  verifiedMarkOwners.add(key);
}

/**
 * Change des marques « Vu » dans le fichier du profil. À appeler sous le
 * verrou de synchro, puis recopier en base. `prune` : profil déjà importé, les
 * plus vieilles progress_* peuvent laisser la place.
 * @param {(data: object) => { previous: Map<string, string|undefined> }} change
 *   modifie les données en place et rend les clés touchées
 * @returns {Promise<{ before: object, after: object, change: object } | null>}
 *   null si les marques dépasseraient les limites du profil (rien n'est écrit)
 */
async function changeProfileMarks(owner, change, { prune = false } = {}) {
  const before = await readProfileImportData(owner.userType, owner.userId, owner.profileId);
  const after = { ...before };
  const result = change(after);
  const { previous } = result;
  if (previous.size === 0) return { before, after, change: result };
  if (prune) pruneProgressKeys(after, SYNC_LIMITS.maxKeysPerProfile);
  if (!fitsProfileLimits(after, previous.keys())) {
    console.warn(`[HISTORY] « Vu » non posé (limites du profil) pour ${markOwnerKey(owner)}`);
    return null;
  }
  if (!(await writeLockedProfileSnapshot(owner.userType, owner.userId, owner.profileId, sanitizeProfileData(after)))) {
    throw new Error('Écriture du profil impossible');
  }
  return { before, after, change: result };
}

/**
 * Convertit une seule fois les anciens titres finis du profil en « Vu ».
 * @returns {Promise<boolean>} faux si le profil n'a pas la place
 */
async function convertFinishedTitles(owner) {
  const store = getHistoryStore();
  if (await store.isFinishedConverted(owner)) return true;
  // Lu hors du verrou : ce calcul peut attendre TMDB.
  const marks = await store.listFinishedWithoutMark(owner);
  return withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
    // Un autre worker a pu convertir entre-temps, et un « Vu » être retiré depuis.
    if (await store.isFinishedConverted(owner)) return true;
    if (!(await changeProfileMarks(owner, (data) => addMarksToProfile(data, marks), { prune: true }))) return false;
    await store.setFinishedConverted(owner);
    return true;
  });
}

/**
 * Lecteur web : le temps passé vient d'atteindre 5 % de la durée, le titre
 * quitte « À voir » ; 95 %, il est aussi « Vu » (même règle qu'une position
 * exacte dans POST /sync).
 * @param {object} viewing - voir `normalizeViewing` (wrappedTrackInput.js)
 * @param {number} addedSeconds - temps que cet envoi vient d'ajouter
 */
async function markFinishedViewing(owner, viewing, addedSeconds) {
  const step = await getHistoryStore().viewingStep(owner, viewing, addedSeconds);
  if (!step) return;
  const isMovie = viewing.contentType === 'movie';
  const mark = {
    mediaType: isMovie ? 'movie' : 'tv',
    tmdbId: Number(viewing.contentId),
    season: isMovie ? 0 : viewing.seasonNumber,
    episode: isMovie ? 0 : viewing.episodeNumber,
    markedAt: new Date(),
  };
  await withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
    const data = await readProfileImportData(owner.userType, owner.userId, owner.profileId);
    if (data.settings_disable_history === 'true') return;
    const written = await changeProfileMarks(owner, (profile) => {
      const { previous } = step === 'finished' ? addMarksToProfile(profile, [mark]) : { previous: new Map() };
      return { previous: new Map([...previous, ...leaveWatchlist(profile, [mark]).previous]) };
    });
    if (written) await applyProfileMarkChanges(owner, written.before, written.after);
  });
  if (!isMovie && step === 'finished') await reconcileProfileSeries(owner, [mark.tmdbId]);
}

/**
 * Met d'accord « série vue » et épisodes diffusés (voir `reconcileSeries`).
 * TMDB est lu hors du verrou de synchro.
 * @returns {Promise<{ marked: object[], unmarked: object[] }>}
 */
async function reconcileProfileSeries(owner, tmdbIds) {
  const aired = await getHistoryStore().airedEpisodes(owner, tmdbIds);
  if (aired.size === 0) return { marked: [], unmarked: [] };
  return withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
    const written = await changeProfileMarks(owner, (data) => reconcileSeries(data, aired, new Date()));
    if (!written) return { marked: [], unmarked: [] };
    await applyProfileMarkChanges(owner, written.before, written.after);
    return written.change;
  });
}

// Réponse de POST /sync : au-delà, la vérification finit en tâche de fond et
// le client reçoit le résultat à sa prochaine lecture du profil.
const SERIES_CHECK_WAIT_MS = 3000;

async function reconcileSeriesForResponse(owner, tmdbIds) {
  const nothing = { marked: [], unmarked: [] };
  if (tmdbIds.length === 0) return nothing;
  let timer;
  const expired = new Promise((resolve) => { timer = setTimeout(() => resolve(nothing), SERIES_CHECK_WAIT_MS); });
  const work = reconcileProfileSeries(owner, tmdbIds).catch((error) => {
    console.warn('[HISTORY] Séries non vérifiées:', error && error.message ? error.message : error);
    return nothing;
  });
  const result = await Promise.race([work, expired]);
  clearTimeout(timer);
  return result;
}

/**
 * Un seul état à la fois : sort d'« À voir » tout titre « En cours » ou « Vu ».
 * Sert au premier passage des anciens profils (leurs listes sont d'abord
 * gardées, voir `scripts/restoreWatchlists.js`), puis rattrape ce qu'un envoi
 * ne voit pas (API OAuth, ancien client). Historique désactivé : seuls les
 * titres « Vu » sortent.
 */
async function settleProfileWatchlist(owner) {
  const store = getHistoryStore();
  const advanced = await store.listAdvanced(owner);
  await withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
    const data = await readProfileImportData(owner.userType, owner.userId, owner.profileId);
    const titles = data.settings_disable_history === 'true' ? advanced.filter(({ status }) => status === 'finished') : advanced;
    if (leaveWatchlist({ ...data }, titles).left.length === 0) return;
    await store.saveWatchlistOnce(owner, watchlistOf(data));
    await changeProfileMarks(owner, (profile) => leaveWatchlist(profile, titles));
  });
}

// Un nouvel épisode peut sortir à tout moment : les séries marquées et les
// listes « À voir » du profil sont revues au plus une fois par heure et par
// worker, à la lecture du profil ou de l'historique, sans la faire attendre.
const PROFILE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const profileCheckedAt = new Map();

function startProfileCheck(owner) {
  const key = markOwnerKey(owner);
  if (Date.now() - (profileCheckedAt.get(key) ?? 0) < PROFILE_CHECK_INTERVAL_MS) return;
  if (profileCheckedAt.size >= MAX_VERIFIED_MARK_OWNERS) profileCheckedAt.clear();
  profileCheckedAt.set(key, Date.now());
  (async () => {
    const { marks } = marksOfProfile(await readProfileImportData(owner.userType, owner.userId, owner.profileId));
    const tmdbIds = [...new Set(marks.filter((mark) => mark.mediaType === 'tv').map((mark) => mark.tmdbId))];
    if (tmdbIds.length > 0) await reconcileProfileSeries(owner, tmdbIds);
    await settleProfileWatchlist(owner);
  })().catch((error) => console.warn('[HISTORY] Profil non vérifié:', error && error.message ? error.message : error));
}

/**
 * Recale les marques « Déjà vu » du profil sur son fichier, relu SOUS le
 * verrou de synchro : aucun POST ne peut écrire de marque pendant ce temps,
 * donc un retrait fait avant ou après n'est jamais défait. Clé de marques
 * illisible : ajouts seulement. Convertit d'abord, une seule fois, les anciens
 * titres finis en « Vu ». Ne lève jamais.
 * @returns {Promise<boolean>} vrai si conversion et recalage ont réussi
 *   (profil retenu comme vérifié dans ce worker)
 */
async function resyncProfileMarks(owner) {
  try {
    const converted = await convertFinishedTitles(owner);
    await withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
      const { marks, complete } = marksOfProfile(await readProfileImportData(owner.userType, owner.userId, owner.profileId));
      if (complete) await lazyHistoryStore.replaceMarks(owner, marks);
      else if (marks.length > 0) await lazyHistoryStore.addMarks(owner, marks);
    });
    // shortcut: profil sans place pour la conversion → retentée à chaque lecture
    // de l'historique ; à espacer si des profils atteignent vraiment la limite.
    if (converted) rememberVerifiedMarks(markOwnerKey(owner));
    return converted;
  } catch (error) {
    console.warn('[HISTORY] Marques « Déjà vu » du profil non recalées:', error && error.message ? error.message : error);
    return false;
  }
}

/**
 * Marques du profil fiables pour l'onglet « Historique » : recalées une fois
 * par profil et par worker (après un import, un redémarrage, ou un profil
 * importé avant les marques), et de nouveau tant que le recalage échoue.
 * @returns {Promise<boolean>} faux si le recalage vient d'échouer
 */
async function ensureProfileMarks(owner) {
  const key = markOwnerKey(owner);
  const verified = verifiedMarkOwners.has(key);
  if (verified) rememberVerifiedMarks(key);
  else if (!(await resyncProfileMarks(owner))) return false;
  startProfileCheck(owner);
  return true;
}

/**
 * « Supprimer de l'historique » : sous le verrou de synchro du profil,
 * 1. retire le titre du fichier du profil (lu complet) et l'écrit s'il a
 *    changé ; au-delà de 600 clés, même règle que POST /sync (élagage des
 *    plus vieilles progress_* seulement après un import réussi, sinon 413) ;
 * 2. attend (au plus 10 s) les travaux d'historique encore en cours pour ce
 *    profil (miroir et import lancés sans attente par un POST précédent) :
 *    sinon ils pourraient réécrire les lignes du titre après le DELETE ;
 * 3. efface le titre en base (historique, progression, marques, temps du
 *    lecteur web : `deleteTitle`) ; si l'attente a expiré, attend encore une
 *    fois puis efface de nouveau.
 * Le fichier est nettoyé sous le verrou : les POST suivants, l'import et le
 * recalage des marques relisent un fichier sans le titre. Une erreur
 * d'écriture ou SQL est propagée (500) ; un nouvel essai est sans risque :
 * fichier déjà propre → pas de réécriture, puis la base est effacée.
 */
async function deleteTitleFromProfile(owner, mediaType, tmdbId) {
  return withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
    const snapshot = await readProfileSnapshot(owner.userType, owner.userId, owner.profileId);
    const data = snapshot.original ? { ...snapshot.original } : { ...snapshot.data };
    if (removeTitleFromProfile(data, mediaType, tmdbId)) {
      if (Object.keys(data).length > SYNC_LIMITS.maxKeysPerProfile) {
        const importStatus = await runHistoryImport(owner, { ...data });
        if (importStatus === 'imported' || importStatus === 'already') {
          pruneProgressKeys(data, SYNC_LIMITS.maxKeysPerProfile);
        }
      }
      // Toujours au-delà de la limite : 413 (SyncPolicyError), comme un POST.
      const nextSnapshot = sanitizeProfileData(data);
      if (!(await writeLockedProfileSnapshot(owner.userType, owner.userId, owner.profileId, nextSnapshot))) {
        throw new Error('Écriture du profil impossible');
      }
    }
    const { done } = await waitHistoryWork(owner);
    await getHistoryStore().deleteTitle(owner, mediaType, tmdbId);
    // Attente expirée : un travail pouvait encore écrire ; on le laisse
    // finir (au plus 10 s de plus) et on efface de nouveau.
    if (!done) {
      await waitHistoryWork(owner);
      await getHistoryStore().deleteTitle(owner, mediaType, tmdbId);
    }
  });
}

// Données encore acceptées avec ces clés : ni 413, ni valeur retirée parce
// que trop longue.
function fitsProfileLimits(data, keys) {
  try {
    const { data: kept } = sanitizeProfileData(data);
    return [...keys].every((key) => kept[key] === data[key]);
  } catch (error) {
    if (error instanceof SyncPolicyError) return false;
    throw error;
  }
}

/**
 * Séries finies revenues dans « Reprendre » (id → jour de diffusion, voir
 * `unmarkSeries`) : leur « Vu » de série entière est retiré du fichier sous
 * le verrou, puis de `watch_marks` par le même chemin que les marques d'un
 * POST. Déjà retiré → rien d'écrit. Une erreur d'écriture ou un 413
 * (SyncPolicyError) est propagé.
 */
async function unmarkProfileSeries(owner, airedOn) {
  return withProfileSyncLock(owner.userType, owner.userId, owner.profileId, async () => {
    const snapshot = await readProfileSnapshot(owner.userType, owner.userId, owner.profileId);
    const previous = snapshot.original || snapshot.data;
    const data = { ...previous };
    if (!unmarkSeries(data, airedOn)) return;
    if (!(await writeLockedProfileSnapshot(owner.userType, owner.userId, owner.profileId, sanitizeProfileData(data)))) {
      throw new Error('Écriture du profil impossible');
    }
    await applyProfileMarkChanges(owner, previous, data);
  });
}

/**
 * Marques modifiées hors de `/api/sync` (routes OAuth, sous le verrou déjà
 * tenu par l'appelant) : même écriture que pour un POST, seulement pour les
 * clés `watched_*` qui ont changé. Ne lève jamais.
 */
async function applyProfileMarkChanges(owner, previousData, nextData) {
  try {
    const before = previousData || {};
    const after = nextData || {};
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => parseMarksKey(key) && before[key] !== after[key]);
    if (keys.length === 0) return;
    await applyMarkOps(lazyHistoryStore, owner, keys.map((key) => ({ op: 'set', key })), after,
      new Map(keys.map((key) => [key, before[key]])));
  } catch (error) {
    console.warn('[HISTORY] Marques « Déjà vu » OAuth non recopiées:', error && error.message ? error.message : error);
  }
}

// Import des anciennes données du profil. Verrou distinct de celui de la
// synchro : pas d'interblocage. Ne lève jamais ; renvoie le statut de
// `ensureImported` ('failed' sur une erreur inattendue).
async function runHistoryImport(owner, profileData) {
  try {
    const status = await ensureImported(getPool(), lazyHistoryStore, owner, async () => profileData, {
      withLock: withMysqlAdvisoryLock,
      afterImport: resyncProfileMarks,
    });
    if (status === 'failed') console.warn('[HISTORY] Import du profil en échec, synchro poursuivie');
    return status;
  } catch (error) {
    console.warn('[HISTORY] Import du profil impossible, synchro poursuivie:', error && error.message ? error.message : error);
    return 'failed';
  }
}

// Lecture du profil : mêmes vérifications que la lecture de l'historique, sans
// la faire attendre ; un appareil qui n'ouvre jamais l'historique a ainsi un
// profil rangé à sa lecture suivante.
function startProfileCare(owner) {
  trackHistoryWork(owner, (async () => {
    const status = await ensureImported(getPool(), lazyHistoryStore, owner, readProfileImportData, {
      withLock: withMysqlAdvisoryLock,
      afterImport: resyncProfileMarks,
    });
    if (status === 'imported' || status === 'already') await ensureProfileMarks(owner);
  })().catch((error) => console.warn('[HISTORY] Profil non vérifié:', error && error.message ? error.message : error)));
}

// Profil supprimé : efface sa progression et son historique. Au mieux : ne
// lève jamais, une erreur est seulement loguée et la suppression continue.
async function deleteProfileHistory(userType, userId, profileId) {
  try {
    if (!getPool()) throw new Error('pool MySQL indisponible');
    await getHistoryStore().deleteProfile({ userType, userId, profileId });
  } catch (error) {
    console.error(`[HISTORY] Historique du profil ${profileId} non effacé:`, error && error.message ? error.message : error);
  }
}

// Travaux d'historique lancés sans attente par POST /sync (miroir, import),
// par profil : la suppression d'un titre les attend pour qu'ils ne
// réécrivent pas ses lignes après coup. Au plus 10 000 profils suivis ; une
// entrée part dès que ses travaux sont finis.
const MAX_PENDING_HISTORY_OWNERS = 10000;
const PENDING_HISTORY_WAIT_MS = 10 * 1000;
const pendingHistoryWork = new Map();

function trackHistoryWork(owner, promise) {
  const key = markOwnerKey(owner);
  const previous = pendingHistoryWork.get(key);
  const settled = promise.then(() => {}, () => {});
  const chained = previous ? Promise.all([previous, settled]).then(() => {}) : settled;
  if (!previous && pendingHistoryWork.size >= MAX_PENDING_HISTORY_OWNERS) {
    pendingHistoryWork.delete(pendingHistoryWork.keys().next().value);
  }
  pendingHistoryWork.set(key, chained);
  chained.then(() => {
    if (pendingHistoryWork.get(key) === chained) pendingHistoryWork.delete(key);
  });
}

/**
 * Attend (au plus 10 s) les travaux d'historique en cours du profil.
 * @returns {Promise<{ pending: boolean, done: boolean }>} `pending` : il y en
 *   avait ; `done` : ils sont tous finis (faux si l'attente a expiré)
 */
async function waitHistoryWork(owner) {
  const work = pendingHistoryWork.get(markOwnerKey(owner));
  if (!work) return { pending: false, done: true };
  let timer;
  const expired = new Promise((resolve) => { timer = setTimeout(() => resolve(false), PENDING_HISTORY_WAIT_MS); });
  const done = await Promise.race([work.then(() => true), expired]);
  clearTimeout(timer);
  return { pending: true, done };
}

// Même import, sans faire attendre la synchro.
function startHistoryImport(owner, profileData) {
  trackHistoryWork(owner, Promise.resolve().then(() => runHistoryImport(owner, profileData)));
}

function progressIdentity({ mediaType, tmdbId, season, episode }) {
  return `${mediaType}:${tmdbId}:${season}:${episode}`;
}

/**
 * Clés `progress_*` de l'envoi dont la ligne `watch_history` est déjà à jour
 * (`isHistoryRowFresh`) : pendant une lecture, seule la position change, la
 * ligne « Reprendre » n'est alors réécrite qu'une fois par tranche de 2 min.
 * Aucune quand l'envoi touche `continueWatching` (son miroir peut déplacer
 * le pointeur de la ligne).
 */
function freshHistoryKeysOf(ops, previousValues, finalValues, profileBefore) {
  const fresh = new Set();
  if (ops.some((op) => op.key === 'continueWatching')) return fresh;
  for (const [key, previous] of previousValues) {
    if (!key.startsWith('progress_') || finalValues[key] === previous) continue;
    if (isHistoryRowFresh(key, previous, finalValues[key], profileBefore)) fresh.add(key);
  }
  return fresh;
}

function startHistoryMirror(owner, ops, finalValues, previousValues, freshHistoryKeys = new Set()) {
  let store = lazyHistoryStore;
  if (freshHistoryKeys.size > 0) {
    const fresh = new Set();
    for (const key of freshHistoryKeys) {
      const target = parseProgressKey(key);
      if (target) fresh.add(progressIdentity(target));
    }
    store = {
      ...lazyHistoryStore,
      recordProgress: (who, progress) => lazyHistoryStore.recordProgress(who, progress, {
        refreshHistory: !fresh.has(progressIdentity(progress)),
      }),
    };
  }
  trackHistoryWork(owner, mirrorSyncOps(store, owner, ops, finalValues, previousValues).catch((error) => {
    console.warn('[HISTORY] Miroir de la synchro impossible:', error && error.message ? error.message : error);
  }));
}

function createSyncStatsResponse(profileId, profileStats, legacyStats) {
  return {
    profileId,
    profileBytes: profileStats.bytes,
    profileKeyCount: profileStats.keyCount,
    profileQuotaBytes: SYNC_LIMITS.maxProfileBytes,
    legacySyncBytes: legacyStats.bytes,
    legacySyncKeyCount: legacyStats.keyCount,
    totalSyncBytes: profileStats.bytes + legacyStats.bytes
  };
}

function applySyncOperation(serverData, op) {
  const key = op.key;
  if (key === EPISODE_ALERTS_KEY) moveOldTitleAlerts(serverData);
  const currentRaw = serverData[key];

  switch (op.op) {
    case 'set':
      serverData[key] = op.value;
      break;

    case 'remove':
      delete serverData[key];
      break;

    case 'arrayAdd': {
      const arr = safeParseStoredValue(currentRaw, []);
      if (!Array.isArray(arr)) {
        serverData[key] = JSON.stringify([op.value]);
        break;
      }

      let next = arr.slice();
      const targetIdentity = getArrayItemIdentity(op.value);
      const exists = (item) => {
        const itemIdentity = getArrayItemIdentity(item);
        if (targetIdentity && itemIdentity) {
          return itemIdentity === targetIdentity;
        }

        return JSON.stringify(item) === JSON.stringify(op.value);
      };

      if (!next.some(exists)) {
        next.push(op.value);
      }

      serverData[key] = JSON.stringify(next);
      break;
    }

    case 'arrayRemove': {
      const arr = safeParseStoredValue(currentRaw, []);
      if (!Array.isArray(arr)) {
        serverData[key] = '[]';
        break;
      }

      const targetIdentity = getArrayItemIdentity(op.value);
      const next = arr.filter((item) => {
        const itemIdentity = getArrayItemIdentity(item);
        if (targetIdentity && itemIdentity) {
          return itemIdentity !== targetIdentity;
        }

        return JSON.stringify(item) !== JSON.stringify(op.value);
      });

      serverData[key] = JSON.stringify(next);
      break;
    }

    case 'arrayClear':
      serverData[key] = '[]';
      break;

    case 'objPatch': {
      const obj = safeParseStoredValue(currentRaw, {});
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        serverData[key] = JSON.stringify({});
        break;
      }

      const next = { ...obj };
      const sets = op.delta?.set || {};
      const removes = op.delta?.remove || [];

      for (const [entryKey, entryValue] of Object.entries(sets)) {
        if (entryValue && typeof entryValue === 'object' && !Array.isArray(entryValue) && entryValue.__arrayPatch) {
          const patch = entryValue.__arrayPatch;
          const currentArrayValue = Array.isArray(next[entryKey])
            ? next[entryKey]
            : safeParseStoredValue(next[entryKey], []);
          const currentArray = Array.isArray(currentArrayValue) ? currentArrayValue : [];
          const byId = new Map();

          currentArray.forEach((item) => {
            const identity = getArrayItemIdentity(item);
            if (identity) {
              byId.set(identity, item);
            }
          });

          (patch.add || []).forEach((item) => {
            const identity = getArrayItemIdentity(item);
            if (identity) {
              byId.set(identity, item);
            }
          });

          (patch.update || []).forEach((item) => {
            const identity = getArrayItemIdentity(item);
            if (identity) {
              byId.set(identity, item);
            }
          });

          (patch.remove || []).forEach((item) => {
            const identity = getArrayItemIdentity(item);
            if (identity) {
              byId.delete(identity);
            }
          });

          (patch.removeIds || []).forEach((id) => {
            byId.delete(id);
          });

          next[entryKey] = Array.from(byId.values());
        } else {
          next[entryKey] = entryValue;
        }
      }

      removes.forEach((entryKey) => {
        delete next[entryKey];
      });

      serverData[key] = JSON.stringify(next);
      break;
    }
  }

  return serverData;
}

function buildSyncLogContext(context) {
  return {
    userType: context.userType || null,
    userId: context.userId || null,
    profileId: context.profileId || null,
    opsCount: context.opsCount || 0,
    requestBytes: context.requestBytes || 0,
    error: context.error || null
  };
}

function normalizeLastUpdated(rawValue) {
  if (typeof rawValue === 'string') {
    const parsed = new Date(rawValue).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return rawValue;
  }

  return 0;
}

// Une lecture ratée n'est pas un compte vide : le prochain envoi écrirait ce
// vide par-dessus les données.
// JSON abîmé : on repart de zéro, sinon le compte resterait bloqué.
function rejectFailedRead(error) {
  if (error.name === 'SyntaxError') return;
  throw Object.assign(
    new SyncPolicyError('Donnees momentanement illisibles', 503, 'DATA_READ_FAILED'),
    { statusCode: 503 } // lu par les routes OAuth, qui répondraient 401 sinon
  );
}

async function readUserData(userType, userId) {
  const filePath = getUserDataFilePath({ usersDir: USERS_DIR, guestsDir: GUESTS_DIR }, userType, userId);

  try {
    // La validation d'authentification utilise le même cache, dont la version
    // du fichier est revérifiée à chaque lecture. Les mutations restent locales.
    const data = structuredClone(await readAccountData(filePath));
    return normalizeStoredProfiles(data && typeof data === 'object' ? data : {});
  } catch (error) {
    if (error.code === 'ENOENT') return {};

    console.error(`Erreur lors de la lecture des donnees utilisateur ${userType}:${userId}:`, error.message);
    rejectFailedRead(error);
    return {};
  }
}

/**
 * Profils du compte, en lecture seule (objets partagés par le cache, à ne
 * jamais modifier) : vérifier qu'un profil appartient au compte ne demande
 * pas la copie complète des données du compte que fait readUserData.
 * Mêmes erreurs que readUserData : identifiant invalide → SyncPolicyError,
 * fichier absent ou abîmé → aucun profil, lecture ratée → 503.
 */
async function readAccountProfiles(userType, userId) {
  const filePath = getUserDataFilePath({ usersDir: USERS_DIR, guestsDir: GUESTS_DIR }, userType, userId);

  try {
    const data = await readAccountData(filePath);
    return Array.isArray(data?.profiles) ? data.profiles : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];

    console.error(`Erreur lors de la lecture des donnees utilisateur ${userType}:${userId}:`, error.message);
    rejectFailedRead(error);
    return [];
  }
}

async function writeUserData(userType, userId, data) {
  try {
    const filePath = getUserDataFilePath({ usersDir: USERS_DIR, guestsDir: GUESTS_DIR }, userType, userId);

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new SyncPolicyError('Donnees utilisateur invalides', 400, 'INVALID_USER_DATA');
    }

    assertUserDataSize(data);

    const success = await safeWriteJsonFile(filePath, data);
    if (!success) {
      console.error(`Erreur de sauvegarde atomique pour ${userType}:${userId}`);
    }

    return success;
  } catch (error) {
    console.error(`Erreur de sauvegarde pour ${userType}:${userId}:`, error.message);
    return false;
  }
}

async function readProfileSnapshot(userType, userId, profileId) {
  const profilePath = getProfileFilePath(USERS_DIR, userType, userId, profileId);

  try {
    const fileContent = await fsp.readFile(profilePath, 'utf8');
    const parsed = JSON.parse(fileContent);
    // Profil déjà au-delà de la limite de clés : élaguer les plus vieilles
    // progressions EN MÉMOIRE plutôt que de bloquer toute lecture en 413.
    // Ce snapshot n'est jamais écrit tel quel (`changed: false`) : seul un
    // POST, après un import réussi de l'historique, écrit le fichier élagué.
    const original = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...parsed } : null;
    const pruned = pruneProgressKeys(parsed, SYNC_LIMITS.maxKeysPerProfile);
    const snapshot = sanitizeProfileData(parsed);
    if (pruned.length > 0) {
      // `original` : données complètes du fichier, d'avant l'élagage.
      return { ...snapshot, changed: false, original };
    }
    return snapshot;
  } catch (error) {
    if (error.code === 'ENOENT') return sanitizeProfileData({});
    if (error instanceof SyncPolicyError) throw error;

    console.error(`Erreur lors de la lecture des donnees de profil ${userType}:${userId}:${profileId}:`, error.message);
    rejectFailedRead(error);
    return { ...sanitizeProfileData({}), unreadable: true };
  }
}

function scheduleProfileCleanup(userType, userId, profileId) {
  // Recharger sous le verrou : un nettoyage issu d'un GET ne doit jamais
  // réécrire une ancienne version par-dessus une synchronisation plus récente.
  withProfileSyncLock(userType, userId, profileId, async () => {
    const latest = await readProfileSnapshot(userType, userId, profileId);
    // Jamais d'écriture d'un fichier élagué en mémoire (`original`) : ses
    // progressions ne sont peut-être pas encore importées dans l'historique.
    if (latest.changed && !latest.original) await writeLockedProfileSnapshot(userType, userId, profileId, latest);
  }).catch(error => {
    console.error(`Erreur lors du nettoyage du profil ${profileId}:`, error.message);
  });
}

// `nullIfUnreadable` : null pour un fichier abîmé, au lieu d'un profil vide
// qui passerait pour un profil sans aucun réglage choisi.
async function readProfileData(userType, userId, profileId, { nullIfUnreadable = false } = {}) {
  const snapshot = await readProfileSnapshot(userType, userId, profileId);
  if (snapshot.unreadable && nullIfUnreadable) return null;
  if (snapshot.changed) scheduleProfileCleanup(userType, userId, profileId);
  return snapshot.data;
}

// Données complètes du profil pour l'import de l'historique : jamais la vue
// élaguée en mémoire, sinon les plus vieilles progressions seraient perdues.
async function readProfileImportData(userType, userId, profileId) {
  const snapshot = await readProfileSnapshot(userType, userId, profileId);
  return snapshot.original ? { ...snapshot.original } : snapshot.data;
}

// Privé : seuls les résultats de sanitizeProfileData sont transmis ici.
async function writeProfileSnapshot(userType, userId, profileId, snapshot) {
  const profilePath = getProfileFilePath(USERS_DIR, userType, userId, profileId);
  const success = await safeWriteFile(profilePath, snapshot.serialized);
  if (!success) console.error(`Erreur de sauvegarde atomique pour le profil ${profileId}`);
  return success;
}

// Options neuves à chaque écriture : write-file-atomic y ajoute `chown` quand
// le processus tourne en root (conteneur Linux), un objet figé ou partagé
// faisait échouer toutes les écritures de profil.
const profileWriteOptions = () => ({ encoding: 'utf8', mode: 0o644, fsync: false });

/**
 * Même écriture que writeProfileSnapshot, réservée aux appelants qui
 * tiennent déjà le verrou MySQL du profil (withProfileSyncLock) : ce verrou
 * sérialise déjà toutes les écritures du fichier entre workers, le verrou
 * Redis de safeWriteFile n'y ajoutait que deux commandes Redis par synchro.
 * Écriture atomique (fichier temporaire puis rename, sans fsync comme
 * safeWriteFile) ; le dossier n'est créé que s'il manque. Ne lève jamais.
 */
async function writeLockedProfileSnapshot(userType, userId, profileId, snapshot) {
  const profilePath = getProfileFilePath(USERS_DIR, userType, userId, profileId);
  try {
    try {
      await writeFileAtomic(profilePath, snapshot.serialized, profileWriteOptions());
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
      await fsp.mkdir(path.dirname(profilePath), { recursive: true });
      await writeFileAtomic(profilePath, snapshot.serialized, profileWriteOptions());
    }
    return true;
  } catch (error) {
    console.error(`Erreur de sauvegarde atomique pour le profil ${profileId}:`, error && error.message ? error.message : error);
    return false;
  }
}

async function writeProfileData(userType, userId, profileId, data) {
  try {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new SyncPolicyError('Donnees de profil invalides', 400, 'INVALID_PROFILE_DATA');
    }

    return await writeProfileSnapshot(userType, userId, profileId, sanitizeProfileData(data));
  } catch (error) {
    console.error(`Erreur de sauvegarde du profil ${profileId}:`, error.message);
    return false;
  }
}

// Clé VIP : un achat vaut pour tout le compte, pas pour un seul profil.
const VIP_SYNC_KEYS = Object.freeze(['access_code', 'access_code_expires', 'is_vip']);

function touchesVipKeys(ops) {
  return ops.some(op => VIP_SYNC_KEYS.includes(op.key));
}

/**
 * Recopie la clé VIP d'un profil dans les autres profils du compte.
 * - Clé posée : les autres profils reçoivent la même clé.
 * - Clé retirée : on ne la retire ailleurs que si c'était la même clé, pour
 *   qu'un vieux code périmé d'un profil n'efface pas le bon code des autres.
 * Chaque profil est écrit sous son propre verrou. Une erreur sur un profil
 * n'empêche pas les autres.
 */
async function propagateVipKeys(userType, userId, sourceProfileId, { previousCode, values }) {
  const profiles = await readAccountProfiles(userType, userId);
  const nextCode = values.access_code;
  if (!nextCode && !previousCode) return;

  for (const profile of profiles) {
    const targetId = profile && profile.id;
    if (!targetId || targetId === sourceProfileId) continue;

    try {
      await withProfileSyncLock(userType, userId, targetId, async () => {
        const snapshot = await readProfileSnapshot(userType, userId, targetId);
        const data = snapshot.original ? { ...snapshot.original } : { ...snapshot.data };
        let changed = false;

        if (nextCode) {
          for (const key of VIP_SYNC_KEYS) {
            const value = values[key];
            if (typeof value === 'string') {
              if (data[key] !== value) { data[key] = value; changed = true; }
            } else if (key !== 'access_code' && data[key] !== undefined) {
              delete data[key];
              changed = true;
            }
          }
        } else if (data.access_code === previousCode) {
          for (const key of VIP_SYNC_KEYS) {
            if (data[key] !== undefined) { delete data[key]; changed = true; }
          }
        }

        if (changed) {
          await writeLockedProfileSnapshot(userType, userId, targetId, sanitizeProfileData(data));
        }
      });
    } catch (error) {
      console.error(`[SYNC] Clé VIP non recopiée dans le profil ${targetId}:`, error.message);
    }
  }
}

// === Routes ===

// POST /sync
async function authorizeSyncWrite(req, res, next) {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !ALLOWED_SYNC_USER_TYPES.includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  } catch (error) { next(error); }
}

router.post('/sync', syncRateLimit, rejectOversizedSync, authorizeSyncWrite, ...createSyncBodyParsers(), async (req, res) => {
  let operationStarted = false;
  const syncContext = {
    userType: null,
    userId: null,
    profileId: null,
    opsCount: 0,
    requestBytes: 0
  };

  try {
    if (isShuttingDown) return res.status(503).json({ error: 'Server is shutting down' });
    startOperation();
    operationStarted = true;

    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > SYNC_LIMITS.maxRequestBytes) {
      return res.status(413).json({ success: false, error: 'Requete de synchronisation trop volumineuse' });
    }

    // Le parseur connaît déjà les octets décompressés ; éviter un stringify du corps complet.
    syncContext.requestBytes = getParsedBodyBytes(req) ?? getUtf8ByteLength(req.body || {});
    if (syncContext.requestBytes > SYNC_LIMITS.maxRequestBytes) {
      return res.status(413).json({ success: false, error: 'Requete de synchronisation trop volumineuse' });
    }

    const auth = await getAuthIfValid(req);
    if (!auth || !ALLOWED_SYNC_USER_TYPES.includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const userType = ensureValidUserType(req.body?.userType || auth.userType);
    if (auth.userType !== userType) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const finalUserId = ensureSafeUserId(auth.userId);
    if (req.body?.userId && String(req.body.userId) !== finalUserId) {
      return res.status(401).json({ error: 'UserId mismatch' });
    }

    const profileId = ensureSafeProfileId(req.body?.profileId);
    const ops = validateAndNormalizeOps(req.body?.ops);

    syncContext.userType = userType;
    syncContext.userId = finalUserId;
    syncContext.profileId = profileId;
    syncContext.opsCount = ops.length;

    const syncResult = await withProfileSyncLock(userType, finalUserId, profileId, async () => {
      // Profils du compte lus sans copie : la synchro ne les modifie pas.
      getOwnedProfile({ profiles: await readAccountProfiles(userType, finalUserId) }, profileId);

      const snapshot = await readProfileSnapshot(userType, finalUserId, profileId);
      // Fichier déjà au-delà de la limite : on repart des données complètes,
      // l'élagage en mémoire de la lecture n'est jamais écrit tel quel.
      const serverData = snapshot.original ? { ...snapshot.original } : snapshot.data;
      const owner = { userType, userId: finalUserId, profileId };
      // Données d'avant les ops et d'avant tout élagage, pour l'import.
      const importSource = { ...serverData };

      const previousValues = new Map(ops.map(op => [op.key, serverData[op.key]]));
      ops.forEach((op) => applySyncOperation(serverData, op));
      // Progression renvoyée sans nouveauté (lecteur en pause, onglet resté
      // ouvert : même position, horodatage neuf) : la valeur enregistrée est
      // gardée, rien n'est écrit ni recopié pour elle.
      for (const [key, previous] of previousValues) {
        if (key.startsWith('progress_') && isProgressHeartbeat(previous, serverData[key])) serverData[key] = previous;
      }
      // Valeurs finales des clés touchées, lues avant l'élagage : une
      // progression élaguée du fichier reste recopiée dans l'historique.
      const finalValues = Object.fromEntries([...previousValues.keys()].map(key => [key, serverData[key]]));

      // Plus de 413 TOO_MANY_KEYS : au-delà de la limite, les plus vieilles
      // progress_* sortent du fichier. On n'élague qu'une fois le profil
      // importé dans l'historique (import attendu ici, seulement dans ce cas) ;
      // sinon rien n'est élagué et la limite répond 413 comme avant.
      let prunedKeys = [];
      if (Object.keys(serverData).length > SYNC_LIMITS.maxKeysPerProfile) {
        const importStatus = await runHistoryImport(owner, importSource);
        if (importStatus === 'imported' || importStatus === 'already') {
          prunedKeys = pruneProgressKeys(serverData, SYNC_LIMITS.maxKeysPerProfile);
          if (prunedKeys.length > 0) {
            console.warn(`[HISTORY] ${prunedKeys.length} anciennes clés progress_* élaguées pour ${userType}:${finalUserId}:${profileId}, à retirer aussi côté client`);
          }
        } else {
          console.warn(`[HISTORY] Import non fait (${importStatus}) : pas d'élagage pour ${userType}:${finalUserId}:${profileId}`);
        }
      } else {
        // Cas courant : import des anciennes données en tâche de fond.
        startHistoryImport(owner, importSource);
      }

      // Série ou épisode décoché : l'autre suit. `importSource` = données d'avant.
      const settled = touchesMarks(ops) ? settleSeriesMarks(importSource, serverData) : { previous: new Map(), unmarked: [], toCheck: [] };

      // Fin de lecture : le serveur pose « Vu », écrit ensuite par le même
      // chemin que les marques des clients. Il ne fait jamais échouer l'envoi :
      // au-delà des limites du profil, il n'est pas posé.
      const finished = markFinishedProgress(serverData, previousValues);
      let marked = finished.added;
      if (marked.length > 0 && !fitsProfileLimits(serverData, finished.previous.keys())) {
        for (const [key, value] of finished.previous) {
          if (value === undefined) delete serverData[key];
          else serverData[key] = value;
        }
        marked = [];
        console.warn(`[HISTORY] « Vu » non posé (limites du profil) pour ${userType}:${finalUserId}:${profileId}`);
      }
      const markedPrevious = new Map([...(marked.length > 0 ? finished.previous : []), ...settled.previous]);
      // Un seul état à la fois : un titre qui avance quitte « À voir ».
      const watchlist = leaveWatchlist(serverData,
        advancedTitles(importSource, serverData, new Set([...previousValues.keys(), ...markedPrevious.keys()])));
      const allPrevious = new Map([...watchlist.previous, ...markedPrevious, ...previousValues]);

      // Le stockage synchronisé ne contient que des chaînes : undefined
      // distingue donc une clé absente sans comparer/sérialiser tout le profil.
      const changed = prunedKeys.length > 0
        || [...allPrevious].some(([key, value]) => serverData[key] !== value);
      // Avec `original`, le snapshot lu est élagué en mémoire : toujours revalider
      // les données complètes (413 si l'élagage n'a pas eu lieu).
      const nextSnapshot = changed || snapshot.original ? sanitizeProfileData(serverData) : snapshot;

      if (changed || snapshot.changed) {
        const writeSuccess = await writeLockedProfileSnapshot(userType, finalUserId, profileId, nextSnapshot);
        if (!writeSuccess) {
          console.error(`[SYNC] Echec de l'ecriture pour ${userType}:${finalUserId}:${profileId}`);
          await logSyncErrorToDiscord('Echec de l\'ecriture des donnees de sync', buildSyncLogContext(syncContext));
          throw new Error('Failed to save data');
        }
      }

      // Marques « Déjà vu » : écrites ici, sous le verrou et attendues, pour
      // que deux envois s'appliquent dans l'ordre. Ne lève jamais.
      // Données finales complètes : un épisode retiré d'une clé reste marqué
      // s'il l'est encore par une autre (watched_tv_episodes / watched_episodes_tv_*).
      if (touchesMarks(ops) || markedPrevious.size > 0) {
        await applyMarkOps(lazyHistoryStore, owner,
          [...ops, ...[...markedPrevious.keys()].map((key) => ({ op: 'set', key }))],
          serverData, allPrevious);
      }

      // Recopie dans l'historique sans faire attendre la réponse.
      startHistoryMirror(owner, ops, finalValues, previousValues,
        freshHistoryKeysOf(ops, previousValues, finalValues, importSource));

      return {
        stats: nextSnapshot.stats,
        owner,
        marked,
        unmarked: settled.unmarked,
        leftWatchlist: watchlist.left,
        seriesToCheck: [...new Set([...settled.toCheck, ...marked.filter(mark => mark.mediaType === 'tv').map(mark => mark.tmdbId)])],
        vipChange: touchesVipKeys(ops) ? {
          previousCode: importSource.access_code,
          values: Object.fromEntries(VIP_SYNC_KEYS.map(key => [key, serverData[key]]))
        } : null
      };
    });

    // La clé VIP vaut pour tout le compte : la recopier dans les autres
    // profils, sans faire attendre la réponse.
    if (syncResult.vipChange) {
      propagateVipKeys(userType, finalUserId, profileId, syncResult.vipChange).catch((error) => {
        console.error(`[SYNC] Recopie de la clé VIP impossible pour ${userType}:${finalUserId}:`, error.message);
      });
    }

    const series = await reconcileSeriesForResponse(syncResult.owner, syncResult.seriesToCheck);
    const marked = [...syncResult.marked, ...series.marked];
    const unmarked = [...syncResult.unmarked, ...series.unmarked];

    return res.status(200).json({
      success: true,
      stats: {
        profileBytes: syncResult.stats.bytes,
        profileKeyCount: syncResult.stats.keyCount,
        profileQuotaBytes: SYNC_LIMITS.maxProfileBytes
      },
      // Marques « Vu » posées ou retirées par le serveur, à reporter côté client.
      ...(marked.length > 0 ? { marked } : {}),
      ...(unmarked.length > 0 ? { unmarked } : {}),
      // Titres sortis d'« À voir » parce qu'ils ont avancé.
      ...(syncResult.leftWatchlist.length > 0 ? { leftWatchlist: syncResult.leftWatchlist } : {})
    });
  } catch (error) {
    if (error instanceof SyncPolicyError) {
      return res.status(error.status).json({ success: false, error: error.message, code: error.code });
    }

    console.error('Erreur de synchronisation:', error);
    await logSyncErrorToDiscord('Exception lors de la synchronisation', buildSyncLogContext({
      ...syncContext,
      error: error.message
    }));
    return res.status(500).json({ error: 'Failed to sync data' });
  } finally {
    if (operationStarted) {
      endOperation();
    }
  }
});

// GET /sync/stats/:profileId
router.get('/sync/stats/:profileId', statsRateLimit, async (req, res) => {
  let operationStarted = false;

  try {
    if (isShuttingDown) return res.status(503).json({ error: 'Server is shutting down' });
    startOperation();
    operationStarted = true;

    const auth = await getAuthIfValid(req);
    if (!auth || !ALLOWED_SYNC_USER_TYPES.includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const userType = ensureValidUserType(auth.userType);
    const userId = ensureSafeUserId(auth.userId);
    const profileId = ensureSafeProfileId(req.params.profileId);

    const userData = await readUserData(userType, userId);
    getOwnedProfile(userData, profileId);

    const profileSnapshot = await readProfileSnapshot(userType, userId, profileId);
    if (profileSnapshot.changed) scheduleProfileCleanup(userType, userId, profileId);
    const profileStats = profileSnapshot.stats;
    const legacyStats = sanitizeLegacySyncData(userData).stats;

    return res.status(200).json({
      success: true,
      stats: createSyncStatsResponse(profileId, profileStats, legacyStats)
    });
  } catch (error) {
    if (error instanceof SyncPolicyError) {
      return res.status(error.status).json({ success: false, error: error.message, code: error.code });
    }

    console.error('Erreur de lecture des stats de sync:', error);
    return res.status(500).json({ error: 'Failed to retrieve sync stats' });
  } finally {
    if (operationStarted) {
      endOperation();
    }
  }
});

// GET /sync/:userType/:userId/:profileId?
router.get('/sync/:userType/:userId/:profileId?', async (req, res) => {
  let operationStarted = false;

  try {
    if (isShuttingDown) return res.status(503).json({ error: 'Server is shutting down' });
    startOperation();
    operationStarted = true;

    const userType = ensureValidUserType(req.params.userType);
    const userId = ensureSafeUserId(req.params.userId);
    const profileId = req.params.profileId ? ensureSafeProfileId(req.params.profileId) : null;

    const auth = await getAuthIfValid(req);
    if (!auth || auth.userType !== userType || auth.userId !== userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const userData = await readUserData(userType, userId);
    const hasProfiles = Array.isArray(userData?.profiles) && userData.profiles.length > 0;
    let data = {};
    let lastUpdated = 0;

    if (!profileId && hasProfiles) {
      const defaultProfile = userData.profiles.find((profile) => profile && profile.isDefault) || userData.profiles[0] || null;
      return res.status(400).json({
        success: false,
        error: 'ProfileId required for accounts with profiles',
        code: 'PROFILE_ID_REQUIRED',
        defaultProfileId: defaultProfile?.id || null
      });
    }

    if (profileId) {
      getOwnedProfile(userData, profileId);
      data = await readProfileData(userType, userId, profileId);
      startProfileCare({ userType, userId, profileId });
    } else {
      data = sanitizeLegacySyncData(userData).data;
      lastUpdated = normalizeLastUpdated(userData?.lastUpdated);
    }

    return res.status(200).json({
      success: true,
      data: {
        ...data,
        lastUpdated
      }
    });
  } catch (error) {
    if (error instanceof SyncPolicyError) {
      return res.status(error.status).json({ success: false, error: error.message, code: error.code });
    }

    console.error('Erreur de lecture:', error);
    return res.status(500).json({ error: 'Failed to retrieve data' });
  } finally {
    if (operationStarted) {
      endOperation();
    }
  }
});

// GET /guest/uuid
router.get('/guest/uuid', (req, res) => {
  const uuid = uuidv4();
  res.status(200).json({ uuid });
});

router.use(jsonParseErrorHandler);

module.exports = router;
module.exports.isShuttingDown = () => isShuttingDown;
module.exports.startOperation = startOperation;
module.exports.endOperation = endOperation;
module.exports.waitForOperations = waitForOperations;
module.exports.readUserData = readUserData;
module.exports.readAccountProfiles = readAccountProfiles;
module.exports.writeUserData = writeUserData;
module.exports.readProfileData = readProfileData;
module.exports.readProfileImportData = readProfileImportData;
// Magasin d'historique partagé avec routes/history.js (construit au premier usage).
module.exports.getHistoryStore = getHistoryStore;
module.exports.resyncProfileMarks = resyncProfileMarks;
module.exports.ensureProfileMarks = ensureProfileMarks;
module.exports.applyProfileMarkChanges = applyProfileMarkChanges;
module.exports.markFinishedViewing = markFinishedViewing;
module.exports.deleteTitleFromProfile = deleteTitleFromProfile;
module.exports.unmarkProfileSeries = unmarkProfileSeries;
module.exports.deleteProfileHistory = deleteProfileHistory;
module.exports.writeProfileData = writeProfileData;
module.exports.withProfileSyncLock = withProfileSyncLock;
module.exports.USERS_DIR = USERS_DIR;
