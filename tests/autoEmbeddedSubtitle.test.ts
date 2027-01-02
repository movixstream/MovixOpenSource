import assert from 'node:assert/strict';
import test from 'node:test';

import { audioLanguageOf, pickAutoEmbeddedSubtitle } from '../src/utils/autoEmbeddedSubtitle.ts';

const forcedFr = { lang: 'fr', forced: true, isDefault: true, label: 'Français forcés' };
const fullFr = { lang: 'fr', forced: false, isDefault: false, label: 'Français' };
const fullEn = { lang: 'en', forced: false, isDefault: false, label: 'Anglais' };
// Ordre de vodixService : français d'abord, complets avant forcés.
const tracks = [fullFr, forcedFr, fullEn];

test('lit la langue des pistes audio HLS', () => {
  for (const raw of ['fre', 'fra', 'fr', 'FR', 'fr-FR', 'French', 'Français']) assert.equal(audioLanguageOf(raw), 'fr', raw);
  assert.equal(audioLanguageOf('jpn'), 'ja');
  assert.equal(audioLanguageOf('eng'), 'en');
  assert.equal(audioLanguageOf('hin'), 'hin');
  for (const raw of ['und', 'unknown', '', undefined, null, 'mul']) assert.equal(audioLanguageOf(raw), null, String(raw));
});

test('son japonais ou anglais : français complets, pas les forcés', () => {
  assert.equal(pickAutoEmbeddedSubtitle(tracks, 'ja'), fullFr);
  assert.equal(pickAutoEmbeddedSubtitle(tracks, 'en'), fullFr);
  assert.equal(pickAutoEmbeddedSubtitle([forcedFr, fullFr], 'en'), fullFr);
});

test('son étranger sans français complets : rien plutôt que les forcés', () => {
  assert.equal(pickAutoEmbeddedSubtitle([forcedFr, fullEn], 'ja'), null);
});

test('son français : français forcés, sinon rien', () => {
  assert.equal(pickAutoEmbeddedSubtitle(tracks, 'fr'), forcedFr);
  assert.equal(pickAutoEmbeddedSubtitle([fullFr, fullEn], 'fr'), null);
});

test('langue du son inconnue : la piste par défaut de la source', () => {
  assert.equal(pickAutoEmbeddedSubtitle(tracks, null), forcedFr);
  assert.equal(pickAutoEmbeddedSubtitle([fullFr, fullEn], null), null);
});

test('VOSTFR au son inconnu : les français complets, pas la piste par défaut', () => {
  assert.equal(pickAutoEmbeddedSubtitle([forcedFr, fullFr], null, true), fullFr);
});
