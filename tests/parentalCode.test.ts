import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { limitOf, loosens, problemOf } from '../src/utils/parentalCode.ts';

const cases = JSON.parse(readFileSync(new URL('./fixtures/parental.json', import.meta.url), 'utf8'));

for (const c of cases.loosens) {
  test(`limite levée : ${c.name}`, () => assert.equal(loosens(c.current, c.target), c.loosens));
}

const refused = (status: number, code?: string) => ({ response: { status, data: { code } } });

test('chaque refus du serveur a son texte', () => {
  assert.equal(problemOf(refused(403, 'PARENTAL_CODE_WRONG')), 'parentalCode.wrong');
  assert.equal(problemOf(refused(403, 'PARENTAL_CODE_REQUIRED')), 'parentalCode.wrong');
  assert.equal(problemOf(refused(429, 'PARENTAL_CODE_WAIT')), 'parentalCode.wait');
  assert.equal(problemOf(refused(403, 'PARENTAL_RESET_OTHER_ACCOUNT')), 'parentalCode.otherAccount');
});

test('serveur en panne ou réseau coupé : ce n’est pas une erreur de code', () => {
  assert.equal(problemOf(refused(503, 'PARENTAL_CODE_UNAVAILABLE')), 'parentalCode.unavailable');
  assert.equal(problemOf(new Error('Network Error')), 'parentalCode.unavailable');
});

test('les textes existent en français et en anglais', () => {
  const keys = ['fr', 'en'].map((lang) => Object.keys(JSON.parse(
    readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8')).parentalCode ?? {}));
  assert.ok(keys[0].includes('wrong'));
  assert.deepEqual(keys[0], keys[1]);
});

test('limite du profil ouvert : inconnue sans profil, 0 sans limite', () => {
  assert.equal(limitOf(null), null);
  assert.equal(limitOf({}), 0);
  assert.equal(limitOf({ ageRestriction: 12 }), 12);
});
