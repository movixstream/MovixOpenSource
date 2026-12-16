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
// `beforeEngine` reçoit `send` pendant que le moteur se charge encore.
async function loadWorker(engine, beforeEngine = () => {}) {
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
  beforeEngine(send);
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

test(`Sync Pro (${engine}) : lecture et pause planifiées sont des ordres imposés, que l'hôte suit aussi`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'schedule', event: { action: 'play', position: 10, scheduledAt: now, serverNow: now, updatedBy: 'co-hote' } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  send({ type: 'schedule', event: { action: 'pause', position: 12, scheduledAt: now, serverNow: now, updatedBy: 'vote' } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(
    outputs.filter((m) => m.action === 'play' || m.action === 'pause').map(({ action, force }) => [action, force]),
    [['play', true], ['pause', true]],
  );
  // La pause donne l'image où le salon s'arrête.
  assert.equal(outputs.find((m) => m.action === 'pause').value, 12);
});

test(`Sync Pro (${engine}) : l'action locale d'un participant est ramenée à l'heure du serveur`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  // L'horloge du serveur a 5 s d'avance sur celle de cet appareil.
  for (let i = 0; i < 3; i++) {
    send({ type: 'probe-result', result: { probeId: `p${i}`, clientSentAt: now, serverReceivedAt: now + 5000, serverSentAt: now + 5000, clientReceivedAt: now } });
  }
  // Ce participant (mode démocratique) saute à 50 s ; son état local est daté par son horloge.
  outputs.length = 0;
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'moi' }, local: true });
  send({ type: 'local-state', state: { now: now + 1000, currentTime: 51, isPlaying: true, playbackRate: 1 } });
  // Il est exactement où il doit être : aucun recalage.
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
});

test(`Sync Pro (${engine}) : mesures d'horloge reçues pendant le chargement du moteur`, async () => {
  const now = Date.now();
  // L'horloge du serveur a 5 s d'avance ; les mesures arrivent avant le moteur.
  const { send, outputs } = await loadWorker(engine, (early) => {
    for (let i = 0; i < 3; i++) {
      early({ type: 'probe-result', result: { probeId: `p${i}`, clientSentAt: now, serverReceivedAt: now + 5000, serverSentAt: now + 5000, clientReceivedAt: now } });
    }
  });
  outputs.length = 0;
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'moi' }, local: true });
  send({ type: 'local-state', state: { now: now + 3000, currentTime: 53, isPlaying: true, playbackRate: 1 } });
  // Action locale et position attendue utilisent le même décalage : aucun recalage.
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
});

test(`Sync Pro (${engine}) : deux ordres planifiés rapprochés s'exécutent tous les deux, dans l'ordre`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  // Un participant relance la lecture puis saut aussitôt : l'hôte doit suivre les deux.
  send({ type: 'schedule', event: { action: 'play', position: 40, scheduledAt: now + 50, serverNow: now, updatedBy: 'autre' } });
  send({ type: 'schedule', event: { action: 'seek', position: 80, scheduledAt: now + 60, serverNow: now, updatedBy: 'autre' } });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.deepEqual(
    outputs.filter((m) => m.force).map(({ action, value }) => [action, value]),
    [['play', 40], ['seek', 80]],
  );
});

test(`Sync Pro (${engine}) : un geste local annule l'ordre planifié reçu juste avant`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  // Pause d'un autre participant, prévue dans 100 ms…
  send({ type: 'schedule', event: { action: 'pause', position: 12, scheduledAt: now + 100, serverNow: now, updatedBy: 'autre' } });
  // …mais ce participant relance la lecture avant : son geste passe après au serveur.
  send({ type: 'master-state', state: { isPlaying: true, position: 12, updatedAt: now, updatedBy: 'moi' }, local: true });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual(outputs.filter((m) => m.action === 'pause'), []);
});
}
