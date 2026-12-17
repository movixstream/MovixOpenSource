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
  writeFileSync(join(dir, 'watchpartySyncEngine.mjs'), transpile('src/utils/watchpartySyncEngine.ts')
    .replace("'./watchpartySync'", "'./watchpartySync.mjs'"));
  writeFileSync(join(dir, 'worker.mjs'), `const self = globalThis.workerSelves[${id}];\n${transpile('src/workers/watchpartySync.worker.ts')
    .replace("'../utils/watchpartySync'", "'./watchpartySync.mjs'")
    .replace("'../utils/watchpartySyncEngine'", "'./watchpartySyncEngine.mjs'")}`);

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const snapshot = (now, currentTime, isPlaying, extra = {}) => ({
  type: 'local-state',
  state: { now, currentTime, isPlaying, playbackRate: 1, ready: true, ...extra },
});

const commands = (outputs) => outputs.filter((m) => m.type === 'command');

// Lecteur Fluide déjà placé sur un salon qui joue à `position` depuis `now`.
async function placedFluid(engine, position = 100) {
  const worker = await loadWorker(engine);
  const now = Date.now();
  worker.send({ type: 'master-state', state: { isPlaying: true, position, updatedAt: now, updatedBy: 'hote' } });
  worker.send(snapshot(now, position, true));
  worker.outputs.length = 0;
  return { ...worker, now };
}

for (const engine of ['wasm', 'js']) {
test(`Fluide (${engine}) : un arrivant est placé d'un saut, puis plus aucun saut automatique`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 300, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 0, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), [{ type: 'command', action: 'seek', value: 300 }]);
  outputs.length = 0;
  send(snapshot(now + 300, 300.2, true));
  assert.deepEqual(outputs.filter((m) => m.type === 'placed'), [{ type: 'placed' }]);

  // Placé : même 3 s de retard ne le font plus sauter.
  outputs.length = 0;
  send(snapshot(now + 3000, 300, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
});

test(`Fluide (${engine}) : un lecteur qui n'arrive pas à se placer n'est pas relancé sans fin`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 300, updatedAt: now, updatedBy: 'hote' } });
  // Le saut n'a pas pu se faire (vidéo encore en chargement) : trois essais, pas plus.
  for (let i = 0; i < 5; i++) send(snapshot(now + i * 1300, 0, true));
  assert.equal(outputs.filter((m) => m.action === 'seek').length, 3);
  // Ensuite, c'est à la personne de rejoindre.
  const gaps = outputs.filter((m) => m.type === 'gap');
  assert.ok(gaps.length > 0 && gaps.every((m) => m.seconds > 300 && !m.detached), JSON.stringify(gaps));
});

test(`Fluide (${engine}) : un nouveau saut de placement attend que le précédent ait chargé`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 300, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 0, true));
  // Arrivé à 300, il charge : le salon avance sans qu'on coupe ce chargement.
  send(snapshot(now + 1300, 300, true, { ready: false }));
  send(snapshot(now + 4000, 300, true, { ready: false }));
  assert.equal(outputs.filter((m) => m.action === 'seek').length, 1);
  // Chargé, mais 4 s derrière : un second saut, cette fois compensé par la page.
  send(snapshot(now + 4100, 300.1, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => Math.round(m.value)), [300, 304]);
});

test(`Fluide (${engine}) : sous 0,5 s rien, au-delà la vitesse corrige (3 % au plus) jusqu'à 0,1 s`, async () => {
  const { send, outputs, now } = await placedFluid(engine);
  send(snapshot(now + 1000, 100.7, true)); // 0,3 s de retard
  assert.deepEqual(commands(outputs), []);
  send(snapshot(now + 2000, 101.2, true)); // 0,8 s de retard
  send(snapshot(now + 3000, 99, true)); // 4 s de retard
  send(snapshot(now + 4000, 103.7, true)); // 0,3 s : la correction continue
  send(snapshot(now + 5000, 104.95, true)); // 0,05 s : elle s'arrête
  assert.deepEqual(commands(outputs).map((m) => [m.action, m.value && Math.round(m.value * 1000) / 1000]), [
    ['setPlaybackRate', 1.03],
    ['setPlaybackRate', 1.018],
    ['resetPlaybackRate', undefined],
  ]);
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), []);
});

