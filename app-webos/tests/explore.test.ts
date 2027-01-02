import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/explorer.json';
import films from '../../tests/fixtures/alertes-films.json';
import series from '../../tests/fixtures/alertes-series.json';
import * as explore from '../src/app/lib/explore';
import { getSagaRating, getSagaYears, sagaOrder, stripSagaSuffix } from '../../src/utils/sagaInfo';
import { airingShows, hasLatinTitle, releaseRegion } from '../../src/utils/calendarRules';
import * as store from '../src/app/lib/store';

const fill = (values: { [key: string]: string }) => {
  Object.keys(store.all()).forEach((k) => store.set(k, null, true));
  Object.keys(values).forEach((k) => store.set(k, values[k], true));
};
const checks: { [rule: string]: (c: any) => void } = {
  discover: (c) => {
    const spec = explore.discover(c.filter, new Date(c.now));
    same([spec.path, spec.params], [c.path, c.params]);
  },
  withType: (c) => same(explore.withType(c.filter, c.type).genres, c.genres),
  sagaOrder: (c) => same(sagaOrder<any>(c.parts).map((x) => x.id), c.ids),
  sagaName: (c) => same(stripSagaSuffix(c.full), c.shown),
  sagaFacts: (c) => {
    const parts = c.films.map((f: any) => ({ release_date: f.date, vote_average: f.rating }));
    same([getSagaYears(parts), getSagaRating(parts)], [c.years, c.rating]);
  },
  sagaProgress: (c) => {
    fill(c.values);
    same(explore.sagaProgress(c.films, new Date(c.now)), { watched: c.watched, next: c.next });
  },
  calendar: (c) =>
    same(
      explore.calendar<any>(c.lists, c.from, c.to).map((d) => ({
        day: d.day,
        ids: d.events.map((e) => e.id),
        ...(d.events.some((e) => e.episode) && { episodes: d.events.map((e) => [e.episode, e.last].filter(Boolean)) }),
      })),
      c.days,
    ),
  followedShows: (c) => {
    fill(c.values);
    same(explore.followedShows(), c.ids);
  },
  alertEvents: (c) => {
    fill(c.values);
    same(explore.alertEvents().map(({ day, id, season, episode }) => ({ day, id, season, episode })), c.events);
  },
  pages: (c) => same(['topten', 'sagas', 'calendar', 'surprise', 'cinegraph', 'shared', 'year', 'requests'].filter((p) => explore.shows(p, c.age)), c.pages),
  lucky: (c) => {
    const r = explore.lucky<any>(c.pages.map((p: any) => p && p.map((i: any) => ({ poster: i.backdrop || i.bare ? null : '/p.jpg', backdrop: null, ...i, type: 'movie' }))));
    same([r.pool.map((i) => i.id), r.error], [c.ids, c.error]);
  },
  filterGenres: (c) => same(explore.GENRES[c.type as 'movie' | 'tv'].slice().sort((a, b) => a - b), c.ids),
  region: (c) => same(releaseRegion(c.language), c.region),
  airingShows: (c) => same(airingShows(c.today, c.week, c.airing, c.known), c.ids),
  readableTitle: (c) => same(hasLatinTitle(c.title), c.readable),
  animeReleases: (c) =>
    same(explore.animeEvents(c.entries, c.from, c.to).map(({ day, type, id, time, label, lang, delayed, estimated }) => ({ day, type, id, time, label, lang, delayed, estimated })), c.events),
  toggleAlert: (c) => same(explore.toggleAlert(c.before, c.show, c.season, c.episode, c.airDate, new Date(c.now)), c.after),
  dueAlerts: (c) => {
    const r = explore.dueAlerts(c.alerts, new Date(c.now));
    same([r.due.map((a) => a.airDate), Object.keys(r.next)], [c.due, c.kept]);
  },
};
for (const rule of Object.keys(checks)) for (const c of (cases as any)[rule]) test(c.name, () => checks[rule](c));
for (const c of [...films.rappels, ...series.rappels])
  test(c.nom, () => {
    const r = explore.dueAlerts<any>(c.alerts as any, new Date(c.now), c.fresh);
    same([r.due.map((a) => a.id), Object.keys(r.next)], [c.due, c.kept]);
  });
test('« M’alerter » : posée avec la sortie et le délai choisis, au calendrier, puis retirée', () => {
  fill({});
  explore.addMovieAlert({ id: 5, title: 'Film' }, 'cinema', '2027-03-01', 7, new Date('2027-01-10T12:00:00.000Z'));
  same(explore.movieAlerts(), { movie_5: { id: 'movie_5', movieId: 5, title: 'Film', release: 'cinema', airDate: '2027-03-01', notifyBeforeDays: 7, createdAt: '2027-01-10T12:00:00.000Z', dismissed: false } });
  same(explore.alertEvents(), [{ day: '2027-03-01', type: 'movie', id: 5, kind: 'cinema', mine: true }]);
  explore.removeMovieAlert(5);
  same(explore.movieAlerts(), {});
});
