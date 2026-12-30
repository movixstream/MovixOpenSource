import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

const vu = JSON.parse(readFileSync(new URL('./fixtures/vu.json', import.meta.url), 'utf8'));

// Lecture finie (générique de fin, 95 % ou fin réelle) : enregistrée à la durée,
// comme l'appli TV, pour que le serveur pose « Vu ».
const creditsStartOf = sourceFunction('src/components/HLSPlayer.tsx', 'creditsStartOf');
const positionToSave = sourceFunction('src/components/HLSPlayer.tsx', 'positionToSave');

test('début du générique : le premier de la seconde moitié, pas celui d’ouverture', () => {
  assert.equal(creditsStartOf([20, 2700, 2650], 3000), 2650);
  assert.equal(creditsStartOf([20], 3000), null);
  assert.equal(creditsStartOf([2700], Number.NaN), null);
});

test('position enregistrée : cas communs à toutes les plateformes', () => {
  for (const c of vu.save) {
    assert.equal(positionToSave(c.position, c.duration, c.ended, c.creditsStart), c.saved, c.name);
  }
  assert.equal(positionToSave(100, Number.NaN, false, null), null);
});
