import data from '../../../../src/data/rows.json';
import { Item, keyOf, RowSpec } from './tmdb';

/** Rangées de chaque page, les mêmes sur toutes les applis : `src/data/rows.json`. */
export const ROWS = Object.keys(data.rows).reduce((o: { [id: string]: RowSpec }, id) => {
  o[id] = { id, path: '', type: 'movie', params: {}, ...(data.rows as any)[id] };
  return o;
}, {});
export const PAGES: { [page: string]: string[] } = data.pages;
export const HOME_EXTRAS = data.homeExtras;
/** Plateformes et sagas proposées (identifiants TMDB). */
export const PROVIDERS = data.providers;
export const SAGAS = data.sagas;
/** Sans les rangées d'une autre saison (Noël, Halloween). */
export const inSeason = (ids: string[], month = new Date().getMonth() + 1) => ids.filter((id) => !ROWS[id].month || ROWS[id].month === month);
/** Rangée d'un seul groupe : « Parce que tu as regardé Dune ». */
export const groupRow = (row: RowSpec, key: string, name: string): RowSpec => ({
  ...row, id: `${row.id}:${key}`, fr: row.each!.fr.replace('{{name}}', () => name), en: row.each!.en.replace('{{name}}', () => name),
});

/** Un titre n'est montré que dans la première rangée où il apparaît ; une rangée se complète jusqu'à huit avec ceux déjà vus, et un classement garde tous les siens. */
export function unseen(items: Item[], seen: Set<string>, rank: boolean): Item[] {
  const missing = rank ? items.length : 8 - items.filter((i) => !seen.has(keyOf(i))).length;
  const back = new Set(items.filter((i) => seen.has(keyOf(i))).slice(0, Math.max(0, missing)));
  const shown = items.filter((i) => !seen.has(keyOf(i)) || back.has(i));
  shown.forEach((i) => seen.add(keyOf(i)));
  return shown;
}
