import { tmdbLang } from './i18n';
import { MediaType } from '../../shared/types';
import { Continue, continueSince, continueWatching, hideLocally, isHidden, progressKey, started } from './library';
import { hasCode, limitAfterSignOut, noteAccountCode, noteUnlinked, version } from './parental';
import { HttpError, api, deviceName, hostNow } from './service';
import { LISTS } from './shelves';
import * as store from './store';
import { leftWatchlistWrites } from '../../../../src/components/profile/watchMarks';
import type { TitleHistory } from '../../../../src/services/historyService';
import { SyncOp, isRefused } from '../../../../src/utils/syncOps';
import { isSent, isSynced, merge, ops } from './syncMerge';

/** Compte relié, clé VIP, profils et synchronisation (ports de `AccountManager.kt` et `SyncManager.kt`). */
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
/** Dernier instant où le serveur connaissait tout ce que la télé avait changé. */
const SENT_AT = 'tv_sent_at';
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

/** Clé supprimée sur la télé, tant que le profil l'a encore : elle n'est pas reprise. */
const REMOVED = 'tv_vip_removed';
/** Phrase qui explique le refus du serveur ; vide : clé acceptée. `wanted` : relu après la réponse, pour ne pas ranger la clé d'un compte déconnecté entre-temps. */
async function checkVip(key: string, wanted: () => boolean): Promise<string> {
  const r = await api('api/check-vip', { headers: { 'x-access-key': key } });
  if (r.vip === true && wanted()) store.setJson('tv_vip', { key, active: true, expiresAt: r.expiresAt || null });
  if (r.vip === true) return '';
  return r.reason === 'key_expired' ? 'settings_vip_expired' : r.reason === 'key_inactive' ? 'settings_vip_inactive' : 'settings_vip_unknown';
}
/** Contrôle au démarrage, puis toutes les 10 min : une clé expirée est désactivée, une panne ne change rien. */
export async function refreshVip(): Promise<void> {
  const v = vip();
  if (!v) return;
  const kept = () => (vip() || { key: null }).key === v.key;
  if ((await checkVip(v.key, kept).catch(() => '')) && kept()) store.setJson('tv_vip', { ...v, active: false });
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
  const link: Link = await api('api/tv/link/start', { method: 'POST', body: { deviceName: await deviceName(), clientId: store.deviceId() } });
  // Chemin et code du serveur, sur l'adresse en service : le fournisseur d'accès de la télé ne la bloque pas.
  const domain = (await hostNow()).replace(/^api\./, '');
  return domain ? { ...link, verificationUrl: link.verificationUrl.replace(/^https?:\/\/[^/]+/, `https://${domain}`) } : link;
}

export async function pollLink(deviceCode: string): Promise<string> {
  const r = await api('api/tv/link/poll', { method: 'POST', body: { deviceCode } });
  if (r.status !== 'approved') return r.status;
  const p = r.profile || {};
  const profileId = r.profileId || p.id;
  // Réponse incomplète : ce code ne servira plus, un nouveau est demandé.
  if (!r.token || !r.userType || !r.userId || !profileId) return 'expired';
  store.setJson('tv_account', { token: r.token, userType: r.userType, userId: r.userId, profileId, name: p.name || '', avatar: p.avatar || null, age: ageLimit(p.ageRestriction) });
  if (r.vip && r.vip.active && r.vip.accessKey) store.setJson('tv_vip', { key: r.vip.accessKey, active: true, expiresAt: r.vip.expiresAt || null });
  // Ce qui a été regardé avant la liaison rejoint le compte.
  const all: Pending = {};
  Object.keys(store.all()).filter(isSent).forEach((k) => (all[k] = null));
  store.setJson(PENDING, all);
  sync().catch(() => {});
  return 'approved';
}

export const bearer = () => ({ Authorization: `Bearer ${account()!.token}` });

