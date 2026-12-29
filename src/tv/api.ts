/**
 * Client API de l'application TV webOS légère (tv.html).
 *
 * - TMDB pour le catalogue (clé injectée au build via VITE_TMDB_API_KEY).
 * - Main API Movix pour les profils et les actions de compte
 *   (VITE_MAIN_API, vide en local → requêtes relatives `/api/...` relayées
 *   par le serveur de test).
 */

export const MAIN_API = (import.meta.env.VITE_MAIN_API || '').replace(/\/+$/, '');
const TMDB_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p';

export type MediaType = 'movie' | 'tv';

export interface TmdbItem {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  genre_ids?: number[];
  number_of_seasons?: number;
  runtime?: number;
  genres?: Array<{ id: number; name: string }>;
  seasons?: Array<{ season_number: number; name?: string; episode_count?: number }>;
}

export interface TmdbListResponse {
  results: TmdbItem[];
  total_pages?: number;
  page?: number;
}

export interface Profile {
  id: string;
  name: string;
  avatar?: string;
  ageRestriction?: number;
  isDefault?: boolean;
}

const cache = new Map<string, Promise<unknown>>();

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

export function tmdbImage(path: string | null | undefined, size: 'w342' | 'w500' | 'w780' | 'w1280'): string {
  return path ? `${IMG_BASE}/${size}${path}` : '';
}

export function tmdb<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
  const search = new URLSearchParams();
  search.set('api_key', TMDB_KEY);
  search.set('language', 'fr-FR');
  Object.keys(params).forEach((key) => search.set(key, String(params[key])));
  const url = `${TMDB_BASE}${path}?${search.toString()}`;
  const existing = cache.get(url);
  if (existing) return existing as Promise<T>;
  const request = fetchJson<T>(url);
  cache.set(url, request);
  request.catch(() => { cache.delete(url); });
  return request;
}

export function getTrending(): Promise<TmdbListResponse> {
  return tmdb<TmdbListResponse>('/trending/all/week');
}

export function getPopular(mediaType: MediaType, page = 1): Promise<TmdbListResponse> {
  return tmdb<TmdbListResponse>(`/${mediaType}/popular`, { page });
}

export function searchTmdb(query: string): Promise<TmdbListResponse> {
  return tmdb<TmdbListResponse>('/search/multi', { query, include_adult: 'false', page: 1 });
}

export function getDetails(mediaType: MediaType, id: string | number): Promise<TmdbItem> {
  return tmdb<TmdbItem>(`/${mediaType}/${id}`);
}

export interface TmdbEpisode {
  episode_number: number;
  name?: string;
  still_path?: string | null;
  air_date?: string;
}

export interface TmdbSeason {
  episodes?: TmdbEpisode[];
}

export function getSeason(tvId: string | number, season: number): Promise<TmdbSeason> {
  return tmdb<TmdbSeason>(`/tv/${tvId}/season/${season}`);
}

export interface SwiftFluxFile {
  url: string;
  label?: string;
  quality?: string;
  language?: string;
}

/** Fichier MP4 SwiftFlux (route télé ouverte, sans captcha ni compte). */
export async function resolveSwiftFlux(
  mediaType: MediaType,
  id: string | number,
  season?: number,
  episode?: number,
  index = 0,
): Promise<SwiftFluxFile | null> {
  const body: Record<string, unknown> = { kind: mediaType, tmdbId: Number(id), index };
  if (mediaType === 'tv') {
    body.season = season || 1;
    body.episode = episode || 1;
  }
  try {
    const data = await mainApi<{ success?: boolean; url?: string; label?: string; quality?: string; language?: string }>(
      '/swiftflow/tv/mp4/resolve',
      { method: 'POST', body, token: null },
    );
    if (data && data.success !== false && typeof data.url === 'string' && data.url.indexOf('http') === 0) {
      return { url: data.url, label: data.label, quality: data.quality, language: data.language };
    }
  } catch {
    // Pas de fichier SwiftFlux pour ce titre.
  }
  return null;
}

