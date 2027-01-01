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

test('un titre ne revient pas dans les rangées suivantes ; trop courte, une rangée se complète ou se cache', () => {
  const films = (from, count) => Array.from({ length: count }, (_, i) => film(from + i));
  const ids = ['films-selection', 'films-top10', 'films', 'action', 'comedies', 'thrillers', 'series-top10', 'horreur'];
  const shown = rows.withoutRepeats(ids, {
    'films-selection': films(0, 10), 'films-top10': films(5, 10), films: films(0, 25), action: films(20, 8), thrillers: films(50, 5), 'series-top10': films(60, 3),
  });
  const shownIds = (id) => shown[id].map((item) => item.id);
  assert.equal(shown['films-top10'].length, 10, 'un Top 10 reste entier');
  assert.deepEqual(shownIds('films'), [15, 16, 17, 18, 19, 20, 21, 22, 23, 24], 'ceux du Top 10 sont déjà montrés');
  assert.deepEqual(shownIds('action'), [20, 21, 22, 23, 24, 25, 26, 27], 'complétée jusqu’à huit, dans l’ordre');
  assert.equal(shown.comedies, undefined, 'pas encore chargée');
  assert.deepEqual(shownIds('thrillers'), [], 'cachée sous six titres');
  assert.equal(shown['series-top10'].length, 3, 'un Top 10 reste dès trois titres');
});
