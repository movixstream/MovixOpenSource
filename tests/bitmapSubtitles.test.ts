import assert from 'node:assert/strict';
import test from 'node:test';

import { BITMAP_CUE_PREFIX, bitmapCueUrl, bitmapCuesToWebVtt, nextBitmapFrame } from '../src/utils/bitmapSubtitles.ts';

const BASE = 'https://vodix.example/media/abc123/0123456789abcdef/jeton/sub-2.json';
const FOLDER = 'https://vodix.example/media/abc123/0123456789abcdef/jeton/';

test('une liste de répliques en images devient un WebVTT à marques', () => {
  const json = JSON.stringify([
    { start: 1.5, end: 3.25, url: 'sub-2-frame-4.png' },
    { start: 3725.041, end: 3726, url: 'sub-2-frame-9.png' },
  ]);
  assert.equal(
    bitmapCuesToWebVtt(json, BASE),
    `WEBVTT\n\n00:00:01.500 --> 00:00:03.250\n${BITMAP_CUE_PREFIX}${FOLDER}sub-2-frame-4.png\n\n`
      + `01:02:05.041 --> 01:02:06.000\n${BITMAP_CUE_PREFIX}${FOLDER}sub-2-frame-9.png\n`,
  );
  assert.equal(nextBitmapFrame(`${FOLDER}sub-2-frame-4.png`), `${FOLDER}sub-2-frame-9.png`);
  assert.equal(nextBitmapFrame(`${FOLDER}sub-2-frame-9.png`), null);
});

test('les répliques mal formées ou hors du dossier sont jetées', () => {
  const json = JSON.stringify([
    { start: 1, end: 2, url: 'https://ailleurs.example/sub-0-frame-1.png' },
    { start: 1, end: 2, url: '../sub-0-frame-1.png' },
    { start: 2, end: 1, url: 'sub-0-frame-2.png' },
    { start: '1', end: 2, url: 'sub-0-frame-3.png' },
    null,
    { start: 5, end: 6, url: 'sub-0-frame-7.png' },
  ]);
  const vtt = bitmapCuesToWebVtt(json, BASE);
  assert.equal(vtt, `WEBVTT\n\n00:00:05.000 --> 00:00:06.000\n${BITMAP_CUE_PREFIX}${FOLDER}sub-0-frame-7.png\n`);
});

test('une liste illisible ou vide ne donne rien', () => {
  assert.equal(bitmapCuesToWebVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nBonjour\n', BASE), null);
  assert.equal(bitmapCuesToWebVtt('[]', BASE), null);
  assert.equal(bitmapCuesToWebVtt('{"start":1}', BASE), null);
  assert.equal(bitmapCuesToWebVtt('[{"start":1,"end":2,"url":"sub-0-frame-1.png"}]', 'pas une adresse'), null);
});

test('le rendu ne reconnaît que les marques suivies d’une image Vodix', () => {
  bitmapCuesToWebVtt('[{"start":1,"end":2,"url":"sub-2-frame-4.png"}]', BASE);
  assert.equal(bitmapCueUrl(`${BITMAP_CUE_PREFIX}${FOLDER}sub-2-frame-4.png`), `${FOLDER}sub-2-frame-4.png`);
  assert.equal(bitmapCueUrl(`${BITMAP_CUE_PREFIX}https://pirate.example/sub-2-frame-4.png`), null);
  assert.equal(bitmapCueUrl('Bonjour'), null);
  assert.equal(bitmapCueUrl(`${BITMAP_CUE_PREFIX}javascript:alert(1)`), null);
  assert.equal(bitmapCueUrl(`${BITMAP_CUE_PREFIX}http://vodix.example/sub-2-frame-4.png`), null);
  assert.equal(bitmapCueUrl(`${BITMAP_CUE_PREFIX}${FOLDER}autre.png`), null);
  assert.equal(bitmapCueUrl(undefined), null);
});