test(`Fluide (${engine}) : au-delà de 5 s, ni saut ni vitesse, la personne choisit de rejoindre`, async () => {
  const { send, outputs, now } = await placedFluid(engine);
  send(snapshot(now + 2000, 101, true)); // 1 s de retard : correction
  send(snapshot(now + 10000, 102, true)); // 8 s de retard
  assert.deepEqual(commands(outputs).map((m) => m.action), ['setPlaybackRate', 'resetPlaybackRate']);
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), [{ type: 'gap', seconds: 8, detached: false }]);

  // « Rejoindre » : le lecteur se replace sur le salon et le bandeau disparaît.
  outputs.length = 0;
  send({ type: 'rejoin' });
  send(snapshot(now + 10100, 102.1, true));
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), [{ type: 'gap', seconds: null, detached: false }]);
  const seek = outputs.find((m) => m.action === 'seek');
  assert.ok(seek && Math.abs(seek.value - 110.1) < 0.1, JSON.stringify(outputs));
});

test(`Fluide (${engine}) : pause perso, plus aucun ordre ni correction jusqu'à « Rejoindre »`, async () => {
  const { send, outputs, now } = await placedFluid(engine);
  send({ type: 'detach' });
  send(snapshot(now + 1000, 100.2, false));
  send({ type: 'schedule', event: { action: 'seek', position: 400, scheduledAt: now + 1000, serverNow: now, updatedBy: 'hote' } });
  send({ type: 'schedule', event: { action: 'pause', position: 400, scheduledAt: now + 1000, serverNow: now, updatedBy: 'hote' } });
  await sleep(30);
  send(snapshot(now + 2000, 100.2, false));
  assert.deepEqual(commands(outputs), []);
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), [
    { type: 'gap', seconds: 0.8, detached: true },
    { type: 'gap', seconds: 299.8, detached: true },
  ]);
});

test(`Fluide (${engine}) : lecture planifiée, chacun repart à l'heure prévue d'où il est`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: false, position: 50, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 50.3, false));
  outputs.length = 0;
  send({ type: 'schedule', event: { action: 'play', position: 50, scheduledAt: now + 150, serverNow: now, updatedBy: 'hote' } });
  // Le filet de sécurité ne devance pas l'ordre.
  send(snapshot(Date.now(), 50.3, false));
  assert.deepEqual(commands(outputs), []);
  await sleep(200);
  assert.deepEqual(commands(outputs), [{ type: 'command', action: 'play' }]);
});

test(`Fluide (${engine}) : pause planifiée, qui est en avance recule jusqu'à l'image, les autres restent`, async () => {
  const ahead = await placedFluid(engine, 50);
  const behind = await placedFluid(engine, 50);
  ahead.send(snapshot(Date.now(), 50.6, true));
  behind.send(snapshot(Date.now(), 49.8, true));
  for (const { send, outputs } of [ahead, behind]) {
    outputs.length = 0;
    send({ type: 'schedule', event: { action: 'pause', position: 50.2, scheduledAt: Date.now(), serverNow: Date.now(), updatedBy: 'hote' } });
  }
  await sleep(20);
  assert.deepEqual(commands(ahead.outputs), [
    { type: 'command', action: 'pause' },
    { type: 'command', action: 'seek', value: 50.2, force: true },
  ]);
  assert.deepEqual(commands(behind.outputs), [{ type: 'command', action: 'pause' }]);
});

test(`Fluide (${engine}) : un saut planifié est suivi même pendant un chargement, pas par son auteur`, async () => {
  const other = await placedFluid(engine, 10);
  const author = await placedFluid(engine, 10);
  author.send(snapshot(Date.now(), 30.1, true));
  for (const { send, outputs } of [other, author]) {
    outputs.length = 0;
    send({ type: 'schedule', event: { action: 'seek', position: 30, scheduledAt: Date.now(), serverNow: Date.now(), updatedBy: 'hote' } });
  }
  await sleep(20);
  assert.deepEqual(other.outputs.filter((m) => m.action === 'seek'), [{ type: 'command', action: 'seek', value: 30, force: true }]);
  assert.deepEqual(author.outputs.filter((m) => m.action === 'seek'), []);
});

