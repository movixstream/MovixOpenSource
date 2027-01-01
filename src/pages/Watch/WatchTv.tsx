import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { getFrembedBase, initFrembedBase } from '../../utils/frembedConfig';
import { useParams, useNavigate } from 'react-router-dom'; // Added useNavigate
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import HLSPlayer from '../../components/HLSPlayer';
import PlayerOverlayPortal from '../../components/PlayerOverlayPortal';
import { motion, AnimatePresence } from 'framer-motion';
import { useAdFreePopup } from '../../context/AdFreePopupContext';
import AdFreePlayerAds from '../../components/AdFreePlayerAds';
import AdWaitingScreen from '@/components/AdWaitingScreen';
import { getAdPopupMode } from '../../utils/adPopupMode';
import { openInNewTab } from '../../utils/openInNewTab';
import { safeEmbedUrl } from '../../utils/safeEmbedUrl';
import { resolveEpisodeAiring } from '../../utils/tvAiring';
import { followingEpisode, isAired } from '../../utils/nextEpisode';
import { fetchTmdb } from '../../components/profile/storage';
import { extractM3u8FromEmbed, extractUqloadFile, extractVidzyM3u8, extractFsvidM3u8, registerServerResolvedSources, type M3u8Result } from '../../utils/extractM3u8';
import type { SeekStreamingHlsSource } from '../../utils/seekStreamingCandidates';
import { runExtractionPass, type ExtractionPassResult } from '../../utils/runExtractionPass';
import { isQualityActive } from '../../utils/sourceQuality';
import { sortByQuality, sortSourcesByQuality } from '../../utils/sourceQualitySort';
import { pickAutoSelectedSource, sortHostersByPriority, hosterKeyOf, type SourceAvailability } from '../../utils/sourceAutoSelect';
import {
  isEmbedOriginUrl, EMBED_SOURCE_IDS, isRememberedPick, hasRememberedPlayer, pickCustomLink,
} from '../../utils/embedOrigin';
import { getSourcePriorityPrefs, buildDefaults, subscribeToPriorityChanges } from '../../utils/sourcePriorityPrefs';
import { detectHoster } from '../../utils/hosterRegistry';
import { setLastPlayer } from '../../utils/lastPlayerPref';
import type { TopLevelSourceId } from '../../types/sourcePriority';
import { getTmdbId, encodeId } from '../../utils/idEncoder';
import { useAntiSpoilerSettings, useSeenEpisodes } from '../../hooks/useAntiSpoilerSettings';
import { useWrappedTracker } from '../../hooks/useWrappedTracker';
import { useTmdbImages, withTmdbImageSize } from '../../hooks/useTmdbImages';
import WatchLoadingScreen from '@/components/watch/loading/WatchLoadingScreen';
import WatchNotFoundScreen from '@/components/watch/loading/WatchNotFoundScreen';
import { useSourceRadar } from '@/components/watch/loading/useSourceRadar';
import type { RadarLinkInput } from '@/components/watch/loading/sourceRadar';
import { isUserVip, getVipHeaders } from '../../utils/authUtils';
import { serverResolveRequest } from '../../utils/serverResolveRequest';
import { isExtensionAvailable } from '../../utils/extensionProxy';
import { getTmdbLanguage } from '../../i18n';
import { useProfile } from '../../context/ProfileContext';
import { getBlockedMessage, isContentAllowed } from '../../utils/certificationUtils';
import { fetchTvCertification } from '../../components/details/tv/tvData';
import { getCoflixPreferredUrl } from '../../utils/coflix';
import {
  createHlsAutoFallbackGuard,
  resolveAcceptedWatchSource,
  resolveRenderedWatchSource,
  syncHlsActiveSource,
} from '../../utils/hlsAutoFallbackGuard';
import { resolveKisskhTv } from '../../services/kisskhService';
import { loadVodixSources, type VodixSource } from '../../services/vodixService';
import { trackVodixOnRadar, type VodixRadarTrack } from '../../components/watch/loading/vodixRadar';
import SwiftfluxGate from '../../components/SwiftfluxGate';
import {
  readSwiftflux,
  type SwiftfluxEntry,
  type SwiftfluxPlayback,
} from '../../services/swiftfluxService';
import { isHevcPlayable } from '../../utils/videoCodecSupport';
import type { KisskhSource, KisskhSubtitleTrack } from '../../types/kisskh';
import { markEpisodeHandoff } from '../../utils/playerFullscreenPersistence';
import { readLocalStorage, writeLocalStorage } from '../../utils/browserStorage';
import { getEpisodeListOverride, getTvmazeSeasonsOverride } from '../../services/tvmazeEpisodeList';
const MAIN_API = import.meta.env.VITE_MAIN_API;
const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';

// Voir le commentaire jumeau dans HLSPlayer.tsx : on normalise l'hôte de la
// PAGE embed uqload (les TLD changent, l'extracteur ne connaît que
// `uqload.is`) mais jamais une URL de proxy signée ni un sous-domaine CDN
// `strmN.uqload.<tld>` — les réécrire invalide la signature de la cible.
const UQLOAD_EMBED_HOSTNAME = /^(?:www\.)?uqload\.[a-z0-9-]+$/i;

const normalizeUqloadEmbedUrl = (url: string): string => {
  if (!url) return url;

  let parsed: URL;
  try {
    parsed = new URL(url, window.location.origin);
  } catch {
    return url;
  }

  if (parsed.searchParams.has('url')) return url;
  if (!UQLOAD_EMBED_HOSTNAME.test(parsed.hostname)) return url;

  parsed.hostname = 'uqload.is';
  return parsed.toString();
};

// Interfaces
interface NextEpisodeType {
  season_number: number;
  episode_number: number;
  name: string;
  overview: string;
  air_date: string;
  vote_average: number;
  still_path?: string | null;
  aired: boolean;
  show_id: number;
  show_name: string;
}

interface OmegaTvEpisodeResponse {
  players: Array<{ player: string; link: string; is_hd?: boolean }>;
}

interface CoflixTvEpisodeResponse {
  iframe_src?: string;
  player_links?: Array<{ decoded_url: string; clone_url?: string; quality: string; language: string }>;
  current_episode?: {
    iframe_src?: string;
    player_links?: Array<{ decoded_url: string; clone_url?: string; quality: string; language: string }>;
    season_number?: number;
    episode_number?: number;
    title?: string;
  };
}

// Interface pour FStream TV
interface FStreamTvResponse {
  success: boolean;
  source: string;
  type: string;
  tmdb: {
    id: number;
    title: string;
    original_title: string;
    release_date: string;
    overview: string;
  };
  search: {
    query: string;
    results: number;
    bestMatch: any;
  };
  episodes: {
    [episodeNumber: string]: {
      number: number;
      title: string;
      languages: {
        VF?: Array<{
          url: string;
          type: string;
          quality: string;
          player: string;
        }>;
        VOSTFR?: Array<{
          url: string;
          type: string;
          quality: string;
          player: string;
        }>;
        VOENG?: Array<{
          url: string;
          type: string;
          quality: string;
          player: string;
        }>;
        Default?: Array<{
          url: string;
          type: string;
          quality: string;
          player: string;
        }>;
      };
    };
  };
  total: number;
  metadata: {
    season: number;
    episode: number;
    extractedAt: string;
  };
}



// Séries pour lesquelles Lynx (Wiflix) et Viper (Cpasmal) sont coupées :
// leurs liens y sont mauvais. Clé = ID TMDB de la série.
const LYNX_VIPER_DISABLED_TV_IDS = new Set(['96677']); // Lupin

// Interface pour la source Wiflix TV (Lynx)
interface WiflixTvResponse {
  success: boolean;
  tmdb_id: string;
  title: string;
  original_title: string;
  season: number;
  wiflix_url: string;
  episodes: {
    [episodeNumber: string]: {
      vf: Array<{
        name: string;
        url: string;
        episode: number;
        type: string;
      }>;
      vostfr: Array<{
        name: string;
        url: string;
        episode: number;
        type: string;
      }>;
    };
  };
  cache_timestamp: string;
}

interface ViperTvResponse {
  links: {
    vf: Array<{ server: string; url: string }>;
    vostfr: Array<{ server: string; url: string }>;
  };
}

interface VoxTvResponse {
  success: boolean;
  data: Array<{
    name: string;
    link: string;
  }>;
  tmdbId: string;
  season: string;
  episode: string;
}

// SwiftFlow source response (mirror of Wiflix/J1F episodes shape)
interface SwiftflowTvResponse {
  success: boolean;
  tmdb_id: number;
  title?: string;
  source?: string;
  season?: number;
  episodes: {
    [episodeNumber: string]: {
      vf: Array<{
        name: string;
        url: string;
        type: string;
        label?: string;
      }>;
      vostfr: Array<{
        name: string;
        url: string;
        type: string;
        label?: string;
      }>;
    };
  };
  cache_timestamp?: string;
  error?: string;
}

// Interface pour les saisons
interface Season {
  id: number;
  name: string;
  season_number: number;
  episode_count: number;
  poster_path?: string | null;
  overview?: string;
}

// Interface pour les épisodes dans l'affichage du menu
interface EpisodeInfo {
  id: number;
  name: string;
  episode_number: number;
  air_date?: string;
  overview?: string;
  still_path?: string | null;
  vote_average?: number;
}

/** Lecteur tel qu'un site le renvoie, lu prudemment pour le radar. */
type RadarRawPlayer = { url?: string; link?: string; player?: string; name?: string; label?: string; server?: string; decoded_url?: string; clone_url?: string };
type RadarEpisodeLists = Record<string, RadarRawPlayer[] | undefined>;

// 1jour1film n'est pas activé pour le moment : la page ne l'interroge plus.
// Repasser à `true` suffit à le rallumer (requête, extraction, menu).
const J1F_ENABLED = false;

// Sites montrés par le radar de l'écran de chargement, dans l'ordre affiché.
const TV_RADAR_SITES = [
  { id: 'movix', label: 'Movix', admin: true },
  { id: 'fstream', label: 'FStream' },
  { id: 'swiftflow', label: 'SwiftFlow' },
  { id: 'frembed', label: 'Frembed' },
  { id: 'coflix', label: 'Multi' },
  { id: 'wiflix', label: 'Lynx' },
  { id: 'viper', label: 'Viper' },
  { id: 'vox', label: 'Vox' },
  { id: 'omega', label: 'Omega' },
  { id: 'purstream', label: 'Bravo' },
  { id: 'kisskh', label: 'KissKH' },
];

type PlayerSourceType = 'darkino' | 'mp4' | 'm3u8' | 'frembed' | 'custom' | 'vostfr' | 'omega' | 'coflix' | 'fstream' | 'wiflix' | 'j1f' | 'swiftflow' | 'viper' | 'vox' | string | number; // Allow string for embed types

