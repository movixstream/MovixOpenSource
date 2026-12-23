import assert from 'node:assert/strict';
import test from 'node:test';
import { openRoom, skip, sleep, waitFor } from './helpers/watchpartyServer.mjs';

// Battements de l'hôte face aux actions des autres participants, gestes croisés,
// gestes signés et ordres planifiés des modes à moteur, sur le vrai serveur avec
// des données fictives.

// Geste envoyé avec sa réponse attendue, comme le fait la page. La réponse est
// notée dans `order` dès son arrivée, avant les évènements qui la suivent.
const gesture = (socket, update, order = []) => new Promise((resolve, reject) => {
  socket.timeout(2000).emit('playback:update', update, (err) => {
    order.push(['ack']);
    if (err) reject(err); else resolve();
  });
});

// Le geste d'une autre personne moins d'une seconde après le précédent est
// refusé comme croisé : pour qu'il passe, on attend la seconde, avec une marge
// pour une machine chargée.
const PAST_CROSSING_MS = 1200;

// Évènements `event` reçus par `socket` pendant l'action, puis `ms` de plus.
async function collect(socket, event, ms, action = () => {}) {
  const received = [];
  const listener = (value) => received.push(value);
  socket.on(event, listener);
  await action();
  await sleep(ms);
  socket.off(event, listener);
  return received;
}

test('un battement ne lance ni n’arrête la lecture : l’hôte décalé est recalé', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;

  // Battement « en pause » alors que personne n'a mis en pause (geste perdu de
  // l'hôte) : le salon continue, et l'hôte reçoit l'état à rejoindre, une fois.
  const resync = collect(host, 'playback:state', 300);
  const received = await collect(guest, 'playback:state', 300, () => {
    host.emit('playback:update', { isPlaying: false, position: 10.5, reason: 'heartbeat' });
    host.emit('playback:update', { isPlaying: false, position: 10.6, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);
  const toHost = await resync;
  assert.equal(toHost.length, 1);
  assert.equal(toHost[0].isPlaying, true);
});

test('mode démocratique : le battement de l’hôte n’écrase pas le saut d’un participant, puis repasse', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;

  // Au-delà d'une seconde : le saut ne se croise pas avec la lecture de l'hôte.
  await sleep(PAST_CROSSING_MS);
  const seek = waitFor(host, 'playback:state', (s) => s.position === 60);
  guest.emit('playback:update', { isPlaying: true, position: 60, reason: 'seek' });
  await seek;
  // Battement parti de chez l'hôte avant qu'il ait suivi le saut.
  const received = await collect(guest, 'playback:state', 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 11, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);

  // Après le délai de grâce, ses battements repassent.
  await sleep(3100);
  const later = await collect(guest, 'playback:state', 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 63.5, reason: 'heartbeat' });
  });
  assert.deepEqual(later.map(({ position }) => position), [63.5]);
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
  const received = await collect(host, 'playback:state', 300, () => {
    guest.emit('playback:update', { isPlaying: false, position: 42, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);
});

test('host-only : le geste d’un invité sans contrôle est refusé et l’invité recalé', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 10, reason: 'play' });
  await playing;
  const toHost = collect(host, 'playback:state', 300);
  const state = waitFor(guest, 'playback:state');
  guest.timeout(2000).emit('playback:update', { isPlaying: false, position: 99, reason: 'pause' }, () => {});
  const { isPlaying, position } = await state;
  assert.equal(isPlaying, true);
  assert.ok(position >= 10 && position < 11, `position du salon attendue, reçue ${position}`);
  assert.deepEqual(await toHost, []);
});

