import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { isSyncableStorageKey, MAX_SYNC_OPS_PER_REQUEST, SYNC_OUTBOX_STORAGE_KEY, SYNC_RETRY_MS } from '../src/utils/syncStorage.ts';
import { endSession, sendPendingSync } from '../src/utils/accountAuth.ts';
import { computeObjectPatch, computeSyncOps, isRefused } from '../src/utils/syncOps.ts';
import deconnexion from './fixtures/deconnexion.json' with { type: 'json' };
import { sourceEffect, sourceFunction } from './helpers/sourceFunction.mjs';

type Op = { op: string; key: string; value?: { id: number } };

// Vrai code de synchronisation du site, face à un serveur qu'on peut couper.
const setup = (t: { mock: typeof import('node:test').mock }) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  class FakeStorage {
    data = new Map<string, string>();
    get length() { return this.data.size; }
    key(index: number) { return [...this.data.keys()][index] ?? null; }
    getItem(key: string) { return this.data.get(key) ?? null; }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
    removeItem(key: string) { this.data.delete(key); }
    clear() { this.data.clear(); }
  }
  const storage = new FakeStorage();
  for (const [key, value] of Object.entries({ selected_profile_id: 'p1', auth_token: 't', user_id: 'u', resolved_user_type: 'bip39' })) storage.setItem(key, value);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

  const server = { status: 200, mute: false, onRefusal: () => {}, received: [] as Op[], largest: 0 };
  const axios = {
    get: async () => ({ data: {} }),
    post: async (_url: string, body: { ops: Op[] }) => {
      if (server.mute) await new Promise(() => {});
      if (server.status === 401) server.onRefusal();
      if (server.status !== 200) throw Object.assign(new Error('refus'), server.status ? { response: { status: server.status, data: server.status === 401 ? { error: 'Unauthorized' } : {} } } : {});
      server.largest = Math.max(server.largest, body.ops.length);
      server.received.push(...body.ops);
      return { data: {} };
    },
  };
  const isPermanentSyncError = sourceFunction('src/context/ProfileContext.tsx', 'isPermanentSyncError', { isRefused });
  const replayOutboxIfAny = sourceFunction('src/context/ProfileContext.tsx', 'replayOutboxIfAny', {
    axios, isPermanentSyncError, isSyncableStorageKey, MAX_SYNC_OPS_PER_REQUEST, SYNC_OUTBOX_STORAGE_KEY,
    SYNC_OUTBOX_MAX_AGE_MS: 7 * 24 * 3600 * 1000, API_URL: '',
    isSyncOutboxPayload: sourceFunction('src/context/ProfileContext.tsx', 'isSyncOutboxPayload'),
  });
  const events = new Map<string, () => void>();
  const noop = () => {};
  const fakeWindow = { localStorage: storage, addEventListener: (name: string, run: () => void) => events.set(name, run), removeEventListener: noop, dispatchEvent: noop };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
  const cleanup = sourceEffect('src/App.tsx', 'syncDiag.removeItemIntercepted', {
    window: fakeWindow,
    document: { visibilityState: 'visible', addEventListener: noop, removeEventListener: noop },
    navigator: { userAgent: 'Chrome' },
    Storage: FakeStorage,
    BroadcastChannel: undefined,
    setInterval: () => 0,
    clearInterval: noop,
    isProfileDataLoadingRef: { current: false },
    suppressSyncRef: { current: false },
    generalOpsRef: { current: [] },
    progressOpsMapRef: { current: new Map() },
    isProgressKey: () => false,
    API_URL: '',
    location: { pathname: '/' },
    getUserInfo: () => ({ type: 'bip39', id: 'u', profileId: 'p1' }),
    readLocalStorage: (key: string) => storage.getItem(key),
    serverMarkWrites: () => ({}),
    debugAppLog: noop,
    axios, isPermanentSyncError, replayOutboxIfAny, isSyncableStorageKey, computeObjectPatch, computeSyncOps,
    MAX_SYNC_OPS_PER_REQUEST, SYNC_OUTBOX_STORAGE_KEY, SYNC_RETRY_MS,
  })();
  const wait = async (ms: number) => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(ms);
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  const list = (...ids: number[]) => storage.setItem('watchlist_movie', JSON.stringify(ids.map((id) => ({ id }))));
  const outbox = () => storage.getItem(SYNC_OUTBOX_STORAGE_KEY);
  const received = () => server.received.map(({ op, value }) => `${op} ${value?.id}`);
  const stop = () => {
    cleanup();
    delete (globalThis as { localStorage?: unknown }).localStorage;
    delete (globalThis as { window?: unknown }).window;
  };
  return { storage, server, events, wait, list, outbox, received, stop };
};

