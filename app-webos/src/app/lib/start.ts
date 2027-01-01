import { Target } from '../player/controller';
import { releasing, scheduled, t } from './i18n';
import * as library from './library';
import * as nav from './nav';
import { episodes, tmdb } from './tmdb';

/** Au-delà, la lecture part sans la question. */
const WAIT_MS = 1500;
/** Jour de sortie ; vide s'il est inconnu, ou si la lecture est déjà commencée. */
async function releaseDay({ type, id, season, episode, animeMode }: Target): Promise<string> {
  const p = library.progress(library.progressKey(type, id, season, episode));
  if ((p && p.position > 0) || animeMode) return '';
  if (type === 'movie') return (await tmdb(`/movie/${id}`)).release_date || '';
  const ep = (await episodes(id, season || 1)).filter((e) => e.number === episode)[0];
  return (ep && ep.airDate) || '';
}
/** Lance la lecture ; pas encore sorti, on demande d'abord, comme sur le site. [day] : jour de sortie, si l'écran le connaît. */
export async function start(target: Target, day?: string): Promise<void> {
  const from = nav.top();
  if (day === undefined) {
    const late = new Promise<string>((ok) => setTimeout(() => ok(''), WAIT_MS));
    day = await Promise.race([releaseDay(target).catch(() => ''), late]);
    // Écran quitté, ou deuxième appui sur OK.
    if (nav.top() !== from) return;
  }
  const movie = target.type === 'movie';
  const when = movie ? releasing(day) : scheduled(day);
  const play = () => nav.open('player', { target });
  if (!when) return play();
  nav.open('ask', {
    title: t(movie ? 'upcoming_movie_title' : 'upcoming_title'),
    body: t('upcoming_body', when),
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