test('Fluide : les battements de l’hôte ne déplacent ni ne recalent le salon, et pas de tableau des écarts', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const playing = waitFor(guest, 'playback:state', (s) => s.isPlaying);
  host.emit('playback:update', { isPlaying: true, position: 100, reason: 'play' });
  await playing;
  await sleep(300);

  // La référence est le serveur : ni un battement cohérent ni un battement
  // « en pause » (hôte décalé) ne bougent quoi que ce soit, chez personne.
  const received = [];
  for (const socket of [host, guest]) {
    socket.on('playback:state', (s) => received.push(['state', s.isPlaying, s.position]));
    socket.on('playback:schedule', (e) => received.push(['schedule', e.action]));
    socket.on('sync:panel', () => received.push(['panel']));
  }
  host.emit('playback:update', { isPlaying: true, position: 42, reason: 'heartbeat' });
  host.emit('playback:update', { isPlaying: false, position: 42, reason: 'heartbeat' });
  guest.emit('sync:drift', { seconds: 0.4 });
  await sleep(300);
  assert.deepEqual(received, []);
});

for (const syncMode of ['pro', 'lossless']) {
  test(`${syncMode} : chaque geste part à tout le salon, son auteur compris, après sa réponse`, { skip }, async (t) => {
    const { host, guest } = await openRoom(t, { syncMode });
    // Le saut est envoyé lecteur arrêté : il ne lance ni n'arrête la lecture du salon.
    // Positions proches du salon : l'auteur garde l'image où il a cliqué.
    const steps = [['play', true, 0.2, true], ['seek', false, 40, true], ['pause', false, 40.3, false]];
    for (const [reason, isPlaying, position, roomPlaying] of steps) {
      const order = [];
      const onState = (s) => order.push(['state', s.isPlaying, s.position]);
      const onSchedule = (e) => order.push(['schedule', e.action, e.position, e.scheduledAt - e.serverNow]);
      host.on('playback:state', onState);
      host.on('playback:schedule', onSchedule);
      const toGuest = waitFor(guest, 'playback:schedule', (e) => e.action === reason);
      await gesture(host, { isPlaying, position, reason }, order);
      const event = await toGuest;
      await sleep(100);
      host.off('playback:state', onState);
      host.off('playback:schedule', onSchedule);
      // La réponse arrive avant : la page ignore ce qui précède sa réponse.
      assert.deepEqual(order, [['ack'], ['state', roomPlaying, position], ['schedule', reason, position, 250]], reason);
      assert.equal(event.position, position);
    }
  });
}

test('Fluide : une lecture demandée pendant la lecture ne déplace pas le salon', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  // Les deux ont reçu la première lecture : `toHost` ne peut pas la prendre pour la réponse.
  const playing = [guest, host].map((socket) => waitFor(socket, 'playback:schedule', (e) => e.action === 'play'));
  await gesture(host, { isPlaying: true, position: 0, reason: 'play' });
  await Promise.all(playing);

  const received = [];
  guest.on('playback:state', (s) => received.push(s));
  guest.on('playback:schedule', (e) => received.push(e));
  const toHost = waitFor(host, 'playback:state');
  await gesture(host, { isPlaying: true, position: 50, reason: 'play' });
  const { isPlaying, position } = await toHost;
  assert.equal(isPlaying, true);
  assert.ok(position >= 0 && position < 1, `position du salon attendue, reçue ${position}`);
  await sleep(300);
  assert.deepEqual(received, []);
});

test('Fluide : une lecture ou une pause part de la position du salon, pas de celle d’un auteur en retard', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const placed = waitFor(guest, 'playback:schedule', (e) => e.action === 'seek');
  await gesture(host, { isPlaying: false, position: 100, reason: 'seek' });
  await placed;

  // L'hôte, 4 s derrière le salon, relance puis met en pause : le salon ne recule pas.
  const play = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  await gesture(host, { isPlaying: true, position: 96, reason: 'play' });
  assert.equal((await play).position, 100);
  await sleep(600);
  const pause = waitFor(guest, 'playback:schedule', (e) => e.action === 'pause');
  await gesture(host, { isPlaying: false, position: 96.5, reason: 'pause' });
  const { position } = await pause;
  assert.ok(position >= 100 && position < 101, `position du salon attendue, reçue ${position}`);
});

