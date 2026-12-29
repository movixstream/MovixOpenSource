import { limit } from './age';
import { tmdbLang } from './i18n';
import { Continue, continueWatching, progress, progressKey } from './library';
import { HttpError, api, site } from './service';
import * as store from './store';

/** Compte relié, clé VIP, profils et synchronisation (ports de `AccountManager.kt` et `SyncMerge.kt`). */
export interface Account {
  token: string;
  userType: string;
  userId: string;
  profileId: string;
  name: string;
  avatar: string | null;
  age: number;
}
export interface Profile {
  id: string;
  name: string;
  avatar: string | null;
  ageRestriction?: any;
}
export interface Vip {
  key: string;
  active: boolean;
  expiresAt: string | number | null;
}
/** Date de fin ; un nombre peut être en secondes. */
export const expiry = (v: Vip) => (typeof v.expiresAt === 'number' ? (v.expiresAt < 1e12 ? v.expiresAt * 1000 : v.expiresAt) : v.expiresAt ? Date.parse(v.expiresAt) : 0);
const PENDING = 'tv_pending';
export const account = () => store.json<Account | null>('tv_account', null);
export const vip = () => store.json<Vip | null>('tv_vip', null);
export const vipKey = () => {
  const v = vip();
  return v && v.active && !(expiry(v) && expiry(v) < Date.now()) ? v.key : null;
};
/** Restriction illisible : la plus stricte par prudence. */
const ageLimit = (raw: any) => {
  if (raw === null || raw === undefined || raw === '') return 0;
  const n = Number(raw);
  return isNaN(n) ? 7 : Math.max(0, Math.floor(n));
};

export async function checkVip(key: string): Promise<boolean> {
  const r = await api('api/check-vip', { headers: { 'x-access-key': key } });
  if (r.vip === true) store.setJson('tv_vip', { key, active: true, expiresAt: r.expiresAt || null });
  return r.vip === true;
}
/** Contrôle au démarrage : une clé expirée est désactivée, une panne ne change rien. */
export async function refreshVip(): Promise<void> {
  const v = vip();
  if (v && !(await checkVip(v.key).catch(() => true))) store.setJson('tv_vip', { ...v, active: false });
}

// ---------- liaison ----------

export interface Link {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}
export async function startLink(): Promise<Link> {
  const [link, domain]: [Link, string] = await Promise.all([api('api/tv/link/start', { method: 'POST', body: { deviceName: 'TV LG', clientId: store.deviceId() } }), site()]);
  // Chemin et code du serveur, sur l'adresse que movix.online annonce en ce moment.
  return domain ? { ...link, verificationUrl: link.verificationUrl.replace(/^https?:\/\/[^/]+/, `https://${domain}`) } : link;
}

export async function pollLink(deviceCode: string): Promise<string> {
  const r = await api('api/tv/link/poll', { method: 'POST', body: { deviceCode } });
  if (r.status !== 'approved' || !r.token) return r.status;
  const p = r.profile || {};
  store.setJson('tv_account', { token: r.token, userType: r.userType, userId: r.userId, profileId: r.profileId, name: p.name || '', avatar: p.avatar || null, age: ageLimit(p.ageRestriction) });
  if (r.vip && r.vip.active && r.vip.accessKey) store.setJson('tv_vip', { key: r.vip.accessKey, active: true, expiresAt: r.vip.expiresAt || null });
  // Ce qui a été regardé avant la liaison rejoint le compte.
  store.setJson(PENDING, Object.keys(store.all()).filter(isSynced));
  sync().catch(() => {});
  return 'approved';
}

const bearer = () => ({ Authorization: `Bearer ${account()!.token}` });

