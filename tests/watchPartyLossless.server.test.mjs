import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, post, skip, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Mode Sans perte sur le vrai serveur, avec des données fictives : le salon
// attend qui prend du retard, repart depuis le plus en retard, et annonce chaque
// attente et chaque reprise dans le chat.

async function openRoom(t, guestNames = ['Paul'], { syncMode = 'lossless' } = {}) {
  const base = await startServer(t);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM, syncMode });
  const host = await connect(t, base, created.roomId, created.hostToken, 'Hôte');
  const guests = [];
  const tokens = [];
  for (const nickname of guestNames) {
    const joined = await post(base, 'join', { roomCode: created.roomCode, nickname });
    tokens.push(joined.token);
    guests.push(await connect(t, base, created.roomId, joined.token, nickname));
  }
  return { base, roomId: created.roomId, host, guests, tokens, hostToken: created.hostToken };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ack = () => {};
const announced = (socket, text, timeout) => waitFor(
  socket, 'room:chat', (message) => message.type === 'system' && message.text.includes(text), timeout,
);
const scheduled = (socket, action, timeout) => waitFor(socket, 'playback:schedule', (event) => event.action === action, timeout);

async function startPlaying(host, guest, position = 0) {
  const play = scheduled(guest, 'play');
  host.emit('playback:update', { isPlaying: true, position, reason: 'play' }, ack);
  return play;
}

async function waitForPaul(host, paul) {
  const pause = scheduled(host, 'pause');
  const message = announced(host, 'Pause automatique : le salon attend Paul.');
  const banner = waitFor(host, 'lossless:state', (state) => state.waitingFor.length === 1);
  paul.emit('lossless:report', { waiting: true, position: 0.2 });
  return { pause: await pause, message: await message, banner: await banner };
}

test('Sans perte : un participant en retard arrête le salon, avec un message et un bandeau', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);

  const { banner } = await waitForPaul(host, paul);
  assert.deepEqual(banner.waitingFor.map(({ nickname }) => nickname), ['Paul']);
  assert.deepEqual(banner.excluded, []);
});

test('Sans perte : tout le monde prêt, le salon repart du plus en retard et annonce les attentes', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  const { pause } = await waitForPaul(host, paul);

  const resume = scheduled(host, 'play', 4000);
  const message = announced(host, 'Reprise : tout le monde est prêt.', 4000);
  const cleared = waitFor(host, 'lossless:state', (state) => state.waitingFor.length === 0);
  host.emit('lossless:report', { waiting: false, position: 1.7 });
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  await cleared;

  const event = await resume;
  assert.equal(event.position, 0.2, 'repart de la position du plus en retard');
  assert.ok(event.serverNow - pause.serverNow >= 990, 'laisse le temps à chacun de donner sa position d’arrêt');
  assert.equal((await message).text, '▶️ Reprise : tout le monde est prêt. Paul tout de suite, Hôte dans 1,5 s.');
});

test('Sans perte : à trois, chacun repart après exactement son avance sur le plus en retard', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, ['Paul', 'Marie']);
  const seek = scheduled(marie, 'seek');
  host.emit('playback:update', { isPlaying: false, position: 100, reason: 'seek' }, ack);
  const { scheduledAt, serverNow } = await seek;
  // Chacun donne sa position une fois le saut exécuté, à l'heure prévue.
  await sleep(scheduledAt - serverNow + 50);
  paul.emit('lossless:report', { waiting: false, position: 100 });
  marie.emit('lossless:report', { waiting: false, position: 100.6 });
  await sleep(100);

  const toMarie = scheduled(marie, 'play');
  const toHost = scheduled(host, 'play');
  const message = announced(paul, 'Reprise échelonnée');
  host.emit('playback:update', { isPlaying: true, position: 101.2, reason: 'play' }, ack);

  const event = await toMarie;
  assert.equal(event.position, 100);
  assert.equal(event.scheduledAt - event.serverNow, 250, 'même heure de départ, sur l’horloge du serveur');
  assert.deepEqual(await toHost, event, 'l’auteur du geste suit aussi l’heure prévue');
  assert.equal((await message).text, '▶️ Reprise échelonnée : Paul tout de suite, Marie dans 0,6 s, Hôte dans 1,2 s.');
});

