import assert from 'node:assert/strict';
import test from 'node:test';
import { connect, FILM, openRoom, post, skip, sleep, waitFor } from './helpers/watchpartyServer.mjs';

// Vitesse commune du salon (Fluide et Synchro), sur le vrai serveur.

const ack = () => {};
const speedState = (socket, playbackRate) => waitFor(socket, 'playback:state', (state) => state.playbackRate === playbackRate);
const roomState = (socket) => {
  const state = waitFor(socket, 'playback:state');
  socket.emit('playback:getState');
  return state;
};
const play = async (host, guest) => {
  const started = waitFor(guest, 'playback:schedule', (event) => event.action === 'play');
  host.emit('playback:update', { isPlaying: true, position: 0, reason: 'play' }, ack);
  return started;
};

test('vitesse du salon : tous la reçoivent pour la même heure, et la position avance à cette vitesse', { skip }, async (t) => {
  for (const syncMode of ['pro', 'lossless']) {
    const { host, guest } = await openRoom(t, { syncMode });
    assert.equal((await roomState(guest)).playbackRate, 1, 'un salon neuf dit sa vitesse');
    const start = await play(host, guest);
    const received = [speedState(host, 2), speedState(guest, 2)];
    host.emit('playback:setRate', { rate: 2 });
    const [atHost, change] = await Promise.all(received);
    assert.deepEqual(atHost, change);
    assert.ok(change.updatedAt > Date.now(), 'ordre daté d’avance');
    // Jusqu'à cette heure, le salon joue encore à 1×.
    assert.ok(Math.abs(change.position - (change.updatedAt - start.scheduledAt) / 1000) < 0.01);

    await sleep(change.updatedAt + 300 - Date.now());
    const later = await roomState(guest);
    assert.ok(Math.abs(later.position - change.position - 2 * (later.updatedAt - change.updatedAt) / 1000) < 0.01);

    // Les gestes suivants la gardent.
    const paused = waitFor(guest, 'playback:state', (state) => !state.isPlaying);
    host.emit('playback:update', { isPlaying: false, position: later.position, reason: 'pause' }, ack);
    assert.equal((await paused).playbackRate, 2);
  }
});

test('vitesse du salon : réservée à qui commande la lecture, et aux vitesses du lecteur', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  guest.emit('playback:setRate', { rate: 2 });
  for (const rate of [0, -1, 0.3, 3.25, 16, '2', null, NaN]) host.emit('playback:setRate', { rate });
  host.emit('playback:setRate');
  await sleep(100);
  assert.equal((await roomState(host)).playbackRate, 1);

  const promoted = waitFor(guest, 'control:state', (state) => state.coHosts.includes(guest.id));
  const asked = waitFor(host, 'control:state', (state) => state.pendingRequests.length === 1);
  guest.emit('control:request');
  await asked;
  host.emit('control:approve', { participantId: guest.id });
  await promoted;
  const changed = speedState(host, 0.75);
  guest.emit('playback:setRate', { rate: 0.75 });
  await changed;
});

test('vitesse du salon : en démocratie, tout le monde la change et le chat la signe', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro', democratic: true });
  const signed = waitFor(host, 'room:chat', (message) => message.text.includes('1,5×'));
  guest.emit('playback:setRate', { rate: 1.5 });
  assert.equal((await signed).text, '⏩ Invité a mis la vitesse à 1,5×');
});

test('vitesse du salon : gardée au changement de contenu, entre Fluide et Synchro et pour un arrivant ; 1× en classique', { skip }, async (t) => {
  const { base, roomId, roomCode, host, guest } = await openRoom(t, { syncMode: 'pro' });
  await play(host, guest);
  const changed = speedState(guest, 1.5);
  host.emit('playback:setRate', { rate: 1.5 });
  const { updatedAt } = await changed;

  const mode = (next) => {
    const state = waitFor(guest, 'playback:state');
    host.emit('sync:setMode', { mode: next });
    return state;
  };
  assert.equal((await mode('lossless')).playbackRate, 1.5);

  const nextMedia = waitFor(guest, 'playback:state');
  host.emit('media:change', { ...FILM, title: 'Suite' });
  assert.deepEqual((({ position, playbackRate }) => [position, playbackRate])(await nextMedia), [0, 1.5]);

  const { token } = await post(base, 'join', { roomCode, nickname: 'Léa' });
  assert.equal((await roomState(await connect(t, base, roomId, token, 'Léa'))).playbackRate, 1.5);

  // Classique : chacun a sa vitesse, le salon n'en a pas, et repart de là où il en était.
  const playing = waitFor(guest, 'playback:state', (state) => state.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 0, reason: 'play' }, ack);
  const resumed = await playing;
  await sleep(Math.max(updatedAt, resumed.updatedAt) + 200 - Date.now());
  const classic = await mode('classic');
  assert.equal(classic.playbackRate, undefined);
  assert.ok(Math.abs(classic.position - 1.5 * (classic.updatedAt - resumed.updatedAt) / 1000) < 0.01);
  const again = await roomState(guest);
  assert.ok(Math.abs(again.position - classic.position - (again.updatedAt - classic.updatedAt) / 1000) < 0.01);
  host.emit('playback:setRate', { rate: 2 });
  await sleep(100);
  assert.equal((await roomState(host)).playbackRate, undefined);
  assert.equal((await mode('pro')).playbackRate, 1);
});

test('Synchro à 2× : les attentes annoncées à la reprise sont en temps réel', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'lossless' });
  const changed = speedState(guest, 2);
  host.emit('playback:setRate', { rate: 2 });
  await changed;
  guest.emit('lossless:report', { waiting: false, position: 0, ready: true });
  const resume = waitFor(host, 'room:chat', (message) => message.text.includes('Reprise échelonnée'));
  await sleep(100);
  host.emit('playback:update', { isPlaying: true, position: 3, reason: 'play' }, ack);
  assert.match((await resume).text, /Hôte dans 1,5 s/);
});
