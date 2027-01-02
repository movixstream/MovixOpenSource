import axios from 'axios';
import { MAIN_API } from '../config/runtime';
import type { SearchResult } from '../context/SearchContext';
import { getTmdbLanguage } from '../i18n';

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY;
/** Même délai que les télés : la recherche n'attend pas plus. */
const TIMEOUT_MS = 3000;
const MAX_ENTRIES = 40;
const cache = new Map<string, Promise<SearchResult[]>>();

async function load(query: string, language: string, signal: AbortSignal): Promise<SearchResult[]> {
  const { data } = await axios.get<{ ids: string[] }>(`${MAIN_API}/api/title-suggestions`, { params: { q: query }, signal });
  const found = await Promise.all(data.ids.map(async (id): Promise<SearchResult | null> => {
    try {
      const { data: match } = await axios.get(`https://api.themoviedb.org/3/find/${id}`, {
        params: { api_key: TMDB_API_KEY, external_source: 'imdb_id', language }, signal,
      });
      if (match.movie_results?.[0]) return { ...match.movie_results[0], media_type: 'movie' };
      return match.tv_results?.[0] ? { ...match.tv_results[0], media_type: 'tv' } : null;
    } catch {
      return null;
    }
  }));
  if (signal.aborted) throw new Error('délai dépassé');
  return found.filter((title): title is SearchResult => title !== null);
}

/**
 * TMDB ne cherche que des mots entiers : « inter » laisse Interstellar en page 2.
 * IMDb, demandé par le serveur, complète le début des mots. Jamais d'exception :
 * en panne ou trop lent, la recherche se contente de TMDB.
 */
export function fetchPopularTitles(query: string): Promise<SearchResult[]> {
  const text = query.trim().toLowerCase();
  if (text.length < 2) return Promise.resolve([]);
  const language = getTmdbLanguage();
  const key = `${language}:${text}`;
  const known = cache.get(key);
  if (known) return known;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const request = load(text, language, controller.signal)
    .catch(() => {
      cache.delete(key);
      return [];
    })
    .finally(() => clearTimeout(timer));
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, request);
  return request;
}
