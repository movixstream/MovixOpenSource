import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/listes.json';
import * as shelves from '../src/app/lib/shelves';
import * as store from '../src/app/lib/store';

const start = (values: { [key: string]: any }) => {
  Object.keys(store.all()).forEach((k) => store.set(k, null, true));
  Object.keys(values).forEach((k) => values[k] !== null && store.setJson(k, values[k]));
};
for (const c of cases.entries as any[])
  test(c.name, () => {
    start(c.values);
    same(shelves.entries(c.shelf), c.expected);
  });
for (const c of cases.toggle as any[])
  test(c.name, () => {
    start({ [c.key]: c.before });
    shelves.toggle(c.shelf, c.item, new Date(c.now));
    same(store.json(c.key, null), c.expected);
  });
for (const c of cases.lists as any[])
  test(c.name, () => {
    start({ custom_lists: c.before });
    same(shelves.lists(), c.expected);
  });
const edits: { [rule: string]: (c: any) => void } = {
  toggleInList: (c) => shelves.toggleInList(c.list, c.item, new Date(c.now)),
  createList: (c) => shelves.createList(c.input, c.items || c.item || undefined, new Date(c.now)),
  renameList: (c) => shelves.renameList(c.list, c.input),
  deleteList: (c) => shelves.deleteList(c.list),
};
for (const rule of Object.keys(edits))
  for (const c of (cases as any)[rule])
    test(c.name, () => {
      start({ custom_lists: c.before });
      edits[rule](c);
      same(store.json('custom_lists', null), c.expected);
    });
