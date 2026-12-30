import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const repo = fileURLToPath(new URL('..', import.meta.url));

// Charge le vrai worker de synchro, avec le vrai moteur WASM de public/ ou son
// repli JavaScript, dans son propre faux `self` qui enregistre ce qu'il renvoie au salon.
// Les scénarios passent par le repli : les deux moteurs suivent déjà la même
// table (watchPartySyncPolicy.test.mjs).
let instances = 0;
// Vitesse du faux lecteur : il suit les ordres du worker.
let playerRate = 1;
// `beforeEngine` reçoit `send` pendant que le moteur se charge encore.
async function loadWorker(engine = 'js', beforeEngine = () => {}) {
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
  playerRate = 1;
  globalThis.workerSelves ??= [];
  globalThis.workerSelves[id] = {
    // Sans WASM dans le dossier temporaire, le worker passe à son repli JavaScript.
    location: { origin: pathToFileURL(engine === 'wasm' ? join(repo, 'public') : dir).href },
    addEventListener: (_type, listener) => listeners.push(listener),
    postMessage: (message) => {
      outputs.push(message);
      if (message.action === 'setPlaybackRate') playerRate = message.value;
      if (message.action === 'resetPlaybackRate') playerRate = 1;
    },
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
  state: { now, currentTime, isPlaying, playbackRate: playerRate, ready: true, ...extra },
});

const commands = (outputs) => outputs.filter((m) => m.type === 'command');

// Lecteur Fluide déjà placé sur un salon qui joue à `position` depuis `now`.
async function placedFluid(position = 100) {
  const worker = await loadWorker();
  const now = Date.now();
  worker.send({ type: 'master-state', state: { isPlaying: true, position, updatedAt: now, updatedBy: 'hote' } });
  worker.send(snapshot(now, position, true));
  worker.outputs.length = 0;
  return { ...worker, now };
}

test(`Fluide : un arrivant est placé d'un saut, puis plus aucun saut automatique`, async () => {
  const { send, outputs } = await loadWorker();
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

test(`Fluide : autre titre, le lecteur est placé de nouveau`, async () => {
  const { send, outputs, now } = await placedFluid(100);
  send({ type: 'source-changed', sameMedia: false });
  send(snapshot(now + 2000, 0, true));
  assert.equal(outputs.filter((m) => m.action === 'seek').length, 1);
  send(snapshot(now + 2300, 102.3, true));
  // Sans ce message, la page ignorerait les gestes de la personne jusqu'au suivant.
  assert.deepEqual(outputs.filter((m) => m.type === 'placed'), [{ type: 'placed' }]);
});

test(`Fluide : un lecteur qui n'arrive pas à se placer n'est pas relancé sans fin`, async () => {
  const { send, outputs } = await loadWorker();
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 300, updatedAt: now, updatedBy: 'hote' } });
  // Le saut n'a pas pu se faire (vidéo encore en chargement) : trois essais, pas plus.
  for (let i = 0; i < 5; i++) send(snapshot(now + i * 1300, 0, true));
  assert.equal(outputs.filter((m) => m.action === 'seek').length, 3);
  // Ensuite, c'est à la personne de rejoindre.
  const gaps = outputs.filter((m) => m.type === 'gap');
  assert.ok(gaps.length > 0 && gaps.every((m) => m.seconds > 300), JSON.stringify(gaps));
});

test(`Fluide : un nouveau saut de placement attend que le précédent ait chargé`, async () => {
  const { send, outputs } = await loadWorker();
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

test(`Fluide : sous 0,5 s rien, au-delà la vitesse corrige (3 % au plus) jusqu'à 0,1 s`, async () => {
  const { send, outputs, now } = await placedFluid();
  send(snapshot(now + 1000, 100.7, true)); // 0,3 s de retard
  assert.deepEqual(commands(outputs), []);
  send(snapshot(now + 2000, 101.2, true)); // 0,8 s de retard
  send(snapshot(now + 3000, 99, true)); // 4 s de retard : déjà au plus vite
  send(snapshot(now + 4000, 103.7, true)); // 0,3 s : la correction continue
  send(snapshot(now + 5000, 104.95, true)); // 0,05 s : elle s'arrête
  assert.deepEqual(commands(outputs).map((m) => m.action), ['setPlaybackRate', 'setPlaybackRate', 'resetPlaybackRate']);
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), []);
});

