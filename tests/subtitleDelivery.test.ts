import assert from 'node:assert/strict';
import test from 'node:test';

import { subtitleTextToWebVtt } from '../src/utils/subtitleDelivery.ts';

test('garde un WebVTT tel quel, horaires courts compris', () => {
  // Fichiers Vodix : en-tête suivi d'un saut de ligne, horaires sans les heures.
  const vtt = 'WEBVTT\n\n00:00.125 --> 00:01.666\nVous avez déjà perdu un proche ?\n\n01:00:00.041 --> 01:00:01.125\nDidi.\n';
  assert.equal(subtitleTextToWebVtt(vtt), vtt);
});

test('garde les réglages de cue et les blocs NOTE d\'un WebVTT', () => {
  const vtt = 'WEBVTT - titre\n\nNOTE source\n\n00:01.000 --> 00:02.000 align:start\nBonjour\n';
  assert.equal(subtitleTextToWebVtt(vtt), vtt);
});

test('convertit un SRT, heures facultatives et virgules', () => {
  const srt = '1\r\n00:00:01,500 --> 00:00:02,000\r\nUn\r\n\r\n2\r\n03:04,250 --> 03:05,000\r\nDeux\r\n';
  assert.equal(
    subtitleTextToWebVtt(srt),
    'WEBVTT\n\n00:00:01.500 --> 00:00:02.000\nUn\n\n00:03:04.250 --> 00:03:05.000\nDeux\n',
  );
});

test('jette les blocs sans horaire valable', () => {
  assert.equal(subtitleTextToWebVtt('1\nn\'importe quoi\nTexte\n'), 'WEBVTT\n\n');
});