function formatPremidSourceDetail(...parts: Array<string | null | undefined>) {
  const normalizedParts = parts
    .map(part => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .filter((part, index, array) =>
      array.findIndex(entry => entry.toLowerCase() === part.toLowerCase()) === index
    );

  return normalizedParts.length > 0 ? normalizedParts.join(' - ') : undefined;
}


// --- Helper functions adapted from TVDetails.tsx ---

// Check Custom Links from MySQL API for TV Episodes
const checkCustomTVLink = async (showId: string, seasonNumber: number, episodeNumber: number) => {
  const customLinks: string[] = [];
  const mp4Links: { url: string; label?: string; language?: string; isVip?: boolean }[] = [];
  let isAvailable = false;

  try {
    // Méthode serveur : `resolve=1` + clé VIP, le serveur résout les m3u8 des
    // liens communautaires de cet épisode. Méthode extension/userscript :
    // liens bruts, extraction locale.
    const response = await axios.get(`${MAIN_API}/api/links/tv/${showId}`,
      serverResolveRequest({ season: seasonNumber, episode: episodeNumber }));

    // Enregistré ici : cette fonction ne renvoie que les URLs, la table
    // `m3u8ByPlayer` serait perdue en aval.
    registerServerResolvedSources(response.data);

    // For TV series, data is an array, not an object
    if (response.data && response.data.success && response.data.data && Array.isArray(response.data.data) && response.data.data.length > 0) {
      const episodeData = response.data.data[0]; // Get first episode from array
      const rawLinks = episodeData.links || [];
      const uniqueUrls = new Set<string>();

      console.log('Raw API TV links:', rawLinks);

      rawLinks.forEach((item: any) => {
        let urlToAdd: string | null = null;
        let label = "HD+";
        let language = 'FR';
        let isVip = false;

        if (typeof item === 'string') {
          urlToAdd = item;
        } else if (typeof item === 'object' && item !== null && typeof item.url === 'string') {
          urlToAdd = item.url;
          label = item.label || "Viblix";
          language = item.language || language;
          isVip = item.isVip || isVip;
        }

        if (urlToAdd) {
          isAvailable = true;
          if (urlToAdd.toLowerCase().endsWith('.mp4')) {
            if (!uniqueUrls.has(urlToAdd)) {
              uniqueUrls.add(urlToAdd);
              mp4Links.push({ url: urlToAdd, label, language, isVip });
            }
          } else {
            if (!customLinks.includes(urlToAdd)) {
              customLinks.push(urlToAdd);
            }
          }
        }
      });

      console.log('Processed API TV links - customLinks:', customLinks, 'mp4Links:', mp4Links);
    }
  } catch (error) {
    console.error('Error fetching custom TV links from API:', error);
  }

  return { isAvailable, customLinks, mp4Links };
};


// Check Frembed Availability for Episodes
const checkFrembedAvailability = async (showId: string, seasonNumber: number, episodeNumber: number): Promise<boolean> => {
  try {
    // L'ancien domaine peut rediriger sans CORS : attendre la config avant la sonde.
    const baseUrl = await initFrembedBase();
    const checkUrl = `${baseUrl}/api/public/v1/tv/${showId}?sa=${seasonNumber}&epi=${episodeNumber}`;
    const response = await axios.get(checkUrl, { timeout: 5000 });

    // Check status and if result has items
    const result = response.data?.result;
    return response.data?.status === 200
      && (result?.total ?? result?.totalItems ?? result?.items?.length ?? 0) > 0;

  } catch (error: any) {
    // console.error('Frembed Check Error:', error.message);
    // If the check endpoint fails (e.g., 404), assume unavailable
    return false;
  }
};

// New function to check if an episode exists in Omega data
const checkOmegaAvailability = (omegaData: any, seasonNumber: number, episodeNumber: number): boolean => {
  if (!omegaData || !omegaData.type || omegaData.type !== 'tv' || !omegaData.series || !omegaData.series.length) {
    return false;
  }

  try {
    const series = omegaData.series[0];
    const season = series.seasons?.find((s: { number: number }) => s.number === seasonNumber);
    if (!season) return false;

    const episode = season.episodes?.find((e: { number: string }) =>
      e.number === episodeNumber.toString());

    // Check if episode exists and has playable sources
    return !!episode &&
      !!episode.versions &&
      ((!!episode.versions.vf && !!episode.versions.vf.players && episode.versions.vf.players.length > 0) ||
        (!!episode.versions.vostfr && !!episode.versions.vostfr.players && episode.versions.vostfr.players.length > 0));
  } catch (error) {
    console.error('Error checking Omega availability:', error);
    return false;
  }
};

// Check Darkino Availability for TV Episodes (Adapted from TVDetails)
const checkDarkinoAvailability = async (
  _showTitle: string,
  _releaseYear: number,
  _seasonNumber: number,
  _episodeNumber: number,
  _showId: string,
  _updateRetryMessage?: (message: string) => void,
  _retryCount = 0
): Promise<false | { available: boolean; sources: any[]; darkinoId: string | null }> => {
  // Source Darkino/Nightflix retirée : endpoints api.movix.chat/api/search + /api/series/download désactivés.
  return false;
};

// Check sibnet availability for anime
const checkSibnetAvailability = async (videoId: string): Promise<string | null> => {
  if (!videoId) return null;

  try {
    const response = await axios.get(`https://colossal-latrina-movixfrembedapi-acb05587.koyeb.app/api/extract-sibnet?url=https:%2F%2Fvideo.sibnet.ru%2Fshell.php%3Fvideoid%3D${videoId}`);

    if (response.data && response.data.url) {
      // Replace dv98 with cvs123-1 as requested
      const modifiedUrl = response.data.url.replace('dv98.sibnet.ru', 'cvs123-1.sibnet.ru');
      return modifiedUrl;
    }
  } catch (error) {
    console.error('Error extracting sibnet URL:', error);
  }

  return null;
};

// Check Vox Availability
const checkVoxAvailability = async (
  tmdbId: string,
  season: number,
  episode: number
): Promise<VoxTvResponse | null> => {
  try {
    const response = await axios.get(`${MAIN_API}/api/drama/tv/${tmdbId}`, {
      params: { season, episode }
    });

    if (response.data && response.data.success && response.data.data && response.data.data.length > 0) {
      return response.data;
    }
  } catch (error) {
    console.error('Error checking Vox availability:', error);
  }
  return null;
};

// Pure helper — extrait la liste des players Omega pour la saison/épisode courants.
// Remonté au scope module (sans dépendance au composant) pour pouvoir être appelé
// depuis un `useMemo` qui construit la liste triée `sortedOmega`. Le shape de
// `omegaData` est loose (schéma backend non contractualisé), donc `unknown` + casts.
type OmegaPlayerMerged = {
  player: string;
  link: string;
  is_hd: boolean;
  label: string;
  lang: 'VF' | 'VOSTFR';
};
const extractOmegaPlayers = (omegaData: unknown, seasonNumber?: number, episodeNumber?: number): OmegaPlayerMerged[] => {
  if (!omegaData || typeof omegaData !== 'object') return [];
  const data = omegaData as { players?: unknown[]; type?: string; series?: Array<{ seasons?: Array<{ number: number; episodes?: Array<{ number: string | number; versions?: { vf?: { players?: Array<{ name: string; link: string }> }; vostfr?: { players?: Array<{ name: string; link: string }> } } }> }> }> };
  if (data.players && Array.isArray(data.players)) {
    return data.players as OmegaPlayerMerged[];
  }
  if (data.type === 'tv' && data.series && data.series.length > 0) {
    const series = data.series[0];
    const currentSeasonNumber = seasonNumber || parseInt(new URLSearchParams(window.location.search).get('season') || '1', 10);
    const currentEpisodeNumber = episodeNumber?.toString() || new URLSearchParams(window.location.search).get('episode') || '1';
    const season = series.seasons?.find((s) => s.number === currentSeasonNumber);
    const episode = season?.episodes?.find((e) => String(e.number) === String(currentEpisodeNumber));
    if (episode && episode.versions) {
      let players: OmegaPlayerMerged[] = [];
      if (episode.versions.vf && episode.versions.vf.players) {
        players = players.concat(episode.versions.vf.players.map((player) => ({
          player: player.name,
          link: player.link,
          is_hd: false,
          label: 'Sans pubs',
          lang: 'VF' as const,
        })));
      }
      if (episode.versions.vostfr && episode.versions.vostfr.players) {
        players = players.concat(episode.versions.vostfr.players.map((player) => ({
          player: player.name,
          link: player.link,
          is_hd: false,
          label: 'Sans pubs',
          lang: 'VOSTFR' as const,
        })));
      }
      return players;
    }
  }
  return [];
};

// --- Main Component ---
const WatchTv: React.FC = () => {
  const { tmdbid: encodedId, season: seasonParam, episode: episodeParam } = useParams<{ tmdbid: string; season: string; episode: string }>();
  const id = encodedId ? getTmdbId(encodedId) : null;
  const navigate = useNavigate(); // Hook for navigation
  const { currentProfile } = useProfile();

  const { t } = useTranslation();

  // Ensure IDs are valid before parsing
  const seasonNumber = parseInt(seasonParam || '1', 10);
  const episodeNumber = parseInt(episodeParam || '1', 10);
  const autoFallbackGuard = useMemo(() => createHlsAutoFallbackGuard(2), [id, seasonNumber, episodeNumber]);

  const [isLoading, setIsLoading] = useState(true);
  const [contentCert, setContentCert] = useState<string>('');
  const [isBlocked, setIsBlocked] = useState(false);
  const [loadingText, setLoadingText] = useState(t('watch.loadingSources'));
  const [showTitle, setShowTitle] = useState<string>('');
  const [episodeTitle, setEpisodeTitle] = useState<string>('');
  // Genres et note de la série pour l'écran de chargement.
  const [loadingDetails, setLoadingDetails] = useState<{ genres: string[]; rating: number | null }>({ genres: [], rating: null });
  const [, setReleaseYear] = useState<number | null>(null);
  const [backdropPath, setBackdropPath] = useState<string | null>(null);
  const [, setEpisodeStillPath] = useState<string | null>(null);
  const [showPosterPath, setShowPosterPath] = useState<string | null>(null); // Store poster for progress saving
  // Poster localisé (langue d'interface > EN > sans langue) via l'endpoint
  // /images — même logique que les cards, cache de session partagé.
  const { posterUrl: localizedShowPosterUrl, logoUrl } = useTmdbImages('tv', id ? Number(id) : undefined);
  // Radar de l'écran de chargement : sites interrogés, lecteurs trouvés et
  // extractions en cours, plus la coupure du bouton « Lancer maintenant ».
  const radar = useSourceRadar();
  const playerPoster = localizedShowPosterUrl
    ? withTmdbImageSize(localizedShowPosterUrl, 'w500')
    : (showPosterPath ? `https://image.tmdb.org/t/p/w500${showPosterPath}` : undefined);

  // Anti-spoiler settings
  const { shouldHide, getMaskedContent } = useAntiSpoilerSettings();

  // Source states
  const [selectedSource, setSelectedSource] = useState<PlayerSourceType | null>(null);
  const [customSources, setCustomSources] = useState<string[]>([]);
  const [frembedAvailable, setFrembedAvailable] = useState(true);
  const [adFreeM3u8Url] = useState<string | null>(null); // Keep for potential future use
  const [coflixData, setCoflixData] = useState<CoflixTvEpisodeResponse | null>(null);
  const [omegaData, setOmegaData] = useState<OmegaTvEpisodeResponse | null>(null);
  const [darkinoAvailable, setDarkinoAvailable] = useState(false);
  const [darkinoSources, setDarkinoSources] = useState<any[]>([]);
  const [, setDarkinoShowId] = useState<string | null>(null);
  const [selectedDarkinoSource, setSelectedDarkinoSource] = useState<number>(0);
  const [customMp4Sources, setMp4Sources] = useState<{ url: string; label?: string; language?: string; isVip?: boolean }[]>([]);
  // Nos vidéos Vodix passent en tête des liens directs : manifestes déjà
  // échangés auprès de Vodix, joués par hls.js comme les autres liens.
  const [vodixSources, setVodixSources] = useState<VodixSource[]>([]);
  // Nombre de vidéos Vodix en tête de mp4Sources, lu dans les rappels asynchrones.
  const vodixSourcesRef = useRef<VodixSource[]>([]);
  // Chargement Vodix en cours : le choix automatique l'attend un peu, Vodix passe en premier.
  const vodixPromiseRef = useRef<Promise<VodixSource[]>>(Promise.resolve([]));
  // Lignes Vodix de l'écran de chargement (annoncées, puis prêtes une à une).
  const vodixRadarRef = useRef<VodixRadarTrack | null>(null);
  const mp4Sources = useMemo(
    () => [...vodixSources.map(({ url, label, language, quality, code }) => ({ url, label, language, quality, isVip: false, vodix: true, vodixCode: code })), ...customMp4Sources],
    [vodixSources, customMp4Sources],
  );
  const [selectedMp4Source, setSelectedMp4Source] = useState<number>(0);

  // SwiftFlux (MP4 direct du catalogue SwiftFlow) : ce qu'on sait exister
  // (`entries`, sans URL) et ce qui a été débloqué (`playback`, avec URL).
  // La porte d'entrée — pub puis Turnstile — s'intercale entre les deux.
  const [swiftfluxEntries, setSwiftfluxEntries] = useState<SwiftfluxEntry[]>([]);
  const [swiftfluxPlayback, setSwiftfluxPlayback] = useState<SwiftfluxPlayback | null>(null);
  // La porte se pose par-dessus ce qui joue : tant qu'elle n'a rien résolu, la
  // source courante reste en place et visible derrière, et la refermer ne coûte
  // rien à l'utilisateur.
  const [swiftfluxGateOpen, setSwiftfluxGateOpen] = useState(false);
  const [watchProgress] = useState<number>(0); // Used to set initial HLSPlayer time
  const [, setLoadingError] = useState<boolean>(false);
  const [nextEpisodeData, setNextEpisodeData] = useState<NextEpisodeType | null>(null);
  const [, setLoadingNextEpisode] = useState<boolean>(false);

  // Loading states for individual source types
  const [loadingDarkino, setLoadingDarkino] = useState(true);
  const [loadingCoflix, setLoadingCoflix] = useState(true);
  const [loadingOmega, setLoadingOmega] = useState(true);
  const [loadingCustom, setLoadingCustom] = useState(true);
  const [loadingSibnet, setLoadingSibnet] = useState(false);
  const [loadingFrembed, setLoadingFrembed] = useState(true);

  const [loadingExtractions, setLoadingExtractions] = useState(true); // Nouvel état pour les extractions
  const [vipRetryMessage, setVipRetryMessage] = useState<string | null>(null);
  const [onlyVostfrAvailable, setOnlyVostfrAvailable] = useState<boolean>(false);



  // FStream source states
  const [, setFstreamData] = useState<FStreamTvResponse | null>(null);
  const [fstreamSources, setFstreamSources] = useState<{ url: string; label: string; category: string }[]>([]);
  const [selectedFstreamSource, setSelectedFstreamSource] = useState<number>(0);
  const [loadingFstream, setLoadingFstream] = useState(true);

  // Wiflix source states
  const [, setWiflixData] = useState<WiflixTvResponse | null>(null);
  const [wiflixSources, setWiflixSources] = useState<{ url: string; label: string; category: string }[]>([]);
  const [selectedWiflixSource, setSelectedWiflixSource] = useState<number>(0);
  const [loadingWiflix, setLoadingWiflix] = useState(true);

  // J1F (1jour1film) source states
  const [, setJ1fData] = useState<any>(null);
  const [j1fSources, setJ1fSources] = useState<{ url: string; label: string; category: string }[]>([]);
  const [selectedJ1fSource, setSelectedJ1fSource] = useState<number>(0);
  const [loadingJ1f, setLoadingJ1f] = useState(true);

  // SwiftFlow source states
  const [, setSwiftflowData] = useState<SwiftflowTvResponse | null>(null);
  const [swiftflowSources, setSwiftflowSources] = useState<{ url: string; label: string; category: string }[]>([]);
  const [selectedSwiftflowSource, setSelectedSwiftflowSource] = useState<number>(0);
  const [loadingSwiftflow, setLoadingSwiftflow] = useState(true);

  // Extracted sources states (General HLS/File bucket)
  const [nexusHlsSources, setNexusHlsSources] = useState<SeekStreamingHlsSource[]>([]);
  const [nexusFileSources, setNexusFileSources] = useState<{ url: string; label: string }[]>([]);
  const [selectedNexusHlsSource, setSelectedNexusHlsSource] = useState<number>(0);
  const [selectedNexusFileSource, setSelectedNexusFileSource] = useState<number>(0);

  // Viper source states
  const [, setViperData] = useState<ViperTvResponse | null>(null);
  const [viperSources, setViperSources] = useState<{ url: string; label: string; quality: string; language: string }[]>([]);
  const [selectedViperSource, setSelectedViperSource] = useState<number>(0);
  const [loadingViper, setLoadingViper] = useState(true);

  // Vox source states
  const [, setVoxData] = useState<VoxTvResponse | null>(null);
  const [voxSources, setVoxSources] = useState<{ name: string; link: string }[]>([]);
  const [selectedVoxSource, setSelectedVoxSource] = useState<number>(0);
  const [loadingVox, setLoadingVox] = useState(true);

  // KissKH resolution is episode-scoped. The generation and controller reject
  // late completions without blocking any incumbent provider.
  const [kisskhSources, setKisskhSources] = useState<KisskhSource[]>([]);
  const [kisskhSubtitles, setKisskhSubtitles] = useState<KisskhSubtitleTrack[]>([]);
  const [loadingKisskh, setLoadingKisskh] = useState(true);
  const kisskhRequestGenerationRef = useRef(0);
  const kisskhRequestAbortRef = useRef<AbortController | null>(null);

  // PurStream (Bravo) HLS states
  const [purstreamSources, setPurstreamSources] = useState<{ url: string; label: string }[]>([]);
  const canUseBravo = isUserVip() || isExtensionAvailable();

  // Reset state lié à l'épisode courant quand saison/épisode change : sinon des URLs
  // de l'épisode précédent restent en mémoire (embed URL périmée pointant
  // vers l'épisode précédent, etc.). Critique pour les épisodes spéciaux (S0) où on enchaîne souvent
  // depuis un épisode régulier avec des sources vers un spécial sans source.
  useEffect(() => {
    // Embed URL/type d'un épisode précédent ne doivent jamais survivre à une nav d'épisode :
    // sinon un utilisateur arrivant sur un nouvel épisode verrait soit l'iframe pointant vers
    // le mauvais épisode, soit (combiné au reorder ternary plus bas) un faux contenu durant le
    // re-init.
    setEmbedUrl(null);
    setEmbedType(null);
  }, [seasonNumber, episodeNumber]);

  // Bump à chaque changement de prefs de priorité pour re-trier les sortedX.
  const [prefsVersion, setPrefsVersion] = useState<number>(0);
  useEffect(() => {
    return subscribeToPriorityChanges(() => setPrefsVersion((v) => v + 1));
  }, []);

  // Listes triées par priorité hoster utilisateur (avec override par top-level).
  // On annote chaque source avec son `type` détecté via `detectHoster` puis on
  // trie avec `sortHostersByPriority`. Les listes d'origine restent inchangées.
  const sortedFstream = useMemo(() => {
    const prefs = getSourcePriorityPrefs();
    const annotated = fstreamSources.map((s) => ({
      ...s,
      type: detectHoster(s.url, {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'fstream' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  // Stabilité UX (M4) : pas de prefsVersion en deps — pin update les prefs et
  // l'indicateur #1, mais l'ordre affiché reste stable jusqu'au prochain refresh.
  }, [fstreamSources]);

  const sortedWiflix = useMemo(() => {
    const prefs = getSourcePriorityPrefs();
    const annotated = wiflixSources.map((s) => ({
      ...s,
      type: detectHoster(s.url, {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'wiflix' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wiflixSources]);

  const sortedJ1f = useMemo(() => {
    const prefs = getSourcePriorityPrefs();
    const annotated = j1fSources.map((s) => ({
      ...s,
      type: detectHoster(s.url, {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'j1f' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [j1fSources]);

  const sortedSwiftflow = useMemo(() => {
    const prefs = getSourcePriorityPrefs();
    const annotated = swiftflowSources.map((s) => ({
      ...s,
      type: detectHoster(s.url, {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'swiftflow' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swiftflowSources]);

  // Omega / Coflix : les listes viennent de champs dérivés (`omegaData` / `coflixData`).
  // On annote via detectHoster sur l'URL (`.link` pour omega, URL préférée pour coflix)
  // puis on trie.
  type CoflixPlayer = { decoded_url: string; clone_url?: string; quality: string; language: string };
  const sortedOmega = useMemo<Array<OmegaPlayerMerged & { type: string }>>(() => {
    const players = extractOmegaPlayers(omegaData, seasonNumber, episodeNumber);
    if (!players || players.length === 0) return [];
    const prefs = getSourcePriorityPrefs();
    const annotated = players.map((p) => ({
      ...p,
      type: detectHoster(p.link ?? '', {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'omega' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [omegaData, seasonNumber, episodeNumber]);

  const sortedCoflix = useMemo<Array<CoflixPlayer & { type: string }>>(() => {
    const links: CoflixPlayer[] = coflixData?.player_links ?? [];
    if (!links || links.length === 0) return [];
    const prefs = getSourcePriorityPrefs();
    const annotated = links.map((p) => ({
      ...p,
      type: detectHoster(getCoflixPreferredUrl(p), {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'coflix' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coflixData]);

  // Viper : items `{ url, label, quality, language }`. Le champ `language`
  // active le tri langue primaire dans sortHostersByPriority.
  const sortedViper = useMemo(() => {
    const prefs = getSourcePriorityPrefs();
    const annotated = viperSources.map((s) => ({
      ...s,
      type: detectHoster(s.url, {
        patternOverrides: prefs.patternOverrides,
        customHosters: prefs.customHosters,
      }) ?? 'unknown',
    }));
    return sortHostersByPriority(annotated, { category: 'moviesTv', topLevel: 'viper' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viperSources]);

  // Ref to track the current source type to avoid issues with state updates
  const currentSourceRef = useRef<PlayerSourceType | null>(null);

  // Ref to keep the last valid hlsSrc across source switches
  const lastValidHlsSrcRef = useRef<string>('');

  // Ref tracking the URL currently active in the player (videoSource or embedUrl).
  // Used to reject stale auto-fallback sourceChange events from an unmounted/previous player.
  const currentActiveUrlRef = useRef<string>('');

  useEffect(() => {
    autoFallbackGuard.activate();
    if (currentActiveUrlRef.current) {
      autoFallbackGuard.syncActiveSource(currentActiveUrlRef.current);
    }
    return () => autoFallbackGuard.invalidate();
  }, [autoFallbackGuard]);

  // State for Embed player
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [embedType, setEmbedType] = useState<string | null>(null);

  const [showEmbedQuality, setShowEmbedQuality] = useState(false); // For the embed source menu

  useEffect(() => {
    if (!embedUrl) return;
    const normalizedEmbedUrl = normalizeUqloadEmbedUrl(embedUrl);
    if (normalizedEmbedUrl !== embedUrl) {
      setEmbedUrl(normalizedEmbedUrl);
    }
  }, [embedUrl]);

  // Add sibnet source for anime
  const [sibnetUrl, setSibnetUrl] = useState<string | null>(null);

  // Add videoSource state to track the selected mp4 URL
  const [videoSource, setVideoSource] = useState<string | null>(null);

  useEffect(() => {
    let directSourceUrl = '';
    if (selectedSource === 'nexus_hls') {
      directSourceUrl = nexusHlsSources[selectedNexusHlsSource]?.url || '';
    } else if (selectedSource === 'nexus_file') {
      directSourceUrl = nexusFileSources[selectedNexusFileSource]?.url || '';
    } else if (selectedSource === 'darkino') {
      directSourceUrl = darkinoSources[selectedDarkinoSource]?.m3u8 || '';
    } else if (selectedSource === 'mp4') {
      directSourceUrl =
        videoSource
        || sibnetUrl
        || mp4Sources[selectedMp4Source]?.url
        || '';
    } else if (selectedSource === 'm3u8') {
      directSourceUrl = adFreeM3u8Url || videoSource || '';
    } else if (
      selectedSource === 'bravo'
      || selectedSource === 'kisskh'
    ) {
      directSourceUrl = videoSource || '';
    }

    syncHlsActiveSource(
      autoFallbackGuard,
      currentActiveUrlRef,
      resolveRenderedWatchSource(selectedSource, directSourceUrl, embedUrl),
    );
  }, [
    adFreeM3u8Url,
    autoFallbackGuard,
    darkinoSources,
    embedUrl,
    mp4Sources,
    nexusFileSources,
    nexusHlsSources,
    selectedDarkinoSource,
    selectedMp4Source,
    selectedNexusFileSource,
    selectedNexusHlsSource,
    selectedSource,
    sibnetUrl,
    videoSource,
  ]);

  // état pour le menu des épisodes
  const [showEpisodesMenu, setShowEpisodesMenu] = useState(false);
  const isSeen = useSeenEpisodes(id, `${seasonNumber}:${episodeNumber}:${showEpisodesMenu}`);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeInfo[]>([]);
  const [currentEpisodeInfo, setCurrentEpisodeInfo] = useState<EpisodeInfo | null>(null);
  // Épisode pas encore diffusé (date TMDB/TVmaze dans le futur) : au lieu d'un
  // lecteur vide, on montre l'écran « pas encore sorti ». « Essayer quand
  // même » lève ce garde pour cet épisode.
  const [forceUnreleasedPlayer, setForceUnreleasedPlayer] = useState(false);
  useEffect(() => { setForceUnreleasedPlayer(false); }, [id, seasonNumber, episodeNumber]);
  const unreleasedAirDate = (() => {
    const airDate = currentEpisodeInfo?.air_date;
    if (!airDate || !/^\d{4}-\d{2}-\d{2}/.test(airDate)) return null;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return airDate.slice(0, 10) > today ? airDate.slice(0, 10) : null;
  })();
  const showUnreleasedScreen = Boolean(unreleasedAirDate) && !forceUnreleasedPlayer;
  const [selectedSeasonNumber, setSelectedSeasonNumber] = useState(seasonNumber);
  const [showSeasonDropdown, setShowSeasonDropdown] = useState(false);

  // Ref to prevent fetching episodes on initial mount (already fetched in initialFetch)
  const isInitialEpisodeFetch = useRef(true);

  // Ne pas afficher le bouton Sources en mode HLS
  const [showSourceButton, setShowSourceButton] = useState(true);

  const {
    showPopupForPlayer,
    handlePopupClose,
    handlePopupAccept,
    showAdFreePopup, // Added back
    shouldLoadIframe, // Added back
    adType // Added back
  } = useAdFreePopup();
  const [adPopupTriggered, setAdPopupTriggered] = useState(false);
  // La popup pub attend que l'écran de chargement soit parti.
  const [loadingScreenOpen, setLoadingScreenOpen] = useState(true);
  const [adPopupBypass, setAdPopupBypass] = useState(false);
  // Ajout de l'état pour savoir si l'utilisateur a cliqué sur la pub
  const [hasClickedAd, setHasClickedAd] = useState(false);

  // Movix Wrapped 2026 - Track TV viewing time
  useWrappedTracker({
    mode: 'viewing',
    viewingData: id ? {
      contentType: 'tv',
      contentId: id,
      seasonNumber: seasonNumber,
      episodeNumber: episodeNumber,
    } : undefined,
    isActive: !isLoading && !!id,
  });

  // Function to handle navigation to the next episode
  const handleNextEpisodeNav = (targetSeason: number, targetEpisode: number) => {
    if (!id) return;
    console.log(`[Debug] Navigating to next episode: S${targetSeason}E${targetEpisode}`);
    // Navigation SPA volontaire (et non `window.location.href`) : un
    // rechargement complet déchargerait le document, ce qui fait perdre le
    // plein écran ET l'activation utilisateur — et sans activation, Firefox
    // refuse tout `requestFullscreen()`, donc le plein écran serait
    // irrécupérable. Ici le document survit, et le plein écran avec lui (il
    // est porté par le conteneur racine de l'app, voir `fullscreenTarget`).
    // L'état de la page repart quand même de zéro : le routeur remonte le
    // composant, `RouteLazyContent` posant `key={pathname}`.
    markEpisodeHandoff();
    navigate(`/watch/tv/${encodeId(id)}/s/${targetSeason}/e/${targetEpisode}`);
  };

  // Helper function to extract sibnet ID from URL or other source
  const extractSibnetIdFromUrl = (): string | null => {
    // This is a placeholder - in a real app, you would implement the logic
    // to extract the sibnet ID from URL parameters or some other source
    return null;
  };


  // --- Fetch Seasons Data ---
  const fetchSeasons = async () => {
    try {
      if (!id) return;

      // La saison peut manquer sur TMDB avec le découpage Netflix (ex. partie 4).
      const seasonResponse = await axios.get(`https://api.themoviedb.org/3/tv/${id}/season/${seasonNumber}`, {
        params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() }
      }).catch(() => null);

      // Fetch all seasons for the show
      const allSeasonsResponse = await axios.get(`https://api.themoviedb.org/3/tv/${id}`, {
        params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() }
      });

      const override = await getEpisodeListOverride(id);
      const tmdbSeasons: Season[] = (allSeasonsResponse.data?.seasons ?? []).filter((s: Season) => s.season_number > 0);
      if (override?.kind === 'netflix') {
        // Les saisons TMDB ne correspondent pas aux parties Netflix : seuls
        // les numéros et le nombre d'épisodes comptent.
        setSeasons(Object.entries(override.seasons).map(([season, list]) => ({
          id: Number(season),
          name: `${t('details.season')} ${season}`,
          season_number: Number(season),
          episode_count: list.length,
          poster_path: tmdbSeasons.find((s) => s.season_number === Number(season))?.poster_path ?? null,
        })));
      } else if (tmdbSeasons.length) {
        setSeasons(tmdbSeasons);
      }

      // Set episodes for the current season
      const tvmazeSeasons = override?.seasons;
      if (tvmazeSeasons?.[seasonNumber]) {
        setEpisodes(tvmazeSeasons[seasonNumber]);
      } else if (seasonResponse?.data?.episodes) {
        setEpisodes(seasonResponse.data.episodes);
      }
    } catch (error) {
      console.error('Error fetching seasons:', error);
    }
  };

  // --- Fetch Next Episode Data ---
  const fetchNextEpisodeData = useCallback(async () => {
    // Note: `!seasonNumber` est faux pour S0 (épisode spécial) car 0 est falsy en JS — utiliser
    // un check explicite contre null/undefined. Sinon, sur les Spéciaux, fetchNextEpisodeData
    // sortait sans poser nextEpisodeData, ce qui cachait le groupe précédent/épisodes/suivant
    // (rendu conditionné par `{nextEpisodeData && ...}` côté UI).
    if (id == null || seasonNumber == null || episodeNumber == null || episodeNumber < 1) return;

    setLoadingNextEpisode(true);

    try {
      const found = await findNextEpisode(id, seasonNumber, episodeNumber);
      setNextEpisodeData(found && {
        season_number: found.season,
        episode_number: found.episode,
        name: found.details.name,
        overview: found.details.overview,
        air_date: found.details.air_date,
        vote_average: found.details.vote_average,
        still_path: found.details.still_path,
        aired: found.aired,
        show_id: parseInt(id),
        show_name: showTitle
      });
    } catch (error) {
      console.error('Error checking next episode:', error);
      setNextEpisodeData(null);
    } finally {
      setLoadingNextEpisode(false);
    }
  }, [id, seasonNumber, episodeNumber, showTitle]);

  // Helper function to check if next episode exists
  const isNextEpisodeAvailable = async (showId: string, season: number, episode: number) => {
    // Liste TVmaze active : elle seule sait si l'épisode existe (ex. 11 à 21).
    const tvmazeSeasons = await getTvmazeSeasonsOverride(showId);
    if (tvmazeSeasons) {
      return tvmazeSeasons[season]?.find((item) => item.episode_number === episode) ?? null;
    }
    try {
      const response = await axios.get(
        `https://api.themoviedb.org/3/tv/${showId}/season/${season}/episode/${episode}`,
        { params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() } }
      );

      return response.data;
    } catch (error) {
      return null;
    }
  };

  // L'épisode suivant, et s'il est déjà diffusé (le lecteur n'enchaîne que ceux-là).
  const findNextEpisode = async (showId: string, season: number, episode: number) => {
    const listed = await getTvmazeSeasonsOverride(showId);
    if (listed) {
      // Autre découpage que TMDB (une partie peut aller de 11 à 21) : seules ses propres dates valent.
      const later = Object.keys(listed).map(Number).filter((n) => n > season && listed[n].length > 0);
      const details = listed[season]?.find((item) => item.episode_number === episode + 1)
        ?? (later.length ? listed[Math.min(...later)][0] : null);
      return details && {
        season: details.season_number, episode: details.episode_number, details,
        aired: resolveEpisodeAiring(details, null).kind === 'aired',
      };
    }
    const show = await fetchTmdb<{
      seasons?: Array<{ season_number: number; episode_count: number }>;
      last_episode_to_air?: { season_number: number; episode_number: number } | null;
    }>(`/tv/${showId}`);
    const target = show?.seasons
      ? followingEpisode(show.seasons.map((s) => ({ season: s.season_number, episodes: s.episode_count })), { season, episode })
      : { season, episode: episode + 1 };
    const details = target && await isNextEpisodeAvailable(showId, target.season, target.episode);
    if (!target || !details) return null;
    const last = show?.last_episode_to_air;
    return {
      ...target, details,
      aired: last
        ? isAired(target, { season: last.season_number, episode: last.episode_number })
        : resolveEpisodeAiring(details, null).kind === 'aired',
    };
  };

  // Check loading states to finish overall loading
  useEffect(() => {
    if (!isLoading) return; // Don't run if already finished loading or errored

    // Determine if all necessary sources have finished loading attempts
    // Determine if all necessary sources have finished loading attempts
    const areSourcesLoading = loadingDarkino || loadingCoflix || loadingOmega || loadingCustom || loadingSibnet || loadingFrembed || loadingFstream || loadingWiflix || loadingJ1f || loadingSwiftflow || loadingViper || loadingExtractions;

    if (!areSourcesLoading) {
      setVipRetryMessage(null); // Clear VIP message once attempts are done

      // Bug fix: Ensure a valid source is selected after loading completes
      // If current selected source isn't actually available, try to find a valid one
      if (
        (selectedSource === 'darkino' && (!darkinoSources || darkinoSources.length === 0)) ||
        (selectedSource === 'mp4' && (!mp4Sources || mp4Sources.length === 0) && !sibnetUrl) ||
        (selectedSource === 'm3u8' && !adFreeM3u8Url) ||
        (!selectedSource)
      ) {
        console.log("[Debug] Source selection issue detected, attempting to find valid source");

        // Try darkino first
        if (darkinoSources && darkinoSources.length > 0) {
          setSelectedSource('darkino');
          setSelectedDarkinoSource(0);
          // Clear any embed URLs to ensure HLS player is used
          setEmbedUrl(null);
          setEmbedType(null);
          setOnlyVostfrAvailable(false);
        }
        // Then try mp4
        else if (mp4Sources && mp4Sources.length > 0) {
          setSelectedSource('mp4');
          setSelectedMp4Source(0);
          setVideoSource(mp4Sources[0].url);
          // Clear any embed URLs to ensure HLS player is used
          setEmbedUrl(null);
          setEmbedType(null);
        }
        // Then try sibnet
        else if (sibnetUrl) {
          setSelectedSource('mp4');
          setVideoSource(sibnetUrl);
          // Clear any embed URLs to ensure HLS player is used
          setEmbedUrl(null);
          setEmbedType(null);
        }
        // Try custom sources
        else if (customSources && customSources.length > 0) {
          setSelectedSource('custom');
          setEmbedUrl(customSources[0]);
          setEmbedType('custom');
        }
        // Try Viper sources
        else if (viperSources.length > 0) {
          setSelectedSource('viper' as any);
          setSelectedViperSource(0);
          setEmbedUrl(viperSources[0].url);
          setEmbedType('viper');
        }
        // Try frembed as a fallback
        else if (frembedAvailable && id) {
          setSelectedSource('frembed');
          setEmbedUrl(`${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}`);
          setEmbedType('frembed');
        }
        // Note: Ne pas sélectionner automatiquement vostfr - laisser l'utilisateur choisir
        else {
          console.log("[Debug] No sources available, waiting for user selection");
        }
      }
      // Reset embed URL if HLS source is available to ensure HLS player is used
      else if ((selectedSource === 'darkino' && darkinoSources.length > 0) ||
        (selectedSource === 'mp4' && (mp4Sources.length > 0 || sibnetUrl)) ||
        (selectedSource === 'm3u8' && adFreeM3u8Url)) {
        setEmbedUrl(null);
        setEmbedType(null);
      }

      setIsLoading(false); // Mark loading as complete
    }
  }, [loadingDarkino, loadingCoflix, loadingOmega, loadingCustom, loadingSibnet, loadingFrembed, loadingFstream, loadingWiflix, loadingJ1f, loadingSwiftflow, loadingExtractions, isLoading, selectedSource, darkinoSources, mp4Sources, sibnetUrl, adFreeM3u8Url, id, seasonNumber, episodeNumber, customSources, frembedAvailable]);

  // Add effect to hide Sources button in HLS mode
  useEffect(() => {
    // Hide Sources button when playing HLS content (nexus_hls, nexus_file, darkino, mp4, m3u8)
    if ((selectedSource === 'nexus_hls' && nexusHlsSources.length > 0) ||
      (selectedSource === 'nexus_file' && nexusFileSources.length > 0) ||
      (selectedSource === 'darkino' && darkinoSources.length > 0) ||
      (selectedSource === 'mp4' && (mp4Sources.length > 0 || sibnetUrl)) ||
      (selectedSource === 'swiftflux' && !!swiftfluxPlayback) ||
      (selectedSource === 'm3u8' && adFreeM3u8Url) ||
      (selectedSource === 'bravo' && purstreamSources.length > 0 && canUseBravo) ||
      (selectedSource === 'kisskh' && kisskhSources.length > 0)) {
      setShowSourceButton(false);
    } else {
      setShowSourceButton(true);
    }
  }, [selectedSource, nexusHlsSources, nexusFileSources, darkinoSources, mp4Sources, sibnetUrl, swiftfluxPlayback, adFreeM3u8Url, purstreamSources, canUseBravo, kisskhSources]);

  // Effect to fetch episodes when the selected season changes in the menu
  useEffect(() => {
    const fetchEpisodesForSelectedSeason = async () => {
      if (!id || !selectedSeasonNumber) return; // Need show ID and a selected season

      console.log(`[WatchTv] Fetching episodes for selected season: ${selectedSeasonNumber}`);
      // Consider adding an setIsLoadingEpisodes state here
      try {
        const tvmazeSeasons = await getTvmazeSeasonsOverride(id);
        if (tvmazeSeasons?.[selectedSeasonNumber]) {
          setEpisodes(tvmazeSeasons[selectedSeasonNumber]);
          return;
        }
        const response = await axios.get(`https://api.themoviedb.org/3/tv/${id}/season/${selectedSeasonNumber}`, {
          params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() }
        });
        if (response.data && response.data.episodes) {
          setEpisodes(response.data.episodes); // Update the episodes list
        } else {
          console.warn(`No episodes found for season ${selectedSeasonNumber}`);
          setEpisodes([]); // Clear if no episodes found
        }
      } catch (error) {
        console.error(`Error fetching episodes for season ${selectedSeasonNumber}:`, error);
        setEpisodes([]); // Clear on error
      } finally {
        // Consider setting setIsLoadingEpisodes(false) here
      }
    };

    // Check the ref to prevent running on the initial render
    if (isInitialEpisodeFetch.current) {
      isInitialEpisodeFetch.current = false; // Set ref to false after initial render
    } else {
      // Fetch episodes only when selectedSeasonNumber changes *after* the initial render
      fetchEpisodesForSelectedSeason();
    }
  }, [selectedSeasonNumber, id]); // Re-run whenever selectedSeasonNumber or the show id changes


  // Vidéos Vodix de l'épisode, reliées à la saison et à l'épisode TMDB.
  useEffect(() => {
    setVodixSources([]);
    vodixSourcesRef.current = [];
    vodixPromiseRef.current = Promise.resolve([]);
    vodixRadarRef.current = null;
    if (!id || isNaN(seasonNumber) || isNaN(episodeNumber) || seasonNumber < 0 || episodeNumber < 1) return undefined;
    const controller = new AbortController();
    // En tête du groupe « Movix » de l'écran de chargement, dès que le Main
    // API les annonce : elles n'attendent pas d'être toutes ouvertes.
    const track = trackVodixOnRadar(radar);
    vodixRadarRef.current = track;
    vodixPromiseRef.current = loadVodixSources({ kind: 'tv', tmdbId: id, season: seasonNumber, episode: episodeNumber }, controller.signal, track.hooks)
      .then((sources) => {
        if (controller.signal.aborted) return [];
        vodixSourcesRef.current = sources;
        setVodixSources(sources);
        return sources;
      })
      .catch(() => []);
    return () => controller.abort();
  }, [id, seasonNumber, episodeNumber, radar]);

  // mp4Sources commence par les vidéos Vodix : quand elles arrivent ou
  // partent, l'index choisi suit le même lien.
  const vodixCountRef = useRef(0);
  useEffect(() => {
    const delta = vodixSources.length - vodixCountRef.current;
    vodixCountRef.current = vodixSources.length;
    if (delta !== 0) setSelectedMp4Source((index) => Math.max(0, index + delta));
  }, [vodixSources.length]);

  // Initial Fetch Effect
  useEffect(() => {
    kisskhRequestAbortRef.current?.abort();
    const kisskhController = new AbortController();
    const kisskhGeneration = kisskhRequestGenerationRef.current + 1;
    kisskhRequestGenerationRef.current = kisskhGeneration;
    kisskhRequestAbortRef.current = kisskhController;
    setKisskhSources([]);
    setKisskhSubtitles([]);
    setLoadingKisskh(true);

    // Validate parameters
    if (!id || isNaN(seasonNumber) || isNaN(episodeNumber) || seasonNumber < 0 || episodeNumber < 1) {
      console.error("Invalid ID, season, or episode number in URL");
      setLoadingError(true);
      setIsLoading(false);
      setLoadingKisskh(false);
      return () => kisskhController.abort();
    }

    const initialFetch = async () => {
      setIsLoading(true);
      setLoadingError(false); // Reset error on new fetch
      radar.reset(TV_RADAR_SITES.filter((site) => site.id !== 'purstream' || canUseBravo));
      // Vidéos Vodix déjà là avant ce chargement : le reset vient de les effacer.
      radar.addLinks('movix', vodixRadarRef.current?.links() ?? []);

      const profileAge = currentProfile?.ageRestriction ?? 0;
      if (profileAge > 0) {
        const cert = await fetchTvCertification(id);
        if (!isContentAllowed(cert, profileAge)) {
          setContentCert(cert);
          setIsBlocked(true);
          setIsLoading(false);
          return;
        }
      }

      try {
        // Fetch show information and episode details
        // Avec la liste TVmaze, l'épisode peut ne pas exister sur TMDB (ex. S1E15
        // d'une saison TMDB de 10) : ses infos viennent alors de TVmaze.
        const [showResponse, tmdbEpisode, tvmazeSeasons] = await Promise.all([
          axios.get(`https://api.themoviedb.org/3/tv/${id}`, {
            params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() }
          }),
          axios.get(`https://api.themoviedb.org/3/tv/${id}/season/${seasonNumber}/episode/${episodeNumber}`, {
            params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() }
          }).then((response) => response.data).catch(() => null),
          getTvmazeSeasonsOverride(id),
        ]);
        const tvmazeEpisode = tvmazeSeasons?.[seasonNumber]?.find((item) => item.episode_number === episodeNumber);
        if (!tvmazeEpisode && !tmdbEpisode) throw new Error(`Episode S${seasonNumber}E${episodeNumber} not found`);

        // Set show info
        const show = showResponse.data;
        setShowTitle(show.name);
        setReleaseYear(new Date(show.first_air_date).getFullYear());
        setBackdropPath(show.backdrop_path);
        setShowPosterPath(show.poster_path);
        {
          const voteAverage = Number(show.vote_average) || 0;
          setLoadingDetails({
            genres: Array.isArray(show.genres) ? show.genres.map((genre: { name?: string }) => genre?.name ?? '').filter(Boolean) : [],
            rating: voteAverage > 0 && (Number(show.vote_count) || 0) >= 20 ? voteAverage : null,
          });
        }

        // Set episode info
        const episode = tvmazeEpisode ?? tmdbEpisode;
        setEpisodeTitle(episode.name);
        setEpisodeStillPath(episode.still_path);
        setCurrentEpisodeInfo({
          id: episode.id,
          name: episode.name,
          episode_number: episode.episode_number,
          still_path: episode.still_path,
          overview: episode.overview,
          air_date: episode.air_date,
          vote_average: episode.vote_average
        });

        // Add TV show episode to continueWatching (if history is enabled)
        try {
          const storage = window.localStorage;
          if (storage.getItem('settings_disable_history') !== 'true') {
            const continueWatching = JSON.parse(storage.getItem('continueWatching') ?? '{"movies": [], "tv": []}');
            if (!continueWatching || typeof continueWatching !== 'object' || Array.isArray(continueWatching)) {
              throw new Error('Invalid continueWatching data');
            }

            // Ensure structure exists
            if (continueWatching.movies === undefined) continueWatching.movies = [];
            else if (!Array.isArray(continueWatching.movies)) throw new Error('Invalid continueWatching movies');
            if (continueWatching.tv === undefined) continueWatching.tv = [];
            else if (!Array.isArray(continueWatching.tv)) throw new Error('Invalid continueWatching tv');

            // Find existing TV show entry or create new one
            const showIdInt = parseInt(id!);
            const existingShow = continueWatching.tv.find((tvShow: any) => tvShow?.id === showIdInt);

            if (existingShow) {
              // Update existing show with current episode and timestamp
              existingShow.currentEpisode = {
                season: seasonNumber,
                episode: episodeNumber
              };
              existingShow.lastAccessed = new Date().toISOString();
              // Move to front of array
              continueWatching.tv = continueWatching.tv.filter((tvShow: any) => tvShow?.id !== showIdInt);
              continueWatching.tv.unshift(existingShow);
            } else {
              // Create new TV show entry
              const newTvEntry = {
                id: showIdInt,
                currentEpisode: {
                  season: seasonNumber,
                  episode: episodeNumber
                },
                lastAccessed: new Date().toISOString()
              };
              continueWatching.tv.unshift(newTvEntry);
            }

            // Keep only last 20 TV shows
            // continueWatching.tv = continueWatching.tv.slice(0, 20); // Removed limit
            writeLocalStorage('continueWatching', JSON.stringify(continueWatching));
          }
        } catch {
          // Un historique invalide ou indisponible ne doit pas bloquer la lecture.
        }

        // Get seasons information for episode navigation
        await fetchSeasons();

        // Resume playback functionality removed

        // Initialize loading states
        setLoadingDarkino(true);
        setLoadingCoflix(true);
        setLoadingOmega(true);
        setLoadingCustom(true);
        setLoadingSibnet(false);
        setLoadingFrembed(true);
        setLoadingFstream(true);
        setLoadingExtractions(true);
        // Reset MP4 sources specifically before fetching new ones
        setMp4Sources([]); // Add this line
        setFstreamData(null);
        setFstreamSources([]);

        // ========== EXÉCUTION PARALLÈLE DE TOUTES LES REQUÊTES API ==========
        const releaseYearData = new Date(show.first_air_date).getFullYear();

        // ========== INITIATE ALL ASYNCHRONOUS SOURCE CHECKS (NON-BLOCKING) ==========
        const kisskhPromise = radar.race((async () => {
          try {
            const resolution = await resolveKisskhTv(
              parseInt(id, 10),
              seasonNumber,
              episodeNumber,
              { signal: kisskhController.signal },
            );
            if (
              kisskhController.signal.aborted
              || kisskhRequestGenerationRef.current !== kisskhGeneration
            ) {
              return null;
            }
            return resolution;
          } catch {
            return null;
          } finally {
            if (
              !kisskhController.signal.aborted
              && kisskhRequestGenerationRef.current === kisskhGeneration
            ) {
              setLoadingKisskh(false);
            }
          }
        })(), null).then((data) => {
          radar.answer('kisskh', Array.isArray(data?.sources)
            ? data.sources.filter((src) => src?.url).map((src) => ({ url: src.url, name: src.label, state: 'ready' as const }))
            : []);
          return data;
        });

        // Darkino n'existe plus : la page ne l'interroge plus. Le reste du code
        // le traite comme « indisponible ».
        void releaseYearData;
        const darkinoPromise: ReturnType<typeof checkDarkinoAvailability> = Promise.resolve({ available: false, sources: [], darkinoId: null });
        setLoadingDarkino(false);

        const customLinksPromise = radar.race((async () => {
          try {
            // Fetch the full result including mp4Links
            return await checkCustomTVLink(id!, seasonNumber, episodeNumber);
          } catch (error) {
            console.error('Error checking custom TV links:', error);
            // Return default structure on error
            return { isAvailable: false, customLinks: [] as string[], mp4Links: [] as { url: string; label?: string; language?: string; isVip?: boolean }[] };
          } finally {
            setLoadingCustom(false);
          }
        })(), { isAvailable: false, customLinks: [] as string[], mp4Links: [] as { url: string; label?: string; language?: string; isVip?: boolean }[] }).then((data) => {
          const custom: RadarLinkInput[] = (data.customLinks || [])
            .filter((url: unknown): url is string => typeof url === 'string' && !!url)
            .map((url: string) => ({ url }));
          const mp4: RadarLinkInput[] = (data.mp4Links || [])
            .filter((link) => !!link?.url)
            .map((link) => ({ url: link.url, host: 'MP4 direct', lang: `${link.language ?? ''} ${link.label ?? ''}`, state: 'ready' as const }));
          // « Movix » n'a fini que quand Vodix a aussi dit ce qu'il a : pas de
          // « rien » affiché juste avant l'arrivée de nos vidéos.
          radar.addLinks('movix', [...mp4, ...custom]);
          void radar.race(vodixRadarRef.current?.listed ?? Promise.resolve(), undefined).then(() => radar.answer('movix'));
          return data;
        });

        const frembedAvailabilityPromise = radar.race((async () => {
          try {
            return await checkFrembedAvailability(id!, seasonNumber, episodeNumber);
          } catch (error) {
            console.error('Error checking Frembed availability:', error);
            return false;
          } finally {
            setLoadingFrembed(false);
          }
        })(), false).then((data) => {
          radar.answer('frembed', data
            ? [{ url: `frembed://tv/${id}/${seasonNumber}/${episodeNumber}`, host: 'Frembed', lang: 'VF', state: 'embed' }]
            : []);
          return data;
        });

        const coflixPromise = radar.race((async () => {
          try {
            // Résolution serveur des m3u8 uniquement en méthode serveur.
            // Réservé à la lecture — la navigation ne déclenche pas d'extraction.
            const coflixResponse = await axios.get(`${MAIN_API}/api/tmdb/tv/${id}`,
              serverResolveRequest({ season: seasonNumber, episode: episodeNumber }));
            return coflixResponse.data;
          } catch (error) {
            console.error('Error fetching Coflix TV sources:', error);
            return null;
          } finally {
            setLoadingCoflix(false);
          }
        })(), null).then((data) => {
          const coflixLinks: RadarRawPlayer[] = data?.current_episode?.player_links ?? data?.player_links ?? [];
          const coflixRadar: RadarLinkInput[] = Array.isArray(coflixLinks)
            ? coflixLinks.map((p) => ({ url: getCoflixPreferredUrl(p), name: typeof p?.player === 'string' ? p.player : '' }))
            : [];
          const coflixIframe = data?.current_episode?.iframe_src ?? data?.iframe_src;
          if (coflixRadar.length === 0 && typeof coflixIframe === 'string' && coflixIframe) {
            coflixRadar.push({ url: coflixIframe, host: 'Coflix', state: 'embed' });
          }
          radar.answer('coflix', coflixRadar);
          return data;
        });

        const omegaPromise = radar.race((async () => {
          let omegaDataResult = null;
          try {
            // Get IMDB ID for the show
            const imdbResponse = await axios.get(`https://api.themoviedb.org/3/tv/${id}/external_ids`, {
              params: { api_key: TMDB_API_KEY },
            });

            if (imdbResponse.data && imdbResponse.data.imdb_id) {
              const imdbId = imdbResponse.data.imdb_id;
              // Appel sans params inutiles
              const omegaResponse = await axios.get(`${MAIN_API}/api/imdb/tv/${imdbId}`);
              omegaDataResult = omegaResponse.data;
            }
          } catch (error) {
            console.error('Error fetching Omega TV sources:', error);
            omegaDataResult = null;
          } finally {
            setLoadingOmega(false);
          }
          return omegaDataResult;
        })(), null).then((data) => {
          radar.answer('omega', data && checkOmegaAvailability(data, seasonNumber, episodeNumber)
            ? extractOmegaPlayers(data, seasonNumber, episodeNumber).map((p) => ({ url: p.link, name: p.player }))
            : []);
          return data;
        });

        // ========== CHECK PURSTREAM (BRAVO) SOURCE ==========
        const purstreamPromise = radar.race((async () => {
          try {
            const purstreamResponse = await axios.get(`${MAIN_API}/api/purstream/tv/${id}/stream`, {
              params: { season: seasonNumber, episode: episodeNumber },
              headers: { ...getVipHeaders() }
            });
            return purstreamResponse.data;
          } catch (error) {
            console.error('Error fetching PurStream TV sources:', error);
            return null;
          }
        })(), null).then((data) => {
          radar.answer('purstream', canUseBravo && Array.isArray(data?.sources)
            ? data.sources.filter((src: RadarRawPlayer) => src?.url).map((src: RadarRawPlayer) => ({ url: src.url ?? '', name: src.name, state: 'ready' as const }))
            : []);
          return data;
        });

        // ========== CHECK FSTREAM SOURCE ==========
        const fstreamPromise = radar.race((async () => {
          try {
            // Méthode serveur : clé VIP + `resolve=1`, le serveur résout les
            // m3u8 du SEUL épisode demandé (`?episode=`) et les renvoie
            // signées. Méthode extension/userscript : liens bruts, extraction
            // locale.
            const fstreamResponse = await axios.get(`${MAIN_API}/api/fstream/tv/${id}/season/${seasonNumber}`,
              serverResolveRequest({ episode: episodeNumber }));
            return fstreamResponse.data;
          } catch (error) {
            console.error('Error fetching FStream TV sources:', error);
            return null;
          } finally {
            setLoadingFstream(false);
          }
        })(), null).then((data) => {
          // Fsvid n'est jouable qu'en VIP ou avec l'extension : sinon le menu ne
          // le montre pas, le radar non plus.
          const fsvidPlayable = isUserVip() || isExtensionAvailable();
          const fstreamRadar: RadarLinkInput[] = [];
          const fstreamEpisode = data?.success ? data.episodes?.[episodeNumber.toString()] : null;
          if (fstreamEpisode?.languages) {
            ['VF', 'VOSTFR', 'VOENG', 'Default'].forEach((category) => {
              ((fstreamEpisode.languages as RadarEpisodeLists)[category] || []).forEach((player) => {
                const url = typeof player?.url === 'string' ? player.url : '';
                const isFsvid = url.toLowerCase().includes('fsvid');
                if (!url || (isFsvid && !fsvidPlayable)) return;
                fstreamRadar.push({ url, name: isFsvid ? 'Fsvid' : player?.player, lang: category });
              });
            });
          }
          radar.answer('fstream', fstreamRadar);
          return data;
        });

        // ========== CHECK WIFLIX (LYNX) SOURCE ==========
        const lynxViperDisabled = LYNX_VIPER_DISABLED_TV_IDS.has(String(id));
        const wiflixPromise = radar.race((async () => {
          try {
            if (lynxViperDisabled) return null;
            const wiflixResponse = await axios.get(`${MAIN_API}/api/wiflix/tv/${id}/${seasonNumber}`,
              serverResolveRequest({ episode: episodeNumber }));
            return wiflixResponse.data;
          } catch (error) {
            console.error('Error fetching Wiflix/Lynx TV source:', error);
            return null;
          } finally {
            setLoadingWiflix(false);
          }
        })(), null).then((data) => {
          const wiflixRadar: RadarLinkInput[] = [];
          const wiflixRadarEpisode = data?.success ? data.episodes?.[episodeNumber.toString()] : null;
          if (wiflixRadarEpisode) {
            (['vf', 'vostfr'] as const).forEach((category) => {
              ((wiflixRadarEpisode as RadarEpisodeLists)[category] || []).forEach((player) => {
                wiflixRadar.push({ url: player?.url ?? '', name: player?.name, lang: category });
              });
            });
          }
          radar.answer('wiflix', wiflixRadar);
          return data;
        });

        // ========== CHECK J1F (1JOUR1FILM) SOURCE ==========
        const j1fPromise = radar.race((async () => {
          try {
            if (!J1F_ENABLED) return null;
            const j1fResponse = await axios.get(`${MAIN_API}/api/j1f/tv/${id}/season/${seasonNumber}`,
              serverResolveRequest({ episode: episodeNumber }));
            return j1fResponse.data;
          } catch (error) {
            console.error('Error fetching 1jour1film TV source:', error);
            return null;
          } finally {
            setLoadingJ1f(false);
          }
        })(), null).then((data) => {
          return data;
        });

        // ========== CHECK SWIFTFLOW SOURCE ==========
        const swiftflowPromise = radar.race((async () => {
          try {
            const swiftflowResponse = await axios.get(`${MAIN_API}/api/swiftflow/tv/${id}/season/${seasonNumber}`,
              serverResolveRequest({ episode: episodeNumber }));
            return swiftflowResponse.data;
          } catch (error) {
            console.error('Error fetching SwiftFlow TV source:', error);
            return null;
          } finally {
            setLoadingSwiftflow(false);
          }
        })(), null).then((data) => {
          const swiftflowRadar: RadarLinkInput[] = [];
          // Le lecteur iframe de SwiftFlow est le même fichier que SwiftFlux :
          // une seule ligne dans le radar quand SwiftFlux est là.
          const swiftflowRadarEpisode = data?.success && readSwiftflux(data).entries.length === 0
            ? data.episodes?.[episodeNumber.toString()]
            : null;
          if (swiftflowRadarEpisode) {
            (['vf', 'vostfr'] as const).forEach((category) => {
              ((swiftflowRadarEpisode as RadarEpisodeLists)[category] || []).forEach((player) => {
                swiftflowRadar.push({ url: player?.url ?? '', name: player?.label, lang: category });
              });
            });
          }
          readSwiftflux(data).entries.forEach((entry) => swiftflowRadar.unshift({
            url: `swiftflux://tv/${id}/${seasonNumber}/${episodeNumber}/${entry.index}`,
            host: 'SwiftFlux',
            lang: `${entry.language ?? ''} ${entry.label ?? ''}`,
            state: 'verifying',
          }));
          radar.answer('swiftflow', swiftflowRadar);
          return data;
        });

        // ========== CHECK VIPER SOURCE ==========
        const viperPromise = radar.race((async () => {
          try {
            if (lynxViperDisabled) return null;
            const viperResponse = await axios.get(`${MAIN_API}/api/cpasmal/tv/${id}/${seasonNumber}/${episodeNumber}`,
              serverResolveRequest());
            return viperResponse.data;
          } catch (error) {
            console.error('Error fetching Viper TV source:', error);
            return null;
          } finally {
            setLoadingViper(false);
          }
        })(), null).then((data) => {
          const viperRadar: RadarLinkInput[] = [];
          (data?.links?.vf || []).forEach((link: RadarRawPlayer) => viperRadar.push({ url: link.url ?? '', name: link.server, lang: 'VF' }));
          (data?.links?.vostfr || []).forEach((link: RadarRawPlayer) => viperRadar.push({ url: link.url ?? '', name: link.server, lang: 'VOSTFR' }));
          radar.answer('viper', viperRadar);
          return data;
        });

        // ========== CHECK VOX SOURCE ==========
        const voxPromise = radar.race((async () => {
          try {
            return await checkVoxAvailability(id!, seasonNumber, episodeNumber);
          } catch (error) {
            console.error('Error fetching Vox TV source:', error);
            return null;
          } finally {
            setLoadingVox(false);
          }
        })(), null).then((data) => {
          radar.answer('vox', data?.success && Array.isArray(data.data)
            ? data.data.map((source: RadarRawPlayer) => ({ url: source.link ?? '', name: source.name }))
            : []);
          return data;
        });

        // ========== AWAIT ALL SOURCE CHECKS TO COMPLETE ==========
        const [
          darkinoResult,
          customLinksResult,
          frembedAvailabilityResult,
          coflixResult,
          rawOmegaData,
          purstreamResult,
          fstreamResult,
          wiflixResult,
          viperResult,
          voxResult,
          j1fResult,
          swiftflowResult,
          kisskhResult,
        ] = await Promise.all([
          darkinoPromise,
          customLinksPromise,
          frembedAvailabilityPromise,
          coflixPromise,
          omegaPromise,
          purstreamPromise,
          fstreamPromise,
          wiflixPromise,
          viperPromise,
          voxPromise,
          j1fPromise,
          swiftflowPromise,
          kisskhPromise,
        ]);

        // « Lancer maintenant » : les sources encore en route ont rendu leur
        // repli. Leurs drapeaux de chargement s'éteignent ici, sinon l'écran
        // attendrait quand même la plus lente.
        if (radar.getSnapshot().cutoff) {
          setLoadingCoflix(false);
          setLoadingOmega(false);
          setLoadingCustom(false);
          setLoadingFrembed(false);
          setLoadingFstream(false);
          setLoadingWiflix(false);
          setLoadingJ1f(false);
          setLoadingSwiftflow(false);
          setLoadingViper(false);
          setLoadingVox(false);
          setLoadingKisskh(false);
        }

        // ========== TRAITEMENT DES RÉSULTATS SWIFTFLUX ==========
        // Même réponse que SwiftFlow : l'appel amont rend l'URL du MP4 de
        // l'épisode en même temps que de quoi construire l'iframe. Pas de
        // requête supplémentaire.
        const swiftfluxResult = readSwiftflux(swiftflowResult);
        setSwiftfluxEntries(swiftfluxResult.entries);
        setSwiftfluxPlayback(null);

        // Mémorise les m3u8 que le serveur a résolues pour ces catalogues.
        // C'est la SEULE façon dont une m3u8 parvient au client : il n'existe
        // plus d'endpoint acceptant une URL à extraire. Les extracteurs de
        // `extractM3u8.ts` liront ce registre.
        [
          coflixResult, purstreamResult, fstreamResult, wiflixResult,
          viperResult, voxResult, j1fResult, swiftflowResult, customLinksResult,
        ].forEach(registerServerResolvedSources);

        const kisskhRequestIsCurrent = !kisskhController.signal.aborted
          && kisskhRequestGenerationRef.current === kisskhGeneration;
        if (kisskhRequestIsCurrent && kisskhResult) {
          setKisskhSources(kisskhResult.sources);
          setKisskhSubtitles(kisskhResult.subtitles);
        }

        // ========== PROCESS OMEGA RESULTS (before setting state) ==========
        let processedOmegaDataForState = null; // Variable to hold the data for setOmegaData
        let isOmegaAvailable = false; // Local var for decision making
        if (rawOmegaData) {
          isOmegaAvailable = checkOmegaAvailability(rawOmegaData, seasonNumber, episodeNumber);
          if (isOmegaAvailable) {
            // Les extractions supervideo / dropload sont faites une seule fois
            // plus bas : ce bloc les lançait une première fois, en série et
            // pour rien (résultats jetés).
            processedOmegaDataForState = rawOmegaData;
          } else {
            console.log(`Omega source not available for S${seasonNumber}E${episodeNumber}`);
          }
        }
        setOmegaData(processedOmegaDataForState); // Update state with processed Omega data

        // ========== TRAITEMENT DES RÉSULTATS DE DARKINO ==========
        if (darkinoResult && darkinoResult.available && darkinoResult.sources.length > 0) {
          setDarkinoAvailable(true);
          // Pré-tri par priorité hoster (M4) — state ordonné par pin user.
          const prefsDk0 = getSourcePriorityPrefs();
          const sortedDarkinoSources = sortHostersByPriority(
            (darkinoResult.sources as any[]).map((s: any) => ({
              ...s,
              type: (detectHoster(s.m3u8 || '', {
                patternOverrides: prefsDk0.patternOverrides,
                customHosters: prefsDk0.customHosters,
              }) ?? detectHoster(s.label || s.quality || '', {
                patternOverrides: prefsDk0.patternOverrides,
                customHosters: prefsDk0.customHosters,
              })) ?? 'unknown',
            })),
            { category: 'moviesTv', topLevel: 'darkino' },
          );
          darkinoResult.sources = sortedDarkinoSources as typeof darkinoResult.sources;
          setDarkinoSources(sortedDarkinoSources);
          setDarkinoShowId(darkinoResult.darkinoId || null);
        } else {
          setDarkinoAvailable(false);
          setDarkinoSources([]);
          setDarkinoShowId(null);
        }
        setLoadingDarkino(false);

        // ========== TRAITEMENT DES RÉSULTATS DES LIENS CUSTOMS ==========
        setCustomSources(customLinksResult.customLinks || []);

        let fetchedMp4Sources: { url: string; label?: string; language?: string; isVip?: boolean }[] = customLinksResult.mp4Links || [];
        setMp4Sources(fetchedMp4Sources);

        // ========== TRAITEMENT DES RÉSULTATS DE FREMBED ==========
        setFrembedAvailable(frembedAvailabilityResult);

        // ========== TRAITEMENT DES RÉSULTATS COFLIX ==========
        if (coflixResult) {
          console.log('Coflix data received:', coflixResult);
          if (coflixResult?.current_episode &&
            (coflixResult?.current_episode?.iframe_src ||
              (coflixResult?.current_episode?.player_links && coflixResult?.current_episode?.player_links.length > 0))) {
            setCoflixData(coflixResult.current_episode);
          } else if (coflixResult?.iframe_src || (coflixResult?.player_links && coflixResult?.player_links.length > 0)) {
            setCoflixData(coflixResult);
          }
        }

        // ========== INITIALISATION DES CONTAINERS POUR SOURCES EXTRAITES ==========
        let finalHlsSources: SeekStreamingHlsSource[] = [];
        let finalFileSources: { url: string; label: string }[] = [];
        let localBravoSources: { url: string; label: string }[] = [];

        // ========== PURSTREAM (BRAVO) SOURCES (réservé VIP/extension) ==========
        if (purstreamResult && purstreamResult.sources && purstreamResult.sources.length > 0) {
          console.log('?? Processing PurStream (Bravo) result:', purstreamResult.sources.length, 'sources');
          const rawBravo = purstreamResult.sources
            .filter((s: { url: string; name: string; format: string }) => s.url)
            .map((s: { url: string; name: string; format: string }) => ({
              url: s.url,
              label: (s.name || 'HLS').replace(/^pur\s*\|\s*/i, '').replace(/\s*\|\s*/g, ' - '),
            }));
          // Pré-tri par priorité hoster (M4) avec fallback raw si tous unknown.
          const prefsBv0 = getSourcePriorityPrefs();
          const annotatedBravo = rawBravo.map((s) => ({
            ...s,
            type: (detectHoster(s.url || '', {
              patternOverrides: prefsBv0.patternOverrides,
              customHosters: prefsBv0.customHosters,
            }) ?? detectHoster(s.label || '', {
              patternOverrides: prefsBv0.patternOverrides,
              customHosters: prefsBv0.customHosters,
            })) ?? 'unknown',
          }));
          const allUnknown = annotatedBravo.every((s) => s.type === 'unknown');
          localBravoSources = allUnknown
            ? rawBravo
            : (sortHostersByPriority(annotatedBravo, { category: 'moviesTv', topLevel: 'bravo' }) as typeof rawBravo);
          // Stocker les sources brutes — la gate canUseBravo est appliquée au
          // render. Évite une race au mount où isExtensionAvailable() n'a pas
          // encore vu l'extension/userscript injecter ses flags et bloquerait
          // définitivement les sources même quand l'injection finit par arriver.
          setPurstreamSources(localBravoSources);
          console.log(`? PurStream (Bravo) sources set: ${localBravoSources.length}`);
        }

        // Add supervideo and dropload HLS sources if available (LOWER PRIORITY)
        if (rawOmegaData) {
          console.log('?? Processing Omega result for supervideo/dropload extraction...');
          const omegaPlayers = extractOmegaPlayers(rawOmegaData, seasonNumber, episodeNumber);

          // Paralléliser les extractions Omega
          const omegaExtractionPromises = [];

          const supervideo = omegaPlayers.find((p: any) => p.player && p.player.toLowerCase().includes('supervideo'));
          if (supervideo) {
            console.log('?? Found supervideo player:', supervideo);
            omegaExtractionPromises.push(
              extractM3u8FromEmbed(supervideo, MAIN_API).then(result => ({
                type: 'supervideo',
                result,
                label: 'Supervideo HLS 720p'
              }))
            );
          }

          const dropload = omegaPlayers.find((p: any) => p.player && p.player.toLowerCase().includes('dropload'));
          if (dropload) {
            console.log('?? Found dropload player:', dropload);
            omegaExtractionPromises.push(
              extractM3u8FromEmbed(dropload, MAIN_API).then(result => ({
                type: 'dropload',
                result,
                label: 'Dropload HLS 720p'
              }))
            );
          }

          if (omegaExtractionPromises.length > 0) {
            const omegaUrls: Record<string, string | undefined> = {
              supervideo: supervideo?.link,
              dropload: dropload?.link,
            };
            const omegaResults = await Promise.all(omegaExtractionPromises.map((promise) => radar.race(
              promise.then((entry) => {
                const url = omegaUrls[entry.type];
                if (url) radar.setState(url, entry.result?.success ? 'ready' : 'failed');
                return entry;
              }),
              null,
            ))).then((entries) => entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null));
            omegaResults.forEach(({ type, result, label }) => {
              if (type === 'supervideo' && result?.success && result.hlsUrl) {
                finalHlsSources = [...finalHlsSources, { url: result.hlsUrl, label }];
                console.log(`? Added ${label} source:`, result.hlsUrl);
              } else if (type === 'dropload' && result?.success && result.m3u8Url) {
                finalHlsSources = [...finalHlsSources, { url: result.m3u8Url, label }];
                console.log(`? Added ${label} source:`, result.m3u8Url);
              }
            });
          }
        }

        // Process Firebase dropload links for m3u8 extraction
        if (customLinksResult.customLinks && customLinksResult.customLinks.length > 0) {
          console.log('?? Processing Firebase custom links for dropload extraction...');
          const droploadLinks = customLinksResult.customLinks.filter(url => url.toLowerCase().includes('dropload'));

          // Paralléliser les extractions dropload Firebase
          if (droploadLinks.length > 0) {
            const droploadPromises = droploadLinks.map(async (droploadUrl) => {
              console.log('?? Processing Firebase dropload link:', droploadUrl);
              try {
                const droploadResult = await extractM3u8FromEmbed({
                  player: 'dropload',
                  link: droploadUrl
                }, MAIN_API);
                console.log('?? Firebase Dropload extraction result:', droploadResult);
                if (droploadResult?.success && droploadResult.m3u8Url) {
                  return { url: droploadResult.m3u8Url, label: 'Dropload HLS 720p' };
                }
              } catch (error) {
                console.error('? Error extracting m3u8 from Firebase dropload link:', error);
              }
              return null;
            });

            const droploadResults = await Promise.all(droploadPromises.map((promise, index) => radar.race(
              promise.then((entry) => {
                radar.setState(droploadLinks[index], entry ? 'ready' : 'failed');
                return entry;
              }),
              null,
            )));
            const validDroploadResults = droploadResults.filter(result => result !== null);
            finalHlsSources = [...finalHlsSources, ...validDroploadResults];
            console.log(`? Added ${validDroploadResults.length} Firebase Dropload HLS sources`);
          }
        }

        // Les passes d'extraction partent toutes maintenant, en même temps, et
        // ne sont attendues qu'une fois, juste avant la fusion. Avec
        // l'extension, chaque passe peut prendre jusqu'au délai max d'un
        // hébergeur (10 à 15 s) : les enchaîner retenait l'écran de chargement
        // une trentaine de secondes. L'ordre de fusion, lui, ne change pas.
        const emptyPass: Promise<ExtractionPassResult> = Promise.resolve({ hls: [], file: [] });

        // Process Firebase custom links — passe d'extraction générique
        const customPassPromise = (customLinksResult.customLinks && customLinksResult.customLinks.length > 0)
          ? runExtractionPass(
            customLinksResult.customLinks
              .filter((url: unknown): url is string => typeof url === 'string' && !!url)
              .map((url: string) => ({ url })),
            MAIN_API,
            {
              origin: 'custom',
              context: { category: 'moviesTv', topLevel: 'custom' },
              ...radar.pass('movix'),
            },
          )
          : emptyPass;

        // Process Coflix MULTI links — passe d'extraction générique (ignore Omega)
        let coflixPassPromise = emptyPass;
        if (coflixResult) {
          const multiLinks = (coflixResult.current_episode && coflixResult.current_episode.player_links)
            ? coflixResult.current_episode.player_links
            : (coflixResult.player_links || []);

          coflixPassPromise = runExtractionPass(
            multiLinks
              .map((p: any) => ({
                url: getCoflixPreferredUrl(p),
                label: typeof p?.player === 'string' ? p.player : '',
                player: typeof p?.player === 'string' ? p.player : '',
              }))
              .filter((source: { url: string }) => !!source.url),
            MAIN_API,
            {
              origin: 'coflix',
              context: { category: 'moviesTv', topLevel: 'coflix' },
              ...radar.pass('coflix'),
            },
          );
        }

        // ========== TRAITEMENT DES RÉSULTATS FSTREAM ==========
        let fstreamProcessedSources: { url: string; label: string; category: string }[] = [];
        let fstreamHlsPromise: Promise<{ url: string; label: string; category: string }[]> = Promise.resolve([]);
        const fsvidSources: { url: string; label: string; category: string }[] = [];

        // Check if user is VIP (déclaré au niveau de la fonction pour être accessible partout)
        const isVip = readLocalStorage('is_vip') === 'true';

        if (fstreamResult && fstreamResult.success && fstreamResult.episodes) {

          // Get the specific episode data
          const episodeData = fstreamResult.episodes[episodeNumber.toString()];
          if (episodeData && episodeData.languages) {
            // Process all FStream language categories with priority to fsvid sources
            const categories = ['VF', 'VOSTFR', 'VOENG', 'Default'];
            const otherSources: { url: string; label: string; category: string }[] = [];

            categories.forEach(category => {
              const categoryPlayers = episodeData.languages[category] || [];
              const fsvidPlayers = categoryPlayers.filter((player: any) =>
                player.url && player.url.toLowerCase().includes('fsvid')
              );

              // Pour chaque catégorie, ne garder qu'une seule source fsvid (priorité à PREMIUM puis FSvid)
              if (fsvidPlayers.length > 0) {
                const premiumPlayer = fsvidPlayers.find((player: any) =>
                  player.player === 'PREMIUM'
                );
                const selectedFsvidPlayer = premiumPlayer || fsvidPlayers[0];

                const source = {
                  url: selectedFsvidPlayer.url,
                  label: `${category} - ${selectedFsvidPlayer.player} ${selectedFsvidPlayer.quality}`,
                  category: category,
                  // Rempli par mainapi quand il a déjà résolu la source.
                  m3u8Url: selectedFsvidPlayer.m3u8Url
                };

                fsvidSources.push(source);
              }

              // Traiter les autres sources (non-fsvid)
              const otherPlayers = categoryPlayers.filter((player: any) =>
                !player.url || !player.url.toLowerCase().includes('fsvid')
              );

              otherPlayers.forEach((player: any) => {
                const source = {
                  url: player.url,
                  label: `${category} - ${player.player} ${player.quality}`,
                  category: category,
                  // Rempli par mainapi quand il a déjà résolu la source.
                  m3u8Url: player.m3u8Url
                };
                otherSources.push(source);
              });
            });

            // Pour l'affichage dans le menu : utiliser seulement les sources non-fsvid
            // Pour l'extraction M3U8 : utiliser toutes les sources (fsvid + autres) si VIP
            fstreamProcessedSources = [...otherSources];
          }

          console.log('? FStream TV sources processed:', fstreamProcessedSources.length);
          console.log('?? FStream fsvid sources found:', fsvidSources.length);

          // =========== EXTRACTION M3U8 DES SOURCES FSTREAM ===========
          console.log('?? Extracting M3U8 from FStream TV sources...');

          // Paralléliser les extractions M3U8 pour vidzy, fsvid et uqload
          const fstreamExtractionPromises: Promise<{ type: string; result: M3u8Result | null; originalSource: { url: string; label: string; category: string } }>[] = [];

          // mainapi a pu résoudre la source côté serveur (extraction par
          // épisode) : dans ce cas on réutilise sa m3u8 signée au lieu de
          // relancer une extraction. Renvoie null si rien n'a été pré-résolu.
          const serverResolvedSource = (
            source: { url: string; label: string; category: string; m3u8Url?: string },
            type: string
          ) => (
            source.m3u8Url
              ? Promise.resolve({
                  type,
                  result: { m3u8Url: source.m3u8Url, success: true } as M3u8Result,
                  originalSource: source
                })
              : null
          );

          // Extraire M3U8 des sources vidzy
          const vidzySources = fstreamProcessedSources.filter(source =>
            source.url.toLowerCase().includes('vidzy')
          );

          if (vidzySources.length > 0) {
            console.log(`?? Found ${vidzySources.length} vidzy sources, extracting M3U8...`);
            vidzySources.forEach(vidzySource => {
              fstreamExtractionPromises.push(
                serverResolvedSource(vidzySource, 'vidzy') ??
                extractVidzyM3u8(vidzySource.url, MAIN_API).then(result => ({
                  type: 'vidzy',
                  result,
                  originalSource: vidzySource
                }))
              );
            });
          }

          // Extraire M3U8 des sources fsvid (VIP ou extension locale)
          if ((isVip || isExtensionAvailable()) && fsvidSources.length > 0) {
            console.log(`?? Found ${fsvidSources.length} fsvid sources, extracting M3U8...`);
            fsvidSources.forEach(fsvidSource => {
              fstreamExtractionPromises.push(
                serverResolvedSource(fsvidSource, 'fsvid') ??
                extractFsvidM3u8(fsvidSource.url, MAIN_API).then(result => ({
                  type: 'fsvid',
                  result,
                  originalSource: fsvidSource
                }))
              );
            });
          }

          // Extraire M3U8 des sources uqload
          const uqloadSources = fstreamProcessedSources.filter(source =>
            source.url.toLowerCase().includes('uqload')
          );

          if (uqloadSources.length > 0) {
            console.log(`?? Found ${uqloadSources.length} uqload sources, extracting M3U8...`);
            uqloadSources.forEach(uqloadSource => {
              fstreamExtractionPromises.push(
                serverResolvedSource(uqloadSource, 'uqload') ??
                extractUqloadFile(normalizeUqloadEmbedUrl(uqloadSource.url), MAIN_API).then(result => ({
                  type: 'uqload',
                  result,
                  originalSource: uqloadSource
                }))
              );
            });
          }

          if (fstreamExtractionPromises.length > 0) {
            fstreamHlsPromise = Promise.all(fstreamExtractionPromises.map((promise) => radar.race(
              promise.then((entry) => {
                radar.setState(entry.originalSource.url, entry.result?.success ? 'ready' : 'failed');
                return entry;
              }),
              null,
            ))).then((trackedResults) => {
            const fstreamExtractionResults = trackedResults.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
            // Séparer les sources fsvid, vidzy et uqload pour les ordonner correctement
            const fsvidHlsSources: { url: string; label: string; category: string }[] = [];
            const vidzyHlsSources: { url: string; label: string; category: string }[] = [];
            const uqloadHlsSources: { url: string; label: string; category: string }[] = [];

            fstreamExtractionResults.forEach(({ type, result, originalSource }) => {
              if (type === 'fsvid' && result?.success && result.m3u8Url) {
                // Vérifier si une source fsvid pour cette catégorie existe déjà
                const existingFsvid = fsvidHlsSources.find(s => s.category === originalSource.category);
                if (!existingFsvid) {
                  fsvidHlsSources.push({
                    url: result.m3u8Url,
                    label: `${originalSource.category} - Fsvid HLS`,
                    category: originalSource.category
                  });
                  console.log(`? Added Fsvid HLS source: ${result.m3u8Url}`);
                } else {
                  console.log(`?? Skipping duplicate Fsvid HLS source for category ${originalSource.category}`);
                }
              } else if (type === 'vidzy' && result?.success && result.m3u8Url) {
                vidzyHlsSources.push({
                  url: result.m3u8Url,
                  label: `${originalSource.category} - Vidzy HLS`,
                  category: originalSource.category
                });
                console.log(`? Added Vidzy HLS source: ${result.m3u8Url}`);
              } else if (type === 'uqload' && result?.success && result.m3u8Url) {
                uqloadHlsSources.push({
                  url: result.m3u8Url,
                  label: `${originalSource.category} - UQLOAD HLS`,
                  category: originalSource.category
                });
                console.log(`? Added UQLOAD HLS source: ${result.m3u8Url}`);
              }
            });

            // Ajouter fsvid en premier, puis vidzy, puis uqload
            return [...fsvidHlsSources, ...vidzyHlsSources, ...uqloadHlsSources];
            });
          }
        } else {
          setFstreamData(null);
          console.log('? No FStream TV sources available');
        }

        setFstreamSources(fstreamProcessedSources);

        // =========== TRAITEMENT DES RÉSULTATS WIFLIX (LYNX) ===========
        let wiflixProcessedSources: { url: string; label: string; category: string }[] = [];

        if (wiflixResult && wiflixResult.success && wiflixResult.episodes) {
          console.log('?? Processing Wiflix/Lynx TV result:', wiflixResult);
          setWiflixData(wiflixResult);

          // Get the specific episode data
          const episodeData = wiflixResult.episodes[episodeNumber.toString()];
          if (episodeData) {
            // Process Wiflix categories with priority to VF sources
            const categories = ['vf', 'vostfr'];
            const vfSources: { url: string; label: string; category: string }[] = [];
            const vostfrSources: { url: string; label: string; category: string }[] = [];

            categories.forEach(category => {
              const categoryPlayers = episodeData[category as keyof typeof episodeData] || [];
              categoryPlayers.forEach((player: any) => {
                const source = {
                  url: player.url,
                  label: `Lynx ${category.toUpperCase()} - ${player.name}`,
                  category: category.toUpperCase()
                };

                if (category === 'vf') {
                  vfSources.push(source);
                } else {
                  vostfrSources.push(source);
                }
              });
            });

            // Mettre les sources VF en premier
            wiflixProcessedSources = [...vfSources, ...vostfrSources];

            console.log('? Wiflix/Lynx TV sources processed:', wiflixProcessedSources.length);
            console.log('?? Wiflix VF sources found:', vfSources.length);
          }
        } else {
          setWiflixData(null);
          console.log('? No Wiflix/Lynx TV sources available');
        }

        setWiflixSources(wiflixProcessedSources);
        console.log('?? [WatchTv] Wiflix/Lynx TV sources set:', wiflixProcessedSources.length, wiflixProcessedSources);

        // =========== TRAITEMENT DES RÉSULTATS J1F (1JOUR1FILM) ===========
        let j1fProcessedSources: { url: string; label: string; category: string }[] = [];

        if (j1fResult && j1fResult.success && j1fResult.episodes) {
          setJ1fData(j1fResult);
          const episodeData = j1fResult.episodes[episodeNumber.toString()];
          if (episodeData) {
            const categories = ['vf', 'vostfr'];
            const vfSources: { url: string; label: string; category: string }[] = [];
            const vostfrSources: { url: string; label: string; category: string }[] = [];
            categories.forEach(category => {
              const categoryPlayers = episodeData[category as keyof typeof episodeData] || [];
              categoryPlayers.forEach((player: any) => {
                const source = {
                  url: player.url,
                  label: `1J1F ${category.toUpperCase()} - ${player.name}`,
                  category: category.toUpperCase(),
                };
                if (category === 'vf') vfSources.push(source);
                else vostfrSources.push(source);
              });
            });
            j1fProcessedSources = [...vfSources, ...vostfrSources];
          }
        } else {
          setJ1fData(null);
        }

        setJ1fSources(j1fProcessedSources);

        // --- Passe d'extraction m3u8 générique (tous hosters supportés) ---
        const j1fPassPromise = j1fProcessedSources.length > 0
          ? runExtractionPass(j1fProcessedSources, MAIN_API, {
            origin: 'j1f',
            context: { category: 'moviesTv', topLevel: 'j1f' },
            ...radar.pass('j1f'),
          })
          : emptyPass;
        console.log('?? [WatchTv] 1jour1film TV sources set:', j1fProcessedSources.length);

        // =========== TRAITEMENT DES RÉSULTATS SWIFTFLOW ===========
        let swiftflowProcessedSources: { url: string; label: string; category: string }[] = [];

        if (swiftflowResult && swiftflowResult.success && swiftflowResult.episodes) {
          setSwiftflowData(swiftflowResult);
          const episodeData = swiftflowResult.episodes[episodeNumber.toString()];
          if (episodeData) {
            const categories = ['vf', 'vostfr'];
            const vfSources: { url: string; label: string; category: string }[] = [];
            const vostfrSources: { url: string; label: string; category: string }[] = [];
            categories.forEach(category => {
              const categoryPlayers = episodeData[category as keyof typeof episodeData] || [];
              categoryPlayers.forEach((player: any) => {
                const source = {
                  url: player.url,
                  label: `SwiftFlow ${category.toUpperCase()}${player.label ? ` - ${player.label}` : ''}`,
                  category: category.toUpperCase(),
                };
                if (category === 'vf') vfSources.push(source);
                else vostfrSources.push(source);
              });
            });
            swiftflowProcessedSources = [...vfSources, ...vostfrSources];
          }
        } else {
          setSwiftflowData(null);
        }

        setSwiftflowSources(swiftflowProcessedSources);

        // --- Passe d'extraction m3u8 générique (tous hosters supportés) ---
        const swiftflowPassPromise = swiftflowProcessedSources.length > 0
          ? runExtractionPass(swiftflowProcessedSources, MAIN_API, {
            origin: 'swiftflow',
            context: { category: 'moviesTv', topLevel: 'swiftflow' },
            ...radar.pass('swiftflow'),
          })
          : emptyPass;
        console.log('[WatchTv] SwiftFlow TV sources set:', swiftflowProcessedSources.length);

        // =========== EXTRACTION M3U8 DEPUIS WIFLIX TV (passe générique) ===========
        // Remplace les anciens blocs voe / uqload / doodstream / seekstreaming
        // écrits à la main : `runExtractionPass` route chaque lien vers
        // l'extracteur correspondant, donc tout hoster supporté est couvert.
        const wiflixPassPromise = wiflixProcessedSources.length > 0
          ? runExtractionPass(wiflixProcessedSources, MAIN_API, {
            origin: 'wiflix',
            context: { category: 'moviesTv', topLevel: 'wiflix' },
            ...radar.pass('wiflix'),
          })
          : emptyPass;

        // =========== TRAITEMENT DES RÉSULTATS VIPER ===========
        const viperProcessedSources: { url: string; label: string; quality: string; language: string }[] = [];
        let viperPassPromise = emptyPass;
        if (viperResult && viperResult.links) {
          console.log('?? Processing Viper TV result:', viperResult);
          setViperData(viperResult);

          const vfLinks = viperResult.links.vf || [];
          const vostfrLinks = viperResult.links.vostfr || [];

          vfLinks.forEach((link: { server: string; url: string }) => {
            viperProcessedSources.push({
              url: link.url,
              label: link.server,
              quality: 'HD',
              language: 'VF'
            });
          });

          vostfrLinks.forEach((link: { server: string; url: string }) => {
            viperProcessedSources.push({
              url: link.url,
              label: link.server,
              quality: 'HD',
              language: 'VOSTFR'
            });
          });

          setViperSources(viperProcessedSources);
          console.log(`? Viper TV sources processed: ${viperProcessedSources.length}`);

          // =========== EXTRACTION M3U8 DEPUIS VIPER (passe générique) ===========
          if (viperProcessedSources.length > 0) {
            viperPassPromise = runExtractionPass(viperProcessedSources, MAIN_API, {
              origin: 'viper',
              context: { category: 'moviesTv', topLevel: 'viper' },
              ...radar.pass('viper'),
            });
          }
        } else {
          setViperData(null);
          setViperSources([]);
        }

        // =========== TRAITEMENT DES RÉSULTATS VOX ===========
        let voxProcessedSources: { name: string; link: string }[] = [];
        let voxPassPromise = emptyPass;
        if (voxResult && voxResult.success && voxResult.data && voxResult.data.length > 0) {
          console.log('Vox sources found:', voxResult.data.length);
          setVoxData(voxResult);
          voxProcessedSources = voxResult.data;
          setVoxSources(voxProcessedSources);

          // =========== EXTRACTION M3U8 DEPUIS VOX (passe générique) ===========
          // Vox n'extrayait que voe et vidmoly ; la passe couvre tous les hosters.
          if (voxProcessedSources.length > 0) {
            voxPassPromise = runExtractionPass(
              voxProcessedSources.map(source => ({ url: source.link, label: source.name })),
              MAIN_API,
              {
                origin: 'vox',
                context: { category: 'moviesTv', topLevel: 'vox' },
                ...radar.pass('vox'),
              },
            );
          }
        } else {
          console.log('Vox source not available from API');
          setVoxData(null);
          setVoxSources([]);
        }

        // =========== FUSION DES PASSES, DANS L'ORDRE HISTORIQUE ===========
        const [
          customPass, coflixPass, fstreamHlsSources, j1fPass,
          swiftflowPass, wiflixPass, viperPass, voxPass,
        ] = await Promise.all([
          customPassPromise, coflixPassPromise, fstreamHlsPromise, j1fPassPromise,
          swiftflowPassPromise, wiflixPassPromise, viperPassPromise, voxPassPromise,
        ]);
        console.log(`?? FStream TV HLS sources extracted: ${fstreamHlsSources.length}`);

        finalHlsSources = [
          ...finalHlsSources, ...customPass.hls, ...coflixPass.hls,
          ...j1fPass.hls, ...swiftflowPass.hls,
        ];
        finalFileSources = [
          ...finalFileSources, ...customPass.file, ...coflixPass.file,
          ...j1fPass.file, ...swiftflowPass.file,
        ];
        // Wiflix puis Viper : VF devant, VOSTFR derrière — l'ordre historique.
        for (const pass of [wiflixPass, viperPass]) {
          finalHlsSources = [
            ...pass.hls.filter(s => !s.isVostfr),
            ...finalHlsSources,
            ...pass.hls.filter(s => s.isVostfr),
          ];
          finalFileSources = [
            ...pass.file.filter(s => !s.isVostfr),
            ...finalFileSources,
            ...pass.file.filter(s => s.isVostfr),
          ];
        }
        finalHlsSources = [...finalHlsSources, ...voxPass.hls];
        finalFileSources = [...finalFileSources, ...voxPass.file];

        // Ajouter les sources HLS FStream aux sources finales
        if (fstreamHlsSources.length > 0) {
          // Prioriser les sources VF puis Default pour FStream HLS
          const fsvidVfSources = fstreamHlsSources.filter(s => s.category === 'VF');
          const fsvidDefaultSources = fstreamHlsSources.filter(s => s.category === 'Default');
          const fsvidOtherSources = fstreamHlsSources.filter(s => s.category !== 'VF' && s.category !== 'Default');

          const prioritizedFstreamHls = [...fsvidVfSources, ...fsvidDefaultSources, ...fsvidOtherSources];
          finalHlsSources = [...prioritizedFstreamHls, ...finalHlsSources];
          console.log(`?? Added ${fstreamHlsSources.length} FStream TV HLS sources to final sources`);
        }

        // Set the final sources
        setNexusHlsSources(finalHlsSources);
        setNexusFileSources(finalFileSources);

        // =========== FIN DES EXTRACTIONS ===========
        console.log('? Extractions M3U8 terminées');
        radar.settle();
        // `loadingExtractions` ne retombe qu'une fois la source choisie (plus
        // bas) : entre les deux, l'attente Vodix peut durer jusqu'à 4 s. Sans
        // ça, la page sortait du chargement sans source, l'effet de secours en
        // prenait une au hasard et le lecteur s'affichait avant la popup pub.

        // Check for Sibnet links for anime
        if (show.genres.some((genre: any) => genre.id === 16)) { // 16 is Animation genre
          setLoadingSibnet(true);
          try {
            const sibnetVideoId = extractSibnetIdFromUrl();
            if (sibnetVideoId) {
              const sibnetSourceUrl = await checkSibnetAvailability(sibnetVideoId);
              setSibnetUrl(sibnetSourceUrl);
            }
          } catch (error) {
            console.error('Error checking Sibnet availability:', error);
          } finally {
            setLoadingSibnet(false);
          }
        }

        // ========== DETERMINE DEFAULT SELECTED SOURCE (priority-driven) ==========
        // L'ordre est piloté par `pickAutoSelectedSource` qui lit les prefs utilisateur.
        // Par défaut (prefs vides) → ordre hardcodé historique, 100% rétrocompat.
        //
        // Legacy priority pour référence :
        // nexus_hls > [uqload custom promu] > nexus_file > bravo > mp4 > darkino >
        // omega (supervideo) > wiflix > viper > adFree (m3u8) > mp4 (dup) > fstream >
        // omega (deep fallback) > wiflix/viper (deep) > coflix (multi) > fstream (deep) >
        // custom > frembed > vox > vostfr

        console.log('=== INITIALFETCH SOURCE PRIORITY LOGIC ===');
        console.log('Final HLS sources (Nexus + extracted):', finalHlsSources.length);
        console.log('Final File sources (Nexus + extracted):', finalFileSources.length);
        console.log('Darkino available:', darkinoResult && typeof darkinoResult === 'object' ? darkinoResult.available : false);
        console.log('Darkino sources count:', darkinoResult && typeof darkinoResult === 'object' ? darkinoResult.sources?.length : 0);
        console.log('MP4 sources count:', fetchedMp4Sources.length);
        console.log('Viper sources count:', viperProcessedSources.length);
        console.log('FStream sources count:', fstreamProcessedSources.length);
        console.log('AdFree M3U8 URL:', adFreeM3u8Url);
        console.log('Custom sources available:', customLinksResult.customLinks?.length || 0);

        // Lien Uqload uploadé en custom : il est promu en tête (juste après
        // nexus_hls) tant que la priorité user n'a pas été configurée.
        const uqloadLink = customLinksResult.customLinks?.find((link: string) =>
          link.toLowerCase().includes('uqload.')
        );
        // embedorigin passe devant tous les autres lecteurs embed.
        const embedOriginLink = customLinksResult.customLinks?.find(isEmbedOriginUrl);

        // Helper : applique la config d'embed pour l'id choisi. Close sur toutes les
        // variables locales de `initialFetch`. Retourne true si géré.
        const applyEmbedConfig = (sourceId: TopLevelSourceId): boolean => {
          switch (sourceId) {
            case 'vodix': {
              // Nos vidéos Vodix ouvrent mp4Sources : la meilleure version est en tête.
              const first = vodixSourcesRef.current[0];
              if (!first) return false;
              setSelectedSource('mp4');
              setSelectedMp4Source(0);
              setVideoSource(first.url);
              setEmbedUrl(null);
              setEmbedType(null);
              currentSourceRef.current = 'mp4';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'nexus_hls': {
              console.log('✅ Selecting NEXUS HLS as primary source');
              const prefsNh = getSourcePriorityPrefs();
              const sortedHls = sortHostersByPriority(
                finalHlsSources.map((s: any) => ({
                  ...s,
                  type: s.seekKind
                    ? 'seekstreaming'
                    : ((detectHoster(s.url || '', {
                        patternOverrides: prefsNh.patternOverrides,
                        customHosters: prefsNh.customHosters,
                      }) ?? detectHoster(s.label || '', {
                        patternOverrides: prefsNh.patternOverrides,
                        customHosters: prefsNh.customHosters,
                      })) ?? 'unknown'),
                })),
                { category: 'moviesTv', topLevel: 'nexus_hls' },
              );
              const topHls = sortedHls[0];
              const idxNh = finalHlsSources.findIndex((s: any) => s.url === topHls.url);
              setSelectedSource('nexus_hls');
              setSelectedNexusHlsSource(idxNh >= 0 ? idxNh : 0);
              setVideoSource(topHls.url);
              currentSourceRef.current = 'nexus_hls';
              setEmbedUrl(null);
              setEmbedType(null);
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'nexus_file': {
              console.log('✅ Selecting NEXUS FILE as primary source');
              const prefsNf = getSourcePriorityPrefs();
              const sortedFile = sortHostersByPriority(
                finalFileSources.map((s: any) => ({
                  ...s,
                  type: (detectHoster(s.url || '', {
                    patternOverrides: prefsNf.patternOverrides,
                    customHosters: prefsNf.customHosters,
                  }) ?? detectHoster(s.label || '', {
                    patternOverrides: prefsNf.patternOverrides,
                    customHosters: prefsNf.customHosters,
                  })) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'nexus_hls' },
              );
              const topFile = sortedFile[0];
              const idxNf = finalFileSources.findIndex((s: any) => s.url === topFile.url);
              setSelectedSource('nexus_file');
              setSelectedNexusFileSource(idxNf >= 0 ? idxNf : 0);
              setVideoSource(topFile.url);
              currentSourceRef.current = 'nexus_file';
              setEmbedUrl(null);
              setEmbedType(null);
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'bravo': {
              const prefsBv = getSourcePriorityPrefs();
              const sortedBravo = sortHostersByPriority(
                localBravoSources.map((s: any) => ({
                  ...s,
                  type: (detectHoster(s.url || '', {
                    patternOverrides: prefsBv.patternOverrides,
                    customHosters: prefsBv.customHosters,
                  }) ?? detectHoster(s.label || '', {
                    patternOverrides: prefsBv.patternOverrides,
                    customHosters: prefsBv.customHosters,
                  })) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'bravo' },
              );
              const allUnknownBv = !isQualityActive(qualitySort) && sortedBravo.every((s: any) => s.type === 'unknown');
              const bestBravo = allUnknownBv
                ? localBravoSources[localBravoSources.length - 1]
                : sortedBravo[0];
              console.log(`✅ Selecting BRAVO as default source (HLS) → ${bestBravo.label}`);
              setSelectedSource('bravo');
              setVideoSource(bestBravo.url);
              setEmbedUrl(null);
              setEmbedType(null);
              currentSourceRef.current = 'bravo';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'mp4': {
              console.log('✅ Selecting MP4 as source');
              setSelectedSource('mp4');
              // fetchedMp4Sources[0] vient après les vidéos Vodix dans mp4Sources.
              setSelectedMp4Source(vodixSourcesRef.current.length);
              setVideoSource(fetchedMp4Sources[0].url);
              currentSourceRef.current = 'mp4';
              setEmbedUrl(null);
              setEmbedType(null);
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'darkino': {
              if (!darkinoResult || !darkinoResult.available || !darkinoResult.sources.length) return false;
              console.log('✅ Selecting DARKINO as source');
              const prefsDk = getSourcePriorityPrefs();
              const sortedDk = sortHostersByPriority(
                darkinoResult.sources.map((s: any) => ({
                  ...s,
                  type: (detectHoster(s.m3u8 || '', {
                    patternOverrides: prefsDk.patternOverrides,
                    customHosters: prefsDk.customHosters,
                  }) ?? detectHoster(s.label || s.quality || '', {
                    patternOverrides: prefsDk.patternOverrides,
                    customHosters: prefsDk.customHosters,
                  })) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'darkino' },
              );
              const topDk = sortedDk[0];
              const idxDk = darkinoResult.sources.findIndex((s: any) => s.m3u8 === topDk.m3u8);
              setSelectedSource('darkino');
              setSelectedDarkinoSource(idxDk >= 0 ? idxDk : 0);
              setVideoSource(topDk.m3u8);
              setEmbedUrl(null);
              setEmbedType(null);
              return true;
            }
            case 'fstream': {
              console.log('✅ Selecting FSTREAM as source');
              // Trier localement pour que l'URL choisie matche le futur sortedFstream[0]
              // (le state fstreamSources vient juste d'être set et le memo sortedFstream
              // n'a pas encore recalculé). Preserve la consistance UI ↔ embedUrl.
              const prefsFs = getSourcePriorityPrefs();
              const sortedFstreamLocal = sortHostersByPriority(
                fstreamProcessedSources.map((s) => ({
                  ...s,
                  type: detectHoster(s.url, {
                    patternOverrides: prefsFs.patternOverrides,
                    customHosters: prefsFs.customHosters,
                  }) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'fstream' },
              );
              setSelectedSource('fstream');
              setSelectedFstreamSource(0);
              setEmbedUrl(sortedFstreamLocal[0].url);
              setEmbedType('fstream');
              currentSourceRef.current = 'fstream';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'omega': {
              // Omega auto-select n'est valide que si un lecteur supervideo existe
              if (!isOmegaAvailable || !rawOmegaData) return false;
              const omegaPlayers = extractOmegaPlayers(rawOmegaData, seasonNumber, episodeNumber);
              const supervideo = omegaPlayers.find((p: any) => p.player && p.player.toLowerCase().includes('supervideo'));
              if (!supervideo) return false;
              console.log('✅ Selecting OMEGA (Supervideo) as source');
              setSelectedSource('omega');
              setEmbedUrl(supervideo.link);
              setEmbedType('omega');
              currentSourceRef.current = 'omega';
              return true;
            }
            case 'wiflix': {
              console.log('✅ Selecting WIFLIX/LYNX as source');
              // Trier localement pour que l'URL choisie matche le futur sortedWiflix[0]
              // (le state wiflixSources vient juste d'être set et le memo sortedWiflix
              // n'a pas encore recalculé). Preserve la consistance UI ↔ embedUrl.
              const prefsWf = getSourcePriorityPrefs();
              const sortedWiflixLocal = sortHostersByPriority(
                wiflixProcessedSources.map((s) => ({
                  ...s,
                  type: detectHoster(s.url, {
                    patternOverrides: prefsWf.patternOverrides,
                    customHosters: prefsWf.customHosters,
                  }) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'wiflix' },
              );
              setSelectedSource('wiflix');
              setSelectedWiflixSource(0);
              setEmbedUrl(sortedWiflixLocal[0].url);
              setEmbedType('wiflix');
              currentSourceRef.current = 'wiflix';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'j1f': {
              console.log('✅ Selecting 1JOUR1FILM as source');
              const prefsJ1f = getSourcePriorityPrefs();
              const sortedJ1fLocal = sortHostersByPriority(
                j1fProcessedSources.map((s) => ({
                  ...s,
                  type: detectHoster(s.url, {
                    patternOverrides: prefsJ1f.patternOverrides,
                    customHosters: prefsJ1f.customHosters,
                  }) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'j1f' },
              );
              setSelectedSource('j1f');
              setSelectedJ1fSource(0);
              setEmbedUrl(sortedJ1fLocal[0].url);
              setEmbedType('j1f');
              currentSourceRef.current = 'j1f';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'swiftflow': {
              console.log('✅ Selecting SWIFTFLOW as source');
              const prefsSwiftflow = getSourcePriorityPrefs();
              const sortedSwiftflowLocal = sortHostersByPriority(
                swiftflowProcessedSources.map((s) => ({
                  ...s,
                  type: detectHoster(s.url, {
                    patternOverrides: prefsSwiftflow.patternOverrides,
                    customHosters: prefsSwiftflow.customHosters,
                  }) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'swiftflow' },
              );
              setSelectedSource('swiftflow');
              setSelectedSwiftflowSource(0);
              setEmbedUrl(sortedSwiftflowLocal[0].url);
              setEmbedType('swiftflow');
              currentSourceRef.current = 'swiftflow';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'swiftflux': {
              // HEVC illisible ici (PC sans décodeur) : son sans image, on saute.
              if (!swiftfluxResult.available || !isHevcPlayable()) return false;
              // Aucune URL à poser : la porte d'entrée la demandera au serveur
              // une fois la pub vue et le Turnstile validé.
              setSelectedSource('swiftflux');
              setVideoSource('');
              setEmbedUrl(null);
              setEmbedType(null);
              currentSourceRef.current = 'swiftflux';
              setOnlyVostfrAvailable(false);
              setSwiftfluxGateOpen(true);
              return true;
            }
            case 'viper': {
              console.log('✅ Selecting VIPER as source');
              // Pré-tri langue + hoster pour respecter la préférence user
              // (ex. VOSTFR > VF, puis voe > vidmoly > …).
              const prefsV = getSourcePriorityPrefs();
              const sortedViperLocal = sortHostersByPriority(
                viperProcessedSources.map((s) => ({
                  ...s,
                  type: detectHoster(s.url, {
                    patternOverrides: prefsV.patternOverrides,
                    customHosters: prefsV.customHosters,
                  }) ?? 'unknown',
                })),
                { category: 'moviesTv', topLevel: 'viper' },
              );
              setSelectedSource('viper' as any);
              setSelectedViperSource(0);
              setEmbedUrl(sortedViperLocal[0].url);
              setEmbedType('viper');
              currentSourceRef.current = 'viper';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'coflix': {
              // Coflix auto-select n'est valide que si multi links existent
              let multiLinks: any[] = [];
              if (coflixResult) {
                multiLinks = (coflixResult.current_episode && coflixResult.current_episode.player_links)
                  ? coflixResult.current_episode.player_links
                  : coflixResult.player_links || [];
              }
              if (!multiLinks.length) return false;
              // Préserver l'ancien comportement : si pas de lecteur6 ET des mp4 dispo,
              // on préfère mp4 plutôt que coflix (fallback spécial legacy).
              const hasLecteur6 = multiLinks.some((p: any) => getCoflixPreferredUrl(p).toLowerCase().includes('lecteur6'));
              if (!hasLecteur6 && fetchedMp4Sources.length > 0) {
                // Fall through : signal au picker de retomber sur MP4
                return false;
              }
              const preferred = multiLinks.find((p: any) =>
                (p.language && typeof p.language === 'string' && p.language.toLowerCase().includes('french')) ||
                (p.quality && typeof p.quality === 'string' && p.quality.toLowerCase().includes('french')) ||
                getCoflixPreferredUrl(p).toLowerCase().includes('lecteur6')
              ) || multiLinks[0];
              const url = getCoflixPreferredUrl(preferred);
              console.log('✅ Selecting COFLIX as source');
              setSelectedSource('coflix');
              setEmbedUrl(url);
              setEmbedType('coflix');
              currentSourceRef.current = 'coflix';
              return true;
            }
            case 'custom': {
              if (!customLinksResult.customLinks || !customLinksResult.customLinks.length) return false;
              // Uqload passe devant les autres liens custom ; sinon 1er custom link
              // Lecteur gardé en mémoire, puis embedorigin, puis Uqload
              const url = pickCustomLink(customLinksResult.customLinks) ?? customLinksResult.customLinks[0];
              console.log(uqloadLink
                ? `✅ Selecting UQLOAD (Custom) — URL: ${url}`
                : '✅ Selecting CUSTOM as source');
              setSelectedSource('custom');
              setEmbedUrl(url);
              setEmbedType('custom');
              currentSourceRef.current = 'custom';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'frembed': {
              if (!frembedAvailabilityResult) return false;
              console.log('✅ Selecting FREMBED as source');
              setSelectedSource('frembed');
              setEmbedUrl(`${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}`);
              setEmbedType('frembed');
              currentSourceRef.current = 'frembed';
              return true;
            }
            case 'vox': {
              if (!voxProcessedSources.length) return false;
              console.log('✅ Selecting VOX as source');
              setSelectedSource('vox');
              setSelectedVoxSource(0);
              setEmbedUrl(voxProcessedSources[0].link);
              setEmbedType('vox');
              currentSourceRef.current = 'vox';
              setOnlyVostfrAvailable(false);
              return true;
            }
            case 'kisskh': {
              const source = kisskhResult?.sources[0];
              if (!kisskhRequestIsCurrent || !source || !['hls', 'mp4'].includes(source.type)) return false;
              setSelectedSource('kisskh');
              setVideoSource(source.url);
              setEmbedUrl(null);
              setEmbedType(null);
              currentSourceRef.current = 'kisskh';
              setOnlyVostfrAvailable(false);
              return true;
            }
            // Les ids restants (vostfr) ne sont pas auto-select
            // pour les séries (vostfr est le fallback final).
            default:
              return false;
          }
        };

        const { qualitySort } = getSourcePriorityPrefs().categories.moviesTv;
        const measuring = !isQualityActive(qualitySort) ? null : sortSourcesByQuality({
          nexus_hls: finalHlsSources,
          bravo: canUseBravo ? localBravoSources : [],
          mp4: fetchedMp4Sources,
        });

        // Promotion Uqload : si un lien Uqload custom existe ET nexus_hls n'est pas
        // dispo, il est promu #2 (juste après nexus_hls), avant le picker.
        // Exceptions :
        //  - un lecteur Viblix (source `mp4`) passe devant : la promotion
        //    court-circuitait le picker et sélectionnait `custom` alors que `mp4`
        //    est classé bien avant `custom` dans l'ordre par défaut ;
        //  - si l'user a customisé l'ordre (pin ou drag), on laisse le picker.
        // Nos vidéos Vodix sont en tête de l'ordre par défaut : on attend leur
        // chargement 4 s au plus avant de choisir. Elles se classent ensuite
        // comme les autres sources (Réglages → Priorité des sources).
        const vodixReady = await Promise.race([
          vodixPromiseRef.current,
          new Promise<VodixSource[]>((resolve) => { window.setTimeout(() => resolve(vodixSourcesRef.current), 4000); }),
        ]);
        if (measuring) {
          const sorted = await measuring;
          finalHlsSources = sorted.nexus_hls;
          setNexusHlsSources(finalHlsSources);
          if (canUseBravo) {
            localBravoSources = sorted.bravo;
            setPurstreamSources(localBravoSources);
          }
          fetchedMp4Sources = sorted.mp4;
          setMp4Sources(fetchedMp4Sources);
          vodixSourcesRef.current = sortByQuality(vodixSourcesRef.current, 'vodix');
          setVodixSources(vodixSourcesRef.current);
        }
        const vodixAvailable = vodixReady.length > 0 && vodixSourcesRef.current.length > 0;

        let uqloadPromoted = false;
        if (
          !vodixAvailable
          && (embedOriginLink || uqloadLink)
          && finalHlsSources.length === 0
          && fetchedMp4Sources.length === 0
          && !hasRememberedPlayer()
        ) {
          const prefs = getSourcePriorityPrefs();
          const userOrderIds = prefs.categories.moviesTv.sourceOrder.map((s) => s.id);
          const defaultOrderIds = buildDefaults().categories.moviesTv.sourceOrder.map((s) => s.id);
          const hasUserCustomized = qualitySort !== 'manual'
            || prefs.categories.moviesTv.pinnedSource !== null
            || userOrderIds.length !== defaultOrderIds.length
            || userOrderIds.some((id, i) => id !== defaultOrderIds[i]);
          if (!hasUserCustomized) {
            applyEmbedConfig('custom');
            uqloadPromoted = true;
          }
        }

        if (!uqloadPromoted) {
          // Priority-driven auto-select. Availability construite à partir des sources locales.
          const availability: SourceAvailability[] = [
            { id: 'vodix', hasData: vodixAvailable, items: vodixSourcesRef.current },
            { id: 'nexus_hls', hasData: finalHlsSources.length > 0, items: finalHlsSources },
            { id: 'nexus_file', hasData: finalFileSources.length > 0 },
            { id: 'bravo', hasData: localBravoSources.length > 0 && canUseBravo, items: localBravoSources },
            { id: 'mp4', hasData: fetchedMp4Sources.length > 0, items: fetchedMp4Sources },
            { id: 'darkino', hasData: !!(darkinoResult && darkinoResult.available && darkinoResult.sources.length > 0), items: (darkinoResult || undefined)?.sources },
            { id: 'fstream', hasData: fstreamProcessedSources.length > 0, items: fstreamProcessedSources },
            { id: 'omega', hasData: !!(isOmegaAvailable && rawOmegaData) },
            { id: 'wiflix', hasData: wiflixProcessedSources.length > 0, items: wiflixProcessedSources },
            { id: 'j1f', hasData: j1fProcessedSources.length > 0, items: j1fProcessedSources },
            { id: 'swiftflow', hasData: swiftflowProcessedSources.length > 0, items: swiftflowProcessedSources },
            { id: 'swiftflux', hasData: swiftfluxResult.available, items: swiftfluxResult.entries.slice(0, 1) },
            { id: 'viper', hasData: viperProcessedSources.length > 0, items: viperProcessedSources },
            { id: 'coflix', hasData: !!(coflixResult && (coflixResult.current_episode?.player_links?.length || coflixResult.player_links?.length)) },
            { id: 'custom', hasData: !!(customLinksResult.customLinks && customLinksResult.customLinks.length) },
            { id: 'frembed', hasData: !!frembedAvailabilityResult },
            { id: 'vox', hasData: voxProcessedSources.length > 0 },
            { id: 'kisskh', hasData: kisskhRequestIsCurrent && !!kisskhResult?.sources.length },
            { id: 'vostfr', hasData: false },
          ];

          let applied = false;
          const availList: SourceAvailability[] = [...availability];
          for (let i = 0; i < availList.length; i++) {
            const pick = pickAutoSelectedSource(availList);
            if (!pick) break;
            // Tout choix d'un lecteur embed lance embedorigin s'il existe, sauf
            // si ce choix vient du dernier lecteur gardé en mémoire.
            const target = embedOriginLink && EMBED_SOURCE_IDS.has(pick) && !isRememberedPick(pick)
              ? 'custom'
              : pick;
            if (applyEmbedConfig(target)) {
              applied = true;
              break;
            }
            // applyEmbedConfig false → retirer ce candidat et retry
            const idx = availList.findIndex((a) => a.id === pick);
            if (idx >= 0) availList[idx] = { ...availList[idx], hasData: false };
          }

          if (!applied) {
            // Fallback final : vostfr
            setSelectedSource('vostfr');
            setOnlyVostfrAvailable(true);
            currentSourceRef.current = 'vostfr';
          }
        }

        // Source choisie : l'écran de chargement peut partir, la popup pub suit.
        setLoadingExtractions(false);

        // Get next episode info
        // This try-catch is for fetchNextEpisodeData only
        try {
          await fetchNextEpisodeData();
        } catch (error) {
          console.error('Error fetching next episode:', error);
        }

        setIsLoading(false);
      } catch (error) { // This catch belongs to the main try block starting after initialFetch declaration
        console.error("Error loading TV data:", error);
        setLoadingError(true);
        setLoadingText(t('watch.dataLoadError'));
        setLoadingExtractions(false);
        setIsLoading(false);
      } // End of main try-catch block
    }; // End of initialFetch function

    initialFetch();
    return () => {
      kisskhController.abort();
      if (kisskhRequestAbortRef.current === kisskhController) {
        kisskhRequestAbortRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, seasonNumber, episodeNumber]); // Rerun if essential params change

  // Progress saving functionality removed

  // --- Event Listener for Source Changes from HLSPlayer Menu ---
  useEffect(() => {
    const handleSourceChangeFromMenu = (event: CustomEvent) => {
      const { type, url, origin, fromSrc } = event.detail as { type: PlayerSourceType | string, url: string, id?: string | number, origin?: string, fromSrc?: string };
      const isAutomaticFallback =
        typeof origin === 'string' && origin.includes('auto-fallback');
      const isKisskhFallbackCompletion = origin === 'kisskh-fallback';

      // Reject stale auto-fallback events whose originating src no longer matches
      // the currently-active player URL. This prevents a late error handler from
      // a previously-selected player reverting a user's manual switch.
      if ((isAutomaticFallback || isKisskhFallbackCompletion) && typeof fromSrc === 'string' && fromSrc) {
        if (fromSrc !== currentActiveUrlRef.current) {
          console.log(
            `[WatchTv] Ignoring stale auto-fallback sourceChange (from=${fromSrc.substring(0, 80)} current=${currentActiveUrlRef.current.substring(0, 80)})`
          );
          return;
        }
      }

      // SwiftFlux se sélectionne sans URL : elle n'existe pas encore côté
      // client. On repasse par la porte d'entrée, qui la demandera au serveur
      // une fois la pub vue et le Turnstile validé.
      if (type === 'swiftflux') {
        if (!isAutomaticFallback) setLastPlayer('swiftflux');
        setShowEmbedQuality(false);
        // Déjà débloquée pour cet épisode : rien à redemander, on bascule.
        if (swiftfluxPlayback) {
          setOnlyVostfrAvailable(false);
          setEmbedUrl(null);
          setEmbedType(null);
          setVideoSource('');
          currentSourceRef.current = 'swiftflux';
          setSelectedSource('swiftflux');
          return;
        }
        // Sinon on ouvre la porte SANS toucher à la source courante : ce qui
        // joue continue derrière, et refermer la porte n'a rien cassé.
        setSwiftfluxGateOpen(true);
        return;
      }

      const bravoAllowed = type !== 'bravo' || canUseBravo;

      const acceptedPlaybackUrl = (() => {
        switch (type) {
          case 'nexus_hls':
            return resolveAcceptedWatchSource({
              requestedSource: url,
              availableSources: nexusHlsSources.map(source => source.url),
              fallback: 'first',
            });
          case 'nexus_file':
            return resolveAcceptedWatchSource({
              requestedSource: url,
              availableSources: nexusFileSources.map(source => source.url),
              fallback: 'first',
            });
          case 'darkino':
            return resolveAcceptedWatchSource({
              requestedSource: url,
              availableSources: darkinoSources.map(source => source.m3u8),
              fallback: 'first',
            });
          case 'mp4':
            return resolveAcceptedWatchSource({
              requestedSource: url,
              availableSources: mp4Sources.map(source => source.url),
              fallback: 'first',
            });
          case 'm3u8':
            return resolveAcceptedWatchSource({
              requestedSource: url || adFreeM3u8Url,
            });
          case 'sibnet':
            return resolveAcceptedWatchSource({
              requestedSource: url,
              availableSources: sibnetUrl ? [sibnetUrl] : [],
              fallback: 'first',
            });
          case 'bravo':
            return resolveAcceptedWatchSource({
              requestedSource: url,
              availableSources: purstreamSources.map(source => source.url),
              allowed: bravoAllowed,
              fallback: 'last',
            });
          case 'kisskh_main':
            return isKisskhFallbackCompletion
              ? resolveAcceptedWatchSource({ requestedSource: url })
              : resolveAcceptedWatchSource({
                  requestedSource: url,
                  availableSources: kisskhSources.map(source => source.url),
                  fallback: 'first',
                });
          case 'frembed':
          case 'custom':
          case 'vostfr':
          case 'omega':
          case 'coflix':
          case 'wiflix':
          case 'j1f':
          case 'swiftflow':
          case 'viper':
          case 'adfree':
          case 'vox':
            return resolveAcceptedWatchSource({ requestedSource: url });
          case 'fstream':
            return resolveAcceptedWatchSource({ requestedSource: url });
          default:
            return null;
        }
      })();

      if (!acceptedPlaybackUrl) return;

      // M11 — track last manually-picked player for "remember last player".
      // Filtre les events auto-fallback ; setLastPlayer valide les ids en interne.
      if (acceptedPlaybackUrl) {
        syncHlsActiveSource(
          autoFallbackGuard,
          currentActiveUrlRef,
          acceptedPlaybackUrl,
        );
      }

      if (
        !isAutomaticFallback
        && typeof type === 'string'
      ) {
        // Retrouve la ligne cliquée pour mémoriser le lecteur précis (Lulu,
        // Vidara…) et pas seulement la source qui le contient.
        const pickedItem = type === 'nexus_hls'
          ? nexusHlsSources.find(source => source.url === acceptedPlaybackUrl)
          : type === 'nexus_file'
            ? nexusFileSources.find(source => source.url === acceptedPlaybackUrl)
            : type === 'bravo'
              ? purstreamSources.find(source => source.url === acceptedPlaybackUrl)
              : type === 'darkino'
                ? (() => {
                    const dk = darkinoSources.find(source => source.m3u8 === acceptedPlaybackUrl);
                    return dk ? { url: dk.m3u8, label: dk.label || dk.quality } : undefined;
                  })()
                : undefined;
        // Une vidéo Vodix est jouée comme lien direct (`mp4`) mais se retient
        // sous son propre nom, pour revenir sur Vodix et pas sur un autre lien.
        const pickedVodix = type === 'mp4'
          && vodixSourcesRef.current.some(source => source.url === acceptedPlaybackUrl);
        setLastPlayer(
          pickedVodix ? 'vodix' : type === 'kisskh_main' ? 'kisskh' : type,
          pickedVodix ? null : hosterKeyOf(pickedItem ?? { url: acceptedPlaybackUrl }),
        );
      }

      // When a source is picked from the menu, hide the "no content" message and the menu itself.
      setOnlyVostfrAvailable(false);
      setShowEmbedQuality(false);

      // Handle HLS source selections
      if (type === 'nexus_hls' || type === 'nexus_file' || type === 'darkino' || type === 'mp4' || type === 'm3u8' || type === 'sibnet' || type === 'bravo' || type === 'kisskh_main') {
        setEmbedUrl(null); // Hide iframe
        setEmbedType(null);

        if (type === 'nexus_hls') {
          const index = nexusHlsSources.findIndex(s => s.url === acceptedPlaybackUrl);
          if (index !== -1) {
            setSelectedNexusHlsSource(index);
            setSelectedSource('nexus_hls');
            setVideoSource(nexusHlsSources[index].url);
            currentSourceRef.current = 'nexus_hls';
          } else if (nexusHlsSources.length > 0) {
            setSelectedNexusHlsSource(0);
            setSelectedSource('nexus_hls');
            setVideoSource(nexusHlsSources[0].url);
            currentSourceRef.current = 'nexus_hls';
          }
        } else if (type === 'nexus_file') {
          const index = nexusFileSources.findIndex(s => s.url === acceptedPlaybackUrl);
          if (index !== -1) {
            setSelectedNexusFileSource(index);
            setSelectedSource('nexus_file');
            setVideoSource(nexusFileSources[index].url);
            currentSourceRef.current = 'nexus_file';
          } else if (nexusFileSources.length > 0) {
            setSelectedNexusFileSource(0);
            setSelectedSource('nexus_file');
            setVideoSource(nexusFileSources[0].url);
            currentSourceRef.current = 'nexus_file';
          }
        } else if (type === 'darkino') {
          const index = darkinoSources.findIndex(s => s.m3u8 === acceptedPlaybackUrl);
          if (index !== -1) {
            setSelectedDarkinoSource(index);
            setSelectedSource('darkino');
            currentSourceRef.current = 'darkino';
          } else {
            if (darkinoSources.length > 0) {
              setSelectedDarkinoSource(0);
              setSelectedSource('darkino');
              currentSourceRef.current = 'darkino';
            }
          }
        } else if (type === 'mp4') {
          const index = mp4Sources.findIndex(s => s.url === acceptedPlaybackUrl);
          if (index !== -1) {
            setSelectedMp4Source(index);
            setSelectedSource('mp4');
            setVideoSource(mp4Sources[index].url);
            currentSourceRef.current = 'mp4';
          } else {
            if (mp4Sources.length > 0) {
              setSelectedMp4Source(0);
              setSelectedSource('mp4');
              setVideoSource(mp4Sources[0].url);
              currentSourceRef.current = 'mp4';
            }
          }
        } else if (type === 'm3u8') {
          const m3u8UrlToUse = acceptedPlaybackUrl;
          if (m3u8UrlToUse) {
            setSelectedSource('m3u8');
            setVideoSource(m3u8UrlToUse);
            currentSourceRef.current = 'm3u8';
          } else {
            if (darkinoAvailable) {
              setSelectedSource('darkino');
              setSelectedDarkinoSource(0);
              currentSourceRef.current = 'darkino';
            } else if (mp4Sources.length > 0) {
              setSelectedSource('mp4');
              setSelectedMp4Source(0);
              setVideoSource(mp4Sources[0].url);
              currentSourceRef.current = 'mp4';
            }
          }
        }
        else if (type === 'sibnet' && acceptedPlaybackUrl) {
          setSelectedSource('mp4'); // Treat as mp4
          setVideoSource(acceptedPlaybackUrl);
          currentSourceRef.current = 'mp4';
        }
        else if (type === 'bravo') {
          // Sélection d'une source Bravo (PurStream) depuis le menu
          const chosenBravoUrl = acceptedPlaybackUrl;
          if (chosenBravoUrl) {
            setSelectedSource('bravo');
            setVideoSource(chosenBravoUrl);
            setEmbedUrl(null);
            setEmbedType(null);
            currentSourceRef.current = 'bravo';
          }
        }
        else if (type === 'kisskh_main' && acceptedPlaybackUrl) {
          setSelectedSource('kisskh');
          setVideoSource(acceptedPlaybackUrl);
          setEmbedUrl(null);
          setEmbedType(null);
          currentSourceRef.current = 'kisskh';
          if (isKisskhFallbackCompletion) {
            setKisskhSources(current => current.map(source => (
              source.id === event.detail.id
                ? { ...source, url: acceptedPlaybackUrl, fallbackToken: '' }
                : source
            )));
          }
        }
      }
      // Handle Embed source selections
      else if (type === 'frembed' || type === 'custom' || type === 'vostfr' || type === 'omega' || type === 'coflix' || type === 'fstream' || type === 'wiflix' || type === 'j1f' || type === 'swiftflow' || type === 'viper' || type === 'adfree' || type === 'vox') {
        setEmbedUrl(acceptedPlaybackUrl!);
        setEmbedType(type as string); // type is known to be a string here
        setSelectedSource(type as PlayerSourceType);
        currentSourceRef.current = type as PlayerSourceType; // Or null for embeds if ref not used

        // Handle FStream source selection
        if (type === 'fstream') {
          const index = sortedFstream.findIndex(s => s.url === url);
          if (index !== -1) {
            setSelectedFstreamSource(index);
          } else if (sortedFstream.length > 0) {
            setSelectedFstreamSource(0);
            setEmbedUrl(sortedFstream[0].url);
          }

          // Ne pas déclencher le popup ads si on change juste de source FStream
          // Le popup ne doit se déclencher qu'au chargement initial, pas lors du changement de source
        }
        // Handle Wiflix source selection
        else if (type === 'wiflix') {
          const index = sortedWiflix.findIndex(s => s.url === url);
          if (index !== -1) {
            setSelectedWiflixSource(index);
          } else if (sortedWiflix.length > 0) {
            setSelectedWiflixSource(0);
            setEmbedUrl(sortedWiflix[0].url);
          }
        }
        // Handle J1F source selection
        else if (type === 'j1f') {
          const index = sortedJ1f.findIndex(s => s.url === url);
          if (index !== -1) {
            setSelectedJ1fSource(index);
          } else if (sortedJ1f.length > 0) {
            setSelectedJ1fSource(0);
            setEmbedUrl(sortedJ1f[0].url);
          }
        }
        // Handle SwiftFlow source selection
        else if (type === 'swiftflow') {
          const index = sortedSwiftflow.findIndex(s => s.url === url);
          if (index !== -1) {
            setSelectedSwiftflowSource(index);
          } else if (sortedSwiftflow.length > 0) {
            setSelectedSwiftflowSource(0);
            setEmbedUrl(sortedSwiftflow[0].url);
          }
        }
        // Handle Viper source selection
        else if (type === 'viper') {
          const index = viperSources.findIndex(s => s.url === url);
          if (index !== -1) {
            setSelectedViperSource(index);
            console.log(`? [WatchTv] Playing Viper source #${index}: ${viperSources[index].label}`);
          } else if (viperSources.length > 0) {
            setSelectedViperSource(0);
            setEmbedUrl(viperSources[0].url);
          }
        }
        // Handle Vox source selection
        else if (type === 'vox') {
          const index = voxSources.findIndex(s => s.link === url);
          if (index !== -1) {
            setSelectedVoxSource(index);
          } else if (voxSources.length > 0) {
            setSelectedVoxSource(0);
            setEmbedUrl(voxSources[0].link);
          }
        }
      }
      // Handle dropdown toggles (no state change needed here)
      else if (type === 'darkino_main' || type === 'omega_main' || type === 'multi_main' || type === 'vostfr_main' || type === 'fstream_main' || type === 'wiflix_main') {
        // console.log(`[WatchTv] Dropdown toggle ignored: ${type}`);
      }
      // Handle unknown types
      else {
        // console.warn(`[WatchTv] Unknown source type received: ${type}`);
      }
    };
    window.addEventListener('sourceChange', handleSourceChangeFromMenu as EventListener);
    return () => {
      window.removeEventListener('sourceChange', handleSourceChangeFromMenu as EventListener);
    };
  }, [
    nexusHlsSources, nexusFileSources, darkinoSources, mp4Sources, adFreeM3u8Url, sibnetUrl, darkinoAvailable, fstreamSources, viperSources, voxSources, purstreamSources, kisskhSources, sortedFstream, sortedWiflix, sortedJ1f, j1fSources, sortedSwiftflow, swiftflowSources, canUseBravo, swiftfluxPlayback, // Data sources
    setOnlyVostfrAvailable, setShowEmbedQuality, setSwiftfluxGateOpen, // State setters for visibility
    setEmbedUrl, setEmbedType, setSelectedSource, // General source setters
    setSelectedNexusHlsSource, setSelectedNexusFileSource, setSelectedDarkinoSource, setSelectedMp4Source, setSelectedFstreamSource, setVideoSource, setSelectedViperSource, // HLS specific setters
    currentSourceRef, autoFallbackGuard // Refs
  ]);

  // --- Render Logic ---

  // Determine the current source URL for HLSPlayer based on selectedSource state
  let hlsSrc = '';
  if (selectedSource === 'nexus_hls' && nexusHlsSources.length > selectedNexusHlsSource) {
    hlsSrc = nexusHlsSources[selectedNexusHlsSource]?.url || '';
    if (!hlsSrc) {
      console.error(`[Debug] Invalid nexus hls source at index ${selectedNexusHlsSource}`, nexusHlsSources[selectedNexusHlsSource]);
    }
  } else if (selectedSource === 'nexus_file' && nexusFileSources.length > selectedNexusFileSource) {
    hlsSrc = nexusFileSources[selectedNexusFileSource]?.url || '';
    if (!hlsSrc) {
      console.error(`[Debug] Invalid nexus file source at index ${selectedNexusFileSource}`, nexusFileSources[selectedNexusFileSource]);
    }
  } else if (selectedSource === 'darkino' && darkinoSources.length > selectedDarkinoSource) {
    hlsSrc = darkinoSources[selectedDarkinoSource]?.m3u8 || '';
    if (!hlsSrc) {
      console.error(`[Debug] Invalid darkino source at index ${selectedDarkinoSource}`, darkinoSources[selectedDarkinoSource]);
    }
  } else if (selectedSource === 'mp4') {
    // Use videoSource as the primary source if available
    hlsSrc = videoSource || '';

    // Fallback logic if videoSource is not set
    if (!hlsSrc) {
      if (sibnetUrl) {
        hlsSrc = sibnetUrl;
      } else if (mp4Sources.length > selectedMp4Source) {
        hlsSrc = mp4Sources[selectedMp4Source]?.url || '';
        if (!hlsSrc) {
          console.error(`[Debug] Invalid mp4 source at index ${selectedMp4Source}`, mp4Sources[selectedMp4Source]);
        }
      }
    }
  } else if (selectedSource === 'swiftflux') {
    // Vide tant que la porte d'entrée n'a pas rendu l'URL ; le rendu affiche
    // alors la porte, pas le lecteur.
    hlsSrc = swiftfluxPlayback?.url || '';
  } else if (selectedSource === 'm3u8' && adFreeM3u8Url) {
    hlsSrc = adFreeM3u8Url;
  } else if (selectedSource === 'bravo') {
    // Sources Bravo (PurStream) — utilise videoSource défini lors de la sélection
    hlsSrc = videoSource || '';
  } else if (selectedSource === 'kisskh') {
    hlsSrc = videoSource || '';
  }

  // Sauvegarder la dernière source valide
  if (hlsSrc && hlsSrc.trim() !== '') {
    lastValidHlsSrcRef.current = hlsSrc;
  }


  // Add debug logging if source type is selected but no url is available
  if (selectedSource && (selectedSource === 'darkino' || selectedSource === 'mp4' || selectedSource === 'm3u8') && !hlsSrc) {
    console.error(`[Debug] Source type ${selectedSource} selected but no URL available`);
    console.info('darkinoSources:', darkinoSources);
    console.info('mp4Sources:', mp4Sources);
    console.info('sibnetUrl:', sibnetUrl);
    console.info('videoSource:', videoSource);
    console.info('adFreeM3u8Url:', adFreeM3u8Url);
  }

  // Determine the poster for HLSPlayer

  // Function to handle source change events from HLSPlayer or other components
  const handleSourceChange = useCallback((type: PlayerSourceType | string, id: string | number, url?: string) => {

    // Determine the base type (e.g., 'darkino' from 'darkino_0')
    const baseType = typeof type === 'string' ? type.split('_')[0] : type;
    const index = typeof type === 'string' ? parseInt(type.split('_')[1] || '0', 10) : 0;

    // Hide Embeds if selecting an HLS/MP4 source
    if (['nexus_hls', 'nexus_file', 'darkino', 'mp4', 'm3u8', 'sibnet'].includes(String(baseType))) {
      setEmbedUrl(null);
      setEmbedType(null);
    }

    switch (baseType) {
      case 'nexus_hls':
        if (nexusHlsSources.length > index) {
          setSelectedNexusHlsSource(index);
          setSelectedSource('nexus_hls');
          setVideoSource(nexusHlsSources[index].url);
          currentSourceRef.current = 'nexus_hls';
        } else {
          console.error(`[WatchTv] Invalid Nexus HLS index: ${index}`);
        }
        break;
      case 'nexus_file':
        if (nexusFileSources.length > index) {
          setSelectedNexusFileSource(index);
          setSelectedSource('nexus_file');
          setVideoSource(nexusFileSources[index].url);
          currentSourceRef.current = 'nexus_file';
        } else {
          console.error(`[WatchTv] Invalid Nexus File index: ${index}`);
        }
        break;
      case 'darkino':
        if (darkinoSources.length > index) {
          setSelectedDarkinoSource(index);
          setSelectedSource('darkino');
          currentSourceRef.current = 'darkino';
        } else {
          console.error(`[WatchTv] Invalid Darkino index: ${index}`);
        }
        break;
      case 'mp4':
        if (mp4Sources.length > index) {
          setSelectedMp4Source(index);
          setSelectedSource('mp4');
          setVideoSource(mp4Sources[index].url);
          currentSourceRef.current = 'mp4';
        } else {
          console.error(`[WatchTv] Invalid MP4 index: ${index}`);
        }
        break;
      case 'sibnet':
        if (sibnetUrl) {
          setSelectedSource('mp4'); // Treat as mp4
          setVideoSource(sibnetUrl);
          currentSourceRef.current = 'mp4';
        } else {
          console.error(`[WatchTv] Sibnet URL not available`);
        }
        break;
      case 'm3u8':
        if (adFreeM3u8Url) {
          setSelectedSource('m3u8');
          setVideoSource(adFreeM3u8Url);
          currentSourceRef.current = 'm3u8';
        } else {
          console.error(`[WatchTv] M3U8 URL not available`);
        }
        break;
      case 'frembed':
        const frembedUrl = `${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}`;
        setEmbedUrl(frembedUrl);
        setEmbedType('frembed');
        setSelectedSource('frembed');
        break;
      case 'custom':
        // Find the custom source URL by index (assuming id is the index)
        if (typeof id === 'number' && customSources.length > id) {
          setEmbedUrl(customSources[id]);
          setEmbedType('custom');
          setSelectedSource('custom');
        } else if (typeof url === 'string') { // Fallback if URL is directly provided
          setEmbedUrl(url);
          setEmbedType('custom');
          setSelectedSource('custom');
        } else {
          console.error(`[WatchTv] Invalid Custom source index/URL: ${id}`);
        }
        break;
      case 'omega':
        // Find the omega source URL by index (assuming id is the index)
        if (omegaData?.players && typeof id === 'number' && omegaData.players.length > id) {
          setEmbedUrl(omegaData.players[id].link);
          setEmbedType('omega');
          setSelectedSource('omega');
        } else if (typeof url === 'string') { // Fallback if URL is directly provided
          setEmbedUrl(url);
          setEmbedType('omega');
          setSelectedSource('omega');
        } else {
          console.error(`[WatchTv] Invalid Omega source index/URL: ${id}`);
        }
        break;
      case 'fstream':
        // Find the FStream source URL by index (assuming id is the index)
        if (typeof id === 'number' && sortedFstream.length > id) {
          setEmbedUrl(sortedFstream[id].url);
          setEmbedType('fstream');
          setSelectedSource('fstream');
          setSelectedFstreamSource(id);
        } else if (typeof url === 'string') { // Fallback if URL is directly provided
          setEmbedUrl(url);
          setEmbedType('fstream');
          setSelectedSource('fstream');
        } else {
          console.error(`[WatchTv] Invalid FStream source index/URL: ${id}`);
        }
        break;
      case 'viper':
        // Find the Viper source URL by index (assuming id is the index)
        if (typeof id === 'number' && viperSources.length > id) {
          setEmbedUrl(viperSources[id].url);
          setEmbedType('viper');
          setSelectedSource('viper');
          setSelectedViperSource(id);
        } else if (typeof url === 'string') { // Fallback if URL is directly provided
          const vIndex = viperSources.findIndex(s => s.url === url);
          if (vIndex !== -1) setSelectedViperSource(vIndex);
          setEmbedUrl(url);
          setEmbedType('viper');
          setSelectedSource('viper');
        } else {
          console.error(`[WatchTv] Invalid Viper source index/URL: ${id}`);
        }
        break;
      case 'vox':
        // Find the Vox source URL by index (assuming id is the index)
        if (typeof id === 'number' && voxSources.length > id) {
          setEmbedUrl(voxSources[id].link);
          setEmbedType('vox');
          setSelectedSource('vox');
          setSelectedVoxSource(id);
        } else if (typeof url === 'string') { // Fallback if URL is directly provided
          const vIndex = voxSources.findIndex(s => s.link === url);
          if (vIndex !== -1) setSelectedVoxSource(vIndex);
          setEmbedUrl(url);
          setEmbedType('vox');
          setSelectedSource('vox');
        } else {
          console.error(`[WatchTv] Invalid Vox source index/URL: ${id}`);
        }
        break;
      // Add cases for 'vostfr' or others if needed
      default:
        console.warn(`[WatchTv] Unknown source type in handleSourceChange: ${type}`);
    }

  }, [nexusHlsSources, nexusFileSources, darkinoSources, mp4Sources, adFreeM3u8Url, customSources, omegaData, sortedFstream, sibnetUrl, viperSources, voxSources, seasonNumber, episodeNumber]); // Include all dependencies

  // Memoize callback functions for HLSPlayer
  const handleHlsError = useCallback(() => {
    // SwiftFlux monte le lecteur avec une source vide le temps que la porte
    // soit franchie : l'erreur est attendue et ne doit pas déclencher de repli,
    // qui arracherait la source sous la porte encore ouverte.
    if (selectedSource === 'swiftflux' && !swiftfluxPlayback) return;
    // Image non décodable (HEVC sans décodeur) : on laisse choisir une autre
    // source plutôt que de rester sur un écran noir avec le son.
    if (selectedSource === 'swiftflux' && !isHevcPlayable()) {
      setSwiftfluxPlayback(null);
      setShowEmbedQuality(true);
      return;
    }

    console.error(`Error playing HLS source: ${selectedSource}`);

    // Try the next source or fallback to other sources
    if (selectedSource === 'darkino') {
      // Try to find the next valid darkino source
      let nextValidIndex = -1;
      for (let i = selectedDarkinoSource + 1; i < darkinoSources.length; i++) {
        if (darkinoSources[i]?.m3u8 && darkinoSources[i].m3u8.trim() !== '') {
          nextValidIndex = i;
          break;
        }
      }

      if (nextValidIndex !== -1) {
        console.log(`Trying next valid darkino source: ${nextValidIndex + 1} of ${darkinoSources.length}`);
        setSelectedDarkinoSource(nextValidIndex);
      }
      // If we've tried all darkino sources, try nexus sources first
      else if (nexusHlsSources.length > 0) {
        console.log(`All darkino sources failed, switching to nexus HLS source`);
        setSelectedSource('nexus_hls');
        setSelectedNexusHlsSource(0);
        setVideoSource(nexusHlsSources[0].url);
      }
      // If no nexus HLS, try nexus file sources
      else if (nexusFileSources.length > 0) {
        console.log(`No nexus HLS sources, switching to nexus file source`);
        setSelectedSource('nexus_file');
        setSelectedNexusFileSource(0);
        setVideoSource(nexusFileSources[0].url);
      }
      // If no nexus sources, try mp4 sources
      else if (mp4Sources.length > 0) {
        console.log(`No nexus sources available, switching to mp4 source`);
        setSelectedSource('mp4');
        setSelectedMp4Source(0);
        setVideoSource(mp4Sources[0].url);
      }
      // If no mp4 sources, try fstream
      else if (sortedFstream.length > 0) {
        console.log(`No mp4 sources available, switching to fstream`);
        setSelectedSource('fstream');
        setSelectedFstreamSource(0);
        setEmbedUrl(sortedFstream[0].url);
        setEmbedType('fstream');
      }
      // If no fstream sources, try omega
      else if (sortedOmega.length > 0) {
        console.log(`No mp4 sources available, switching to omega`);
        setSelectedSource('omega');
        setEmbedUrl(sortedOmega[0].link);
        setEmbedType('omega');
      }
      // If no omega, try coflix
      else if (sortedCoflix.length > 0) {
        console.log(`No omega sources available, switching to coflix`);
        setSelectedSource('coflix');
        setEmbedUrl(getCoflixPreferredUrl(sortedCoflix[0]));
        setEmbedType('coflix');
      }
      // If no coflix, try frembed
      else if (frembedAvailable && id) {
        console.log(`No coflix sources available, switching to frembed`);
        handleSourceChange('frembed', String(id));
      }
      // Note: Ne pas forcer vostfr automatiquement - laisser l'utilisateur choisir depuis le menu
      else {
        console.log(`No viable sources found, user must choose manually`);
      }
    }
    // Handle mp4 source errors
    else if (selectedSource === 'mp4') {
      // Try the next mp4 source if available
      if (selectedMp4Source < mp4Sources.length - 1) {
        console.log(`Trying next mp4 source: ${selectedMp4Source + 1} of ${mp4Sources.length}`);
        const nextIndex = selectedMp4Source + 1;
        setSelectedMp4Source(nextIndex);
        setVideoSource(mp4Sources[nextIndex]?.url);
      }
      // If we've tried all mp4 sources and darkino is available, try darkino
      else if (darkinoSources.length > 0) {
        console.log(`All mp4 sources failed, switching to darkino source`);
        setSelectedSource('darkino');
        setSelectedDarkinoSource(0);
      }
      // If no darkino, try nexus sources
      else if (nexusHlsSources.length > 0) {
        console.log(`No darkino sources available, switching to nexus HLS source`);
        setSelectedSource('nexus_hls');
        setSelectedNexusHlsSource(0);
        setVideoSource(nexusHlsSources[0].url);
      }
      // If no nexus HLS, try nexus file sources
      else if (nexusFileSources.length > 0) {
        console.log(`No nexus HLS sources, switching to nexus file source`);
        setSelectedSource('nexus_file');
        setSelectedNexusFileSource(0);
        setVideoSource(nexusFileSources[0].url);
      }
      // If no nexus sources, try omega
      else if (sortedOmega.length > 0) {
        console.log(`No nexus sources available, switching to omega`);
        setSelectedSource('omega');
        setEmbedUrl(sortedOmega[0].link);
        setEmbedType('omega');
      }
      // If no omega, try coflix
      else if (sortedCoflix.length > 0) {
        console.log(`No omega sources available, switching to coflix`);
        setSelectedSource('coflix');
        setEmbedUrl(getCoflixPreferredUrl(sortedCoflix[0]));
        setEmbedType('coflix');
      }
      // If no coflix, try frembed
      else if (frembedAvailable && id) {
        console.log(`No coflix sources available, switching to frembed`);
        handleSourceChange('frembed', String(id));
      }
      // Note: Ne pas forcer vostfr automatiquement - laisser l'utilisateur choisir depuis le menu
      else {
        console.log(`No viable sources found, user must choose manually`);
      }
    }
    // Handle m3u8 source errors
    else if (selectedSource === 'm3u8') {
      // If m3u8 fails, try darkino if available
      if (darkinoSources.length > 0) {
        console.log(`m3u8 source failed, switching to darkino source`);
        setSelectedSource('darkino');
        setSelectedDarkinoSource(0);
      }
      // If no darkino, try mp4
      else if (mp4Sources.length > 0) {
        console.log(`No darkino sources available, switching to mp4 source`);
        setSelectedSource('mp4');
        setSelectedMp4Source(0);
        setVideoSource(mp4Sources[0].url);
      }
      // If no mp4 sources, try fstream
      else if (sortedFstream.length > 0) {
        console.log(`No mp4 sources available, switching to fstream`);
        setSelectedSource('fstream');
        setSelectedFstreamSource(0);
        setEmbedUrl(sortedFstream[0].url);
        setEmbedType('fstream');
      }
      // If no fstream sources, try omega
      else if (sortedOmega.length > 0) {
        console.log(`No mp4 sources available, switching to omega`);
        setSelectedSource('omega');
        setEmbedUrl(sortedOmega[0].link);
        setEmbedType('omega');
      }
      // If no omega, try coflix
      else if (sortedCoflix.length > 0) {
        console.log(`No omega sources available, switching to coflix`);
        setSelectedSource('coflix');
        setEmbedUrl(getCoflixPreferredUrl(sortedCoflix[0]));
        setEmbedType('coflix');
      }
      // If no coflix, try frembed
      else if (frembedAvailable && id) {
        console.log(`No coflix sources available, switching to frembed`);
        handleSourceChange('frembed', String(id));
      }
      // Note: Ne pas forcer vostfr automatiquement - laisser l'utilisateur choisir depuis le menu
      else {
        console.log(`No viable sources found, user must choose manually`);
      }
    }
    // Handle omega source errors
    else if (selectedSource === 'omega') {
      // If omega fails, try coflix
      if (coflixData && coflixData.player_links && coflixData.player_links.length > 0) {
        console.log(`Omega source failed, switching to coflix`);
        setSelectedSource('coflix');
        setEmbedUrl(getCoflixPreferredUrl(coflixData.player_links[0]));
        setEmbedType('coflix');
      }
      // If no coflix, try frembed
      else if (frembedAvailable && id) {
        console.log(`No coflix sources available, switching to frembed`);
        handleSourceChange('frembed', String(id));
      }
      // Note: Ne pas forcer vostfr automatiquement - laisser l'utilisateur choisir depuis le menu
      else {
        console.log(`No viable sources found, user must choose manually`);
      }
    }
    // Handle coflix source errors
    else if (selectedSource === 'coflix') {
      // If coflix fails, try frembed
      if (frembedAvailable && id) {
        console.log(`Coflix source failed, switching to frembed`);
        handleSourceChange('frembed', String(id));
      }
      // Note: Ne pas forcer vostfr automatiquement - laisser l'utilisateur choisir depuis le menu
      else {
        console.log(`No viable sources found, user must choose manually`);
      }
    }
    // Default fallback for other source types
    else if (frembedAvailable && id) {
      handleSourceChange('frembed', String(id));
    }
    // Note: Ne pas forcer vostfr automatiquement - laisser l'utilisateur choisir depuis le menu
  }, [selectedSource, selectedDarkinoSource, darkinoSources, mp4Sources, id, videoSource, selectedMp4Source, handleSourceChange, frembedAvailable, seasonNumber, episodeNumber, swiftfluxPlayback]);



  // Callback for HLSPlayer previous episode button
  const handlePreviousEpisodeNavCallback = useCallback(() => {
    let targetSeason = seasonNumber;
    let targetEpisode = episodeNumber;

    if (episodeNumber > 1) {
      targetEpisode = episodeNumber - 1;
    } else if (seasonNumber > 1) {
      targetSeason = seasonNumber - 1;
      // Trouver le dernier épisode de la saison précédente
      const previousSeason = seasons.find(s => s.season_number === targetSeason);
      targetEpisode = previousSeason ? previousSeason.episode_count : 1; // Fallback à 1
    }

    // Naviguer seulement si la cible est différente
    if (targetSeason !== seasonNumber || targetEpisode !== episodeNumber) {
      handleNextEpisodeNav(targetSeason, targetEpisode); // Utilise la fonction de navigation existante
    }
  }, [seasonNumber, episodeNumber, seasons, handleNextEpisodeNav]);

  // Memoize object props for HLSPlayer
  const hlsTvShowProp = useMemo(() => ({
    name: showTitle,
    backdrop_path: backdropPath || undefined
  }), [showTitle, backdropPath]);

  const hlsNextEpisodeProp = useMemo(() => (
    // Pas encore sorti : le lecteur ne le propose pas et n'enchaîne pas.
    nextEpisodeData?.aired ? {
      seasonNumber: nextEpisodeData.season_number,
      episodeNumber: nextEpisodeData.episode_number,
      name: nextEpisodeData.name,
      overview: nextEpisodeData.overview,
      vote_average: nextEpisodeData.vote_average,
      // Sans ça, la proposition « À suivre » retombait sur le fond de la
      // série : la même vignette pour tous les épisodes.
      still_path: nextEpisodeData.still_path,
      air_date: nextEpisodeData.air_date
    } : null
  ), [nextEpisodeData]);

  // Function to load VO/VOSTFR player when user chooses to
  const handleLoadVostfr = useCallback(() => {
    setShowEmbedQuality(true); // Show sources menu only, keep "onlyVostfrAvailable" true for now
  }, [setShowEmbedQuality]);

  // Listener pour l'événement showSourcesMenu (déclenché par HLSPlayer en cas d'erreur 403)
  useEffect(() => {
    const handleShowSourcesMenu = () => {
      setShowEmbedQuality(true);
    };
    window.addEventListener('showSourcesMenu', handleShowSourcesMenu);
    return () => {
      window.removeEventListener('showSourcesMenu', handleShowSourcesMenu);
    };
  }, []);

  // Fix for React error #300 - Make sure omegaData is not rendered directly
  // useEffect(() => {
  //   if (omegaData && typeof omegaData === 'object' && !Array.isArray(omegaData)) {
  //     // Clean up omegaData to ensure it's correctly structured
  //     if (!omegaData.players || !Array.isArray(omegaData.players)) {
  //       setOmegaData({ players: [] });
  //     }
  //   }
  // }, [omegaData]);

  useEffect(() => {
    // On ne fait rien si VIP activé
    const hasStoredVip = readLocalStorage('is_vip') === 'true';
    if (import.meta.env.is_vip === 'true' || import.meta.env.is_vip === true || hasStoredVip) {
      console.log('?? VIP activé, popup désactivée');
      return;
    }
    // On ne fait rien si déjà passé le popup ou si popup déjà affiché
    if (adPopupTriggered || adPopupBypass) {
      console.log('?? Popup déjà déclenchée ou bypass activé:', { adPopupTriggered, adPopupBypass });
      return;
    }
    // Quand tous les chargements sont terminés
    if (!loadingDarkino && !loadingCoflix && !loadingOmega && !loadingCustom && !loadingSibnet && !loadingFrembed && !loadingFstream && !loadingWiflix && !loadingVox) {
      console.log('?? Vérification popup pour source:', selectedSource);

      // NOUVEAU: Déclencher le popup pour TOUS les lecteurs dès qu'une source est sélectionnée
      if (selectedSource && !adPopupTriggered) {
        console.log('?? Déclenchement popup pour source TV:', selectedSource);

        // Vérifier s'il n'y a que des sources VO/VOSTFR disponibles
        const hasVfSources = darkinoSources.length > 0 ||
          (mp4Sources.length > 0 && !mp4Sources.every(source =>
            source.language === 'VOSTFR' || source.language === 'VO'
          )) ||
          sibnetUrl ||
          adFreeM3u8Url ||
          (omegaData && extractOmegaPlayers(omegaData, seasonNumber, episodeNumber).length > 0) ||
          (coflixData?.player_links && coflixData.player_links.length > 0) ||
          (fstreamSources.length > 0 && fstreamSources.some(source =>
            source.category === 'VF' || source.category === 'VFQ'
          )) ||
          (wiflixSources.length > 0 && wiflixSources.some(source =>
            source.category === 'VF'
          )) ||
          (j1fSources.length > 0 && j1fSources.some(source =>
            source.category === 'VF'
          )) ||
          (swiftflowSources.length > 0 && swiftflowSources.some(source =>
            source.category === 'VF'
          )) ||
          (viperSources.length > 0 && viperSources.some(source =>
            source.language === 'VF'
          )) ||
          (voxSources.length > 0); // Assuming Vox is mostly VF/VOSTFR, consider generic check

        const isVoVostfrOnly = !hasVfSources;

        // Déclencher le popup avec le type de lecteur approprié
        let playerType = selectedSource;
        let additionalInfo: any = { isVoVostfrOnly };

        // Mapper les types de sources aux types de lecteurs pour le popup
        switch (selectedSource) {
          case 'nexus_hls':
          case 'nexus_file':
            playerType = 'nexus_' + selectedSource.split('_')[1];
            break;
          case 'darkino':
          case 'mp4':
          case 'm3u8':
            playerType = 'darkino';
            break;
          case 'omega':
            playerType = 'omega';
            const extractedPlayers = extractOmegaPlayers(omegaData, seasonNumber, episodeNumber);
            additionalInfo = {
              omegaData: {
                player_links: extractedPlayers.map((p: { player: string; link: string; is_hd?: boolean; label?: string; lang?: string }) => ({ player: p.player, link: p.link }))
              },
              isVoVostfrOnly
            };
            break;
          case 'coflix':
            playerType = 'multi';
            additionalInfo = { coflixData, isVoVostfrOnly };
            break;
          case 'fstream':
            playerType = 'fstream';
            break;
          case 'wiflix':
            playerType = 'wiflix';
            break;
          case 'j1f':
            playerType = 'j1f';
            break;
          case 'swiftflow':
            playerType = 'swiftflow';
            break;
          case 'swiftflux':
            playerType = 'swiftflux';
            break;
          case 'viper':
            playerType = 'viper';
            break;
          case 'vox':
            playerType = 'vox';
            break;
          case 'frembed':
            playerType = 'frembed';
            break;
          case 'custom':
            playerType = 'adfree'; // Type générique pour les liens custom
            break;
          default:
            // Pour les autres types (embed URLs, etc.)
            if (typeof selectedSource === 'string') {
              playerType = 'adfree'; // Type générique
            } else {
              playerType = 'adfree'; // Type par défaut
            }
            break;
        }

        console.log(`?? Popup déclenché pour ${playerType} (source TV: ${selectedSource})`);
        showPopupForPlayer(playerType, additionalInfo);
        setAdPopupTriggered(true);
        return;
      }
    }
  }, [loadingDarkino, loadingCoflix, loadingOmega, loadingCustom, loadingSibnet, loadingFrembed, loadingFstream, loadingWiflix, loadingVox, selectedSource, darkinoSources, mp4Sources, sibnetUrl, adFreeM3u8Url, omegaData, coflixData, fstreamSources, wiflixSources, voxSources, adPopupTriggered, adPopupBypass, showPopupForPlayer, seasonNumber, episodeNumber]);

  // Si on ferme le popup (croix), on bloque définitivement l'accès au lecteur (pas de bypass)
  useEffect(() => {
    // Si on ferme le popup (croix) ET qu'on n'a PAS cliqué sur la pub, on bloque l'accès au lecteur
    if (!showAdFreePopup && adPopupTriggered && !shouldLoadIframe && !hasClickedAd) {
      setAdPopupBypass(true); // On bloque l'accès au lecteur
    }
    // Si on ferme le popup (croix) ET qu'on a cliqué sur la pub, on laisse passer (pas de blocage)
  }, [showAdFreePopup, adPopupTriggered, shouldLoadIframe, hasClickedAd]);

  // All useEffect and hooks must be here, before any return

  useEffect(() => {
    const setVh = () => {
      document.documentElement.style.setProperty('--vh', `${window.innerHeight * 0.01}px`);
    };
    setVh();
    window.addEventListener('resize', setVh);
    return () => window.removeEventListener('resize', setVh);
  }, []);

  useEffect(() => {
    const body = document.body;
    if (!body) return;
    body.style.overflow = 'hidden';
    body.style.height = '100dvh';
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.height = '100dvh';
    return () => {
      body.style.overflow = '';
      body.style.height = '';
      document.documentElement.style.overflow = '';
      document.documentElement.style.height = '';
    };
  }, []);

  // Now, after all hooks, you can do conditional returns:
  // Normal/auto replace the whole view with the popup (dialog/auto over the gated
  // black screen). Click-anywhere falls through so the player loads behind the
  // transparent catcher, which is rendered as an overlay in the main return.
  if (showAdFreePopup && adPopupTriggered && !adPopupBypass && !loadingScreenOpen && getAdPopupMode() !== 'click-anywhere') {
    return (
      <div className="fixed inset-0 bg-black">
        {!shouldLoadIframe && !hasClickedAd && <AdWaitingScreen />}
        <AdFreePlayerAds onClose={handlePopupClose} onAccept={handlePopupAccept} adType={adType} onAdClick={() => setHasClickedAd(true)} />
      </div>
    );
  }
  if (adPopupBypass) {
    return (
      <div className="flex flex-col items-center justify-center h-full bg-black">
        <div className="text-white text-2xl font-bold mb-4">{t('watch.mustWatchAd')}</div>
        <div className="text-gray-400 text-lg">{t('watch.reloadToRetry')}</div>
      </div>
    );
  }
  // Si la popup doit être affichée mais n'est pas encore montrée, attendre.
  // Jamais tant que l'écran de chargement est là : ce retour le démonterait
  // avant qu'il ne signale son départ, et la popup (qui attend ce départ) ne
  // viendrait jamais — écran noir.
  if (adPopupTriggered && !shouldLoadIframe && !hasClickedAd && !loadingScreenOpen) {
    return <AdWaitingScreen />;
  }

  // Age restriction blocking screen
  if (isBlocked) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-gray-900 to-black flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <div className="w-20 h-20 bg-red-600/20 rounded-full flex items-center justify-center mx-auto mb-6">
            <svg className="w-10 h-10 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-white mb-3">{t('details.contentBlocked')}</h2>
          <p className="text-gray-400 mb-6">
            {getBlockedMessage(contentCert, currentProfile?.ageRestriction ?? 0, t)}
          </p>
          <button
            onClick={() => navigate(-1)}
            className="px-6 py-3 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors font-medium"
          >
            {t('details.goBack')}
          </button>
        </div>
      </div>
    );
  }

  const preMidSourceDetail = (() => {
    switch (selectedSource) {
      case 'darkino': {
        const source = darkinoSources[selectedDarkinoSource];
        return formatPremidSourceDetail(
          source?.label || source?.quality || (darkinoSources.length > 0 ? `Source ${selectedDarkinoSource + 1}` : undefined),
          source?.language,
        );
      }
      case 'nexus_hls': {
        const source = nexusHlsSources[selectedNexusHlsSource];
        return formatPremidSourceDetail(
          source?.label || (source ? `Source ${selectedNexusHlsSource + 1}` : undefined),
        );
      }
      case 'nexus_file': {
        const source = nexusFileSources[selectedNexusFileSource];
        return formatPremidSourceDetail(
          source?.label || (source ? `Source ${selectedNexusFileSource + 1}` : undefined),
        );
      }
      case 'mp4': {
        const source =
          mp4Sources.find(entry => entry.url === videoSource) ||
          mp4Sources[selectedMp4Source];
        return formatPremidSourceDetail(
          source?.label || (source ? `Source ${selectedMp4Source + 1}` : sibnetUrl ? 'Sibnet' : undefined),
          source?.language,
          source?.isVip ? 'VIP' : undefined,
        );
      }
      case 'm3u8':
        return sibnetUrl && videoSource === sibnetUrl ? 'Sibnet' : undefined;
      case 'fstream': {
        const source =
          sortedFstream.find(entry => entry.url === embedUrl) ||
          sortedFstream[selectedFstreamSource];
        return formatPremidSourceDetail(source?.label, source?.category);
      }
      case 'wiflix': {
        const source =
          sortedWiflix.find(entry => entry.url === embedUrl) ||
          sortedWiflix[selectedWiflixSource];
        return formatPremidSourceDetail(source?.label, source?.category);
      }
      case 'j1f': {
        const source =
          sortedJ1f.find(entry => entry.url === embedUrl) ||
          sortedJ1f[selectedJ1fSource];
        return formatPremidSourceDetail(source?.label, source?.category);
      }
      case 'swiftflow': {
        const source =
          sortedSwiftflow.find(entry => entry.url === embedUrl) ||
          sortedSwiftflow[selectedSwiftflowSource];
        return formatPremidSourceDetail(source?.label, source?.category);
      }
      case 'swiftflux':
        return formatPremidSourceDetail(
          swiftfluxPlayback?.label,
          swiftfluxPlayback?.quality ?? undefined,
          swiftfluxPlayback?.language,
        );
      case 'viper': {
        const source =
          viperSources.find(entry => entry.url === embedUrl) ||
          viperSources[selectedViperSource];
        return formatPremidSourceDetail(
          source?.label,
          source?.quality,
          source?.language,
        );
      }
      case 'vox': {
        const source =
          voxSources.find(entry => entry.link === embedUrl) ||
          voxSources[selectedVoxSource];
        return formatPremidSourceDetail(source?.name);
      }
      case 'bravo': {
        const source =
          purstreamSources.find(entry => entry.url === videoSource) ||
          purstreamSources[0];
        return formatPremidSourceDetail(source?.label);
      }
      default:
        return undefined;
    }
  })();

  return (
    <div style={{ overflow: 'hidden' }} className="w-full bg-black text-white overflow-hidden fixed inset-0">
      <div
        hidden
        data-premid-watch-context=""
        data-premid-title={showTitle || undefined}
        data-premid-media-type="tv"
        data-premid-season={seasonNumber}
        data-premid-episode={episodeNumber}
        data-premid-episode-title={
          episodeTitle || currentEpisodeInfo?.name || undefined
        }
        data-premid-source-label={embedType || selectedSource || undefined}
        data-premid-source-detail={preMidSourceDetail}
      />
      <WatchLoadingScreen
        loading={isLoading}
        backdropUrl={backdropPath ? `https://image.tmdb.org/t/p/w1280${backdropPath}` : null}
        logoUrl={logoUrl}
        title={showTitle}
        meta={t('watch.loadingScreen.episodeMeta', { season: seasonNumber, episode: episodeNumber })}
        subtitle={episodeTitle || null}
        genres={loadingDetails.genres}
        rating={loadingDetails.rating}
        statusText={vipRetryMessage || (loadingText !== t('watch.loadingSources') ? loadingText : null)}
        radar={radar}
        onBack={() => navigate(-1)}
        onVisibleChange={setLoadingScreenOpen}
        endsOn={showUnreleasedScreen || onlyVostfrAvailable ? 'notFound' : 'player'}
      />
      {isLoading ? (
        <div className="h-full bg-black" />
      ) : showUnreleasedScreen ? (
        <div className="h-full bg-black text-white">
          <WatchNotFoundScreen
            kind="episode"
            variant="notReleased"
            releaseDate={unreleasedAirDate}
            backdropUrl={backdropPath ? `https://image.tmdb.org/t/p/w1280${backdropPath}` : null}
            logoUrl={logoUrl}
            title={showTitle}
            meta={t('watch.loadingScreen.episodeMeta', { season: seasonNumber, episode: episodeNumber })}
            subtitle={episodeTitle || null}
            genres={loadingDetails.genres}
            rating={loadingDetails.rating}
            onBack={() => navigate(`/tv/${encodeId(id!)}`)}
            onChooseVo={() => setForceUnreleasedPlayer(true)}
          />
        </div>
      ) : onlyVostfrAvailable ? (
        <div className="h-full bg-black text-white">
          <WatchNotFoundScreen
            kind="episode"
            backdropUrl={backdropPath ? `https://image.tmdb.org/t/p/w1280${backdropPath}` : null}
            logoUrl={logoUrl}
            title={showTitle}
            meta={t('watch.loadingScreen.episodeMeta', { season: seasonNumber, episode: episodeNumber })}
            subtitle={episodeTitle || null}
            genres={loadingDetails.genres}
            rating={loadingDetails.rating}
            onBack={() => navigate(`/tv/${encodeId(id!)}`)}
            onChooseVo={handleLoadVostfr}
          />

          {/* Source Selection Menu */}
          <PlayerOverlayPortal>
          <AnimatePresence>
            {showEmbedQuality && (
              <motion.div
                key="embed-quality-menu"
                initial={{ opacity: 0, x: 300 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 300 }}
                transition={{ duration: 0.3, ease: 'easeOut' }}
                className="fixed inset-0 z-[10001] bg-black/60 flex justify-end pointer-events-auto"
              >
                <div className="bg-black border-l border-gray-800 shadow-2xl w-full max-w-md h-full overflow-y-auto z-[10002]">
                  <div className="flex justify-between items-center p-4 border-b border-gray-700/60 sticky top-0 bg-black z-10" data-source-panel-header>
                    <h3 className="text-white text-lg font-bold">{t('watch.changeSource')}</h3>
                    <button
                      onClick={() => setShowEmbedQuality(false)}
                      className="text-gray-400 hover:text-red-500 transition-colors text-2xl font-bold focus:outline-none"
                    >
                      ×
                    </button>
                  </div>
                  <div className="p-4">
                    <HLSPlayer
                      priorityCategory="moviesTv"
                      autoFallbackGuard={autoFallbackGuard}
                      kisskhSources={kisskhSources}
                      kisskhSubtitles={kisskhSubtitles}
                      loadingKisskh={loadingKisskh}
                      src={''}
                      className="hidden"
                      movieId={undefined}
                      tvShowId={id ?? undefined}
                      seasonNumber={seasonNumber}
                      episodeNumber={episodeNumber}
                      controls={false}
                      nexusHlsSources={nexusHlsSources}
                      nexusFileSources={nexusFileSources}
                      darkinoSources={darkinoSources}
                      mp4Sources={[
                        ...(sibnetUrl ? [{ url: sibnetUrl, label: "Sibnet (Anime)", language: "VOSTFR" }] : []),
                        ...mp4Sources
                      ]}
                      swiftfluxAvailable={swiftfluxEntries.length > 0}
                      swiftfluxUrl={swiftfluxPlayback?.url}
            frembedAvailable={frembedAvailable}
                      customSources={customSources}
                      omegaSources={sortedOmega}
                      coflixSources={sortedCoflix}
                      fstreamSources={sortedFstream}
                      wiflixSources={sortedWiflix}
                      j1fSources={sortedJ1f}
                      swiftflowSources={sortedSwiftflow}
                      purstreamSources={purstreamSources}
                      adFreeM3u8Url={adFreeM3u8Url}
                      autoPlay={false}
                      onlyQualityMenu={true}
                      embedType={selectedSource === 'frembed' ? 'frembed' : (embedType || undefined)}
                      embedUrl={selectedSource === 'frembed' ? `${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}` : (embedUrl ?? undefined)}
                    />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </PlayerOverlayPortal>
        </div>
      ) : embedUrl ? ( // Render Embed Iframe
        <div className="w-full h-full flex flex-col items-center justify-center relative">
          {/* Back to Info Button */}
          <button
            onClick={() => navigate(`/tv/${encodeId(id!)}`)}
            className="absolute top-4 left-4 z-50 flex items-center gap-2 px-3 py-2 rounded-lg bg-black/70 hover:bg-black/90 text-white shadow-lg transition-all duration-200"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            {t('watch.back')}
          </button>

          {/* Next Episode Button (for embed view in the other embed section) */}
          {nextEpisodeData && (
            <div className="absolute top-4 right-4 z-50 flex items-center gap-2">
              {/* Previous Episode Button - hide if at first episode of first season */}
              {!(seasonNumber === 1 && episodeNumber === 1) && (() => {
                // Utiliser `seasonNumber` direct (et pas `|| 1`) : pour S0E2 par exemple,
                // l'épisode précédent est S0E1, pas S1:01 — `0 || 1 = 1` cassait le label.
                const prevLabel = episodeNumber > 1
                  ? `S${seasonNumber}:${String(episodeNumber - 1).padStart(2, '0')}`
                  : seasonNumber > 0
                    ? `S${seasonNumber - 1}:01`
                    : `S1:01`;
                return (
                  <button
                    onClick={() => {
                      let targetSeason = seasonNumber;
                      let targetEpisode = episodeNumber;

                      if (episodeNumber > 1) {
                        targetEpisode = episodeNumber - 1;
                      } else if (seasonNumber > 1) {
                        targetSeason = seasonNumber - 1;
                        // Trouver le dernier épisode de la saison précédente
                        const previousSeason = seasons.find(s => s.season_number === targetSeason);
                        targetEpisode = previousSeason ? previousSeason.episode_count : 1; // Fallback à 1
                      }

                      // Naviguer seulement si la cible est différente
                      if (targetSeason !== seasonNumber || targetEpisode !== episodeNumber) {
                        handleNextEpisodeNav(targetSeason, targetEpisode);
                      }
                    }}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-black/70 hover:bg-black/90 text-white shadow-lg transition-all duration-200"
                    title={prevLabel}
                    aria-label={prevLabel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
                    </svg>
                    <span>{prevLabel}</span>
                  </button>
                );
              })()}

              {/* Episodes Button — icône seule, label exposé via title/aria-label */}
              <button
                onClick={() => setShowEpisodesMenu(!showEpisodesMenu)}
                className="flex items-center justify-center px-3 py-2 rounded-lg bg-black/70 hover:bg-black/90 text-white shadow-lg transition-all duration-200"
                title={t('watch.episodes')}
                aria-label={t('watch.episodes')}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h7" />
                </svg>
              </button>

              {/* Only show Next button if nextEpisodeData exists */}
              {nextEpisodeData && (() => {
                const nextLabel = `S${nextEpisodeData.season_number}:${String(nextEpisodeData.episode_number).padStart(2, '0')}`;
                return (
                  <button
                    onClick={() => handleNextEpisodeNav(nextEpisodeData.season_number, nextEpisodeData.episode_number)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-black/70 hover:bg-black/90 text-white shadow-lg transition-all duration-200"
                    title={nextLabel}
                    aria-label={nextLabel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" />
                    </svg>
                    <span>{nextLabel}</span>
                  </button>
                );
              })()}
            </div>
          )}

          {/* Episodes Menu */}
          <AnimatePresence>
            {showEpisodesMenu && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.2 }}
                className="fixed top-16 right-4 md:right-4 left-4 md:left-auto z-[11000] bg-black border border-gray-800 rounded-lg shadow-2xl md:w-96 w-auto max-h-[80vh] overflow-hidden flex flex-col"
              >
                <div className="p-4 border-b border-gray-800 flex justify-between items-center">
                  <h3 className="text-lg font-semibold text-white">{showTitle}</h3>
                  <button
                    onClick={() => setShowEpisodesMenu(false)}
                    className="text-gray-400 hover:text-white"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>

                {/* Saison actuelle (Menu déroulant personnalisé) */}
                <div className="p-4 border-b border-gray-800/50">
                  <h4 className="text-sm text-gray-400 mb-2">{t('watch.seasonLabel')}</h4>
                  <div className="relative w-full">
                    <button
                      onClick={() => setShowSeasonDropdown(!showSeasonDropdown)}
                      className="w-full flex items-center justify-between bg-gray-800/50 hover:bg-gray-700/50 rounded-lg p-3 text-white transition-colors duration-200"
                    >
                      <span className="font-medium">{t('watch.seasonN', { n: selectedSeasonNumber })}</span>
                      <motion.div
                        animate={{ rotate: showSeasonDropdown ? 180 : 0 }}
                        transition={{ duration: 0.2 }}
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
                        </svg>
                      </motion.div>
                    </button>

                    {/* Dropdown des saisons animé */}
                    <AnimatePresence>
                      {showSeasonDropdown && (
                        <motion.div
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          transition={{ duration: 0.2, ease: "easeInOut" }}
                          className="absolute top-full left-0 right-0 mt-1 bg-gray-900/95 border border-gray-700 rounded-lg shadow-xl max-h-60 overflow-y-auto z-20 custom-scrollbar"
                        >
                          {seasons.map((season) => (
                            <button
                              key={season.id}
                              onClick={() => {
                                setSelectedSeasonNumber(season.season_number);
                                setShowSeasonDropdown(false);
                              }}
                              className={`w-full text-left px-4 py-3 text-sm transition-colors duration-150 ${selectedSeasonNumber === season.season_number
                                ? 'bg-red-800/50 text-red-100 font-semibold'
                                : 'text-gray-200 hover:bg-gray-700/50'
                                }`}
                            >
                              {t('watch.seasonN', { n: season.season_number })}
                              <span className="text-xs text-gray-400 ml-1">({t('watch.episodesCount', { count: season.episode_count })})</span>
                            </button>
                          ))}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Episode actuel */}
                {currentEpisodeInfo && (
                  <div className="p-4 border-b border-gray-800/50 flex gap-3">
                    {currentEpisodeInfo.still_path && (
                      shouldHide('episodeImages', isSeen(seasonNumber, episodeNumber)) ? (
                        <div className="w-24 h-auto rounded object-cover bg-gray-800 flex items-center justify-center min-h-[60px]">
                          <span className="text-xs text-gray-400">{t('watch.hiddenImage')}</span>
                        </div>
                      ) : (
                        <img
                          src={`https://image.tmdb.org/t/p/w300${currentEpisodeInfo.still_path}`}
                          alt={currentEpisodeInfo.name}
                          className="w-24 h-auto rounded object-cover"
                        />
                      )
                    )}
                    <div className="flex-1">
                      <div className="text-xs text-gray-400 mb-1">
                        S{seasonNumber} E{episodeNumber} — {t('watch.watching')}
                      </div>
                      <h4 className="text-white font-medium mb-1">
                        {shouldHide('episodeNames', isSeen(seasonNumber, episodeNumber))
                          ? getMaskedContent(currentEpisodeInfo.name, 'episodeNames', undefined, episodeNumber)
                          : `${episodeNumber}. ${currentEpisodeInfo.name}`}
                      </h4>
                      <p className="text-xs text-gray-300 line-clamp-3">
                        {shouldHide('episodeOverviews', isSeen(seasonNumber, episodeNumber))
                          ? getMaskedContent(currentEpisodeInfo.overview || t('watch.noDescriptionAvailable'), 'episodeOverviews', undefined, episodeNumber)
                          : (currentEpisodeInfo.overview || t('watch.noDescriptionAvailable'))}
                      </p>
                    </div>
                  </div>
                )}

                {/* Liste des épisodes */}
                <div className="flex-1 overflow-y-auto p-1">
                  <div className="grid gap-2 p-2">
                    {episodes.map((episode) => (
                      <button
                        key={episode.id}
                        onClick={() => {
                          handleNextEpisodeNav(selectedSeasonNumber, episode.episode_number);
                          setShowEpisodesMenu(false);
                        }}
                        className={`flex items-start gap-3 p-2 rounded-lg transition-colors ${episodeNumber === episode.episode_number && seasonNumber === selectedSeasonNumber
                          ? 'bg-red-900/30 border border-red-800/50'
                          : 'hover:bg-gray-800/50'
                          }`}
                      >
                        {episode.still_path ? (
                          shouldHide('episodeImages', isSeen(selectedSeasonNumber, episode.episode_number)) ? (
                            <div className="w-20 h-12 bg-gray-800 rounded flex items-center justify-center">
                              <span className="text-xs text-gray-400">{t('watch.hiddenImage')}</span>
                            </div>
                          ) : (
                            <img
                              src={`https://image.tmdb.org/t/p/w300${episode.still_path}`}
                              alt={episode.name}
                              className="w-20 h-12 object-cover rounded"
                            />
                          )
                        ) : (
                          <div className="w-20 h-12 bg-gray-800 rounded flex items-center justify-center">
                            <span className="text-sm text-gray-400">{t('watch.noImage')}</span>
                          </div>
                        )}
                        <div className="flex-1 text-left">
                          <div className="text-xs text-gray-400">{t('watch.episodeN', { n: episode.episode_number })}</div>
                          <h5 className="text-sm text-white font-medium line-clamp-1">
                            {shouldHide('episodeNames', isSeen(selectedSeasonNumber, episode.episode_number))
                              ? getMaskedContent(episode.name, 'episodeNames', undefined, episode.episode_number)
                              : `${episode.episode_number}. ${episode.name}`}
                          </h5>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* The Embed Iframe */}
          <iframe
            key={`iframe-${embedType || ''}-${embedUrl || ''}`}
            src={safeEmbedUrl(embedUrl)}
            className="w-full h-full border-0"
            allowFullScreen
            referrerPolicy={(embedUrl || '').toLowerCase().includes('ezplayer') ? 'no-referrer' : 'strict-origin-when-cross-origin'}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            sandbox={(() => {
              const urlLower = embedUrl ? embedUrl.toLowerCase() : '';

              // Jamais de sandbox pour Mixdrop, Doodstream, ou les lecteurs multi (emmmmbed.com, lecteur6.com)
              if (urlLower.includes("mixdrop") || urlLower.includes("dood") || urlLower.includes("emmmmbed") || urlLower.includes("lecteur6")) {
                return undefined;
              }

              // Jamais de sandbox pour supervideo ou dropload
              if (urlLower.includes("supervideo") || urlLower.includes("dropload")) {
                return undefined;
              }

              // Jamais de sandbox pour les liens Firebase Upload
              if (urlLower.includes('uqload') || urlLower.includes('luluvdoo')) {
                return undefined;
              }

              // Pour omega : jamais de sandbox si mixdrop ou dood (déjà vérifié ci-dessus)
              if (embedType === 'omega') {
                if (urlLower.includes('mixdrop') || urlLower.includes('dood')) {
                  return undefined;
                }
                return "allow-scripts allow-same-origin allow-presentation";
              }
              // Pour coflix : jamais de sandbox pour les lecteurs multi
              if (embedType === 'coflix') {
                return undefined;
              }
              return undefined;
            })()}
          ></iframe>

          {/* Source Selection Menu */}
          <PlayerOverlayPortal>
          <AnimatePresence>
            {showEmbedQuality && (
              <motion.div
                key="embed-quality-menu"
                initial={{ opacity: 0, x: 300 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 300 }}
                transition={{ duration: 0.3, ease: 'easeOut' }}
                className="fixed inset-0 z-[10001] bg-black/60 flex justify-end pointer-events-auto"
              >
                <div className="bg-black border-l border-gray-800 shadow-2xl w-full max-w-md h-full overflow-y-auto z-[10002]">
                  <div className="flex justify-between items-center p-4 border-b border-gray-700/60 sticky top-0 bg-black z-10" data-source-panel-header>
                    <h3 className="text-white text-lg font-bold">{t('watch.changeSource')}</h3>
                    <button
                      onClick={() => setShowEmbedQuality(false)}
                      className="text-gray-400 hover:text-red-500 transition-colors text-2xl font-bold focus:outline-none"
                    >
                      ×
                    </button>
                  </div>
                  <div className="p-4">
                    <HLSPlayer
                      priorityCategory="moviesTv"
                      autoFallbackGuard={autoFallbackGuard}
                      kisskhSources={kisskhSources}
                      kisskhSubtitles={kisskhSubtitles}
                      loadingKisskh={loadingKisskh}
                      src={''}
                      className="hidden"
                      movieId={undefined}
                      tvShowId={id ?? undefined}
                      seasonNumber={seasonNumber}
                      episodeNumber={episodeNumber}
                      controls={false}
                      nexusHlsSources={nexusHlsSources}
                      nexusFileSources={nexusFileSources}
                      darkinoSources={darkinoSources}
                      mp4Sources={[
                        ...(sibnetUrl ? [{ url: sibnetUrl, label: "Sibnet (Anime)", language: "VOSTFR" }] : []),
                        ...mp4Sources
                      ]}
                      swiftfluxAvailable={swiftfluxEntries.length > 0}
                      swiftfluxUrl={swiftfluxPlayback?.url}
            frembedAvailable={frembedAvailable}
                      customSources={customSources}
                      omegaSources={sortedOmega}
                      coflixSources={sortedCoflix}
                      fstreamSources={sortedFstream}
                      wiflixSources={sortedWiflix}
                      j1fSources={sortedJ1f}
                      swiftflowSources={sortedSwiftflow}
                      viperSources={sortedViper}

                      voxSources={voxSources}
                      purstreamSources={purstreamSources}
                      adFreeM3u8Url={adFreeM3u8Url}
                      autoPlay={false}
                      onlyQualityMenu={true}
                      embedType={selectedSource === 'frembed' ? 'frembed' : (embedType || undefined)}
                      embedUrl={selectedSource === 'frembed' ? `${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}` : (embedUrl ?? undefined)}
                    />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </PlayerOverlayPortal>
        </div>
      // SwiftFlux non encore résolue passe aussi par ici, avec une source vide :
      // c'est le lecteur qu'on doit voir derrière le voile de la porte, avec son
      // menu des sources — pas un écran noir — donc la refermer laisse de quoi
      // choisir autre chose.
      ) : ((hlsSrc && hlsSrc.trim() !== '') || selectedSource === 'swiftflux') && (!adPopupTriggered || shouldLoadIframe || hasClickedAd) ? (
        <div className="w-full h-full flex items-center justify-center">
          <HLSPlayer
            priorityCategory="moviesTv"
            autoFallbackGuard={autoFallbackGuard}
            kisskhSources={kisskhSources}
            kisskhSubtitles={kisskhSubtitles}
            loadingKisskh={loadingKisskh}
            key={`${selectedSource}-${selectedMp4Source}-${hlsSrc}-${videoSource}`} // Updated key to include videoSource
            // Le lecteur remplit déjà la fenêtre ici : le plein écran est porté
            // par le conteneur racine de l'app, pour survivre au remontage du
            // lecteur (changement d'épisode ou de source).
            fullscreenTarget="page"
            src={hlsSrc}
            // Le CDN SwiftFlux répond une 302 vers un autre domaine : en mode
            // CORS le navigateur refuse de la suivre. Les autres sources gardent
            // `crossOrigin`, dont dépendent le booster de volume et l'égaliseur.
            disableCrossOrigin={selectedSource === 'swiftflux'}
            poster={playerPoster}
            backdrop={backdropPath ? `https://image.tmdb.org/t/p/w1280${backdropPath}` : undefined}
            className="w-full h-full"
            autoPlay={true}
            // Basic onError handler for HLS - could try next MP4/Darkino if needed
            onError={handleHlsError}
            // Map properties for the nextEpisode prop
            nextEpisode={hlsNextEpisodeProp}
            onNextEpisode={handleNextEpisodeNav}
            onPreviousEpisode={handlePreviousEpisodeNavCallback}
            tvShowId={id ?? undefined}
            seasonNumber={seasonNumber}
            episodeNumber={episodeNumber}
            controls={true}
            // Pass all available sources for the menu inside HLSPlayer
            nexusHlsSources={nexusHlsSources}
            nexusFileSources={nexusFileSources}
            darkinoSources={darkinoSources}
            mp4Sources={[
              ...(sibnetUrl ? [{ url: sibnetUrl, label: "Sibnet (Anime)", language: "VOSTFR" }] : []),
              ...mp4Sources
            ]}
            swiftfluxAvailable={swiftfluxEntries.length > 0}
            swiftfluxUrl={swiftfluxPlayback?.url}
            frembedAvailable={frembedAvailable}
            customSources={customSources}
            omegaSources={sortedOmega}
            coflixSources={sortedCoflix}
            fstreamSources={sortedFstream}
            wiflixSources={sortedWiflix}
                      j1fSources={sortedJ1f}
                      swiftflowSources={sortedSwiftflow}
            viperSources={sortedViper}

            voxSources={voxSources}
            purstreamSources={purstreamSources}
            adFreeM3u8Url={adFreeM3u8Url}
            // Pass TV show context for UI/progress saving
            tvShow={hlsTvShowProp}
            initialTime={watchProgress} // Add initialTime prop
            // Pass episodes data for internal episodes menu
            episodes={episodes}
            seasons={seasons}
            showTitle={showTitle}
            currentEpisodeInfo={currentEpisodeInfo}
            onEpisodeSelect={handleNextEpisodeNav}
          />



          {/* Source Selection Menu */}
          <PlayerOverlayPortal>
          <AnimatePresence>
            {showEmbedQuality && (
              <motion.div
                key="embed-quality-menu"
                initial={{ opacity: 0, x: 300 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 300 }}
                transition={{ duration: 0.3, ease: 'easeOut' }}
                className="fixed inset-0 z-[10001] bg-black/60 flex justify-end pointer-events-auto"
              >
                <div className="bg-black border-l border-gray-800 shadow-2xl w-full max-w-md h-full overflow-y-auto z-[10002]">
                  <div className="flex justify-between items-center p-4 border-b border-gray-700/60 sticky top-0 bg-black z-10" data-source-panel-header>
                    <h3 className="text-white text-lg font-bold">{t('watch.changeSource')}</h3>
                    <button
                      onClick={() => setShowEmbedQuality(false)}
                      className="text-gray-400 hover:text-red-500 transition-colors text-2xl font-bold focus:outline-none"
                    >
                      ×
                    </button>
                  </div>
                  <div className="p-4">
                    <HLSPlayer
                      priorityCategory="moviesTv"
                      autoFallbackGuard={autoFallbackGuard}
                      kisskhSources={kisskhSources}
                      kisskhSubtitles={kisskhSubtitles}
                      loadingKisskh={loadingKisskh}
                      src={''}
                      className="hidden"
                      movieId={undefined}
                      tvShowId={id ?? undefined}
                      seasonNumber={seasonNumber}
                      episodeNumber={episodeNumber}
                      controls={false}
                      darkinoSources={darkinoSources}
                      mp4Sources={[
                        ...(sibnetUrl ? [{ url: sibnetUrl, label: "Sibnet (Anime)", language: "VOSTFR" }] : []),
                        ...mp4Sources
                      ]}
                      swiftfluxAvailable={swiftfluxEntries.length > 0}
                      swiftfluxUrl={swiftfluxPlayback?.url}
            frembedAvailable={frembedAvailable}
                      customSources={customSources}
                      omegaSources={sortedOmega}
                      coflixSources={sortedCoflix}
                      fstreamSources={sortedFstream}
                      wiflixSources={sortedWiflix}
                      j1fSources={sortedJ1f}
                      swiftflowSources={sortedSwiftflow}
                      viperSources={sortedViper}

                      voxSources={voxSources}
                      purstreamSources={purstreamSources}
                      adFreeM3u8Url={adFreeM3u8Url}
                      autoPlay={false}
                      onlyQualityMenu={true}
                      embedType={selectedSource === 'frembed' ? 'frembed' : (embedType || undefined)}
                      embedUrl={selectedSource === 'frembed' ? `${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}` : (embedUrl ?? undefined)}
                    />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </PlayerOverlayPortal>
        </div>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center relative bg-black">
          <HLSPlayer
                      priorityCategory="moviesTv"
                      autoFallbackGuard={autoFallbackGuard}
                      kisskhSources={kisskhSources}
                      kisskhSubtitles={kisskhSubtitles}
                      loadingKisskh={loadingKisskh}
                      src={''}
            className="hidden"
            movieId={undefined}
            tvShowId={id ?? undefined}
            seasonNumber={seasonNumber}
            episodeNumber={episodeNumber}
            controls={false}
            nexusHlsSources={nexusHlsSources}
            nexusFileSources={nexusFileSources}
            darkinoSources={darkinoSources}
            mp4Sources={[
              ...(sibnetUrl ? [{ url: sibnetUrl, label: "Sibnet (Anime)", language: "VOSTFR" }] : []),
              ...mp4Sources
            ]}
            swiftfluxAvailable={swiftfluxEntries.length > 0}
            swiftfluxUrl={swiftfluxPlayback?.url}
            frembedAvailable={frembedAvailable}
            customSources={customSources}
            omegaSources={sortedOmega}
            coflixSources={sortedCoflix}
            fstreamSources={sortedFstream}
            wiflixSources={sortedWiflix}
                      j1fSources={sortedJ1f}
                      swiftflowSources={sortedSwiftflow}
            viperSources={sortedViper}

            purstreamSources={purstreamSources}
            adFreeM3u8Url={adFreeM3u8Url}
            autoPlay={false}
            onlyQualityMenu={true}
            embedType={selectedSource === 'frembed' ? 'frembed' : (embedType || undefined)}
            embedUrl={selectedSource === 'frembed' ? `${getFrembedBase()}/api/serie.php?id=${id}&sa=${seasonNumber}&epi=${episodeNumber}` : (embedUrl ?? undefined)}
          />
        </div>
      )}

      {/* Ni pendant le chargement (il passerait par-dessus), ni sur l'écran
          « rien trouvé », qui a ses propres boutons. */}
      {showSourceButton && !loadingScreenOpen && !isLoading && !onlyVostfrAvailable && !showUnreleasedScreen && (
        <div className="absolute top-16 right-4 z-[9000] flex items-center gap-2">
          {/* Bouton Ouvrir dans une nouvelle page */}
          <button
            onClick={() => {
              const targetUrl = embedType === 'vostfr'
                ? `https://vidlink.pro/tv/${id}/${seasonNumber}/${episodeNumber}`
                : embedUrl || '';
              openInNewTab(targetUrl);
            }}
            className="flex items-center gap-1 sm:gap-2 px-3 py-2 rounded-lg bg-gray-800/90 border border-gray-600 hover:bg-gray-700/90 text-white font-medium text-sm transition-all duration-200"
            title={t('watch.openInNewPage')}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          </button>

          {/* Bouton Changer de source */}
          <button
            onClick={() => setShowEmbedQuality(true)}
            className="flex items-center gap-1 sm:gap-2 px-3 py-2 rounded-lg bg-black/70 hover:bg-black/90 text-white shadow-lg transition-all duration-200"
          >
            <svg className="w-4 h-4 text-red-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" /></svg>
            <span className="hidden sm:inline">{t('watch.sources')}</span>
          </button>
        </div>
      )}

      {/* Click-anywhere: transparent catcher overlaid on the preloaded player.
          Normal/auto already returned the popup above, so this renders only for
          click-anywhere. */}
      {showAdFreePopup && adPopupTriggered && !adPopupBypass && !loadingScreenOpen && (
        <AdFreePlayerAds onClose={handlePopupClose} onAccept={handlePopupAccept} adType={adType} onAdClick={() => setHasClickedAd(true)} />
      )}

      {/* Porte SwiftFlux — posée par-dessus le lecteur en cours, jamais à sa
          place : la refermer rend la main à ce qui jouait déjà.

          Elle attend que NOTRE popup pub soit passée. Deux fenêtres empilées
          demanderaient deux publicités à la fois, et celle du partenaire
          masquerait la nôtre — l'utilisateur cliquerait la seconde sans avoir
          vu la première, qui est celle qui finance le site. */}
      {swiftfluxGateOpen && !showAdFreePopup && !adPopupBypass
        && (!adPopupTriggered || shouldLoadIframe || hasClickedAd) && (
        <SwiftfluxGate
          request={{ kind: 'tv', tmdbId: id || '', season: seasonNumber, episode: episodeNumber, index: 0 }}
          onResolved={(playback) => {
            setSwiftfluxPlayback(playback);
            setEmbedUrl(null);
            setEmbedType(null);
            setVideoSource('');
            currentSourceRef.current = 'swiftflux';
            setSelectedSource('swiftflux');
            setSwiftfluxGateOpen(false);
          }}
          onClose={() => setSwiftfluxGateOpen(false)}
        />
      )}
    </div>
  );
};

export default WatchTv;
