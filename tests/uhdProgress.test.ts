// Page 4K : étape courante, attente, avancement en direct entre deux lectures
// de l'API, temps restant.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentStage, estimateRates, isWaiting, liveSteps, overallProgress, secondsUntilReady, stageSecondsLeft,
  type UhdSteps,
} from '../src/components/uhd/uhdProgress.ts';

const steps = (download: number, transfer: number, encoding: number, eta: number | null = null): UhdSteps => ({
  download, transfer, encoding, eta,
});

test('currentStage rend la première étape pas finie', () => {
  assert.equal(currentStage(steps(40, 0, 0)), 'download');
  assert.equal(currentStage(steps(100, 0, 0)), 'transfer');
  assert.equal(currentStage(steps(100, 100, 12)), 'encoding');
  assert.equal(currentStage(steps(100, 100, 100)), 'ready');
});

test('isWaiting : l’étape courante n’a pas commencé', () => {
  assert.equal(isWaiting(steps(0, 0, 0)), true, 'torrent en file');
  assert.equal(isWaiting(steps(0, 0, 0, 600)), false, 'téléchargement qui démarre, avec un temps restant');
  assert.equal(isWaiting(steps(100, 0, 0)), true, 'téléchargé, en file pour la copie (Reacher, Lanterns)');
  assert.equal(isWaiting(steps(100, 30, 0)), false);
  assert.equal(isWaiting(steps(100, 100, 0)), true, 'copié, en attente d’encodage');
  assert.equal(isWaiting(steps(100, 100, 100)), false);
});

test('overallProgress compte les trois étapes à parts égales', () => {
  assert.equal(overallProgress(steps(0, 0, 0)), 0);
  assert.equal(overallProgress(steps(100, 50, 0)), 0.5);
  assert.equal(overallProgress(steps(100, 100, 100)), 1);
  assert.equal(overallProgress(steps(150, -4, Number.NaN)), 1 / 3);
});

test('estimateRates : vitesse du téléchargement par son temps restant, des autres étapes entre deux lectures', () => {
  const first = { steps: steps(100, 20, 0), at: 0 };
  const next = { steps: steps(100, 50, 0), at: 60_000 };
  assert.deepEqual(estimateRates(first, next), { download: 0, transfer: 0.5, encoding: 0 });
  assert.deepEqual(estimateRates(null, { steps: steps(40, 0, 0, 120), at: 0 }), { download: 0.5, transfer: 0, encoding: 0 });
  // Une étape qui recule (relance) n'a pas de vitesse.
  assert.deepEqual(estimateRates({ steps: steps(100, 80, 0), at: 0 }, { steps: steps(100, 10, 0), at: 60_000 }).transfer, 0);
});

test('liveSteps fait avancer l’étape courante sans jamais la finir', () => {
  const rates = { download: 0.5, transfer: 0, encoding: 0 };
  assert.deepEqual(liveSteps(steps(40, 0, 0, 120), rates, 30), steps(55, 0, 0, 90));
  assert.equal(liveSteps(steps(40, 0, 0, 120), rates, 1000).download, 99);
  // Une copie sans vitesse connue ne bouge pas.
  assert.deepEqual(liveSteps(steps(100, 30, 0), { download: 0, transfer: 0, encoding: 0 }, 30), steps(100, 30, 0));
});

test('stageSecondsLeft : temps de Radarr pour le téléchargement, vitesse vue sinon', () => {
  assert.equal(stageSecondsLeft(steps(40, 0, 0, 300), { download: 0, transfer: 0, encoding: 0 }), 300);
  assert.equal(stageSecondsLeft(steps(100, 100, 40), { download: 0, transfer: 0, encoding: 0.5 }), 120);
  assert.equal(stageSecondsLeft(steps(100, 0, 0), { download: 0, transfer: 0, encoding: 0 }), null);
  assert.equal(stageSecondsLeft(steps(100, 100, 100), { download: 1, transfer: 1, encoding: 1 }), null);
});

test('secondsUntilReady : connu à la dernière étape seulement, une fois sa vitesse vue', () => {
  const rates = { download: 1, transfer: 1, encoding: 0.5 };
  assert.equal(secondsUntilReady(steps(100, 100, 40), rates), 120);
  assert.equal(secondsUntilReady(steps(40, 0, 0, 300), rates), null, 'la fin du téléchargement n’est pas la fin de l’attente');
  assert.equal(secondsUntilReady(steps(100, 30, 0), rates), null);
  assert.equal(secondsUntilReady(steps(100, 100, 0), rates), null, 'encodage pas commencé : en file');
  assert.equal(secondsUntilReady(steps(100, 100, 40), { download: 0, transfer: 0, encoding: 0 }), null);
  assert.equal(secondsUntilReady(steps(100, 100, 100), rates), null);
});
