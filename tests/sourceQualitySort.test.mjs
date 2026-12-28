import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { build } from 'esbuild';

// Tri des sources par qualité (MovixOpenSource#16).

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.window = Object.assign(new EventTarget(), { localStorage: globalThis.localStorage });

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/utils/sourceAutoSelect.ts';
      export * from './src/utils/sourcePriorityPrefs.ts';
      export * from './src/utils/lastPlayerPref.ts';
      export * from './src/utils/sourceQuality.ts';
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
});
const mod = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

const KEY = 'settings_source_priority_prefs';
const update = (edit) => mod.updateCategory('moviesTv', (cat) => ({ ...cat, ...edit(cat) }));
const setSort = (qualitySort) => update(() => ({ qualitySort }));
const currentSort = () => mod.getSourcePriorityPrefs().categories.moviesTv.qualitySort;
const source = (id, ...items) => ({ id, hasData: true, items });
const available = [
  { id: 'fstream', hasData: true },
  source('darkino', { url: 'd', quality: '2160p' }),
  source('mp4', { url: 'm', label: '480p' }),
  source('nexus_hls', { url: 'n', label: 'Lecteur 1080p' }),
];
const sortNexus = (items) => mod.sortHostersByPriority(
  items.map((item) => ({ type: 'unknown', ...item })),
  { category: 'moviesTv', topLevel: 'nexus_hls' },
).map((item) => item.url);

beforeEach(() => store.clear());

test('« Mon ordre » par défaut : la qualité ne change rien', () => {
  assert.equal(currentSort(), 'manual');
  assert.equal(mod.pickAutoSelectedSource(available), 'nexus_hls');
  assert.deepEqual(sortNexus([{ url: 'a', label: '480p' }, { url: 'b', label: '1080p' }]), ['a', 'b']);
});

test('la meilleure ou la plus basse est lancée, une qualité inconnue passe après', () => {
  setSort('best');
  assert.equal(mod.pickAutoSelectedSource(available), 'darkino');
  assert.deepEqual(sortNexus([{ url: 'x' }, { url: 'a', label: '480p' }, { url: 'b', label: '1080p' }]), ['b', 'a', 'x']);
  setSort('lowest');
  assert.equal(mod.pickAutoSelectedSource(available), 'mp4');
  assert.deepEqual(sortNexus([{ url: 'x' }, { url: 'b', label: '1080p' }, { url: 'a', label: '480p' }]), ['a', 'b', 'x']);
});

test('à qualité égale, l’ordre enregistré départage', () => {
  setSort('best');
  assert.equal(mod.pickAutoSelectedSource([
    source('darkino', { quality: '1080p' }), source('nexus_hls', { label: '1080p' }),
  ]), 'nexus_hls');
});

test('la hauteur mesurée prime sur le libellé, un lien illisible passe après', () => {
  setSort('best');
  mod.rememberHeight('faux-4k', 480);
  mod.rememberHeight('mort', 0);
  assert.deepEqual(sortNexus([
    { url: 'mort', label: '2160p' }, { url: 'faux-4k', label: '4K' }, { url: 'vrai', label: '720p' },
  ]), ['vrai', 'faux-4k', 'mort']);
});

test('la langue préférée passe avant la qualité, MULTI convient toujours', () => {
  setSort('best');
  assert.deepEqual(sortNexus([
    { url: 'vostfr', label: 'VOSTFR 2160p' }, { url: 'vo', language: 'VO', label: '2160p' },
    { url: 'vf', label: 'VF 720p' }, { url: 'multi', language: 'MULTI', label: '1080p' },
  ]), ['multi', 'vf', 'vostfr', 'vo']);
  assert.equal(mod.pickAutoSelectedSource([
    source('darkino', { language: 'VOSTFR', quality: '2160p' }), source('mp4', { language: 'Français', label: '720p' }),
  ]), 'mp4');
});

test('une source éteinte n’est jamais lancée, une source épinglée ne passe plus devant', () => {
  setSort('best');
  mod.pinSource('mp4');
  assert.equal(mod.pickAutoSelectedSource(available), 'darkino');
  update((cat) => ({ sourceOrder: cat.sourceOrder.map((e) => (e.id === 'darkino' ? { ...e, enabled: false } : e)) }));
  assert.equal(mod.pickAutoSelectedSource(available), 'nexus_hls');
});

test('le dernier lecteur mémorisé passe avant la qualité', () => {
  setSort('best');
  mod.setRememberLastPlayer(true);
  mod.setLastPlayer('mp4');
  assert.equal(mod.pickAutoSelectedSource(available), 'mp4');
});

test('le choix est relu, remis à zéro par « Reset », et une valeur inconnue est ignorée', () => {
  setSort('lowest');
  assert.equal(currentSort(), 'lowest');
  const snapshot = mod.resetMoviesTvSources();
  assert.equal(currentSort(), 'manual');
  mod.restoreMoviesTv(snapshot);
  assert.equal(currentSort(), 'lowest');
  store.set(KEY, store.get(KEY).replace('"lowest"', '"autre"'));
  assert.equal(currentSort(), 'manual');
});
