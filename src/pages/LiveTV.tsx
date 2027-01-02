import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, memo } from 'react';
import { favoritesFirstRecent, genresByCount, LIVE_TV_FAVORITES_TAB, LIVE_TV_LAST_CATALOG_KEY, startCatalog, withoutFavorites } from '@/utils/liveTvPrefs';
import ReactCountryFlag from 'react-country-flag';
import { motion, AnimatePresence } from 'framer-motion';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Tv, Radio, Search, Crown, Puzzle, Lock, Globe, Wifi, WifiOff, Star, Smartphone } from 'lucide-react';
import { EmptyState } from '../components/profile/ui';
import { toast } from 'sonner';


import { useSearchParams } from 'react-router-dom';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { formatDuration } from '@/utils/duration';
import { isExtensionAvailable, fetchFromExtension } from '../utils/extensionProxy';
import { isLiveTvSourceEnabled, subscribeToPrefsChanges, type LiveTvSourceKey } from '../utils/extractionPrefs';
import LiveTVPlayer from '../components/LiveTVPlayer';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Skeleton } from '../components/ui/Skeleton';
import { useWrappedTracker } from '../hooks/useWrappedTracker';
import AdFreePlayerAds from '../components/AdFreePlayerAds';
import { hasAdToOpen } from '../services/monetizationConfig';
import { isUserVip } from '../utils/authUtils';
import { cn } from '../lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip';
import { groupVavooChannels, logosFirst, searchChannels, type VavooChannelVariant } from '../utils/vavooChannelGroups';

interface Catalog {
  type: string;
  id: string;
  name: string;
  _emoji?: string;
  extra?: Array<{
    name: string;
    isRequired: boolean;
    options: string[];
  }>;
}

interface Channel {
  id: string;
  type: string;
  name: string;
  poster: string;
  genres?: string[];
  /** Genre d’une chaîne Vavoo : « Sports », « News »… */
  description?: string;
  // Match-specific fields
  _timestamp?: number;
  _timeText?: string;
  _competition?: string;
  _isLive?: boolean;
  _status?: 'live' | 'upcoming';
  _countryCode?: string;
  _sport?: string;
  _sportKey?: string;
  _score?: string;
  _emoji?: string;
  _serverCount?: number;
  _homeTeam?: string;
  _awayTeam?: string;
  _homeLogo?: string;
  _awayLogo?: string;
  _leagueLogo?: string;
  _country?: string;
  _countryLogo?: string;
  _pageUrl?: string;
  _servers?: Array<{
    id: number;
    name: string;
    siteType?: number;
    sportType?: number;
  }>;
  _vavooVariants?: VavooChannelVariant[];
}

interface LiveTVFavorite {
  key: string;
  source: string;
  id: string;
  name: string;
  poster?: string | null;
  addedAt: string;
  kind: 'channel';
  catalogId?: string;
}

/** Rencontres d'une page laissée ouverte : « En direct » et le score suivent l'heure, avec le même délai que sur les télés. */
const EVENTS_REFRESH_MS = 60_000;

const LIVE_TV_FAVORITES_STORAGE_KEY = 'live_tv_favorite_channels';

const buildLiveTvFavoriteKey = (source: string, id: string | number): string => `${source}:${String(id)}`;

const isTimedEventChannel = ({ id }: { id: string }) => id.startsWith('match_') || id.startsWith('streamed_');

const channelServerIds = (channel: Channel): string[] => channel._vavooVariants?.map((variant) => variant.id) || [channel.id];

// Les anciens favoris de la source IPTV Web (retirée) sont ignorés à la lecture.
const readLiveTvFavorites = (): LiveTVFavorite[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(LIVE_TV_FAVORITES_STORAGE_KEY) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((favorite) => favorite && favorite.kind !== 'iptv' && favorite.source !== 'iptv')
      : [];
  } catch {
    return [];
  }
};

// Catégorie emojis pour les afficher dans les tabs
const categoryEmojis: { [key: string]: string } = {
  // Sports FCTV — doit rester aligné sur FCTV_SPORTS (API/Mainapi/liveTvRoutes.js)
  'matches_all': '🏅',
  'matches_football': '⚽',
  'matches_basketball': '🏀',
  'matches_tennis': '🎾',
  'matches_baseball': '⚾',
  'matches_cricket': '🏏',
  'matches_motorsport': '🏎️',
  'matches_rugby': '🏉',
  'matches_american_football': '🏈',
  'matches_aussie_rules': '🏉',
  'matches_hockey': '🏒',
  'matches_badminton': '🏸',
  'matches_volleyball': '🏐',
  'matches_fighting': '🥊',
  'matches_cycling': '🚴',
  'matches_handball': '🤾',
  'matches_others': '🏟️',

  // Linkzy (FREE source)
  'linkzy_generaliste': '📺',
  'linkzy_sport': '⚽',
  'linkzy_cinema': '🎬',

};

// Vavoo country groups → ISO 3166-1 alpha-2 code for <ReactCountryFlag> (unicode
// flag emojis don't render on Windows, so we draw SVG flags instead). Groups with
// no single country (All, Balkans) fall back to a Globe icon in getCatalogIcon.
const vavooGroupCountry: { [key: string]: string } = {
  'vavoo_france': 'FR',
  'vavoo_france-sport': 'FR',
  'vavoo_united-kingdom': 'GB',
  'vavoo_germany': 'DE',
  'vavoo_italy': 'IT',
  'vavoo_spain': 'ES',
  'vavoo_portugal': 'PT',
  'vavoo_netherlands': 'NL',
  'vavoo_poland': 'PL',
  'vavoo_romania': 'RO',
  'vavoo_bulgaria': 'BG',
  'vavoo_croatia': 'HR',
  'vavoo_albania': 'AL',
  'vavoo_turkey': 'TR',
  'vavoo_arabia': 'SA',
  'vavoo_russia': 'RU',
};

// Source display names for dropdown
const sourceDisplayNames: { [key: string]: string } = {
  'northlive': 'Northlive',
  'vavoo': 'Vavoo',
  'fctv': 'FCTV33',
  'streamed': 'Streamed',
};

// Get source key from catalog ID
const getSourceKey = (catalogId: string): string => {
  if (catalogId === LIVE_TV_FAVORITES_TAB) return LIVE_TV_FAVORITES_TAB;
  if (catalogId.startsWith('northlive_')) return 'northlive';
  if (catalogId.startsWith('vavoo_')) return 'vavoo';
  if (catalogId.startsWith('matches_')) return 'fctv';
  if (catalogId.startsWith('streamed_')) return 'streamed';
  return 'other';
};

/** Source d'une chaîne, d'après son identifiant : l'onglet « Favoris » mêle les sources. */
const channelSource = (channel: { id: string }): string =>
  channel.id.startsWith('match_') ? 'fctv' : getSourceKey(channel.id);

const channelFavoriteKeys = (channel: Channel): string[] =>
  channelServerIds(channel).map((id) => buildLiveTvFavoriteKey(channelSource(channel), id));

