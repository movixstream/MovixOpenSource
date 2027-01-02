// Sagas et personnes trouvées par la recherche : même règle que les télés,
// mêmes cas de test (`tests/fixtures/recherche.json`).

export type PersonJob = 'actress' | 'actor' | 'directing';

export interface FoundPerson {
  id: number;
  name: string;
  profile_path?: string | null;
  known_for?: unknown[];
  known_for_department?: string;
  gender?: number;
}

const fold = (text: string) => text.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (text: string) => fold(text).split(/[^a-z0-9\u00c0-\uffff]+/).filter(Boolean);

export function personJob(person: Pick<FoundPerson, 'known_for_department' | 'gender'>): PersonJob | null {
  if (person.known_for_department === 'Directing') return 'directing';
  if (person.known_for_department !== 'Acting') return null;
  return person.gender === 1 ? 'actress' : 'actor';
}

/** TMDB propose aussi des gens sans rapport : chaque mot tapé doit commencer un mot du nom. */
export function matchingPeople<T extends FoundPerson>(query: string, found: T[]): T[] {
  const typed = words(query);
  if (typed.length === 0) return [];
  return found
    .filter((person) => {
      const name = words(person.name || '');
      return Boolean(person.profile_path && person.known_for?.length)
        && typed.every((word) => name.some((part) => part.startsWith(word)));
    })
    .slice(0, 6);
}

export const matchingSagaIds = (found: Array<{ id: number; poster_path?: string | null }>): number[] =>
  found.filter((saga) => saga.poster_path).slice(0, 4).map((saga) => saga.id);

/** TMDB dit `adult: false` pour toutes les sagas, même avec `include_adult=false` : seuls leurs films le disent. */
export const hasAdultFilm = (films: Array<{ adult?: boolean }> = []): boolean => films.some((film) => film.adult === true);

/** Une saga a au moins deux films avec affiche permis au profil. */
export const isSagaShown = (allowedFilms: Array<{ poster_path?: string | null }>): boolean =>
  allowedFilms.filter((film) => film.poster_path).length >= 2;
