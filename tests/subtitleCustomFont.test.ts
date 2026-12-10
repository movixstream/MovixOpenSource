import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCustomFontDisplayName,
  isAcceptedFontFileName,
} from '../src/utils/subtitleCustomFont.ts';

test('accepte seulement les fichiers de police', () => {
  for (const name of ['Police.otf', 'police.TTF', 'a.woff', 'b.woff2']) {
    assert.equal(isAcceptedFontFileName(name), true, name);
  }
  for (const name of ['image.png', 'police', 'police.otf.exe', 'sous-titres.srt']) {
    assert.equal(isAcceptedFontFileName(name), false, name);
  }
});

test('affiche le nom du fichier sans extension', () => {
  assert.equal(getCustomFontDisplayName('Comic_Neue-Bold.otf'), 'Comic Neue Bold');
  assert.equal(getCustomFontDisplayName('.otf'), '.otf');
});
