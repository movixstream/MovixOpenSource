import type { TFunction } from 'i18next';
import { currentStage, isWaiting, type UhdSteps } from './uhdProgress';

/** Ce que l'on sait d'un titre pour l'écrire : type, saisons, durée, genres. */
export interface UhdDescribed {
  kind: 'movie' | 'tv';
  year?: string;
  runtime?: number;
  genres?: string[];
  episodes?: number;
  seasons?: number[];
  /** Épisodes concernés, saison par saison. */
  seasonEpisodes?: UhdSeasonEpisodes[];
}

/** Épisodes d'une saison, dans l'ordre. */
export interface UhdSeasonEpisodes {
  season: number;
  episodes: number[];
}

/** « 1–3, 5, 7–8 » : épisodes qui se suivent regroupés. */
export function episodeRanges(episodes: number[]): string {
  const parts: string[] = [];
  let start = episodes[0];
  let previous = episodes[0];
  for (const episode of [...episodes.slice(1), Number.NaN]) {
    if (episode === previous + 1) {
      previous = episode;
      continue;
    }
    if (start !== undefined) parts.push(start === previous ? String(start) : `${start}–${previous}`);
    start = episode;
    previous = episode;
  }
  return parts.join(', ');
}

/**
 * Épisodes saison par saison. Court : « S1 É1–8 · S2 É1 » ; long :
 * « Saison 1 : épisodes 1 à 8 · Saison 2 : épisode 1 ».
 */
export function seasonEpisodesText(t: TFunction, detail: UhdSeasonEpisodes[] = [], compact = false): string {
  return detail
    .filter((season) => season.episodes.length > 0)
    .map(({ season, episodes }) => {
      const list = episodeRanges(episodes);
      return compact
        ? `${t('uhd.seasonShort', { season })} ${t('uhd.episodeShort', { list })}`
        : t('uhd.seasonDetail', { season, episodes: t('uhd.episodeList', { count: episodes.length, list }) });
    })
    .join(' · ');
}

/** « Saison 2 », « Saisons 1 à 3 », « Saisons 1, 3 ». */
export function seasonsText(t: TFunction, seasons: number[] = []): string {
  if (seasons.length === 0) return '';
  if (seasons.length === 1) return t('uhd.season', { list: seasons[0] });
  const contiguous = seasons.every((season, index) => index === 0 || season === seasons[index - 1] + 1);
  const list = contiguous
    ? t('uhd.seasonRange', { from: seasons[0], to: seasons[seasons.length - 1] })
    : seasons.join(', ');
  return t('uhd.seasons', { list });
}

/** « 2 h 45 », « 52 min ». */
export function runtimeText(t: TFunction, minutes = 0): string {
  if (!(minutes > 0)) return '';
  if (minutes < 60) return t('uhd.runtimeMinutes', { minutes });
  return t('uhd.runtime', { hours: Math.floor(minutes / 60), minutes: String(minutes % 60).padStart(2, '0') });
}

/** Saisons et épisodes concernés par la 4K, pour une série. */
export function episodesText(t: TFunction, item: UhdDescribed): string {
  if (item.kind !== 'tv') return '';
  const detail = item.seasonEpisodes ?? [];
  if (detail.length > 0 && detail.length <= 4) return seasonEpisodesText(t, detail);
  return [seasonsText(t, item.seasons), item.episodes ? t('uhd.episodes', { count: item.episodes }) : '']
    .filter(Boolean)
    .join(', ');
}

/** Ligne courte sous un titre : année (film) ou saisons et épisodes (série). */
export function shortMeta(t: TFunction, item: UhdDescribed): string {
  if (item.kind === 'movie') return item.year ?? '';
  const detail = item.seasonEpisodes ?? [];
  if (detail.length > 0 && detail.length <= 2) return seasonEpisodesText(t, detail, true);
  return [seasonsText(t, item.seasons), item.episodes ? t('uhd.episodes', { count: item.episodes }) : '']
    .filter(Boolean)
    .join(', ');
}

/** Texte au survol d'une carte de série : tous ses épisodes. */
export function episodesTitle(t: TFunction, item: UhdDescribed): string | undefined {
  if (item.kind !== 'tv' || !item.seasonEpisodes?.length) return undefined;
  return seasonEpisodesText(t, item.seasonEpisodes);
}

/** « Prêt dans 12 min », « Prêt dans 2 h 05 », pour un titre à sa dernière étape. */
export function readyInText(t: TFunction, seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  if (minutes <= 1) return t('uhd.readyIn.soon');
  if (minutes < 60) return t('uhd.readyIn.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t('uhd.readyIn.hours', { hours, minutes: String(minutes % 60).padStart(2, '0') });
  return t('uhd.readyIn.days', { count: Math.round(hours / 24) });
}

const percentFormat = new Map<string, Intl.NumberFormat>();

/** « 64 % » à la française, « 64% » en anglais ; jamais 100 avant la fin. */
export function percentText(locale: string, value: number): string {
  let format = percentFormat.get(locale);
  if (!format) {
    format = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
    percentFormat.set(locale, format);
  }
  return format.format(Math.floor(value) / 100);
}

/**
 * État d'un titre qui arrive, en deux mots au plus : il avance (« En
 * préparation ») ou il attend son tour (« En file d'attente »).
 */
export function soonText(t: TFunction, steps: UhdSteps): string {
  if (currentStage(steps) === 'ready') return t('uhd.soon.ready');
  return t(isWaiting(steps) ? 'uhd.soon.waiting' : 'uhd.soon.working');
}