test(`Fluide (${engine}) : l'action locale d'un participant est ramenée à l'heure du serveur`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  // L'horloge du serveur a 5 s d'avance sur celle de cet appareil.
  for (let i = 0; i < 3; i++) {
    send({ type: 'probe-result', result: { probeId: `p${i}`, clientSentAt: now, serverReceivedAt: now + 5000, serverSentAt: now + 5000, clientReceivedAt: now } });
  }
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'moi' }, local: true });
  outputs.length = 0;
  send(snapshot(now + 1000, 51, true));
  // Il est exactement où il doit être : ni saut ni vitesse.
  assert.deepEqual(commands(outputs), []);
  assert.deepEqual(outputs.filter((m) => m.type === 'status').map((m) => m.status), ['perfect']);
});

test(`Fluide (${engine}) : mesures d'horloge reçues pendant le chargement du moteur`, async () => {
  const now = Date.now();
  // L'horloge du serveur a 5 s d'avance ; les mesures arrivent avant le moteur.
  const { send, outputs } = await loadWorker(engine, (early) => {
    for (let i = 0; i < 3; i++) {
      early({ type: 'probe-result', result: { probeId: `p${i}`, clientSentAt: now, serverReceivedAt: now + 5000, serverSentAt: now + 5000, clientReceivedAt: now } });
    }
  });
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'moi' }, local: true });
  outputs.length = 0;
  send(snapshot(now + 3000, 53, true));
  // Action locale et position attendue utilisent le même décalage : rien à corriger.
  assert.deepEqual(commands(outputs), []);
});

test(`Fluide (${engine}) : deux ordres planifiés rapprochés s'exécutent tous les deux, dans l'ordre`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'schedule', event: { action: 'play', position: 40, scheduledAt: now + 50, serverNow: now, updatedBy: 'autre' } });
  send({ type: 'schedule', event: { action: 'seek', position: 80, scheduledAt: now + 60, serverNow: now, updatedBy: 'autre' } });
  await sleep(120);
  assert.deepEqual(
    commands(outputs).filter((m) => m.action !== 'resetPlaybackRate').map(({ action, value }) => [action, value]),
    [['play', undefined], ['seek', 80]],
  );
});

test(`Fluide (${engine}) : un geste local annule l'ordre planifié reçu juste avant`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  // Pause d'un autre participant, prévue dans 100 ms…
  send({ type: 'schedule', event: { action: 'pause', position: 12, scheduledAt: now + 100, serverNow: now, updatedBy: 'autre' } });
  // …mais ce participant relance la lecture avant : son geste passe après au serveur.
  send({ type: 'master-state', state: { isPlaying: true, position: 12, updatedAt: now, updatedBy: 'moi' }, local: true });
  await sleep(150);
  assert.deepEqual(outputs.filter((m) => m.action === 'pause'), []);
});

test(`Fluide (${engine}) : une pause qui arrive après un long délai n'est pas prise pour un saut`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now - 20000, updatedBy: 'hote' } });
  send(snapshot(now, 70, true));
  // Réseau très lent : ce lecteur est 10 s derrière, avec le bandeau « Rejoindre ».
  send(snapshot(now + 100, 60, true));
  // Pause sur l'image du clic (70), prévue 1,4 s plus tard : le salon semble reculer de 1,4 s.
  send({ type: 'master-state', state: { isPlaying: false, position: 70, updatedAt: now + 1400, updatedBy: 'hote' } });
  outputs.length = 0;
  await sleep(1050);
  send(snapshot(Date.now(), 61, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), [], 'ni placement ni saut en avant');
});

test(`Fluide (${engine}) : un saut du salon dont l'ordre n'arrive pas replace quand même le lecteur`, async () => {
  const { send, outputs } = await loadWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: false, position: 100, updatedAt: now - 2000, updatedBy: 'hote' } });
  send(snapshot(now, 100, false));
  // Alice saute à 160 pendant que la page attendait la réponse à une lecture de
  // ce participant : l'ordre de saut a été jeté, seul l'état du refus arrive.
  send({ type: 'master-state', state: { isPlaying: false, position: 160, updatedAt: now + 250, updatedBy: 'alice' } });
  outputs.length = 0;
  send(snapshot(now + 300, 100, false));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), [], 'l\'ordre peut encore arriver');
  await sleep(1050);
  send(snapshot(Date.now(), 100, false));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => m.value), [160]);
});
}

