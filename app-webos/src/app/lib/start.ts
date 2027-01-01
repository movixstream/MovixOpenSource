import { exactAirTime, needsAirTime } from '../../../../src/utils/episodeDates';
import { localDay } from '../../../../src/utils/tvSeasons';
import { Target } from '../player/controller';
import { airing, releasing, scheduled, t } from './i18n';
import * as library from './library';
import * as nav from './nav';
import { getJson } from './service';
import { episodes, tmdb } from './tmdb';

/** Au-delà, la lecture part sans la question. */
const WAIT_MS = 1500;
const TVMAZE = 'https://api.tvmaze.com';
/** Lecture déjà commencée, ou numéros d'anime-sama, que ni TMDB ni TVmaze ne connaissent. */
function asksNothing({ type, id, season, episode, animeMode }: Target): boolean {
  const p = library.progress(library.progressKey(type, id, season, episode));
  return (!!p && p.position > 0) || !!animeMode;
}
/** Jour de sortie ; vide s'il est inconnu. */
async function releaseDay({ type, id, season, episode }: Target): Promise<string> {
  if (type === 'movie') return (await tmdb(`/movie/${id}`)).release_date || '';
  const ep = (await episodes(id, season || 1)).filter((e) => e.number === episode)[0];
  return (ep && ep.airDate) || '';
}
/** Instant exact de sortie, si TVmaze le connaît et parle bien du même épisode que TMDB ([day]). */
async function airTime({ id, season, episode }: Target, day: string): Promise<number | null> {
  const ids = await tmdb(`/tv/${id}/external_ids`);
  const query = /^tt\d+$/.test(ids.imdb_id || '') ? `imdb=${ids.imdb_id}` : ids.tvdb_id ? `thetvdb=${ids.tvdb_id}` : '';
  if (!query) return null;
  const show = await getJson(`${TVMAZE}/lookup/shows?${query}`);
  const ep = await getJson(`${TVMAZE}/shows/${show.id}/episodebynumber?season=${season}&number=${episode}`);
  return ep.airdate === day ? exactAirTime(ep) : null;
}
/** Phrase qui dit quand l'épisode sort ; vide s'il est sorti. */
async function when(target: Target, known?: string): Promise<string> {
  if (known === undefined && asksNothing(target)) return '';
  const end = Date.now() + WAIT_MS;
  const within = <T>(work: Promise<T>, none: T): Promise<T> =>
    Promise.race([work.catch(() => none), new Promise<T>((ok) => setTimeout(() => ok(none), Math.max(0, end - Date.now())))]);
  const day = known === undefined ? await within(releaseDay(target), '') : known;
  if (target.type === 'movie') return releasing(day);
  if (!needsAirTime(day, localDay()) || asksNothing(target)) return scheduled(day);
  const instant = await within(airTime(target, day), null);
  return instant === null ? scheduled(day) : airing(instant);
}
/** Lance la lecture ; pas encore sorti, on demande d'abord, comme sur le site. [day] : jour de sortie, si l'écran le connaît. */
export async function start(target: Target, day?: string): Promise<void> {
  const from = nav.top();
  const said = await when(target, day);
  // Écran quitté, ou deuxième appui sur OK.
  if (nav.top() !== from) return;
  const movie = target.type === 'movie';
  const play = () => nav.open('player', { target });
  if (!said) return play();
  nav.open('ask', {
    title: t(movie ? 'upcoming_movie_title' : 'upcoming_title'),
    body: t('upcoming_body', said),
    actions: [
      { label: t('list_cancel'), onOk: () => nav.close() },
      {
        label: t('upcoming_continue'),
        onOk: () => {
          nav.close();
          play();
        },
      },
    ],
  });
}