test('Sans perte : une position donnée avant un saut ne retarde pas la reprise', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  // Position donnée avant que le salon saute ailleurs : elle ne vaut plus.
  paul.emit('lossless:report', { waiting: false, position: 3 });
  await sleep(100);
  const seek = scheduled(paul, 'seek');
  host.emit('playback:update', { isPlaying: false, position: 8, reason: 'seek' }, ack);
  await seek;

  const play = scheduled(paul, 'play');
  host.emit('playback:update', { isPlaying: true, position: 8, reason: 'play' }, ack);
  assert.equal((await play).position, 8);
});

test('Sans perte : une lecture demandée pendant une attente part quand le retardataire est prêt', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  const waiting = announced(host, 'Le salon attend Paul.');
  paul.emit('lossless:report', { waiting: true, position: 0 });
  await waiting;

  const refused = waitFor(host, 'playback:state', (state) => state.isPlaying === false);
  const deferred = announced(host, 'Hôte relance la lecture : le salon attend encore Paul.');
  host.emit('playback:update', { isPlaying: true, position: 0, reason: 'play' }, ack);
  await refused;
  await deferred;

  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0 });
  assert.equal((await play).position, 0);
});

test('Sans perte : seul l’hôte peut ne plus attendre quelqu’un, et le salon repart sans lui', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, ['Paul', 'Marie']);
  await startPlaying(host, paul);
  await waitForPaul(host, paul);

  marie.emit('lossless:skip', { participantId: paul.id });
  await sleep(200);

  const message = announced(marie, 'Le salon n\'attend plus Paul.');
  const banner = waitFor(marie, 'lossless:state', (state) => state.excluded.includes(paul.id));
  const play = scheduled(marie, 'play', 4000);
  host.emit('lossless:skip', { participantId: paul.id });
  await message;
  assert.deepEqual((await banner).waitingFor, [], 'l’hôte n’a cliqué qu’une fois : l’annonce vient de lui');
  await play;

  // Ses retards ne comptent plus.
  const paused = scheduled(marie, 'pause', 600).then(() => true, () => false);
  paul.emit('lossless:report', { waiting: true, position: 1 });
  assert.equal(await paused, false);
});

test('Sans perte : un participant attendu qui quitte le salon ne le bloque plus', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  await waitForPaul(host, paul);

  const play = scheduled(host, 'play', 4000);
  paul.disconnect();
  await play;
});

test('Sans perte : les battements de l’hôte ne déplacent pas le salon', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);

  const states = [];
  paul.on('playback:state', (state) => states.push(state));
  host.emit('playback:update', { isPlaying: true, position: 42, reason: 'heartbeat' });
  host.emit('playback:update', { isPlaying: false, position: 42, reason: 'heartbeat' });
  await sleep(300);
  assert.deepEqual(states, []);
});

test('Sans perte : l’hôte peut l’activer en cours de partie, pas un invité', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, ['Paul'], { syncMode: 'classic' });
  const ignored = waitFor(host, 'sync:modeChanged', () => true, 500).then(() => true, () => false);
  paul.emit('sync:setMode', { mode: 'lossless' });
  assert.equal(await ignored, false);

  const changed = waitFor(paul, 'sync:modeChanged', ({ mode }) => mode === 'lossless');
  const message = announced(paul, 'Mode « Ne rien rater » activé');
  host.emit('sync:setMode', { mode: 'lossless' });
  await changed;
  await message;
});

test('Sans perte : ne plus attendre quelqu’un tient même s’il recharge la page', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul], tokens: [paulToken] } = await openRoom(t);
  await startPlaying(host, paul);
  await waitForPaul(host, paul);
  const play = scheduled(host, 'play', 4000);
  host.emit('lossless:skip', { participantId: paul.id });
  await play;

  paul.disconnect();
  const back = await connect(t, base, roomId, paulToken, 'Paul');
  const paused = scheduled(host, 'pause', 600).then(() => true, () => false);
  back.emit('lossless:report', { waiting: true, position: 1 });
  assert.equal(await paused, false);
});

test('Sans perte : un même participant ne peut pas enchaîner les attentes', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  await waitForPaul(host, paul);
  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  await play;

  const paused = scheduled(host, 'pause', 600).then(() => true, () => false);
  paul.emit('lossless:report', { waiting: true, position: 0.3 });
  assert.equal(await paused, false, 'un retard redit aussitôt après la reprise attend son tour');
});

