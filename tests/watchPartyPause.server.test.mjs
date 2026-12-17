import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, post, skip, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Hôte et invité dans une room où l'hôte joue le film depuis 100 s, puis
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

test('pause votée : même position extrapolée pour tout le monde', { skip }, async (t) => {
  const { host, guest } = await roomPlayingFor1s(t);

  const atGuest = pausedState(guest);
  await new Promise((resolve) => {
    guest.once('vote:started', resolve);
    guest.emit('vote:request', { duration: 60 });
  });
  host.emit('vote:cast', { vote: true });
  guest.emit('vote:cast', { vote: true });

  const { position, updatedBy } = await atGuest;
  assert.equal(updatedBy, 'vote');
  assert.ok(position >= 100.9 && position < 101.5, `pause attendue vers 101 s, reçue à ${position} s`);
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
