import './setup';
import { strictEqual as eq, rejects } from 'node:assert';
import { beforeEach, test } from 'node:test';
import cases from '../../tests/fixtures/parental.json';
import * as account from '../src/app/lib/account';
import { limit } from '../src/app/lib/age';
import { Player } from '../src/app/player/controller';
import * as parental from '../src/app/lib/parental';
import * as store from '../src/app/lib/store';

const link = (age: number) => store.setJson('tv_account', { token: 'a.b.c', userType: 'oauth', userId: '1', profileId: 'p1', name: 'Léa', avatar: null, age });
(globalThis as any).location = { search: '' };
// Par défaut : session supprimée depuis le site.
let server = (_method: string, _url: string, _body: any): [number, any] => [401, {}];
let calls: any[] = [];
(globalThis as any).fetch = async (_url: string, o: any) => {
  const { method, url, body } = JSON.parse(o.body);
  const sent = body ? JSON.parse(body) : null;
  calls.push([method || 'GET', url.replace(/^.*\/api\//, ''), sent]);
  const [status, answer] = server(method, url, sent);
  return { ok: true, status: 200, json: async () => ({ status, body: JSON.stringify(answer) }) };
};
beforeEach(() => {
  server = () => [401, {}];
  calls = [];
});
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
  accountServer(null);
  await parental.setCode('4821');
  eq(/\b4821\b/.test(JSON.stringify(store.all())), false);
  eq(parental.locked(), true);
  eq(parental.guards(0), true);
  eq(parental.guards(7), false);
  link(0);
  eq(parental.locked(), false);
  await parental.removeCode('4821');
  eq(parental.hasCode(), false);
});
test('session supprimée sur le site : la limite reste seulement avec un code', async () => {
  link(12);
  await rejects(account.profiles());
  eq(account.account(), null);
  eq(limit(), 0);
  await parental.setCode('4821');
  link(12);
  await rejects(account.profiles());
  eq(account.account(), null);
  eq(limit(), 12);
  eq(parental.locked(), true);
  // Relié ensuite, code donné : c'est la limite du profil qui compte.
  link(0);
  eq(limit(), 0);
});

/** Serveur qui garde le code du compte. */
const accountServer = (code: string | null) => {
  server = (method, url, body) => {
    const refused = !code || (body && body.parentalCode === code) ? null : [403, { code: body && body.parentalCode ? 'PARENTAL_CODE_WRONG' : 'PARENTAL_CODE_REQUIRED' }];
    if (method === undefined || method === 'GET') return [200, { profiles: [{ id: 'p1', name: 'Léa', ageRestriction: 12 }], parentalCode: code !== null }];
    if (refused) return refused as [number, any];
    if (/parental$/.test(url)) code = method === 'DELETE' ? null : body.code;
    return [200, { success: true, profile: { id: 'p9' } }];
  };
};

for (const c of cases.answers)
  test(`réponse du serveur : ${c.name}`, async () => {
    link(12);
    parental.noteAccountCode(true);
    server = () => [c.status, { code: c.code }];
    eq(await parental.check('4821'), c.outcome);
  });
test('code du compte : appris avec les profils, vérifié par le serveur', async () => {
  link(12);
  accountServer('4821');
  eq(parental.hasCode(), false);
  await account.profiles();
  eq(parental.locked(), true);
  eq(parental.ofAccount(), true);
  eq(await parental.check('0000'), 'wrong');
  eq(await parental.check('4821'), 'ok');
  eq(/\b4821\b/.test(JSON.stringify(store.all())), false);
});
test('code créé, changé puis retiré depuis la télé : il vaut pour le compte', async () => {
  link(12);
  accountServer(null);
  eq(await parental.setCode('4821'), 'ok');
  eq(parental.ofAccount(), true);
  eq(await parental.setCode('2468', '0000'), 'wrong');
  eq(await parental.setCode('2468', '4821'), 'ok');
  eq(await parental.check('2468'), 'ok');
  eq(await parental.removeCode('2468'), 'ok');
  eq(parental.hasCode(), false);
});
test('code retiré ou changé ailleurs : la télé suit', async () => {
  link(12);
  accountServer('4821');
  await account.profiles();
  await parental.check('4821');
  accountServer(null);
  await account.profiles();
  eq(parental.hasCode(), false);
});
test('code de la télé avant la liaison : gardé tant que le compte n’en a pas', async () => {
  await parental.setCode('4821');
  eq(calls.length, 0);
  link(12);
  accountServer(null);
  await account.profiles();
  eq(parental.hasCode(), true);
  eq(parental.ofAccount(), false);
  eq(await parental.check('4821'), 'ok');
});
test('compte délié : le dernier code donné protège encore la télé', async () => {
  link(12);
  accountServer('4821');
  await account.profiles();
  await parental.check('4821');
  server = () => [401, {}];
  await rejects(account.profiles());
  eq(account.account(), null);
  eq(limit(), 12);
  eq(parental.ofAccount(), false);
  eq(await parental.check('4821'), 'ok');
});
test('ajouter, modifier ou supprimer un profil : le code part au serveur, son absence se reconnaît', async () => {
  link(0);
  accountServer('4821');
  const missing = (e: any) => account.wantsCode(e);
  await rejects(account.updateProfile('p1', { ageRestriction: 0 }), missing);
  await rejects(account.createProfile({ name: 'Zoé' }), missing);
  await rejects(account.deleteProfile('p1'), missing);
  await rejects(account.deleteProfile('p1', '0000'), missing);
  await account.updateProfile('p1', { ageRestriction: 0 }, '4821');
  await account.createProfile({ name: 'Zoé' }, '4821');
  await account.deleteProfile('p1', '4821');
  eq(/\b4821\b/.test(JSON.stringify(store.all())), false);
  eq(account.wantsCode(new Error('réseau')), false);
});
test('liste des profils demandée avant la création du code : sa réponse en retard ne l’efface pas', async () => {
  link(12);
  accountServer(null);
  const late = account.profiles();
  const created = parental.setCode('4821');
  await Promise.all([late, created]);
  parental.noteAccountCode(false, parental.version() - 1);
  eq(parental.ofAccount(), true);
});

test('limite reçue pendant une vidéo : arrêtée seulement si le titre n’est plus permis', () => {
  const opened = (age: number | null): any => {
    const p: any = Object.create(Player.prototype);
    return Object.assign(p, { phase: 'playing', info: { age }, run: 1, playing: 1, stopped: 0, save() {}, changed() {}, stop() { p.stopped++; } });
  };
  link(12);
  const allowed = opened(12);
  allowed.limitChanged();
  eq(allowed.phase, 'playing');
  // Fiche jamais reçue : le titre est rouvert, donc revérifié, au lieu de continuer.
  const unknown: any = Object.assign(opened(12), { info: null, target: { id: 7 }, reopened: 0, open() { unknown.reopened++; } });
  unknown.limitChanged();
  eq(unknown.reopened, 1);
  for (const age of [16, null]) {
    const refused = opened(age);
    refused.limitChanged();
    eq(refused.phase, 'blocked');
    eq(refused.stopped, 1);
  }
});

test('fiche injoignable sous une limite : « Catalogue injoignable », jamais « pas de classification »', () => {
  const p: any = Object.assign(Object.create(Player.prototype), { changed() {} });
  link(12);
  p.info = null;
  eq(p.refused(), 'unchecked');
  p.info = { age: null };
  eq(p.refused(), 'blocked');
  p.info = { age: 12 };
  eq(p.refused(), null);
  link(0);
  p.info = null;
  eq(p.refused(), null);
});
