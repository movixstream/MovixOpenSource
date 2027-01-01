import { reasonChip, reasonLines } from '../../../../src/components/cinegraph/reasons';
import { Translate, zoneDescription, zoneTitle } from '../../../../src/components/cinegraph/zones';
import { buildPersonMap, buildWorkMap, pickMoodCandidates, pickPersonSources, pickWorkTeam, toSearchHits } from '../../../../src/services/cineGraph/build';
import { CineMap, EntityType, MapItem, MapZone } from '../../../../src/services/cineGraph/types';
import { stars, t, tmdbLang } from './i18n';
import * as nav from './nav';
import { namedGenres, tmdb } from './tmdb';

/** Film, série ou artiste au centre d'une carte. */
export interface Center {
  type: EntityType;
  id: number;
  title: string;
}
export interface Hit extends Center {
  img?: string;
  sub: string;
}

const options = () => ({ lang: tmdbLang(), imageBase: 'https://image.tmdb.org/t/p' });
/** Un échec secondaire ne retire qu'une info. */
const optional = (path: string): Promise<any> => tmdb(path).catch(() => undefined);
const uniq = (ids: number[]) => ids.filter((id, n) => ids.indexOf(id) === n);
const byKey = (keys: Array<string | number>, values: any[]) => keys.reduce((o: any, k, n) => ({ ...o, [k]: values[n] }), {});

/** Les mêmes requêtes et la même construction que le site (`services/cineGraph`). */
export async function cineMap(c: Center): Promise<CineMap> {
  if (c.type === 'person') {
    const person = await tmdb(`/person/${c.id}`, { append_to_response: 'combined_credits' });
    const works = pickPersonSources(person);
    const casts = await Promise.all(works.map((w) => optional(`/${w.type}/${w.id}/${w.type === 'movie' ? 'credits' : 'aggregate_credits'}`)));
    return buildPersonMap({ person, workCredits: byKey(works.map((w) => w.key), casts) }, options());
  }
  const type = c.type;
  const raw = await tmdb(`/${type}/${c.id}`, { append_to_response: `${type === 'movie' ? 'credits' : 'aggregate_credits'},keywords,similar,recommendations` });
  const details = { ...raw, genres: namedGenres(raw.genres) };
  const team = pickWorkTeam(type, details);
  const people = uniq(team.directors.concat(team.actors as any[]).map((p) => p.id));
  const near = pickMoodCandidates(type, details);
  const saga = type === 'movie' && details.belongs_to_collection;
  const [collection, careers, words] = await Promise.all([
    saga ? optional(`/collection/${saga.id}`) : undefined,
    Promise.all(people.map((id) => optional(`/person/${id}/combined_credits`))),
    Promise.all(near.map((w) => optional(`/${w.type}/${w.raw.id}/keywords`))),
  ]);
  const keywords = words.map((w) => w && (w.keywords || w.results || []));
  return buildWorkMap({ type, details, collection, personCredits: byKey(people, careers), candidateKeywords: byKey(near.map((w) => w.key), keywords) }, options());
}

const hits = (r: any): Hit[] => toSearchHits(r.results || [], options()).map((h) => ({ type: h.type, id: h.id, title: h.title, img: h.img, sub: h.type === 'person' ? h.knownFor || '' : [t(h.type === 'tv' ? 'badge_tv' : 'badge_movie'), h.year, h.rating ? stars(h.rating) : ''].filter(Boolean).join(' · ') }));
export const cineSearch = async (query: string) => hits(await tmdb('/search/multi', { query, include_adult: 'false' }));
/** Films et séries de la semaine, pour un premier centre. */
export const cineTrending = async () => hits(await tmdb('/trending/all/week')).filter((h) => h.type !== 'person');

/** Phrases du site : `cinegraph.why.plays` se lit `cinegraph_why_plays`, valeurs dans l'ordre. */
const say: Translate = (key, values = {}) => {
  const name = key.replace(/\./g, '_');
  const args = Object.keys(values).map((k) => values[k]);
  const text = t(name, ...args);
  return text === name ? t(`${name}_${values.count === 1 ? 'one' : 'other'}`, ...args) : text;
};
export const titleOf = (z: MapZone, m: CineMap) => zoneTitle(say as any, z, m);
export const aboutOf = (z: MapZone, m: CineMap) => zoneDescription(say as any, z, m);
export const chipOf = (i: MapItem) => reasonChip(say as any, i);
export const whyOf = (i: MapItem, m: CineMap) => reasonLines(say as any, i, m).map((l) => l.text);

/** Quatre dernières étapes qui ont mené à la carte affichée ; revenir sur une étape coupe la suite, comme sur le site. */
export const trail = (): string[] => {
  const steps: Center[] = [];
  nav.routes().forEach((r) => {
    if (r.name === 'cinewhy') return;
    const c: Center = r.props.center;
    const at = r.name === 'cinemap' ? steps.findIndex((s) => s.type === c.type && s.id === c.id) : 0;
    if (at >= 0) steps.splice(at);
    if (r.name === 'cinemap') steps.push(c);
  });
  return steps.slice(-4).map((s) => s.title);
};
