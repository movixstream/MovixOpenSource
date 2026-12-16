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
  return { send, outputs, self: globalThis.workerSelves[id] };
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

// ——— Mode Sans perte : décidé par le worker seul, le moteur WASM reste chargé ———

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function losslessWorker(engine) {
  const worker = await loadWorker(engine);
  worker.send({ type: 'set-mode', mode: 'lossless' });
  // Heure de chaque ordre de lecture, pour mesurer les départs.
  worker.plays = [];
  const post = worker.self.postMessage;
  worker.self.postMessage = (message) => {
    if (message.action === 'play') worker.plays.push(Date.now());
    post(message);
  };
  worker.outputs.length = 0;
  return worker;
}

const snapshot = (now, currentTime, isPlaying, extra = {}) => ({
  type: 'local-state',
  state: { now, currentTime, isPlaying, playbackRate: 1, ready: true, ...extra },
});

for (const engine of ['wasm', 'js']) {
test(`Sans perte (${engine}) : le moteur reste chargé et la page reçoit un statut`, async () => {
  const { send, outputs } = await loadWorker(engine);
  outputs.length = 0;
  send({ type: 'set-mode', mode: 'lossless' });
  assert.ok(outputs.some((m) => m.type === 'status'), JSON.stringify(outputs));
  outputs.length = 0;
  send({ type: 'set-mode', mode: 'pro' });
  assert.ok(outputs.some((m) => m.type === 'status'), JSON.stringify(outputs));
  assert.equal(outputs.some((m) => m.type === 'engine'), false);
});

test(`Sans perte (${engine}) : un lecteur en retard ne saute pas, le salon l'attend jusqu'à ce qu'il soit prêt`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 100, true));
  send(snapshot(now + 1500, 100.3, true, { ready: false }));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report'), [{ type: 'lossless-report', waiting: true, position: 100.3, ready: false }]);

  // Le salon s'arrête pour lui : il donne sa position d'arrêt, puis se dit prêt une fois la suite chargée.
  outputs.length = 0;
  send({ type: 'master-state', state: { isPlaying: false, position: 101.4, updatedAt: now + 1600, updatedBy: null } });
  send(snapshot(now + 1700, 100.4, false, { ready: false }));
  send(snapshot(now + 2500, 100.4, false, { ready: true }));
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report').map(({ waiting, position, ready }) => [waiting, position, ready]), [
    [true, 100.4, false],
    [false, 100.4, true],
  ]);
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
});

test(`Sans perte (${engine}) : à une pause planifiée, chacun s'arrête là où il en est`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 50, true));
  send({ type: 'schedule', event: { action: 'pause', position: 50.5, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  await sleep(20);
  assert.deepEqual(outputs.filter((m) => m.type === 'command'), [{ type: 'command', action: 'pause' }]);
});

test(`Sans perte (${engine}) : à trois, le plus en retard repart à l'heure prévue, les autres après exactement leur avance`, async () => {
  const stops = [100, 100.6, 101.2];
  const workers = await Promise.all(stops.map(() => losslessWorker(engine)));
  const now = Date.now();
  // Chacun suivait le salon puis s'est arrêté à sa propre position.
  workers.forEach(({ send }, i) => {
    send({ type: 'master-state', state: { isPlaying: false, position: stops[i], updatedAt: now, updatedBy: null } });
    send(snapshot(now, stops[i], false));
  });
  const scheduledAt = Date.now() + 250;
  workers.forEach(({ send, outputs }) => {
    outputs.length = 0;
    send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: scheduledAt, updatedBy: 'hote' } });
    send({ type: 'schedule', event: { action: 'play', position: 100, scheduledAt, serverNow: scheduledAt - 250, updatedBy: 'hote' } });
  });
  await sleep(1600);

  workers.forEach(({ plays, outputs }, i) => {
    const expected = scheduledAt + (stops[i] - 100) * 1000;
    assert.equal(plays.length, 1, `un seul départ pour ${stops[i]} s`);
    assert.ok(Math.abs(plays[0] - expected) < 60, `${stops[i]} s : départ à ${plays[0] - scheduledAt} ms, attendu ${expected - scheduledAt} ms`);
    // Compte à rebours seulement s'il y a une avance, et il dure cette avance.
    const countdown = outputs.find((m) => m.type === 'hold' && m.until !== null);
    if (i === 0) assert.equal(countdown, undefined);
    else assert.ok(Math.abs(countdown.until - expected) < 60, JSON.stringify(countdown));
  });
});

test(`Sans perte (${engine}) : un lecteur nettement en avance s'arrête et attend exactement son avance`, async () => {
  const { send, outputs, plays } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 200, updatedAt: now - 1000, updatedBy: 'hote' } });
  send(snapshot(now, 201, true));
  send(snapshot(now, 202.5, true));
  assert.deepEqual(outputs.filter((m) => m.type === 'command' && m.action !== 'resetPlaybackRate').map((m) => m.action), ['pause']);
  const countdown = outputs.find((m) => m.type === 'hold' && m.until !== null);
  assert.ok(Math.abs(countdown.until - (now + 1500)) < 60, JSON.stringify(countdown));
  await sleep(1600);
  assert.equal(plays.length, 1);
  assert.ok(Math.abs(plays[0] - (now + 1500)) < 60, `départ à ${plays[0] - now} ms`);
  assert.deepEqual(outputs.at(-2), { type: 'hold', until: null }, 'le compte à rebours disparaît au départ');
});