// ——— Mode Synchro (`lossless`) ———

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

for (const engine of ['wasm', 'js']) {
test(`Synchro (${engine}) : le moteur reste chargé et la page reçoit un statut`, async () => {
  const { send, outputs } = await loadWorker(engine);
  outputs.length = 0;
  send({ type: 'set-mode', mode: 'lossless' });
  assert.ok(outputs.some((m) => m.type === 'status'), JSON.stringify(outputs));
  outputs.length = 0;
  send({ type: 'set-mode', mode: 'pro' });
  assert.ok(outputs.some((m) => m.type === 'status'), JSON.stringify(outputs));
  assert.equal(outputs.some((m) => m.type === 'engine'), false);
});

test(`Synchro (${engine}) : un lecteur en retard ne saute pas, le salon l'attend jusqu'à ce qu'il soit prêt`, async () => {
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

test(`Synchro (${engine}) : à une pause planifiée, chacun s'arrête là où il en est`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 50, true));
  send({ type: 'schedule', event: { action: 'pause', position: 50.5, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  await sleep(20);
  assert.deepEqual(outputs.filter((m) => m.type === 'command'), [{ type: 'command', action: 'pause' }]);
});

test(`Synchro (${engine}) : à trois, le plus en retard repart à l'heure prévue, les autres après exactement leur avance`, async () => {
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

test(`Synchro (${engine}) : un lecteur nettement en avance s'arrête et attend exactement son avance`, async () => {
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

test(`Synchro (${engine}) : un petit écart se rattrape en accélérant ou ralentissant, sans pause`, async () => {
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

test(`Synchro (${engine}) : une reprise reçue pendant un saut part de la position d'arrivée`, async () => {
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

test(`Synchro (${engine}) : un saut voulu est suivi par tous, sans que son auteur le refasse`, async () => {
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

test(`Synchro (${engine}) : pendant un saut annoncé, le lecteur n'attend ni ne retient personne`, async () => {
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

test(`Synchro (${engine}) : un arrivant est placé d'un saut, ensuite plus jamais`, async () => {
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

for (const engine of ['wasm', 'js']) {
test(`Synchro (${engine}) : chacun donne son écart au salon toutes les 2 s, pour le tableau de l'hôte`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 99.87, true));
  send(snapshot(now + 1000, 100.9, true));
  send(snapshot(now + 2000, 101.7, true));
  assert.deepEqual(outputs.filter((m) => m.type === 'drift-report'), [
    { type: 'drift-report', seconds: 0.13 },
    { type: 'drift-report', seconds: 0.3 },
  ]);
});

test(`Synchro (${engine}) : « Rejoindre » replace un lecteur déplacé sans l'accord du salon`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 100, true));
  outputs.length = 0;
  // Invité sans contrôle reculé de 5 s : son geste est annulé.
  send({ type: 'rejoin' });
  send(snapshot(now + 100, 95.1, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => Math.round(m.value * 10) / 10), [100.1]);
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report'), [], 'le salon ne l\'attend pas');
});
}

for (const engine of ['wasm', 'js']) {
test(`Synchro (${engine}) : un saut refusé (croisé avec celui d'un autre) ramène son auteur au salon`, async () => {
  const { send, outputs } = await losslessWorker(engine);
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 100, true));
  // Ce participant recule à 95 ; le serveur refuse et renvoie l'état du salon.
  send({ type: 'master-state', state: { isPlaying: true, position: 95, updatedAt: now, updatedBy: 'moi' }, local: true });
  send({ type: 'master-state', state: { isPlaying: true, position: 100.1, updatedAt: now + 100, updatedBy: 'autre' } });
  outputs.length = 0;
  send(snapshot(now + 100, 95, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => Math.round(m.value * 10) / 10), [100.1]);
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report'), [], 'le salon ne l\'attend pas');
});
}

test('Synchro (wasm) : choisi avant la fin du chargement, le moteur WASM se charge quand même', async () => {
  await loadWorker('wasm', (send) => send({ type: 'set-mode', mode: 'lossless' }));
});
