import { useEffect, useState } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { getTmdbLanguage } from '@/i18n';
import { formatDuration } from '@/utils/duration';
import { localDay } from '@/utils/tvSeasons';

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';

interface Details {
  runtime?: number | null;
  genres?: Array<{ name: string }>;
  seasons?: Array<{ season_number: number; air_date?: string | null }>;
}

const known = new Map<string, Promise<Details>>();

function loadDetails(type: string, id: number): Promise<Details> {
  const language = getTmdbLanguage();
  const key = `${type}:${id}:${language}`;
  let details = known.get(key);
  if (!details) {
    details = axios.get<Details>(`https://api.themoviedb.org/3/${type}/${id}`, { params: { api_key: TMDB_API_KEY, language } }).then(({ data }) => data);
    details.catch(() => known.delete(key));
    known.set(key, details);
  }
  return details;
}

/** Bandeau : durée ou saisons déjà sorties, puis deux genres, comme sur les télés. Vide tant qu'on ne sait pas. */
export function useTitleFacts(type: 'movie' | 'tv', id: number, enabled: boolean): string[] {
  const { t, i18n } = useTranslation();
  const [details, setDetails] = useState<Details | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    setDetails(null);
    loadDetails(type, id).then((found) => { if (!cancelled) setDetails(found); }, () => undefined);
    return () => { cancelled = true; };
  }, [type, id, enabled, i18n.language]);

  if (!details) return [];
  const seasons = (details.seasons ?? []).filter((season) => season.season_number > 0 && season.air_date && season.air_date <= localDay()).length;
  const length = type === 'tv'
    ? seasons > 0 && t('details.seasonsCount', { count: seasons })
    : Boolean(details.runtime) && formatDuration(details.runtime ?? 0, i18n.language);
  const genres = (details.genres ?? []).slice(0, 2).map(({ name }) => name).join(', ');
  return [length, genres].filter((fact): fact is string => Boolean(fact));
}
