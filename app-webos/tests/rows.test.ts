import './setup';
import { deepStrictEqual as same, ok, strictEqual } from 'node:assert';
import { test } from 'node:test';
import tasteCases from '../../tests/fixtures/recommandations.json';
import { christmasQuery, DEFAULT_CHRISTMAS_MOOD } from '../../src/utils/christmasSpecial';
import { DEFAULT_HALLOWEEN_MOOD, halloweenQuery } from '../../src/utils/halloweenSpecial';
import { tastesOn, toTastes } from '../src/app/lib/members';
import { groupRow, inSeason, PAGES, ROWS } from '../src/app/lib/rows';
import * as store from '../src/app/lib/store';

for (const c of tasteCases.groups as any[])
  test(c.name, () => {
    const found = toTastes(c.answer);
    const ids = (items: Array<{ type: string; id: number }>) => items.map((i) => `${i.type}:${i.id}`);
    for (const kind of ['because', 'genres']) same(found[kind].map((g) => ({ key: g.key, title: g.name, items: ids(g.items) })), c[kind]);
    same(ids(found.also[0].items), c.also);
  });
for (const c of tasteCases.enabled as any[])
  test(c.name, () => {
    Object.keys(c.values).forEach((k) => store.set(k, c.values[k], true));
    strictEqual(tastesOn(), c.enabled);
    Object.keys(c.values).forEach((k) => store.set(k, null, true));
  });
test('rangées communes : 17 sur l\'accueil avec « Reprendre », une seule de saison, titre de groupe', () => {
  strictEqual(inSeason(PAGES.home, 12).length + 1, 17);
  same(inSeason(PAGES.home, 10).filter((id) => ROWS[id].month), ['halloween']);
  same(inSeason(PAGES.home, 6).filter((id) => ROWS[id].month), []);
  const g = groupRow(ROWS['parce-que'], 'movie-1', 'Dune');
  same([g.id, g.fr, g.en], ['parce-que:movie-1', 'Parce que tu as regardé Dune', 'Because you watched Dune']);
  for (const page of Object.keys(PAGES)) for (const id of PAGES[page]) ok(ROWS[id], id);
});
test('Noël et Halloween : mêmes demandes que les ambiances d\'office du site', () => {
  const wanted = (q: any) => Object.keys(q).filter((k) => ['language', 'page', 'include_adult', 'primary_release_date.lte'].indexOf(k) < 0).reduce((o: any, k) => ({ ...o, [k]: String(q[k]) }), {});
  const own = (id: string) => { const { 'primary_release_date.lte': _date, ...rest } = ROWS[id].params; return rest; };
  same(own('noel'), wanted(christmasQuery(DEFAULT_CHRISTMAS_MOOD, 'fr-FR', 1)));
  same(own('halloween'), wanted(halloweenQuery(DEFAULT_HALLOWEEN_MOOD, 'fr-FR', 1)));
});
