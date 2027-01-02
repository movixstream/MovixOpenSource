// Publicités +18 : jamais pour un profil limité, ni tant que le profil d'un compte n'est pas connu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ts = createRequire(import.meta.url)('typescript');

const setup = (stored) => {
  const { outputText } = ts.transpileModule(readFileSync(new URL('../src/utils/adAdultMode.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  const window = new EventTarget();
  new Function('module', 'exports', 'require', 'localStorage', 'window', outputText)(module, module.exports,
    () => ({ getMonetizationConfig: () => ({ adultDefault: true }), subscribeToMonetizationConfig: () => () => {} }),
    { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } }, window);
  return module.exports;
};

test('profil limité : coupées, quel que soit le réglage', () => {
  const ads = setup({ auth_token: 'x', settings_ad_popup_adult: 'true' });
  ads.setAdultAdsProfileLimit(12);
  assert.equal(ads.isAdultAdsEnabled(), false);
  ads.setAdultAdsProfileLimit(0);
  assert.equal(ads.isAdultAdsEnabled(), true);
});

test('compte relié, profil pas encore lu : coupées ; sans compte : le réglage', () => {
  assert.equal(setup({ auth_token: 'x' }).isAdultAdsEnabled(), false);
  assert.equal(setup({}).isAdultAdsEnabled(), true);
  assert.equal(setup({ settings_ad_popup_adult: 'false' }).isAdultAdsEnabled(), false);
});

test('changer de profil prévient les pages ouvertes', () => {
  const ads = setup({ auth_token: 'x' });
  const seen = [];
  ads.subscribeToAdultAdsChanges((on) => seen.push(on));
  ads.setAdultAdsProfileLimit(0);
  ads.setAdultAdsProfileLimit(16);
  assert.deepEqual(seen, [true, false]);
});
