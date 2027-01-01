import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/listes-partagees.json';
import * as shared from '../src/app/lib/sharedLists';
import * as shelves from '../src/app/lib/shelves';
import { keyOf } from '../src/app/lib/tmdb';

const lists = [{ shareCode: 'codea', listName: 'Soirée film', username: 'Camille' }, { shareCode: 'codeb', listName: 'Enfants', username: 'Noé', items: [{ id: 603, type: 'movie', title: 'Matrix' }] }].map(shared.toShared);
for (const c of cases.code) test(c.name, () => same(shared.codeIn(c.text), c.code));
for (const c of cases.search) test(c.name, () => same(shared.matching(lists, c.query).map((l) => l.code), c.codes));
for (const c of cases.order) test(c.name, () => same(shared.catalog(c.lists).map((l) => l.code), c.codes));
for (const c of cases.read)
  test(c.name, () => {
    const l = shared.toShared(c.list);
    same([l.items.length, shared.titles(l).map(keyOf), l.likes], [c.items, c.titles, c.likes]);
    if (c.texts) same([l.name, l.author, l.items[0].title], c.texts);
    shared.matching([l], 'x');
  });
for (const c of cases.images)
  test(c.name, () => {
    const l = shared.toShared({ shareCode: 'abcd', avatar: c.avatar, items: [{ id: 1, type: 'movie', poster_path: c.poster }] });
    same([l.items[0].poster, l.avatar], [c.keptPoster, c.keptAvatar]);
  });
for (const c of cases.copy) test(c.name, () => same(!!shelves.createList(c.list, []), c.copied));
test('Copier une liste garde tous ses titres, dans l’ordre', () => {
  shelves.lists().forEach((x) => shelves.deleteList(x.id));
  const l = shared.toShared(cases.read[0].list);
  shelves.createList(l.name, l.items);
  same(shelves.lists().map((x) => [x.name, x.items.map(keyOf)]), [['Soirée', l.items.map(keyOf)]]);
});
