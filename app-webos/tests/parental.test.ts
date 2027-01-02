import './setup';
import { strictEqual as eq, rejects } from 'node:assert';
import { beforeEach, test } from 'node:test';
import cases from '../../tests/fixtures/parental.json';
import * as account from '../src/app/lib/account';
import { limit } from '../src/app/lib/age';
import * as parental from '../src/app/lib/parental';
import * as store from '../src/app/lib/store';

const link = (age: number) => store.setJson('tv_account', { token: 'a.b.c', userType: 'oauth', userId: '1', profileId: 'p1', name: 'Léa', avatar: null, age });
(globalThis as any).location = { search: '' };
// Session supprimée depuis le site.
(globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({ status: 401, body: '{}' }) });
beforeEach(() => Object.keys(store.all()).forEach((k) => store.set(k, null, true)));

for (const c of cases.valid) test(`code : ${c.name}`, () => eq(parental.isValid(c.code), c.valid));
for (const c of cases.loosens) test(`limite moins stricte : ${c.name}`, () => eq(parental.loosens(c.current, c.target), c.loosens));
for (const c of cases.limitAfterSignOut) test(`compte délié : ${c.name}`, () => eq(parental.limitAfterSignOut(c.profile, c.local), c.limit));
for (const c of cases.attempts)
  test(`essais : ${c.name}`, async () => {
    await parental.setCode('4821');
    for (const a of c.tries) eq(await parental.check(a.right ? '4821' : '0000', a.at * 1000 + 1e9), a.outcome, `à ${a.at} s`);
  });
test('code : jamais gardé en clair, demandé seulement sous une limite', async () => {
  link(12);
  eq(parental.locked(), false);
  eq(parental.guards(0), false);
  await rejects(parental.setCode('12'));
  await parental.setCode('4821');
  eq(/\b4821\b/.test(JSON.stringify(store.all())), false);
  eq(parental.locked(), true);
  eq(parental.guards(0), true);
  eq(parental.guards(7), false);
  link(0);
  eq(parental.locked(), false);
  parental.removeCode();
  eq(parental.hasCode(), false);
});
test('session supprimée sur le site : la limite reste seulement avec un code', async () => {
  link(12);
  await rejects(account.profiles());
  eq(account.account(), null);
  eq(limit(), 0);
  link(12);
  await parental.setCode('4821');
  await rejects(account.profiles());
  eq(account.account(), null);
  eq(limit(), 12);
  eq(parental.locked(), true);
  // Relié ensuite, code donné : c'est la limite du profil qui compte.
  link(0);
  eq(limit(), 0);
});
