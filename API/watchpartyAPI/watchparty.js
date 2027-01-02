import express from 'express';
import { createServer } from 'http';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { promises as fsp } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

// --- Config ---
const PORT = Number(process.env.WATCHPARTY_PORT || 25566);

// Origines autorisées par défaut : uniquement le dev local. En production il faut
// renseigner explicitement WATCHPARTY_REST_CORS_ORIGIN / WATCHPARTY_SOCKET_CORS_ORIGIN.
const DEFAULT_CORS_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

// Normalise une entrée en origine CORS (`schéma://hôte[:port]`, sans chemin).
// Accepte aussi un domaine nu : « movix.fun » devient « https://movix.fun ».
function toOrigin(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    return new URL(raw.includes('://') ? raw : `https://${raw}`).origin;
  } catch {
    return null;
  }
}

// Une entrée est une SOURCE distante (et non une origine) si c'est une URL http(s)
// pointant vers un chemin : « https://movix.online/address.json » est une source,
// « https://movix.fun » est une origine.
function isRemoteOriginSource(value) {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const { pathname } = new URL(value);
    return pathname !== '' && pathname !== '/';
  } catch {
    return false;
  }
}

// Valeur acceptée : `*`, `true`, une liste d'origines séparées par des virgules,
// une ou plusieurs URL de liste distante, ou un mélange des deux.
const parseCorsOrigin = (value, fallback) => {
  const raw = String(value ?? '').trim();
  if (!raw) return { wildcard: false, origins: fallback.map(toOrigin).filter(Boolean), sources: [] };
  if (raw === 'true' || raw === '*') return { wildcard: true, origins: [], sources: [] };

  const origins = [];
  const sources = [];
  for (const part of raw.split(',').map((v) => v.trim()).filter(Boolean)) {
    if (isRemoteOriginSource(part)) {
      sources.push(part);
    } else {
      const origin = toOrigin(part);
      if (origin) origins.push(origin);
    }
  }
  return { wildcard: false, origins, sources };
};

const WATCHPARTY_REST_CORS_ORIGIN = parseCorsOrigin(process.env.WATCHPARTY_REST_CORS_ORIGIN, DEFAULT_CORS_ORIGINS);
const WATCHPARTY_SOCKET_CORS_ORIGIN = parseCorsOrigin(process.env.WATCHPARTY_SOCKET_CORS_ORIGIN, DEFAULT_CORS_ORIGINS);
const WATCHPARTY_SOCKET_CORS_METHODS = (process.env.WATCHPARTY_SOCKET_CORS_METHODS || 'GET,POST')
  .split(',')
  .map((method) => method.trim())
  .filter(Boolean);

// `credentials: true` combiné à une origine reflétée (`true`) ou `*` est une
// mauvaise configuration classique : n'importe quel site tiers peut alors appeler
// l'API avec les cookies de la victime. On désactive les credentials dans ce cas.
let WATCHPARTY_CORS_CREDENTIALS = (process.env.WATCHPARTY_CORS_CREDENTIALS || 'true') === 'true';
if (WATCHPARTY_CORS_CREDENTIALS && (WATCHPARTY_REST_CORS_ORIGIN.wildcard || WATCHPARTY_SOCKET_CORS_ORIGIN.wildcard)) {
  console.warn('[Watchparty] CORS: origine ouverte (* ou reflétée) détectée — credentials désactivés de force.');
  WATCHPARTY_CORS_CREDENTIALS = false;
}

// --- Origines chargées à distance (liste de miroirs) ---
// Format attendu, celui de https://movix.online/address.json :
//   { "primary": { "url": "..." }, "active": [ { "url": "..." } ], "blocked": [ ... ] }
// Seules `primary` et `active` sont retenues : un domaine listé dans `blocked`
// ne doit plus être autorisé. Une liste JSON nue et les clés `mirrors`,
// `origins` et `domains` sont aussi acceptées, par tolérance.
const CORS_SOURCE_REFRESH_MS = 10 * 60 * 1000;
const CORS_SOURCE_RETRY_MS = 60 * 1000;
const remoteOriginCache = new Map(); // URL de la source -> tableau d'origines

function parseRemoteOriginList(payload) {
  const found = [];
  const add = (entry) => {
    const origin = toOrigin(entry && typeof entry === 'object' ? entry.url : entry);
    if (origin) found.push(origin);
  };

  if (Array.isArray(payload)) {
    payload.forEach(add);
  } else if (payload && typeof payload === 'object') {
    if (payload.primary) add(payload.primary);
    for (const key of ['active', 'mirrors', 'origins', 'domains']) {
      if (Array.isArray(payload[key])) payload[key].forEach(add);
    }
  }
  return [...new Set(found)];
}

