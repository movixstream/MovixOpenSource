'use strict';

// Clé VIP tapée avec un caractère sosie (« l » pour « I », « 0 » pour « O ») :
// resolveLookalikeAccessKey doit retrouver la vraie clé, et une seule.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const mainDir = path.join(__dirname, '..', '..');
const keys = [];

function likeToRegex(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '\\') { out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (c === '_') { out += '.'; continue; }
    if (c === '%') { out += '.*'; continue; }
    out += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  // Collation MySQL _ci : insensible à la casse.
  return new RegExp(`^${out}$`, 'i');
}

const pool = {
  async execute(sql, params) {
    if (sql.includes('LIKE')) {
      const re = likeToRegex(params[0]);
      return [keys.filter((k) => re.test(k)).map((k) => ({ key_value: k }))];
    }
    return [[]];
  },
};

require.cache[path.join(mainDir, 'mysqlPool.js')] = {
  id: 'mysqlPool', filename: 'mysqlPool', loaded: true, exports: { getPool: () => pool },
};

const { resolveLookalikeAccessKey } = require('../../checkVip');

test('retrouve la clé quand « l » a été tapé à la place de « I »', async () => {
  keys.length = 0;
  keys.push('VIP-tRWwIqEQi8j9wXCG', 'VIP-AAAA0000BBBB');
  assert.equal(await resolveLookalikeAccessKey('VIP-tRWwlqEQi8j9wXCG'), 'VIP-tRWwIqEQi8j9wXCG');
  assert.equal(await resolveLookalikeAccessKey(' VIP-tRWw1qEQi8j9wXCG '), 'VIP-tRWwIqEQi8j9wXCG');
  assert.equal(await resolveLookalikeAccessKey('VIP-AAAAOOOOBBBB'), 'VIP-AAAA0000BBBB');
});

test('refuse quand plusieurs clés correspondent ou aucune', async () => {
  keys.length = 0;
  keys.push('VIP-ABCI', 'VIP-ABCl');
  assert.equal(await resolveLookalikeAccessKey('VIP-ABC1'), null);
  keys.length = 0;
  keys.push('VIP-tRWwIqEQi8j9wXCG');
  assert.equal(await resolveLookalikeAccessKey('VIP-tRWwlqEQi8j9wXCX'), null);
  assert.equal(await resolveLookalikeAccessKey('VIP-SANSSOSIE'), null);
});

test('échappe les jokers LIKE tapés par l’utilisateur', async () => {
  keys.length = 0;
  keys.push('VIP-tRWwIqEQi8j9wXCG');
  assert.equal(await resolveLookalikeAccessKey('VIP-%l%'), null);
  assert.equal(await resolveLookalikeAccessKey('VIP-tRWwlqEQi8j9w__G'), null);
});