test('coupure réseau : l’ajout est gardé puis repart, avant les suivants', async (t) => {
  const s = setup(t);
  try {
    s.server.status = 0;
    s.list(1);
    await s.wait(1_000);
    assert.ok(s.outbox());
    s.list(1, 2);
    await s.wait(1_000);
    s.server.status = 200;
    s.list(2);
    await s.wait(1_000);
    assert.deepEqual(s.received(), ['arrayAdd 1', 'arrayAdd 2', 'arrayRemove 1']);
    assert.equal(s.outbox(), null);
  } finally { s.stop(); }
});

test('envoi raté sans autre changement : refait après une minute, ou dès le retour du réseau', async (t) => {
  const s = setup(t);
  try {
    s.server.status = 503;
    s.list(1);
    await s.wait(1_000);
    await s.wait(SYNC_RETRY_MS);
    assert.ok(s.outbox());
    s.server.status = 200;
    await s.wait(SYNC_RETRY_MS);
    assert.deepEqual(s.received(), ['arrayAdd 1']);

    s.server.status = 503;
    s.list(1, 2);
    await s.wait(1_000);
    s.server.status = 200;
    s.events.get('online')?.();
    await s.wait(0);
    assert.deepEqual(s.received(), ['arrayAdd 1', 'arrayAdd 2']);
    assert.equal(s.outbox(), null);
  } finally { s.stop(); }
});

test('refus définitif : rien n’est gardé, les envois suivants passent', async (t) => {
  const s = setup(t);
  try {
    s.server.status = 400;
    s.list(1);
    await s.wait(1_000);
    assert.equal(s.outbox(), null);
    s.server.status = 200;
    s.list(1, 2);
    await s.wait(1_000);
    assert.deepEqual(s.received(), ['arrayAdd 2']);
  } finally { s.stop(); }
});

test('longue coupure : la file repart par paquets que le serveur accepte', async (t) => {
  const s = setup(t);
  try {
    s.server.status = 0;
    s.list(...Array.from({ length: 450 }, (_, i) => i + 1));
    await s.wait(1_000);
    s.server.status = 200;
    await s.wait(SYNC_RETRY_MS);
    assert.equal(s.server.received.length, 450);
    assert.ok(s.server.largest <= MAX_SYNC_OPS_PER_REQUEST);
  } finally { s.stop(); }
});

// Cas partagés avec les télés, plus les listes que seul le site connaît.
const library = {
  ...Object.fromEntries(deconnexion.logout.map(({ key, value }) => [key, JSON.stringify(value)])),
  custom_lists: '[]', shared_list_favorites: '[]', live_tv_favorite_channels: '[]', movixCalendarEntries: '[]',
  episodeReleaseAlerts: '[]', movieReleaseAlerts: '{}', showReleaseAlerts: '{}', favorite_movie: '[]', favorites_tv: '[]',
};
const settings = { settings_disable_history: 'true', user_language: 'fr' };
const vip = { access_code: 'fictif', access_code_expires: 'never', is_vip: 'true' };
const fill = (storage: Storage) => {
  for (const [key, value] of Object.entries({ ...library, ...settings, ...vip })) storage.setItem(key, value);
};
const kept = (storage: Storage, keys: object) => Object.keys(keys).filter((key) => storage.getItem(key) !== null);