async function refreshRemoteOrigins() {
  const sources = new Set([...WATCHPARTY_REST_CORS_ORIGIN.sources, ...WATCHPARTY_SOCKET_CORS_ORIGIN.sources]);
  let allOk = true;

  for (const source of sources) {
    try {
      const res = await fetch(source, {
        signal: AbortSignal.timeout(8000),
        headers: { accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const origins = parseRemoteOriginList(await res.json());
      if (origins.length === 0) throw new Error('aucune origine exploitable');
      remoteOriginCache.set(source, origins);
      console.log(`[Watchparty] CORS: ${origins.length} origines chargées depuis ${source}`);
    } catch (e) {
      allOk = false;
      const kept = remoteOriginCache.get(source);
      console.warn(
        `[Watchparty] CORS: échec du chargement de ${source} (${e.message})` +
        (kept ? ` — les ${kept.length} origines précédentes restent actives.` : ' — aucune origine en cache pour cette source !')
      );
    }
  }
  return allOk;
}

// En cas d'échec on réessaie vite, pour ne pas rester longtemps sur une liste
// vide ou périmée ; sinon on rafraîchit tranquillement.
function scheduleRemoteOriginRefresh(delay = CORS_SOURCE_REFRESH_MS) {
  setTimeout(async () => {
    const ok = await refreshRemoteOrigins();
    scheduleRemoteOriginRefresh(ok ? CORS_SOURCE_REFRESH_MS : CORS_SOURCE_RETRY_MS);
  }, delay).unref?.();
}

function isOriginAllowed(setting, origin) {
  if (setting.wildcard) return true;
  if (setting.origins.includes(origin)) return true;
  return setting.sources.some((source) => (remoteOriginCache.get(source) || []).includes(origin));
}

// Le paquet `cors` appelle cette fonction avec (origine, callback). Une requête
// sans en-tête `Origin` ne vient pas d'un navigateur : le CORS ne s'y applique
// pas, on la laisse passer (c'est le token de room qui protège l'accès).
function buildCorsOrigin(setting) {
  return (origin, callback) => {
    if (!origin) return callback(null, true);
    return callback(null, isOriginAllowed(setting, origin));
  };
}

// Secret d'administration : protège /api/watchparty/all. Si absent, la route est désactivée.
const WATCHPARTY_ADMIN_SECRET = (process.env.WATCHPARTY_ADMIN_SECRET || '').trim();
if (!WATCHPARTY_ADMIN_SECRET) {
  console.warn('[Watchparty] WATCHPARTY_ADMIN_SECRET non défini — GET /api/watchparty/all est désactivée.');
}

// --- Limites anti-abus ---
const MAX_JSON_BODY = process.env.WATCHPARTY_MAX_BODY || '256kb';
const MAX_ROOMS = Number(process.env.WATCHPARTY_MAX_ROOMS || 500);
const MAX_ROOMS_PER_IP = Number(process.env.WATCHPARTY_MAX_ROOMS_PER_IP || 5);
const MAX_MESSAGES = 100;
const MAX_CHAT_LENGTH = 500;
const MAX_NICKNAME_LENGTH = 32;
const MAX_SOURCES_PER_LIST = 30;
const MAX_STRING_LENGTH = 2048;
const MAX_PARTICIPANTS_CAP = 50;
// Coupure, appli fermée ou plantée : la place reste gardée ce temps-là. Ensuite,
// Synchro arrête le salon et attend la personne ; ailleurs, elle a quitté le salon.
const AWAY_GRACE_MS = Number(process.env.WATCHPARTY_AWAY_GRACE_MS || 5000);
// Une coupure réseau ne ferme pas la connexion : seul un ping sans réponse la
// révèle. Avec les 45 s par défaut, le salon attendrait bien trop tard.
const PING_INTERVAL_MS = 2000;
const PING_TIMEOUT_MS = 4000;
// Temps laissé à l'hôte, parti résoudre les sources du prochain contenu sur sa
// page de lecture, avant que sa place passe à un invité.
const HOST_AWAY_GRACE_MS = Number(process.env.WATCHPARTY_HOST_AWAY_GRACE_MS || 5 * 60 * 1000);
const MAX_EMOJI_LENGTH = 16;

// Adresse du client réel. La machine n'est pas joignable directement sur son
// port : tout le trafic entre par Cloudflare puis nginx, donc les en-têtes de
// transfert sont posés par notre propre infrastructure.
//
// `CF-Connecting-IP` est essayé en premier car Cloudflare l'écrase à chaque
// requête : un client ne peut pas le falsifier. `X-Forwarded-For` sert de
// repli, puis `req.ip` s'il n'y a aucun en-tête (appel local, tests).
function getClientIp(req) {
  const cfIp = (req.get('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp;

  const forwarded = (req.get('x-forwarded-for') || '').split(',')[0].trim();
  if (forwarded) return forwarded;

  return req.ip || req.socket?.remoteAddress || 'unknown';
}

const app = express();

app.use(cors({ origin: buildCorsOrigin(WATCHPARTY_REST_CORS_ORIGIN), credentials: WATCHPARTY_CORS_CREDENTIALS }));
app.use(express.json({ limit: MAX_JSON_BODY }));

const server = createServer(app);
const io = new SocketIOServer(server, {
  pingInterval: PING_INTERVAL_MS,
  pingTimeout: PING_TIMEOUT_MS,
  cors: {
    origin: buildCorsOrigin(WATCHPARTY_SOCKET_CORS_ORIGIN),
    methods: WATCHPARTY_SOCKET_CORS_METHODS,
    credentials: WATCHPARTY_CORS_CREDENTIALS
  }
});

// --- Rate limiting (fenêtre glissante simple, en mémoire, sans dépendance) ---
const rateLimitBuckets = new Map();

function rateLimit({ windowMs, max, key = 'default', message = 'Too many requests.' }) {
  return (req, res, next) => {
    const now = Date.now();
    const bucketKey = `${key}:${getClientIp(req)}`;
    const hits = (rateLimitBuckets.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
    if (hits.length >= max) {
      res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ success: false, message });
    }
    hits.push(now);
    rateLimitBuckets.set(bucketKey, hits);
    return next();
  };
}

// Purge périodique des compteurs pour éviter que la Map ne grossisse indéfiniment.
setInterval(() => {
  const now = Date.now();
  for (const [bucketKey, hits] of rateLimitBuckets.entries()) {
    const fresh = hits.filter((ts) => now - ts < 60_000);
    if (fresh.length === 0) rateLimitBuckets.delete(bucketKey);
    else rateLimitBuckets.set(bucketKey, fresh);
  }
}, 60_000).unref?.();

function requireAdminSecret(req, res, next) {
  if (!WATCHPARTY_ADMIN_SECRET) {
    return res.status(503).json({ success: false, message: 'Admin endpoint disabled.' });
  }
  const provided = req.get('x-admin-secret') || '';
  if (!safeCompare(provided, WATCHPARTY_ADMIN_SECRET)) {
    return res.status(403).json({ success: false, message: 'Forbidden.' });
  }
  return next();
}

// --- Persistance basique des rooms ---
const CACHE_DIR = path.join(__dirname, 'cache');
const WATCHPARTY_ROOMS_FILE = path.join(CACHE_DIR, 'watchparty-rooms.json');
const watchpartyRooms = new Map();

async function ensureCacheDir() {
  try { await fsp.access(CACHE_DIR); } catch { await fsp.mkdir(CACHE_DIR, { recursive: true }); }
}

async function loadRoomsFromDisk() {
  try {
    await ensureCacheDir();
    const data = await fsp.readFile(WATCHPARTY_ROOMS_FILE, 'utf-8');
    const roomsArray = JSON.parse(data);
    roomsArray.forEach((room) => {
      // Les identifiants de socket ne survivent pas à un redémarrage : toute
      // l'appartenance basée dessus (participants, hôte, co-hosts, ready) est
      // repartie de zéro. Les tokens d'accès, eux, restent valides.
      room.participants = [];
      room.hostId = null;
      room.coHosts = [];
      room.pendingControlRequests = [];
      room.readyState = {};
      room.pauseTimer = null;
      room.pauseVote = null;
      room.lossless = null;
      watchpartyRooms.set(room.id, room);
    });
    // Optionnel: supprimer le fichier après restauration, comme dans le serveur principal
    try { await fsp.unlink(WATCHPARTY_ROOMS_FILE); } catch { }
    console.log(`[Watchparty] ${roomsArray.length} rooms restaurées depuis le disque.`);
  } catch { }
}

// `pauseVote.timeoutId` est un objet Timeout de Node, dont les champs internes
// `_idlePrev`/`_idleNext` forment une liste chaînée circulaire : le sérialiser
// faisait échouer JSON.stringify et donc perdre TOUTES les rooms au shutdown.
function serializeRoom(room) {
  const { pauseVote, ...rest } = room;
  if (!pauseVote) return { ...rest, pauseVote: null };
  const { timeoutId, ...voteRest } = pauseVote;
  return { ...rest, pauseVote: voteRest };
}

async function saveRoomsToDisk() {
  try {
    await ensureCacheDir();
    const roomsArray = Array.from(watchpartyRooms.values()).map(serializeRoom);
    await fsp.writeFile(WATCHPARTY_ROOMS_FILE, JSON.stringify(roomsArray, null, 2), 'utf-8');
    console.log(`[Watchparty] ${roomsArray.length} rooms sauvegardées sur le disque.`);
  } catch (e) {
    console.error('[Watchparty] Erreur lors de la sauvegarde des rooms:', e);
  }
}

let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[Watchparty] Signal ${signal} reçu. Sauvegarde des rooms avant arrêt...`);
  await saveRoomsToDisk();
  try { io.close(); } catch { }
  try { server.close(() => process.exit(0)); } catch { process.exit(0); }
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Socket.IO appelle les handlers d'événement dans un `process.nextTick` sans
// try/catch : toute exception synchrone dans un handler devenait un
// `uncaughtException` et tuait le service pour toutes les rooms. Les payloads
// sont désormais validés en amont ; ce filet évite qu'un cas oublié ne coupe le
// service, et laisse le superviseur redémarrer proprement si l'état est douteux.
process.on('uncaughtException', (err) => {
  console.error('[Watchparty] Exception non capturée:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[Watchparty] Rejet de promesse non géré:', reason);
});

// --- Helpers ---

// Comparaison à temps constant, tolérante aux longueurs différentes.
function safeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) {
    // On compare quand même pour ne pas court-circuiter sur la longueur.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// Code de room : CSPRNG. `Math.random()` (xorshift128+) est prédictible à partir
// de quelques tirages, et le code était de surcroît fourni par le client.
function generateRoomCode() {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 6; i++) result += charset[crypto.randomInt(charset.length)];
  return result;
}

function generateUniqueRoomCode() {
  const existing = new Set();
  for (const room of watchpartyRooms.values()) existing.add(room.code);
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = generateRoomCode();
    if (!existing.has(code)) return code;
  }
  return null;
}

// --- Validation des entrées ---
function sanitizeString(value, maxLength = MAX_STRING_LENGTH) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function sanitizeNickname(value) {
  const cleaned = sanitizeString(value, MAX_NICKNAME_LENGTH).replace(/[\r\n\t]/g, ' ').trim();
  return cleaned || 'Guest';
}

function sanitizeOptionalString(value, maxLength = MAX_STRING_LENGTH) {
  const cleaned = sanitizeString(value, maxLength);
  return cleaned || null;
}

function sanitizeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// Durée de pause bornée : `duration` arrivait brut du client (NaN, négatif ou
// arbitrairement long) directement dans un calcul d'horodatage.
function clampPauseDuration(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 60;
  return Math.max(5, Math.min(600, Math.round(parsed)));
}

// Position du salon à `now`, extrapolée depuis le dernier état (battement de
// l'hôte en classique, dernier geste sinon). Un ordre planifié pas encore parti
// n'avance pas.
function playbackPositionAt(state, now) {
  return state.isPlaying
    ? state.position + (Math.max(0, now - state.updatedAt) / 1000) * (state.playbackRate || 1)
    : state.position;
}

// L'état du salon tel qu'il est à `now`, pour un client qui doit s'y caler. Un
// ordre planifié pas encore parti garde son heure : daté de `now`, il ferait
// partir le client en avance d'autant.
function currentPlaybackState(state, now) {
  if (state.updatedAt > now) return state;
  return { ...state, position: playbackPositionAt(state, now), updatedAt: now };
}

// Une pause décidée par le serveur (minuteur, vote, attente de Synchro) arrête
// tout le monde là où la lecture en est : reprendre la dernière position reçue
// ferait reculer l'hôte et les invités. Dans les modes à moteur, elle part en
// ordre planifié comme un geste.
function pausePlayback(roomId, room, updatedBy, { auto = false } = {}) {
  const now = Date.now();
  const position = playbackPositionAt(room.playbackState, now);
  noteLosslessPause(roomId, room, { auto });
  if (usesSyncEngine(room.syncMode)) {
    scheduleForRoom(roomId, room, 'pause', { isPlaying: false, position }, updatedBy);
    return;
  }
  room.playbackState = { isPlaying: false, position, updatedAt: now, updatedBy };
  room.lastPlaybackAction = { by: updatedBy, at: now };
  watchpartyIO.to(roomId).emit('playback:state', room.playbackState);
}

// Un battement de l'hôte envoyé avant qu'il reçoive l'action d'un autre
// participant décrit une lecture déjà dépassée : on l'ignore ce temps-là.
// C'est aussi l'intervalle minimal entre deux recalages d'un hôte décalé.
const HEARTBEAT_AFTER_ACTION_GRACE_MS = 3000;

// Chaque objet source est réduit à ses champs connus et borné en taille : sans ça,
// un client pouvait stocker des mégaoctets arbitraires par room.
function sanitizeSourceList(list, fields) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_SOURCES_PER_LIST).map((entry) => {
    if (!entry || typeof entry !== 'object') return null;
    const out = {};
    for (const field of fields) {
      if (entry[field] === undefined || entry[field] === null) continue;
      out[field] = typeof entry[field] === 'boolean' ? entry[field] : sanitizeString(entry[field]);
    }
    return out;
  }).filter((entry) => entry && Object.keys(entry).length > 0);
}

function sanitizeMedia(media) {
  const src = sanitizeString(media?.src);
  if (!src) return null;
  return {
    src,
    title: sanitizeString(media?.title, 200) || 'Media',
    poster: sanitizeOptionalString(media?.poster),
    mediaType: media?.mediaType === 'tv' ? 'tv' : 'movie',
    mediaId: sanitizeOptionalString(media?.mediaId, 64),
    seasonNumber: sanitizeNumber(media?.seasonNumber),
    episodeNumber: sanitizeNumber(media?.episodeNumber),
    isAnime: media?.isAnime === true,
    nightflixSources: sanitizeSourceList(media?.nightflixSources, ['src', 'quality', 'language', 'label']),
    nexusSources: sanitizeSourceList(media?.nexusSources, ['url', 'label', 'type']),
    bravoSources: sanitizeSourceList(media?.bravoSources, ['url', 'label', 'language', 'isVip']),
    // `followsRedirect` : le salon en a besoin pour retirer `crossOrigin` sur la
    // source SwiftFlux, dont le CDN répond une 302 qu'une requête CORS refuse
    // de suivre. Sans ce champ dans la liste blanche, le drapeau était perdu au
    // passage par le serveur et les invités repartaient en mode CORS.
    mp4Sources: sanitizeSourceList(media?.mp4Sources, ['url', 'label', 'language', 'isVip', 'followsRedirect']),
    captions: sanitizeSourceList(media?.captions, ['label', 'file']),
    currentNexusSource: sanitizeSourceList([media?.currentNexusSource], ['url', 'label', 'type'])[0] || null,
    currentBravoSource: sanitizeSourceList([media?.currentBravoSource], ['url', 'label', 'language', 'isVip'])[0] || null
  };
}

// Point d'entrée unique pour l'historique du chat : le plafond s'applique aussi
// aux messages système (join/leave/vote), qui grossissaient sans limite et
// étaient rejoués intégralement à chaque nouvel arrivant.
function pushMessage(room, message) {
  room.messages.push(message);
  while (room.messages.length > MAX_MESSAGES) room.messages.shift();
  return message;
}

// Écrit dans les deux langues des applis : chacune montre la sienne (`text` : français).
function buildSystemMessage(text, textEn) {
  return {
    id: uuidv4(),
    senderId: 'system',
    senderNickname: 'System',
    text,
    textEn,
    timestamp: Date.now(),
    type: 'system'
  };
}

function systemMessage(room, text, textEn) {
  return pushMessage(room, buildSystemMessage(text, textEn));
}

function emitSystemMessage(roomId, room, text, textEn) {
  watchpartyIO.to(roomId).emit('room:chat', systemMessage(room, text, textEn));
}

// Rôle du porteur d'un token pour une room donnée : 'host', 'member' ou null.
function resolveRoomRole(room, token) {
  if (!room || typeof token !== 'string' || !token) return null;
  if (room.hostToken && safeCompare(token, room.hostToken)) return 'host';
  if (room.accessTokens && Object.prototype.hasOwnProperty.call(room.accessTokens, token)) return 'member';
  return null;
}

function issueAccessToken(room, nickname) {
  const token = generateToken();
  room.accessTokens[token] = { nickname, issuedAt: Date.now() };
  // Borne le nombre de tokens vivants par room (10x la capacité) pour éviter
  // qu'un spam de POST /join ne fasse grossir l'objet indéfiniment.
  const tokens = Object.keys(room.accessTokens);
  const maxTokens = Math.max(50, room.maxParticipants * 10);
  if (tokens.length > maxTokens) {
    tokens
      .sort((a, b) => room.accessTokens[a].issuedAt - room.accessTokens[b].issuedAt)
      .slice(0, tokens.length - maxTokens)
      .forEach((stale) => { delete room.accessTokens[stale]; });
  }
  return token;
}

function extractRequestToken(req) {
  return sanitizeString(req.get('x-watchparty-token') || req.query.token || '', 256);
}

// --- Socket.IO namespace dédié watchparty ---
const watchpartyIO = io.of('/watchparty');

// Délai des ordres planifiés : l'ordre doit arriver chez le plus lent avant
// l'heure prévue. Chaque page donne son aller-retour médian dans `sync:probe`.
const SCHEDULE_DELAY_MIN_MS = 250;
const SCHEDULE_DELAY_MAX_MS = 1500;
const SYNC_RTT_MAX_MS = 5000;

function scheduleDelayMs(room) {
  const rtts = room.participants
    .map((p) => watchpartyIO.sockets.get(p.id)?.data.rttMs)
    .filter((rtt) => typeof rtt === 'number');
  if (rtts.length === 0) return SCHEDULE_DELAY_MIN_MS;
  const delay = Math.round(0.75 * Math.max(...rtts) + 100);
  return Math.max(SCHEDULE_DELAY_MIN_MS, Math.min(SCHEDULE_DELAY_MAX_MS, delay));
}

// Gestes d'une personne sur la lecture du salon (les autres raisons sont des
// battements ou la fin de la vidéo).
const PLAYBACK_GESTURES = ['play', 'pause', 'seek'];
// Un geste d'une autre personne arrivé si vite après le précédent s'est croisé
// avec lui : l'accepter ferait faire au salon un aller-retour que personne n'a voulu.
const CROSSED_GESTURE_MS = 1000;
const GESTURE_EMOJIS = { play: '▶️', pause: '⏸️', seek: '⏩' };

// 42:10, ou 1:02:05 au-delà d'une heure.
function formatPlaybackTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const pad = (value) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

// « a mis en pause » pour le signer, « vient de mettre en pause » pour le rappeler.
function gestureText(reason, position, done) {
  if (reason === 'play') return done ? 'a relancé la lecture' : 'vient de relancer la lecture';
  if (reason === 'pause') return done ? 'a mis en pause' : 'vient de mettre en pause';
  return `${done ? 'a sauté' : 'vient de sauter'} à ${formatPlaybackTime(position)}`;
}

function gestureTextEn(reason, position) {
  if (reason === 'play') return 'resumed playback';
  if (reason === 'pause') return 'paused playback';
  return `jumped to ${formatPlaybackTime(position)}`;
}

// Contraire : défaire ce que l'autre vient de faire, ou sauter ailleurs que lui.
function isContraryGesture(previous, next) {
  return (previous === 'pause' && next === 'play')
    || (previous === 'play' && next === 'pause')
    || (previous === 'seek' && next === 'seek');
}

function buildRoomInfo(roomId, room) {
  return {
    id: roomId,
    code: room.code,
    hostId: room.hostId,
    maxParticipants: room.maxParticipants,
    isPublic: !!room.isPublic,
    syncMode: room.syncMode || 'classic',
    chatEnabled: room.chatEnabled !== false,
    controlMode: room.controlMode,
    coHosts: room.coHosts,
    media: room.media,
    createdAt: room.createdAt,
    participants: room.participants
  };
}

// Places gardées après une coupure : participantId -> { token, timer }. Hors de la
// room, envoyée telle quelle aux participants. `timer` nul : délai passé, le
// salon (Synchro) attend cette personne.
const awaySeats = new Map();

function tokenOf(participantId) {
  return (watchpartyIO.sockets.get(participantId)?.data.token ?? awaySeats.get(participantId)?.token) || null;
}

const isAway = (participant) => awaySeats.has(participant.id);
const isWaitedAway = (participant) => awaySeats.get(participant.id)?.timer === null;
const nobodyConnected = (room) => room.participants.every(isAway);

// La même personne sous une autre connexion : elle garde son rôle et son rang.
function moveSeat(room, from, to) {
  const swap = (id) => (id === from ? to : id);
  room.participants.forEach((p) => { p.id = swap(p.id); });
  room.hostId = swap(room.hostId);
  room.coHosts = room.coHosts.map(swap);
  room.pendingControlRequests.forEach((request) => { request.participantId = swap(request.participantId); });
  if (from in room.readyState) room.readyState[to] = room.readyState[from];
  delete room.readyState[from];
  if (room.lossless) {
    room.lossless.waitingFor = room.lossless.waitingFor.map(swap);
    room.lossless.apart = room.lossless.apart.map(swap);
  }
}

function forgetPosition(room, participantId) {
  if (!room.lossless) return;
  delete room.lossless.positions[participantId];
  delete room.lossless.drifts[participantId];
}

// Personne ne regarde plus : la lecture s'arrête là, et le salon ferme après 5 min.
function noteRoomEmpty(roomId, room) {
  const emptySince = Date.now();
  room.emptySince = emptySince;
  setTimeout(() => {
    if (watchpartyRooms.get(roomId) !== room || room.emptySince !== emptySince) return;
    watchpartyRooms.delete(roomId);
    console.log(`Room ${roomId} closed due to inactivity`);
  }, 5 * 60 * 1000);
}

// Départ pour de bon : « Quitter », exclusion, ou coupure que le salon n'attend pas.
function removeParticipant(roomId, r, participantId, { announce = true } = {}) {
  const leaving = r.participants.find((p) => p.id === participantId);
  if (!leaving) return;
  clearTimeout(awaySeats.get(participantId)?.timer);
  awaySeats.delete(participantId);
  r.participants = r.participants.filter((p) => p !== leaving);
  const wasWaited = r.lossless?.waitingFor.includes(participantId);
  if (r.lossless) r.lossless.waitingFor = r.lossless.waitingFor.filter((id) => id !== participantId);
  forgetPosition(r, participantId);

  if (nobodyConnected(r)) {
    r.participants.filter(isWaitedAway).forEach((p) => removeParticipant(roomId, r, p.id));
    if (!r.emptySince) noteRoomEmpty(roomId, r);
    return;
  }

  // L'hôte parti choisir le prochain contenu garde sa place : pas d'annonce de départ.
  const choosing = participantId === r.hostId && r.hostAwayUntil > Date.now();
  const leaveMessage = choosing || !announce ? null : systemMessage(r, `${leaving.nickname} a quitté la WatchParty.`, `${leaving.nickname} left the WatchParty.`);

  // Reassign host if needed — tout de suite, sauf si l'hôte est parti choisir
  // le prochain contenu : on attend alors la fin du délai qu'il a demandé.
  if (choosing) {
    const deadline = r.hostAwayUntil;
    setTimeout(() => {
      const still = watchpartyRooms.get(roomId);
      // Revenu, ou reparti avec un nouveau délai : rien à faire.
      if (!still || still.hostAwayUntil !== deadline || nobodyConnected(still)) return;
      still.hostAwayUntil = 0;
      promoteOldestParticipant(roomId, still);
      watchpartyIO.to(roomId).emit('room:participants', still.participants);
      emitRoomInfo(roomId, still);
    }, deadline - Date.now());
  } else if (participantId === r.hostId) {
    promoteOldestParticipant(roomId, r);
  }

  watchpartyIO.to(roomId).emit('room:participants', r.participants);
  if (leaveMessage) watchpartyIO.to(roomId).emit('room:chat', leaveMessage);
  emitRoomInfo(roomId, r);
  if (wasWaited && r.syncMode === 'lossless') {
    emitLosslessState(roomId, r);
    maybeResumeLossless(roomId, r);
  }
}

// Coupure non voulue : la place est gardée, puis le salon attend (Synchro) ou continue.
function keepSeat(roomId, r, participant, token, graceMs) {
  const { id } = participant;
  participant.isActive = false;
  forgetPosition(r, id);
  awaySeats.set(id, { token, timer: setTimeout(() => seatExpired(roomId, r, id), graceMs) });
  if (nobodyConnected(r)) noteRoomEmpty(roomId, r);
  watchpartyIO.to(roomId).emit('room:participants', r.participants);
}

function seatExpired(roomId, r, id) {
  if (watchpartyRooms.get(roomId) !== r) {
    awaySeats.delete(id);
    return;
  }
  if (r.syncMode !== 'lossless' || isLosslessExcluded(r, id) || losslessState(r).apart.includes(id) || nobodyConnected(r)) {
    removeParticipant(roomId, r, id);
    return;
  }
  awaySeats.get(id).timer = null;
  // Sans hôte connecté, personne ne pourrait commander ni cesser d'attendre.
  if (id === r.hostId) {
    promoteOldestParticipant(roomId, r);
    watchpartyIO.to(roomId).emit('room:participants', r.participants);
    emitRoomInfo(roomId, r);
  }
  startLosslessWait(roomId, r, id, { away: true });
}

// Tous les participants restants sont authentifiés (ils ont présenté un token
// valide de cette room), la promotion du plus ancien reste donc confinée aux
// membres légitimes.
function promoteOldestParticipant(roomId, room) {
  const newHost = room.participants.filter((p) => !isAway(p)).sort((a, b) => a.joinedAt - b.joinedAt)[0];
  room.participants.forEach((p) => { p.isHost = false; });
  room.hostId = newHost.id; newHost.isHost = true;
  emitSystemMessage(roomId, room, `${newHost.nickname} est maintenant l'hôte de la WatchParty.`, `${newHost.nickname} is now the host of the WatchParty.`);
  noteLosslessHostChange(roomId, room);
}

function emitRoomInfo(roomId, room) {
  watchpartyIO.to(roomId).emit('room:info', buildRoomInfo(roomId, room));
}

function emitControlState(roomId, room) {
  watchpartyIO.to(roomId).emit('control:state', {
    controlMode: room.controlMode,
    coHosts: room.coHosts,
    pendingRequests: room.pendingControlRequests
  });
}

// Heure d'un nouvel ordre planifié, toujours après le précédent : si le délai
// raccourcit (le plus lent est parti), un ordre ne doit pas passer avant celui
// donné juste avant lui.
function nextScheduledAt(room, now) {
  const scheduledAt = Math.max(now + scheduleDelayMs(room), (room.lastScheduledAt || 0) + 1);
  room.lastScheduledAt = scheduledAt;
  return scheduledAt;
}

const SYNC_MODES = ['classic', 'pro', 'lossless'];
// Fluide (`pro`) et Synchro (`lossless`) passent par le moteur des clients :
// horloge calibrée, ordres planifiés. La référence du salon y est le serveur,
// qui extrapole la lecture depuis le dernier geste, et non le lecteur de l'hôte.
const usesSyncEngine = (mode) => mode === 'pro' || mode === 'lossless';
// Vitesses que propose le lecteur : de 0,25× à 3×, par pas de 0,25.
const isPlayerRate = (rate) => typeof rate === 'number' && rate >= 0.25 && rate <= 3 && Number.isInteger(rate * 4);

// Fluide laisse chacun jusqu'à 5 s du salon : une lecture ou une pause part de
// la position du salon, pas de celle de son auteur, sinon un auteur en retard
// ramènerait tout le monde en arrière. À moins d'une seconde du salon, l'auteur
// garde l'image exacte où il a cliqué. La comparaison se fait à l'heure du clic :
// réception moins la moitié de l'aller-retour de l'auteur.
const FLUID_GESTURE_TOLERANCE_SECONDS = 1;

function fluidGesturePosition(room, socket, authorPosition, receivedAt) {
  const rttMs = typeof socket.data.rttMs === 'number' ? socket.data.rttMs : 0;
  const roomPosition = playbackPositionAt(room.playbackState, receivedAt - rttMs / 2);
  return Math.abs(authorPosition - roomPosition) <= FLUID_GESTURE_TOLERANCE_SECONDS ? authorPosition : roomPosition;
}

// Modes à moteur : un geste part en ordre planifié à tout le salon, son auteur
// compris, pour la même heure serveur. La lecture du salon n'avance qu'à partir
// de cette heure.
function scheduleForRoom(roomId, room, action, { isPlaying, position }, updatedBy) {
  const now = Date.now();
  const scheduledAt = nextScheduledAt(room, now);
  room.playbackState = { isPlaying, position, updatedAt: scheduledAt, updatedBy, playbackRate: room.playbackState.playbackRate || 1 };
  // Relu en classique si l'hôte y repasse dans la foulée.
  room.lastPlaybackAction = { by: updatedBy, at: now };
  watchpartyIO.to(roomId).emit('playback:state', room.playbackState);
  watchpartyIO.to(roomId).emit('playback:schedule', { action, position, scheduledAt, serverNow: now, updatedBy });
  return scheduledAt;
}

function nicknameOf(room, id) {
  return room.participants.find((p) => p.id === id)?.nickname || 'un participant';
}

// Geste accepté : il sert de référence contre les gestes croisés et, en mode
// démocratique où tout le monde commande, il est signé dans le chat, sauf si
// l'hôte l'a coupé.
function acceptGesture(roomId, room, participantId, reason, position, { sign = true } = {}) {
  const nickname = nicknameOf(room, participantId);
  room.lastGesture = { by: participantId, nickname, reason, position, at: Date.now() };
  if (sign && room.controlMode === 'democratic' && room.chatEnabled !== false) {
    emitSystemMessage(roomId, room, `${GESTURE_EMOJIS[reason]} ${nickname} ${gestureText(reason, position, true)}`, `${GESTURE_EMOJIS[reason]} ${nickname} ${gestureTextEn(reason, position)}`);
  }
}

// --- Mode « Synchro » (`lossless`) ---
// Personne ne saute de passage : le salon s'arrête pour qui prend du retard et
// repart quand tout le monde est prêt. À la reprise, le plus en retard repart à
// l'heure prévue et chacun des autres attend exactement son avance sur lui.
// Chaque attente et chaque reprise sont annoncées dans le chat.

// Laisse aux participants le temps de donner leur position d'arrêt.
const LOSSLESS_RESUME_MIN_DELAY_MS = 1000;
const LOSSLESS_MAX_GUEST_REWIND_SECONDS = 60;
// Plus courte, une attente à la reprise n'est pas annoncée.
const LOSSLESS_ANNOUNCE_MIN_SECONDS = 0.5;
// Délai entre la fin d'une attente et la suivante pour un même participant :
// sans lui, une alternance retard / prêt remplirait le chat de pauses et reprises.
// Un vrai retard est redit par son lecteur et finit par passer.
const LOSSLESS_WAIT_COOLDOWN_MS = 3000;
// Avance chargée exigée pour repartir : 3 s, doublée à partir de la deuxième
// attente causée dans la fenêtre, jusqu'à 24 s. Qui bloque souvent le salon
// charge plus avant.
const LOSSLESS_READY_BUFFER_SECONDS = 3;
const LOSSLESS_READY_BUFFER_MAX_SECONDS = 24;
const LOSSLESS_WAITS_WINDOW_MS = 2 * 60 * 1000;
// Tableau des écarts de l'hôte : au plus un envoi par seconde. Un écart que la
// page ne redit plus (toutes les 2 s) ne vaut plus.
const SYNC_PANEL_INTERVAL_MS = 1000;
const SYNC_DRIFT_STALE_MS = 6000;
const losslessResumeTimers = new Map();
const syncPanelTimers = new Map();

function losslessState(room) {
  if (!room.lossless) {
    room.lossless = {
      // participants dont le retard arrête le salon ; qui a disparu reste attendu
      waitingFor: room.syncMode === 'lossless' ? room.participants.filter(isWaitedAway).map((p) => p.id) : [],
      excludedTokens: [],   // jetons des participants que le salon n'attend plus (tient après un rechargement)
      positions: {},        // participantId -> { position, at, ready } : position d'arrêt, vidéo prête
      waitEndedAt: {},      // jeton -> fin de sa dernière attente (tient après un rechargement)
      furthest: 0,          // lecture la plus avancée depuis le dernier geste : borne le retour en arrière des invités
      pausedAt: 0,          // dernière pause ou dernier saut : les positions d'avant ne valent plus
      autoPaused: false,    // pause décidée par le serveur pour attendre quelqu'un
      resumeWhenReady: false, // lecture demandée pendant une attente
      waitsByToken: {},     // jeton -> heures des attentes causées (tient après un rechargement)
      apart: [],            // participants en pause pour eux seuls : jamais attendus
      drifts: {},           // participantId -> { seconds, at } : dernier écart donné par sa page
      panelSentAt: 0        // dernier envoi du tableau des écarts
    };
  }
  return room.lossless;
}

function isLosslessExcluded(room, participantId) {
  const token = tokenOf(participantId);
  return !!token && losslessState(room).excludedTokens.includes(token);
}

// Attentes causées par un participant dans la fenêtre, comptées par jeton :
// recharger la page ne remet pas le compteur à zéro.
function recentWaitCount(room, participantId, now) {
  const times = losslessState(room).waitsByToken[tokenOf(participantId)] || [];
  return times.filter((at) => now - at < LOSSLESS_WAITS_WINDOW_MS).length;
}

function noteLosslessWaitCaused(room, participantId) {
  const token = tokenOf(participantId);
  if (!token) return;
  const now = Date.now();
  const { waitsByToken } = losslessState(room);
  for (const [key, times] of Object.entries(waitsByToken)) {
    const fresh = times.filter((at) => now - at < LOSSLESS_WAITS_WINDOW_MS);
    if (fresh.length > 0) waitsByToken[key] = fresh;
    else delete waitsByToken[key];
  }
  (waitsByToken[token] ||= []).push(now);
}

function readyBufferSeconds(waits) {
  if (waits === 0) return LOSSLESS_READY_BUFFER_SECONDS;
  return Math.min(LOSSLESS_READY_BUFFER_MAX_SECONDS, LOSSLESS_READY_BUFFER_SECONDS * 2 ** (waits - 1));
}

// Devenir hôte lève pour de bon le « ne plus attendre » : sinon, l'hôte d'origine
// revenu, il serait de nouveau ignoré alors que le salon l'attend peut-être.
// Chacun reçoit la liste à jour (qui est attendu, qui ne l'est plus).
function noteLosslessHostChange(roomId, room) {
  if (!room.lossless) return;
  const token = tokenOf(room.hostId);
  const state = losslessState(room);
  state.excludedTokens = state.excludedTokens.filter((excluded) => excluded !== token);
  if (room.syncMode === 'lossless') emitLosslessState(roomId, room);
}

function clearLosslessResume(roomId) {
  const timer = losslessResumeTimers.get(roomId);
  if (timer) clearTimeout(timer);
  losslessResumeTimers.delete(roomId);
}

function listNames(names, and = 'et') {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}` : names[0] || '';
}

function losslessPayload(room) {
  const state = losslessState(room);
  const now = Date.now();
  // Seulement les exigences relevées : les autres gardent celle par défaut.
  const readyBuffers = {};
  for (const participant of room.participants) {
    const seconds = readyBufferSeconds(recentWaitCount(room, participant.id, now));
    if (seconds > LOSSLESS_READY_BUFFER_SECONDS) readyBuffers[participant.id] = seconds;
  }
  return {
    waitingFor: state.waitingFor.map((id) => ({ id, nickname: nicknameOf(room, id) })),
    excluded: room.participants.filter((p) => isLosslessExcluded(room, p.id)).map((p) => p.id),
    readyBuffers
  };
}

function emitLosslessState(roomId, room) {
  watchpartyIO.to(roomId).emit('lossless:state', losslessPayload(room));
  requestSyncPanel(roomId, room);
}

// Repart d'un état vide, envoyé à tous.
function resetLossless(roomId, room) {
  room.lossless = null;
  clearLosslessResume(roomId);
  emitLosslessState(roomId, room);
}

// Tableau des écarts, réservé à l'hôte et aux co-hôtes : qui est en retard de
// combien, qui fait attendre le salon et combien de fois récemment.
function syncPanelPayload(room) {
  const state = losslessState(room);
  const now = Date.now();
  return {
    participants: room.participants.map((participant) => {
      const drift = state.drifts[participant.id];
      return {
        id: participant.id,
        nickname: participant.nickname,
        drift: drift && now - drift.at < SYNC_DRIFT_STALE_MS ? drift.seconds : null,
        waiting: state.waitingFor.includes(participant.id),
        ready: state.positions[participant.id]?.ready !== false,
        waits: recentWaitCount(room, participant.id, now),
        excluded: isLosslessExcluded(room, participant.id)
      };
    })
  };
}

function emitSyncPanel(room) {
  losslessState(room).panelSentAt = Date.now();
  const payload = syncPanelPayload(room);
  room.participants
    .filter((p) => p.id === room.hostId || room.coHosts.includes(p.id))
    .forEach((p) => watchpartyIO.sockets.get(p.id)?.emit('sync:panel', payload));
}

// Envoie le tableau tout de suite, ou à la fin de la seconde en cours : le
// dernier changement part toujours, sans dépasser un envoi par seconde.
function requestSyncPanel(roomId, room) {
  if (room.syncMode !== 'lossless' || syncPanelTimers.has(roomId)) return;
  const wait = losslessState(room).panelSentAt + SYNC_PANEL_INTERVAL_MS - Date.now();
  if (wait <= 0) {
    emitSyncPanel(room);
    return;
  }
  syncPanelTimers.set(roomId, setTimeout(() => {
    syncPanelTimers.delete(roomId);
    if (watchpartyRooms.get(roomId) !== room || room.syncMode !== 'lossless') return;
    emitSyncPanel(room);
  }, wait));
}

// Une pause voulue (geste, minuteur, vote) annule la reprise automatique ; celle
// du serveur la prévoit. Les positions d'arrêt reçues avant ne valent plus.
function noteLosslessPause(roomId, room, { auto }) {
  if (room.syncMode !== 'lossless') return;
  const state = losslessState(room);
  state.pausedAt = Date.now();
  state.autoPaused = auto;
  if (!auto) {
    state.furthest = 0;
    state.resumeWhenReady = false;
    clearLosslessResume(roomId);
  }
}

const canCommand = (room, participantId) => participantId === room.hostId
  || room.coHosts.includes(participantId)
  || room.controlMode === 'democratic';

// Relance le salon depuis la position du participant le plus en retard. Le
// lecteur de chacun repart quand cette lecture atteint sa propre position.
function resumeLossless(roomId, room, actorId, actorPosition) {
  const now = Date.now();
  const state = losslessState(room);
  const roomPosition = playbackPositionAt(room.playbackState, now);
  state.furthest = Math.max(state.furthest, roomPosition);
  const stops = [];
  let commandStop = null;
  for (const participant of room.participants) {
    if (isLosslessExcluded(room, participant.id)) continue;
    const stop = participant.id === actorId && actorPosition !== null
      ? { position: actorPosition, at: now }
      : state.positions[participant.id];
    if (!stop || stop.position === null || stop.at < state.pausedAt) continue;
    // Le salon s'arrête bien avant un tel retard : sans les commandes, personne ne
    // le ramène plus loin en arrière, même en plusieurs attentes.
    if (canCommand(room, participant.id)) commandStop = Math.min(commandStop ?? Infinity, stop.position);
    else if (state.furthest - stop.position > LOSSLESS_MAX_GUEST_REWIND_SECONDS) continue;
    stops.push({ nickname: participant.nickname, position: stop.position });
  }
  // Sans position de qui commande, les invités ne font pas non plus avancer le salon.
  const start = Math.min(...stops.map((stop) => stop.position), ...(commandStop === null ? [roomPosition] : []));
  // Un retard de qui commande déplace le salon pour de bon : la borne le suit.
  if (commandStop !== null) state.furthest -= Math.max(0, roomPosition - commandStop);
  state.autoPaused = false;
  state.resumeWhenReady = false;
  clearLosslessResume(roomId);
  scheduleForRoom(roomId, room, 'play', { isPlaying: true, position: start }, actorId);
  return stops.map((stop) => ({ nickname: stop.nickname, delay: (stop.position - start) / room.playbackState.playbackRate }));
}

// « Paul tout de suite, Marie dans 2 s, Léo dans 4,5 s. », ou rien sans attente.
function describeLosslessResume(offsets, english = false) {
  const waits = offsets
    .filter((offset) => offset.delay >= LOSSLESS_ANNOUNCE_MIN_SECONDS)
    .sort((a, b) => a.delay - b.delay);
  if (waits.length === 0) return '';
  const first = offsets.filter((offset) => offset.delay < LOSSLESS_ANNOUNCE_MIN_SECONDS).map((offset) => offset.nickname);
  const parts = first.length > 0 ? [english ? `${listNames(first, 'and')} right away` : `${listNames(first)} tout de suite`] : [];
  waits.forEach((offset) => {
    const seconds = String(Math.round(offset.delay * 10) / 10);
    parts.push(english ? `${offset.nickname} in ${seconds} s` : `${offset.nickname} dans ${seconds.replace('.', ',')} s`);
  });
  return ` ${parts.join(', ')}.`;
}

// Reprise automatique, une fois que plus personne n'est attendu.
function maybeResumeLossless(roomId, room) {
  const state = losslessState(room);
  const shouldResume = () => !nobodyConnected(room)
    && state.waitingFor.length === 0
    && (state.autoPaused || state.resumeWhenReady)
    && !room.playbackState.isPlaying;
  if (!shouldResume() || losslessResumeTimers.has(roomId)) return;
  // La pause part à l'heure prévue, puis les positions d'arrêt reviennent : au
  // moins deux fois le délai des ordres, et jamais moins d'une seconde.
  const minDelay = Math.max(LOSSLESS_RESUME_MIN_DELAY_MS, 2 * scheduleDelayMs(room));
  const delay = Math.max(0, state.pausedAt + minDelay - Date.now());
  losslessResumeTimers.set(roomId, setTimeout(() => {
    losslessResumeTimers.delete(roomId);
    if (watchpartyRooms.get(roomId) !== room || room.syncMode !== 'lossless') return;
    if (!shouldResume()) return;
    const unready = waitForUnready(room);
    if (unready.length > 0) {
      emitSystemMessage(roomId, room, `⏳ Le salon attend encore ${listNames(unready.map((p) => p.nickname))}.`,
        `⏳ The room is still waiting for ${listNames(unready.map((p) => p.nickname), 'and')}.`);
      emitLosslessState(roomId, room);
      return;
    }
    const offsets = resumeLossless(roomId, room, null, null);
    emitSystemMessage(roomId, room, `▶️ Reprise : tout le monde est prêt.${describeLosslessResume(offsets)}`,
      `▶️ Resuming: everyone is ready.${describeLosslessResume(offsets, true)}`);
  }, delay));
}

// Pause minutée : au bout du temps, le salon repart tout seul. Minuteries hors du
// salon, qui se sauvegarde sur le disque.
const pauseTimeouts = new Map();

function clearPauseTimer(roomId, room) {
  clearTimeout(pauseTimeouts.get(roomId));
  pauseTimeouts.delete(roomId);
  room.pauseTimer = null;
}

// Fin de la pause minutée, au bout du temps ou annulée.
function resumeFromPause(roomId, room, text, textEn) {
  clearPauseTimer(roomId, room);
  if (room.playbackState.isPlaying || nobodyConnected(room)) return;
  if (room.syncMode === 'lossless') {
    // Comme toute reprise en Synchro : quand tout le monde est prêt.
    losslessState(room).resumeWhenReady = true;
    maybeResumeLossless(roomId, room);
    return;
  }
  const now = Date.now();
  const position = playbackPositionAt(room.playbackState, now);
  if (usesSyncEngine(room.syncMode)) {
    scheduleForRoom(roomId, room, 'play', { isPlaying: true, position }, null);
  } else {
    room.playbackState = { isPlaying: true, position, updatedAt: now, updatedBy: null };
    room.lastPlaybackAction = { by: null, at: now };
    watchpartyIO.to(roomId).emit('playback:state', room.playbackState);
  }
  emitSystemMessage(roomId, room, text, textEn);
}

function startPauseTimer(roomId, room, duration, startedBy, pausedBy) {
  clearPauseTimer(roomId, room);
  room.pauseTimer = { endTime: Date.now() + duration * 1000, startedBy, duration };
  pausePlayback(roomId, room, pausedBy);
  watchpartyIO.to(roomId).emit('pause:timerStarted', room.pauseTimer);
  pauseTimeouts.set(roomId, setTimeout(() => {
    if (watchpartyRooms.get(roomId) !== room) return;
    resumeFromPause(roomId, room, '▶️ Fin de la pause : la lecture reprend.', '▶️ Break over: playback resumes.');
  }, duration * 1000));
}

// `away` : disparu. Ce n'est pas une vidéo qui charge mal : ni délai entre deux
// attentes, ni avance chargée relevée.
function startLosslessWait(roomId, room, participantId, { away = false } = {}) {
  const state = losslessState(room);
  if (state.waitingFor.includes(participantId)) return;
  if (!away && Date.now() - (state.waitEndedAt[tokenOf(participantId)] || 0) < LOSSLESS_WAIT_COOLDOWN_MS) return;
  state.waitingFor.push(participantId);
  // Compté avant l'envoi de l'état : son exigence d'avance chargée part avec.
  if (!away) noteLosslessWaitCaused(room, participantId);
  const name = nicknameOf(room, participantId);
  if (room.playbackState.isPlaying) {
    pausePlayback(roomId, room, null, { auto: true });
    emitSystemMessage(roomId, room, `⏳ Pause automatique : le salon attend ${name}.`, `⏳ Automatic pause: the room is waiting for ${name}.`);
  } else {
    emitSystemMessage(roomId, room, `⏳ Le salon attend ${state.waitingFor.length > 1 ? 'aussi ' : ''}${name}.`,
      `⏳ The room is ${state.waitingFor.length > 1 ? 'also ' : ''}waiting for ${name}.`);
  }
  emitLosslessState(roomId, room);
}

// Avant de repartir, le salon attend aussi qui n'a pas encore sa vidéo prête
// (arrivée, saut) : sinon il partirait sans lui. Rend ceux ajoutés à l'attente.
function waitForUnready(room) {
  const state = losslessState(room);
  const unready = room.participants.filter((p) => state.positions[p.id]?.ready === false
    && !state.waitingFor.includes(p.id) && !isLosslessExcluded(room, p.id));
  unready.forEach((p) => {
    state.waitingFor.push(p.id);
    // Une attente comme une autre : qui n'est jamais prêt à la reprise charge plus avant.
    noteLosslessWaitCaused(room, p.id);
  });
  return unready;
}

function stopLosslessWait(roomId, room, participantId) {
  const state = losslessState(room);
  const index = state.waitingFor.indexOf(participantId);
  if (index === -1) return;
  state.waitingFor.splice(index, 1);
  state.waitEndedAt[tokenOf(participantId)] = Date.now();
  emitLosslessState(roomId, room);
  maybeResumeLossless(roomId, room);
}

watchpartyIO.on('connection', (socket) => {
  const roomId = sanitizeString(socket.handshake.query.roomId, 64);
  const nickname = sanitizeNickname(socket.handshake.query.nickname);
  const token = sanitizeString(socket.handshake.query.token, 256);

  if (!roomId || !watchpartyRooms.has(roomId)) {
    socket.emit('error', { message: 'Invalid room ID' });
    socket.disconnect();
    return;
  }

  const room = watchpartyRooms.get(roomId);

  // Un roomId seul ne suffit plus : il faut un token délivré par
  // POST /create (hôte) ou POST /join (membre). Sans ça, toute personne
  // connaissant l'identifiant pouvait entrer dans n'importe quelle room privée.
  const role = resolveRoomRole(room, token);
  if (!role) {
    socket.emit('error', { message: 'Unauthorized: missing or invalid room token' });
    socket.disconnect();
    return;
  }

  // Place gardée pendant que l'hôte choisit le prochain contenu : elle revient au
  // porteur du token qui l'a demandée, hôte d'origine comme invité promu.
  const placeReserved = room.hostAwayUntil > Date.now();
  const backFromChoosing = placeReserved && typeof room.hostAwayToken === 'string'
    && safeCompare(token, room.hostAwayToken);
  // La place gardée n'est libre que si son porteur est parti : encore connecté
  // (autre onglet), il passe par la limite de places, sinon il la dépasserait à volonté.
  const seat = room.participants.find((p) => awaySeats.get(p.id)?.token === token);
  const backToFreeSeat = seat || backFromChoosing
    && !room.participants.some((p) => tokenOf(p.id) === token);

  // Place gardée après une coupure : elle est à cette personne.
  // La capacité n'était vérifiée que dans POST /join, donc contournable en se
  // connectant directement au socket.
  if (role !== 'host' && !backToFreeSeat && room.participants.length >= room.maxParticipants) {
    socket.emit('error', { message: 'This WatchParty is full.' });
    socket.disconnect();
    return;
  }

  socket.data.role = role;
  socket.data.token = token;
  socket.data.lastSeenAt = Date.now();
  socket.conn.on('packet', () => { socket.data.lastSeenAt = Date.now(); });
  socket.join(roomId);

  // Personne ne regardait : la lecture reprend là où le dernier parti l'a laissée.
  if (room.emptySince) {
    room.playbackState = { ...room.playbackState, updatedAt: room.playbackState.updatedAt + Date.now() - room.emptySince };
    room.emptySince = null;
  }

  // L'hôte est celui qui détient le hostToken, plus « le premier socket arrivé » :
  // cette règle permettait de voler la room en se connectant avant son créateur.
  // Exception : un salon que son hôte a quitté sans place gardée (tous partis en
  // même temps) revient au premier arrivé, sinon plus personne ne le pilote.
  const hostGone = room.hostId !== null && !placeReserved
    && !room.participants.some((p) => p.id === room.hostId);
  const isHost = role === 'host' || backFromChoosing || hostGone || seat?.id === room.hostId;
  if (isHost) {
    room.hostId = socket.id;
    room.hostAwayUntil = 0;
    room.hostAwayToken = null;
    // L'invité promu pendant l'absence de l'hôte rend sa place.
    room.participants.forEach((p) => { p.isHost = false; });
  }

  if (seat) {
    clearTimeout(awaySeats.get(seat.id).timer);
    awaySeats.delete(seat.id);
    moveSeat(room, seat.id, socket.id);
    // Synchro : le lecteur qui a redémarré reprend là où il était, le salon l'attend.
    socket.emit('seat:returned');
  }
  const participant = {
    id: socket.id,
    nickname,
    isHost,
    isActive: true,
    joinedAt: seat?.joinedAt ?? Date.now()
  };
  if (seat) Object.assign(seat, participant);
  else room.participants.push(participant);

  // Emit room info + participants
  emitRoomInfo(roomId, room);
  watchpartyIO.to(roomId).emit('room:participants', room.participants);
  // Send control state and ready state to the new participant
  (seat ? watchpartyIO.to(roomId) : socket).emit('control:state', {
    controlMode: room.controlMode,
    coHosts: room.coHosts,
    pendingRequests: room.pendingControlRequests
  });
  socket.emit('ready:state', room.readyState);
  if (isHost) noteLosslessHostChange(roomId, room);
  else if (seat && room.syncMode === 'lossless') emitLosslessState(roomId, room);
  else if (room.syncMode === 'lossless') socket.emit('lossless:state', losslessPayload(room));

  // System join message. Hôte de retour avec le contenu choisi : sa place était
  // gardée, le salon n'a rien vu partir.
  if (!backFromChoosing && !seat) emitSystemMessage(roomId, room, `${participant.nickname} a rejoint la WatchParty.`, `${participant.nickname} joined the WatchParty.`);
  if (hostGone && role !== 'host') emitSystemMessage(roomId, room, `${participant.nickname} est maintenant l'hôte de la WatchParty.`, `${participant.nickname} is now the host of the WatchParty.`);

  // Send current playback state + chat history + pause timer
  socket.emit('room:playback', room.playbackState);
  if (room.pauseTimer && room.pauseTimer.endTime > Date.now()) {
    socket.emit('pause:timerStarted', room.pauseTimer);
  }
  room.messages.filter(m => !m.deleted).forEach(m => socket.emit('room:chat', m));

  // Chat
  socket.on('chat:message', (data) => {
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (r.chatEnabled === false && socket.id !== r.hostId) return;
    const me = r.participants.find(p => p.id === socket.id);
    if (!me) return;
    const text = sanitizeString(data?.text, MAX_CHAT_LENGTH);
    if (!text) return;
    const msg = pushMessage(r, {
      id: uuidv4(),
      senderId: socket.id,
      senderNickname: me.nickname,
      text,
      timestamp: Date.now(),
      type: 'chat'
    });
    watchpartyIO.to(roomId).emit('room:chat', msg);
  });

  // Host, co-host, or democratic mode
  const canControlPlayback = (r) => canCommand(r, socket.id);

  // Vitesse commune des modes à moteur. L'état part daté d'avance, comme un ordre
  // planifié : d'ici là, chacun garde l'ancienne vitesse.
  socket.on('playback:setRate', (payload) => {
    const r = watchpartyRooms.get(roomId);
    if (!r || !usesSyncEngine(r.syncMode) || !canControlPlayback(r)) return;
    const rate = payload?.rate;
    if (!isPlayerRate(rate) || rate === r.playbackState.playbackRate) return;
    const scheduledAt = nextScheduledAt(r, Date.now());
    r.playbackState = {
      ...r.playbackState,
      position: playbackPositionAt(r.playbackState, scheduledAt),
      updatedAt: scheduledAt,
      updatedBy: socket.id,
      playbackRate: rate
    };
    watchpartyIO.to(roomId).emit('playback:state', r.playbackState);
    if (r.controlMode === 'democratic' && r.chatEnabled !== false) {
      emitSystemMessage(roomId, r, `⏩ ${nicknameOf(r, socket.id)} a mis la vitesse à ${String(rate).replace('.', ',')}×`,
        `⏩ ${nicknameOf(r, socket.id)} set the speed to ${rate}×`);
    }
  });

  socket.on('playback:update', (data, ack) => {
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    // L'auteur d'un geste attend cette réponse et ignore jusque-là les états
    // relayés avant que son geste soit traité. Accepté, son lecteur est déjà dans
    // l'état du salon ; refusé, il reçoit l'état à rejoindre.
    const settle = () => {
      if (typeof ack === 'function') ack();
    };
    if (!canControlPlayback(r)) {
      settle();
      socket.emit('playback:state', currentPlaybackState(r.playbackState, Date.now()));
      return;
    }

    const position = sanitizeNumber(data?.position);
    const playbackUpdate = {
      isPlaying: data?.isPlaying === true,
      position: position === null ? 0 : position,
      updatedAt: Date.now(),
      updatedBy: socket.id
    };
    const reason = ['play', 'pause', 'seek', 'heartbeat', 'ended'].includes(data?.reason)
      ? data.reason
      : 'heartbeat';
    // Pause minutée : le salon repart au bout du temps ou quand on l'annule, pas
    // d'un geste. L'auteur est remis dans l'état du salon.
    if (r.pauseTimer && r.pauseTimer.endTime > playbackUpdate.updatedAt) {
      settle();
      if (reason !== 'heartbeat') socket.emit('playback:state', currentPlaybackState(r.playbackState, playbackUpdate.updatedAt));
      return;
    }
    const engine = usesSyncEngine(r.syncMode);
    // Modes à moteur : pas de battement. La lecture du salon est celle des gestes
    // et des reprises, que chacun suit, hôte compris.
    if (engine && reason === 'heartbeat') return settle();

    // Gestes croisés : l'auteur n'avait pas encore reçu celui d'une autre personne.
    // Il est remis dans l'état du salon et, s'il défaisait ce geste, on lui dit qui
    // vient de faire quoi (à lui seul). L'hôte passe toujours : un participant qui
    // enchaîne les gestes ne peut pas le bloquer.
    const last = r.lastGesture;
    if (PLAYBACK_GESTURES.includes(reason) && last && last.by !== socket.id && socket.id !== r.hostId
      && playbackUpdate.updatedAt - last.at < CROSSED_GESTURE_MS) {
      settle();
      socket.emit('playback:state', currentPlaybackState(r.playbackState, playbackUpdate.updatedAt));
      if (r.controlMode === 'democratic' && isContraryGesture(last.reason, reason)) {
        socket.emit('room:chat', buildSystemMessage(
          `${last.nickname} ${gestureText(last.reason, last.position, false)}.`, `${last.nickname} just ${gestureTextEn(last.reason, last.position)}.`,
        ));
      }
      return;
    }

    if (engine) {
      // Réponse d'abord : l'auteur ignore ce qui arrive avant elle, et l'ordre
      // planifié lui est destiné comme aux autres.
      settle();
      const lossless = r.syncMode === 'lossless' ? losslessState(r) : null;
      if (reason === 'ended') {
        // Fin de la vidéo chez l'auteur : les autres vont jusqu'au bout de la leur
        // au lieu de s'arrêter là où ils en sont.
        noteLosslessPause(roomId, r, { auto: false });
        // Relu en classique si l'hôte y repasse dans la foulée.
        r.lastPlaybackAction = { by: socket.id, at: playbackUpdate.updatedAt };
        r.playbackState = { ...playbackUpdate, playbackRate: r.playbackState.playbackRate };
        return;
      }
      if (reason === 'play') {
        // L'auteur attend l'ordre planifié comme les autres. Salon déjà en
        // lecture, il n'y a rien à décider : il reçoit où en est le salon.
        if (r.playbackState.isPlaying) {
          socket.emit('playback:state', currentPlaybackState(r.playbackState, playbackUpdate.updatedAt));
          return;
        }
        if (lossless) {
          // La reprise part de la position du plus en retard.
          acceptGesture(roomId, r, socket.id, reason, playbackUpdate.position, { sign: false });
          if (waitForUnready(r).length > 0) emitLosslessState(roomId, r);
          const name = nicknameOf(r, socket.id);
          if (lossless.waitingFor.length > 0) {
            lossless.resumeWhenReady = true;
            socket.emit('playback:state', currentPlaybackState(r.playbackState, playbackUpdate.updatedAt));
            const names = lossless.waitingFor.map((id) => nicknameOf(r, id));
            emitSystemMessage(roomId, r, `⏳ ${name} relance la lecture : le salon attend encore ${listNames(names)}.`,
              `⏳ ${name} resumes playback: the room is still waiting for ${listNames(names, 'and')}.`);
            return;
          }
          const offsets = resumeLossless(roomId, r, socket.id, playbackUpdate.position);
          const description = describeLosslessResume(offsets);
          const descriptionEn = describeLosslessResume(offsets, true);
          // Démocratie : l'annonce de la reprise porte la signature, sans second message.
          if (r.controlMode === 'democratic') {
            emitSystemMessage(roomId, r, `▶️ ${name} a relancé la lecture${description ? `, reprise échelonnée :${description}` : ''}`,
              `▶️ ${name} resumed playback${descriptionEn ? `, staggered start:${descriptionEn}` : ''}`);
          } else if (description) {
            emitSystemMessage(roomId, r, `▶️ Reprise échelonnée :${description}`, `▶️ Staggered start:${descriptionEn}`);
          }
          return;
        }
        // Fluide : chacun repart à l'heure prévue, d'où il est.
        playbackUpdate.position = fluidGesturePosition(r, socket, playbackUpdate.position, playbackUpdate.updatedAt);
        scheduleForRoom(roomId, r, 'play', { isPlaying: true, position: playbackUpdate.position }, socket.id);
      } else if (reason === 'seek') {
        // Tout le salon saute au même endroit et repart de là à l'heure prévue,
        // l'auteur aussi, sinon il garderait l'avance du délai d'envoi. Un saut ne
        // lance ni n'arrête la lecture (l'auteur pouvait attendre sur place).
        const scheduledAt = scheduleForRoom(roomId, r, 'seek', {
          isPlaying: r.playbackState.isPlaying === true,
          position: playbackUpdate.position
        }, socket.id);
        if (lossless) {
          // Les positions d'arrêt sont à redonner, et une reprise en attente
          // repart de ce saut : chacun a le temps d'y être prêt.
          lossless.positions = {};
          lossless.furthest = 0;
          lossless.pausedAt = scheduledAt;
          if (losslessResumeTimers.has(roomId)) {
            clearLosslessResume(roomId);
            maybeResumeLossless(roomId, r);
          }
        }
      } else {
        noteLosslessPause(roomId, r, { auto: false });
        if (!lossless) playbackUpdate.position = fluidGesturePosition(r, socket, playbackUpdate.position, playbackUpdate.updatedAt);
        scheduleForRoom(roomId, r, 'pause', { isPlaying: false, position: playbackUpdate.position }, socket.id);
      }
      acceptGesture(roomId, r, socket.id, reason, playbackUpdate.position);
      return;
    }

    // Mode classique : le lecteur de l'hôte donne la référence par ses battements.
    if (reason === 'heartbeat') {
      // Un battement donne la position de l'hôte sans rien décider : il ne lance
      // ni n'arrête la lecture, et n'écrase pas une action qu'il n'a pas encore suivie.
      if (socket.id !== r.hostId) return;
      const action = r.lastPlaybackAction;
      if (action && action.by !== socket.id && playbackUpdate.updatedAt - action.at < HEARTBEAT_AFTER_ACTION_GRACE_MS) return;
      if (playbackUpdate.isPlaying !== r.playbackState.isPlaying) {
        // L'hôte ne suit plus le salon (geste perdu, reconnexion) : on le recale
        // au lieu de suivre son lecteur, sans le relancer à chaque battement.
        if (playbackUpdate.updatedAt - (r.lastHeartbeatResyncAt || 0) < HEARTBEAT_AFTER_ACTION_GRACE_MS) return;
        r.lastHeartbeatResyncAt = playbackUpdate.updatedAt;
        socket.emit('playback:state', currentPlaybackState(r.playbackState, playbackUpdate.updatedAt));
        return;
      }
    } else {
      r.lastPlaybackAction = { by: socket.id, at: playbackUpdate.updatedAt };
    }
    r.playbackState = playbackUpdate;
    // Broadcast aux autres clients (exclure le sender pour éviter la boucle de feedback)
    socket.to(roomId).emit('playback:state', playbackUpdate);
    settle();
    if (PLAYBACK_GESTURES.includes(reason)) acceptGesture(roomId, r, socket.id, reason, playbackUpdate.position);
  });

  // Control request from participant
  socket.on('control:request', () => {
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id === r.hostId || r.coHosts.includes(socket.id)) return; // Already has control
    const me = r.participants.find(p => p.id === socket.id);
    if (!me) return;
    // Check if already pending
    if (r.pendingControlRequests.some(req => req.participantId === socket.id)) return;
    r.pendingControlRequests.push({
      participantId: socket.id,
      nickname: me.nickname,
      requestedAt: Date.now()
    });
    // Notify host of request
    const hostSocket = watchpartyIO.sockets.get(r.hostId);
    if (hostSocket) {
      hostSocket.emit('control:requestReceived', { participantId: socket.id, nickname: me.nickname });
    }
    // Broadcast updated control state
    watchpartyIO.to(roomId).emit('control:state', {
      controlMode: r.controlMode,
      coHosts: r.coHosts,
      pendingRequests: r.pendingControlRequests
    });
  });

  // Host approves control request
  socket.on('control:approve', (payload) => {
    const { participantId } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return; // Only host can approve
    // Remove from pending
    r.pendingControlRequests = r.pendingControlRequests.filter(req => req.participantId !== participantId);
    // Add to co-hosts if not already
    if (!r.coHosts.includes(participantId)) {
      r.coHosts.push(participantId);
    }
    // Notify the participant
    const targetSocket = watchpartyIO.sockets.get(participantId);
    if (targetSocket) {
      targetSocket.emit('control:approved');
    }
    // System message
    const participant = r.participants.find(p => p.id === participantId);
    const systemMsg = systemMessage(r, `${participant?.nickname || 'Un participant'} peut maintenant contrôler la lecture.`,
      `${participant?.nickname || 'A participant'} can now control playback.`);
    watchpartyIO.to(roomId).emit('room:chat', systemMsg);
    // Broadcast updated control state
    watchpartyIO.to(roomId).emit('control:state', {
      controlMode: r.controlMode,
      coHosts: r.coHosts,
      pendingRequests: r.pendingControlRequests
    });
  });

  // Host denies control request
  socket.on('control:deny', (payload) => {
    const { participantId } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    r.pendingControlRequests = r.pendingControlRequests.filter(req => req.participantId !== participantId);
    const targetSocket = watchpartyIO.sockets.get(participantId);
    if (targetSocket) {
      targetSocket.emit('control:denied');
    }
    watchpartyIO.to(roomId).emit('control:state', {
      controlMode: r.controlMode,
      coHosts: r.coHosts,
      pendingRequests: r.pendingControlRequests
    });
  });

  // Host revokes control from co-host
  socket.on('control:revoke', (payload) => {
    const { participantId } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    r.coHosts = r.coHosts.filter(id => id !== participantId);
    const targetSocket = watchpartyIO.sockets.get(participantId);
    if (targetSocket) {
      targetSocket.emit('control:revoked');
    }
    watchpartyIO.to(roomId).emit('control:state', {
      controlMode: r.controlMode,
      coHosts: r.coHosts,
      pendingRequests: r.pendingControlRequests
    });
  });

  // Host toggles control mode
  socket.on('control:setMode', (payload) => {
    const { mode } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    if (mode === 'host-only' || mode === 'democratic') {
      r.controlMode = mode;
      const systemMsg = mode === 'democratic'
        ? systemMessage(r, '🎮 Mode démocratique activé - Tout le monde peut contrôler la lecture !', '🎮 Democratic mode on - Everyone can control playback!')
        : systemMessage(r, '🔒 Mode hôte activé - Seul l\'hôte contrôle la lecture.', '🔒 Host mode on - Only the host controls playback.');
      watchpartyIO.to(roomId).emit('room:chat', systemMsg);
      watchpartyIO.to(roomId).emit('control:state', {
        controlMode: r.controlMode,
        coHosts: r.coHosts,
        pendingRequests: r.pendingControlRequests
      });
    }
  });

  socket.on('sync:setMode', (payload) => {
    const { mode } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    if (!SYNC_MODES.includes(mode)) return;
    if (r.syncMode === mode) return;
    // Hors de Synchro, qui a disparu n'est plus attendu : il a quitté le salon.
    if (mode !== 'lossless') r.participants.filter(isWaitedAway).forEach((p) => removeParticipant(roomId, r, p.id));

    // Hors de Synchro, plus personne n'est attendu : la lecture arrêtée pour une attente repart.
    const { autoPaused, resumeWhenReady } = losslessState(r);
    r.syncMode = mode;
    emitSystemMessage(roomId, r, ...{
      pro: ['Mode « Fluide » activé par l’hôte : la lecture n’est jamais coupée, chacun rattrape le salon en douceur.',
        'The host switched to Smooth mode: playback never stops, everyone gently catches up with the room.'],
      lossless: ['Mode « Synchro » activé par l’hôte : le salon attend toujours la personne la plus en retard.',
        'The host switched to In sync mode: the room always waits for whoever is furthest behind.'],
      classic: ['Le mode de synchronisation classique a été réactivé par l’hôte.', 'The host switched back to Classic mode.']
    }[mode]);
    resetLossless(roomId, r);
    // Sans battement dans les modes à moteur : chacun part de la lecture du salon telle
    // qu'elle est. Sa vitesse passe d'un mode à moteur à l'autre ; le classique n'en a pas.
    r.playbackState = {
      ...currentPlaybackState(r.playbackState, Date.now()),
      playbackRate: usesSyncEngine(mode) ? r.playbackState.playbackRate || 1 : undefined
    };
    watchpartyIO.to(roomId).emit('playback:state', r.playbackState);
    watchpartyIO.to(roomId).emit('sync:modeChanged', {
      mode,
      changedBy: socket.id
    });
    if (autoPaused || resumeWhenReady) {
      scheduleForRoom(roomId, r, 'play', { isPlaying: true, position: playbackPositionAt(r.playbackState, Date.now()) }, null);
      emitSystemMessage(roomId, r, '▶️ Reprise : le salon n’attend plus personne.', '▶️ Resuming: the room is no longer waiting for anyone.');
    }
    emitRoomInfo(roomId, r);
  });

  socket.on('sync:probe', (payload) => {
    const { probeId, clientSentAt, rttMs } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const serverReceivedAt = Date.now();
    // Aller-retour médian mesuré par la page : règle le délai des ordres planifiés.
    if (typeof rttMs === 'number' && Number.isFinite(rttMs)) {
      socket.data.rttMs = Math.max(0, Math.min(SYNC_RTT_MAX_MS, rttMs));
    }
    socket.emit('sync:probeResult', {
      probeId,
      clientSentAt,
      serverReceivedAt,
      serverSentAt: Date.now()
    });
  });

  // Mode Synchro : retard d'un participant et position de son lecteur à l'arrêt.
  socket.on('lossless:report', (payload) => {
    const r = watchpartyRooms.get(roomId);
    if (!r || r.syncMode !== 'lossless') return;
    if (!r.participants.some((p) => p.id === socket.id)) return;
    const state = losslessState(r);
    const position = payload?.position === null ? null : sanitizeNumber(payload?.position);
    const ready = payload?.ready !== false;
    // En pause pour lui seul : il ne retient personne, à l'arrêt comme à la reprise.
    state.apart = state.apart.filter((id) => id !== socket.id);
    if (payload?.apart === true) {
      state.apart.push(socket.id);
      forgetPosition(r, socket.id);
    } else if (position !== null && position >= 0) state.positions[socket.id] = { position, at: Date.now(), ready };
    // Pas encore placé : on attend sa vidéo, sans repartir de là où elle se trouve.
    else state.positions[socket.id] = { position: null, at: Date.now(), ready };
    if (isLosslessExcluded(r, socket.id)) return;
    if (payload?.waiting === true) startLosslessWait(roomId, r, socket.id);
    else if (ready) stopLosslessWait(roomId, r, socket.id);
  });

  // Mode Synchro : écart de ce lecteur avec le salon, pour le tableau de l'hôte.
  socket.on('sync:drift', (payload) => {
    const r = watchpartyRooms.get(roomId);
    if (!r || r.syncMode !== 'lossless') return;
    if (!r.participants.some((p) => p.id === socket.id)) return;
    const seconds = typeof payload?.seconds === 'number' && Number.isFinite(payload.seconds) ? payload.seconds : null;
    losslessState(r).drifts[socket.id] = { seconds, at: Date.now() };
    requestSyncPanel(roomId, r);
  });

  // Qui commande n'attend plus un participant : le salon repart sans lui, qui sera
  // recalé comme en Fluide.
  socket.on('lossless:skip', (payload) => {
    const r = watchpartyRooms.get(roomId);
    if (!r || r.syncMode !== 'lossless' || !canControlPlayback(r)) return;
    const participantId = sanitizeString(payload?.participantId, 64);
    if (!participantId || participantId === socket.id) return;
    if (!r.participants.some((p) => p.id === participantId)) return;
    const token = tokenOf(participantId);
    if (!token || isLosslessExcluded(r, participantId)) return;
    // Coupure trop courte pour que le salon attende : sa place reste gardée.
    if (awaySeats.has(participantId) && !r.lossless?.waitingFor.includes(participantId)) return;
    const state = losslessState(r);
    emitSystemMessage(roomId, r, `⏭️ Le salon n'attend plus ${nicknameOf(r, participantId)}.`,
      `⏭️ The room is no longer waiting for ${nicknameOf(r, participantId)}.`);
    if (awaySeats.has(participantId)) {
      // Disparu : il perd sa place, et reviendra comme un nouvel arrivant.
      removeParticipant(roomId, r, participantId, { announce: false });
      return;
    }
    state.excludedTokens.push(token);
    const index = state.waitingFor.indexOf(participantId);
    if (index !== -1) state.waitingFor.splice(index, 1);
    emitLosslessState(roomId, r);
    maybeResumeLossless(roomId, r);
  });

  socket.on('playback:buffering', (payload) => {
    const { isBuffering, position } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    socket.to(roomId).emit('playback:buffering', {
      participantId: socket.id,
      isBuffering: !!isBuffering,
      position: Number.isFinite(position) ? position : 0
    });
  });

  socket.on('room:setVisibility', (payload) => {
    const { isPublic } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    r.isPublic = isPublic === true;
    emitRoomInfo(roomId, r);
  });

  socket.on('room:toggleChat', (payload) => {
    const { enabled } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    r.chatEnabled = enabled !== false;
    watchpartyIO.to(roomId).emit('room:chatToggled', { enabled: r.chatEnabled });
    emitRoomInfo(roomId, r);
  });

  socket.on('room:setMaxParticipants', (payload) => {
    const { max } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return;
    const parsedMax = Math.max(r.participants.length, Math.min(MAX_PARTICIPANTS_CAP, Number(max) || 10));
    r.maxParticipants = parsedMax;
    emitRoomInfo(roomId, r);
  });

  // L'hôte part choisir le prochain contenu : les sources ne se résolvent que
  // sur sa page de lecture. Sa place lui est gardée le temps qu'il revienne.
  socket.on('media:preparing', (ack) => {
    const r = watchpartyRooms.get(roomId);
    if (!r || socket.id !== r.hostId) return;
    // Annoncé une fois par départ : des appels répétés videraient l'historique du chat.
    const alreadyAnnounced = r.hostAwayUntil > Date.now();
    r.hostAwayUntil = Date.now() + HOST_AWAY_GRACE_MS;
    r.hostAwayToken = socket.data.token;
    if (!alreadyAnnounced) emitSystemMessage(roomId, r, 'L\'hôte choisit le prochain contenu…', 'The host is choosing what to watch next…');
    if (typeof ack === 'function') ack();
  });

  // `ack(true)` une fois le contenu diffusé, `ack(false)` s'il est refusé : l'hôte
  // revenu de la page de lecture attend la réponse avant d'afficher le lecteur.
  socket.on('media:change', (media, ack) => {
    const reply = (accepted) => { if (typeof ack === 'function') ack(accepted); };
    if (!watchpartyRooms.has(roomId)) return reply(false);
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId) return reply(false);

    const sanitized = sanitizeMedia(media);
    if (!sanitized) return reply(false);
    r.hostAwayUntil = 0; // contenu reçu : l'hôte n'a plus de place à réserver
    r.hostAwayToken = null;
    r.media = sanitized;
    r.playbackState = {
      isPlaying: false,
      position: 0,
      updatedAt: Date.now(),
      updatedBy: socket.id,
      playbackRate: r.playbackState.playbackRate
    };
    if (r.lossless) resetLossless(roomId, r);
    if (r.pauseTimer) {
      clearPauseTimer(roomId, r);
      watchpartyIO.to(roomId).emit('pause:timerCancelled');
    }

    watchpartyIO.to(roomId).emit('media:updated', r.media);
    watchpartyIO.to(roomId).emit('playback:state', r.playbackState);
    emitRoomInfo(roomId, r);
    reply(true);
  });

  // Ready toggle
  socket.on('ready:toggle', () => {
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    r.readyState[socket.id] = !r.readyState[socket.id];
    watchpartyIO.to(roomId).emit('ready:state', r.readyState);
  });

  // Emoji reaction
  socket.on('reaction:send', (payload) => {
    const { emoji } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    const me = r.participants.find(p => p.id === socket.id);
    if (!me) return;
    const cleanEmoji = sanitizeString(emoji, MAX_EMOJI_LENGTH);
    if (!cleanEmoji) return;
    watchpartyIO.to(roomId).emit('reaction:received', {
      id: uuidv4(),
      emoji: cleanEmoji,
      senderId: socket.id,
      senderNickname: me.nickname,
      timestamp: Date.now()
    });
  });

  // Pause timer start (host or co-host)
  socket.on('pause:start', (payload) => {
    const { duration } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    const canControl = socket.id === r.hostId || r.coHosts.includes(socket.id);
    if (!canControl) return;
    const safeDuration = clampPauseDuration(duration);
    startPauseTimer(roomId, r, safeDuration, socket.id, socket.id);
    // System message
    const me = r.participants.find(p => p.id === socket.id);
    const systemMsg = systemMessage(r, `⏸️ ${me?.nickname || 'L\'hôte'} a lancé une pause de ${safeDuration} secondes.`,
      `⏸️ ${me?.nickname || 'The host'} started a ${safeDuration}-second break.`);
    watchpartyIO.to(roomId).emit('room:chat', systemMsg);
  });

  // Pause timer cancel
  socket.on('pause:cancel', () => {
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    const canControl = socket.id === r.hostId || r.coHosts.includes(socket.id);
    if (!canControl) return;
    const running = r.pauseTimer && r.pauseTimer.endTime > Date.now();
    watchpartyIO.to(roomId).emit('pause:timerCancelled');
    if (running) resumeFromPause(roomId, r, '▶️ Pause annulée : la lecture reprend.', '▶️ Break cancelled: playback resumes.');
  });

  // Vote request for pause (guests only)
  socket.on('vote:request', (payload) => {
    const { duration } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    // Only non-hosts can request a vote
    if (socket.id === r.hostId || r.coHosts.includes(socket.id)) return;
    // Don't allow vote if one is already in progress
    if (r.pauseVote) return;

    const me = r.participants.find(p => p.id === socket.id);
    if (!me) return;

    const requestedDuration = clampPauseDuration(duration);
    const voteDuration = 20000; // 20 seconds to vote
    r.pauseVote = {
      requestedBy: socket.id,
      requestedByNickname: me.nickname,
      requestedDuration,
      votes: {}, // participantId -> true (yes) or false (no)
      endTime: Date.now() + voteDuration,
      totalParticipants: r.participants.length
    };

    // Auto-resolve after 20 seconds
    r.pauseVote.timeoutId = setTimeout(() => {
      if (watchpartyRooms.has(roomId)) {
        const room = watchpartyRooms.get(roomId);
        if (room.pauseVote) {
          resolveVote(roomId);
        }
      }
    }, voteDuration);

    // Notify everyone about the vote
    watchpartyIO.to(roomId).emit('vote:started', {
      requestedBy: socket.id,
      requestedByNickname: me.nickname,
      requestedDuration,
      endTime: r.pauseVote.endTime,
      totalParticipants: r.participants.length
    });

    // System message
    const voteMsg = systemMessage(r, `${me.nickname} a demandé une pause de ${requestedDuration}s. Vote en cours...`,
      `${me.nickname} asked for a ${requestedDuration}s break. Voting now...`);
    watchpartyIO.to(roomId).emit('room:chat', voteMsg);
  });

  // Cast vote
  socket.on('vote:cast', (payload) => {
    const { vote } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (!r.pauseVote) return;
    // Seuls les participants présents votent.
    if (!r.participants.some(p => p.id === socket.id)) return;

    // Record vote (true = yes, false = no)
    r.pauseVote.votes[socket.id] = vote === true;

    // Broadcast vote update
    const yesVotes = Object.values(r.pauseVote.votes).filter(v => v === true).length;
    const noVotes = Object.values(r.pauseVote.votes).filter(v => v === false).length;
    const totalVotes = Object.keys(r.pauseVote.votes).length;

    watchpartyIO.to(roomId).emit('vote:update', {
      yesVotes,
      noVotes,
      totalVotes,
      totalParticipants: r.pauseVote.totalParticipants
    });

    // Check if everyone has voted
    if (totalVotes >= r.pauseVote.totalParticipants) {
      // Clear the timeout since everyone voted
      if (r.pauseVote.timeoutId) {
        clearTimeout(r.pauseVote.timeoutId);
      }
      resolveVote(roomId);
    }
  });

  // Helper function to resolve vote
  function resolveVote(roomId) {
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (!r.pauseVote) return;

    const yesVotes = Object.values(r.pauseVote.votes).filter(v => v === true).length;
    const totalVotes = Object.keys(r.pauseVote.votes).length;
    const majority = Math.ceil(r.pauseVote.totalParticipants / 2);

    const passed = yesVotes >= majority;

    if (passed) {
      startPauseTimer(roomId, r, r.pauseVote.requestedDuration, r.pauseVote.requestedBy, 'vote');

      // System message
      const passMsg = systemMessage(r, `✅ Vote accepté (${yesVotes}/${r.pauseVote.totalParticipants}). Pause de ${r.pauseVote.requestedDuration}s lancée.`,
        `✅ Vote passed (${yesVotes}/${r.pauseVote.totalParticipants}). ${r.pauseVote.requestedDuration}s break started.`);
      watchpartyIO.to(roomId).emit('room:chat', passMsg);
    } else {
      // System message
      const failMsg = systemMessage(r, `❌ Vote refusé (${yesVotes}/${r.pauseVote.totalParticipants}). La majorité n'a pas été atteinte.`,
        `❌ Vote failed (${yesVotes}/${r.pauseVote.totalParticipants}). No majority reached.`);
      watchpartyIO.to(roomId).emit('room:chat', failMsg);
    }

    // Notify result and clear vote
    watchpartyIO.to(roomId).emit('vote:ended', {
      passed,
      yesVotes,
      noVotes: totalVotes - yesVotes,
      totalParticipants: r.pauseVote.totalParticipants
    });

    // Clear timeout if it exists
    if (r.pauseVote.timeoutId) {
      clearTimeout(r.pauseVote.timeoutId);
    }
    r.pauseVote = null;
  }

  // Delete message (host only)
  socket.on('message:delete', (payload) => {
    const { messageId } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId || !messageId) return;
    const idx = r.messages.findIndex(m => m.id === messageId);
    if (idx !== -1) {
      r.messages[idx].deleted = true;
      watchpartyIO.to(roomId).emit('message:deleted', { messageId });
    }
  });

  // Kick participant (host only)
  socket.on('participant:kick', (payload) => {
    const { participantId } = payload || {};
    if (!watchpartyRooms.has(roomId)) return;
    const r = watchpartyRooms.get(roomId);
    if (socket.id !== r.hostId || !participantId || participantId === r.hostId) return;
    const target = r.participants.find(p => p.id === participantId);
    if (!target) return;
    const s = watchpartyIO.sockets.get(participantId);
    if (s) {
      // Sans révocation du token, l'exclu se reconnectait immédiatement.
      if (s.data?.token && s.data.role !== 'host') delete r.accessTokens[s.data.token];
      s.emit('room:kicked', { reason: 'You have been removed from the WatchParty by the host.' });
      s.disconnect(true);
    } else {
      delete r.accessTokens[tokenOf(participantId)];
      removeParticipant(roomId, r, participantId, { announce: false });
    }
    const kickMessage = systemMessage(r, `${target.nickname} a été retiré de la WatchParty.`, `${target.nickname} was removed from the WatchParty.`);
    watchpartyIO.to(roomId).emit('room:chat', kickMessage);
  });

  // Playback get state
  socket.on('playback:getState', () => {
    const r = watchpartyRooms.get(roomId);
    if (!r) return;

    if (!r.playbackState) {
      r.playbackState = {
        isPlaying: false,
        position: 0,
        updatedAt: Date.now(),
        updatedBy: null,
      };
    }

    // Demandé à chaque (re)connexion : la position du moment, pas la dernière reçue.
    socket.emit('playback:state', currentPlaybackState(r.playbackState, Date.now()));
  });

  // Disconnect
  socket.on('disconnect', (reason) => {
    const r = watchpartyRooms.get(roomId);
    const participant = r?.participants.find((p) => p.id === socket.id);
    if (!participant) return;
    const choosing = socket.id === r.hostId && r.hostAwayUntil > Date.now();
    // « Quitter » ferme la connexion proprement ; une coupure ou une appli fermée, non.
    if (reason === 'client namespace disconnect' || reason === 'server namespace disconnect' || choosing) {
      removeParticipant(roomId, r, socket.id);
      return;
    }
    // Revenu par une autre connexion avant que celle-ci soit vue comme perdue.
    const twin = r.participants.find((p) => p !== participant && !isAway(p) && tokenOf(p.id) === token);
    if (twin) {
      participant.isHost ||= twin.isHost;
      r.participants = r.participants.filter((p) => p !== twin);
      forgetPosition(r, socket.id);
      moveSeat(r, socket.id, twin.id);
      watchpartyIO.to(roomId).emit('room:participants', r.participants);
      emitRoomInfo(roomId, r);
      emitControlState(roomId, r);
      if (r.syncMode === 'lossless') emitLosslessState(roomId, r);
      return;
    }
    // Compté depuis la vraie perte, sans jamais attendre moins que prévu : entre
    // deux pings, la dernière nouvelle peut dater d'un intervalle.
    const silentMs = reason === 'ping timeout' ? Date.now() - socket.data.lastSeenAt - PING_INTERVAL_MS : 0;
    keepSeat(roomId, r, participant, token, Math.max(0, AWAY_GRACE_MS - Math.max(0, silentMs)));
  });
});

