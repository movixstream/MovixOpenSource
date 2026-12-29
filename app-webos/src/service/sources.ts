import { Source, SourceRequest } from '../shared/types';
import { fetchAll, text } from './http';
import * as P from './parsers';
import { errorMessage, log } from './util';
import { loadVodix } from './vodix';

/** Toutes les routes de sources de la Main API, en parallèle (port de `SourceRepository.kt`). */
export const API = 'https://api.movix.men/';
const ROUTE_MS = 35000;

interface Route {
  path: string;
  query?: { [k: string]: string | number };
  /** La clé VIP y est envoyée : le serveur rend une adresse de son relais. */
  key?: boolean;
  retryPending?: boolean;
  parse: (root: any) => Source[] | Promise<Source[]>;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Réponse d'une route : `null` si absente, `'pending'` si le serveur prépare encore. */
async function get(route: Route, vipKey: string | null): Promise<any> {
  const query = Object.keys(route.query || {}).map((k) => `${k}=${encodeURIComponent(String(route.query![k]))}`).join('&');
  const res = await fetchAll({
    url: API + route.path + (query ? `?${query}` : ''),
    headers: route.key && vipKey ? { 'x-access-key': vipKey } : {},
    timeoutMs: ROUTE_MS,
  });
  if (res.status === 202) return 'pending';
  if (res.status < 200 || res.status >= 300 || res.status === 204) return null;
  const root = JSON.parse(text(res));
  return P.isPending(root) ? 'pending' : root;
}

async function load(route: Route, vipKey: string | null): Promise<Source[]> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const root = await get(route, vipKey);
    if (root === null) return [];
    if (root !== 'pending') return route.parse(root);
    if (route.retryPending === false) return [];
    if (attempt < 2) await pause(2500);
  }
  return [];
}

async function post(path: string, body: any, timeoutMs: number): Promise<any> {
  const res = await fetchAll({ url: API + path, method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body), timeoutMs });
  if (res.status < 200 || res.status >= 300) {
    log('warn', 'sources', `${path} : refus ${res.status}`);
    return null;
  }
  return JSON.parse(text(res));
}

const target = (req: SourceRequest) =>
  req.type === 'tv' ? { kind: 'tv', tmdbId: req.tmdbId, season: req.season || 1, episode: req.episode || 1 } : { kind: 'movie', tmdbId: req.tmdbId };

async function swiftflux(req: SourceRequest, root: any): Promise<Source[]> {
  const found = await Promise.all(
    P.swiftfluxEntries(root).slice(0, 3).map(async (e) => {
      try {
        const r = await post('api/swiftflow/tv/mp4/resolve', { ...target(req), index: e.index }, 10000);
        if (!r || typeof r.url !== 'string' || !r.url.startsWith('http')) return null;
        const quality = r.quality || e.quality;
        return P.makeSource({
          provider: 'SWIFTFLUX', label: `SwiftFlux ${e.language}${e.quality ? ` - ${e.quality}` : ''}`, language: e.language, quality,
          streamUrl: r.url, kind: 'file', headers: { Referer: 'https://movix.luxe/' },
        });
      } catch (err) {
        return null;
      }
    }),
  );
  return found.filter(Boolean) as Source[];
}

/**
 * Adresse d'un flux VoltaFlux. Elle sert plusieurs heures, mais le partenaire
 * refuse (429) d'en ouvrir une neuve tant que la télé vient d'en lire une
 * autre : la même est donc rendue quand on revient sur la source.
 */
const voltafluxUrls = new Map<string, { url: string; until: number }>();

/** Oublie une adresse que l'hébergeur ne reconnaît plus. */
export function forgetVoltaflux(url: string): void {
  voltafluxUrls.forEach((v, k) => v.url === url && voltafluxUrls.delete(k));
}

export async function resolveVoltaflux(req: SourceRequest, deviceId: string): Promise<string | null> {
  const key = JSON.stringify([target(req), deviceId]);
  const known = voltafluxUrls.get(key);
  if (known && known.until > Date.now()) return known.url;
  const r = await post('api/voltaflux/tv/resolve', { ...target(req), deviceId: deviceId.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64) }, 15000);
  if (!r || typeof r.url !== 'string' || !r.url.startsWith('http')) return null;
  // Sans date de fin, l'adresse n'est gardée que le temps d'un aller-retour.
  const until = r.expire_le ? Number(r.expire_le) - 30 * 60000 : Date.now() + 10 * 60000;
  if (voltafluxUrls.size > 20) voltafluxUrls.clear();
  voltafluxUrls.set(key, { url: r.url, until });
  return r.url;
}