test('déconnexion : tout part au compte, puis l’historique et les listes sont effacés d’ici seulement', async (t) => {
  const s = setup(t);
  try {
    fill(s.storage);
    s.list(1);
    await s.wait(1_000);
    s.server.received.length = 0;
    s.list(1, 2);
    await sendPendingSync();
    assert.deepEqual(s.received(), ['arrayAdd 2']);
    s.storage.setItem('movix_continue_hidden', '{"p1:tv:1399":1}');
    endSession();
    await s.wait(20_000);
    assert.equal(s.storage.getItem('movix_continue_hidden'), null);
    assert.deepEqual(kept(s.storage, library), []);
    assert.deepEqual(kept(s.storage, settings), Object.keys(settings));
    assert.deepEqual(kept(s.storage, vip), []);
    assert.equal(s.storage.getItem('auth_token'), null);
    assert.deepEqual(s.received(), ['arrayAdd 2']);
  } finally { s.stop(); }
});

for (const [name, fault] of [['sans réseau', { status: 0 }], ['serveur en panne', { status: 503 }], ['serveur muet', { mute: true }]] as const) {
  test(`déconnexion ${name} : elle aboutit et rien ne reste, même pas ce qui attendait`, async (t) => {
    const s = setup(t);
    try {
      fill(s.storage);
      await s.wait(1_000);
      s.server.received.length = 0;
      Object.assign(s.server, fault);
      s.list(1, 2);
      let done = false;
      void sendPendingSync().then(() => { done = true; });
      await s.wait(15_000);
      assert.ok(done);
      endSession();
      assert.deepEqual(kept(s.storage, { ...library, ...vip }), []);
      assert.equal(s.outbox(), null);
      Object.assign(s.server, { status: 200, mute: false });
      s.storage.setItem('auth_token', 'autre');
      await s.wait(SYNC_RETRY_MS);
      assert.deepEqual(s.received(), []);
    } finally { s.stop(); }
  });
}

test('session refusée pendant un envoi : l’envoi raté n’est pas gardé après l’effacement', async (t) => {
  const s = setup(t);
  try {
    s.server.status = 401;
    // L'autre compte est déjà connecté quand l'échec revient.
    s.server.onRefusal = () => { endSession(); s.storage.setItem('auth_token', 'autre'); };
    s.list(1);
    await s.wait(1_000);
    assert.equal(s.storage.getItem('watchlist_movie'), null);
    assert.equal(s.outbox(), null);
  } finally { s.stop(); }
});

test('déconnexion pendant une vérification de la clé : la réponse ne la remet pas', async (t) => {
  const s = setup(t);
  try {
    fill(s.storage);
    let answer = (_: unknown) => {};
    const check = sourceFunction('src/utils/vipUtils.ts', '_performCheck', {
      MAIN_API: '', console, localStorage: s.storage, window, CustomEvent, lastCheckTime: 0, lastCheckResult: null, revokeVipStatus: () => {},
      readLocalStorage: (key: string) => s.storage.getItem(key),
      fetch: () => new Promise((resolve) => { answer = resolve; }),
    })('fictif');
    endSession();
    answer({ ok: true, json: async () => ({ vip: true, expiresAt: '2030-01-01T00:00:00Z' }) });
    assert.equal(await check, false);
    assert.deepEqual(kept(s.storage, vip), []);
  } finally { s.stop(); }
});

test('visiteur sans compte : son historique et sa clé, seules copies, ne sont jamais effacés', (t) => {
  const s = setup(t);
  try {
    s.storage.removeItem('auth_token');
    fill(s.storage);
    endSession();
    assert.deepEqual(kept(s.storage, { ...library, ...vip }), Object.keys({ ...library, ...vip }));
  } finally { s.stop(); }
});

test('toute clé envoyée par le site est acceptée par le serveur', () => {
  const policy = createRequire(import.meta.url)('../API/Mainapi/utils/syncPolicy.js');
  const source = readFileSync(new URL('../src/utils/syncStorage.ts', import.meta.url), 'utf8');
  const keys = [.../SYNCABLE_EXACT_KEYS = new Set\(\[([^\]]+)\]/.exec(source)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(keys.includes('movixCalendarEntries'));
  assert.deepEqual(keys.filter((key) => !policy.isSyncableStorageKey(key)), []);
});
