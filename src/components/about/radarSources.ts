// src/components/about/radarSources.ts
//
// Radar de la page « C'est quoi Movix ? » : pour un film, demande à chaque
// source ce qu'elle a vraiment, avec les mêmes routes que les pages Watch.
//
// Aucune extraction ici : `resolve=1` n'est jamais envoyé, on ne fait que
// compter les lecteurs que chaque source renvoie. La définition et la langue
// ne s'affichent que quand la source les donne de façon fiable (Vodix,
// SwiftFlux, catégories de FStream) : rien plutôt qu'une valeur inventée,
// comme le radar de l'écran de chargement (`watch/loading/sourceRadar.ts`).

import axios, { type AxiosRequestConfig } from 'axios';
import { MAIN_API } from '@/config/runtime';
import { getFrembedBase } from '@/utils/frembedConfig';
import { getCoflixPreferredUrl, type CoflixPlayerLike } from '@/utils/coflix';
import { readSwiftflux } from '@/services/swiftfluxService';
import { radarLanguage } from '@/components/watch/loading/sourceRadar';
import { isUserVip, getVipHeaders } from '@/utils/authUtils';
import { isExtensionAvailable } from '@/utils/extensionProxy';

export type AboutRadarSiteId = 'vodix' | 'fstream' | 'coflix' | 'wiflix' | 'swiftflow' | 'frembed' | 'purstream' | 'ibdov';

export const ABOUT_RADAR_SITES: { id: AboutRadarSiteId; label: string; color: string }[] = [
  { id: 'vodix', label: 'Vodix', color: '#dc2626' },
  { id: 'fstream', label: 'FStream', color: '#06b6d4' },
  { id: 'coflix', label: 'Coflix', color: '#3b82f6' },
  { id: 'wiflix', label: 'Wiflix', color: '#f97316' },
  { id: 'swiftflow', label: 'SwiftFlow', color: '#0ea5e9' },
  { id: 'frembed', label: 'Frembed', color: '#84cc16' },
  { id: 'purstream', label: 'Purstream', color: '#d946ef' },
  { id: 'ibdov', label: 'Ibdov', color: '#de997b' },
];

/** `locked` : la source n'est lisible qu'en VIP ou avec l'extension, on ne l'interroge pas. */
export type AboutRadarState = 'found' | 'none' | 'error' | 'locked';

export interface AboutRadarResult {
  state: AboutRadarState;
  players: number;
  /** Meilleure définition, seulement quand la source la donne (« 4K », « 1080p »). */
  quality: string | null;
  /** Langues sûres, de la plus utile à la moins utile. */
  languages: string[];
}

type Fetcher = (tmdbId: string, signal: AbortSignal) => Promise<AboutRadarResult>;
type RawPlayer = { url?: unknown; player?: unknown };

// Un catalogue froid peut prendre du temps à répondre : on attend comme une
// page Watch, sans bloquer le reste du radar.
const TIMEOUT_MS = 20_000;

const LANGUAGE_ORDER = ['MULTI', 'VF', 'VFQ', 'VOSTFR', 'VO'];

function heightOf(quality: unknown): number {
  const text = String(quality ?? '').toLowerCase();
  if (/2160|4k|uhd/.test(text)) return 2160;
  const match = /(\d{3,4})p/.exec(text);
  return match ? Number(match[1]) : 0;
}

function qualityLabel(height: number): string | null {
  if (height >= 2160) return '4K';
  return height > 0 ? `${height}p` : null;
}

function normalizeLanguage(value: unknown): string | null {
  const text = String(value ?? '').trim().toUpperCase();
  if (!text) return null;
  if (text === 'VFF' || text === 'TRUEFRENCH' || text === 'FRENCH') return 'VF';
  return text;
}

function sortLanguages(languages: Iterable<string | null>): string[] {
  const unique = [...new Set([...languages].filter((language): language is string => !!language))];
  const rank = (language: string) => {
    const index = LANGUAGE_ORDER.indexOf(language);
    return index < 0 ? LANGUAGE_ORDER.length : index;
  };
  return unique.sort((a, b) => rank(a) - rank(b));
}

function playersOf(list: unknown): RawPlayer[] {
  return Array.isArray(list) ? list.filter((player: RawPlayer) => typeof player?.url === 'string' && player.url) : [];
}

const answer = (players: number, quality: string | null = null, languages: string[] = []): AboutRadarResult => ({
  state: players > 0 ? 'found' : 'none',
  players,
  quality,
  languages,
});

// Un 404 veut dire « pas ce film », pas « source en panne » : seules les
// erreurs 5xx et réseau comptent comme « pas de réponse ».
async function getJson(url: string, signal: AbortSignal, config: AxiosRequestConfig = {}) {
  const response = await axios.get(url, {
    timeout: TIMEOUT_MS,
    validateStatus: (status) => status < 500,
    ...config,
    signal,
  });
  return response.data;
}

