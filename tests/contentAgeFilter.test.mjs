// Âge d'un titre pour un profil limité : ce que le navigateur retient, et combien de temps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const HOUR = 60 * 60 * 1000;

const compile = (path, imports, globals) => {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('import.meta.env', '({ VITE_TMDB_API_KEY: "fictive" })');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(globals), outputText)(module, module.exports, (name) => imports[name], ...Object.values(globals));
  return module.exports;
};

const setup = (answers) => {
  const kept = new Map();
  let now = 1_000_000_000_000;
  let calls = 0;
  class Clock extends Date { static now() { return now; } }
  const ages = compile('../src/utils/contentAgeFilter.ts', { './certificationUtils': compile('../src/utils/certificationUtils.ts', {}, {}) }, {
    Date: Clock,
    sessionStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    fetch: async () => { const [status, body] = answers[Math.min(calls++, answers.length - 1)]; return { ok: status === 200, status, json: async () => body }; },
  });
  return { ...ages, age: () => ages.getContentAge({ id: 1, media_type: 'movie' }), later: (ms) => { now += ms; }, calls: () => calls };
};
const rated = { adult: false, release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ certification: '12', type: 3 }] }] } };

test('panne de TMDB : rien n’est retenu, le titre revient dès la demande suivante', async () => {
  const s = setup([[500, {}], [200, rated]]);
  assert.equal(await s.age(), null);
  assert.equal(await s.age(), 12);
});

test('titre sans classification : retenu 24 heures, comme sur les télés', async () => {
  const s = setup([[200, { release_dates: { results: [] } }]]);
  assert.equal(await s.age(), null);
  s.later(23 * HOUR);
  assert.equal(await s.age(), null);
  assert.equal(s.calls(), 1);
  s.later(2 * HOUR);
  await s.age();
  assert.equal(s.calls(), 2);
});

test('titre « pour adultes » : 18 ans, même classé plus bas', () => {
  const { isContentAllowed, ageCertification } = compile('../src/utils/certificationUtils.ts', {}, {});
  assert.equal(ageCertification('12', true), '18');
  assert.equal(ageCertification('', true), '18');
  assert.equal(ageCertification('12', false), '12');
  assert.equal(isContentAllowed(ageCertification('12', true), 16), false);
});

test('une liste d’une autre forme passe par la même règle', async () => {
  const s = setup([[200, rated]]);
  const items = [{ kind: 'movie', tmdb: 5 }, { kind: 'autre', tmdb: 6 }];
  const asTitle = (item) => ({ id: item.tmdb, media_type: item.kind });
  assert.deepEqual(await s.filterContentByAge(items, 12, asTitle), [items[0]]);
  assert.deepEqual(await s.filterContentByAge(items, 7, asTitle), []);
  assert.deepEqual(await s.filterContentByAge(items, 0, asTitle), items);
});