// Format time remaining for upcoming matches with HH:MM:SS format
//
// `isPast` — l'heure annoncée est dépassée. On ne dit pas « en cours » pour
// autant : c'est le statut renvoyé par l'amont qui fait foi, et une entrée
// comme « DAZN Transfer by Fabrizio Romano » garde une heure passée tout en
// étant annoncée « à venir ». L'appelant décide quoi afficher.
const formatTimeRemaining = (timestamp: number, t: (key: string, params?: Record<string, unknown>) => string): { text: string; isImminent: boolean; isPast: boolean } => {
  const now = Date.now();
  const diff = timestamp - now;

  if (diff <= 0) return { text: '', isImminent: false, isPast: true };

  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  
  // If less than 5 minutes, show HH:MM:SS format and mark as imminent (clickable)
  if (totalSeconds < 300) {
    return {
      text: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`,
      isImminent: true,
      isPast: false,
    };
  }

  // Otherwise show relative time
  if (days > 0) {
    return { text: hours > 0 ? t('liveTV.inDays', { days, hours }) : t('liveTV.inDaysOnly', { days }), isImminent: false, isPast: false };
  } else if (hours > 0) {
    return { text: t('liveTV.inHours', { time: formatDuration(hours * 60 + minutes, i18n.language) }), isImminent: false, isPast: false };
  } else if (minutes > 0) {
    return { text: t('liveTV.inMinutes', { minutes }), isImminent: false, isPast: false };
  } else {
    return { text: t('liveTV.imminent'), isImminent: true, isPast: false };
  }
};

interface FavoriteChannelButtonProps {
  active: boolean;
  activeLabel: string;
  inactiveLabel: string;
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

const FavoriteChannelButton: React.FC<FavoriteChannelButtonProps> = ({ active, activeLabel, inactiveLabel, onToggle }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <motion.button
        type="button"
        onClick={onToggle}
        whileTap={{ scale: 0.7 }}
        className={cn(
          'absolute top-2 right-2 z-20 p-2 rounded-full backdrop-blur-sm transition-all duration-200 md:opacity-0 md:group-hover:opacity-100',
          active
            ? 'bg-yellow-500/20 border border-yellow-400/30'
            : 'bg-black/40 hover:bg-black/60'
        )}
      >
        <motion.div
          key={active ? 'on' : 'off'}
          initial={{ scale: 0.3, rotate: -45 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 500, damping: 15 }}
        >
          <Star
            className={cn('w-4 h-4 transition-colors duration-150', active ? 'text-yellow-400' : 'text-white')}
            fill={active ? 'currentColor' : 'none'}
          />
        </motion.div>
      </motion.button>
    </TooltipTrigger>
    <TooltipContent>{active ? activeLabel : inactiveLabel}</TooltipContent>
  </Tooltip>
);

const LiveTVSectionDivider: React.FC<{ title: string; count: number }> = ({ title, count }) => (
  <div className="flex items-center gap-3 my-5">
    <div className="h-px flex-1 bg-white/10" />
    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.03]">
      <span className="text-[11px] font-semibold uppercase tracking-[0.24em] text-white/65">{title}</span>
      <span className="text-[11px] tabular-nums text-white/30">{count}</span>
    </div>
    <div className="h-px flex-1 bg-white/10" />
  </div>
);

// Tailwind-aligned breakpoints for the channel grid. Mirrors the className
// `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6`.
const CHANNEL_GRID_GAP_PX = 12;
const useResponsiveGridColumns = () => {
  const compute = () => {
    if (typeof window === 'undefined') return 2;
    const w = window.innerWidth;
    if (w >= 1280) return 6;
    if (w >= 1024) return 5;
    if (w >= 768) return 4;
    if (w >= 640) return 3;
    return 2;
  };
  const [columns, setColumns] = useState(compute);
  useEffect(() => {
    const handler = () => setColumns(compute());
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);
  return columns;
};

// Window-scrolled virtualizer for large channel grids. Renders only visible
// rows; without this, a category with thousands of channels creates tens of
// thousands of DOM nodes and crashes the tab. — perf
const VirtualizedChannelGrid = <T,>({
  items,
  columns,
  getKey,
  renderItem,
}: {
  items: T[];
  columns: number;
  getKey: (item: T, index: number) => React.Key;
  renderItem: (item: T, index: number) => React.ReactNode;
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);

  useLayoutEffect(() => {
    if (containerRef.current) {
      offsetRef.current = containerRef.current.getBoundingClientRect().top + window.scrollY;
    }
  });

  const rowCount = Math.ceil(items.length / Math.max(columns, 1));
  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => 220,
    overscan: 4,
    scrollMargin: offsetRef.current,
  });

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={containerRef}
      style={{ position: 'relative', height: `${virtualizer.getTotalSize()}px`, width: '100%' }}
    >
      {virtualItems.map((virtualRow) => {
        const startIdx = virtualRow.index * columns;
        const rowItems = items.slice(startIdx, startIdx + columns);
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualizer.measureElement}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualRow.start - virtualizer.options.scrollMargin}px)`,
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gap: `${CHANNEL_GRID_GAP_PX}px`,
              paddingBottom: `${CHANNEL_GRID_GAP_PX}px`,
            }}
          >
            {rowItems.map((item, colIdx) => (
              <React.Fragment key={getKey(item, startIdx + colIdx)}>
                {renderItem(item, startIdx + colIdx)}
              </React.Fragment>
            ))}
          </div>
        );
      })}
    </div>
  );
};

// Live-updating "time until kickoff" label, isolated from the parent LiveTV
// component so a 1s tick re-renders only this leaf instead of the whole
// channel grid (potentially hundreds of motion.div cards). Replaces a global
// `setInterval(() => setCountdownUpdate(n => n + 1), 1000)` + `void
// countdownUpdate;` trick that forced LiveTV to re-render every second. — perf
type TimeRemainingT = (key: string, params?: Record<string, unknown>) => string;
const TimeRemaining = memo(({ timestamp, t }: { timestamp: number; t: TimeRemainingT }) => {
  const [, force] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (cancelled) return;
      const diff = timestamp - Date.now();
      const seconds = Math.floor(diff / 1000);
      // 1s ticks are only useful while we display HH:MM:SS (within ~5min of
      // kickoff, see formatTimeRemaining). Otherwise the relative label
      // changes at minute resolution at best — use a 30s tick.
      const next = seconds < 300 ? 1000 : 30000;
      timer = setTimeout(() => {
        force((n) => n + 1);
        schedule();
      }, next);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [timestamp]);

  const result = formatTimeRemaining(timestamp, t);
  // Heure dépassée sans que l'amont ait basculé la rencontre en direct : il
  // n'y a plus de compte à rebours à montrer, et prétendre « en cours »
  // serait faux. L'appelant affiche l'horaire à la place.
  if (result.isPast) return null;
  return (
    <p className={cn('text-[10px] font-mono font-bold mt-1', result.isImminent ? 'text-emerald-400' : 'text-amber-400/70')}>
      {result.text}
    </p>
  );
});
TimeRemaining.displayName = 'TimeRemaining';

interface LiveTVPlaybackHandle {
  openPlayer: (channel: Channel) => void;
  openAd: (channel: Channel) => void;
}