/** Liens MP4 directs de la route `/api/links` (souvent présents pour les films). */
export async function fetchDirectMp4Links(
  mediaType: MediaType,
  id: string | number,
  season?: number,
  episode?: number,
): Promise<string[]> {
  const path = mediaType === 'movie'
    ? `/links/movie/${id}`
    : `/links/tv/${id}?season=${season || 1}&episode=${episode || 1}`;
  try {
    const payload = await mainApi<{ data?: unknown }>(path, { token: null });
    const found: string[] = [];
    const visit = (node: unknown): void => {
      if (typeof node === 'string') {
        if (/^https?:\/\//i.test(node) && /\.mp4(\?|$)/i.test(node) && found.indexOf(node) === -1) found.push(node);
        return;
      }
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (node && typeof node === 'object') {
        const record = node as Record<string, unknown>;
        if (typeof record.url === 'string') visit(record.url);
        if (Array.isArray(record.links)) visit(record.links);
      }
    };
    visit(payload.data);
    return found.slice(0, 3);
  } catch {
    return [];
  }
}

/** En local (MAIN_API vide), le CDN SwiftFlux exige un Referer Movix : on passe par le relais du serveur de test. */
export function mediaPlaybackUrl(url: string): string {
  if (MAIN_API) return url;
  return `/media?url=${encodeURIComponent(url)}`;
}

export function getVipKey(): string | null {
  try {
    const key = localStorage.getItem('access_code');
    return key && key.trim() ? key.trim() : null;
  } catch {
    return null;
  }
}

export interface VipCheckResult {
  vip?: boolean;
  expiresAt?: string | number | null;
  reason?: string;
}

export async function verifyVipKey(key: string): Promise<VipCheckResult | null> {
  try {
    return await mainApi<VipCheckResult>('/check-vip', { token: null, headers: { 'x-access-key': key } });
  } catch {
    return null;
  }
}

export interface ResolvedSource {
  label: string;
  url: string;
  kind: 'hls' | 'file';
}

/**
 * Sources embed résolues par le serveur Movix (`?resolve=1`).
 * Réservé aux clés VIP : sans clé valide, les routes rendent les liens embed
 * sans `m3u8Url` et cette fonction ne trouve rien.
 */
export async function fetchResolvedEmbedSources(
  mediaType: MediaType,
  id: string | number,
  season: number | undefined,
  episode: number | undefined,
  vipKey: string,
): Promise<ResolvedSource[]> {
  if (!vipKey) return [];
  const s = season || 1;
  const e = episode || 1;
  const routes: Array<{ name: string; path: string }> = mediaType === 'movie'
    ? [
        { name: 'FStream', path: `/fstream/movie/${id}?resolve=1` },
        { name: 'Wiflix', path: `/wiflix/movie/${id}?resolve=1` },
        { name: 'SwiftFlow', path: `/swiftflow/movie/${id}?resolve=1` },
        { name: 'Multi', path: `/tmdb/movie/${id}?resolve=1` },
        { name: 'Viper', path: `/cpasmal/movie/${id}?resolve=1` },
        { name: 'Bravo', path: `/purstream/movie/${id}/stream` },
      ]
    : [
        { name: 'FStream', path: `/fstream/tv/${id}/season/${s}?episode=${e}&resolve=1` },
        { name: 'Wiflix', path: `/wiflix/tv/${id}/${s}?episode=${e}&resolve=1` },
        { name: 'SwiftFlow', path: `/swiftflow/tv/${id}/season/${s}?episode=${e}&resolve=1` },
        { name: 'Multi', path: `/tmdb/tv/${id}?season=${s}&episode=${e}&resolve=1` },
        { name: 'Viper', path: `/cpasmal/tv/${id}/${s}/${e}?episode=${e}&resolve=1` },
        { name: 'Bravo', path: `/purstream/tv/${id}/stream?season=${s}&episode=${e}` },
      ];

  const groups = await Promise.all(routes.map(async (route) => {
    const found: ResolvedSource[] = [];
    try {
      const data = await mainApi<unknown>(route.path, { token: null, headers: { 'x-access-key': vipKey } });
      const visit = (node: unknown, depth: number): void => {
        if (!node || depth > 8) return;
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i++) visit(node[i], depth + 1);
          return;
        }
        if (typeof node !== 'object') return;
        const record = node as Record<string, unknown>;
        const m3u8 = typeof record.m3u8Url === 'string' ? record.m3u8Url : '';
        if (m3u8 && /^https?:\/\//i.test(m3u8)) {
          const language = typeof record.language === 'string' ? record.language : '';
          const qualityRaw = typeof record.quality === 'string' ? record.quality.split('/')[0].trim() : '';
          const checker = typeof record.player === 'string'
            ? record.player
            : (typeof record.name === 'string' ? record.name : '');
          found.push({
            label: [route.name, checker || qualityRaw || language].filter(Boolean).join(' · '),
            url: m3u8,
            kind: 'hls',
          });
        } else if (typeof record.url === 'string' && /^https?:\/\//i.test(record.url) && /\.m3u8(\?|$)/i.test(record.url)) {
          const name = typeof record.name === 'string' ? record.name : '';
          found.push({ label: [route.name, name].filter(Boolean).join(' · '), url: record.url, kind: 'hls' });
        } else if (typeof record.url === 'string' && record.url.indexOf('/cinep-proxy') !== -1) {
          const name = typeof record.name === 'string' ? record.name : '';
          const format = typeof record.format === 'string' ? record.format.toLowerCase() : '';
          found.push({
            label: [route.name, name].filter(Boolean).join(' · '),
            url: record.url,
            kind: format.indexOf('mp4') >= 0 ? 'file' : 'hls',
          });
        }
        const keys = Object.keys(record);
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i];
          if (key === 'm3u8Url' || key === 'url') continue;
          visit(record[key], depth + 1);
        }
      };
      visit(data, 0);
    } catch {
      // Route en erreur : on garde les sources des autres.
    }
    return found;
  }));

  const merged: ResolvedSource[] = [];
  const seen: Record<string, boolean> = {};
  for (let i = 0; i < groups.length; i++) {
    const list = groups[i];
    for (let j = 0; j < list.length; j++) {
      const source = list[j];
      if (seen[source.url]) continue;
      seen[source.url] = true;
      merged.push(source);
      if (merged.length >= 12) return merged;
    }
  }
  return merged;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

