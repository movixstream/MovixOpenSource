import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { installGenreNames } from '../src/utils/genreNames.ts';
import { wrappedGenre } from '../src/utils/wrappedPresentation.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { genres } = read('./fixtures/genres.json') as { genres: { id: number; fr: string; en: string }[] };
const locales = { fr: read('../src/i18n/locales/fr.json'), en: read('../src/i18n/locales/en.json') };

const translator = (language: 'fr' | 'en') => (key: string, options?: { defaultValue?: string }) => {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], locales[language]);
  return value ?? options?.defaultValue ?? key;
};

for (const language of ['fr', 'en'] as const) {
  test(`le site porte les noms communs (${language})`, () => {
    const names = Object.fromEntries(Object.entries(locales[language].genres).filter(([key]) => key.startsWith('id_')));
    assert.deepEqual(names, Object.fromEntries(genres.map((genre) => [`id_${genre.id}`, genre[language]])));
  });
}

test('le bilan de l\'année reconnaît chaque nom, français ou anglais', () => {
  for (const genre of genres) {
    for (const name of [genre.fr, genre.en]) assert.equal(wrappedGenre(name, translator('fr') as never), genre.fr, name);
  }
  // Noms de TMDB, que le serveur renvoie encore.
  for (const [name, expected] of [['Crime', 'Policier'], ['Familial', 'Famille'], ['Kids', 'Jeunesse'], ['Science-Fiction & Fantastique', 'SF et fantastique']]) {
    assert.equal(wrappedGenre(name, translator('fr') as never), expected);
  }
  assert.equal(wrappedGenre('Genre inconnu', translator('fr') as never), 'Genre inconnu');
});

/** Assez d'Axios pour ce test : l'adresse demandée et ce que l'intercepteur rend. */
const client = (data: unknown) => {
  let handler = (response: any) => response;
  const instance = {
    getUri: (config: { url: string }) => config.url,
    interceptors: { response: { use: (next: typeof handler) => { handler = next; } } },
    get: async (url: string) => handler({ data, config: { url } }),
  };
  installGenreNames(instance as never, translator('fr') as never);
  return instance;
};

test('une réponse TMDB prend le nom de l\'identifiant, sans toucher à l\'original', async () => {
  const raw = { id: 1, genres: [{ id: 80, name: 'Crime' }, { id: 10751, name: 'Familial' }, { id: 1, name: 'Inédit' }], keywords: { keywords: [{ id: 80, name: 'crime' }] } };
  const { data } = await client(raw).get('https://api.themoviedb.org/3/movie/1');
  assert.deepEqual(data.genres, [{ id: 80, name: 'Policier' }, { id: 10751, name: 'Famille' }, { id: 1, name: 'Inédit' }]);
  assert.equal(data.keywords.keywords[0].name, 'crime');
  assert.equal(raw.genres[0].name, 'Crime', 'la réponse gardée en cache reste celle de TMDB');
});

test('les autres serveurs gardent leurs genres', async () => {
  const raw = { genres: [{ id: 80, name: 'Crime' }] };
  const { data } = await client(raw).get('https://exemple.test/3/movie/1');
  assert.equal(data, raw);
});
