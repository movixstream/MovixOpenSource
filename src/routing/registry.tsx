import type { ComponentType, ReactNode } from 'react';
import { lazyWithRetry } from './lazyWithRetry';
import { isPathTvExcluded, matchesRoute } from './tvScope';
import { isTvPlatform } from '../utils/tvPlatform';
import DetailsRouteSkeleton from '../components/skeletons/DetailsRouteSkeleton';
import PersonRouteSkeleton from '../components/skeletons/PersonRouteSkeleton';
import CatalogSkeleton from '../components/skeletons/CatalogSkeleton';

export type RouteEntry = {
  path: string;
  loader: (opts?: { silent?: boolean; routeKey?: string }) => Promise<{ default: ComponentType<unknown> }>;
  fallback?: ReactNode;
  /** `private` : compte exigé. `ageUnrestricted` : fermée aux profils avec limite d'âge, faute de filtre dans ses données. */
  guard?: 'private' | 'ageUnrestricted';
  /** Avec `ageUnrestricted` : texte `ageBlocked.<raison>` affiché à la place de la page. */
  ageReason?: 'watchParty' | 'liveTV' | 'franceTV' | 'cinegraph' | 'sharedLists' | 'requests' | 'wrapped';
  /** Lecteur : l'âge du titre est vérifié avant de le monter, et quand la limite change. */
  ageCheck?: 'movie' | 'tv';
  getComponentKey?: (pathname: string) => string;
  /**
   * Hors périmètre V1 sur TV : la route n'est pas montée quand
   * `isTvPlatform()` est vrai (voir le filtrage dans App.tsx). Un lien profond
   * vers une route exclue tombe sur <NotFound />, ce qui suffit en V1.
   */
  tvExcluded?: boolean;
};

const lz = <P extends object>(loader: () => Promise<{ default: ComponentType<P> }>) =>
  (opts?: { silent?: boolean; routeKey?: string }) => lazyWithRetry(loader, opts) as Promise<{ default: ComponentType<unknown> }>;

export const getProviderCatalogScope = (pathname: string): string | null => {
  const match = pathname.match(/^\/provider\/([^/]+)\/(?:movies|tv)(?:\/[^/]+)?\/?$/);
  return match ? `/provider/${match[1]}` : null;
};

