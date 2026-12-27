import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, openRoom, post, skip, sleep, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Hôte et invité dans une room où l'hôte joue le film à partir de 100 s, puis
// une seconde s'écoule sans nouvelle position (le battement n'est pas encore parti).
async function roomPlayingFor1s(t) {
  const base = await startServer(t);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM });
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
