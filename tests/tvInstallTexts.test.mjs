// Une clé absente s'affiche telle quelle sur la page : les textes des télés doivent exister en français et en anglais.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const locales = ['fr', 'en'].map((lang) => JSON.parse(read(`src/i18n/locales/${lang}.json`)));
const get = (locale, key) => key.split('.').reduce((node, part) => node?.[part], locale);
const keysOf = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) => (
  value && typeof value === 'object' && !Array.isArray(value) ? keysOf(value, `${prefix}${key}.`) : [`${prefix}${key}`]
));

test('les textes des télés ont les mêmes clés en français et en anglais', () => {
  for (const section of ['tvApp', 'help.tvAndroid', 'help.tvLg', 'help.tvApple']) {
    const [fr, en] = locales.map((locale) => keysOf(get(locale, section)).sort());
    assert.deepEqual(fr, en, section);
  }
});

test('chaque texte des guides LG et Apple TV existe', () => {
  const files = ['src/pages/help/TvLgPage.tsx', 'src/pages/help/TvApplePage.tsx', 'src/pages/help/tutoRegistry.tsx'];
  const keys = files.flatMap((file) => read(file).match(/help\.(?:tvLg|tvApple|hub\.cardTv)\w*(?:\.\w+)?/g));
  assert.ok(keys.length > 50);
  for (const key of keys) for (const locale of locales) assert.equal(typeof get(locale, key), 'string', key);
});
