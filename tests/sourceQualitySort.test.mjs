import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
      export { isSyncableStorageKey } from './src/utils/syncStorage.ts';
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

test('« Auto » par défaut : la qualité ne change rien', () => {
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

test('une langue non annoncée passe après la langue préférée, avant une langue éteinte', () => {
  setSort('best');
  update((cat) => ({ languageOrder: cat.languageOrder.map((l) => ({ ...l, enabled: l.id === 'vf' })) }));
  assert.deepEqual(sortNexus([
    { url: 'vostfr', label: 'VOSTFR 4K' }, { url: 'x', label: '1080p' }, { url: 'vf', label: 'VF 720p' }, { url: 'multi', label: 'MULTI 480p' },
  ]), ['vf', 'multi', 'x', 'vostfr']);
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

test('qualité maximale : la meilleure sous la limite, sinon la plus basse au-dessus', () => {
  setSort('best');
  mod.setMaxQuality(1080);
  assert.equal(mod.pickAutoSelectedSource(available), 'nexus_hls');
  mod.rememberHeight('mort', 0);
  assert.deepEqual(sortNexus([
    { url: 'mort', label: '1080p' }, { url: '4k', label: '4K' }, { url: '2k', label: '1440p' }, { url: 'x' },
    { url: 'a', label: '720p' }, { url: 'b', label: '1080p' },
  ]), ['b', 'a', 'x', '2k', '4k', 'mort']);
  assert.deepEqual(sortNexus([{ url: 'vostfr', label: 'VOSTFR 1080p' }, { url: 'vf', label: 'VF 2160p' }]), ['vf', 'vostfr']);
});

test('qualité maximale avec « Auto » : seules les sources trop grandes reculent', () => {
  mod.setMaxQuality(1080);
  update((cat) => ({ sourceOrder: [...cat.sourceOrder].sort((a, b) => Number(b.id === 'darkino') - Number(a.id === 'darkino')) }));
  const pick = (...items) => mod.pickAutoSelectedSource(items);
  assert.equal(pick(source('darkino', { quality: '2160p' }), source('mp4', { label: '480p' }), source('nexus_hls', { label: '720p' })), 'nexus_hls');
  assert.equal(pick(source('darkino', { quality: '2160p' })), 'darkino');
  assert.equal(pick(source('darkino', { language: 'VF', quality: '2160p' }), source('mp4', { language: 'VOSTFR', label: '1080p' })), 'darkino');
  mod.setRememberLastPlayer(true);
  mod.setLastPlayer('darkino');
  assert.equal(pick(source('darkino', { quality: '2160p' }), source('mp4', { label: '480p' })), 'mp4');
});

test('un flux à plusieurs hauteurs compte pour celle que la limite laisse lire', () => {
  assert.equal(mod.playedHeight([480, 2160, 1088]), 2160);
  mod.setMaxQuality(1080);
  assert.equal(mod.playedHeight([480, 2160, 1088]), 1088);
  assert.equal(mod.playedHeight([2160, 1440]), 1440);
});

test('la limite reste sur l’appareil et une valeur inconnue est ignorée', () => {
  mod.setMaxQuality(720);
  assert.equal(mod.getMaxQuality(), 720);
  assert.ok([...store.keys()].every((key) => !mod.isSyncableStorageKey(key)));
  store.set('movix_max_quality', '999');
  assert.equal(mod.getMaxQuality(), 0);
});

test('cas partagés avec les applis télé', () => {
  const { order, played } = JSON.parse(readFileSync('tests/fixtures/sources.json', 'utf8'));
  for (const c of order) {
    setSort(c.quality);
    mod.setMaxQuality(c.max);
    const items = c.sources.map(({ id, language, height, dead }) => {
      if (height || dead) mod.rememberHeight(id, dead ? 0 : height);
      return { url: id, language: language === 'UNKNOWN' ? undefined : language };
    });
    assert.deepEqual(sortNexus(items), c.expected, c.name);
  }
  for (const c of played) {
    mod.setMaxQuality(c.max);
    assert.equal(mod.playedHeight(c.heights), c.expected, c.name);
  }
});
