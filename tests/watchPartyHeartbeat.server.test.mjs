import assert from 'node:assert/strict';
import test from 'node:test';
import { FILM, connect, post, skip, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Battements de l'hôte face aux actions des autres participants, gestes croisés,
// gestes signés et ordres planifiés des modes à moteur, sur le vrai serveur avec
// des données fictives.

async function openRoom(t, { democratic = false, syncMode } = {}) {
  const base = await startServer(t);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM, syncMode });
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

// Geste envoyé avec sa réponse attendue, comme le fait la page. La réponse est
// notée dans `order` dès son arrivée, avant les évènements qui la suivent.
const gesture = (socket, update, order = []) => new Promise((resolve, reject) => {
  socket.timeout(2000).emit('playback:update', update, (err) => {
    order.push(['ack']);
    if (err) reject(err); else resolve();
  });
});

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

  // Au-delà d'une seconde : le saut ne se croise pas avec la lecture de l'hôte.
  await sleep(1000);
  const seek = waitFor(host, 'playback:state', (s) => s.position === 60);
  guest.emit('playback:update', { isPlaying: true, position: 60, reason: 'seek' });
  await seek;
  // Battement parti de chez l'hôte avant qu'il ait suivi le saut.
  const received = await statesDuring(guest, 300, () => {
    host.emit('playback:update', { isPlaying: true, position: 11, reason: 'heartbeat' });
  });
  assert.deepEqual(received, []);

  // Une fois l'hôte arrivé à 60 s, sa propre action passe sans attendre la fin
  // du délai de grâce des battements.
  await sleep(1000);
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


// Messages système reçus par `socket` pendant l'action, puis `ms` de plus.
async function systemMessagesDuring(socket, ms, action) {
  const texts = [];
  const listener = (message) => { if (message.type === 'system') texts.push(message.text); };
  socket.on('room:chat', listener);
  await action();
  await sleep(ms);
  socket.off('room:chat', listener);
  return texts;
}

test('Fluide : les battements de l’hôte ne déplacent ni ne recalent le salon', { skip }, async (t) => {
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
  }
  host.emit('playback:update', { isPlaying: true, position: 42, reason: 'heartbeat' });
  host.emit('playback:update', { isPlaying: false, position: 42, reason: 'heartbeat' });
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

test('Fluide : la fin de la vidéo chez l’un n’arrête pas les autres', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const playing = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  await gesture(host, { isPlaying: true, position: 0, reason: 'play' });
  await playing;

  const received = [];
  guest.on('playback:state', (s) => received.push(s));
  guest.on('playback:schedule', (e) => received.push(e));
  await gesture(host, { isPlaying: false, position: 0.5, reason: 'ended' });
  await sleep(400);
  assert.deepEqual(received, []);
});

test('Fluide : une lecture demandée pendant la lecture ne déplace pas le salon', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { syncMode: 'pro' });
  const playing = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  await gesture(host, { isPlaying: true, position: 0, reason: 'play' });
  await playing;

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
  assert.equal(await delayAfter(1000, 'pause'), 850, '0,75 × 1000 + 100');
  assert.equal(await delayAfter(99999, 'play'), 1500, 'borné en haut');
  assert.equal(await delayAfter('lent', 'pause'), 1500, 'une valeur invalide ne remplace pas la mesure');
  assert.equal(await delayAfter(-40, 'play'), 250, 'borné en bas');
});

test('gestes croisés : refusés, l’auteur est remis dans l’état du salon et prévenu à lui seul', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true, syncMode: 'pro' });
  const playing = waitFor(guest, 'playback:schedule', (e) => e.action === 'play');
  const signed = waitFor(host, 'room:chat', (m) => m.text === '▶️ Hôte a relancé la lecture');
  await gesture(host, { isPlaying: true, position: 10, reason: 'play' });
  await playing;
  await signed;

  const toHost = [];
  host.on('playback:state', (s) => toHost.push(s));
  host.on('playback:schedule', (e) => toHost.push(e));
  const hostChat = systemMessagesDuring(host, 300, () => {});
  const order = [];
  guest.on('playback:state', (s) => order.push(['state', s.isPlaying]));
  const guestChat = await systemMessagesDuring(guest, 300, () => (
    gesture(guest, { isPlaying: false, position: 10.2, reason: 'pause' }, order)
  ));
  assert.deepEqual(order, [['ack'], ['state', true]], 'le salon continue, l’invité y est remis');
  assert.deepEqual(guestChat, ['Hôte vient de relancer la lecture.']);
  assert.deepEqual(await hostChat, [], 'le rappel est privé, et le geste refusé n’est pas signé');
  assert.deepEqual(toHost, []);
});

