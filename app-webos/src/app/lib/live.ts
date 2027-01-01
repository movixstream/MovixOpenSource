import { groupVavooChannels, logosFirst, searchChannels } from '../../../../src/utils/vavooChannelGroups';
import { vipKey } from './account';
import { t } from './i18n';
import { api, HttpError } from './service';
import * as store from './store';

/** TV en direct de la Main API : listes, chaînes, flux et favoris (cas communs : `tests/fixtures/tv-direct.json`). */
export interface Stream {
  title: string;
  url: string;
  headers: { [name: string]: string };
}
/** Serveur d'une chaîne ; [stream] : flux déjà connu (rencontre), sinon demandé au lancement. */
export interface Server {
  id: string;
  /** « FHD · #7 » : définition, puis numéro ; vide si le nom ne dit rien. Voir [serverName]. */
  label: string;
  /** Nom donné par le serveur, où la recherche regarde aussi. */
  name?: string;
  stream?: Stream;
}
export interface Channel {
  id: string;
  name: string;
  logo: string | null;
  genre: string | null;
  /** Le meilleur d'abord. */
  servers: Server[];
  /** Liste d'où elle vient. */
  catalog: string | null;
  /** Rencontre à heure fixe. */
  event: { start: number | null; competition: string; live: boolean; score: string | null; emoji: string } | null;
  playable: boolean;
}
export interface Catalog {
  id: string;
  name: string;
}
export const FAVORITES = 'favorites';
const STORE = 'live_tv_favorite_channels';
/** Rencontres : le relais du serveur demande une clé VIP. */
export const isEvents = (catalog: string) => catalog.startsWith('matches_');
const list = (x: any): any[] => (Array.isArray(x) ? x.filter((e) => e && typeof e === 'object') : []);

/** Listes lisibles sans navigateur ; les lecteurs web n'y sont pas. */
export const catalogs = (r: any, vip: boolean): Catalog[] =>
  list(r && r.catalogs)
    .filter((c) => typeof c.id === 'string' && (c.id.startsWith('vavoo_') || (vip && isEvents(c.id))))
    .map((c) => ({ id: c.id, name: c.name || c.id }));

