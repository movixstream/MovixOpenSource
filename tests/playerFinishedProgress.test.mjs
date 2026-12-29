import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

// Lecture finie (générique de fin, sinon fin réelle) : enregistrée à la durée,
// comme l'appli TV, pour que le serveur pose « Vu ».
const creditsStartOf = sourceFunction('src/components/HLSPlayer.tsx', 'creditsStartOf');
const positionToSave = sourceFunction('src/components/HLSPlayer.tsx', 'positionToSave');

test('début du générique : le premier de la seconde moitié, pas celui d’ouverture', () => {
  assert.equal(creditsStartOf([20, 2700, 2650], 3000), 2650);
  assert.equal(creditsStartOf([20], 3000), null);
  assert.equal(creditsStartOf([2700], Number.NaN), null);
});

test('position enregistrée : la durée dès le générique ou à la fin, sinon rien près des bords', () => {
  // currentTime, durée, fin réelle, début du générique → position
  for (const [time, duration, ended, credits, expected] of [
    [2649, 3000, false, 2650, 2649], // juste avant le générique
    [2650, 3000, false, 2650, 3000], // générique : finie
    [2990, 3000, false, 2650, 3000], // dans le générique, dernières secondes
    [2990, 3000, false, null, null], // dernières 30 s sans générique : rien, comme avant
    [300, 300, true, null, 300], // contenu court fini : la fin réelle compte
    [59, 59, true, null, null], // vidéo « fichier supprimé » : rien, comme avant
    [60, 60, true, null, 60], // une minute : vrai contenu court
    [29, 3000, false, null, null], // tout début
    [100, Number.NaN, false, null, null], // durée inconnue
  ]) {
    assert.equal(positionToSave(time, duration, ended, credits), expected, `${time}/${duration} ${ended} ${credits}`);
  }
});
