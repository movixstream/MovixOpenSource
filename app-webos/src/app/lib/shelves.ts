import { MediaType } from '../../shared/types';
import * as store from './store';

/** Étagères et listes perso : mêmes clés et mêmes règles que le site (cas communs : `tests/fixtures/listes.json`). */
export type Shelf = 'watchlist' | 'favorites' | 'watched';
export const SHELVES: Shelf[] = ['watchlist', 'favorites', 'watched'];
/** Le site ne nomme pas de la même façon les favoris des films et ceux des séries. */
const KEYS: { [s in Shelf]: { movie: string; tv: string; collection?: string } } = {
  watchlist: { movie: 'watchlist_movie', tv: 'watchlist_tv', collection: 'watchlist_collections' },
  favorites: { movie: 'favorite_movie', tv: 'favorites_tv', collection: 'favorite_collections' },
  watched: { movie: 'watched_movie', tv: 'watched_tv' },
};
export const LISTS = 'custom_lists';

export type EntryType = MediaType | 'collection';
/** Titre rangé ; `collection` : une saga. */
export interface Entry {
  id: number;
  type: EntryType;
  title: string;
  poster: string | null;
}
export interface CustomList {
  /** Nombre ou texte selon l'écran du site qui l'a créée : comparé en texte. */
  id: string;
  name: string;
  items: Entry[];
}

const array = (raw: any): any[] => (Array.isArray(raw) ? raw : []);
const read = (key: string) => array(store.json<any>(key, []));
/** Le site garde parfois un simple numéro. */
const idOf = (x: any) => Number(x && typeof x === 'object' ? x.id : x) || 0;
const toEntry = (x: any, type: EntryType): Entry => ({ id: idOf(x), type, title: (x && (x.title || x.name)) || '', poster: (x && x.poster_path) || null });
/** Le site lit le nom d'une saga dans `name`. */
const saved = (i: Entry, now: Date) => ({ id: i.id, type: i.type, title: i.title, ...(i.type === 'collection' ? { name: i.title } : {}), poster_path: i.poster, addedAt: now.toISOString() });

/** Titres d'une étagère, le dernier ajouté d'abord. */
export function entries(shelf: Shelf): Entry[] {
  const all: Array<{ at: string; entry: Entry }> = [];
  (Object.keys(KEYS[shelf]) as EntryType[]).forEach((type) =>
    read(KEYS[shelf][type]!).forEach((x) => idOf(x) && all.push({ at: (x && x.addedAt) || '', entry: toEntry(x, type) })),
  );
  return all.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? 1 : -1)).map((x) => x.entry);
}
export const has = (shelf: Shelf, i: { type: EntryType; id: number }) => read(KEYS[shelf][i.type]!).some((x) => idOf(x) === i.id);
/** Ajoute en tête, ou retire. */
export function toggle(shelf: Shelf, i: Entry, now = new Date()): void {
  const key = KEYS[shelf][i.type]!;
  const rest = read(key).filter((x) => idOf(x) !== i.id);
  store.setJson(key, has(shelf, i) ? rest : [saved(i, now)].concat(rest));
}

const isList = (l: any) => !!l && typeof l === 'object' && (typeof l.id === 'string' || typeof l.id === 'number') && typeof l.name === 'string';
const isItem = (i: Entry) => (x: any) => !!x && x.type === i.type && idOf(x) === i.id;
export const lists = (): CustomList[] =>
  read(LISTS)
    .filter(isList)
    .map((l) => ({
      id: String(l.id),
      name: l.name,
      items: array(l.items).filter((x) => idOf(x) && (x.type === 'movie' || x.type === 'tv' || x.type === 'collection')).map((x) => toEntry(x, x.type)),
    }));
export const inList = (l: CustomList, i: { type: string; id: number }) => l.items.some((x) => x.type === i.type && x.id === i.id);

/** Change une liste ; ses autres champs et les autres listes restent tels quels, même abîmés. */
function edit(id: string, change: (l: any) => any): void {
  store.setJson(LISTS, read(LISTS).map((l) => (isList(l) && String(l.id) === id ? { ...l, ...change(l) } : l)));
}
export function toggleInList(id: string, i: Entry, now = new Date()): void {
  edit(id, (l) => {
    const items = array(l.items);
    return { items: items.some(isItem(i)) ? items.filter((x) => !isItem(i)(x)) : [saved(i, now)].concat(items) };
  });
}
/** Nouvelle liste, à la fin ; rend son identifiant, ou `null` si le nom est vide. */
export function createList(name: string, i?: Entry | Entry[], now = new Date()): string | null {
  if (!name.trim()) return null;
  const id = String(now.getTime());
  store.setJson(LISTS, read(LISTS).concat({ id, name: name.trim(), items: (i ? ([] as Entry[]).concat(i) : []).map((x) => saved(x, now)), createdAt: now.toISOString() }));
  return id;
}
export function renameList(id: string, name: string): void {
  if (name.trim()) edit(id, () => ({ name: name.trim() }));
}
export function deleteList(id: string): void {
  store.setJson(LISTS, read(LISTS).filter((l) => !(isList(l) && String(l.id) === id)));
}