const FETCHERS: Record<AboutRadarSiteId, Fetcher> = {
  async vodix(tmdbId, signal) {
    const data = await getJson(`${MAIN_API}/api/vodix/movie/${encodeURIComponent(tmdbId)}`, signal);
    const sources: { quality?: unknown; language?: unknown }[] = data?.base && Array.isArray(data.sources) ? data.sources : [];
    const best = Math.max(0, ...sources.map((source) => heightOf(source?.quality)));
    return answer(sources.length, qualityLabel(best), sortLanguages(sources.map((source) => normalizeLanguage(source?.language))));
  },

  async fstream(tmdbId, signal) {
    const data = await getJson(`${MAIN_API}/api/fstream/movie/${encodeURIComponent(tmdbId)}`, signal);
    // Fsvid n'est jouable qu'en VIP ou avec l'extension : comme le menu des
    // lecteurs, on ne le compte pas sinon.
    const fsvidPlayable = isUserVip() || isExtensionAvailable();
    let players = 0;
    const languages: (string | null)[] = [];
    if (data?.success && data.players) {
      for (const category of ['VFQ', 'VFF', 'VOSTFR', 'Default']) {
        for (const player of playersOf(data.players[category])) {
          const url = String(player.url).toLowerCase();
          const name = String(player.player ?? '').toLowerCase();
          if ((url.includes('fsvid') || name === 'premium' || name === 'fsvid') && !fsvidPlayable) continue;
          players += 1;
          languages.push(radarLanguage(category, String(player.player ?? '')));
        }
      }
    }
    return answer(players, null, sortLanguages(languages));
  },

  async coflix(tmdbId, signal) {
    const data = await getJson(`${MAIN_API}/api/tmdb/movie/${encodeURIComponent(tmdbId)}`, signal);
    const links = Array.isArray(data?.player_links)
      ? data.player_links.filter((link: CoflixPlayerLike | null) => getCoflixPreferredUrl(link))
      : [];
    return answer(links.length);
  },

  async wiflix(tmdbId, signal) {
    const data = await getJson(`${MAIN_API}/api/wiflix/movie/${encodeURIComponent(tmdbId)}`, signal);
    const players = data?.success && data.players
      ? playersOf(data.players.vf).length + playersOf(data.players.vostfr).length
      : 0;
    return answer(players);
  },

  async swiftflow(tmdbId, signal) {
    const data = await getJson(`${MAIN_API}/api/swiftflow/movie/${encodeURIComponent(tmdbId)}`, signal);
    const entries = readSwiftflux(data).entries;
    if (entries.length > 0) {
      const best = Math.max(0, ...entries.map((entry) => heightOf(entry.quality ?? entry.label)));
      return answer(entries.length, qualityLabel(best), sortLanguages(entries.map((entry) => radarLanguage(entry.language, entry.label))));
    }
    // Sans SwiftFlux, les lecteurs iframe de SwiftFlow, rangés par langue.
    const vf = data?.success && data.players ? playersOf(data.players.vf).length : 0;
    const vostfr = data?.success && data.players ? playersOf(data.players.vostfr).length : 0;
    return answer(vf + vostfr, null, sortLanguages([vf ? 'VF' : null, vostfr ? 'VOSTFR' : null]));
  },

  async frembed(tmdbId, signal) {
    const data = await getJson(`${getFrembedBase()}/api/public/v1/movies/${encodeURIComponent(tmdbId)}`, signal, { timeout: 8_000 });
    const result = data?.result;
    const available = data?.status === 200 && (result?.total ?? result?.totalItems ?? result?.items?.length ?? 0) > 0;
    return answer(available ? 1 : 0);
  },

  async ibdov(tmdbId, signal) {
    const data = await getJson(`${MAIN_API}/api/ibdov/movie/${encodeURIComponent(tmdbId)}`, signal);
    const vf = data?.success && data.players ? playersOf(data.players.vf).length : 0;
    const vostfr = data?.success && data.players ? playersOf(data.players.vostfr).length : 0;
    return answer(vf + vostfr, null, sortLanguages([vf ? 'VF' : null, vostfr ? 'VOSTFR' : null]));
  },

  async purstream(tmdbId, signal) {
    if (!isUserVip() && !isExtensionAvailable()) return { state: 'locked', players: 0, quality: null, languages: [] };
    const data = await getJson(`${MAIN_API}/api/purstream/movie/${encodeURIComponent(tmdbId)}/stream`, signal, {
      headers: { ...getVipHeaders() },
    });
    return answer(playersOf(data?.sources).length);
  },
};

/**
 * Interroge toutes les sources du radar en parallèle et rend chaque réponse
 * dès qu'elle arrive. Rien n'est rendu après l'annulation de `signal`.
 */
export function runAboutRadar(
  tmdbId: string,
  signal: AbortSignal,
  onResult: (site: AboutRadarSiteId, result: AboutRadarResult) => void,
): void {
  for (const { id } of ABOUT_RADAR_SITES) {
    FETCHERS[id](tmdbId, signal)
      .then((result) => {
        if (!signal.aborted) onResult(id, result);
      })
      .catch(() => {
        if (!signal.aborted) onResult(id, { state: 'error', players: 0, quality: null, languages: [] });
      });
  }
}
