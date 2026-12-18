import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const repo = fileURLToPath(new URL('..', import.meta.url));

// Charge le vrai worker Sync Pro, avec le vrai moteur WASM de public/ ou son
// repli JavaScript, dans son propre faux `self` qui enregistre ce qu'il renvoie au salon.
let instances = 0;
async function loadWorker(engine) {
  const dir = mkdtempSync(join(tmpdir(), 'wp-sync-worker-'));
  const transpile = (file) => ts.transpileModule(readFileSync(join(repo, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const id = instances++;
  writeFileSync(join(dir, 'watchpartySync.mjs'), transpile('src/utils/watchpartySync.ts'));
  writeFileSync(join(dir, 'worker.mjs'), `const self = globalThis.workerSelves[${id}];\n${transpile('src/workers/watchpartySync.worker.ts')
    .replace("'../utils/watchpartySync'", "'./watchpartySync.mjs'")}`);

  const listeners = [];
  const outputs = [];
  globalThis.workerSelves ??= [];
  globalThis.workerSelves[id] = {
    // Sans WASM dans le dossier temporaire, le worker passe à son repli JavaScript.
    location: { origin: pathToFileURL(engine === 'wasm' ? join(repo, 'public') : dir).href },
    addEventListener: (_type, listener) => listeners.push(listener),
    postMessage: (message) => outputs.push(message),
    setTimeout,
    clearTimeout,
  };
  // Le chargeur wasm-bindgen passe par fetch, qui ne lit pas les fichiers locaux.
  globalThis.fetch = async (url) => new Response(readFileSync(fileURLToPath(url)), {
    headers: { 'Content-Type': 'application/wasm' },
  });
  await import(pathToFileURL(join(dir, 'worker.mjs')).href);

  const send = (data) => listeners.forEach((listener) => listener({ data }));
  send({ type: 'init', mode: 'classic', state: null });
  send({ type: 'set-mode', mode: 'pro' });
  for (let i = 0; i < 100 && !outputs.some((m) => m.type === 'engine'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(outputs.find((m) => m.type === 'engine'), { type: 'engine', implementation: engine });
  // Modules chargés et moteur choisi : le dossier temporaire ne sert plus.
  rmSync(dir, { recursive: true, force: true });
  return { send, outputs };
}

for (const engine of ['wasm', 'js']) {
test(`Sync Pro (${engine}) : le moteur suit les positions envoyées en continu par l'hôte`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();

  // L'invité est arrivé pendant la lecture, puis l'hôte se déplace à 30 s.
  send({ type: 'master-state', state: { isPlaying: true, position: 10, updatedAt: now, updatedBy: 'hote' } });
  send({ type: 'schedule', event: { action: 'seek', position: 30, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  send({ type: 'local-state', state: { now, currentTime: 30, isPlaying: true, playbackRate: 1 } });
  assert.equal(outputs.some((m) => m.action === 'pause'), false, 'l\'hôte joue : l\'invité ne doit pas être mis en pause');

  // Position suivante de l'hôte, 20 s plus loin : l'invité doit la rejoindre.
  outputs.length = 0;
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'hote' } });
  send({ type: 'local-state', state: { now: now + 1500, currentTime: 31.5, isPlaying: true, playbackRate: 1 } });
  const seek = outputs.find((m) => m.action === 'seek');
  assert.ok(seek && Math.abs(seek.value - 51.5) < 0.1, `recalage attendu vers 51,5 s, reçu ${JSON.stringify(outputs)}`);
});

test(`Sync Pro (${engine}) : à la pause, l'invité s'aligne sur l'image de l'hôte`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();

  // La pause est arrivée en retard : l'invité s'est arrêté 0,7 s avant l'image de l'hôte.
  send({ type: 'master-state', state: { isPlaying: false, position: 12, updatedAt: now, updatedBy: 'hote' } });
  send({ type: 'local-state', state: { now, currentTime: 11.3, isPlaying: false, playbackRate: 1 } });

  assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => m.value), [12]);
});

test(`Sync Pro (${engine}) : un saut de l'hôte est imposé, un recalage de dérive ne l'est pas`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();

  // Saut planifié de l'hôte : le salon doit l'appliquer même si la vidéo charge encore.
  send({ type: 'master-state', state: { isPlaying: true, position: 10, updatedAt: now, updatedBy: 'hote' } });
  send({ type: 'schedule', event: { action: 'seek', position: 30, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), [{ type: 'command', action: 'seek', value: 30, force: true }]);

  // Dérive constatée par le moteur : simple recalage, que le salon peut différer.
  outputs.length = 0;
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'hote' } });
  send({ type: 'local-state', state: { now: now + 1500, currentTime: 31.5, isPlaying: true, playbackRate: 1 } });
  const drift = outputs.filter((m) => m.action === 'seek');
  assert.equal(drift.length, 1, JSON.stringify(outputs));
  assert.notEqual(drift[0].force, true);
});
}
