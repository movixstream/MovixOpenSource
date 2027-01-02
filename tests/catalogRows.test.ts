import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Vrai service des rangées, face à des listes TMDB fictives.
function load(pages: Array<Array<Record<string, unknown>>>, lists = 2) {
  const asked: number[] = [];
  const modules: Record<string, unknown> = {
    axios: {},
    '@/i18n': { getTmdbLanguage: () => 'fr-FR' },
    '@/utils/catalogRows': { ROWS: {}, SAGA_IDS: [], datedParams: (params: unknown) => params },
    '@/utils/contentAgeFilter': {
      filterContentByAge: async (items: Array<{ adult?: boolean }>, limit: number) => items.filter((item) => !limit || !item.adult),
    },
    '@/utils/searchExtras': {},
    '@/utils/tvSeasons': { localDay: () => '2027-01-01' },
    '@/utils/tmdbList': {
      getTmdbList: async (_url: string, { params }: { params: { page: number } }) => {
        asked.push(params.page);
        return { data: { results: pages[params.page - 1], total_pages: pages.length }, lists };
      },
    },
    './animeSamaService': {},
  };
  const source = readFileSync(new URL('../src/services/catalogRows.ts', import.meta.url), 'utf8').replace('import.meta.env.VITE_TMDB_API_KEY', "'fictive'");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {} as typeof import('../src/services/catalogRows.ts');
  new Function('exports', 'require', js)(exports, (name: string) => modules[name]);
  return { loadTitles: exports.loadTitles, asked };
}

const film = (id: number, rest = {}) => ({ id, title: `Film ${id}`, poster_path: '/a.jpg', release_date: '2026-01-01', ...rest });
const range = (from: number, count: number, rest = {}) => Array.from({ length: count }, (_, i) => film(from + i, rest));

test('tendances : un film pas encore sorti n’y est pas ; ailleurs il reste', async () => {
  const pages = [[film(1), film(2, { release_date: '2027-03-01' })]];
  const ids = async (path: string) => (await load(pages).loadTitles({ path, type: 'movie', params: {} }, 0)).map(({ id }) => id);
  assert.deepEqual(await ids('/trending/movie/day'), [1]);
  assert.deepEqual(await ids('/movie/upcoming'), [1, 2]);
});

test('profil limité : la rangée se complète avec la page suivante, quatre listes au plus', async () => {
  const pages = [[...range(1, 5), ...range(50, 15, { adult: true })], [film(1), ...range(6, 5)], range(20, 20)];
  const { loadTitles, asked } = load(pages);
  const titles = await loadTitles({ path: '/discover/movie', type: 'movie', params: {} }, 12);
  assert.deepEqual(titles.map(({ id }) => id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(asked, [1, 2]);
});

test('sans limite : une seule page', async () => {
  const { loadTitles, asked } = load([range(1, 3), range(4, 3)]);
  await loadTitles({ path: '/discover/movie', type: 'movie', params: {} }, 0);
  assert.deepEqual(asked, [1]);
});
