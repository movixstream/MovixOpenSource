import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { sourceFunction } from './helpers/sourceFunction.mjs';

// Le site n'efface la clé VIP que si le serveur la refuse vraiment : l'effacer
// la retire aussi de tous les profils du compte.
const KEY = 'VIP-ESSAI';

async function check(status: number, body: unknown) {
  const data = new Map([['access_code', KEY], ['access_code_expires', 'never'], ['is_vip', 'true']]);
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const source = readFileSync(new URL('../src/utils/vipUtils.ts', import.meta.url), 'utf8')
    .replace('import.meta.env.VITE_MAIN_API', JSON.stringify('https://vip.test'));
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {} as typeof import('../src/utils/vipUtils.ts');
  new Function('exports', 'require', 'localStorage', 'window', 'fetch', 'console', js)(
    exports,
    () => ({ readLocalStorage: localStorage.getItem }),
    localStorage,
    { dispatchEvent: () => true },
    async () => new Response(JSON.stringify(body), { status }),
    { warn: () => {} },
  );
  const vip = await exports.checkVipStatus(true);
  return { vip, key: localStorage.getItem('access_code') };
}

test('serveur en panne (503) : la clé et le VIP restent', async () => {
  assert.deepEqual(await check(503, { error: 'Vérification indisponible' }), { vip: true, key: KEY });
});

test('réponse sans verdict : la clé et le VIP restent', async () => {
  assert.deepEqual(await check(200, {}), { vip: true, key: KEY });
});

test('clé refusée : elle est effacée', async () => {
  assert.deepEqual(await check(200, { vip: false, reason: 'key_expired' }), { vip: false, key: null });
});

test('date de fin lue en texte, en secondes ou en millisecondes', () => {
  const parse = (raw: string | number) => sourceFunction('src/utils/vipUtils.ts', 'parseVipExpiry', {})(raw)?.toISOString() ?? null;
  const expected = '2027-01-01T00:00:00.000Z';
  assert.deepEqual([expected, 1798761600, '1798761600000', 'never'].map(parse), [expected, expected, expected, null]);
});