// Le lecteur et le popup partagent un état isolé de la grille : ouvrir ou
// fermer une surcouche ne doit pas recalculer toutes les cartes derrière.
const LiveTVPlayback = React.forwardRef<LiveTVPlaybackHandle, {
  /** Chaînes à parcourir sans fermer le lecteur. */
  channels: Channel[];
  onPick: (channel: Channel) => void;
}>(
  ({ channels, onPick }, ref) => {
    const [pendingChannel, setPendingChannel] = useState<Channel | null>(null);
    const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
    const closingPlayerRef = useRef(false);
    // Vrai seulement si le lecteur a bien ajouté son entrée d'historique :
    // sans elle, un history.back() à la fermeture quitterait la page.
    const playerHistoryPushedRef = useRef(false);

    React.useImperativeHandle(ref, () => ({
      openPlayer: setSelectedChannel,
      openAd: setPendingChannel,
    }), []);

    useEffect(() => {
      if (!selectedChannel) return;
      closingPlayerRef.current = false;
      // Changer de chaîne lecteur ouvert relance l'effet : réutiliser l'entrée
      // déjà poussée au lieu d'en empiler une par chaîne.
      if (!playerHistoryPushedRef.current) {
        try {
          window.history.pushState({ ...window.history.state, playerOpen: true }, '');
          playerHistoryPushedRef.current = true;
        } catch (error) {
          // iOS refuse plus de 100 pushState en 10 s, tous scripts confondus :
          // les scripts publicitaires de la page en consomment beaucoup et
          // l'ouverture de la chaîne faisait tomber toute la page (GlitchTip
          // G4). Le lecteur s'ouvre quand même, sans entrée d'historique.
          console.warn('[LiveTV] history.pushState refusé :', String(error));
        }
      }
      const handlePopState = () => {
        playerHistoryPushedRef.current = false;
        closingPlayerRef.current = true;
        setSelectedChannel(null);
      };
      window.addEventListener('popstate', handlePopState);
      return () => window.removeEventListener('popstate', handlePopState);
    }, [selectedChannel]);

    const handleClosePlayer = useCallback(() => {
      if (closingPlayerRef.current) return;
      closingPlayerRef.current = true;
      // Démarrer la sortie dès le clic, sans attendre le popstate asynchrone.
      setSelectedChannel(null);
      if (playerHistoryPushedRef.current) {
        playerHistoryPushedRef.current = false;
        window.history.back();
      }
    }, []);

    useWrappedTracker({
      mode: 'viewing',
      viewingData: selectedChannel ? {
        contentType: 'live-tv',
        contentId: selectedChannel.id,
        contentTitle: selectedChannel.name,
      } : undefined,
      isActive: !!selectedChannel,
    });

    const handleAccept = useCallback(() => {
      if (!pendingChannel) return;
      // Deux chaînes par publicité, dont celle qui vient d'être choisie.
      sessionStorage.setItem('livetv_ad_credits', '1');
      setPendingChannel(null);
      setSelectedChannel(pendingChannel);
    }, [pendingChannel]);

    const handleClose = useCallback(() => setPendingChannel(null), []);

    return (
      <>
        {selectedChannel && (
          <div
            hidden
            data-premid-live-context=""
            data-premid-channel={selectedChannel.name || undefined}
            data-premid-channel-poster={selectedChannel.poster || undefined}
          />
        )}
        <AnimatePresence>
          {selectedChannel && (
            <LiveTVPlayer
              channelId={selectedChannel.id}
              channelName={selectedChannel.name}
              channelPoster={selectedChannel.poster}
              vavooVariants={selectedChannel._vavooVariants}
              channels={channels}
              onPick={onPick}
              onClose={handleClosePlayer}
            />
          )}
        </AnimatePresence>
        {pendingChannel && (
          <AdFreePlayerAds onClose={handleClose} onAccept={handleAccept} variant="livetv" />
        )}
      </>
    );
  }
);
LiveTVPlayback.displayName = 'LiveTVPlayback';

interface LiveTVLaunchTarget {
  source: string;
  targetId: string;
  kind: 'channel';
  name?: string;
  poster?: string | null;
  catalogId?: string;
}

// Seul ce petit composant écoute le routeur. Le popstate qui ferme un lecteur
// ne doit pas invalider la page catalogue quand son URL n'a pas changé.
const LiveTVLaunchRequest = ({ onLaunch }: { onLaunch: (target: LiveTVLaunchTarget) => void }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const source = searchParams.get('source')?.trim();
    const targetId = searchParams.get('targetId')?.trim();
    const kind = searchParams.get('kind');
    if (!source || !targetId || kind !== 'channel') return;

    const storedFavorite = readLiveTvFavorites().find((favorite) => (
      favorite.source === source && favorite.id === targetId && favorite.kind === kind
    ));
    onLaunch({
      source,
      targetId,
      kind,
      name: storedFavorite?.name,
      poster: storedFavorite?.poster ?? null,
      catalogId: searchParams.get('catalogId')?.trim() || storedFavorite?.catalogId,
    });
    setSearchParams({}, { replace: true });
  }, [onLaunch, searchParams, setSearchParams]);
  return null;
};