test(`Fluide : au-delà de 5 s, la vitesse corrige encore, et la personne peut rejoindre`, async () => {
  const { send, outputs, now } = await placedFluid();
  send(snapshot(now + 2000, 101, true)); // 1 s de retard : correction
  send(snapshot(now + 10000, 102, true)); // 8 s de retard
  assert.deepEqual(commands(outputs).map((m) => [m.action, m.value]), [['setPlaybackRate', 1.03]]);
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), [{ type: 'gap', seconds: 8 }]);

  // « Rejoindre » : le lecteur se replace sur le salon et le bandeau disparaît.
  outputs.length = 0;
  send({ type: 'rejoin' });
  send(snapshot(now + 10100, 102.1, true));
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), [{ type: 'gap', seconds: null }]);
  const seek = outputs.find((m) => m.action === 'seek');
  assert.ok(seek && Math.abs(seek.value - 110.1) < 0.1, JSON.stringify(outputs));
});

test(`Fluide : pause perso, plus aucun ordre ni correction jusqu'à « Rejoindre »`, async () => {
  const { send, outputs, now } = await placedFluid();
  send({ type: 'detach' });
  send(snapshot(now + 1000, 100.2, false));
  send({ type: 'schedule', event: { action: 'seek', position: 400, scheduledAt: now + 1000, serverNow: now, updatedBy: 'hote' } });
  send({ type: 'schedule', event: { action: 'pause', position: 400, scheduledAt: now + 1000, serverNow: now, updatedBy: 'hote' } });
  await sleep(30);
  send(snapshot(now + 2000, 100.2, false));
  assert.deepEqual(commands(outputs), []);
  assert.deepEqual(outputs.filter((m) => m.type === 'gap'), [
    { type: 'gap', seconds: 0.8 },
    { type: 'gap', seconds: 299.8 },
  ]);
});

test(`Fluide : lecture planifiée, chacun repart à l'heure prévue d'où il est`, async () => {
  const { send, outputs } = await loadWorker();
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

test(`pause planifiée : en Fluide, qui est en avance recule jusqu'à l'image, les autres restent ; en Synchro, chacun s'arrête où il en est`, async () => {
  const ahead = await placedFluid(50);
  const behind = await placedFluid(50);
  const synchroAhead = await losslessWorker();
  synchroAhead.send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: Date.now(), updatedBy: 'hote' } });
  synchroAhead.send(snapshot(Date.now(), 50, true));
  ahead.send(snapshot(Date.now(), 50.6, true));
  behind.send(snapshot(Date.now(), 49.8, true));
  synchroAhead.send(snapshot(Date.now(), 50.6, true));
  for (const { send, outputs } of [ahead, behind, synchroAhead]) {
    outputs.length = 0;
    send({ type: 'schedule', event: { action: 'pause', position: 50.2, scheduledAt: Date.now(), serverNow: Date.now(), updatedBy: 'hote' } });
  }
  await sleep(20);
  assert.deepEqual(commands(ahead.outputs), [
    { type: 'command', action: 'pause' },
    { type: 'command', action: 'seek', value: 50.2, force: true },
  ]);
  assert.deepEqual(commands(behind.outputs), [{ type: 'command', action: 'pause' }]);
  assert.deepEqual(commands(synchroAhead.outputs), [{ type: 'command', action: 'pause' }]);
});

