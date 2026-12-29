/** Types communs à l'interface et au service local. */
export type HeaderMap = { [name: string]: string };
export type MediaType = 'movie' | 'tv';
export type Lang = 'VF' | 'VOSTFR' | 'VO' | 'UNKNOWN';
export type StreamKind = 'hls' | 'file';

/** Route de la Main API d'où vient une source (mêmes noms que `Provider` dans app-tv). */
export type Provider =
  | 'LINKS' | 'COFLIX' | 'OMEGA' | 'PURSTREAM' | 'FSTREAM' | 'WIFLIX' | 'J1F' | 'SWIFTFLOW'
  | 'SWIFTFLUX' | 'VOLTAFLUX' | 'VIPER' | 'KISSKH' | 'VOX' | 'ANIME' | 'VODIX';

export interface Subtitle {
  url: string;
  label: string;
  lang: string;
  format: string;
  isDefault?: boolean;
  forced?: boolean;
  headers?: HeaderMap;
  /** « Shegu », « OpenSubtitles » pour ceux cherchés à part. */
  source?: string;
  downloads?: number;
}

export interface Source {
  id: string;
  provider: Provider;
  label: string;
  language: Lang;
  /** Version exacte quand `language` la résume mal (VF2, VFQ, MULTI…). */
  langTag?: string | null;
  shownLang?: string | null;
  quality?: string | null;
  host?: string | null;
  embedUrl?: string | null;
  streamUrl?: string | null;
  kind: StreamKind;
  subtitles: Subtitle[];
  headers: HeaderMap;
  extracted?: boolean;
  /** Adresse à demander au moment de lire (VoltaFlux). */
  onDemand?: boolean;
}

export interface AnimeTarget {
  slug: string;
  season: string;
  index: number;
  links: Array<{ language: string; players: string[] }>;
}

export interface SourceRequest {
  type: MediaType;
  tmdbId: number;
  season?: number;
  episode?: number;
  imdbId?: string | null;
  /** Numéros d'anime-sama : seules ses sources comptent. */
  animeMode?: boolean;
  anime?: AnimeTarget | null;
  vipKey?: string | null;
}

export interface Variant {
  height: number | null;
  codecs: string[];
}
export type Probe = { state: 'found'; variants: Variant[] } | { state: 'unknown' } | { state: 'unreachable' };

export interface ExtractionResult {
  embedUrl: string;
  url: string | null;
  headers: HeaderMap;
  isHls: boolean | null;
  subtitles: Subtitle[];
  error: string | null;
}