async function guarded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    // Session supprimée depuis le site.
    if (e instanceof HttpError && e.status === 401) forget();
    throw e;
  }
}
/** Vide la bibliothèque du compte ; clé VIP et réglages restent. */
function forget(): void {
  clearLibrary();
  store.set(PENDING, null);
  store.set(CACHED, null);
  store.set('tv_account', null);
}
function clearLibrary(): void {
  Object.keys(store.all()).filter(isSynced).forEach((k) => store.set(k, null, true));
}
export async function logout(): Promise<void> {
  const a = account();
  if (!a) return;
  await push().catch(() => {});
  try {
    // Numéro de session : dans le jeton lui-même.
    const payload = JSON.parse(atob(a.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    const sessionId = payload.sessionId || payload.sid;
    if (sessionId) await api('api/sessions/delete', { method: 'POST', body: { sessionId }, headers: bearer(), timeoutMs: 5000 });
  } catch (e) {
    // La télé oublie le compte même si le serveur ne répond pas.
  }
  forget();
}

// ---------- profils ----------

const CACHED = 'tv_profiles';
/** Profils vus la dernière fois, pour ouvrir « Qui regarde ? » sans attendre. */
export const cachedProfiles = () => store.json<Profile[]>(CACHED, []);
export const ageOf = (p: Profile) => ageLimit(p.ageRestriction);
export async function profiles(): Promise<Profile[]> {
  const r = await guarded(api('api/profiles', { headers: bearer() }));
  const list = (r.profiles || []).filter((p: any) => p && p.id).map((p: any) => ({ id: p.id, name: p.name || '', avatar: p.avatar || null, ageRestriction: p.ageRestriction }));
  store.setJson(CACHED, list);
  return list;
}

export const MAX_PROFILES = 5;
export type Failure = 'refused' | 'network' | 'signed_out';
/** Cause d'un échec : session supprimée, refus du serveur, ou panne. */
export function failure(e: any): Failure {
  if (!(e instanceof HttpError) || e.status === 429 || e.status >= 500) return 'network';
  return e.status === 401 ? 'signed_out' : 'refused';
}
export type Draft = { name?: string; avatar?: string | null; ageRestriction?: number };
const path = (id: string) => `api/profiles/${encodeURIComponent(id)}`;
/** Modifie un profil : seuls les champs de [changes] partent. */
export async function updateProfile(id: string, changes: Draft): Promise<void> {
  await guarded(api(path(id), { method: 'PUT', headers: bearer(), body: changes }));
  const a = account();
  if (a && a.profileId === id)
    store.setJson('tv_account', {
      ...a,
      name: changes.name === undefined ? a.name : changes.name,
      avatar: changes.avatar === undefined ? a.avatar : changes.avatar,
      age: changes.ageRestriction === undefined ? a.age : changes.ageRestriction,
    });
  store.setJson(CACHED, cachedProfiles().map((p) => (p.id === id ? { ...p, ...changes } : p)));
}
export const createProfile = (draft: Draft): Promise<any> => guarded(api('api/profiles', { method: 'POST', headers: bearer(), body: draft }));
export async function deleteProfile(id: string): Promise<void> {
  // 404 : déjà supprimé ailleurs.
  await guarded(api(path(id), { method: 'DELETE', headers: bearer() })).catch((e) => {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
  });
  store.setJson(CACHED, cachedProfiles().filter((p) => p.id !== id));
}
export async function switchProfile(p: Profile): Promise<void> {
  const a = account()!;
  if (p.id !== a.profileId) {
    await push().catch(() => {});
    clearLibrary();
    store.set(PENDING, null);
  }
  store.setJson('tv_account', { ...a, profileId: p.id, name: p.name, avatar: p.avatar, age: ageLimit(p.ageRestriction) });
  await sync().catch(() => {});
}

// ---------- synchronisation ----------

const SYNCED = /^(progress_\d+|progress_tv_\d+_s\d+_e\d+|continueWatching|watchlist_(movie|tv)|watched_(movie|tv)|watched_episodes_tv_\d+)$/;
const isSynced = (key: string) => SYNCED.test(key);
const pending = () => store.json<string[]>(PENDING, []);
let timer: any = null;

store.onWrite.call = (key) => {
  if (!isSynced(key) || !account()) return;
  if (pending().indexOf(key) < 0) store.setJson(PENDING, pending().concat(key));
  clearTimeout(timer);
  timer = setTimeout(() => push().catch(() => {}), 5000);
};

export async function push(): Promise<void> {
  const a = account();
  let keys = pending();
  while (a && keys.length) {
    const batch = keys.slice(0, 100);
    const sent = batch.map((key) => store.get(key));
    const ops = batch.map((key, i) => (sent[i] === null ? { op: 'remove', key } : { op: 'set', key, value: sent[i] }));
    await guarded(api('api/sync', { method: 'POST', headers: bearer(), body: { userType: a.userType, userId: a.userId, profileId: a.profileId, ops } }));
    // Une clé réécrite pendant l'envoi reste à envoyer.
    const left = pending().filter((k) => batch.indexOf(k) < 0 || store.get(k) !== sent[batch.indexOf(k)]);
    if (left.length === keys.length) return;
    store.setJson(PENDING, left);
    keys = left;
  }
}

/** Réunit deux listes ou deux objets JSON : rien de ce qui a été ajouté d'un côté ne se perd. */
export function union(local: string, remote: string): string {
  try {
    const l = JSON.parse(local);
    const r = JSON.parse(remote);
    if (Array.isArray(l) && Array.isArray(r)) {
      const seen = new Set<string>();
      const id = (x: any) => (x && typeof x === 'object' ? [x.id, x.type, x.season, x.episode].join('|') : JSON.stringify(x));
      return JSON.stringify(l.concat(r).filter((x) => !seen.has(id(x)) && seen.add(id(x))));
    }
    if (l && r && typeof l === 'object' && typeof r === 'object' && !Array.isArray(l) && !Array.isArray(r)) return JSON.stringify({ ...r, ...l });
  } catch (e) {
    // Valeur illisible : celle de la télé reste.
  }
  return local;
}
const stamp = (raw: string) => {
  try {
    return String(JSON.parse(raw).timestamp || '');
  } catch (e) {
    return '';
  }
};
export function merge(local: { [k: string]: string }, remote: { [k: string]: string }, waiting: string[]) {
  const apply: { [k: string]: string | null } = {};
  const send: string[] = [];
  for (const key of new Set(Object.keys(local).concat(Object.keys(remote)).filter(isSynced))) {
    const l = local[key];
    const r = remote[key];
    if (l === r) continue;
    if (key.startsWith('progress_')) {
      if (r !== undefined && (l === undefined || stamp(r) > stamp(l))) apply[key] = r;
      else send.push(key);
    } else if (waiting.indexOf(key) >= 0) {
      if (l !== undefined && r !== undefined) {
        const both = union(l, r);
        if (both !== l) apply[key] = both;
      }
      send.push(key);
    } else apply[key] = r === undefined ? null : r;
  }
  return { apply, send };
}

export async function sync(): Promise<void> {
  const a = account();
  if (!a) return;
  const root = await guarded(api(`api/profiles/${encodeURIComponent(a.profileId)}/data`, { headers: bearer() }));
  const now = account();
  if (!now || now.profileId !== a.profileId) return;
  const data = (root && root.data) || {};
  const remote: { [k: string]: string } = {};
  for (const k of Object.keys(data)) if (data[k] !== null) remote[k] = typeof data[k] === 'string' ? data[k] : JSON.stringify(data[k]);
  const { apply, send } = merge(store.all(), remote, pending());
  for (const k of Object.keys(apply)) store.set(k, apply[k], true);
  store.setJson(PENDING, send);
  // Clé VIP du profil, si la télé n'en a pas de valable.
  const key = (remote.access_code || '').trim().replace(/^"|"$/g, '').trim();
  if (key && !vipKey()) checkVip(key).catch(() => {});
  // Restriction d'âge changée depuis le site.
  profiles().then((list) => {
    const mine = list.filter((p) => p.id === a.profileId)[0];
    const cur = account();
    if (mine && cur && cur.profileId === mine.id) store.setJson('tv_account', { ...cur, name: mine.name, avatar: mine.avatar, age: ageLimit(mine.ageRestriction) });
  }, () => {});
  await push();
}

/** Rangée « Reprendre » : celle du serveur, corrigée par ce que la télé sait de plus récent. */
export async function continueRow(): Promise<Continue[]> {
  const a = account();
  if (!a || limit()) return continueWatching();
  try {
    const r = await guarded(api(`api/history/continue?profileId=${encodeURIComponent(a.profileId)}&language=${tmdbLang()}`, { headers: bearer(), timeoutMs: 8000 }));
    if (!r.complete) return continueWatching();
    const server: Continue[] = (r.items || [])
      .filter((i: any) => i.title && (i.mediaType === 'movie' || i.mediaType === 'tv'))
      .map((i: any) => {
        const season = i.mediaType === 'tv' ? i.season || 1 : undefined;
        const episode = i.mediaType === 'tv' ? i.episode || 1 : undefined;
        const key = progressKey(i.mediaType, i.tmdbId, season, episode);
        const mine = progress(key);
        const theirs = { position: i.position || 0, duration: i.duration || 0, timestamp: i.lastWatchedAt || '' };
        const newer = mine && Date.parse(mine.timestamp) > (Date.parse(theirs.timestamp) || 0);
        return { key, id: i.tmdbId, type: i.mediaType, season, episode, progress: newer ? mine! : theirs, meta: { title: i.title, backdrop: i.stillPath || i.backdropPath || i.posterPath || null, episodeName: i.episodeName } };
      });
    // Regardé à l'instant sur la télé, pas encore connu du serveur : en tête.
    const local = continueWatching();
    const newest = server.reduce((m, s) => Math.max(m, Date.parse(s.progress.timestamp) || 0), 0);
    const fresh = local.filter((l) => (Date.parse(l.progress.timestamp) || 0) > newest);
    const ids = new Set(fresh.map((f) => `${f.type}:${f.id}`));
    const done = (s: Continue) => s.type === 'movie' && s.progress.duration > 0 && s.progress.position / s.progress.duration >= 0.95;
    return fresh.concat(server.filter((s) => !ids.has(`${s.type}:${s.id}`) && !done(s)));
  } catch (e) {
    return continueWatching();
  }
}
