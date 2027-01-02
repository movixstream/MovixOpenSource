import { isFollowed } from './followed';
import { SyncOp, computeSyncOps, getArrayItemIdentity } from '../../../../src/utils/syncOps';

/** Fusion entre la bibliothèque de la télé et le profil du serveur (port de `SyncMerge.kt`). Fonctions pures. */
type Values = { [key: string]: string };
type Json = any;
const SYNCED = /^(progress_\d+|progress_tv_\d+_s\d+_e\d+|continueWatching|watchlist_(movie|tv)|watched_(movie|tv)|watched_episodes_tv_\d+|anti_spoiler|favorite_(movie|collections)|favorites_tv|watchlist_collections|custom_lists|live_tv_favorite_channels|episodeReleaseAlerts|movieReleaseAlerts|showReleaseAlerts)$/;
/** Réglages du compte que la télé suit sans jamais les envoyer : historique, recommandations, collecte de données, passages à sauter. */
const RECEIVED = ['settings_disable_history', 'settings_disable_recommendations', 'privacy_data_collection', 'playerSkipSegments'];
export const isSent = (key: string) => SYNCED.test(key) || isFollowed(key);
export const isSynced = (key: string) => RECEIVED.indexOf(key) >= 0 || isSent(key);
const isProgress = (key: string) => key.startsWith('progress_');

const parse = (raw: string | null | undefined): Json => {
  try {
    return raw === null || raw === undefined ? undefined : JSON.parse(raw);
  } catch (e) {
    return undefined;
  }
};
const isObject = (x: Json) => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (o: Json, name: string): Json => (isObject(o) && Object.prototype.hasOwnProperty.call(o, name) ? o[name] : undefined);
/** Égalité sans tenir compte de l'ordre des champs : le serveur peut les ranger autrement. */
const same = (a: Json, b: Json): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((n) => same(a[n], own(b, n)));
};
const text = (x: Json, name: string): string => {
  const v = own(x, name);
  return v === undefined || v === null || typeof v === 'object' ? '' : String(v);
};
const identity = (x: Json): string => getArrayItemIdentity(x) || JSON.stringify(x);
const byIdentity = (list: Json): Map<string, Json> => new Map((Array.isArray(list) ? list : []).map((x: Json): [string, Json] => [identity(x), x]));
const stamp = (raw: string) => text(parse(raw), 'timestamp');

/**
 * `apply` : valeurs à écrire sur la télé (`null` = supprimer) ; `send` : clés à envoyer ensuite.
 * [pending] : clés en attente, avec la valeur du serveur dont la télé est partie.
 * - Reprises : la plus récente gagne ; absente du serveur sans rien en attente : supprimée ailleurs, elle l'est ici.
 * - Autres clés : le serveur gagne, sauf écriture en attente, alors réunie à la sienne.
 */
export function merge(local: Values, remote: Values, pending: { [key: string]: string | null }) {
  const apply: { [key: string]: string | null } = {};
  const send: string[] = [];
  const empty = !Object.keys(remote).length;
  for (const key of new Set(Object.keys(local).concat(Object.keys(remote)).filter(isSynced))) {
    const l = local[key];
    const r = remote[key];
    if (l === r) continue;
    // Réglage, profil entièrement vide (panne ?) : gardé.
    if (empty && isFollowed(key) && !(key in pending)) continue;
    if (RECEIVED.indexOf(key) >= 0) {
      if (!empty) apply[key] = r === undefined ? null : r;
    } else if (isProgress(key)) {
      if (r === undefined) {
        // Profil entièrement vide : le serveur répond ainsi quand il n'a pas pu lire son fichier.
        if (key in pending || empty) send.push(key);
        else apply[key] = null;
      } else if (l === undefined) {
        // Supprimée sur la télé, et le serveur n'a pas bougé depuis : la suppression part.
        if (key in pending && pending[key] === r) send.push(key);
        else apply[key] = r;
      } else if (stamp(r) > stamp(l)) apply[key] = r;
      else send.push(key);
    } else if (key in pending) {
      if (l !== undefined && r !== undefined) {
        const both = union(l, r, pending[key]);
        if (both !== l) apply[key] = both;
      }
      send.push(key);
    } else apply[key] = r === undefined ? null : r;
  }
  return { apply, send };
}

/** Réunit deux valeurs JSON : ce que la télé a changé depuis [base] l'emporte sur le serveur ; sans [base], tout ce qu'elle a. */
export function union(local: string, remote: string, base: string | null = null): string {
  const l = parse(local);
  const r = parse(remote);
  const b = parse(base);
  if (Array.isArray(l) && Array.isArray(r)) return JSON.stringify(unionLists(l, r, b));
  if (!isObject(l) || !isObject(r)) return local;
  const out: Json = {};
  for (const name of new Set(Object.keys(r).concat(Object.keys(l)))) {
    const lv = own(l, name);
    const rv = own(r, name);
    const value = Array.isArray(lv) && Array.isArray(rv) ? unionLists(lv, rv, own(b, name)) : pick(lv, rv, own(b, name));
    if (value !== undefined) out[name] = value;
  }
  return JSON.stringify(out);
}
function unionLists(local: Json[], remote: Json[], base: Json): Json[] {
  const l = byIdentity(local);
  const r = byIdentity(remote);
  const b = byIdentity(base);
  return Array.from(new Set(Array.from(l.keys()).concat(Array.from(r.keys()))))
    .map((id) => pick(l.get(id), r.get(id), b.get(id)))
    .filter((x) => x !== undefined);
}
/** Valeur gardée ; `undefined` : retirée. */
function pick(local: Json, remote: Json, base: Json): Json {
  if (same(local, base)) return remote;
  // Titre ouvert des deux côtés : la dernière ouverture gagne.
  const localAt = text(local, 'lastAccessed');
  const remoteAt = text(remote, 'lastAccessed');
  if (localAt && remoteAt && remoteAt > localAt) return remote;
  // Liste perso changée des deux côtés : ses titres sont réunis.
  const items = own(local, 'items');
  const theirs = own(remote, 'items');
  if (!Array.isArray(items) || !Array.isArray(theirs)) return local;
  const name = same(own(local, 'name'), own(base, 'name')) ? own(remote, 'name') : own(local, 'name');
  return { ...local, name, items: unionLists(items, theirs, own(base, 'items')) };
}

/** Opérations qui portent au serveur ce que la télé a changé dans [key] depuis [base], comme le site. Vide si rien n'a changé. */
export function ops(key: string, value: string | null, base: string | null): SyncOp[] {
  if (value === null) return [{ op: 'remove', key }];
  if (value === base) return [];
  return isProgress(key) ? [{ op: 'set', key, value }] : computeSyncOps(key, base, value);
}