export function routes(req: SourceRequest): Route[] {
  const id = req.tmdbId;
  const swiftflow = (e: number | null) => async (r: any) => P.vfVostfr('SWIFTFLOW', r, e).concat(await swiftflux(req, r));
  if (req.type === 'movie') {
    const out: Route[] = [
      { path: `api/links/movie/${id}`, parse: P.links },
      { path: `api/tmdb/movie/${id}`, parse: P.coflix },
      { path: `api/purstream/movie/${id}/stream`, key: true, parse: P.purstream },
      { path: `api/fstream/movie/${id}`, parse: (r) => P.fstream(r, null) },
      { path: `api/wiflix/movie/${id}`, parse: (r) => P.vfVostfr('WIFLIX', r, null) },
      { path: `api/j1f/movie/${id}`, parse: (r) => P.vfVostfr('J1F', r, null) },
      { path: `api/swiftflow/movie/${id}`, parse: swiftflow(null) },
      { path: `api/voltaflux/movie/${id}`, retryPending: false, parse: P.voltaflux },
      { path: `api/cpasmal/movie/${id}`, parse: (r) => P.viper(r, false) },
      { path: `api/kisskh/movie/${id}`, key: true, parse: P.kisskh },
    ];
    if (req.imdbId) out.push({ path: `api/imdb/movie/${req.imdbId}`, parse: P.omega });
    return out;
  }
  const s = req.season || 1;
  const e = req.episode || 1;
  const se = { season: s, episode: e };
  const ep = { episode: e };
  return [
    { path: `api/links/tv/${id}`, query: se, parse: P.links },
    { path: `api/tmdb/tv/${id}`, query: se, parse: P.coflix },
    { path: `api/purstream/tv/${id}/stream`, query: se, key: true, parse: P.purstream },
    { path: `api/fstream/tv/${id}/season/${s}`, query: ep, parse: (r) => P.fstream(r, e) },
    { path: `api/wiflix/tv/${id}/${s}`, query: ep, parse: (r) => P.vfVostfr('WIFLIX', r, e) },
    { path: `api/j1f/tv/${id}/season/${s}`, query: ep, parse: (r) => P.vfVostfr('J1F', r, e) },
    { path: `api/swiftflow/tv/${id}/season/${s}`, query: ep, parse: swiftflow(e) },
    { path: `api/voltaflux/tv/${id}/season/${s}`, query: ep, retryPending: false, parse: P.voltaflux },
    { path: `api/cpasmal/tv/${id}/${s}/${e}`, query: ep, parse: (r) => P.viper(r, true) },
    { path: `api/kisskh/tv/${id}`, query: se, key: true, parse: P.kisskh },
    { path: `api/drama/tv/${id}`, query: se, parse: P.vox },
  ];
}

async function animeSources(req: SourceRequest): Promise<Source[]> {
  const a = req.anime;
  if (!a) return [];
  const fresh = await get({ path: `anime/episode/${encodeURIComponent(a.slug)}`, query: { season: a.season, episode: a.index }, parse: () => [] }, null).catch(() => null);
  const links = fresh && Array.isArray(fresh.streaming_links) ? fresh.streaming_links : [];
  return P.anime(links.some((l: any) => l && Array.isArray(l.players) && l.players.length) ? links : a.links);
}

/** Appelle [found] à chaque route qui répond : l'interface n'attend pas la plus lente. */
export async function loadSources(req: SourceRequest, found: (list: Source[]) => void): Promise<void> {
  const vipKey = req.vipKey || null;
  const jobs: Array<[string, () => Promise<Source[]>]> = [['anime', () => animeSources(req)]];
  if (!req.animeMode) {
    jobs.push(['vodix', () => loadVodix(req, (path) => get({ path, parse: () => [] }, null).then((r) => (r === 'pending' ? null : r)))]);
    for (const r of routes(req)) jobs.push([r.path, () => load(r, vipKey)]);
  }
  await Promise.all(
    jobs.map(async ([name, job]) => {
      const started = Date.now();
      try {
        const list = await job();
        log('info', 'sources', `${name} : ${list.length} source(s), ${Date.now() - started} ms`);
        if (list.length) found(list);
      } catch (e) {
        log('warn', 'sources', `${name} : ${errorMessage(e)}`);
      }
    }),
  );
}
