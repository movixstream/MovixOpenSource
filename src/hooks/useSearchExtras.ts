import { useEffect, useState } from 'react';
import { fetchTmdb } from '@/components/profile/storage';
import type { SagaSummary } from '@/components/sagas/types';
import { useAgeLimit } from '@/hooks/useAgeUnrestricted';
import { filterContentByAge } from '@/utils/contentAgeFilter';
import { hasAdultFilm, isSagaShown, matchingPeople, matchingSagaIds, type FoundPerson } from '@/utils/searchExtras';

export interface SearchExtrasResult {
  sagas: SagaSummary[];
  people: FoundPerson[];
}

const NOTHING: SearchExtrasResult = { sagas: [], people: [] };
/** Au-delà, les titres s'affichent sans ces rangées. */
const TIMEOUT_MS = 3000;
const TYPING_DELAY_MS = 400;

const orNone = <T,>(work: Promise<T[]>): Promise<T[]> => Promise.race([
  work.catch(() => []),
  new Promise<T[]>((resolve) => { setTimeout(() => resolve([]), TIMEOUT_MS); }),
]);

const find = async <T,>(kind: 'collection' | 'person', query: string): Promise<T[]> =>
  (await fetchTmdb<{ results?: T[] }>(`/search/${kind}?query=${encodeURIComponent(query)}&include_adult=false`))?.results ?? [];

async function findSagas(query: string, ageRestriction: number): Promise<SagaSummary[]> {
  const ids = matchingSagaIds(await find<{ id: number; poster_path?: string | null }>('collection', query));
  const sagas = await Promise.all(ids.map(async (id) => {
    const saga = await fetchTmdb<SagaSummary>(`/collection/${id}`);
    if (!saga || hasAdultFilm(saga.parts)) return null;
    const films = (saga.parts ?? []).map((film) => ({ ...film, media_type: 'movie' as const }));
    return isSagaShown(await filterContentByAge(films, ageRestriction)) ? saga : null;
  }));
  return sagas.filter((saga): saga is SagaSummary => saga !== null);
}

/** Sagas et personnes trouvées. En panne ou trop lentes, il manque seulement leur rangée. */
export function useSearchExtras(query: string): SearchExtrasResult {
  const ageRestriction = useAgeLimit();
  const text = query.trim();
  const key = `${ageRestriction}:${text}`;
  const [found, setFound] = useState({ key: '', extras: NOTHING });

  useEffect(() => {
    if (!text) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const [sagas, people] = await Promise.all([
        orNone(findSagas(text, ageRestriction)),
        orNone(find<FoundPerson>('person', text).then((results) => matchingPeople(text, results))),
      ]);
      if (!cancelled) setFound({ key, extras: { sagas, people } });
    }, TYPING_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text, ageRestriction, key]);

  // Jamais les rangées d'une autre recherche ou d'un autre profil.
  return found.key === key ? found.extras : NOTHING;
}
