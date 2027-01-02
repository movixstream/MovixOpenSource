import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Les pages d'Explorer portent le même nom sur le site et sur les télés (LG lit les textes d'Android TV).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const { names } = JSON.parse(read('./fixtures/explore-names.json')) as { names: { site: string[]; tv: string[]; fr: string; en: string }[] };

for (const [language, folder] of [['fr', 'values'], ['en', 'values-en']] as const) {
  const locale = JSON.parse(read(`../src/i18n/locales/${language}.json`));
  const strings = ['strings', 'strings_explore', 'strings_social', 'strings_cinegraph']
    .map((file) => read(`../app-tv/app/src/main/res/${folder}/${file}.xml`)).join('');
  for (const name of names) {
    test(`${name[language]} (${language})`, () => {
      for (const key of name.site) assert.equal(key.split('.').reduce((node, part) => node?.[part], locale), name[language], key);
      for (const key of name.tv) assert.equal(strings.match(new RegExp(`name="${key}">([^<]*)<`))?.[1], name[language], key);
    });
  }
}
