import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, post, skip, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Battements de l'hôte face aux actions des autres participants, sur le vrai
// serveur avec des données fictives.

async function openRoom(t, { democratic = false } = {}) {
  const base = await startServer(t);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM });
  const joined = await post(base, 'join', { roomCode: created.roomCode, nickname: 'Invité' });
  const host = await connect(t, base, created.roomId, created.hostToken, 'Hôte');
  const guest = await connect(t, base, created.roomId, joined.token, 'Invité');
  if (democratic) {
    const switched = waitFor(guest, 'control:state', (s) => s.controlMode === 'democratic');
    host.emit('control:setMode', { mode: 'democratic' });
    await switched;
  }
  return { host, guest };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// États reçus par `socket` pendant `ms`.
async function statesDuring(socket, ms, action) {
  const states = [];
  const listener = (state) => states.push(state);
  socket.on('playback:state', listener);
  await action();
  await sleep(ms);
  socket.off('playback:state', listener);
  return states;
}

test('un battement ne lance ni n’arrête la lecture : l’hôte décalé est recalé', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;

  // Battement « en pause » alors que personne n'a mis en pause (geste perdu de
  // l'hôte) : le salon continue, et l'hôte reçoit l'état à rejoindre, une fois.
  const resync = statesDuring(host, 300, () => {});
  const received = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: false, position: 10.5, reason: 'heartbeat' });
    host.emit('playback:update', { isPlaying: false, position: 10.6, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);
  const toHost = await resync;
  assert.equal(toHost.length, 1);
  assert.equal(toHost[0].isPlaying, true);

  // Battement cohérent : transmis.
  const next = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 11, reason: 'heartbeat' });
  });
  assert.deepEqual(next.map(({ position }) => position), [11]);
});

test('mode démocratique : le battement de l’hôte n’écrase pas le saut d’un participant', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;

  const seek = waitFor(host, 'playback:state', (s) => s.position === 60);
  guest.emit('playback:update', { isPlaying: true, position: 60, reason: 'seek' });
  await seek;
  // Battement parti de chez l'hôte avant qu'il ait suivi le saut.
  const received = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 11, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);

  // Une fois l'hôte arrivé à 60 s, sa propre action passe aussitôt.
  const own = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 61, reason: 'seek' });
  });
  assert.deepEqual(own.map(({ position }) => position), [61]);
});

test('reconnexion : l’état renvoyé donne la position du moment', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 100, reason: 'play' });
  await playing;
  await sleep(1000);

  const state = waitFor(guest, 'playback:state');
  guest.emit('playback:getState');
  const { position } = await state;
  assert.ok(position >= 100.9 && position < 101.5, `position attendue vers 101 s, reçue ${position} s`);
});

test('mode démocratique : seul l’hôte envoie des battements', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const received = await statesDuring(host, 300, () => {
    guest.emit('playback:update', { isPlaying: false, position: 42, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);
});

test('geste d’un participant : le serveur répond, sans lui renvoyer son propre état', { skip }, async (t) => {
  const { guest } = await openRoom(t, { democratic: true });
  const order = [];
  guest.on('playback:state', (s) => order.push(['state', s.isPlaying, s.position]));
  await new Promise((resolve) => {
    guest.timeout(2000).emit('playback:update', { isPlaying: false, position: 30, reason: 'pause' }, (err) => {
      order.push(['ack', err?.message ?? null]);
      resolve();
    });
  });
  await sleep(200);
  // Un renvoi de l'état pouvait défaire un geste suivant, fait entre-temps.
  assert.deepEqual(order, [['ack', null]]);
});

test('host-only : le geste d’un invité sans contrôle est refusé et l’invité recalé', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;
  const toHost = statesDuring(host, 300, () => {});
  const state = waitFor(guest, 'playback:state');
  guest.timeout(2000).emit('playback:update', { isPlaying: false, position: 99, reason: 'pause' }, () => {});
  const { isPlaying, position } = await state;
  assert.equal(isPlaying, true);
  assert.ok(position >= 10 && position < 11, `position du salon attendue, reçue ${position}`);
  assert.deepEqual(await toHost, []);
});

test('mode démocratique : les battements de l’hôte repassent après le délai de grâce', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const playing = waitFor(host, 'playback:state', (s) => s.isPlaying);
  guest.emit('playback:update', { isPlaying: true, position: 60, reason: 'play' });
  await playing;
  await sleep(3100);
  const received = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 63.2, reason: 'heartbeat' });
  });
  assert.deepEqual(received.map(({ position }) => position), [63.2]);
});

test('Sync Pro : l’hôte recalé reçoit la position où reprendre', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const pro = waitFor(guest, 'sync:modeChanged', (m) => m.mode === 'pro');
  host.emit('sync:setMode', { mode: 'pro' });
  await pro;
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 100, reason: 'play' });
  await playing;
  await sleep(1000);
  // L'hôte a perdu sa lecture : il reçoit un ordre de reprise à la position du salon.
  const schedule = waitFor(host, 'playback:schedule');
  host.emit('playback:update', { isPlaying: false, position: 100, reason: 'heartbeat' });
  const { action, position, scheduledAt, serverNow } = await schedule;
  assert.equal(action, 'play');
  // Position du salon à l'heure prévue : environ 101 s plus le délai de l'ordre.
  const expected = 100 + 1 + (scheduledAt - serverNow) / 1000;
  assert.ok(Math.abs(position - expected) < 0.2, `position attendue vers ${expected.toFixed(2)} s, reçue ${position} s`);
});
