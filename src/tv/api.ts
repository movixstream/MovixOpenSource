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

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

export async function mainApi<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = options.token === undefined ? getStoredToken() : options.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${MAIN_API}/api${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return await response.json() as T;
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
