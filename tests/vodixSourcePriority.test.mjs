import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

// Vodix se classe comme les autres sources (MovixOpenSource#19) : en tête par
// défaut, mais une source épinglée, désactivée ou retenue passe devant.

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const events = new EventTarget();
globalThis.window = {
  localStorage: globalThis.localStorage,
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events),
};
globalThis.CustomEvent ??= class extends Event {};

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/utils/sourceAutoSelect.ts';
      export * from './src/utils/sourcePriorityPrefs.ts';
      export * from './src/utils/lastPlayerPref.ts';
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

const STORAGE_KEY = 'settings_source_priority_prefs';
const both = [
  { id: 'vodix', hasData: true },
  { id: 'fstream', hasData: true },
];

/** Réglages enregistrés avant l'arrivée de Vodix dans la liste (schéma v4). */
const storeV4 = (edit = (prefs) => prefs) => {
  const prefs = mod.buildDefaults();
  const moviesTv = prefs.categories.moviesTv;
  moviesTv.sourceOrder = moviesTv.sourceOrder.filter((entry) => entry.id !== 'vodix');
  store.set(STORAGE_KEY, JSON.stringify(edit({ ...prefs, version: 4 })));
};

test('par défaut, Vodix est choisi en premier', () => {
  store.clear();
  assert.equal(mod.getSourcePriorityPrefs().categories.moviesTv.sourceOrder[0].id, 'vodix');
  assert.equal(mod.pickAutoSelectedSource(both), 'vodix');
});

test('sans vidéo Vodix, la source suivante est prise', () => {
  store.clear();
  assert.equal(mod.pickAutoSelectedSource([{ id: 'vodix', hasData: false }, both[1]]), 'fstream');
});

test('une source épinglée passe devant Vodix', () => {
  store.clear();
  mod.pinSource('fstream');
  assert.equal(mod.pickAutoSelectedSource(both), 'fstream');
  mod.unpinSource();
  assert.equal(mod.pickAutoSelectedSource(both), 'vodix');
});

test('Vodix désactivé n’est plus choisi tout seul', () => {
  store.clear();
  mod.updateCategory('moviesTv', (cat) => ({
    ...cat,
    sourceOrder: cat.sourceOrder.map((entry) => (
      entry.id === 'vodix' ? { ...entry, enabled: false } : entry
    )),
  }));
  assert.equal(mod.pickAutoSelectedSource(both), 'fstream');
});

test('le dernier lecteur retenu passe devant Vodix', () => {
  store.clear();
  mod.setRememberLastPlayer(true);
  mod.setLastPlayer('fstream');
  assert.equal(mod.pickAutoSelectedSource(both), 'fstream');
  mod.setLastPlayer('vodix');
  assert.equal(mod.getLastPlayer(), 'vodix');
  assert.equal(mod.pickAutoSelectedSource(both), 'vodix');
});

test('réglages v4 : Vodix entre en tête, pas en fin de liste', () => {
  store.clear();
  storeV4((prefs) => {
    const order = prefs.categories.moviesTv.sourceOrder;
    const fstream = order.find((entry) => entry.id === 'fstream');
    prefs.categories.moviesTv.sourceOrder = [fstream, ...order.filter((entry) => entry !== fstream)];
    return prefs;
  });
  const order = mod.getSourcePriorityPrefs().categories.moviesTv.sourceOrder.map((entry) => entry.id);
  assert.deepEqual(order.slice(0, 2), ['vodix', 'fstream']);
  assert.equal(order.filter((id) => id === 'vodix').length, 1);
});

test('réglages v4 avec une source épinglée : elle reste première', () => {
  store.clear();
  storeV4((prefs) => {
    const moviesTv = prefs.categories.moviesTv;
    const snapshot = moviesTv.sourceOrder;
    const fstream = snapshot.find((entry) => entry.id === 'fstream');
    moviesTv.sourceOrder = [fstream, ...snapshot.filter((entry) => entry !== fstream)];
    moviesTv.pinnedSource = { id: 'fstream', snapshot };
    return prefs;
  });
  const moviesTv = mod.getSourcePriorityPrefs().categories.moviesTv;
  assert.deepEqual(moviesTv.sourceOrder.slice(0, 2).map((entry) => entry.id), ['fstream', 'vodix']);
  assert.equal(moviesTv.pinnedSource.snapshot[0].id, 'vodix');
  assert.equal(mod.pickAutoSelectedSource(both), 'fstream');
});

test('animés : l’ancien ordre par défaut devient celui des télés, un ordre choisi reste', () => {
  const read = (hosterOrder) => {
    const prefs = mod.buildDefaults();
    prefs.version = 5;
    prefs.categories.anime.hosterOrder = hosterOrder;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    return mod.getSourcePriorityPrefs().categories.anime.hosterOrder;
  };
  const tv = ['voe', 'vidmoly', 'uqload', 'sibnet', 'seekstreaming', 'smoothpre', 'minochinos'];
  assert.deepEqual(read(['vidmoly', 'sibnet', 'smoothpre', 'seekstreaming', 'minochinos', 'voe', 'uqload']), tv);
  assert.deepEqual(read(['vidmoly', 'sibnet', 'smoothpre', 'seekstreaming', 'minochinos']), tv);
  const chosen = ['sibnet', 'vidmoly', 'smoothpre', 'seekstreaming', 'minochinos', 'voe', 'uqload'];
  assert.deepEqual(read(chosen), chosen);
  store.clear();
});
