// File d'attente des images TMDB du service worker
// (src/workers/mediaColor.serviceWorker.ts), empaquetée avec esbuild et
// exécutée avec un faux `fetch` et un faux CacheStorage.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(join(repo, 'package.json'));
const work = mkdtempSync(join(tmpdir(), 'movix-tmdb-queue-'));
after(() => rmSync(work, { recursive: true, force: true }));

const esbuild = require('esbuild');
const SLOT_MAX_MS = 60;
let counter = 0;

// Un module neuf par test : la file et ses compteurs vivent au niveau du module.
async function loadWorker() {
  const out = join(work, `sw-${++counter}.mjs`);
  await esbuild.build({
    entryPoints: [join(repo, 'src/workers/mediaColor.serviceWorker.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile: out,
    alias: { '@': join(repo, 'src') },
    logLevel: 'silent',
  });
  const code = readFileSync(out, 'utf8');
  assert.match(code, /IMAGE_FETCH_SLOT_MAX_MS = 8e3/);
  writeFileSync(out, code.replace('IMAGE_FETCH_SLOT_MAX_MS = 8e3', `IMAGE_FETCH_SLOT_MAX_MS = ${SLOT_MAX_MS}`));
  return import(pathToFileURL(out).href);
}

const store = new Map();
globalThis.self = { location: { origin: 'https://movix.example' }, addEventListener() {} };
globalThis.caches = {
  open: async () => ({
    match: async (key) => store.get(key),
    put: async (key, response) => { await response.arrayBuffer(); store.set(key, new Response('cached')); },
    keys: async () => [...store.keys()],
    delete: async (key) => store.delete(key),
  }),
};

const started = [];
let respond = () => {};
globalThis.fetch = (request) => {
  started.push(request.url);
  return respond(request);
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const image = (i) => ({ url: `https://image.tmdb.org/t/p/w342/poster${i}.jpg`, mode: 'cors' });

test('40 affiches à 30 ms : plus de 6 à la fois', async () => {
  store.clear(); started.length = 0;
  const { handleTmdbImage } = await loadWorker();
  let active = 0; let peak = 0; let busy = 0; let first = 0;
  respond = async () => {
    active++; peak = Math.max(peak, active);
    const start = performance.now();
    first ||= start;
    await delay(30);
    busy += performance.now() - start;
    active--;
    return new Response('img');
  };
  const responses = await Promise.all(Array.from({ length: 40 }, (_, i) => handleTmdbImage(image(i))));
  const elapsed = performance.now() - first;
  assert.equal(responses.length, 40);
  assert.ok(peak > 6 && peak <= 16, `pic de requêtes simultanées : ${peak}`);
  // Moyenne sur toute la durée, et non un temps limite : une machine chargée ralentit les deux de la même façon.
  assert.ok(busy / elapsed > 6, `${(busy / elapsed).toFixed(1)} images à la fois en moyenne`);
});

test('la dernière image demandée passe en premier quand la file est pleine', async () => {
  store.clear(); started.length = 0;
  const { handleTmdbImage } = await loadWorker();
  const gates = [];
  respond = () => new Promise((resolve) => gates.push(() => resolve(new Response('img'))));
  const busy = Array.from({ length: 16 }, (_, i) => handleTmdbImage(image(i)));
  await delay(5);
  const old = handleTmdbImage(image(100));
  await delay(1);
  const recent = handleTmdbImage(image(101));
  await delay(5);
  assert.equal(started.length, 16);
  gates.shift()();
  await delay(10);
  assert.equal(started[16], image(101).url, 'l’image la plus récente doit partir d’abord');
  gates.splice(0).forEach((open) => open());
  await delay(10);
  gates.splice(0).forEach((open) => open());
  await Promise.all([...busy, old, recent]);
});

test('une image bloquée rend sa place au bout du délai', async () => {
  store.clear(); started.length = 0;
  const { handleTmdbImage } = await loadWorker();
  respond = (request) => (request.url.includes('stuck')
    ? new Promise(() => {})
    : Promise.resolve(new Response('img')));
  for (let i = 0; i < 16; i++) void handleTmdbImage({ url: `https://image.tmdb.org/t/p/w342/stuck${i}.jpg`, mode: 'cors' });
  await delay(5);
  const t0 = Date.now();
  const response = await handleTmdbImage(image(1));
  const waited = Date.now() - t0;
  assert.equal(await response.text(), 'img');
  assert.ok(waited >= SLOT_MAX_MS - 15 && waited < SLOT_MAX_MS + 200, `attente : ${waited} ms`);
});
