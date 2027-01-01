import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { logosFirst, searchChannels } from '../src/utils/vavooChannelGroups.ts';

const { search } = JSON.parse(readFileSync(new URL('./fixtures/tv-direct.json', import.meta.url), 'utf8'));

for (const { name, names, servers = [], query, expected } of search) {
  test(name, () => {
    const channels = names.map((n: string) => ({ name: n }));
    assert.deepEqual(searchChannels(channels, query, () => servers).map((c) => c.name), expected);
  });
}

test('un autre nom de la chaîne suffit, après ceux qui commencent par la recherche', () => {
  const channels = [{ name: 'Une', other: ['CINÉ FHD'] }, { name: 'Ciné 2', other: [] as string[] }];
  assert.deepEqual(searchChannels(channels, 'cine', (c) => c.other).map((c) => c.name), ['Ciné 2', 'Une']);
});

test('les chaînes avec logo passent devant, sans changer leur ordre', () => {
  assert.deepEqual(logosFirst([1, 2, 3, 4], (n) => n % 2 === 0), [2, 4, 1, 3]);
});
