import assert from 'node:assert/strict';
import test from 'node:test';
import { getNextContentPrefs, isThresholdReached } from '../src/utils/nextContentPrefs.ts';

const prefsWith = (stored: Record<string, string>) => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored[key] ?? null } });
  return getNextContentPrefs();
};

test('sans réglage : 10 s au générique, sinon la toute fin de l’épisode', () => {
  const prefs = prefsWith({});
  assert.equal(prefs.trigger, 'segment');
  assert.equal(prefs.autoplaySeconds, 10);
  assert.equal(isThresholdReached(prefs, 2700 - 60, 2700), false);
  assert.equal(isThresholdReached(prefs, 2700 - 25, 2700), true);
  // Vidéo de 10 min : le décompte de 10 s tient avant la fin.
  assert.equal(isThresholdReached(prefs, 600 - 25, 600), true);
});

test('« Désactivée » déjà choisi est gardé', () => {
  assert.equal(prefsWith({ playerNextContent: '{"autoplaySeconds":0}' }).autoplaySeconds, 0);
});

test('ancien seuil : gardé, sans lancement automatique', () => {
  const prefs = prefsWith({ playerNextContentThresholdMode: 'percentage', playerNextContentThresholdValue: '80' });
  assert.deepEqual([prefs.percentage, prefs.autoplaySeconds], [80, 0]);
});
