import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isPlayerSwitchOn, PLAYER_SWITCHES, savePlayerSwitch, type PlayerSwitch } from '../src/utils/playerSwitches.ts';

const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value),
} });

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

for (const [name, key] of Object.entries(PLAYER_SWITCHES) as [PlayerSwitch, string][]) {
  test(`${name} : lire le réglage n’écrit rien, le choisir l’écrit`, () => {
    stored.clear();
    assert.equal(isPlayerSwitchOn(name), true);
    assert.equal(stored.size, 0);
    savePlayerSwitch(name, false);
    assert.deepEqual([...stored], [[key, 'false']]);
    assert.equal(isPlayerSwitchOn(name), false);
  });

  test(`${name} : le lecteur passe par le réglage commun`, () => {
    const player = read('components/HLSPlayer.tsx');
    assert.ok(player.includes(`usePlayerSwitch('${name}')`));
    assert.ok(!player.includes(key));
  });
}

test('une valeur abîmée vaut « activé »', () => {
  stored.set(PLAYER_SWITCHES.keepPip, 'oui');
  assert.equal(isPlayerSwitchOn('keepPip'), true);
});

test('seul le bouton enregistre, jamais l’ouverture du lecteur', () => {
  const hook = read('hooks/usePlayerSwitch.ts');
  assert.equal(hook.match(/savePlayerSwitch\(/g)?.length, 1);
  assert.match(hook, /const choose = useCallback\(\(next: boolean\) => \{\s*setOn\(next\);\s*savePlayerSwitch\(name, next\);/);
});