test('Fluide : un geste se juge à l’heure du clic, la latence de son auteur déduite', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const measured = waitFor(host, 'sync:probeResult');
  host.emit('sync:probe', { probeId: 1, clientSentAt: Date.now(), rttMs: 3000 });
  await measured;
  const play = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  await gesture(host, { isPlaying: true, position: 0, reason: 'play' });
  const { scheduledAt } = await play;
  await sleep(scheduledAt + 2000 - Date.now());

  // L'image vue par l'hôte au clic, 1,5 s avant que le serveur le reçoive.
  const clicked = Math.round(((Date.now() - scheduledAt) / 1000 - 1.5) * 100) / 100;
  const pause = waitFor(guest, 'playback:schedule', (e) => e.action === 'pause');
  await gesture(host, { isPlaying: false, position: clicked, reason: 'pause' });
  assert.equal((await pause).position, clicked);
});

test('état du salon : un ordre planifié pas encore parti garde son heure', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const play = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  await gesture(host, { isPlaying: true, position: 0, reason: 'play' });
  const { scheduledAt } = await play;
  const state = waitFor(guest, 'playback:state');
  guest.emit('playback:getState');
  const { isPlaying, position, updatedAt } = await state;
  assert.ok(Date.now() < scheduledAt, 'réponse reçue avant le départ');
  assert.deepEqual([isPlaying, position, updatedAt], [true, 0, scheduledAt]);
});

test('ordres planifiés : un délai qui raccourcit ne fait pas passer un ordre avant le précédent', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const probe = async (rttMs) => {
    const answered = waitFor(guest, 'sync:probeResult');
    guest.emit('sync:probe', { probeId: 1, clientSentAt: Date.now(), rttMs });
    await answered;
  };
  await probe(1000);
  const play = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  await gesture(host, { isPlaying: true, position: 0, reason: 'play' });
  const first = await play;
  await probe(10); // le plus lent s'est amélioré : délai minimal
  const pause = waitFor(guest, 'playback:schedule', (e) => e.action === 'pause');
  await gesture(host, { isPlaying: false, position: 0, reason: 'pause' });
  const second = await pause;
  assert.ok(second.scheduledAt > first.scheduledAt, `pause à ${second.scheduledAt - first.scheduledAt} ms de la lecture`);
});

test('délai des ordres planifiés : il suit l’aller-retour du plus lent, borné', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  let lastScheduledAt = 0;
  const delayAfter = async (rttMs, reason) => {
    if (rttMs !== undefined) {
      const answered = waitFor(guest, 'sync:probeResult');
      guest.emit('sync:probe', { probeId: 1, clientSentAt: Date.now(), rttMs });
      await answered;
    }
    // Un ordre ne passe jamais avant le précédent : on mesure le délai une fois
    // celui-ci parti.
    await sleep(Math.max(0, lastScheduledAt - Date.now()) + 2);
    const event = waitFor(guest, 'playback:schedule', (e) => e.action === reason);
    await gesture(host, { isPlaying: reason === 'play', position: 1, reason });
    const { scheduledAt, serverNow } = await event;
    lastScheduledAt = scheduledAt;
    return scheduledAt - serverNow;
  };

  assert.equal(await delayAfter(undefined, 'play'), 250, 'aucune mesure : délai minimal');
  const hostMeasured = waitFor(host, 'sync:probeResult');
  host.emit('sync:probe', { probeId: 2, clientSentAt: Date.now(), rttMs: 100 }); // l'hôte, plus rapide
  await hostMeasured;
  assert.equal(await delayAfter(1000, 'pause'), 850, '0,75 × 1000 + 100');
  assert.equal(await delayAfter(99999, 'play'), 1500, 'borné en haut');
  assert.equal(await delayAfter('lent', 'pause'), 1500, 'une valeur invalide ne remplace pas la mesure');
  assert.equal(await delayAfter(-40, 'play'), 250, 'borné en bas');
});

