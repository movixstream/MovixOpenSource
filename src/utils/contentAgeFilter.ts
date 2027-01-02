import { ageCertification, getNumericAge, pickMovieCertification, pickTvCertification } from './certificationUtils';

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
const TMDB_API_BASE_URL = 'https://api.themoviedb.org/3';
const CACHE_PREFIX = 'movix_content_age_v2_';
const VERIFIED_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const UNKNOWN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CONCURRENT_REQUESTS = 6;

export type AgeClassifiableMediaType = 'movie' | 'tv';

/** Minimal shape shared by TMDB lists, watchlists and search results. */
export interface AgeClassifiableContent {
  id: number;
  media_type?: string;
  type?: string;
  adult?: boolean;
}

interface CachedAge {
  age: number | null;
  cachedAt: number;
}

const inFlightRequests = new Map<string, Promise<number | null>>();
const queuedRequests: Array<() => void> = [];
let activeRequests = 0;

const runNextRequest = () => {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) return;
  const next = queuedRequests.shift();
  if (next) next();
};

const scheduleRequest = <T>(request: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const execute = () => {
    activeRequests += 1;
    request().then(resolve, reject).finally(() => {
      activeRequests -= 1;
      runNextRequest();
    });
  };

  if (activeRequests < MAX_CONCURRENT_REQUESTS) execute();
  else queuedRequests.push(execute);
});

export const getContentMediaType = (content: AgeClassifiableContent): AgeClassifiableMediaType | null => {
  const mediaType = content.media_type || content.type;
  return mediaType === 'movie' || mediaType === 'tv' ? mediaType : null;
};

export const getContentAgeKey = (content: AgeClassifiableContent): string => {
  const mediaType = getContentMediaType(content) || content.media_type || content.type || 'other';
  return `${mediaType}:${content.id}:${content.adult === true ? 'adult' : 'standard'}`;
};

const getCachedAge = (key: string): number | null | undefined => {
  if (typeof sessionStorage === 'undefined') return undefined;
  try {
    const raw = sessionStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return undefined;
    const cached = JSON.parse(raw) as CachedAge;
    if (!cached || typeof cached.cachedAt !== 'number' || (cached.age !== null && typeof cached.age !== 'number')) {
      return undefined;
    }
    const ttl = cached.age === null ? UNKNOWN_CACHE_TTL_MS : VERIFIED_CACHE_TTL_MS;
    if (Date.now() - cached.cachedAt > ttl) {
      sessionStorage.removeItem(`${CACHE_PREFIX}${key}`);
      return undefined;
    }
    return cached.age;
  } catch {
    return undefined;
  }
};

const cacheAge = (key: string, age: number | null) => {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify({ age, cachedAt: Date.now() } satisfies CachedAge));
  } catch {
    // Storage can be unavailable in private browsing; the in-memory request
    // deduplication still prevents duplicate calls during this session.
  }
};

/** Classification d'un film ou d'une série, drapeau « pour adultes » compris ; vide si aucune. Échoue si TMDB ne répond pas. */
export const fetchAgeCertification = async (mediaType: AgeClassifiableMediaType, id: number | string): Promise<string> => {
  const resource = mediaType === 'movie' ? 'release_dates' : 'content_ratings';
  const response = await fetch(`${TMDB_API_BASE_URL}/${mediaType}/${id}?api_key=${encodeURIComponent(TMDB_API_KEY)}&append_to_response=${resource}`);
  if (!response.ok) throw new Error(`TMDB ${response.status}`);
  const details = await response.json();
  const results = details[resource]?.results;
  return ageCertification(mediaType === 'movie' ? pickMovieCertification(results) : pickTvCertification(results), details.adult);
};

const fetchContentAge = async (mediaType: AgeClassifiableMediaType, id: number): Promise<number | null> => {
  const certification = await fetchAgeCertification(mediaType, id);
  return certification ? getNumericAge(certification) : null;
};

/**
 * Resolves the TMDB age classification for one movie or series. Results are
 * shared between mounted lists and cached for the rest of the browser session.
 */
export const getContentAge = (content: AgeClassifiableContent): Promise<number | null> => {
  if (content.adult === true) return Promise.resolve(18);

  const mediaType = getContentMediaType(content);
  if (!mediaType || !Number.isFinite(content.id)) return Promise.resolve(null);

  const key = `${mediaType}:${content.id}`;
  const cached = getCachedAge(key);
  if (cached !== undefined) return Promise.resolve(cached);

  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const request = scheduleRequest(async () => {
    if (!TMDB_API_KEY) return null;
    try {
      const age = await fetchContentAge(mediaType, content.id);
      cacheAge(key, age);
      return age;
    } catch {
      return null;
    }
  }).finally(() => {
    inFlightRequests.delete(key);
  });

  inFlightRequests.set(key, request);
  return request;
};

/**
 * Content with no verified rating is hidden for minor profiles. This fails
 * safely when TMDB has no classification instead of briefly exposing a title
 * before the verification request completes. An 18+ profile can still see an
 * unrated title, while `adult: true` is always handled as 18.
 */
export const isContentAllowedForAge = (age: number | null, ageRestriction: number): boolean => {
  if (!ageRestriction || ageRestriction <= 0) return true;
  if (age === null) return ageRestriction >= 18;
  return age <= ageRestriction;
};

/** `classify` donne le titre TMDB d'un élément qui n'en a pas la forme. */
export const filterContentByAge = async <T>(
  content: readonly T[],
  ageRestriction: number,
  classify: (item: T) => AgeClassifiableContent = (item) => item as unknown as AgeClassifiableContent,
): Promise<T[]> => {
  if (!ageRestriction || ageRestriction <= 0) return [...content];

  const checks = await Promise.all(content.map(async (item) => {
    const title = classify(item);
    // TMDB provides no classification endpoint for collections and other
    // groupings. For a minor profile, hide an unclassifiable card rather than
    // risking an adult collection artwork or title. Collection pages that have
    // their movie parts available classify those parts individually instead.
    if (!getContentMediaType(title)) return ageRestriction >= 18 && title.adult !== true;
    const age = await getContentAge(title);
    return isContentAllowedForAge(age, ageRestriction);
  }));

  return content.filter((_, index) => checks[index]);
};
