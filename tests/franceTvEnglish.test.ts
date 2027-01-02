import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const texts = async (lang: string) => JSON.parse(await readFile(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8')).francetv as Record<string, string>;
/** Mots identiques dans les deux langues. */
const SAME = ['title', 'replay', 'synopsis'];

test('la page France TV est traduite en anglais, avec les mêmes variables', async () => {
  const [fr, en] = [await texts('fr'), await texts('en')];
  assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort());
  for (const [key, text] of Object.entries(fr)) {
    if (!SAME.includes(key)) assert.notEqual(en[key], text, key);
    assert.deepEqual(en[key].match(/\{\{\w+\}\}/g), text.match(/\{\{\w+\}\}/g), key);
  }
});