test('gestes croisés : refusés, l’auteur est remis dans l’état du salon et prévenu à lui seul', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true, syncMode: 'pro' });
  const playing = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  // Signature reçue par chacun avant d'écouter le chat.
  const signed = [host, guest].map((socket) => waitFor(socket, 'room:chat', (m) => m.text === '▶️ Hôte a relancé la lecture'));
  await gesture(host, { isPlaying: true, position: 10, reason: 'play' });
  await playing;
  await Promise.all(signed);

  const toHost = [];
  host.on('playback:state', (s) => toHost.push(s));
  host.on('playback:schedule', (e) => toHost.push(e));
  const hostChat = collect(host, 'room:chat', 300);
  const order = [];
  guest.on('playback:state', (s) => order.push(['state', s.isPlaying]));
  await sleep(700); // dans la seconde, près de sa limite
  const guestChat = await collect(guest, 'room:chat', 300, () => (
    gesture(guest, { isPlaying: false, position: 10.2, reason: 'pause' }, order)
  ));
  assert.deepEqual(order, [['ack'], ['state', true]], 'le salon continue, l’invité y est remis');
  assert.deepEqual(guestChat.map(({ text }) => text), ['Hôte vient de relancer la lecture.']);
  assert.deepEqual(await hostChat, [], 'le rappel est privé, et le geste refusé n’est pas signé');
  assert.deepEqual(toHost, []);
});

test('gestes croisés : sans rappel pour un geste dans le même sens', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const signed = waitFor(guest, 'room:chat', (m) => m.text === '▶️ Hôte a relancé la lecture');
  await gesture(host, { isPlaying: true, position: 10, reason: 'play' });
  await signed;
  const sameWay = await collect(guest, 'room:chat', 300, async () => {
    const refused = waitFor(guest, 'playback:state', (s) => s.isPlaying);
    await gesture(guest, { isPlaying: true, position: 10, reason: 'play' });
    await refused;
  });
  assert.deepEqual(sameWay, []);
});

test('gestes croisés : l’hôte passe toujours, même juste après le geste d’un autre', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  await gesture(host, { isPlaying: true, position: 10, reason: 'play' });
  await sleep(PAST_CROSSING_MS);
  await gesture(guest, { isPlaying: false, position: 10.5, reason: 'pause' });
  // Dans la seconde : un participant qui enchaîne les gestes ne bloque pas l'hôte.
  const resumed = waitFor(guest, 'playback:state', (s) => s.isPlaying && s.updatedBy === host.id);
  await gesture(host, { isPlaying: true, position: 10.5, reason: 'play' });
  await resumed;
});

test('mode démocratique : chaque geste accepté est signé dans le chat', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const signed = await collect(host, 'room:chat', 200, async () => {
    await gesture(guest, { isPlaying: false, position: 2530, reason: 'seek' });
    await gesture(guest, { isPlaying: false, position: 3725.4, reason: 'seek' });
    await gesture(guest, { isPlaying: true, position: 3725.4, reason: 'play' });
    await gesture(guest, { isPlaying: false, position: 3726, reason: 'pause' });
    await gesture(guest, { isPlaying: false, position: 5000, reason: 'ended' });
  });
  assert.deepEqual(signed.map(({ text }) => text), [
    '⏩ Invité a sauté à 42:10',
    '⏩ Invité a sauté à 1:02:05',
    '▶️ Invité a relancé la lecture',
    '⏸️ Invité a mis en pause',
  ]);

  // Mode hôte : pas de signature.
  const hostOnly = waitFor(guest, 'control:state', (s) => s.controlMode === 'host-only');
  host.emit('control:setMode', { mode: 'host-only' });
  await hostOnly;
  const unsigned = await collect(guest, 'room:chat', 300, () => gesture(host, { isPlaying: true, position: 3726, reason: 'play' }));
  assert.deepEqual(unsigned, []);
});

test('mode démocratique : chat coupé par l’hôte, les gestes ne sont pas signés', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const toggled = waitFor(guest, 'room:chatToggled', (p) => p.enabled === false);
  host.emit('room:toggleChat', { enabled: false });
  await toggled;
  const signed = await collect(host, 'room:chat', 300, () => gesture(guest, { isPlaying: false, position: 42, reason: 'seek' }));
  assert.deepEqual(signed, []);
});