export async function guarded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    // Session supprimée depuis le site.
    if (e instanceof HttpError && e.status === 401) forget();
    throw e;
  }
}
/** Oublie le compte : bibliothèque et clé VIP. Les réglages de la télé restent. */
function forget(): void {
  lastRow = null;
  const a = account();
  // Avec un code parental, perdre le compte ne lève pas la limite.
  if (a && hasCode()) store.setPrefs({ kids: limitAfterSignOut(a.age, store.prefs().kids) });
  store.keepSettings(() => {
    clearLibrary();
    store.set('tv_account', null);
  });
  store.set('tv_watch_meta', null);
  store.set(PENDING, null);
  store.set(SENT_AT, null);
  store.set(CACHED, null);
  store.set('tv_vip', null);
  store.set(REMOVED, null);
  noteUnlinked();
}
function clearLibrary(): void {
  Object.keys(store.all()).filter(isSynced).forEach((k) => store.set(k, null, true));
}
export async function logout(): Promise<void> {
  const a = account();
  if (!a) return;
  // Le serveur peut ne pas répondre : 15 s au plus, puis la télé oublie le compte quand même.
  await Promise.race([push().catch(() => {}), new Promise((r) => setTimeout(r, 15000))]);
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
  const seen = version();
  const r = await guarded(api('api/profiles', { headers: bearer() }));
  const list = (r.profiles || []).filter((p: any) => p && p.id).map((p: any) => ({ id: p.id, name: p.name || '', avatar: p.avatar || null, ageRestriction: p.ageRestriction }));
  store.setJson(CACHED, list);
  noteAccountCode(r.parentalCode === true, seen);
  // Nom, avatar ou restriction d'âge changés depuis le site.
  const cur = account();
  const mine = cur && list.filter((p: Profile) => p.id === cur.profileId)[0];
  if (mine) store.setJson('tv_account', { ...cur, name: mine.name, avatar: mine.avatar, age: ageLimit(mine.ageRestriction) });
  return list;
}
/** Profil qui regarde absent de la dernière liste du serveur : supprimé depuis le site. */
export const profileGone = (): boolean => {
  const a = account();
  const list = cachedProfiles();
  return !!a && list.length > 0 && !list.some((p) => p.id === a.profileId);
};

