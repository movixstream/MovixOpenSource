import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchContributors, parseContributors } from '../src/services/githubContributors.ts';

const user = (login: string, contributions: number, type = 'User') => ({ login, id: contributions, type, contributions });

function install(respond: () => Promise<unknown>) {
  const store = new Map<string, string>();
  let calls = 0;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
  });
  globalThis.fetch = (async () => { calls += 1; return respond(); }) as typeof fetch;
  return { store, calls: () => calls };
}

test('les robots sont écartés et la liste va du plus actif au moins actif', () => {
  const list = parseContributors([user('a', 1), user('github-actions[bot]', 22, 'Bot'), user('b', 5)]);
  assert.deepEqual(list.map((p) => [p.login, p.commits, p.url]), [
    ['b', 5, 'https://github.com/b'],
    ['a', 1, 'https://github.com/a'],
  ]);
  assert.deepEqual(parseContributors({ message: 'rate limit' }), []);
});

test('un seul appel à GitHub tant que la liste gardée est récente', async () => {
  const page = install(async () => ({ ok: true, json: async () => [user('a', 1)] }));
  await fetchContributors();
  assert.equal((await fetchContributors()).length, 1);
  assert.equal(page.calls(), 1);
});

test('GitHub refuse : la vieille liste reste affichée', async () => {
  const page = install(async () => ({ ok: false, json: async () => ({}) }));
  assert.deepEqual(await fetchContributors(), []);
  page.store.set('movix_github_contributors', JSON.stringify({ at: 0, list: [{ login: 'a', commits: 1 }] }));
  assert.equal((await fetchContributors())[0].login, 'a');
});
