import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/utils/catalogRows.ts'], bundle: true, format: 'esm', write: false });
const rows = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const film = (id) => ({ id, media_type: 'movie' });

test('chaque page ne cite que des rangées connues, sans doublon', () => {
  for (const [page, ids] of Object.entries(rows.PAGES)) {
    assert.equal(new Set(ids).size, ids.length, page);
    for (const id of ids) {
      const spec = rows.ROWS[id];
      assert.ok(spec?.fr && spec.en, id);
      assert.ok(spec.kind || (spec.path && spec.type), id);
    }
  }
});

test('l’accueil dessine toutes les rangées qui ne viennent pas de TMDB', async () => {
  const home = await readFile('src/pages/Home.tsx', 'utf8');
  for (const id of rows.PAGES.home) {
    const { kind, month } = rows.ROWS[id];
    if ((kind && kind !== 'sagas') || month) assert.match(home, new RegExp(`\\n    '?${id}'?: `), id);
  }
});

test('titres et dates', () => {
  assert.equal(rows.rowTitle('genre-prefere', 'fr-FR', 'Drame'), 'Populaire en Drame');
  assert.equal(rows.rowTitle('parce-que', 'en-US', '$& $1'), 'Because you watched $& $1');
  const now = Date.parse('2026-12-31T12:00:00Z');
  assert.deepEqual(rows.datedParams({ a: '-0', b: '-30', c: '28', d: '2009-12-31' }, now), { a: '2026-12-31', b: '2026-12-01', c: '28', d: '2009-12-31' });
});

test('un titre ne revient pas dans les rangées suivantes, sauf Top 10 ou rangée trop courte', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => film(i));
  const shown = rows.withoutRepeats(['films-selection', 'films-top10', 'films', 'action', 'comedies'], {
    'films-selection': twenty.slice(0, 10), 'films-top10': twenty.slice(0, 10), films: twenty, action: twenty.slice(5, 15),
  });
  assert.equal(shown['films-top10'].length, 10);
  assert.deepEqual(shown.films.map((f) => f.id), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(shown.action.length, 10);
  assert.equal(shown.comedies, undefined);
});
