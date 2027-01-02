import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { TFunction } from 'i18next';
import { joinNames } from '../src/utils/joinNames.ts';

// Les vrais textes : la même écriture que les télés, sans virgule avant « and ».
const translate = (locale: string) => {
  const texts = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}.json`, import.meta.url), 'utf8'));
  return ((key: string, values: Record<string, string>) => key.split('.').reduce((node, part) => node[part], texts)
    .replace(/{{(\w+)}}/g, (_: string, name: string) => values[name])) as unknown as TFunction;
};

test('les noms se lisent en français et en anglais', () => {
  const [fr, en] = [translate('fr'), translate('en')];
  assert.equal(joinNames(fr, []), '');
  assert.equal(joinNames(fr, ['Paul']), 'Paul');
  assert.equal(joinNames(fr, ['Paul', 'Léa']), 'Paul et Léa');
  assert.equal(joinNames(fr, ['Paul', 'Léa', 'Noé']), 'Paul, Léa et Noé');
  assert.equal(joinNames(en, ['Paul', 'Léa']), 'Paul and Léa');
  assert.equal(joinNames(en, ['Paul', 'Léa', 'Noé']), 'Paul, Léa and Noé');
});
