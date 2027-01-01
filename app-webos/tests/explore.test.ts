import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/explorer.json';
import * as explore from '../src/app/lib/explore';
import { getSagaRating, getSagaYears, stripSagaSuffix } from '../../src/utils/sagaInfo';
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
  sagaOrder: (c) => same(explore.sagaOrder<any>(c.parts).map((x) => x.id), c.ids),
  sagaName: (c) => same(stripSagaSuffix(c.full), c.shown),
  sagaFacts: (c) => {
    const parts = c.films.map((f: any) => ({ release_date: f.date, vote_average: f.rating }));
    same([getSagaYears(parts), getSagaRating(parts)], [c.years, c.rating]);
  },
  sagaProgress: (c) => {
    fill(c.values);
    same(explore.sagaProgress(c.films, new Date(c.now)), { watched: c.watched, next: c.next });
  },
  calendar: (c) => same(explore.calendar<any>(c.lists, c.from, c.to).map((d) => ({ day: d.day, ids: d.events.map((e) => e.id) })), c.days),
  followedShows: (c) => {
    fill(c.values);
    same(explore.followedShows(), c.ids);
  },
  pages: (c) => same(['topten', 'sagas', 'calendar', 'surprise', 'cinegraph', 'shared', 'year', 'requests'].filter((p) => explore.shows(p, c.age, c.linked)), c.pages),
  toggleAlert: (c) => same(explore.toggleAlert(c.before, c.show, c.season, c.episode, c.airDate, new Date(c.now)), c.after),
  dueAlerts: (c) => {
    const r = explore.dueAlerts(c.alerts, new Date(c.now));
    same([r.due.map((a) => a.airDate), Object.keys(r.next)], [c.due, c.kept]);
  },
};
for (const rule of Object.keys(checks)) for (const c of (cases as any)[rule]) test(c.name, () => checks[rule](c));
