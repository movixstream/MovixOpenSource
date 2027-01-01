import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, openRoom, post, skip, sleep, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Hôte et invité dans une room où l'hôte joue le film à partir de 100 s, puis
// une seconde s'écoule sans nouvelle position (le battement n'est pas encore parti).
async function roomPlayingFor1s(t, { syncMode } = {}) {
  const base = await startServer(t);
  // Salon ouvert à 100 s : en Fluide, une lecture part de la position du salon.
  const created = await post(base, 'create', { nickname: 'Hôte', media: { ...FILM, position: 100 }, syncMode });
  const joined = await post(base, 'join', { roomCode: created.roomCode, nickname: 'Invité' });
  const host = await connect(t, base, created.roomId, created.hostToken, 'Hôte');
  const guest = await connect(t, base, created.roomId, joined.token, 'Invité');
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 100, reason: 'play' });
  await playing;
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return { host, guest };
}

const pausedState = (socket) => waitFor(socket, 'playback:state', (s) => !s.isPlaying);

test('pause minutée : tout le monde s’arrête là où en est la lecture, pas à la dernière position reçue', { skip }, async (t) => {
  const { host, guest } = await roomPlayingFor1s(t);

  const atHost = pausedState(host);
  const atGuest = pausedState(guest);
  host.emit('pause:start', { duration: 60 });

  for (const { position } of await Promise.all([atHost, atGuest])) {
    assert.ok(position >= 100.9 && position < 101.5, `pause attendue vers 101 s, reçue à ${position} s`);
  }
});

test('pause minutée sur une lecture déjà en pause : la position ne bouge pas', { skip }, async (t) => {
  const { host, guest } = await roomPlayingFor1s(t);
  const paused = pausedState(guest);
  host.emit('playback:update', { isPlaying: false, position: 42, reason: 'pause' });
  await paused;
  await new Promise((resolve) => setTimeout(resolve, 300));

  const again = pausedState(guest);
  host.emit('pause:start', { duration: 60 });
  assert.equal((await again).position, 42);
});

test('salon vide : la lecture n’avance pas, l’hôte la retrouve où il l’a laissée', { skip }, async (t) => {
  const { base, roomId, hostToken, host } = await openRoom(t, { guests: [] });
  host.emit('playback:update', { isPlaying: true, position: 600, reason: 'play' });
  await sleep(200);
  host.disconnect();
  await sleep(2000);

  const back = await connect(t, base, roomId, hostToken, 'Hôte');
  const state = waitFor(back, 'playback:state');
  back.emit('playback:getState');
  const { position, isPlaying } = await state;
  assert.equal(isPlaying, true);
  assert.ok(position >= 600 && position < 601, `position attendue vers 600 s, reçue à ${position} s`);
});

test('pause minutée en Fluide : ordre planifié pour tous, avec le délai du plus lent', { skip }, async (t) => {
  const { host, guest } = await roomPlayingFor1s(t, { syncMode: 'pro' });
  const measured = waitFor(guest, 'sync:probeResult');
  guest.emit('sync:probe', { probeId: 1, clientSentAt: Date.now(), rttMs: 600 });
  await measured;

  const orders = [host, guest].map((socket) => waitFor(socket, 'playback:schedule', (e) => e.action === 'pause'));
  host.emit('pause:start', { duration: 60 });
  for (const { position, scheduledAt, serverNow } of await Promise.all(orders)) {
    assert.equal(scheduledAt - serverNow, 550, '0,75 × 600 + 100');
    // La lecture n'a démarré qu'à l'heure prévue, 250 ms après le geste.
    assert.ok(position >= 100.7 && position < 101.3, `pause attendue vers 100,75 s, reçue à ${position} s`);
  }
});

for (const syncMode of ['classic', 'pro', 'lossless']) {
  test(`pause minutée, ${syncMode} : au bout du temps, le salon repart d’où il s’était arrêté`, { skip }, async (t) => {
    const { host, guest } = await roomPlayingFor1s(t, { syncMode });
    const stopped = pausedState(guest);
    host.emit('pause:start', { duration: 5 });
    const { position } = await stopped;
    const back = [host, guest].map((socket) => waitFor(socket, 'playback:state', (s) => s.isPlaying, 9000));
    const early = await Promise.race([back[1].then(() => true), sleep(4500).then(() => false)]);
    assert.equal(early, false, 'repart avant la fin');
    for (const socket of [host, guest]) socket.emit('lossless:report', { waiting: false, position });
    for (const state of await Promise.all(back)) assert.ok(Math.abs(state.position - position) < 0.2, `reprise à ${state.position}, arrêt à ${position}`);
  });
}

for (const syncMode of ['classic', 'pro', 'lossless']) {
  test(`pause minutée annulée, ${syncMode} : le salon repart tout de suite d’où il s’était arrêté`, { skip }, async (t) => {
    const { host, guest } = await roomPlayingFor1s(t, { syncMode });
    const stopped = pausedState(guest);
    host.emit('pause:start', { duration: 60 });
    const { position } = await stopped;
    const back = [host, guest].map((socket) => waitFor(socket, 'playback:state', (s) => s.isPlaying, 4000));
    for (const socket of [host, guest]) socket.emit('lossless:report', { waiting: false, position });
    host.emit('pause:cancel');
    for (const state of await Promise.all(back)) assert.ok(Math.abs(state.position - position) < 0.2, `reprise à ${state.position}, arrêt à ${position}`);
  });
}

test('annuler sans pause minutée en cours ne relance pas le salon', { skip }, async (t) => {
  const { host, guest } = await roomPlayingFor1s(t, { syncMode: 'pro' });
  const stopped = pausedState(guest);
  host.emit('playback:update', { isPlaying: false, position: 101, reason: 'pause' });
  await stopped;
  const restarted = waitFor(guest, 'playback:state', (s) => s.isPlaying, 1500).then(() => true, () => false);
  host.emit('pause:cancel');
  assert.equal(await restarted, false);
});

test('pause minutée : personne ne relance le salon d’un geste, sauf en annulant la pause', { skip }, async (t) => {
  const { host, guest } = await roomPlayingFor1s(t, { syncMode: 'pro' });
  const stopped = pausedState(guest);
  host.emit('pause:start', { duration: 60 });
  const { position } = await stopped;

  const back = waitFor(host, 'playback:state', (s) => !s.isPlaying && Math.abs(s.position - position) < 0.2);
  const relayed = waitFor(guest, 'playback:state', (s) => s.isPlaying, 1500).then(() => true, () => false);
  host.emit('playback:update', { isPlaying: true, position: 300, reason: 'play' });
  await back;
  assert.equal(await relayed, false, 'le salon est reparti');

  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('pause:cancel');
  await playing;
});
