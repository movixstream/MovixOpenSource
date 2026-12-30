import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { isSyncableStorageKey, MAX_SYNC_OPS_PER_REQUEST, SYNC_OUTBOX_STORAGE_KEY, SYNC_RETRY_MS } from '../src/utils/syncStorage.ts';
import { computeObjectPatch, computeSyncOps, isRefused } from '../src/utils/syncOps.ts';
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
  for (const [key, value] of Object.entries({ selected_profile_id: 'p1', auth_token: 't', user_id: 'u' })) storage.setItem(key, value);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

  const server = { status: 200, received: [] as Op[], largest: 0 };
  const axios = {
    get: async () => ({ data: {} }),
    post: async (_url: string, body: { ops: Op[] }) => {
      if (server.status !== 200) throw Object.assign(new Error('refus'), server.status ? { response: { status: server.status, data: {} } } : {});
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
  const cleanup = sourceEffect('src/App.tsx', 'syncDiag.removeItemIntercepted', {
    window: { localStorage: storage, addEventListener: (name: string, run: () => void) => events.set(name, run), removeEventListener: noop, dispatchEvent: noop },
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
  const stop = () => { cleanup(); delete (globalThis as { localStorage?: unknown }).localStorage; };
  return { server, events, wait, list, outbox, received, stop };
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

test('toute clé envoyée par le site est acceptée par le serveur', () => {
  const policy = createRequire(import.meta.url)('../API/Mainapi/utils/syncPolicy.js');
  const source = readFileSync(new URL('../src/utils/syncStorage.ts', import.meta.url), 'utf8');
  const keys = [.../SYNCABLE_EXACT_KEYS = new Set\(\[([^\]]+)\]/.exec(source)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(keys.includes('movixCalendarEntries'));
  assert.deepEqual(keys.filter((key) => !policy.isSyncableStorageKey(key)), []);
});
