const assert = require('node:assert/strict');
const test = require('node:test');

const { accept } = require('../providers');

const candidate = (type, start, end) => ({
  type, start, end, confidence: 0.7, source: 'theintrodb', match: null, referenceLength: null,
});

test('un générique de fin à fin ouverte avant la moitié n\'est pas rangé en intro', () => {
  // Relevé sur une version de 45 min, flux de 2 h : début à 43 min, fin
  // ouverte bornée à la durée du flux. Avant, il devenait une intro de 81 min.
  const c = candidate('credits', 43 * 60, 7400);
  assert.equal(accept(c, 7400), false);
  assert.equal(c.type, 'credits');
});

test('un vrai générique d\'ouverture rangé en credits reste une intro', () => {
  const c = candidate('credits', 0, 67);
  assert.equal(accept(c, 2600), true);
  assert.equal(c.type, 'intro');
});

test('une intro de plus de 5 min est rejetée', () => {
  assert.equal(accept(candidate('intro', 30, 30 + 6 * 60), 3600), false);
  assert.equal(accept(candidate('intro', 30, 120), 3600), true);
});

test('un générique de fin normal passe toujours', () => {
  const c = candidate('credits', 2500, 2600);
  assert.equal(accept(c, 2600), true);
  assert.equal(c.type, 'credits');
});