export const MAX_PROFILES = 5;
/** Couleur d'un profil sans image : même calcul que sur Android TV et Apple TV. */
export const colorIndex = (id: string, count = 7) => {
  const rest = id.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0) % count;
  return rest < 0 ? rest + count : rest;
};
export type Failure = 'refused' | 'network' | 'signed_out';
/** Cause d'un échec : session supprimée, refus du serveur, ou panne. */
export function failure(e: any): Failure {
  if (!(e instanceof HttpError) || e.status === 429 || e.status >= 500) return 'network';
  return e.status === 401 ? 'signed_out' : 'refused';
}
export type Draft = { name?: string; avatar?: string | null; ageRestriction?: number };
const path = (id: string) => `api/profiles/${encodeURIComponent(id)}`;
/** Le serveur demande le code parental : pas encore donné, ou changé depuis. */
export const wantsCode = (e: any) => e instanceof HttpError && (e.reason === 'PARENTAL_CODE_REQUIRED' || e.reason === 'PARENTAL_CODE_WRONG');
/** Code parental du compte : créer ou changer (PUT), retirer (DELETE), essayer (POST). */
export const parentalRequest = (method: string, body: any): Promise<any> => guarded(api(`api/profiles/parental${method === 'POST' ? '/check' : ''}`, { method, headers: bearer(), body }));
/** Modifie un profil : seuls les champs de [changes] partent. */
export async function updateProfile(id: string, changes: Draft, parentalCode?: string): Promise<void> {
  await guarded(api(path(id), { method: 'PUT', headers: bearer(), body: { ...changes, parentalCode } }));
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
export async function createProfile(draft: Draft, parentalCode?: string): Promise<any> {
  const r = await guarded(api('api/profiles', { method: 'POST', headers: bearer(), body: { ...draft, parentalCode } }));
  if (r && r.profile && r.profile.id) store.setJson(CACHED, cachedProfiles().filter((p) => p.id !== r.profile.id).concat(r.profile));
  return r;
}
export async function deleteProfile(id: string, parentalCode?: string): Promise<void> {
  // 404 : déjà supprimé ailleurs.
  await guarded(api(path(id), { method: 'DELETE', headers: bearer(), body: { parentalCode } })).catch((e) => {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
  });
  store.setJson(CACHED, cachedProfiles().filter((p) => p.id !== id));
}
/**
 * Les écritures en attente partent d'abord à l'ancien profil, puis la bibliothèque est remplacée par celle du nouveau.
 * Serveur muet : erreur, et rien n'a changé.
 */
export const switchProfile = (p: Profile): Promise<void> =>
  inTurn(async () => {
    const a = account()!;
    if (p.id === a.profileId) return;
    await send();
    if (Object.keys(pending()).length) throw new Error('écritures en attente');
    const remote = await library(p.id);
    if (!isCurrent(a)) return;
    clearLibrary();
    Object.keys(remote).filter(isSynced).forEach((k) => store.set(k, remote[k], true));
    dataCollection(remote);
    store.setJson('tv_account', { ...a, profileId: p.id, name: p.name, avatar: p.avatar, age: ageLimit(p.ageRestriction) });
    if (Object.keys(remote).length) store.settle([]);
    profileVip(a, remote);
  });

// ---------- synchronisation ----------

/** Clés à envoyer et, pour chacune, la valeur du serveur dont la télé est partie (`null` : aucune). */
type Pending = { [key: string]: string | null };
const pending = (): Pending => {
  const saved = store.json<Pending | string[]>(PENDING, {});
  if (!Array.isArray(saved)) return saved;
  // File d'une version qui ne gardait que les clés.
  const all: Pending = {};
  saved.forEach((k) => (all[k] = null));
  return all;
};
let timer: any = null;

store.onWrite.call = (key, before) => {
  if (!isSent(key) || !account()) return;
  const waiting = pending();
  if (!(key in waiting)) store.setJson(PENDING, { ...waiting, [key]: before });
  clearTimeout(timer);
  timer = setTimeout(() => push().catch(() => {}), 5000);
};
/** Envoi raté : refait une minute après, ou dès que le réseau revient. */
const again = (e: any): never => {
  clearTimeout(timer);
  if (account() && Object.keys(pending()).length) timer = setTimeout(() => push().catch(() => {}), 60000);
  throw e;
};
if (window.addEventListener) window.addEventListener('online', () => account() && Object.keys(pending()).length && push().catch(() => {}));

let last: Promise<any> = Promise.resolve();
/** Envois, tirages et changements de profil passent un par un : un tirage ne croise jamais un envoi. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = last.then(work);
  last = run.catch(() => {});
  return run;
}

/** Déconnexion ou autre compte pendant une requête : sa réponse ne concerne plus la télé. */
const isCurrent = (a: Account) => {
  const now = account();
  return !!now && now.token === a.token && now.profileId === a.profileId;
};

/** Refus définitif (profil supprimé…) : gardé, l'envoi bloquerait la file et le changement de profil. */
const dropRefused = (e: any) => {
  if (!(e instanceof HttpError && isRefused(e.status))) throw e;
};

const post = (a: Account, list: SyncOp[]) => guarded(api('api/sync', { method: 'POST', headers: bearer(), body: { userType: a.userType, userId: a.userId, profileId: a.profileId, ops: list } }));

export const push = (): Promise<void> => inTurn(send).catch(again);
/** Envoie ce que la télé a changé dans chaque clé en attente. */
async function send(): Promise<void> {
  const a = account();
  if (!a) return;
  if (LISTS in pending()) await refreshLists(a).catch(dropRefused);
  if (!isCurrent(a)) return;
  const at = new Date().toISOString();
  const waiting = pending();
  const keys = Object.keys(waiting);
  const sent: Pending = {};
  const all: ReturnType<typeof ops> = [];
  keys.forEach((k) => {
    sent[k] = store.get(k);
    all.push(...ops(k, sent[k], waiting[k]));
  });
  const leftWatchlist: unknown[] = [];
  for (let i = 0; i < all.length; i += 100) {
    const r = await post(a, all.slice(i, i + 100)).catch(dropRefused);
    leftWatchlist.push(...((r && r.leftWatchlist) || []));
    if (!isCurrent(a)) return;
  }
  // Une clé réécrite pendant l'envoi reste à envoyer, depuis ce que le serveur a maintenant.
  const left = pending();
  keys.forEach((k) => {
    if (store.get(k) === sent[k]) delete left[k];
    else left[k] = sent[k];
  });
  store.setJson(PENDING, left);
  if (!Object.keys(left).length) store.set(SENT_AT, at);
  // Commencés ou vus : le serveur les a déjà retirés d'« À voir », rien à lui renvoyer.
  const gone = leftWatchlistWrites(store.get, { leftWatchlist });
  Object.keys(gone).forEach((k) => store.set(k, gone[k], true));
}

/**
 * Le serveur remplace une liste perso entière : elle est réunie à sa version du moment juste avant l'envoi,
 * sinon un titre ajouté ailleurs serait perdu.
 */
async function refreshLists(a: Account): Promise<void> {
  const remote = await library(a.profileId);
  const waiting = pending();
  // Profil entièrement vide : le serveur n'a pas pu lire son fichier.
  if (!isCurrent(a) || !(LISTS in waiting) || !Object.keys(remote).length) return;
  const pick = (values: { [k: string]: string }): { [k: string]: string } => (values[LISTS] === undefined ? {} : { [LISTS]: values[LISTS] });
  const { apply } = merge(pick(store.all()), pick(remote), waiting);
  if (LISTS in apply) store.set(LISTS, apply[LISTS], true);
  store.setJson(PENDING, { ...waiting, [LISTS]: LISTS in remote ? remote[LISTS] : null });
}

/** Données d'un profil sur le serveur. */
async function library(profileId: string): Promise<{ [k: string]: string }> {
  const root = await guarded(api(`api/profiles/${encodeURIComponent(profileId)}/data`, { headers: bearer() }));
  const data = (root && root.data) || {};
  const remote: { [k: string]: string } = {};
  for (const k of Object.keys(data)) if (data[k] !== null) remote[k] = typeof data[k] === 'string' ? data[k] : JSON.stringify(data[k]);
  return remote;
}
/**
 * Clé VIP entre la télé et le profil, même règle qu'Android TV (`VipProfileRule.kt`) : la télé sans clé valable prend
 * celle du profil, un profil sans clé reçoit celle de la télé. Deux clés différentes : personne n'écrase l'autre.
 * Une clé supprimée sur la télé et encore dans le profil en est retirée.
 */
function profileVip(a: Account, remote: { [k: string]: string }): void {
  const key = (remote.access_code || '').trim().replace(/^"|"$/g, '').trim();
  const mine = vipKey();
  const removed = store.get(REMOVED);
  if (removed && removed === key) return void unshareVip(a);
  if (removed) store.set(REMOVED, null);
  if (key && !mine) checkVip(key, () => isCurrent(a)).catch(() => {});
  else if (!key && mine) submitVip(mine).catch(() => {});
}
/** Vérifie une clé, puis la range dans le profil ; rend la phrase du refus, vide si elle est acceptée ; le serveur la recopie dans les autres profils du compte. */
export async function submitVip(key: string): Promise<string> {
  const a = account();
  const problem = await checkVip(key, () => !a || isCurrent(a)).catch((e) => (e instanceof HttpError ? 'settings_vip_unavailable' : 'settings_vip_network'));
  if (problem === 'settings_vip_unknown') {
    // Route de saisie du site : corrige une lettre confondue (« l » pour « I ») et rend la clé exacte. L'en-tête empêche la clé de suivre une redirection.
    const exact = await api('api/verify-access-code', { method: 'POST', headers: { 'x-access-key': key }, body: { code: key } }).then((r) => r.data && r.data.key, () => '');
    if (exact && exact !== key) return submitVip(exact);
  }
  if (!problem) store.set(REMOVED, null);
  if (!problem && a && isCurrent(a)) {
    const end = expiry(vip()!);
    // Envoi raté : refait à la prochaine synchronisation, si le profil n'a toujours pas de clé.
    await post(a, [
      { op: 'set', key: 'access_code', value: key },
      { op: 'set', key: 'access_code_expires', value: end ? new Date(end).toISOString() : 'never' },
      { op: 'set', key: 'is_vip', value: 'true' },
    ]).catch(() => {});
  }
  return problem;
}

const unshareVip = (a: Account) => post(a, ['access_code', 'access_code_expires', 'is_vip'].map((key) => ({ op: 'remove' as const, key }))).catch(() => {});
/** « Supprimer la clé » : retirée aussi du profil, sinon la synchronisation la remettrait ; notée jusqu'à ce qu'il ne l'ait plus. */
export async function removeVip(): Promise<void> {
  const a = account();
  const v = vip();
  store.set('tv_vip', null);
  if (!a || !v) return;
  store.set(REMOVED, v.key);
  await unshareVip(a);
}

/** Collecte de données : acceptée sauf refus, mais inconnue (donc rien d'envoyé) tant que le profil n'a pas été lu. */
function dataCollection(remote: { [k: string]: string }): void {
  if (Object.keys(remote).length) store.set('privacy_data_collection', remote.privacy_data_collection === 'false' ? 'false' : 'true', true);
}

export const sync = (): Promise<void> =>
  inTurn(async () => {
    const a = account();
    if (!a) return;
    // Avant la bibliothèque : celle d'un profil supprimé ne répond plus.
    profiles().catch(() => {});
    const remote = await library(a.profileId);
    if (!isCurrent(a)) return;
    const waiting = pending();
    const { apply, send: toSend } = merge(store.all(), remote, waiting);
    for (const k of Object.keys(apply)) store.set(k, apply[k], true);
    dataCollection(remote);
    const bases: Pending = {};
    // Profil entièrement vide : le point de départ reste, sinon un titre retiré ici reviendrait.
    const empty = !Object.keys(remote).length;
    Object.keys(waiting).concat(toSend).forEach((k) => (bases[k] = k in remote ? remote[k] : empty && k in waiting ? waiting[k] : null));
    store.setJson(PENDING, bases);
    // Profil entièrement vide : peut-être une panne, à refaire.
    if (Object.keys(remote).length) store.settle(Object.keys(waiting));
    profileVip(a, remote);
    await send();
  }).catch(again);

/** Titre donné par le serveur, pour « Reprendre » et « En cours ». */
function fromServer(i: any): Continue {
  const season = i.mediaType === 'tv' ? i.season || 1 : undefined;
  const episode = i.mediaType === 'tv' ? i.episode || 1 : undefined;
  const item = { id: i.tmdbId, type: i.mediaType, title: i.title || '', overview: i.overview || '', poster: i.posterPath || null, backdrop: i.backdropPath || i.posterPath || null, year: String(i.year || ''), rating: i.rating || 0 };
  return {
    key: progressKey(i.mediaType, i.tmdbId, season, episode), id: i.tmdbId, type: i.mediaType, season, episode, item, episodeOverview: i.episodeOverview || '',
    progress: { position: i.position || 0, duration: i.duration || 0, timestamp: i.lastWatchedAt || '' },
    meta: { title: item.title, backdrop: item.backdrop, episodeName: i.episodeName },
    animeMode: i.mediaType === 'tv' && typeof i.animeMode === 'boolean' ? i.animeMode : undefined,
    newSeason: i.newSeason === true,
  };
}
const isTitle = (i: any) => i.mediaType === 'movie' || i.mediaType === 'tv';

/** Titres « En cours » : ceux du serveur, qui tient la règle ; sans compte ou sans réponse, ceux de la télé. */
export async function inProgress(): Promise<Continue[]> {
  const a = account();
  if (!a) return started();
  try {
    // Ce qui vient d'être regardé compte.
    await push();
    const all: Continue[] = [];
    for (let page = 1; ; page++) {
      const r = await guarded(api(`api/history/list?profileId=${encodeURIComponent(a.profileId)}&status=in_progress&page=${page}&pageSize=50&language=${tmdbLang()}`, { headers: bearer(), timeoutMs: 8000 }));
      const items: any[] = r.items || [];
      all.push(...items.filter(isTitle).map(fromServer));
      if (!items.length || page * 50 >= r.total) break;
    }
    return all.filter((c) => !isHidden(c.type, c.id, c.progress.timestamp));
  } catch (e) {
    return started();
  }
}

/** Dernière bonne rangée du serveur : gardée quand il ne répond pas. */
let lastRow: { profile: string; lang: string; sentAt: string; readAt: number; items: Continue[] } | null = null;
/** Rangée « Reprendre » : celle du serveur, corrigée par ce que la télé sait de plus récent. */
export async function continueRow(): Promise<Continue[]> {
  const a = account();
  if (!a) return continueWatching();
  const lang = tmdbLang();
  // Lue il y a moins de 30 s : pas redemandée, comme sur Android TV.
  if (lastRow && lastRow.profile === a.profileId && lastRow.lang === lang && Date.now() - lastRow.readAt < 30000) return continueSince(lastRow.items, lastRow.sentAt);
  // Lu avant la demande : un envoi qui finit entre-temps n'est peut-être pas dans la réponse.
  const sentAt = store.get(SENT_AT) || '';
  try {
    const r = await guarded(api(`api/history/continue?profileId=${encodeURIComponent(a.profileId)}&language=${lang}`, { headers: bearer(), timeoutMs: 8000 }));
    if (!r.complete) throw new Error('liste incomplète');
    const server: Continue[] = (r.items || []).filter((i: any) => i.title && isTitle(i)).map(fromServer);
    lastRow = { profile: a.profileId, lang, sentAt, readAt: Date.now(), items: server };
    return continueSince(server, sentAt);
  } catch (e) {
    const now = account();
    return lastRow && now && now.profileId === lastRow.profile ? continueSince(lastRow.items, lastRow.sentAt) : continueWatching();
  }
}
/** Ce que le compte sait d'un titre, lecteurs web du site compris ; `null` sans compte ou sans réponse. */
export async function titleHistory(type: MediaType, id: number): Promise<TitleHistory | null> {
  const a = account();
  if (!a) return null;
  const r = await guarded(api(`api/history/title?profileId=${encodeURIComponent(a.profileId)}&type=${type}&id=${id}&language=${tmdbLang()}`, { headers: bearer(), timeoutMs: 8000 })).catch(() => null);
  return isCurrent(a) && r && r.title && Array.isArray(r.title.episodes) ? r.title : null;
}
/** Retire un titre de « Reprendre », ici tout de suite et sur le compte ; il revient s'il est relu. */
export function hideContinue(type: MediaType, id: number): void {
  hideLocally(type, id);
  const a = account();
  if (a) guarded(api(`api/history/continue/${type}/${id}?profileId=${encodeURIComponent(a.profileId)}`, { method: 'DELETE', headers: bearer() })).catch(() => {});
}

/** Proposés d'office à un nouveau profil : le premier que les autres n'ont pas. */
const STARTERS = ['pixar/pixar_avatar_1', 'mickey/mickey_avatar_1', 'pixar/pixar_avatar_2', 'mickey/mickey_avatar_2', 'pixar/pixar_avatar_3'].map((p) => `/avatars/${p}.png`);
/** Nouveau profil : nom à remplir, et un avatar que les autres profils n'ont pas. */
export const newDraft = (list: { avatar: string | null }[]) => ({
  original: null,
  name: '',
  avatar: STARTERS.filter((a) => !list.some((p) => p.avatar === a))[0] || STARTERS[0],
  limit: 0,
});
