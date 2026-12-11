import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml, renderImage } from './images.mjs';
import { getCatalog } from './catalog.mjs';

test('une affiche de film est un SVG 500×750 avec son titre', () => {
  const image = renderImage('/poster-m1001.svg');
  assert.equal(image.contentType, 'image/svg+xml');
  assert.match(image.body, /width="500" height="750"/);
  assert.ok(image.body.includes(escapeXml(getCatalog().movies[0].title)));
});

test('un fond de série est un SVG 1280×720', () => {
  assert.match(renderImage('/backdrop-t2001.svg').body, /width="1280" height="720"/);
});

test('une image hors catalogue donne un SVG neutre, jamais une erreur', () => {
  const image = renderImage('/kO3hQ8b1.jpg');
  assert.equal(image.contentType, 'image/svg+xml');
  assert.match(image.body, /width="500" height="750"/);
  assert.ok(image.body.includes('Movix'));
});

test('escapeXml échappe les caractères spéciaux', () => {
  assert.equal(escapeXml('A & <B> "c"'), 'A &amp; &lt;B&gt; &quot;c&quot;');
});
