import assert from 'node:assert/strict';
import test from 'node:test';
import { serverStorageWrites } from '../src/components/profile/watchMarks.ts';
import { computeObjectPatch, computeSyncOps, splitObjectDelta } from '../src/utils/syncOps.ts';
import { sourceEffect } from './helpers/sourceFunction.mjs';

// Reproduit le contrôle de marque des méthodes natives de Storage : appelées
// sur autre chose qu'un vrai Storage, elles lèvent « Illegal invocation ».
const createStorageClass = () => {
  const brand = new WeakSet<object>();
  const check = (target: unknown): Map<string, string> => {
    if (!target || typeof target !== 'object' || !brand.has(target)) throw new TypeError('Illegal invocation');
    return (target as { data: Map<string, string> }).data;
  };
  class FakeStorage {
    data = new Map<string, string>();
    constructor() { brand.add(this); }
    get length() { return check(this).size; }
    key(index: number) { return [...check(this).keys()][index] ?? null; }
    getItem(key: string) { return check(this).get(key) ?? null; }
    setItem(key: string, value: string) { check(this).set(key, String(value)); }
    removeItem(key: string) { check(this).delete(key); }
    clear() { check(this).clear(); }
  }
  return FakeStorage;
};

test('le patch de synchronisation écrit dans le vrai Storage quand une extension remplace localStorage', () => {
  const FakeStorage = createStorageClass();
  const real = new FakeStorage();
  real.setItem('pending_auth_action', 'login');
  real.setItem('theme', 'dark');

  // Le global `localStorage` est relu à chaque appel, comme dans le navigateur.
  let current: object = real;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => current });
  const noop = () => {};
  const listeners = { addEventListener: noop, removeEventListener: noop };
  try {
    const cleanup = sourceEffect('src/App.tsx', 'syncDiag.removeItemIntercepted', {
      window: { ...listeners, localStorage: real, dispatchEvent: noop },
      document: listeners,
      navigator: { userAgent: 'Mozilla/5.0 Chrome/154.0.0.0' },
      Storage: FakeStorage,
      BroadcastChannel: undefined,
      setInterval: () => 0,
      clearInterval: noop,
      isProfileDataLoadingRef: { current: true },
      debugAppLog: noop,
    })();

    // Extension installée après le patch : son objet délègue au vrai Storage
    // en rappelant les méthodes du prototype (GlitchTip FRONTEND-F1, F4).
    current = {
      getItem: (key: string) => FakeStorage.prototype.getItem.call(real, key),
      setItem: (key: string, value: string) => FakeStorage.prototype.setItem.call(real, key, value),
      removeItem: (key: string) => FakeStorage.prototype.removeItem.call(real, key),
      clear: () => FakeStorage.prototype.clear.call(real),
    };
    const extension = current as InstanceType<typeof FakeStorage>;

    assert.doesNotThrow(() => extension.removeItem('pending_auth_action'));
    assert.equal(real.getItem('pending_auth_action'), null);
    assert.doesNotThrow(() => extension.setItem('selected_profile_id', '42'));
    assert.equal(real.getItem('selected_profile_id'), '42');
    assert.doesNotThrow(() => extension.clear());
    assert.equal(real.length, 0);

    cleanup();
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

// Onglet rouvert : les « Vu » changés sur un autre appareil arrivent, sans être
// renvoyés au serveur, et jamais par-dessus un changement d'ici pas encore parti.
test('retour sur l’onglet : les « Vu » du serveur remplacent ceux d’ici, sauf changement en attente', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const FakeStorage = createStorageClass();
  const storage = new FakeStorage();
  for (const [key, value] of Object.entries({ selected_profile_id: 'p1', auth_token: 't', watched_movie: '[{"id":1}]', watched_tv: '[]' })) storage.setItem(key, value);
  const listeners = new Map<string, () => void>();
  const posts: unknown[] = [];
  let gets = 0;
  const noop = () => {};
  const document = { visibilityState: 'visible', addEventListener: (name: string, run: () => void) => listeners.set(name, run), removeEventListener: noop };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const cleanup = sourceEffect('src/App.tsx', 'syncDiag.removeItemIntercepted', {
    window: { localStorage: storage, addEventListener: noop, removeEventListener: noop, dispatchEvent: noop },
    document,
    navigator: { userAgent: 'Chrome' },
    Storage: FakeStorage,
    BroadcastChannel: undefined,
    setInterval: () => 0,
    clearInterval: noop,
    isProfileDataLoadingRef: { current: false },
    suppressSyncRef: { current: false },
    generalOpsRef: { current: [] as unknown[] },
    progressOpsMapRef: { current: new Map() },
    isSyncableStorageKey: (key: string) => key.startsWith('watched_'),
    isProgressKey: () => false,
    SYNC_OUTBOX_STORAGE_KEY: 'outbox',
    MAX_SYNC_OPS_PER_REQUEST: 200,
    API_URL: '',
    location: { pathname: '/' },
    getUserInfo: () => ({ type: 'bip39', id: 'u', profileId: 'p1' }),
    readLocalStorage: (key: string) => storage.getItem(key),
    replayOutboxIfAny: async () => {},
    serverStorageWrites: (_keys: string[], read: (key: string) => string | null, data: unknown) => serverStorageWrites([...storage.data.keys()], read, data),
    serverMarkWrites: () => ({}),
    leftWatchlistWrites: () => ({}),
    computeObjectPatch,
    computeSyncOps,
    axios: {
      get: async () => { gets++; return { data: { data: { watched_movie: '[{"id":2}]' } } }; },
      post: async (_url: string, body: unknown) => { posts.push(body); return { data: {} }; },
    },
    debugAppLog: noop,
  })();
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const back = async () => { listeners.get('visibilitychange')?.(); await settle(); };
  try {
    await back(); // moins d'une minute : rien
    assert.equal(gets, 0);

    t.mock.timers.setTime(61_000);
    storage.setItem('watched_movie', '[{"id":1},{"id":3}]'); // pas encore envoyé
    await back();
    assert.equal(gets, 0);
    t.mock.timers.tick(1_000);
    await settle();
    assert.equal(posts.length, 1);

    t.mock.timers.setTime(200_000);
    await back();
    assert.equal(gets, 1);
    assert.equal(storage.getItem('watched_movie'), '[{"id":2}]');
    assert.equal(storage.getItem('watched_tv'), null);
    t.mock.timers.tick(2_000);
    await settle();
    assert.equal(posts.length, 1);
  } finally {
    cleanup();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test('splitObjectDelta : au plus 200 changements par envoi, aucun perdu', () => {
  const set = Object.fromEntries(Array.from({ length: 250 }, (_, index) => [`S1E${index}`, true]));
  const parts = splitObjectDelta({ set, remove: ['S2E1'] });
  assert.deepEqual(parts.map((part) => Object.keys(part.set).length + part.remove.length), [200, 51]);
  assert.deepEqual(Object.assign({}, ...parts.map((part) => part.set)), set);
  assert.deepEqual(parts.flatMap((part) => part.remove), ['S2E1']);
});
