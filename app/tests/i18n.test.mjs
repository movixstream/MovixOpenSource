import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const en = JSON.parse(readFileSync(new URL('../src/i18n/en.json', import.meta.url), 'utf8'));
const slots = (text) => (text.match(/\{\w+\}/g) ?? []).sort();

test('chaque phrase anglaise garde les valeurs de la phrase française', () => {
  for (const [fr, text] of Object.entries(en)) {
    assert.ok(text.trim(), fr);
    assert.deepEqual(slots(text), slots(fr), fr);
  }
});