export const ROUTES: RouteEntry[] = [
  // Les fallbacks partagent le chargement de leur page. Les autres routes
  // gardent RouteProgressBar pendant l'import, sans fausse grille d'affiches.
  // Catalog pages
  { path: '/movies',                  loader: lz(() => import('../pages/Movies')),                  fallback: <CatalogSkeleton variant="movies" /> },
  { path: '/anime',                   loader: lz(() => import('../pages/Anime')),                   fallback: <CatalogSkeleton variant="anime" /> },
  { path: '/anime/catalogue',         loader: lz(() => import('../pages/AnimeCatalogPage')) },
  { path: '/tv-shows',                loader: lz(() => import('../pages/TVShows')),                 fallback: <CatalogSkeleton variant="tv" /> },
  { path: '/row/:id',                 loader: lz(() => import('../pages/RowPage')) },
  { path: '/collections',             loader: lz(() => import('../pages/Collections')) },
  { path: '/list-catalog',            loader: lz(() => import('../pages/SharedListsCatalogPage')), guard: 'ageUnrestricted', ageReason: 'sharedLists' },
  { path: '/watchparty/list',         loader: lz(() => import('../pages/WatchPartyList')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'watchParty' },
  { path: '/wishboard',               loader: lz(() => import('../pages/Greenlight/WishboardPage')), guard: 'ageUnrestricted', ageReason: 'requests' },
  { path: '/vip/invoices',            loader: lz(() => import('../pages/VipInvoicesPage')), tvExcluded: true },
  { path: '/ftv',                     loader: lz(() => import('../pages/FranceTV/FranceTVBrowse')), guard: 'ageUnrestricted', ageReason: 'franceTV' },
  { path: '/top10',                   loader: lz(() => import('../pages/Top10Page')) },
  { path: '/calendar',                loader: lz(() => import('../pages/CalendarPage')) },
  { path: '/4k',                      loader: lz(() => import('../pages/UhdPage')), tvExcluded: true },

  // Provider catalogs
  { path: '/provider/:providerId',                          loader: lz(() => import('../pages/ProviderContent')) },
  {
    path: '/provider/:providerId/:type/:genreId?',
    loader: lz(() => import('../pages/ProviderCatalogPage')),
    getComponentKey: (pathname) => getProviderCatalogScope(pathname) ?? pathname,
  },

  // Details pages
  { path: '/movie/:id',               loader: lz(() => import('../pages/MovieDetailsPage')),        fallback: <DetailsRouteSkeleton /> },
  { path: '/tv/:id',                  loader: lz(() => import('../pages/TVDetailsPage')),           fallback: <DetailsRouteSkeleton mediaType="tv" /> },
  { path: '/collection/:id',          loader: lz(() => import('../pages/CollectionDetails')) },
  { path: '/person/:id',              loader: lz(() => import('../pages/PersonDetailsPage')),       fallback: <PersonRouteSkeleton /> },
  { path: '/list/:shareCode',         loader: lz(() => import('../pages/SharedListPage')), guard: 'ageUnrestricted', ageReason: 'sharedLists' },

  // Genre
  { path: '/genre/:mediaType/:genreId', loader: lz(() => import('../pages/GenreRedirect')) },

  // Search
  { path: '/search',                  loader: lz(() => import('../pages/Search')) },

  // Watch routes (no skeleton — RouteProgressBar fallback)
  { path: '/watch/movie/:tmdbid',                         loader: lz(() => import('../pages/Watch/WatchMovie')), ageCheck: 'movie' },
  // Version alternative (ex. Encore) : chemin distinct pour remonter le lecteur.
  { path: '/watch/movie/:tmdbid/version/:version',        loader: lz(() => import('../pages/Watch/WatchMovie')), ageCheck: 'movie' },
  { path: '/watch/tv/:tmdbid/s/:season/e/:episode',       loader: lz(() => import('../pages/Watch/WatchTv')), ageCheck: 'tv' },
  { path: '/watch/anime/:id/season/:season/episode/:episode', loader: lz(() => import('../pages/Watch/WatchAnime')), ageCheck: 'tv' },
  { path: '/live-tv',                 loader: lz(() => import('../pages/LiveTV')), guard: 'ageUnrestricted', ageReason: 'liveTV' },
  { path: '/ftv/info/:encoded',       loader: lz(() => import('../pages/FranceTV/FranceTVInfo')), guard: 'ageUnrestricted', ageReason: 'franceTV' },
  { path: '/ftv/watch/:encoded',      loader: lz(() => import('../pages/FranceTV/FranceTVPlayer')), guard: 'ageUnrestricted', ageReason: 'franceTV' },

  // Watch party
  { path: '/watchparty/create',       loader: lz(() => import('../pages/WatchPartyCreate')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'watchParty' },
  { path: '/watchparty/room/:roomId', loader: lz(() => import('../pages/WatchPartyRoom')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'watchParty' },
  { path: '/watchparty/join',         loader: lz(() => import('../pages/WatchPartyJoin')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'watchParty' },
  { path: '/watchparty/join/:code',   loader: lz(() => import('../pages/WatchPartyJoin')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'watchParty' },

  // Auth & profile
  { path: '/auth',                    loader: lz(() => import('../components/DiscordAuth')) },
  { path: '/auth/google',             loader: lz(() => import('../components/GoogleAuth')) },
  // Connexion côté TV : code à 5 caractères + QR, validé depuis un téléphone.
  { path: '/tv-login',                loader: lz(() => import('../pages/TvLoginPage')) },
  { path: '/oauth/authorize',         loader: lz(() => import('../pages/OAuthAuthorizePage')) },
  // Lien du QR de l'appli télé (/tv?code=K7P2Q) : redirige vers /app-tv#relier
  // en gardant le code. Un seul segment : React Router la sépare de /tv/:id.
  { path: '/tv',                      loader: lz(() => import('../pages/TvLinkRedirect')) },
  { path: '/profile',                 loader: lz(() => import('../pages/Profile')), guard: 'private' },
  { path: '/profile-management',      loader: lz(() => import('../pages/ProfileManagement')) },
  { path: '/alerts',                  loader: lz(() => import('../pages/AlertsPage')) },

  // Greenlight
  { path: '/wishboard/new',           loader: lz(() => import('../pages/Greenlight/WishboardNewRequest')), guard: 'ageUnrestricted', ageReason: 'requests' },
  { path: '/wishboard/my-requests',   loader: lz(() => import('../pages/Greenlight/WishboardUserRequests')), guard: 'ageUnrestricted', ageReason: 'requests' },
  { path: '/wishboard/submit-link',   loader: lz(() => import('../pages/Greenlight/SubmitLinkPage')), guard: 'ageUnrestricted', ageReason: 'requests' },

  // VIP
  { path: '/vip',                     loader: lz(() => import('../pages/VipPage')), tvExcluded: true },
  { path: '/vip/don',                 loader: lz(() => import('../pages/VipDonatePage')), tvExcluded: true },
  { path: '/vip/invoice/:publicId',   loader: lz(() => import('../pages/VipInvoicePage')), tvExcluded: true },
  { path: '/vip/cadeau/:giftToken',   loader: lz(() => import('../pages/VipGiftPage')), tvExcluded: true },

  // Other
  { path: '/about',                   loader: lz(() => import('../pages/WhatIsMovixPage')) },
  { path: '/help/*',                  loader: lz(() => import('../pages/help/HelpRouter')) },
  { path: '/privacy',                 loader: lz(() => import('../pages/Privacy')) },
  { path: '/terms-of-service',        loader: lz(() => import('../pages/TermsOfService')) },
  { path: '/cinegraph',               loader: lz(() => import('../pages/CineGraph')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'cinegraph' },
  { path: '/settings',                loader: lz(() => import('../pages/SettingsPage')) },
  { path: '/wrapped',                 loader: lz(() => import('../pages/WrappedPage')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'wrapped' },
  { path: '/wrapped/:year',           loader: lz(() => import('../pages/WrappedPage')), tvExcluded: true, guard: 'ageUnrestricted', ageReason: 'wrapped' },
  { path: '/frais',                   loader: lz(() => import('../pages/CostsPage')) },
  { path: '/admin',                   loader: lz(() => import('../pages/AdminPage')), tvExcluded: true },
  { path: '/download/:type/:id',      loader: lz(() => import('../pages/DownloadPage')) },
  { path: '/debrid',                  loader: lz(() => import('../pages/DebridPage')) },
  { path: '/roulette',                loader: lz(() => import('../pages/RoulettePage')) },
  { path: '/suggestion',              loader: lz(() => import('../pages/SuggestionPage')) },
  { path: '/extension',               loader: lz(() => import('../pages/ExtensionPage')) },
  { path: '/app',                     loader: lz(() => import('../pages/AppDownloadPage')) },
  { path: '/app-tv',                  loader: lz(() => import('../pages/TvAppPage')) },
];

/**
 * Vrai sur TV si `href` pointe vers une route hors périmètre V1 : sert à
 * masquer les entrées de menu qui mèneraient sinon à <NotFound />.
 */
export function isHiddenOnTv(href: string): boolean {
  return isTvPlatform() && isPathTvExcluded(ROUTES, href);
}

/** Vrai si `href` mène à une page fermée aux profils avec limite d'âge : ses liens se masquent. */
export function isClosedToAgeLimit(href: string): boolean {
  return matchesRoute(ROUTES, href, (route) => route.guard === 'ageUnrestricted');
}