test('gestes croisés : sans rappel pour un geste dans le même sens, ni en mode hôte', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true });
  const signed = waitFor(guest, 'room:chat', (m) => m.text === '▶️ Hôte a relancé la lecture');
  await gesture(host, { isPlaying: true, position: 10, reason: 'play' });
  await signed;
  const sameWay = await systemMessagesDuring(guest, 300, async () => {
    const refused = waitFor(guest, 'playback:state', (s) => s.isPlaying);
    await gesture(guest, { isPlaying: true, position: 10, reason: 'play' });
    await refused;
  });
  assert.deepEqual(sameWay, []);

  // Mode hôte, l'invité devenu co-hôte : refusé aussi, sans rappel.
  const hostOnly = waitFor(guest, 'control:state', (s) => s.controlMode === 'host-only');
  host.emit('control:setMode', { mode: 'host-only' });
  await hostOnly;
  const asked = waitFor(host, 'control:requestReceived');
  guest.emit('control:request');
  await asked;
  const approved = waitFor(guest, 'control:approved');
  host.emit('control:approve', { participantId: guest.id });
  await approved;
  await sleep(1000);
  await gesture(host, { isPlaying: false, position: 20, reason: 'pause' });
  const toHost = [];
  host.on('playback:state', (s) => toHost.push(s));
  const contrary = await systemMessagesDuring(guest, 300, async () => {
    const refused = waitFor(guest, 'playback:state', (s) => !s.isPlaying && s.position === 20);
    await gesture(guest, { isPlaying: true, position: 20, reason: 'play' });
    await refused;
  });
  assert.deepEqual(contrary, []);
  assert.deepEqual(toHost, []);
});

test('gestes croisés : la même personne enchaîne, une autre passe après une seconde', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { democratic: true, syncMode: 'pro' });
  await gesture(host, { isPlaying: true, position: 10, reason: 'play' });
  const paused = waitFor(guest, 'playback:schedule', (e) => e.action === 'pause');
  await gesture(host, { isPlaying: false, position: 10.1, reason: 'pause' });
  await paused;

  await sleep(1000);
  const resumed = waitFor(host, 'playback:schedule', (e) => e.action === 'play' && e.updatedBy === guest.id);
  await gesture(guest, { isPlaying: true, position: 10.1, reason: 'play' });
  await resumed;
});

for (const syncMode of ['classic', 'pro']) {
  test(`${syncMode} : en mode démocratique, chaque geste accepté est signé dans le chat`, { skip }, async (t) => {
    const { host, guest } = await openRoom(t, { democratic: true, syncMode });
    const signed = await systemMessagesDuring(host, 200, async () => {
      await gesture(guest, { isPlaying: false, position: 2530, reason: 'seek' });
      await gesture(guest, { isPlaying: false, position: 3725.4, reason: 'seek' });
      await gesture(guest, { isPlaying: true, position: 3725.4, reason: 'play' });
      await gesture(guest, { isPlaying: false, position: 3726, reason: 'pause' });
      await gesture(guest, { isPlaying: false, position: 5000, reason: 'ended' });
    });
    assert.deepEqual(signed, [
      '⏩ Invité a sauté à 42:10',
      '⏩ Invité a sauté à 1:02:05',
      '▶️ Invité a relancé la lecture',
      '⏸️ Invité a mis en pause',
    ]);

    // Mode hôte : pas de signature.
    const hostOnly = waitFor(guest, 'control:state', (s) => s.controlMode === 'host-only');
    host.emit('control:setMode', { mode: 'host-only' });
    await hostOnly;
    await sleep(1000);
    const unsigned = await systemMessagesDuring(guest, 300, () => gesture(host, { isPlaying: true, position: 3726, reason: 'play' }));
    assert.deepEqual(unsigned, []);
  });
}
