// Ressemblance des titres Coflix : « Titre : sous-titre » est une autre œuvre.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', 'coflix.js');
const module_ = { exports: {} };
vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), {
  module: module_, exports: module_.exports, process: { env: {} }, console, Buffer,
  require(name) {
    if (name === 'buffer') return { Buffer };
    if (name === '../utils/sharedSourceWork') return { createSharedSourceLookup: () => ({ load: async () => [] }) };
    if (name === '../utils/cacheManager') return { CACHE_DIR: {}, generateCacheKey: () => 'k' };
    if (name === '../config/redis') return { redis: null };
    return {};
  },
}, { filename: FILE });
const similarity = module_.exports.calculateTitleSimilarity;

test('un titre suivi d’un sous-titre n’est pas le titre seul', () => {
  assert.ok(similarity('Harry Potter', 'Harry Potter : Les Sorciers de la pâtisserie') < 0.7);
  assert.ok(similarity("Avatar : Le dernier maître de l'air", 'Avatar') < 0.7);
  assert.ok(similarity('La Casa de Papel', 'La Casa de Papel - Corée') < 0.7);
  assert.ok(similarity('Mission: Impossible', 'Mission: Impossible — Fallout') < 0.7);
});

test('les mêmes titres restent reconnus', () => {
  assert.equal(similarity('Harry Potter', 'Harry Potter'), 1);
  assert.equal(similarity('Dexter : Resurrection', 'Dexter: Resurrection'), 1);
  assert.equal(similarity('Spider-Man', 'Spider-Man'), 1);
  assert.equal(similarity('Shōgun', 'Shogun'), 1);
});

test('un sous-titre neutre ne change rien', () => {
  assert.ok(similarity('The Last of Us', 'The Last of Us : la série') >= 0.8);
});
