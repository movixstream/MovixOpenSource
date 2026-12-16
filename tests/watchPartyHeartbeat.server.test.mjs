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

test('un battement ne lance ni n’arrête la lecture', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;

  // Battement « en pause » alors que personne n'a mis en pause : écarté.
  const received = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: false, position: 10.5, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);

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
