import assert from 'node:assert/strict';
import test from 'node:test';
import { startCatalog, withoutFavorites } from '../src/utils/liveTvPrefs.ts';

test("retirer une chaîne retire tous ses serveurs : l'étoile s'éteint", () => {
  const favorites = [{ key: 'vavoo:1' }, { key: 'vavoo:2' }, { key: 'vavoo:9' }, { key: 'northlive:1' }];
  assert.deepEqual(withoutFavorites(favorites, ['vavoo:1', 'vavoo:2']), [{ key: 'vavoo:9' }, { key: 'northlive:1' }]);
});

test('dernière liste rouverte si elle existe encore et reste accessible, sinon la liste gratuite', () => {
  const catalogs = [{ id: 'autre_a' }, { id: 'northlive_x' }, { id: 'vavoo_fr' }];
  const isFree = (id: string) => id.startsWith('northlive_');
  assert.equal(startCatalog(catalogs, 'vavoo_fr', () => true, isFree)?.id, 'vavoo_fr');
  assert.equal(startCatalog(catalogs, 'vavoo_fr', (id) => id !== 'vavoo_fr', isFree)?.id, 'northlive_x');
  assert.equal(startCatalog(catalogs, 'disparue', () => true, isFree)?.id, 'northlive_x');
  assert.equal(startCatalog([{ id: 'autre_a' }], null, () => true, isFree)?.id, 'autre_a');
});
