import { ViewingData, WrappedTracker, createWrappedTracker, isWrappedSettled, wrappedPayload } from '../../../../src/utils/wrappedTrackerCore';
import type { Target } from '../player/controller';
import { account } from './account';
import { HttpError, api } from './service';
import { get } from './store';

// Temps regardé, pour le bilan de l'année (« Wrapped ») : la règle et l'envoi du site.

/** `null` : mode anime pas encore décidé (reprise depuis l'accueil), on attend. */
export function viewOf({ type, id, season, episode, animeMode }: Pick<Target, 'type' | 'id' | 'season' | 'episode' | 'animeMode'>): ViewingData | null {
  if (type === 'movie') return { contentType: 'movie', contentId: String(id) };
  if (animeMode === undefined) return null;
  return { contentType: animeMode ? 'anime' : 'tv', contentId: String(id), seasonNumber: season || 1, episodeNumber: episode || 1 };
}

/** `false` : à retenter (réseau, 429, 5xx). */
async function send(data: ViewingData, seconds: number): Promise<boolean> {
  const a = account();
  if (!a) return true;
  try {
    await api('api/wrapped/track', { method: 'POST', headers: { Authorization: `Bearer ${a.token}` }, body: wrappedPayload(a, { mode: 'viewing', data }, seconds, new Date()) });
    return true;
  } catch (e) {
    return e instanceof HttpError && isWrappedSettled(e.status);
  }
}

export const watchedTime = (): WrappedTracker<ViewingData> =>
  createWrappedTracker<ViewingData>({ now: () => performance.now(), collectionEnabled: () => get('privacy_data_collection') === 'true', send });
