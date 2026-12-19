import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

// Qualité de départ du lecteur HLS : « Auto » pour qu'elle baisse quand le débit
// ne suit pas, au lieu de s'arrêter pour charger.
test('sans choix pour ce contenu, le lecteur part en « Auto »', () => {
  const hlsQualityPreferences = new Map([['movie:2', 720]]);
  const remembered = sourceFunction('src/components/HLSPlayer.tsx', 'rememberedQualityPreference', { hlsQualityPreferences });
  assert.equal(remembered('movie:1'), 'auto');
  assert.equal(remembered('movie:2'), 720, 'un choix fait pour ce contenu est gardé');
});
