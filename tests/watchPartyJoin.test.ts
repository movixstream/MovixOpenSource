import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Le module contient un `enum` : Node ne sait pas l'importer sans transformation.
const source = readFileSync(new URL('../src/utils/watchparty.ts', import.meta.url), 'utf8');
const { partyCodeFrom } = await import(`data:text/javascript,${encodeURIComponent(
  ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText,
)}`);

test('code du salon : tapé, collé avec des espaces, ou pris dans un lien d’invitation', () => {
  assert.equal(partyCodeFrom('ab2cd3'), 'AB2CD3');
  assert.equal(partyCodeFrom(' ab2-cd3 99'), 'AB2CD3');
  assert.equal(partyCodeFrom('Viens ! https://exemple.test/watchparty/join/ab2cd3?x=1'), 'AB2CD3');
  assert.equal(partyCodeFrom('ab2'), 'AB2');
});
