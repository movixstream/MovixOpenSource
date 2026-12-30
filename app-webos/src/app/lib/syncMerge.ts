/** Fusion entre la bibliothèque de la télé et le profil du serveur (port de `SyncMerge.kt`). Fonctions pures. */
type Values = { [key: string]: string };
type Json = any;
export interface SyncOp {
  op: 'set' | 'remove' | 'arrayAdd' | 'arrayRemove' | 'objPatch';
  key: string;
  value?: Json;
  delta?: { set?: { [name: string]: Json }; remove?: string[] };
}

const SYNCED = /^(progress_\d+|progress_tv_\d+_s\d+_e\d+|continueWatching|watchlist_(movie|tv)|watched_(movie|tv)|watched_episodes_tv_\d+)$/;
export const isSynced = (key: string) => SYNCED.test(key);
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
/** Même règle que le serveur (`getArrayItemIdentity`) : ses `arrayAdd` et `arrayRemove` s'y fient. */
const serverIdentity = (x: Json): string | null => {
  const episode = own(x, 'episodeInfo');
  const id = [text(x, 'type'), text(x, 'id'), text(episode, 'season'), text(episode, 'episode')].join('|');
  return id === '|||' ? null : id;
};
const identity = (x: Json): string => serverIdentity(x) || JSON.stringify(x);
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
    if (isProgress(key)) {
      if (r === undefined) {
        // Profil entièrement vide : le serveur répond ainsi quand il n'a pas pu lire son fichier.
        if (key in pending || empty) send.push(key);
        else apply[key] = null;
      } else if (l === undefined || stamp(r) > stamp(l)) apply[key] = r;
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
  return localAt && remoteAt && remoteAt > localAt ? remote : local;
}

/** Au plus autant de changements par opération : le serveur en refuse plus de 200. */
const MAX_CHANGES = 100;
const chunks = <T>(list: T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += MAX_CHANGES) out.push(list.slice(i, i + MAX_CHANGES));
  return out;
};

/**
 * Opérations qui portent au serveur ce que la télé a changé dans [key] depuis [base], comme le site :
 * la valeur entière effacerait ce qu'un autre appareil vient d'y ajouter. Vide si rien n'a changé.
 */
export function ops(key: string, value: string | null, base: string | null): SyncOp[] {
  if (value === null) return [{ op: 'remove', key }];
  if (value === base) return [];
  const now = isProgress(key) ? undefined : parse(value);
  const before = parse(base);
  if (Array.isArray(now)) {
    const { added, removed } = changes(now, before);
    // `arrayAdd` ne remplace pas un élément déjà là : l'ancien est d'abord retiré.
    return removed.map((x): SyncOp => ({ op: 'arrayRemove', key, value: x })).concat(added.map((x): SyncOp => ({ op: 'arrayAdd', key, value: x })));
  }
  if (isObject(now)) return patches(now, isObject(before) ? before : {}).map((delta): SyncOp => ({ op: 'objPatch', key, delta }));
  return [{ op: 'set', key, value }];
}
function patches(now: Json, before: Json): NonNullable<SyncOp['delta']>[] {
  const out: NonNullable<SyncOp['delta']>[] = [];
  const values: string[] = [];
  for (const name of Object.keys(now)) {
    const value = now[name];
    if (same(value, own(before, name))) continue;
    // Le serveur perdrait les éléments sans identifiant (anciens films, un simple nombre) : liste entière.
    if (!Array.isArray(value) || value.some((x) => serverIdentity(x) === null)) {
      values.push(name);
      continue;
    }
    const { added, removed } = changes(value, own(before, name));
    // Ici un ajout remplace l'élément de même identité : ne retirer que les disparus.
    const kept = byIdentity(value);
    chunks(added).forEach((add) => out.push({ set: { [name]: { __arrayPatch: { add } } } }));
    chunks(removed.filter((x) => !kept.has(identity(x)))).forEach((remove) => out.push({ set: { [name]: { __arrayPatch: { remove } } } }));
  }
  chunks(values).forEach((names) => {
    const set: Json = {};
    names.forEach((n) => (set[n] = now[n]));
    out.push({ set });
  });
  chunks(Object.keys(before).filter((n) => own(now, n) === undefined)).forEach((remove) => out.push({ remove }));
  return out;
}
/** Éléments nouveaux ou modifiés, et anciennes versions à retirer. */
function changes(now: Json[], before: Json): { added: Json[]; removed: Json[] } {
  const a = byIdentity(now);
  const b = byIdentity(before);
  return {
    added: Array.from(a.keys()).filter((id) => !same(a.get(id), b.get(id))).map((id) => a.get(id)),
    removed: Array.from(b.keys()).filter((id) => !same(a.get(id), b.get(id))).map((id) => b.get(id)),
  };
}
