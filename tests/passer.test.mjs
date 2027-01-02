// Cas partagés avec les télés (`tests/fixtures/passer.json`), joués par le code du site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const load = (file) => {
  const js = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', js)(require, mod, mod.exports);
  return mod.exports;
};
const { applyProviderPreferences, mergeTrustedProposals } = load('../src/utils/segmentConsensus.ts');
const { getSkipSettings, resolveSegmentMode } = load('../src/utils/skipSegmentPrefs.ts');
const cases = JSON.parse(readFileSync(new URL('./fixtures/passer.json', import.meta.url), 'utf8'));

const read = (settings) => {
  globalThis.localStorage = { getItem: () => (settings === null ? null : JSON.stringify(settings)) };
  return getSkipSettings();
};

for (const c of cases.mode) test(`mode : ${c.name}`, () => {
  assert.equal(resolveSegmentMode(read(c.settings), c.kind), c.mode);
});

for (const c of cases.segments) test(`passages : ${c.name}`, () => {
  const settings = read(c.settings);
  const base = applyProviderPreferences(c.segments, settings, c.duration);
  const all = settings.trustPendingProposals ? mergeTrustedProposals(base, c.community, settings, c.duration) : base;
  const kept = all.filter((s) => resolveSegmentMode(settings, s.type) !== 'off');
  assert.deepEqual(kept.map((s) => [s.type, s.start, s.end]), c.expected);
});

for (const c of cases.button) test(`bouton : ${c.name}`, () => {
  const settings = read(c.settings);
  assert.equal(resolveSegmentMode(settings, 'intro') === 'button' && c.at >= c.start + settings.promptDelay, c.shown);
});
