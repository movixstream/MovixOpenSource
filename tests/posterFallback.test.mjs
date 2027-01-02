import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/utils/posterFallback.ts'], bundle: true, format: 'esm', write: false });
const { posterFallback } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
const linesOf = (title) => [...decodeURIComponent(posterFallback(title)).matchAll(/<tspan[^>]*>([^<]*)</g)].map((m) => m[1]);

test('le titre est écrit dans la case, à la ligne et sans balise', () => {
  assert.deepEqual(linesOf('Le Voyage de Chihiro'), ['Le Voyage de', 'Chihiro']);
  assert.deepEqual(linesOf('Tom & Jerry <3'), ['Tom &amp; Jerry &lt;3']);
  assert.deepEqual(linesOf(undefined), ['MOVIX']);
  const long = linesOf('Anticonstitutionnellement '.repeat(9));
  assert.equal(long.length, 5);
  assert.ok(long.every((line) => line.length <= 17));
  // Emoji à cheval sur la coupe, puis moitié d'emoji seule.
  assert.deepEqual(linesOf(`${'a'.repeat(15)}😀bcdef`), [`${'a'.repeat(15)}😀…`]);
  assert.deepEqual(linesOf('Titre \ud83d'), ['Titre ']);
});
