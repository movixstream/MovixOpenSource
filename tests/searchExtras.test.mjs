import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';
import { build } from 'esbuild';

const store = new Map();
globalThis.window = { localStorage: {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
} };
const { outputFiles } = await build({
  stdin: { contents: "export * from './src/utils/searchExtras.ts'; export * from './src/utils/recentSearches.ts'; export { isSyncableStorageKey } from './src/utils/syncStorage.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'neutral', write: false,
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const cases = JSON.parse(readFileSync(new URL('./fixtures/recherche.json', import.meta.url)));
beforeEach(() => store.clear());

test('sagas et personnes : mêmes cas que les télés', () => {
  for (const c of cases.people) assert.deepEqual(mod.matchingPeople(c.query, c.found).map((p) => p.id), c.ids, c.name);
  for (const c of cases.job) assert.equal(mod.personJob(c.person), c.job, c.name);
  for (const c of cases.sagaIds) assert.deepEqual(mod.matchingSagaIds(c.found), c.ids, c.name);
  for (const c of cases.sagaAdult) assert.equal(mod.hasAdultFilm(c.films), c.adult, c.name);
  for (const c of cases.sagaShown) assert.equal(mod.isSagaShown(c.posters.map((poster_path) => ({ poster_path }))), c.shown, c.name);
});

test('recherches récentes : huit au plus, sans doublon, une liste par profil, jamais envoyées', () => {
  store.set('selected_profile_id', 'p1');
  for (let i = 0; i < 10; i++) mod.rememberSearch(`film ${i}`);
  mod.rememberSearch('  Film   5 ');
  mod.rememberSearch('  ');
  assert.deepEqual(mod.readRecentSearches(), ['Film 5', 'film 9', 'film 8', 'film 7', 'film 6', 'film 4', 'film 3', 'film 2']);
  assert.equal(mod.isSyncableStorageKey('recent_searches_p1'), false);
  store.set('selected_profile_id', 'p2');
  assert.deepEqual(mod.readRecentSearches(), []);
  store.set('recent_searches_p2', '{abîmé');
  assert.deepEqual(mod.readRecentSearches(), []);
});
