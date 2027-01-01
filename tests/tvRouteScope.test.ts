import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Le registry est du TSX qui importe des composants React : on lit la source
// plutôt que de l'importer (même approche que settingsSearch.test.ts pour les
// contrats de composants).
const source = await readFile(new URL('../src/routing/registry.tsx', import.meta.url), 'utf8');

function isExcluded(path: string): boolean {
  const line = source
    .split('\n')
    .find((l) => l.includes(`{ path: '${path}',`));
  assert.ok(line, `route ${path} absente du registry`);
  return line.includes('tvExcluded: true');
}

test('le périmètre V1 exclut WatchParty, VIP, admin, Wrapped et CineGraph', () => {
  const excluded = [
    '/watchparty/list', '/watchparty/create', '/watchparty/room/:roomId',
    '/watchparty/join', '/watchparty/join/:code',
    '/vip', '/vip/don', '/vip/invoice/:publicId', '/vip/cadeau/:giftToken', '/vip/invoices',
    '/cinegraph', '/wrapped', '/wrapped/:year', '/admin',
  ];
  for (const path of excluded) {
    assert.equal(isExcluded(path), true, `${path} devrait être tvExcluded`);
  }
});

const CLOSED = [
  '/watchparty/list', '/watchparty/create', '/watchparty/room/:roomId', '/watchparty/join', '/watchparty/join/:code',
  '/live-tv', '/ftv', '/ftv/info/:encoded', '/ftv/watch/:encoded',
  '/cinegraph', '/list-catalog', '/list/:shareCode', '/wrapped', '/wrapped/:year',
  '/wishboard', '/wishboard/new', '/wishboard/my-requests', '/wishboard/submit-link',
];

test("les pages sans restriction d'âge sont fermées aux profils limités, et elles seules", () => {
  const closed = source.split('\n').filter((line) => line.includes("guard: 'ageUnrestricted'"))
    .map((line) => /path: '([^']+)'/.exec(line)?.[1]);
  assert.deepEqual(closed.sort(), [...CLOSED].sort());
});

test('chaque page fermée dit pourquoi, en français et en anglais', async () => {
  const reasons = source.split('\n').filter((line) => line.includes("guard: 'ageUnrestricted'"))
    .map((line) => /ageReason: '([^']+)'/.exec(line)?.[1]);
  for (const lang of ['fr', 'en']) {
    const texts = JSON.parse(await readFile(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8')).ageBlocked;
    for (const reason of reasons) assert.ok(reason && texts[reason], `${lang} : ${reason}`);
  }
});

test('le menu tire les liens à masquer du registry, sans liste recopiée', async () => {
  const header = await readFile(new URL('../src/components/Header.tsx', import.meta.url), 'utf8');
  assert.match(header, /ageUnrestricted \|\| !isClosedToAgeLimit\(item\.path\)/);
});

test("les trois lecteurs passent par le même contrôle d'âge", () => {
  const routes = source.split('\n').filter((line) => line.includes("{ path: '/watch/"));
  assert.equal(routes.length, 4);
  for (const route of routes) assert.match(route, /ageCheck: '(movie|tv)'/);
});

test('le cœur du produit reste accessible sur TV', () => {
  const included = [
    '/movies', '/tv-shows', '/anime', '/search', '/settings',
    '/movie/:id', '/tv/:id',
    '/watch/movie/:tmdbid', '/watch/tv/:tmdbid/s/:season/e/:episode',
    '/profile', '/profile-management',
  ];
  for (const path of included) {
    assert.equal(isExcluded(path), false, `${path} ne doit pas être exclu de la V1 TV`);
  }
});

test('App.tsx monte bien les routes filtrées et non ROUTES', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /VISIBLE_ROUTES\.map\(renderRouteEntry\)/);
  assert.doesNotMatch(app, /\{ROUTES\.map\(renderRouteEntry\)\}/);
  assert.match(app, /isTvPlatform\(\)\s*\n?\s*\?\s*ROUTES\.filter\(\(route\) => !route\.tvExcluded\)/);
});