// --- Routes API (mêmes que le serveur principal) ---

// Nombre de rooms actives par IP, pour empêcher qu'un seul client sature la mémoire.
function countRoomsForIp(ip) {
  let count = 0;
  for (const room of watchpartyRooms.values()) {
    if (room.createdByIp === ip) count++;
  }
  return count;
}

app.post(
  '/api/watchparty/create',
  rateLimit({ windowMs: 60_000, max: 10, key: 'create', message: 'Too many WatchParties created. Please wait a moment.' }),
  (req, res) => {
    try {
      const { nickname, maxParticipants, media, isPublic, syncMode } = req.body || {};
      const cleanNickname = sanitizeNickname(nickname);
      const cleanMedia = sanitizeMedia(media);
      if (!nickname || !cleanMedia) {
        return res.status(400).json({ success: false, message: 'Missing required fields: nickname, media.src' });
      }

      // Plafonds mémoire : les rooms vivent jusqu'à 12 h et un POST non
      // authentifié suffisait à en créer autant qu'on voulait.
      if (watchpartyRooms.size >= MAX_ROOMS) {
        return res.status(503).json({ success: false, message: 'Server at capacity. Please try again later.' });
      }
      if (countRoomsForIp(getClientIp(req)) >= MAX_ROOMS_PER_IP) {
        return res.status(429).json({ success: false, message: 'Too many active WatchParties for this client.' });
      }

      // Le code est généré côté serveur : accepter celui du client permettait de
      // squatter un code et de bloquer sa réutilisation.
      const code = generateUniqueRoomCode();
      if (!code) return res.status(503).json({ success: false, message: 'Could not allocate a room code. Please try again.' });

      const roomId = uuidv4();
      const hostToken = generateToken();
      const position = sanitizeNumber(media?.position);

      const newRoom = {
        id: roomId,
        code,
        hostId: null,
        hostToken,                // secret : ne doit jamais sortir d'ici
        accessTokens: {},         // token -> { nickname, issuedAt }
        createdByIp: getClientIp(req),
        maxParticipants: Math.max(2, Math.min(MAX_PARTICIPANTS_CAP, Number(maxParticipants) || 10)),
        isPublic: isPublic === true,
        syncMode: SYNC_MODES.includes(syncMode) ? syncMode : 'classic',
        chatEnabled: true,
        controlMode: 'host-only', // 'host-only' | 'democratic'
        coHosts: [],              // Array of participant IDs with control
        pendingControlRequests: [], // Array of {participantId, nickname, requestedAt}
        readyState: {},           // Map: participantId -> boolean
        pauseTimer: null,         // {endTime, startedBy, duration} or null
        pauseVote: null,          // {requestedBy, requestedDuration, votes: {participantId: boolean}, endTime, timeoutId}
        media: cleanMedia,
        participants: [],
        messages: [],
        playbackState: {
          isPlaying: false,
          position: position === null ? 0 : position,
          updatedAt: Date.now(),
          updatedBy: 'system',
          playbackRate: usesSyncEngine(syncMode) ? 1 : undefined
        },
        createdAt: Date.now()
      };

      watchpartyRooms.set(roomId, newRoom);
      // `hostToken` n'est renvoyé qu'ici, au créateur, et lie l'hôte à la room.
      res.status(200).json({ success: true, roomId, roomCode: code, hostToken, token: hostToken, nickname: cleanNickname });
    } catch (e) {
      console.error('Error creating watch party:', e);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  }
);

app.post(
  '/api/watchparty/join',
  rateLimit({ windowMs: 60_000, max: 30, key: 'join', message: 'Too many join attempts. Please slow down.' }),
  (req, res) => {
    try {
      const { roomCode, nickname, token: previousToken } = req.body || {};
      const cleanCode = sanitizeString(roomCode, 6).toUpperCase();
      const cleanNickname = sanitizeNickname(nickname);
      // Pas 400 : les applis lisent 400 comme « Ce salon est complet. ».
      if (!cleanCode || !nickname) return res.status(422).json({ success: false, message: 'Missing required fields: roomCode, nickname' });

      let foundRoomId = null; let foundRoom = null;
      for (const [id, room] of watchpartyRooms.entries()) {
        if (room.code === cleanCode) { foundRoomId = id; foundRoom = room; break; }
      }
      if (!foundRoomId) return res.status(404).json({ success: false, message: 'WatchParty not found. Please check the room code and try again.' });
      // Appli relancée : la personne retrouve la place que le salon lui garde.
      if (typeof previousToken === 'string' && foundRoom.participants.some((p) => awaySeats.get(p.id)?.token === previousToken)) {
        return res.status(200).json({ success: true, roomId: foundRoomId, roomCode: cleanCode, token: previousToken, nickname: cleanNickname });
      }
      if (foundRoom.participants.length >= foundRoom.maxParticipants) return res.status(400).json({ success: false, message: 'This WatchParty is full.' });

      const token = issueAccessToken(foundRoom, cleanNickname);
      res.status(200).json({ success: true, roomId: foundRoomId, roomCode: cleanCode, token, nickname: cleanNickname });
    } catch (e) {
      console.error('Error joining watch party:', e);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  }
);

app.get('/api/watchparty/room/:roomId', (req, res) => {
  const { roomId } = req.params;
  if (!watchpartyRooms.has(roomId)) return res.status(404).json({ message: 'Room not found' });
  const room = watchpartyRooms.get(roomId);

  // `media` contient les URLs de flux : réservé aux porteurs d'un token de la room.
  const role = resolveRoomRole(room, extractRequestToken(req));
  if (!role) return res.status(403).json({ message: 'Forbidden: missing or invalid room token' });

  res.json({
    room: {
      id: roomId,
      code: room.code,
      hostId: room.hostId,
      maxParticipants: room.maxParticipants,
      isPublic: !!room.isPublic,
      syncMode: room.syncMode || 'classic',
      chatEnabled: room.chatEnabled !== false,
      controlMode: room.controlMode,
      coHosts: room.coHosts,
      media: room.media,
      createdAt: room.createdAt,
      participants: room.participants.map(p => ({ id: p.id, nickname: p.nickname, isHost: p.id === room.hostId, isActive: p.isActive })),
      playbackState: room.playbackState
    }
  });
});

app.get('/api/watchparty/info/:code', rateLimit({ windowMs: 1000, max: 10, key: 'info' }), (req, res) => {
  try {
    const code = sanitizeString(req.params.code, 6).toUpperCase();
    let foundRoom = null;
    for (const room of watchpartyRooms.values()) { if (room.code === code) { foundRoom = room; break; } }
    if (!foundRoom) return res.status(404).json({ success: false, message: 'WatchParty not found' });
    res.status(200).json({
      success: true, room: {
        title: foundRoom.media.title,
        mediaType: foundRoom.media.mediaType,
        participantCount: foundRoom.participants.length,
        maxParticipants: foundRoom.maxParticipants,
        isPublic: !!foundRoom.isPublic,
        syncMode: foundRoom.syncMode || 'classic'
      }
    });
  } catch (e) {
    console.error('Error getting watch party info by code:', e);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.get('/api/watchparty/public', rateLimit({ windowMs: 1000, max: 10, key: 'public' }), (_req, res) => {
  try {
    const publicRooms = [];
    for (const [id, room] of watchpartyRooms.entries()) {
      if (room.isPublic) publicRooms.push({
        id,
        code: room.code,
        title: room.media.title,
        poster: room.media.poster,
        mediaType: room.media.mediaType,
        participantCount: room.participants.length,
        maxParticipants: room.maxParticipants,
        syncMode: room.syncMode || 'classic',
        seasonNumber: room.media.seasonNumber,
        episodeNumber: room.media.episodeNumber,
        createdAt: room.createdAt
      });
    }
    res.status(200).json({ success: true, rooms: publicRooms });
  } catch (e) {
    console.error('Error listing public watch parties:', e);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Route d'administration : elle expose toutes les rooms, y compris privées.
// Elle exige WATCHPARTY_ADMIN_SECRET (header `x-admin-secret`) et est limitée à
// 5 requêtes/seconde. Le front ne l'utilise pas.
app.get(
  '/api/watchparty/all',
  rateLimit({ windowMs: 1000, max: 5, key: 'all' }),
  requireAdminSecret,
  (_req, res) => {
    try {
      const allRooms = Array.from(watchpartyRooms.entries()).map(([id, room]) => ({
        id,
        code: room.code,
        hostId: room.hostId,
        maxParticipants: room.maxParticipants,
        isPublic: room.isPublic,
        syncMode: room.syncMode || 'classic',
        media: room.media,
        participants: room.participants,
        createdAt: room.createdAt,
        playbackState: room.playbackState
      }));
      res.status(200).json({ success: true, rooms: allRooms });
    } catch (e) {
      console.error('Error listing all watch parties:', e);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  }
);

// Setup watchparty cleanup job (hourly)
setInterval(() => {
  const nowTime = Date.now();
  const expiredRooms = [];

  // Find expired rooms (older than 12 hours or inactive for 3 hours)
  for (const [roomId, room] of watchpartyRooms.entries()) {
    const roomAge = nowTime - room.createdAt;
    const isExpired = roomAge > 12 * 60 * 60 * 1000; // 12 hours
    const isEmpty = room.participants.length === 0;
    const inactiveFor = isEmpty ? nowTime - Math.max(...room.participants.map(p => p.joinedAt), room.createdAt) : 0;
    const isInactive = isEmpty && inactiveFor > 3 * 60 * 60 * 1000; // 3 hours

    if (isExpired || isInactive) {
      expiredRooms.push(roomId);
      // Notify any remaining participants
      watchpartyIO.to(roomId).emit('room:closed', 'The WatchParty has ended due to inactivity or expiration.');
    }
  }

  // Remove expired rooms
  expiredRooms.forEach(roomId => {
    watchpartyRooms.delete(roomId);
    console.log(`Room ${roomId} closed due to expiration or inactivity`);
  });
}, 60 * 60 * 1000);

// Startup
(async () => {
  await loadRoomsFromDisk();

  // Les listes distantes sont chargées AVANT d'écouter, pour qu'aucune requête
  // ne soit refusée le temps du premier téléchargement.
  const sourceCount = new Set([...WATCHPARTY_REST_CORS_ORIGIN.sources, ...WATCHPARTY_SOCKET_CORS_ORIGIN.sources]).size;
  if (sourceCount > 0) {
    const ok = await refreshRemoteOrigins();
    scheduleRemoteOriginRefresh(ok ? CORS_SOURCE_REFRESH_MS : CORS_SOURCE_RETRY_MS);
  }

  server.listen(PORT, () => console.log(`Watchparty server listening on http://localhost:${PORT}`));
})();