test(`Fluide : l'action locale d'un participant est ramenée à l'heure du serveur`, async () => {
  const { send, outputs } = await loadWorker();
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

test(`Fluide (wasm) : mesures d'horloge reçues pendant le chargement du moteur`, async () => {
  const now = Date.now();
  // L'horloge du serveur a 5 s d'avance ; les mesures arrivent avant le moteur.
  const { send, outputs } = await loadWorker('wasm', (early) => {
    for (let i = 0; i < 3; i++) {
      early({ type: 'probe-result', result: { probeId: `p${i}`, clientSentAt: now, serverReceivedAt: now + 5000, serverSentAt: now + 5000, clientReceivedAt: now } });
    }
  });
  // État daté par le serveur : sans ces mesures, le salon semblerait 3 s en arrière.
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now + 5000, updatedBy: 'hote' } });
  outputs.length = 0;
  send(snapshot(now + 3000, 53, true));
  assert.deepEqual(commands(outputs), []);
});

test(`Fluide : deux ordres planifiés rapprochés s'exécutent tous les deux, dans l'ordre`, async () => {
  const { send, outputs } = await loadWorker();
  const now = Date.now();
  send({ type: 'schedule', event: { action: 'play', position: 40, scheduledAt: now + 50, serverNow: now, updatedBy: 'autre' } });
  send({ type: 'schedule', event: { action: 'seek', position: 80, scheduledAt: now + 60, serverNow: now, updatedBy: 'autre' } });
  await sleep(120);
  assert.deepEqual(
    commands(outputs).filter((m) => m.action !== 'resetPlaybackRate').map(({ action, value }) => [action, value]),
    [['play', undefined], ['seek', 80]],
  );
});

test(`Fluide : un geste local annule l'ordre planifié reçu juste avant`, async () => {
  const { send, outputs } = await loadWorker();
  const now = Date.now();
  // Pause d'un autre participant, prévue dans 100 ms…
  send({ type: 'schedule', event: { action: 'pause', position: 12, scheduledAt: now + 100, serverNow: now, updatedBy: 'autre' } });
  // …mais ce participant relance la lecture avant : son geste passe après au serveur.
  send({ type: 'master-state', state: { isPlaying: true, position: 12, updatedAt: now, updatedBy: 'moi' }, local: true });
  await sleep(150);
  assert.deepEqual(outputs.filter((m) => m.action === 'pause'), []);
});