export function channels(r: any, catalog: string): Channel[] {
  const metas: Array<{ id: string; name: string; [k: string]: any }> = list(r && r.metas).filter((m) => typeof m.id === 'string' && typeof m.name === 'string');
  if (isEvents(catalog))
    return metas.map((m) => ({
      id: m.id, name: m.name, logo: m.poster || null, genre: null, servers: [], catalog,
      event: { start: m._timestamp || null, competition: m._competition || '', live: m._isLive === true, score: m._score || null, emoji: m._emoji || '⚽' },
      playable: m._serverCount > 0,
    }));
  const byId = new Map(metas.map((m): [string, any] => [m.id, m]));
  const all = groupVavooChannels(metas).map((g): Channel => {
    const variants = g._vavooVariants.map((v) => byId.get(v.id));
    const first = (read: (m: any) => string) => variants.map(read).filter(Boolean)[0] || null;
    return {
      id: g.id, name: g.name, logo: first((m) => m.logo || m.poster), genre: first((m) => m.description), catalog, event: null, playable: true,
      servers: g._vavooVariants.map((v) => ({ id: v.id, label: [v.quality === 'Standard' ? '' : v.quality, v.server && `#${v.server.toUpperCase()}`].filter(Boolean).join(' · '), name: v.originalName })),
    };
  }).filter((c) => !/^#.*#$/.test(c.name.trim())); // Séparateurs de la liste, pas des chaînes.
  return logosFirst(all, (c) => !!c.logo);
}

export const streams = (r: any): Stream[] =>
  list(r && r.streams)
    .filter((s) => s._isEmbed !== true && (s.proxyUrl || s.url))
    .map((s) => {
      // Relais du serveur : il pose lui-même les en-têtes.
      if (s.proxyUrl) return { title: s.title || '', url: s.proxyUrl, headers: {} };
      const origin = /^https?:\/\/[^/]+/.exec(s.referer || '');
      const headers: { [name: string]: string } = origin ? { Referer: s.referer, Origin: origin[0] } : {};
      if (origin && s.userAgent) headers['User-Agent'] = s.userAgent;
      return { title: s.title || '', url: s.url, headers };
    });

/** Genres présents, le plus fourni d'abord. */
export function genres(all: Channel[]): string[] {
  const count: { [genre: string]: number } = {};
  all.forEach((c) => c.genre && (count[c.genre] = (count[c.genre] || 0) + 1));
  return Object.keys(count).sort((a, b) => count[b] - count[a] || (a < b ? -1 : 1));
}
export const search = (all: Channel[], query: string): Channel[] => searchChannels(all, query, (c) => c.servers.map((s) => s.name || ''));
/** « FHD · Serveur 7 », sinon « Standard » ; une rencontre garde le nom de son flux. */
export const serverName = (s: Server, i: number): string =>
  s.stream ? s.label || t('live_server_n', i + 1) : s.label.replace('#', `${t('live_servers')} `) || t('live_standard');

// ---------- favoris ----------

const saved = () => list(store.json<any>(STORE, []));
const idsOf = (c: Channel) => [c.id].concat(c.servers.map((s) => s.id));
const mine = () => saved().filter((f) => f.source === 'vavoo' && f.id);
/** Un favori vaut pour tous les serveurs de la chaîne. */
export const isFavorite = (c: Channel) => mine().some((f) => idsOf(c).indexOf(String(f.id)) >= 0);
export const hasFavorites = () => mine().length > 0;
export function toggleFavorite(c: Channel, now = new Date()): void {
  const keys = idsOf(c).map((id) => `vavoo:${id}`);
  store.setJson(
    STORE,
    isFavorite(c)
      ? saved().filter((f) => keys.indexOf(f.key) < 0)
      : saved().concat({ key: `vavoo:${c.id}`, source: 'vavoo', id: c.id, name: c.name, poster: c.logo, addedAt: now.toISOString(), kind: 'channel', catalogId: c.catalog }),
  );
}
/** Favoris, le dernier ajouté d'abord, avec les serveurs de [all] ; une chaîne disparue garde le serveur retenu. */
export function favorites(all: Channel[]): Channel[] {
  const seen = new Set<string>();
  return mine()
    .reverse()
    .map((f): Channel => {
      const id = String(f.id);
      return (
        all.filter((c) => idsOf(c).indexOf(id) >= 0)[0] ||
        { id, name: f.name || id, logo: f.poster || null, genre: null, servers: [{ id, label: '' }], catalog: f.catalogId || null, event: null, playable: true }
      );
    })
    .filter((c) => !seen.has(c.id) && !!seen.add(c.id));
}

// ---------- Main API ----------

const get = (path: string, headers = {}) => api(`api/livetv/${path}`, { headers, timeoutMs: 25000 });
export const loadCatalogs = async (vip: boolean) => catalogs(await get('manifest'), vip);
export async function loadChannels(catalog: string): Promise<Channel[]> {
  if (catalog !== FAVORITES) return channels(await get(`catalog/tv/${catalog}`), catalog);
  const from = Array.from(new Set(mine().map((f) => f.catalogId).filter(Boolean))) as string[];
  // Une liste injoignable n'empêche pas de montrer ses favoris.
  const found = await Promise.all(from.map((id) => loadChannels(id).catch(() => [])));
  return favorites(found.reduce<Channel[]>((a, b) => a.concat(b), []));
}
export async function loadStreams(id: string): Promise<Stream[]> {
  const key = vipKey();
  return get(`stream/tv/${id}`, key ? { 'x-access-key': key } : {}).then(streams, (e) => {
    if (e instanceof HttpError && e.status === 404) return [];
    throw e;
  });
}
