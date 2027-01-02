import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  },
});
const { isViewingCollectionAllowed, markProfileHasData } = await import('../src/utils/knownProfileData.ts');

beforeEach(() => { values.clear(); values.set('selected_profile_id', 'a'); });

test('rien ne part tant que les choix du profil ne sont pas connus', () => {
  assert.equal(isViewingCollectionAllowed(), false);
  markProfileHasData('b');
  assert.equal(isViewingCollectionAllowed(), false);
  markProfileHasData('a');
  assert.equal(isViewingCollectionAllowed(), true);
});

test('un choix écrit passe avant tout', () => {
  values.set('privacy_data_collection', 'true');
  assert.equal(isViewingCollectionAllowed(), true);
  markProfileHasData('a');
  values.set('privacy_data_collection', 'false');
  assert.equal(isViewingCollectionAllowed(), false);
});