test('Sans perte : un saut repart à l’heure prévue pour tous, son auteur compris', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  const toHost = scheduled(host, 'seek');
  const toPaul = scheduled(paul, 'seek');
  host.emit('playback:update', { isPlaying: true, position: 50, reason: 'seek' }, ack);
  const event = await toHost;
  assert.equal(event.position, 50);
  assert.equal(event.scheduledAt - event.serverNow, 250);
  assert.deepEqual(await toPaul, event);
});

test('Sans perte : un saut ne lance ni n’arrête la lecture du salon', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  // L'hôte attendait sur place, lecteur arrêté : son saut garde le salon en lecture.
  const state = waitFor(paul, 'playback:state', (value) => value.position === 30);
  host.emit('playback:update', { isPlaying: false, position: 30, reason: 'seek' }, ack);
  assert.equal((await state).isPlaying, true);
});

test('Sans perte : la fin de la vidéo chez l’un n’arrête pas les autres', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  const received = [];
  paul.on('playback:state', (value) => received.push(value));
  paul.on('playback:schedule', (value) => received.push(value));
  host.emit('playback:update', { isPlaying: false, position: 0.5, reason: 'ended' }, ack);
  await sleep(400);
  assert.deepEqual(received, []);
});

test('Sans perte : activé en pleine lecture, chacun reçoit l’état du salon', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, ['Paul'], { syncMode: 'classic' });
  const playing = waitFor(paul, 'playback:state', (value) => value.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 12, reason: 'play' }, ack);
  await playing;

  const state = waitFor(paul, 'playback:state', (value) => value.isPlaying && value.position >= 12);
  host.emit('sync:setMode', { mode: 'lossless' });
  await state;
});

test('Sans perte : la lecture attend un lecteur qui n’a pas encore chargé', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  paul.emit('lossless:report', { waiting: false, position: 0, ready: false });
  await sleep(100);

  const early = scheduled(paul, 'play', 600).then(() => true, () => false);
  const deferred = announced(host, 'le salon attend encore Paul.');
  host.emit('playback:update', { isPlaying: true, position: 0, reason: 'play' }, ack);
  await deferred;
  assert.equal(await early, false, 'personne ne part sans Paul');

  const play = scheduled(paul, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0, ready: true });
  assert.equal((await play).position, 0);
});

test('Sans perte : devenu hôte, un participant n’est plus jamais ignoré, même l’hôte d’origine revenu', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul, marie], hostToken } = await openRoom(t, ['Paul', 'Marie']);
  await startPlaying(host, paul);
  await waitForPaul(host, paul);
  const play = scheduled(host, 'play', 4000);
  host.emit('lossless:skip', { participantId: paul.id });
  await play;

  // L'hôte recharge la page : Paul, arrivé le premier, devient hôte.
  const promoted = waitFor(marie, 'lossless:state', (state) => !state.excluded.includes(paul.id));
  host.disconnect();
  await promoted;
  // L'hôte d'origine revient et reprend sa place : Paul reste attendu.
  const back = await connect(t, base, roomId, hostToken, 'Hôte');
  const stillWaited = waitFor(marie, 'lossless:state', (state) => state.excluded.length === 0);
  await stillWaited;
  await sleep(3200); // délai entre deux attentes pour un même participant
  const paused = scheduled(back, 'pause', 2000);
  paul.emit('lossless:report', { waiting: true, position: 5 });
  await paused;
});

test('Sans perte : un saut pendant une reprise en attente la décale d’autant', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t);
  await startPlaying(host, paul);
  const { pause } = await waitForPaul(host, paul);
  const resumed = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  await sleep(300);
  const seek = scheduled(host, 'seek');
  host.emit('playback:update', { isPlaying: false, position: 40, reason: 'seek' }, ack);
  const { scheduledAt } = await seek;

  const event = await resumed;
  assert.equal(event.position, 40);
  assert.ok(event.serverNow - scheduledAt >= 990, `chacun a une seconde pour être prêt après le saut (${event.serverNow - scheduledAt} ms)`);
  assert.ok(event.serverNow - pause.serverNow >= 1250);
});