test(`Sans perte (${engine}) : un petit écart se rattrape en accélérant ou ralentissant, sans pause`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 200, updatedAt: now - 1000, updatedBy: 'hote' } });
  send(snapshot(now, 201, true));
  send(snapshot(now + 100, 201.7, true)); // 0,6 s d'avance
  send(snapshot(now + 200, 200.6, true)); // 0,6 s de retard
  const commands = outputs.filter((m) => m.type === 'command');
  assert.deepEqual(commands.map((m) => m.action), ['setPlaybackRate', 'setPlaybackRate']);
  assert.ok(commands[0].value < 1, `ralentit (${commands[0].value})`);
  assert.ok(commands[1].value > 1, `accélère (${commands[1].value})`);
  assert.deepEqual(outputs.filter((m) => m.type === 'hold' || m.type === 'lossless-report'), []);
});

test(`Sans perte (${engine}) : une reprise reçue pendant un saut part de la position d'arrivée`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: false, position: 20, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 20, false));
  outputs.length = 0;
  send({ type: 'master-state', state: { isPlaying: false, position: 80, updatedAt: now + 250, updatedBy: 'hote' } });
  send({ type: 'schedule', event: { action: 'seek', position: 80, scheduledAt: now + 250, serverNow: now, updatedBy: 'hote' } });
  send({ type: 'master-state', state: { isPlaying: true, position: 80, updatedAt: now + 300, updatedBy: 'hote' } });
  send({ type: 'schedule', event: { action: 'play', position: 80, scheduledAt: now + 300, serverNow: now + 50, updatedBy: 'hote' } });
  assert.deepEqual(outputs.filter((m) => m.type !== 'status'), [], 'rien avant d\'être arrivé : ni compte à rebours, ni départ');
  await sleep(280);
  assert.deepEqual(outputs.filter((m) => m.type === 'command').map((m) => [m.action, m.value]), [['seek', 80]]);
});

test(`Sans perte (${engine}) : un saut voulu est suivi par tous, sans que son auteur le refasse`, async () => {
  const author = await losslessWorker(engine);
  const other = await losslessWorker(engine);
  const now = Date.now();
  for (const { send } of [author, other]) {
    send({ type: 'master-state', state: { isPlaying: true, position: 20, updatedAt: now, updatedBy: 'hote' } });
    send(snapshot(now, 20, true));
  }
  // L'auteur a sauté chez lui, aussitôt.
  author.send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'moi' }, local: true });
  author.send(snapshot(now, 50.2, true));
  assert.deepEqual(author.outputs.filter((m) => m.action === 'seek'), []);
  author.outputs.length = 0;
  other.outputs.length = 0;
  for (const { send } of [author, other]) {
    send({ type: 'schedule', event: { action: 'seek', position: 50, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  }
  await sleep(20);
  assert.deepEqual(author.outputs.filter((m) => m.action === 'seek'), []);
  assert.deepEqual(other.outputs.filter((m) => m.action === 'seek'), [{ type: 'command', action: 'seek', value: 50, force: true }]);
});

test(`Sans perte (${engine}) : pendant un saut annoncé, le lecteur n'attend ni ne retient personne`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 20, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 20, true));
  outputs.length = 0;
  // Le salon saute à 50 : son état arrive juste avant l'ordre, le lecteur est encore à 20.
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now + 250, updatedBy: 'hote' } });
  send(snapshot(now + 50, 20.05, true));
  send({ type: 'schedule', event: { action: 'seek', position: 50, scheduledAt: now + 250, serverNow: now, updatedBy: 'hote' } });
  send(snapshot(now + 100, 20.1, true));
  assert.deepEqual(outputs.filter((m) => m.type !== 'status'), [], 'ni attente, ni pause, ni saut de placement');
  await sleep(300);
  assert.deepEqual(outputs.filter((m) => m.type !== 'status'), [{ type: 'command', action: 'seek', value: 50, force: true }]);
});

test(`Sans perte (${engine}) : un arrivant est placé d'un saut, ensuite plus jamais`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 300, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 0, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => m.value), [300]);
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report'), [], 'pas encore placé : il ne retient pas le salon');

  assert.deepEqual(outputs.filter((m) => m.type === 'placed'), []);

  outputs.length = 0;
  send(snapshot(now + 500, 300.4, true));
  assert.deepEqual(outputs.filter((m) => m.type === 'placed'), [{ type: 'placed' }], 'la page sait qu\'il peut agir sur le salon');
  send(snapshot(now + 3000, 301, true, { ready: false }));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
  assert.equal(outputs.filter((m) => m.type === 'lossless-report' && m.waiting).length, 1);
});
}

test('Sans perte (wasm) : choisi avant la fin du chargement, le moteur WASM se charge quand même', async () => {
  await loadWorker('wasm', (send) => send({ type: 'set-mode', mode: 'lossless' }));
});