export async function mainApi<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers || {}) };
  const token = options.token === undefined ? getStoredToken() : options.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(`${MAIN_API}/api${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchProfiles(): Promise<Profile[]> {
  const data = await mainApi<{ profiles?: Profile[] }>('/profiles');
  return Array.isArray(data.profiles) ? data.profiles : [];
}

export async function deleteCurrentSession(): Promise<void> {
  const token = getStoredToken();
  let sessionId: string | null = null;
  try {
    sessionId = localStorage.getItem('session_id');
  } catch {
    sessionId = null;
  }
  if (!token || !sessionId) return;
  try {
    await mainApi('/sessions/delete', { method: 'POST', body: { sessionId }, token });
  } catch {
    // La déconnexion locale reste valable même si le serveur est injoignable.
  }
}

const SESSION_KEYS = [
  'auth_token',
  'session_id',
  'auth',
  'auth_method',
  'resolved_user_type',
  'resolved_user_id',
  'user_id',
  'user_name',
  'user_type',
  'avatar_url',
  'discord_auth',
  'discord_user',
  'discord_token',
  'google_auth',
  'google_user',
  'google_token',
  'bip39_auth',
  'is_vip',
  'access_code',
  'access_code_expires',
  'selected_profile_id',
  'requires_username_change',
];

export function clearSessionStorage(): void {
  try {
    SESSION_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}
