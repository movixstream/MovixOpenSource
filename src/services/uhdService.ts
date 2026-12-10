import axios from 'axios';

const MAIN_API = import.meta.env.VITE_MAIN_API || '';

export type UhdKind = 'movie' | 'tv';

/**
 * Listes de la page, dans l'ordre du filtre : tout le catalogue, la 4K, la
 * 1080p, puis le reste (720p, SD ou qualité non indiquée).
 */
export type UhdQuality = 'all' | '4k' | '1080p' | 'other';
const QUALITIES: readonly UhdQuality[] = ['all', '4k', '1080p', 'other'];

/** Meilleure qualité d'un titre ; absente quand elle n'est pas connue. */
export type UhdBest = '4k' | '1080p' | '720p' | 'sd';
const BESTS: readonly UhdBest[] = ['4k', '1080p', '720p', 'sd'];

export interface UhdTitle {
  kind: UhdKind;
  tmdb: number;
  title: string;
  poster: string | null;
  backdrop: string | null;
  year: string;
  /** Durée d'un film, en minutes (0 si inconnue). */
  runtime?: number;
  genres?: string[];
  /** Résumé court (280 caractères au plus). */
  overview?: string;
  /** Logo TMDB : titres en route et derniers arrivés seulement. */
  logo?: string | null;
  /** Séries : épisodes concernés et leurs saisons. */
  episodes?: number;
  seasons?: number[];
  /** Séries : épisodes concernés, saison par saison. */
  seasonEpisodes?: { season: number; episodes: number[] }[];
  /** Meilleure qualité de ce qui est concerné (badge des affiches). */
  best?: UhdBest;
}

/** Titre déjà lisible (dans la qualité demandée, ou dans n'importe laquelle pour « all »). */
export interface UhdAvailable extends UhdTitle {
  addedAt: string;
}

/** Titre en route : avancement de chaque étape, de 0 à 100. */
export interface UhdUpcoming extends UhdTitle {
  /** Téléchargement (torrent ou lien 1fichier). */
  download: number;
  /** Copie du fichier téléchargé dans Vodix. */
  transfer: number;
  /** Encodage par Vodix. */
  encoding: number;
  /** Secondes avant la fin du téléchargement, si le serveur la connaît. */
  eta: number | null;
}

export interface UhdBoard {
  /** Liste rendue : la 4K quand l'API ne connaît pas encore celle demandée. */
  quality: UhdQuality;
  /** Qualités que l'API sait rendre (le sélecteur n'apparaît qu'à partir de deux). */
  qualities: UhdQuality[];
  updatedAt: string | null;
  available: UhdAvailable[];
  upcoming: UhdUpcoming[];
}

const isQuality = (value: unknown): value is UhdQuality => QUALITIES.includes(value as UhdQuality);
const bestOf = (value: unknown): UhdBest | undefined => (BESTS.includes(value as UhdBest) ? (value as UhdBest) : undefined);

/** Tableau d'une liste de la page sur Vodix (titres TMDB dans la langue demandée). */
export async function fetchUhdBoard(lang: 'fr' | 'en', quality: UhdQuality, signal?: AbortSignal): Promise<UhdBoard> {
  const params: Record<string, string> = {};
  if (lang === 'en') params.lang = lang;
  if (quality !== '4k') params.quality = quality;
  const { data } = await axios.get<Partial<UhdBoard>>(`${MAIN_API}/api/vodix/4k`, {
    params: Object.keys(params).length ? params : undefined,
    timeout: 20000,
    signal,
  });
  const qualities = (Array.isArray(data.qualities) ? data.qualities : []).filter(isQuality);
  const available = (Array.isArray(data.available) ? data.available : []).map((item) => ({ ...item, best: bestOf(item.best) }));
  const upcoming = (Array.isArray(data.upcoming) ? data.upcoming : []).map((item) => ({
    ...item,
    best: bestOf(item.best),
    // Une API pas encore à jour ne rend pas la copie : elle compte alors comme finie
    // dès que le téléchargement l'est.
    transfer: typeof item.transfer === 'number' ? item.transfer : item.download >= 100 ? 100 : 0,
  }));
  return {
    // Une API pas encore à jour ignore `quality` et rend la 4K.
    quality: isQuality(data.quality) ? data.quality : '4k',
    qualities: qualities.length ? qualities : ['4k'],
    updatedAt: data.updatedAt ?? null,
    available,
    upcoming,
  };
}
