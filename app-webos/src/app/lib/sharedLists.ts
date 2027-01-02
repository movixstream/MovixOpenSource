import { api } from './service';
import * as shelves from './shelves';
import { Item, keyOf } from './tmdb';

/** Liste perso publiée par un membre (`sharedListsRoutes.js`) ; partager demande la vérification du site, absente ici. */
export interface SharedList {
  code: string;
  name: string;
  author: string;
  avatar: string | null;
  likes: number;
  items: shelves.Entry[];
}

// Contenu écrit par d'autres membres : seules les affiches de TMDB et les avatars de Movix sont chargés.
const posterOf = (v: unknown) => (typeof v === 'string' && /^\/[\w-]+\.(jpg|jpeg|png|webp|svg)$/.test(v) ? v : null);
const avatarOf = (v: unknown) => (typeof v === 'string' && /^\/avatars\/[^"\\<>?#\ud800-\udfff]+\.(png|jpg|jpeg|webp|gif|svg)$/i.test(v) && v.indexOf('..') < 0 ? v : null);

export function toShared(r: any): SharedList {
  const items = (Array.isArray(r.items) ? r.items : [])
    .filter((x: any) => x && Number(x.id) && ['movie', 'tv', 'collection'].indexOf(x.type) >= 0)
    .map((x: any) => ({ id: Number(x.id), type: x.type, title: x.title || x.name || '', poster: posterOf(x.poster_path) }));
  return { code: String(r.shareCode), name: r.listName || '', author: r.username || '', avatar: avatarOf(r.avatar), likes: Number(r.likesCount) || 0, items };
}
/** Les plus récentes d'abord ; une liste vide n'est pas montrée. */
export const sharedLists = async (): Promise<SharedList[]> =>
  ((await api('api/shared-lists/catalog?limit=60')).lists || []).filter((r: any) => r && r.shareCode).map(toShared).filter((l: SharedList) => l.items.length);
export const sharedList = async (code: string) => toShared(await api(`api/shared-lists/list/${encodeURIComponent(code)}`));

/** Films et séries de la liste, une fois chacun ; les sagas n'ont pas de fiche ici. */
export function titles(l: SharedList): Item[] {
  const seen = new Set<string>();
  return l.items
    .filter((i) => i.type !== 'collection' && !seen.has(keyOf(i)) && seen.add(keyOf(i)))
    .map((i) => ({ id: i.id, type: i.type as Item['type'], title: i.title, poster: i.poster, backdrop: null, overview: '', year: '', rating: 0 }));
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
/** Par nom de liste ou par membre. */
export const matching = (all: SharedList[], query: string) => {
  const q = fold(query);
  return all.filter((l) => fold(l.name).indexOf(q) >= 0 || fold(l.author).indexOf(q) >= 0);
};
/** Code dans ce qui est tapé : le code seul, ou l'adresse `…/list/<code>`. */
export function codeIn(text: string): string | null {
  const raw = text.trim();
  const code = raw.indexOf('/') >= 0 ? (/\/list\/([A-Za-z0-9_-]+)/.exec(raw) || [])[1] : raw;
  return code && /^[A-Za-z0-9_-]{4,32}$/.test(code) ? code : null;
}
