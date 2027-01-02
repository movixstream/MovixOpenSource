const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const cases = require('../../../../tests/fixtures/parental.json');
const { createFakeRedis } = require('./helpers/fakeRedis');

const redis = createFakeRedis();
const redisPath = require.resolve('../../config/redis.js');
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: { redis } };
const parental = require('../parentalCode');

const ALICE = { userType: 'oauth', userId: 'alice' };
const BOB = { userType: 'oauth', userId: 'bob' };
const withCode = async (code) => {
  const userData = {};
  await parental.setCode(ALICE, userData, code);
  return userData;
};

test.beforeEach(() => { redis.reset(); });

for (const c of cases.valid) {
  test(`code valable : ${c.name}`, () => assert.equal(parental.isValid(c.code), c.valid));
}

for (const c of cases.loosens) {
  test(`limite levée : ${c.name}`, () => assert.equal(parental.loosens(c.current, c.target), c.loosens));
}

// La pause est comptée par Redis : l'horloge de l'appareil ne joue pas.
for (const c of cases.attempts.filter((c) => !c.name.startsWith('Horloge'))) {
  test(`essais : ${c.name}`, async () => {
    const userData = await withCode('0420');
    for (const { at, right, outcome } of c.tries) {
      redis.clock = at * 1000;
      assert.equal(await parental.check(ALICE, userData, right ? '0420' : '1111'), outcome, `à ${at} s`);
    }
  });
}

test('le code est enregistré sous forme d’empreinte, différente à chaque fois', async () => {
  const [one, two] = [await withCode('0420'), await withCode('0420')];
  assert.ok(parental.hasCode(one));
  assert.ok(!/\b0420\b/.test(JSON.stringify(one)));
  assert.notDeepEqual(one, two);
});

test('des essais envoyés en même temps ne dépassent pas la limite', async () => {
  const userData = await withCode('0420');
  const wrong = await Promise.all(Array.from({ length: 30 }, () => parental.check(ALICE, userData, '1111')));
  assert.equal(wrong.filter((outcome) => outcome === 'wrong').length, 4);

  // Après la pause : un seul essai, même envoyé trente fois.
  redis.clock = 61000;
  const right = await Promise.all(Array.from({ length: 30 }, (_, i) => parental.check(ALICE, userData, i ? '0420' : '1111')));
  assert.equal(right.filter((outcome) => outcome === 'ok').length, 0);
});

test('les erreurs d’un compte ne bloquent pas un autre compte', async () => {
  const userData = await withCode('0420');
  for (let i = 0; i < 5; i++) await parental.check(ALICE, userData, '1111');
  assert.equal(await parental.check(BOB, userData, '0420'), 'ok');
});

test('choisir un nouveau code efface les erreurs', async () => {
  const userData = await withCode('0420');
  for (let i = 0; i < 5; i++) await parental.check(ALICE, userData, '1111');
  await parental.setCode(ALICE, userData, '2468');
  assert.equal(await parental.check(ALICE, userData, '2468'), 'ok');
});

test('sans Redis, les essais ne sont pas comptés : le code est refusé', async () => {
  const userData = await withCode('0420');
  redis.failing = true;
  assert.equal(await parental.check(ALICE, userData, '0420'), 'unavailable');
});
