import { Saga, saga } from './releases';
import { tmdb } from './tmdb';

/** Sagas et personnes trouvées par la recherche (cas communs : `tests/fixtures/recherche.json`). */
export type Job = 'actress' | 'actor' | 'directing';
export interface PersonHit {
  id: number;
  name: string;
  photo: string | null;
  job: Job | null;
}
export interface Extras {
  sagas: Saga[];
  people: PersonHit[];
}
export const NOTHING: Extras = { sagas: [], people: [] };
/** Au-delà, la grille s'affiche sans ces rangées. */
const TIMEOUT_MS = 3000;

export const collapse = (s: string) => s.trim().replace(/\s+/g, ' ');
export const fold = (s: string) => collapse(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const words = (s: string) => s.split(/[^a-z0-9\u00c0-\uffff]+/).filter(Boolean);

export function job(p: any): Job | null {
  if (p.known_for_department === 'Directing') return 'directing';
  return p.known_for_department === 'Acting' ? (p.gender === 1 ? 'actress' : 'actor') : null;
}
/** TMDB propose aussi des gens sans rapport : chaque mot tapé doit commencer un mot du nom. */
export function people(query: string, found: any[]): PersonHit[] {
  const typed = words(fold(query));
  const named = (name: string) => {
    const parts = words(fold(name));
    return typed.length > 0 && typed.every((w) => parts.some((p) => p.startsWith(w)));
  };
  return found
    .filter((p) => p.profile_path && p.known_for && p.known_for.length && named(p.name || ''))
    .slice(0, 6)
    .map((p) => ({ id: p.id, name: p.name, photo: p.profile_path, job: job(p) }));
}
export const sagaIds = (found: any[]): number[] => found.filter((c) => c.poster_path).slice(0, 4).map((c) => c.id);
export const sagaShown = (films: Array<{ poster: string | null }>) => films.filter((f) => f.poster).length >= 2;

/** Complément de la recherche : en panne ou trop lent, il manque seulement sa rangée. */
export async function extras(query: string): Promise<Extras> {
  const read = (kind: string) => tmdb(`/search/${kind}`, { query, include_adult: 'false' }).then((r) => (r.results || []) as any[]);
  const orNone = <T>(work: Promise<T[]>) => Promise.race([work.catch(() => []), new Promise<T[]>((r) => setTimeout(() => r([]), TIMEOUT_MS))]);
  const [sagas, persons] = await Promise.all([
    orNone(read('collection').then((r) => Promise.all(sagaIds(r).map((id) => saga(id).catch(() => null)))).then((all) => all.filter((s) => s && sagaShown(s.films)) as Saga[])),
    orNone(read('person').then((r) => people(query, r))),
  ]);
  return { sagas, people: persons };
}
