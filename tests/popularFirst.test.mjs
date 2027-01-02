import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/utils/popularFirst.ts'], bundle: true, format: 'esm', write: false });
const { popularFirst } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
const title = (id, vote_count, media_type = 'movie', poster_path = '/x.jpg') => ({ id, vote_count, media_type, poster_path });
const ids = (list) => list.map((t) => `${t.media_type}:${t.id}`);

test('les titres connus proposés par IMDb passent devant, sans doublon', () => {
  const found = [title(1, 0), title(2, 900), title(3, 5)];
  assert.deepEqual(
    ids(popularFirst([title(9, 40000), title(2, 900), title(8, 3), title(7, 50, 'movie', null), title(1, 60, 'tv')], found)),
    ['movie:9', 'movie:2', 'tv:1', 'movie:1', 'movie:3'],
  );
  assert.deepEqual(ids(popularFirst([], found)), ['movie:1', 'movie:2', 'movie:3']);
});
