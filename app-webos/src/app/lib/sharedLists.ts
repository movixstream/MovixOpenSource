import { api } from './service';
import * as shelves from './shelves';
import { keyOf } from './tmdb';

/** Liste perso publiée par un membre (`sharedListsRoutes.js`) ; partager demande la vérification du site, absente ici. */
export interface SharedList {
  code: string;
  name: string;
  author: string;
  avatar: string | null;
  likes: number;
  /** Jour de publication, en millisecondes. */
  at: number;
  items: shelves.Entry[];
}

// Contenu écrit par d'autres membres : seules les affiches de TMDB et les avatars de Movix sont chargés.
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const posterOf = (v: unknown) => (typeof v === 'string' && /^\/[\w-]+\.(jpg|jpeg|png|webp|svg)$/.test(v) ? v : null);
const avatarOf = (v: unknown) => (typeof v === 'string' && /^\/avatars\/[^"\\<>?#\ud800-\udfff]+\.(png|jpg|jpeg|webp|gif|svg)$/i.test(v) && v.indexOf('..') < 0 ? v : null);

export function toShared(r: any): SharedList {
  const items = (Array.isArray(r.items) ? r.items : [])
    .filter((x: any) => x && Number(x.id) && ['movie', 'tv', 'collection'].indexOf(x.type) >= 0)
    .map((x: any) => ({ id: Number(x.id), type: x.type, title: text(x.title) || text(x.name), poster: posterOf(x.poster_path) }));
  return { code: String(r.shareCode), name: text(r.listName), author: text(r.username), avatar: avatarOf(r.avatar), likes: Number(r.likesCount) || 0, at: Number(r.sharedAt) || 0, items };
}
/** La liste publiée en dernier d'abord ; une liste vide n'est pas montrée. */
export const catalog = (all: any[]): SharedList[] =>
  all.filter((r, n) => r && r.shareCode && all.findIndex((x) => x && x.shareCode === r.shareCode) === n).map(toShared).filter((l) => l.items.length).sort((a, b) => b.at - a.at);
export const sharedLists = async (): Promise<SharedList[]> => catalog((await api('api/shared-lists/catalog?limit=60')).lists || []);
export const sharedList = async (code: string) => toShared(await api(`api/shared-lists/list/${encodeURIComponent(code)}`));

/** Films, séries et sagas de la liste, une fois chacun. */
export function titles(l: SharedList): shelves.Entry[] {
  const seen = new Set<string>();
  return l.items.filter((i) => !seen.has(keyOf(i)) && seen.add(keyOf(i)));
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
/** Par nom de liste, membre, code ou titre contenu. */
export const matching = (all: SharedList[], query: string) => {
  const q = fold(query);
  return all.filter((l) => [l.name, l.author, l.code].concat(l.items.map((i) => i.title)).some((x) => fold(x).indexOf(q) >= 0));
};
/** Code dans ce qui est tapé : le code seul, ou l'adresse `…/list/<code>`. */
export function codeIn(text: string): string | null {
  const raw = text.trim();
  const code = raw.indexOf('/') >= 0 ? (/\/list\/([A-Za-z0-9_-]+)/.exec(raw) || [])[1] : raw;
  return code && /^[A-Za-z0-9_-]{4,32}$/.test(code) ? code : null;
}