test(`Fluide : une pause qui arrive après un long délai n'est pas prise pour un saut`, async () => {
  const { send, outputs } = await loadWorker();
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

test(`Fluide : un saut du salon dont l'ordre n'arrive pas replace quand même le lecteur`, async () => {
  const { send, outputs } = await loadWorker();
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

// ——— Mode Synchro (`lossless`) ———

async function losslessWorker() {
  const worker = await loadWorker();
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

test(`Synchro : un lecteur en retard ne saute pas, le salon l'attend jusqu'à ce qu'il soit prêt`, async () => {
  const { send, outputs } = await losslessWorker();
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

test(`Synchro : à trois, le plus en retard repart à l'heure prévue, les autres après exactement leur avance`, async () => {
  const stops = [100, 100.6, 101.2];
  const workers = await Promise.all(stops.map(() => losslessWorker()));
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

test(`Synchro : un lecteur nettement en avance s'arrête et attend exactement son avance`, async () => {
  const { send, outputs, plays } = await losslessWorker();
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

test(`Synchro : pendant son propre saut, un lecteur à l'arrêt retient le salon sans être replacé`, async () => {
  const { send, outputs } = await losslessWorker();
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: false, position: 100, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 100, false));
  outputs.length = 0;
  // Saut vers 106 en cours : la vidéo charge, sa position n'est pas un écart.
  send(snapshot(now + 300, 106, false, { ownSeek: true }));
  send(snapshot(now + 600, 106, false, { ownSeek: true }));
  assert.deepEqual(commands(outputs), [], 'pas ramené sur le salon');
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report').map(({ position, ready }) => [position, ready]), [[106, false]],
    'le salon ne repart pas tant que ce saut charge');
});

test(`Synchro : un petit écart se rattrape en accélérant ou ralentissant, sans pause`, async () => {
  const { send, outputs } = await losslessWorker();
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

test(`Synchro : une reprise reçue pendant un saut part de la position d'arrivée`, async () => {
  const { send, outputs } = await losslessWorker();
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
  // Arrivé à 80 : il repart avec le salon.
  send(snapshot(Date.now(), 80, false));
  await sleep(60);
  assert.deepEqual(commands(outputs).map((m) => m.action), ['seek', 'play']);
});

test(`Synchro : un saut voulu n'est pas refait par son auteur à l'ordre planifié`, async () => {
  const { send, outputs } = await losslessWorker();
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 20, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 20, true));
  // L'auteur a sauté chez lui, aussitôt.
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'moi' }, local: true });
  send(snapshot(now, 50.2, true));
  send({ type: 'schedule', event: { action: 'seek', position: 50, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  await sleep(20);
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
});

test(`Synchro : pendant un saut annoncé, le lecteur n'attend ni ne retient personne`, async () => {
  const { send, outputs } = await losslessWorker();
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

test(`Synchro : un arrivant est placé d'un saut, ensuite plus jamais, même loin derrière`, async () => {
  const { send, outputs } = await losslessWorker();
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
  outputs.length = 0;
  send(snapshot(now + 15000, 301, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report').map(({ waiting, position }) => [waiting, position]), [[true, 301]]);
});

test(`Synchro : chacun donne son écart au salon toutes les 2 s, pour le tableau de l'hôte`, async () => {
  const { send, outputs } = await losslessWorker();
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

test(`Synchro : « Rejoindre », ou un saut refusé (croisé avec celui d'un autre), ramène au salon un lecteur reculé`, async () => {
  for (const [why, trigger] of [
    // Invité sans contrôle reculé de 5 s : son geste est annulé.
    ['Rejoindre', (send) => send({ type: 'rejoin' })],
    // Ce participant recule à 95 ; le serveur refuse et renvoie l'état du salon.
    ['saut refusé', (send, now) => {
      send({ type: 'master-state', state: { isPlaying: true, position: 95, updatedAt: now, updatedBy: 'moi' }, local: true });
      send({ type: 'master-state', state: { isPlaying: true, position: 100.1, updatedAt: now + 100, updatedBy: 'autre' } });
    }],
  ]) {
    const { send, outputs } = await losslessWorker();
    const now = Date.now();
    send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
    send(snapshot(now, 100, true));
    outputs.length = 0;
    trigger(send, now);
    send(snapshot(now + 100, 95, true));
    assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => Math.round(m.value * 10) / 10), [100.1], why);
    assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report'), [], `${why} : le salon ne l'attend pas`);
  }
});

test('Synchro (wasm) : choisi avant la fin du chargement, le moteur WASM se charge quand même, puis reste chargé', async () => {
  const { send, outputs } = await loadWorker('wasm', (send) => send({ type: 'set-mode', mode: 'lossless' }));
  outputs.length = 0;
  send({ type: 'set-mode', mode: 'pro' });
  assert.deepEqual(outputs.map((m) => m.type), ['status'], 'un statut pour la page, pas de nouveau moteur');
});

test(`Synchro : en pause pour soi, le salon ne l'attend pas ; « Rejoindre » le ramène`, async () => {
  const { send, outputs } = await losslessWorker();
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
  send(snapshot(now, 100, true));
  outputs.length = 0;
  send({ type: 'detach' });
  send(snapshot(now + 8000, 100, false));
  send({ type: 'schedule', event: { action: 'play', position: 108, scheduledAt: now, serverNow: now, updatedBy: 'hote' } });
  await sleep(20);
  assert.deepEqual(outputs.filter((m) => m.type !== 'status'),
    [{ type: 'lossless-report', waiting: false, position: null, ready: true, apart: true }], 'ni ordre, ni retard signalé');

  outputs.length = 0;
  send({ type: 'rejoin' });
  send(snapshot(now + 9000, 100, false));
  assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report').map((m) => m.apart), [undefined], 'le salon compte de nouveau sur lui');
  assert.equal(outputs.filter((m) => m.action === 'seek').length, 1);
});

test(`Fluide : fin de la pause pour soi, la lecture reprend d'où elle est`, async () => {
  const { send, outputs, now } = await placedFluid(100);
  send({ type: 'detach' });
  send(snapshot(now + 3000, 100, false));
  outputs.length = 0;
  send({ type: 'attach' });
  send(snapshot(now + 3000, 100, true));
  assert.deepEqual(commands(outputs), [{ type: 'command', action: 'setPlaybackRate', value: 1.03 }]);
});

test('retour après une coupure ou un redémarrage : la lecture reprend où elle en était, sans suivre le salon', async () => {
  for (const load of [loadWorker, losslessWorker]) {
    const { send, outputs } = await load();
    const now = Date.now();
    send({ type: 'resume', position: 60 });
    send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote' } });
    send(snapshot(now, 0, true));
    send(snapshot(now + 300, 60.2, true));
    assert.deepEqual(outputs.filter((m) => m.action === 'seek').map((m) => m.value), [60]);
    if (load === losslessWorker) {
      assert.deepEqual(outputs.filter((m) => m.type === 'lossless-report')[0],
        { type: 'lossless-report', waiting: true, position: 60, ready: false }, 'le salon l\'attend');
    } else assert.equal(outputs.filter((m) => m.type === 'gap').at(-1).seconds, 40.1);
  }

  // Même page : le salon a sauté pendant la coupure.
  const { send, outputs, now } = await placedFluid(100);
  send({ type: 'resume', position: 110 });
  send({ type: 'master-state', state: { isPlaying: true, position: 400, updatedAt: now + 10000, updatedBy: 'hote' } });
  send(snapshot(now + 10000, 110, true));
  assert.deepEqual(outputs.filter((m) => m.action === 'seek'), []);
  assert.equal(outputs.filter((m) => m.type === 'gap').at(-1).seconds, 290);
});

test('autre source du même titre : la lecture reprend où elle en était', async () => {
  const { send, outputs } = await loadWorker();
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 100, updatedAt: now - 8000, updatedBy: 'hote' } });
  send({ type: 'resume', position: 100 });
  send(snapshot(now, 100, true)); // 8 s de retard
  outputs.length = 0;
  send({ type: 'source-changed', sameMedia: true });
  send(snapshot(now + 300, 0, true));
  const [seek] = outputs.filter((m) => m.action === 'seek');
  // La dernière position connue, avancée du temps écoulé depuis ; le salon, lui, est à 108.
  assert.ok(seek && Math.abs(seek.value - 100) < 1, JSON.stringify(outputs));
});

// La fin chez l'hôte n'arrête pas les autres : personne ne dit au worker que le
// salon est à la fin, et sa position continuerait d'avancer.
test(`Fluide et Synchro : après la fin de la vidéo, un lecteur fini n'est ni en retard ni replacé`, async () => {
  for (const load of [placedFluid, losslessWorker]) {
    const { send, outputs } = await load();
    const now = Date.now();
    send({ type: 'master-state', state: { isPlaying: true, position: 95, updatedAt: now, updatedBy: 'hote' } });
    send(snapshot(now, 95, true, { duration: 100 }));
    outputs.length = 0;
    for (const seconds of [6, 12, 60]) send(snapshot(now + seconds * 1000, 100, false, { duration: 100, ended: true }));
    assert.deepEqual(commands(outputs), []);
    assert.deepEqual(outputs.filter((m) => m.type === 'gap' && m.seconds !== null), []);
    assert.ok(outputs.filter((m) => m.type === 'drift-report').every((m) => m.seconds === 0), JSON.stringify(outputs));
  }
});

// ——— Vitesse commune du salon ———

const rateCommands = (outputs) => commands(outputs).filter((m) => m.action === 'setPlaybackRate').map((m) => m.value);

test('Fluide et Synchro : une nouvelle vitesse du salon s\'applique à l\'heure prévue, sans saut ni retard annoncé', async () => {
  for (const mode of ['pro', 'lossless']) {
    const { send, outputs } = await loadWorker();
    send({ type: 'set-mode', mode });
    const now = Date.now();
    const room = { isPlaying: true, position: 100, updatedAt: now, updatedBy: 'hote', playbackRate: 1 };
    send({ type: 'master-state', state: room });
    send(snapshot(now, 100, true));
    outputs.length = 0;

    // Le serveur date la vitesse de l'ordre, et la position de cette heure-là.
    send({ type: 'master-state', state: { ...room, position: 101.5, updatedAt: now + 150 + 1350, playbackRate: 2 } });
    send(snapshot(now, 100, true));
    assert.deepEqual(outputs.filter((m) => m.type === 'command' || m.type === 'lossless-report'), [], `${mode} : rien avant l'heure`);

    await sleep(now + 1550 - Date.now());
    const later = Date.now();
    send(snapshot(later, 101.5 + 2 * (later - now - 1500) / 1000, true));
    assert.deepEqual(commands(outputs), [{ type: 'command', action: 'setPlaybackRate', value: 2 }], mode);
  }
});

test('Fluide et Synchro : un arrivant prend la vitesse du salon, un lecteur rechargé la retrouve', async () => {
  for (const mode of ['pro', 'lossless']) {
    const { send, outputs } = await loadWorker();
    send({ type: 'set-mode', mode });
    const now = Date.now();
    send({ type: 'master-state', state: { isPlaying: false, position: 20, updatedAt: now, updatedBy: 'hote', playbackRate: 1.5 } });
    send(snapshot(now, 20, false));
    assert.deepEqual(rateCommands(outputs), [1.5], mode);
    outputs.length = 0;
    send(snapshot(now + 250, 20, false));
    assert.deepEqual(rateCommands(outputs), [], mode);
    // Autre source : le navigateur remet la vidéo à 1×.
    send(snapshot(now + 500, 20, false, { playbackRate: 1 }));
    assert.deepEqual(rateCommands(outputs), [1.5], mode);
  }
});

test('Un geste reçu avant l\'heure d\'une nouvelle vitesse la remplace, avec la sienne', async () => {
  const { send, outputs, now } = await placedFluid(100);
  const change = { isPlaying: true, position: 100.2, updatedAt: now + 200, updatedBy: 'hote', playbackRate: 2 };
  send({ type: 'master-state', state: change });
  send({ type: 'master-state', state: { ...change, isPlaying: false, updatedAt: now + 250 } });
  send({ type: 'schedule', event: { action: 'pause', position: 100.2, scheduledAt: now + 250, serverNow: now, updatedBy: 'hote' } });
  await sleep(now + 300 - Date.now());
  send(snapshot(Date.now(), 100.2, false));
  assert.deepEqual(commands(outputs).filter((m) => m.action !== 'seek'), [
    { type: 'command', action: 'pause' },
    { type: 'command', action: 'setPlaybackRate', value: 2 },
  ]);
});

test('Synchro à 2× : un lecteur en avance attend la moitié du temps', async () => {
  const { send, outputs } = await loadWorker();
  send({ type: 'set-mode', mode: 'lossless' });
  const now = Date.now();
  send({ type: 'master-state', state: { isPlaying: true, position: 50, updatedAt: now, updatedBy: 'hote', playbackRate: 2 } });
  send(snapshot(now, 50, true, { playbackRate: 2 }));
  outputs.length = 0;
  send(snapshot(now, 54, true, { playbackRate: 2 }));
  const { until } = outputs.find((m) => m.type === 'hold' && m.until !== null);
  assert.ok(Math.abs(until - now - 2000) < 50, `${until - now} ms`);
  send({ type: 'reset' });
});