const LiveTV: React.FC = () => {
  const { t } = useTranslation();
  const [catalogs, setCatalogs] = useState<Catalog[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedCatalog, setSelectedCatalog] = useState<string>('');
  const [selectedSource, setSelectedSource] = useState<string>('northlive'); // Default: free source (no extension/VIP)
  const [loadingCatalogs, setLoadingCatalogs] = useState(true);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [pickedGenre, setPickedGenre] = useState({ catalog: '', genre: '' });
  // « Réessayer » relit seulement ce qui manque : la liste choisie et la recherche restent.
  const [manifestAttempt, setManifestAttempt] = useState(0);
  const [channelsAttempt, setChannelsAttempt] = useState(0);
  const retry = () => (catalogs.length === 0 ? setManifestAttempt : setChannelsAttempt)((n) => n + 1);
  // Countdown ticking is now per-card via the <TimeRemaining/> component above.

  const [favoriteChannels, setFavoriteChannels] = useState<LiveTVFavorite[]>(() => readLiveTvFavorites());
  const [, setPrefsVersion] = useState(0);
  useEffect(() => subscribeToPrefsChanges(() => setPrefsVersion((v) => v + 1)), []);
  const [launchTarget, setLaunchTarget] = useState<LiveTVLaunchTarget | null>(null);
  const lastLaunchSelectionKeyRef = useRef<string | null>(null);
  const activeLaunchKeyRef = useRef<string | null>(null);

  // Filter catalogs by selected source
  const filteredCatalogs = catalogs.filter((catalog) => {
    const srcKey = getSourceKey(catalog.id);
    if (srcKey !== selectedSource) return false;
    return isLiveTvSourceEnabled(srcKey as LiveTvSourceKey);
  });

  /** Liste choisie à la main : retrouvée à la prochaine ouverture. */
  const openCatalog = (id: string) => {
    setSelectedCatalog(id);
    try {
      localStorage.setItem(LIVE_TV_LAST_CATALOG_KEY, id);
    } catch {
      // Ignore storage errors
    }
  };

  // Get unique sources from catalogs
  const availableSources = [...new Set(catalogs.map(c => getSourceKey(c.id)))]
    .filter(s => s !== 'other')
    .filter(s => isLiveTvSourceEnabled(s as LiveTvSourceKey));

  // Access model:
  // - northlive is FREE (iframe embed, no extension/VIP) — always accessible.
  // - every other source needs full access (VIP OR extension).
  const isVip = isUserVip();
  const hasExtension = isExtensionAvailable();
  const hasFullAccess = isVip || hasExtension;

  const isSourceFree = (source: string) => source === LIVE_TV_FAVORITES_TAB || source === 'northlive' || source === 'vavoo' || source === 'streamed';
  const isSourceAccessible = (source: string) =>
    isSourceFree(source) ? true : hasFullAccess;
  const hasAccess = isSourceAccessible(selectedSource);
  /** Favoris des sources ouvertes à cette personne. */
  const usableFavorites = favoriteChannels.filter(({ source }) =>
    availableSources.includes(source) && isSourceAccessible(source));
  const showFavoritesTab = usableFavorites.length > 0 || selectedSource === LIVE_TV_FAVORITES_TAB;

  const groupedChannels = useMemo(() => {
    if (selectedSource !== 'vavoo') return channels;
    // Meilleur serveur sans logo : celui d'un autre serveur de la même chaîne.
    const posters = new Map(channels.map((channel) => [channel.id, channel.poster]));
    const grouped = groupVavooChannels(channels).map((channel) => ({
      ...channel,
      poster: channel._vavooVariants.map((variant) => posters.get(variant.id)).find(Boolean) ?? channel.poster,
    }));
    return logosFirst(grouped, (channel) => Boolean(channel.poster));
  }, [channels, selectedSource]);

  const filteredChannels = useMemo(() => {
    // Exclure les chaînes désactivées (nom contenant # au début et à la fin)
    const shown = groupedChannels.filter(({ name }) => !/^#.*#$/.test(name.trim()));
    return searchChannels<Channel>(shown, searchQuery, (channel) => channel._vavooVariants?.map((variant) => variant.originalName) ?? []);
  }, [groupedChannels, searchQuery]);

  // Genre des chaînes Vavoo ; une chaîne groupée prend celui du premier serveur qui en a un.
  const genreOf = useMemo(() => {
    const genres = new Map(channels.map((channel) => [channel.id, channel.description]));
    return (channel: Channel) => (channelSource(channel) === 'vavoo' ? channelServerIds(channel).map((id) => genres.get(id)).find(Boolean) : undefined);
  }, [channels]);
  const genres = useMemo(() => genresByCount(groupedChannels.map(genreOf)), [groupedChannels, genreOf]);
  // Un genre choisi ne vaut que pour sa liste.
  const genre = pickedGenre.catalog === selectedCatalog && genres.includes(pickedGenre.genre) ? pickedGenre.genre : '';

  const favoriteChannelKeys = useMemo(
    () => new Set(favoriteChannels.map((favorite) => favorite.key)),
    [favoriteChannels]
  );

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === LIVE_TV_FAVORITES_STORAGE_KEY) {
        setFavoriteChannels(readLiveTvFavorites());
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const persistFavoriteChannels = useCallback((nextFavorites: LiveTVFavorite[]) => {
    setFavoriteChannels(nextFavorites);
    try {
      localStorage.setItem(LIVE_TV_FAVORITES_STORAGE_KEY, JSON.stringify(nextFavorites));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const getFavoriteVariantId = useCallback((source: string, channel: Channel): string | null => {
    return channelServerIds(channel).find((id) => favoriteChannelKeys.has(buildLiveTvFavoriteKey(source, id))) || null;
  }, [favoriteChannelKeys]);

  const isFavoriteDisplayChannel = useCallback((source: string, channel: Channel): boolean => (
    getFavoriteVariantId(source, channel) !== null
  ), [getFavoriteVariantId]);

  const toggleFavoriteChannel = useCallback((
    event: React.MouseEvent<HTMLButtonElement>,
    payload: {
      source: string;
      id: string | number;
      name: string;
      poster?: string | null;
      kind: 'channel';
      catalogId?: string;
      /** Tous les serveurs de la chaîne. */
      serverIds: string[];
    }
  ) => {
    event.preventDefault();
    event.stopPropagation();

    const favoriteKey = buildLiveTvFavoriteKey(payload.source, payload.id);
    const exists = favoriteChannelKeys.has(favoriteKey);

    if (exists) {
      const nextFavorites = withoutFavorites(favoriteChannels, payload.serverIds.map((id) => buildLiveTvFavoriteKey(payload.source, id)));
      persistFavoriteChannels(nextFavorites);
      toast.success(`${payload.name} ${t('liveTV.removedFromFavoritesToast')}`, { duration: 2000 });
      return;
    }

    const nextFavorites = [
      ...favoriteChannels,
      {
        key: favoriteKey,
        source: payload.source,
        id: String(payload.id),
        name: payload.name,
        poster: payload.poster ?? null,
        addedAt: new Date().toISOString(),
        kind: payload.kind,
        catalogId: payload.catalogId,
      }
    ];

    persistFavoriteChannels(nextFavorites);
    toast.success(`${payload.name} ${t('liveTV.addedToFavoritesToast')}`, { duration: 2000 });
  }, [favoriteChannelKeys, favoriteChannels, persistFavoriteChannels, t]);

  // API Base URL (utilise notre backend)
  const API_BASE = import.meta.env.VITE_MAIN_API || 'http://localhost:25565';

  // The previous setInterval(1s) at this position bumped countdownUpdate state
  // to force the entire LiveTV grid (sometimes hundreds of motion.div cards)
  // to re-render every second just to refresh the time-remaining labels. The
  // tick now lives inside <TimeRemaining/>, scoped to one leaf per card. — perf

  const fetchCatalogChannelsById = useCallback(async (catalogId: string): Promise<Channel[]> => {
    const srcKey = getSourceKey(catalogId) as LiveTvSourceKey;
    if (!isLiveTvSourceEnabled(srcKey)) {
      return [];
    }
    let data;

    // northlive and vavoo are served only by our API (the extension doesn't know them).
    if (isExtensionAvailable() && !catalogId.startsWith('northlive_') && !catalogId.startsWith('vavoo_') && !catalogId.startsWith('streamed_')) {
      data = await fetchFromExtension('GET_CATALOG', { type: 'tv', id: catalogId });
    } else {
      const response = await fetch(`${API_BASE}/api/livetv/catalog/tv/${catalogId}`);
      if (!response.ok) {
        throw new Error(t('liveTV.loadChannelsError'));
      }
      data = await response.json();
    }

    return Array.isArray(data?.metas) ? data.metas : [];
  }, [API_BASE, t]);

  /** Favoris de toutes les listes. Une liste injoignable n'empêche pas de les montrer. */
  const fetchFavorites = async (): Promise<Channel[]> => {
    const ids = [...new Set(usableFavorites.map(({ catalogId }) => catalogId).filter((id): id is string => Boolean(id)))];
    const lists = await Promise.all(ids.map(async (id) => {
      const found = await fetchCatalogChannelsById(id).catch((): Channel[] => []);
      return getSourceKey(id) === 'vavoo' ? groupVavooChannels(found) : found;
    }));
    return favoritesFirstRecent<LiveTVFavorite, Channel>(usableFavorites, lists.flat(), channelFavoriteKeys, ({ id, name, poster }) => (
      // Une rencontre disparue est finie ; une chaîne garde le serveur retenu.
      isTimedEventChannel({ id }) ? null : { id, type: 'tv', name, poster: poster ?? '' }
    ));
  };

  // Fetch catalogs from manifest
  useEffect(() => {
    const fetchManifest = async () => {
      try {
        setLoadingCatalogs(true);
        setError(null);
        // 1. Toujours récupérer le manifest local (qui contient Linkzy)
        let localCatalogs: Catalog[] = [];
        try {
          const response = await fetch(`${API_BASE}/api/livetv/manifest`);
          if (response.ok) {
            const result = await response.json();
            localCatalogs = result.catalogs || [];
          }
        } catch (e) {
          console.error("Erreur manifest local", e);
        }

        // 2. Si extension, récupérer le manifest extension
        let extensionCatalogs: Catalog[] = [];
        if (isExtensionAvailable()) {
          console.log("Using Movix Extension");
          try {
            const result = await fetchFromExtension<{ catalogs?: Catalog[] }>('GET_MANIFEST');
            extensionCatalogs = result.catalogs || [];
          } catch (e) {
            console.error("Erreur manifest extension", e);
          }
        }

        // 3. Fusionner les catalogues
        const catalogsMap = new Map<string, Catalog>();
        localCatalogs.forEach(c => catalogsMap.set(c.id, c));
        extensionCatalogs.forEach(c => catalogsMap.set(c.id, c));
        
        const filteredCatalogs = Array.from(catalogsMap.values());

        if (filteredCatalogs.length === 0) {
           throw new Error(t('liveTV.loadChannelsError'));
        }

        setCatalogs(filteredCatalogs);

        // Auto-select source and catalog. northlive (free) wins for everyone so
        // the page works with no extension/VIP; else the first available catalog.
        if (localStorage.getItem(LIVE_TV_LAST_CATALOG_KEY) === LIVE_TV_FAVORITES_TAB && favoriteChannels.length > 0) {
          setSelectedCatalog(LIVE_TV_FAVORITES_TAB);
          setSelectedSource(LIVE_TV_FAVORITES_TAB);
        } else if (filteredCatalogs.length > 0) {
          const preferred = startCatalog(
            filteredCatalogs,
            localStorage.getItem(LIVE_TV_LAST_CATALOG_KEY),
            (id) => isSourceAccessible(getSourceKey(id)) && isLiveTvSourceEnabled(getSourceKey(id) as LiveTvSourceKey),
            (id) => getSourceKey(id) === 'northlive',
          )!;
          setSelectedCatalog(preferred.id);
          setSelectedSource(getSourceKey(preferred.id));
        }
      } catch (err) {
        console.error('Error fetching manifest:', err);
        setError(t('liveTV.loadChannelsError'));
      } finally {
        setLoadingCatalogs(false);
      }
    };

    fetchManifest();
  }, [hasFullAccess, manifestAttempt]);

  useEffect(() => {
    if (!launchTarget || catalogs.length === 0) return;

    const launchSelectionKey = `${launchTarget.source}:${launchTarget.targetId}:${launchTarget.kind}:${launchTarget.catalogId || ''}`;
    if (launchSelectionKey === lastLaunchSelectionKeyRef.current) {
      return;
    }

    const sourceAccessible = isSourceAccessible(launchTarget.source);
    if (!sourceAccessible) {
      return;
    }

    const sourceCatalogs = catalogs.filter((catalog) => getSourceKey(catalog.id) === launchTarget.source);
    const preferredCatalog = sourceCatalogs.find((catalog) => catalog.id === launchTarget.catalogId) || sourceCatalogs[0];

    if (!preferredCatalog) {
      return;
    }

    setSelectedSource(launchTarget.source);
    setSelectedCatalog(preferredCatalog.id);
    lastLaunchSelectionKeyRef.current = launchSelectionKey;
  }, [catalogs, hasFullAccess, launchTarget]);

  // Fetch channels when catalog changes
  useEffect(() => {
    if (!selectedCatalog || !hasAccess) return;

    let cancelled = false;
    /** `quiet` : relecture d'une page ouverte ; une panne garde la liste affichée. */
    const fetchChannels = async (quiet: boolean) => {
      try {
        if (!quiet) {
          setLoadingChannels(true);
          setError(null);
        }
        const found = await (selectedCatalog === LIVE_TV_FAVORITES_TAB ? fetchFavorites() : fetchCatalogChannelsById(selectedCatalog));
        if (cancelled) return;
        setChannels(found);
        setError(null);
      } catch (err) {
        console.error('Error fetching channels:', err);
        if (cancelled || quiet) return;
        setError(t('liveTV.loadChannelsError'));
        setChannels([]);
      } finally {
        if (!cancelled && !quiet) setLoadingChannels(false);
      }
    };

    void fetchChannels(false);
    const hasEvents = selectedCatalog.startsWith('matches_') || selectedCatalog.startsWith('streamed_');
    const timer = hasEvents ? window.setInterval(() => void fetchChannels(true), EVENTS_REFRESH_MS) : undefined;
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedCatalog, hasAccess, channelsAttempt]);

  const playbackRef = useRef<LiveTVPlaybackHandle>(null);
  const openPlayer = useCallback((channel: Channel) => playbackRef.current?.openPlayer(channel), []);


  // Imminent = le coup d'envoi est dans moins de cinq minutes. Le test ne
  // portait que sur la borne haute : une heure déjà passée donnait un écart
  // négatif, donc « imminent » pour l'éternité.
  const isImminentEventChannel = (channel: Channel) => {
    if (!channel._timestamp) return false;
    const diff = channel._timestamp - Date.now();
    return diff > 0 && diff < 300000;
  };

  // Une rencontre n'est cliquable que si l'amont annonce au moins un serveur.
  // « En direct » ne suffisait pas : un match live sans serveur renvoyait un
  // 404 (« Flux match introuvable ») que le lecteur s'obstinait à retenter.
  const isPlayableEventChannel = (channel: Channel) =>
    !isTimedEventChannel(channel) || (channel._serverCount || 0) > 0;

  const displayedChannels = useMemo(
    () => (genre ? filteredChannels.filter((channel) => genreOf(channel) === genre) : filteredChannels),
    [filteredChannels, genre, genreOf]
  );

  // Dans l'onglet « Favoris », une chaîne retirée quitte la liste aussitôt.
  const inFavorites = selectedSource === LIVE_TV_FAVORITES_TAB;
  const favoriteDisplayedChannels = useMemo(
    () => (inFavorites ? [] : displayedChannels.filter((channel) => isFavoriteDisplayChannel(channelSource(channel), channel))),
    [displayedChannels, inFavorites, isFavoriteDisplayChannel]
  );

  const regularDisplayedChannels = useMemo(
    () => displayedChannels.filter((channel) => isFavoriteDisplayChannel(channelSource(channel), channel) === inFavorites),
    [displayedChannels, inFavorites, isFavoriteDisplayChannel]
  );

  /** Chaînes que le lecteur parcourt, dans l'ordre affiché. */
  const playableChannels = useMemo(
    () => [...favoriteDisplayedChannels, ...regularDisplayedChannels].filter(isPlayableEventChannel),
    [favoriteDisplayedChannels, regularDisplayedChannels]
  );

  const handleChannelClick = useCallback((channel: Channel) => {
    if (!isPlayableEventChannel(channel)) {
      return;
    }

    // Les VIPs n'ont pas de publicité
    if (isVip) {
      openPlayer(channel);
      return;
    }

    // Pas de pub à ouvrir (pubs coupées, emplacement inactif, aucune pub pour
    // l'audience du visiteur) : la chaîne s'ouvre directement, sans popup ni
    // crédit consommé.
    if (!hasAdToOpen('livetv')) {
      openPlayer(channel);
      return;
    }

    const credits = parseInt(sessionStorage.getItem('livetv_ad_credits') || '0');
    if (credits > 0) {
      sessionStorage.setItem('livetv_ad_credits', (credits - 1).toString());
      openPlayer(channel);
    } else {
      playbackRef.current?.openAd(channel);
    }
  }, [isVip, openPlayer]);

  const resolveLaunchChannelTarget = useCallback(async (target: NonNullable<typeof launchTarget>) => {
    const sourceCatalogs = catalogs.filter((catalog) => getSourceKey(catalog.id) === target.source);
    if (sourceCatalogs.length === 0) {
      return null;
    }

    const prioritizedCatalogIds = [
      target.catalogId,
      inFavorites ? undefined : selectedCatalog,
      ...sourceCatalogs.map((catalog) => catalog.id),
    ].filter((catalogId, index, array): catalogId is string => Boolean(catalogId) && array.indexOf(catalogId) === index);

    for (const catalogId of prioritizedCatalogIds) {
      let catalogChannels: Channel[] = [];

      if (catalogId === selectedCatalog && getSourceKey(selectedCatalog) === target.source && channels.length > 0) {
        catalogChannels = channels;
      } else {
        try {
          catalogChannels = await fetchCatalogChannelsById(catalogId);
        } catch (error) {
          console.error(`Error resolving Live TV favorite for catalog ${catalogId}:`, error);
          continue;
        }
      }

      const matchedChannel = catalogChannels.find((channel) => String(channel.id) === target.targetId);
      if (matchedChannel) {
        return {
          catalogId,
          catalogChannels,
          channel: matchedChannel,
        };
      }
    }

    return null;
  }, [catalogs, channels, fetchCatalogChannelsById, inFavorites, selectedCatalog]);

  useEffect(() => {
    // Une demande reçue dès le montage attend le manifeste avant résolution.
    if (!launchTarget || loadingCatalogs) return;

    const launchKey = `${launchTarget.source}:${launchTarget.targetId}:${launchTarget.kind}:${launchTarget.catalogId || ''}`;
    if (activeLaunchKeyRef.current === launchKey) {
      return;
    }

    const sourceAccessible = isSourceAccessible(launchTarget.source);

    if (!sourceAccessible) {
      setLaunchTarget(null);
      return;
    }

    activeLaunchKeyRef.current = launchKey;
    let cancelled = false;

    const run = async () => {
      try {
        const resolved = await resolveLaunchChannelTarget(launchTarget);
        if (cancelled) return;

        if (resolved) {
          setSelectedSource(launchTarget.source);
          if (selectedCatalog !== resolved.catalogId) {
            setSelectedCatalog(resolved.catalogId);
          }
          setChannels(resolved.catalogChannels);
          handleChannelClick(resolved.channel);
        }

        setLaunchTarget(null);
      } finally {
        if (!cancelled && activeLaunchKeyRef.current === launchKey) {
          activeLaunchKeyRef.current = null;
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      if (activeLaunchKeyRef.current === launchKey) {
        activeLaunchKeyRef.current = null;
      }
    };
  }, [
    handleChannelClick,
    hasFullAccess,
    launchTarget,
    loadingCatalogs,
    resolveLaunchChannelTarget,
    selectedCatalog,
  ]);

  // Helper pour formater le nom du catalogue proprement
  const formatCatalogName = (catalog: Catalog) => {

    // Vavoo categories are country/region groups (proper nouns) — keep them
    // verbatim (the generic keyword translation below would mangle e.g.
    // "France Sport" → "Sport"). The emoji comes from categoryEmojis.
    if (catalog.id === 'vavoo_all') return t('common.all');
    if (catalog.id.startsWith('vavoo_')) return catalog.name;

    // Idem pour les sports FCTV : le backend renvoie déjà « Football »,
    // « Sports de combat »… et la traduction par mots-clés ci-dessous les
    // écraserait tous en « Sport ».
    if (catalog.id.startsWith('matches_')) return catalog.name;
    if (catalog.id.startsWith('streamed_')) return t(`liveTV.streamedSports.${catalog.id.slice('streamed_'.length)}`, { defaultValue: catalog.name });

    let name = catalog.name;

    // 1. Enlever les préfixes de source connus
    const prefixes = ['Linkzy', 'FCTV'];
    for (const prefix of prefixes) {
      if (name.toLowerCase().startsWith(prefix.toLowerCase() + ' ')) {
        name = name.slice(prefix.length + 1);
      }
    }

    // 2. Enlever les emojis du nom (car on affiche déjà une icône)
    name = name.replace(/([✀-➿]|[-]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g, '').trim();

    // 3. Translate known category keywords
    const lowerName = name.toLowerCase();
    if (lowerName.includes('g\u00e9n\u00e9raliste') || lowerName.includes('generalist')) return t('liveTV.catGeneraliste');
    if (lowerName.includes('cin\u00e9ma') || lowerName.includes('cinema') || lowerName.includes('film')) return t('liveTV.catCinema');
    if (lowerName.includes('sport') || lowerName.includes('foot')) return t('liveTV.catSport');
    if (lowerName.includes('documentaire') || lowerName.includes('docu')) return t('liveTV.catDocumentaire');
    if (lowerName.includes('enfant') || lowerName.includes('kid')) return t('liveTV.catEnfants');
    if (lowerName.includes('info') || lowerName.includes('news') || lowerName.includes('actualit')) return t('liveTV.catInfo');
    if (lowerName.includes('musique') || lowerName.includes('music')) return t('liveTV.catMusique');
    if (lowerName.includes('france')) return t('liveTV.catFrance');
    if (lowerName.includes('international')) return t('liveTV.catInternational');
    if (lowerName.includes('g\u00e9n\u00e9ral') || lowerName.includes('general')) return t('liveTV.catGeneral');

    return name || catalog.name;
  };

  // Helper pour obtenir l'emoji du catalogue (priorité: map > nom > inférence > défaut)
  const getCatalogEmoji = (catalog: Catalog) => {
    if (catalog.id.startsWith('streamed_') && catalog._emoji) return catalog._emoji;
    // 1. Check predefined map
    if (categoryEmojis[catalog.id]) return categoryEmojis[catalog.id];

    // 2. Try to find emoji in the ORIGINAL name
    const emojiMatch = catalog.name.match(/([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/);
    if (emojiMatch) return emojiMatch[0];

    // 3. Infer from ID or Name keywords
    const lowerId = catalog.id.toLowerCase();
    const lowerName = catalog.name.toLowerCase();
    
    if (lowerId.includes('sport') || lowerName.includes('sport') || lowerName.includes('foot')) return '⚽';
    if (lowerId.includes('movie') || lowerId.includes('film') || lowerId.includes('cinema') || lowerName.includes('film') || lowerName.includes('ciné')) return '🎬';
    if (lowerId.includes('news') || lowerId.includes('info') || lowerName.includes('info')) return '📰';
    if (lowerId.includes('kid') || lowerId.includes('enfant') || lowerName.includes('enfant')) return '👶';
    if (lowerId.includes('music') || lowerId.includes('musi')) return '🎵';
    if (lowerId.includes('docu') || lowerName.includes('docu')) return '🌍';
    if (lowerId.includes('general') || lowerName.includes('general')) return '📺';

    return '📺';
  };

  // Catalog icon: vavoo country groups render a flag via react-country-flag.
  const getCatalogIcon = (catalog: Catalog, active = false): React.ReactNode => {
    if (catalog.id.startsWith('vavoo_')) {
      const code = vavooGroupCountry[catalog.id];
      if (code) {
        return (
          <ReactCountryFlag
            countryCode={code}
            svg
            style={{ width: '1.15em', height: '1.15em', borderRadius: '2px' }}
            aria-label={code}
          />
        );
      }
      // Couleur pleine + opacity : un currentColor translucide hérité du
      // bouton ferait ressortir les croisements des tracés de l'icône.
      return (
        <Globe
          className={cn(
            'w-3.5 h-3.5 text-white transition-opacity duration-200',
            active ? 'opacity-100' : 'opacity-50 group-hover/icon:opacity-70',
          )}
        />
      ); // All, Balkans — no single country
    }
    return <span className="text-base">{getCatalogEmoji(catalog)}</span>;
  };

  // Source icons mapping
  // L'icône Radio reçoit sa propre couleur pleine + opacity au lieu d'hériter
  // du texte translucide de la pastille (croisements des tracés plus clairs).
  const getSourceIcon = (source: string, isActive: boolean, isLocked: boolean): React.ReactNode => {
    if (source === 'vavoo') {
      return (
        <Radio
          className={cn(
            'w-3.5 h-3.5 transition-[color,opacity] duration-200',
            isActive
              ? 'text-white'
              : isLocked
                ? 'text-white opacity-25'
                : 'text-white opacity-60 group-hover/icon:opacity-90',
          )}
        />
      );
    }
    return sourceIcons[source];
  };

  const sourceIcons: Record<string, React.ReactNode> = {
    [LIVE_TV_FAVORITES_TAB]: <Star className="w-3.5 h-3.5" />,
    'fctv': <span className="text-sm leading-none">⚽</span>,
    'streamed': <span className="text-sm leading-none">🏟️</span>,
  };

  const handleSourceChange = (newSource: string) => {
    if (!isSourceAccessible(newSource)) return;

    setSelectedSource(newSource);
    if (newSource === LIVE_TV_FAVORITES_TAB) {
      openCatalog(LIVE_TV_FAVORITES_TAB);
      return;
    }
    const firstCatalog = catalogs.find(c => getSourceKey(c.id) === newSource);
    if (firstCatalog) openCatalog(firstCatalog.id);
  };

  // Skeleton loader component
  const ChannelSkeleton = () => {
    const isEvent = selectedCatalog.startsWith('matches_') || selectedCatalog.startsWith('streamed_');
    const isNameOnly = isEvent || selectedCatalog.startsWith('northlive_');
    const landscape = isNameOnly;
    return (
      <div className={channelGridClassName} aria-hidden="true">
        {Array.from({ length: 18 }, (_, index) => (
          <div key={index} className={cn('relative rounded-xl overflow-hidden border border-white/[0.04] bg-white/[0.02]', landscape ? 'media-aspect-video' : 'media-aspect-poster')}>
            <div className="absolute inset-0"><Skeleton height="100%" className="!rounded-none" /></div>
            <div className="absolute top-2 left-2"><Skeleton width={42} height={18} baseColor="#2a2a2a" /></div>
            <div className="absolute top-2 right-2"><Skeleton variant="circle" width={28} height={28} baseColor="#2a2a2a" /></div>
            {isNameOnly ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3">
                <Skeleton width={28} height={28} baseColor="#2a2a2a" />
                <Skeleton width="80%" height={16} containerClassName="w-full flex justify-center" baseColor="#2a2a2a" />
              </div>
            ) : (
              <div className="absolute inset-x-0 bottom-0 p-2.5 pt-8">
                <Skeleton width="75%" height={16} baseColor="#2a2a2a" />
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  const gridColumns = useResponsiveGridColumns();

  const channelGridClassName =
    'grid gap-3 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6';

  const renderChannelCard = (channel: Channel, index: number) => {
    const source = channelSource(channel);
    const isMatch = isTimedEventChannel(channel);
    const isNorthlive = source === 'northlive';
    const isVavoo = source === 'vavoo';
    const vavooServers = Array.from(new Set(
      channel._vavooVariants?.map((variant) => variant.server).filter(Boolean) || []
    ));
    const isEventCard = isMatch;
    // Northlive remains name-only; VAVOO displays its enriched poster when present.
    // Les matchs suivent la même règle : ni affiche, ni logo de ligue ou
    // d'équipe — juste l'emoji du sport, comme les cartes northlive.
    const isNoImage = isEventCard || isNorthlive;
    const isMatchLive = Boolean(channel._isLive);
    // timeRemaining display is rendered via <TimeRemaining/> below.
    const isClickableMatch = !isEventCard || isPlayableEventChannel(channel);
    const favoriteVariantId = getFavoriteVariantId(source, channel);
    const isFavorite = favoriteVariantId !== null;
    // Le libellé suit le statut réel de la rencontre, pas le fait qu'elle soit
    // cliquable : un match programmé pour demain mais pourvu d'un serveur
    // s'affichait « imminent », et « en cours » par-dessus le marché.
    const eventStatusLabel = !isEventCard
      ? t('liveTV.liveTag')
      : isMatchLive
        ? t('liveTV.liveTag')
        : isImminentEventChannel(channel)
          ? t('liveTV.imminentTag')
          : t('liveTV.upcomingTag');


    return (
      <motion.div
        key={channel.id}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: Math.min(index * 0.015, 0.3) }}
        onClick={() => handleChannelClick(channel)}
        className={cn('group', isEventCard && !isClickableMatch ? 'cursor-not-allowed' : 'cursor-pointer')}
      >
        <div className={cn(
          'relative rounded-xl overflow-hidden border transition-all duration-300',
          isNoImage ? 'media-aspect-video' : 'media-aspect-poster',
          isEventCard && !isClickableMatch
            ? 'bg-white/[0.015] border-white/[0.03] opacity-50'
            : 'bg-white/[0.02] border-white/[0.04] group-hover:border-white/10 group-hover:bg-white/[0.04]'
        )}>
          <FavoriteChannelButton
            active={isFavorite}
            activeLabel={t('liveTV.removeFromFavorites')}
            inactiveLabel={t('liveTV.addToFavorites')}
            onToggle={(event) => toggleFavoriteChannel(event, {
              source,
              id: favoriteVariantId || channel.id,
              name: channel.name,
              poster: channel.poster,
              kind: 'channel',
              catalogId: selectedCatalog,
              serverIds: channelServerIds(channel),
            })}
          />
          {!isNoImage && channel.poster ? (
            <img src={channel.poster} alt={channel.name} className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
          ) : (
            <div className={cn(
              'absolute inset-0 flex flex-col items-center justify-center gap-1 p-3 text-center',
              isEventCard && isClickableMatch ? 'bg-gradient-to-br from-emerald-950/40 to-transparent' : ''
            )}>
              {isEventCard ? (
                <>
                  <span className="text-base mb-0.5 opacity-60">{channel._emoji || '⚽'}</span>
                  <h3 className="text-xs font-medium text-white/60 line-clamp-2 leading-tight">
                    {channel.name}
                  </h3>
                  {isMatchLive ? (
                    channel._score ? (
                      <p className="text-[10px] font-medium text-emerald-400/80">{channel._score}</p>
                    ) : null
                  ) : (
                    <>
                      {/* Compte à rebours tant que le coup d'envoi est devant
                          nous ; sinon <TimeRemaining/> ne rend rien et
                          l'horaire prend le relais. */}
                      {channel._timestamp ? <TimeRemaining timestamp={channel._timestamp} t={t} /> : null}
                      {(!channel._timestamp || channel._timestamp <= Date.now()) && channel._timeText ? (
                        <p className="text-[10px] font-medium text-amber-400/70">{channel._timeText}</p>
                      ) : null}
                    </>
                  )}
                </>
              ) : (
                <>
                   <Tv className="w-6 h-6 mb-1 text-white opacity-10" />
                   <h3 className="text-xs font-medium text-white/60 line-clamp-2 leading-tight">{channel.name}</h3>
                   {isVavoo && channel._vavooVariants && channel._vavooVariants.length > 1 && vavooServers.length > 0 && (
                     <div className="mt-1.5 flex max-w-full items-center gap-1 rounded-full border border-white/[0.06] bg-white/[0.03] px-2 py-1 text-[9px] font-medium text-white/35">
                       <Wifi className="h-3 w-3 shrink-0 text-white opacity-35" />
                       <span className="truncate">
                         {t('liveTV.vavooServers')}: {vavooServers.join(' · ')}
                       </span>
                     </div>
                   )}
                 </>
               )}
            </div>
          )}

          {!isNoImage && (
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
          )}

          <div className={cn(
            'absolute top-2 left-2 flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wide uppercase',
            isEventCard
              ? isClickableMatch ? 'bg-emerald-500 text-white' : 'bg-white/10 text-white/40'
              : 'bg-red-500 text-white'
          )}>
            <span className={cn('w-1.5 h-1.5 rounded-full', isEventCard && !isClickableMatch ? 'bg-white/30' : 'bg-white animate-pulse')} />
            {eventStatusLabel}
          </div>

          {!isNoImage && (
            <div className="absolute inset-x-0 bottom-0 p-2.5 pt-8 bg-gradient-to-t from-black/80 to-transparent">
              <h3 className="text-xs font-medium text-white truncate">{channel.name}</h3>
            </div>
          )}
        </div>
      </motion.div>
    );
  };

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white pt-20">

      {/* ── HEADER ── */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.25, 0.46, 0.45, 0.94] }}
          className="mb-6"
        >
          <div className="flex flex-col gap-5">
            {/* Title row */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="relative">
                  <div className="p-2.5 bg-white/10 rounded-xl border border-white/10">
                    <Tv className="w-6 h-6 text-red-500" />
                  </div>
                  <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse" />
                </div>
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                    {t('liveTV.title')}
                  </h1>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">{t('liveTV.watchFavoriteChannels')}</p>
                </div>
              </div>

              {/* Search */}
              <div className="relative w-48 sm:w-64 md:w-80">
                <Input
                  type="text"
                  placeholder={t('liveTV.searchChannel')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 h-9 text-sm bg-white/[0.04] border-white/[0.06]"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-white opacity-30 w-4 h-4" />
              </div>
            </div>

            {/* ── STREAM DISCLAIMER ── */}
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 bg-white/[0.03] border border-white/[0.06] rounded-xl">
                    <Wifi className="w-4 h-4 text-white opacity-[0.35] shrink-0 mt-0.5" />
              <p className="text-white/45 text-xs sm:text-sm leading-snug">{t('liveTV.streamDisclaimer')}</p>
            </div>

            {/* ── SOURCE PILL TABS ── */}
            {!loadingCatalogs && availableSources.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none -mx-1 px-1">
                {(showFavoritesTab ? [LIVE_TV_FAVORITES_TAB, ...availableSources] : availableSources).map((source) => {
                  const isLocked = !isSourceAccessible(source);
                  const isActive = selectedSource === source;
                  const label = source === LIVE_TV_FAVORITES_TAB ? t('liveTV.favorites') : sourceDisplayNames[source] || source;

                  return (
                    <motion.button
                      key={source}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => !isLocked && handleSourceChange(source)}
                      className={cn(
                        'group/icon relative flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all duration-200 border shrink-0',
                        isActive
                          ? 'bg-red-600 text-white border-red-600'
                          : isLocked
                            ? 'bg-white/[0.02] text-white/25 border-white/[0.04] cursor-not-allowed'
                            : 'bg-white/[0.03] text-white/60 border-white/[0.06] hover:bg-white/[0.06] hover:text-white/90 hover:border-white/10'
                      )}
                    >
                      {getSourceIcon(source, isActive, isLocked)}
                      {label}
                      {isLocked && <Lock className="w-3 h-3 ml-0.5 text-white opacity-20" />}
                    </motion.button>
                  );
                })}
              </div>
            )}

            {/* ── FREE MODE NOTICE (other players need VIP / extension / mobile app) ── */}
            {!loadingCatalogs && !hasFullAccess && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col gap-3 px-4 py-3 bg-gradient-to-r from-amber-500/[0.06] to-transparent border border-amber-500/10 rounded-xl sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                  <p className="text-amber-300/80 text-xs sm:text-sm">{t('liveTV.freeModeOtherSources')}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link to="/vip">
                    <Button size="sm" className="h-7 gap-1.5 border border-amber-500/20 bg-amber-500/20 px-3 text-xs text-amber-300 hover:bg-amber-500/30">
                      <Crown className="w-3.5 h-3.5" />
                      {t('common.vip')}
                    </Button>
                  </Link>
                  <Link to="/extension">
                    <Button size="sm" variant="outline" className="h-7 gap-1.5 border-emerald-500/20 px-3 text-xs text-emerald-400 hover:bg-emerald-500/5">
                      <Puzzle className="w-3.5 h-3.5" />
                      {t('common.extension')}
                    </Button>
                  </Link>
                  <Link to="/app">
                    <Button size="sm" variant="outline" className="h-7 gap-1.5 border-white/15 px-3 text-xs text-white/70 hover:bg-white/5">
                      <Smartphone className="w-3.5 h-3.5 text-white opacity-70" />
                      {t('liveTV.mobileApp')}
                    </Button>
                  </Link>
                </div>
              </motion.div>
            )}

          </div>
        </motion.div>

        {/* ── CATEGORY BAR ── */}
        {!loadingCatalogs && hasAccess && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.15 }}
            className="mb-6"
          >
            {filteredCatalogs.length > 1 ? (
              /* Regular category chips */
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                {filteredCatalogs.map((catalog) => {
                  const active = selectedCatalog === catalog.id;
                  return (
                    <button
                      key={catalog.id}
                      onClick={() => openCatalog(catalog.id)}
                      className={cn(
                        'group/icon flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm whitespace-nowrap transition-all duration-200 border shrink-0',
                        active
                          ? 'bg-white/10 text-white border-white/15 font-medium'
                          : 'bg-white/[0.02] text-white/50 border-transparent hover:bg-white/[0.05] hover:text-white/70'
                      )}
                    >
                      {getCatalogIcon(catalog, active)}
                      {formatCatalogName(catalog)}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {genres.length > 1 && !loadingChannels && (
              <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                {['', ...genres].map((g) => (
                  <button
                    key={g}
                    aria-pressed={g === genre}
                    onClick={() => setPickedGenre({ catalog: selectedCatalog, genre: g })}
                    className={cn(
                      'px-3.5 py-1.5 rounded-lg text-sm whitespace-nowrap transition-all duration-200 border shrink-0',
                      g === genre
                        ? 'bg-white/10 text-white border-white/15 font-medium'
                        : 'bg-white/[0.02] text-white/50 border-transparent hover:bg-white/[0.05] hover:text-white/70'
                    )}
                  >
                    {t(`liveTV.genres.${g === 'Sports' ? 'sport' : g.toLowerCase() || 'all'}`, { defaultValue: g })}
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* ── LOADING STATE ── */}
        {loadingCatalogs && <ChannelSkeleton />}

        {/* ── ERROR STATE ── */}
        {error && !loadingCatalogs && !loadingChannels && (
          <div className="py-8" role="alert">
            <EmptyState
              icon={<WifiOff />}
              title={error}
              description={t('common.checkConnection')}
              action={{ label: t('common.retry'), onClick: retry }}
            />
          </div>
        )}

        {/* ── NO ACCESS ── */}
        {!loadingCatalogs && !hasAccess && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center justify-center py-28 gap-6"
          >
            <div className="relative">
              <div className="p-6 bg-white/[0.02] rounded-3xl border border-white/[0.06]">
                <Tv className="w-14 h-14 text-white opacity-15" />
              </div>
              <div className="absolute -bottom-1 -right-1 p-1.5 bg-amber-500/20 rounded-lg border border-amber-500/20">
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              </div>
            </div>
            <div className="text-center space-y-2 max-w-sm">
              <h2 className="text-lg font-semibold text-white">{t('liveTV.accessRequired')}</h2>
              <p className="text-white/40 text-sm leading-relaxed">{t('liveTV.accessRequiredDesc')}</p>
            </div>
            <div className="flex gap-2.5">
              <Link to="/extension">
                <Button variant="outline" size="sm" className="border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/5 gap-1.5 text-xs">
                  <Puzzle className="w-3.5 h-3.5" />
                  {t('common.extension')}
                </Button>
              </Link>
              <Link to="/vip">
                <Button size="sm" className="bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white border-0 gap-1.5 text-xs shadow-lg shadow-amber-900/20">
                  <Crown className="w-3.5 h-3.5" />
                  {t('common.vip')}
                </Button>
              </Link>
            </div>
          </motion.div>
        )}

        {/* ── CHANNELS GRID ── */}
        {!loadingCatalogs && hasAccess && (loadingChannels || !error) && (
          <div className="pb-12">
            {loadingChannels ? (
              <ChannelSkeleton />
            ) : favoriteDisplayedChannels.length === 0 && regularDisplayedChannels.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-24 gap-3">
                <Radio className="w-10 h-10 text-white opacity-10" />
                <p className="text-white/40 text-sm">
                  {searchQuery ? t('liveTV.noChannelMatch') : inFavorites ? t('liveTV.noFavorites') : t('liveTV.noChannelInCategory')}
                </p>
              </div>
            ) : (
              <motion.div
                key={selectedCatalog}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.25 }}
                className="space-y-5"
              >
                <>
                    {favoriteDisplayedChannels.length > 0 && (
                      <div className="space-y-3">
                        <LiveTVSectionDivider title={t('liveTV.favorites')} count={favoriteDisplayedChannels.length} />
                        <div className={channelGridClassName}>
                          {favoriteDisplayedChannels.map((channel, index) => renderChannelCard(channel, index))}
                        </div>
                      </div>
                    )}

                    {regularDisplayedChannels.length > 0 && (
                      <div className="space-y-3">
                        {favoriteDisplayedChannels.length > 0 && (
                          <LiveTVSectionDivider title={t('liveTV.otherChannels')} count={regularDisplayedChannels.length} />
                        )}
                        {selectedSource === 'vavoo' ? (
                          /* Vavoo groups (esp. "All") can be thousands of channels —
                             virtualize to avoid a DOM blow-up. */
                          <VirtualizedChannelGrid
                            items={regularDisplayedChannels}
                            columns={gridColumns}
                            getKey={(channel) => channel.id}
                            renderItem={(channel, index) => renderChannelCard(channel, index)}
                          />
                        ) : (
                          <div className={channelGridClassName}>
                            {regularDisplayedChannels.map((channel, index) => renderChannelCard(channel, favoriteDisplayedChannels.length + index))}
                          </div>
                        )}
                      </div>
                    )}
                </>
              </motion.div>
            )}
          </div>
        )}
      </div>

      <LiveTVLaunchRequest onLaunch={setLaunchTarget} />
      <LiveTVPlayback ref={playbackRef} channels={playableChannels} onPick={handleChannelClick} />
    </div>
  );
};

export default memo(LiveTV);
