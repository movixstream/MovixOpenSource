import assert from 'node:assert/strict';
import test from 'node:test';
import { connect, openRoom, post, skip, sleep, waitFor } from './helpers/watchpartyServer.mjs';

// Mode Synchro (`lossless`) sur le vrai serveur, avec des données fictives : le
// salon attend qui prend du retard, repart depuis le plus en retard, et annonce
// chaque attente et chaque reprise dans le chat.

// Sur une machine chargée, une minuterie du serveur peut partir quelques
// millisecondes avant l'heure : un délai minimal se vérifie à 50 ms près.
const TIMER_SLACK_MS = 50;
const ack = () => {};
const announced = (socket, text, timeout) => waitFor(
  socket, 'room:chat', (message) => message.type === 'system' && message.text.includes(text), timeout,
);
const scheduled = (socket, action, timeout) => waitFor(socket, 'playback:schedule', (event) => event.action === action, timeout);

async function startPlaying(host, guest, position = 0) {
  if (position > 0) {
    const placed = scheduled(guest, 'seek');
    host.emit('playback:update', { isPlaying: false, position, reason: 'seek' }, ack);
    await placed;
  }
  const play = scheduled(guest, 'play');
  host.emit('playback:update', { isPlaying: true, position, reason: 'play' }, ack);
  return play;
}

async function waitForPaul(host, paul, position = 0.2) {
  const pause = scheduled(host, 'pause');
  const message = announced(host, 'Pause automatique : le salon attend Paul.');
  const banner = waitFor(host, 'lossless:state', (state) => state.waitingFor.map(({ nickname }) => nickname).join() === 'Paul');
  // Redit tant que le retard dure, comme le fait son lecteur : une seule attente.
  paul.emit('lossless:report', { waiting: true, position });
  paul.emit('lossless:report', { waiting: true, position });
  return { pause: await pause, message: await message, banner: await banner };
}

test('Synchro : tout le monde prêt, le salon repart du plus en retard et annonce les attentes', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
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
  assert.ok(event.serverNow - pause.serverNow >= 1000 - TIMER_SLACK_MS, 'laisse le temps à chacun de donner sa position d’arrêt');
  assert.equal((await message).text, '▶️ Reprise : tout le monde est prêt. Paul tout de suite, Hôte dans 1,5 s.');
  assert.equal((await message).textEn, '▶️ Resuming: everyone is ready. Paul right away, Hôte in 1.5 s.');
});

test('Synchro : une position donnée avant un saut ne retarde pas la reprise', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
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

test('Synchro : une lecture demandée pendant une attente part quand le retardataire est prêt', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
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

test('Synchro : qui commande peut ne plus attendre quelqu’un, et le salon repart sans lui', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless' });
  await startPlaying(host, paul, 50);
  await waitForPaul(host, paul, 45);
  paul.emit('lossless:report', { waiting: true, position: 45 }); // arrêté à 45 s, toujours en retard

  marie.emit('lossless:skip', { participantId: paul.id });
  await sleep(200);

  const message = announced(marie, 'Le salon n\'attend plus Paul.');
  const banner = waitFor(marie, 'lossless:state', (state) => state.excluded.includes(paul.id));
  const play = scheduled(marie, 'play', 4000);
  host.emit('lossless:skip', { participantId: paul.id });
  await message;
  assert.deepEqual((await banner).waitingFor, [], 'l’hôte n’a cliqué qu’une fois : l’annonce vient de lui');
  assert.ok((await play).position >= 50, 'le salon ne recule pas jusqu’à Paul');

  // Ses retards ne comptent plus.
  const paused = scheduled(marie, 'pause', 600).then(() => true, () => false);
  paul.emit('lossless:report', { waiting: true, position: 1 });
  assert.equal(await paused, false);
});

test('Synchro : un participant attendu qui quitte le salon ne le bloque plus', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  await waitForPaul(host, paul);

  const play = scheduled(host, 'play', 4000);
  paul.disconnect();
  await play;
});

test('Synchro : ne plus attendre quelqu’un tient même s’il recharge la page', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul], tokens: [paulToken] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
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

test('Synchro : un même participant ne peut pas enchaîner les attentes', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  await waitForPaul(host, paul);
  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  await play;

  const paused = scheduled(host, 'pause', 600).then(() => true, () => false);
  paul.emit('lossless:report', { waiting: true, position: 0.3 });
  assert.equal(await paused, false, 'un retard redit aussitôt après la reprise attend son tour');
});

test('Synchro : la fin de la vidéo chez l’un n’arrête pas les autres', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  const received = [];
  paul.on('playback:state', (value) => received.push(value));
  paul.on('playback:schedule', (value) => received.push(value));
  host.emit('playback:update', { isPlaying: false, position: 0.5, reason: 'ended' }, ack);
  await sleep(400);
  assert.deepEqual(received, []);
});

for (const mode of ['lossless', 'pro']) {
  test(`${mode} : activé en pleine lecture, chacun reçoit l’état du salon`, { skip }, async (t) => {
    const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'classic' });
    const playing = waitFor(paul, 'playback:state', (value) => value.isPlaying);
    host.emit('playback:update', { isPlaying: true, position: 12, reason: 'play' }, ack);
    await playing;

    // Sans battement dans ce mode : personne ne recevrait plus la lecture du salon.
    const state = waitFor(paul, 'playback:state', (value) => value.isPlaying && value.position >= 12);
    host.emit('sync:setMode', { mode });
    await state;
  });
}

test('Synchro : devenu hôte, un participant n’est plus jamais ignoré, même l’hôte d’origine revenu', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul, marie], hostToken } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless' });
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
  const stillWaited = waitFor(marie, 'lossless:state', (state) => state.excluded.length === 0);
  const back = await connect(t, base, roomId, hostToken, 'Hôte');
  await stillWaited;
  await sleep(3200); // délai entre deux attentes pour un même participant
  const paused = scheduled(back, 'pause', 2000);
  paul.emit('lossless:report', { waiting: true, position: 5 });
  await paused;
});

test('Synchro : un saut pendant une reprise en attente la décale d’autant', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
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
  assert.ok(event.serverNow - scheduledAt >= 1000 - TIMER_SLACK_MS, `chacun a une seconde pour être prêt après le saut (${event.serverNow - scheduledAt} ms)`);
  assert.ok(event.serverNow - pause.serverNow >= 1250);
});

test('Synchro : chaque attente causée relève l’avance chargée exigée, même après un rechargement', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul, marie], tokens: [paulToken] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  const { banner } = await waitForPaul(host, paul);
  assert.deepEqual(banner.readyBuffers, {}, 'une première attente garde l’exigence par défaut');
  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  await play;

  await sleep(3100); // délai entre deux attentes pour un même participant
  const second = waitFor(host, 'lossless:state', (state) => state.waitingFor.length === 1);
  paul.emit('lossless:report', { waiting: true, position: 1 });
  assert.deepEqual((await second).readyBuffers, { [paul.id]: 6 });

  // Compté par jeton : Paul recharge la page, son exigence le suit.
  const resumed = scheduled(host, 'play', 4000);
  paul.disconnect();
  const back = await connect(t, base, roomId, paulToken, 'Paul');
  await resumed;
  const third = waitFor(host, 'lossless:state', (state) => state.waitingFor.some(({ id }) => id === marie.id));
  marie.emit('lossless:report', { waiting: true, position: 1 });
  assert.deepEqual((await third).readyBuffers, { [back.id]: 6 });
});

test('Synchro : la lecture attend un lecteur pas encore prêt, et cette attente relève aussi son avance exigée', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  const playWhenUnready = async (position) => {
    paul.emit('lossless:report', { waiting: false, position, ready: false });
    await sleep(100);
    const waited = waitFor(host, 'lossless:state', (state) => state.waitingFor.length === 1);
    host.emit('playback:update', { isPlaying: true, position, reason: 'play' }, ack);
    return (await waited).readyBuffers;
  };
  // 700 ms : la lecture n'est demandée qu'après les 100 ms de `playWhenUnready`.
  const early = scheduled(paul, 'play', 700).then(() => true, () => false);
  const deferred = announced(host, 'le salon attend encore Paul.');
  assert.deepEqual(await playWhenUnready(0), {}, 'une première attente garde l’exigence par défaut');
  await deferred;
  assert.equal(await early, false, 'personne ne part sans Paul');
  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0, ready: true });
  await play;

  const paused = scheduled(paul, 'pause');
  host.emit('playback:update', { isPlaying: false, position: 1, reason: 'pause' }, ack);
  await paused;
  // 6 s à la 2e attente, 12 s à la 3e, 24 s ensuite.
  for (const [position, seconds] of [[1, 6], [2, 12], [3, 24], [4, 24]]) {
    assert.deepEqual(await playWhenUnready(position), { [paul.id]: seconds });
    const resumed = scheduled(host, 'play', 4000);
    paul.emit('lossless:report', { waiting: false, position, ready: true });
    await resumed;
    const stopped = scheduled(paul, 'pause');
    host.emit('playback:update', { isPlaying: false, position: position + 1, reason: 'pause' }, ack);
    await stopped;
  }
});

test('Synchro : le tableau des écarts va à l’hôte et aux co-hôtes, au plus une fois par seconde', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless' });
  const panels = [];
  host.on('sync:panel', (panel) => panels.push({ at: Date.now(), panel }));
  const toMarie = [];
  marie.on('sync:panel', (panel) => toMarie.push(panel));
  const paulIn = (panel) => panel.participants.find(({ id }) => id === paul.id);

  const first = waitFor(host, 'sync:panel');
  paul.emit('sync:drift', { seconds: 0.4 });
  assert.deepEqual(paulIn(await first), {
    id: paul.id, nickname: 'Paul', drift: 0.4, waiting: false, ready: true, waits: 0, excluded: false,
  });
  assert.equal((await first).participants.find(({ id }) => id === host.id).drift, null);

  // Trois écarts d'affilée : un seul envoi, une seconde après le précédent, avec le dernier.
  paul.emit('sync:drift', { seconds: 0.5 });
  paul.emit('sync:drift', { seconds: 0.6 });
  paul.emit('sync:drift', { seconds: 'beaucoup' });
  await sleep(1400);
  assert.equal(panels.length, 2);
  assert.ok(panels[1].at - panels[0].at >= 900, `${panels[1].at - panels[0].at} ms entre deux envois`);
  assert.equal(paulIn(panels[1].panel).drift, null, 'un écart invalide ne s’affiche pas');
  assert.deepEqual(toMarie, [], 'un invité ne reçoit pas le tableau');

  // Une attente change le tableau : Paul y est attendu, une fois.
  const waiting = waitFor(host, 'sync:panel', (panel) => paulIn(panel).waiting);
  paul.emit('lossless:report', { waiting: true, position: 0 });
  assert.equal(paulIn(await waiting).waits, 1);

  // Devenue co-hôte, Marie le reçoit aussi.
  const asked = waitFor(host, 'control:requestReceived');
  marie.emit('control:request');
  await asked;
  const approved = waitFor(marie, 'control:approved');
  host.emit('control:approve', { participantId: marie.id });
  await approved;
  const cohost = waitFor(marie, 'sync:panel', (panel) => paulIn(panel).drift === -0.2, 2000);
  paul.emit('sync:drift', { seconds: -0.2 });
  await cohost;
});

test('Synchro : la reprise laisse au moins deux fois le délai des ordres après la pause', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  const measured = waitFor(paul, 'sync:probeResult');
  paul.emit('sync:probe', { probeId: 1, clientSentAt: Date.now(), rttMs: 1000 });
  await measured;
  await startPlaying(host, paul);
  const { pause } = await waitForPaul(host, paul);
  // Un ordre donné dans la même milliseconde que le précédent part 1 ms après lui.
  const pauseDelay = pause.scheduledAt - pause.serverNow;
  assert.ok(pauseDelay === 850 || pauseDelay === 851, `pause planifiée à ${pauseDelay} ms`);

  const resume = scheduled(host, 'play', 4000);
  host.emit('lossless:report', { waiting: false, position: 0.2 });
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  const event = await resume;
  assert.ok(event.serverNow - pause.serverNow >= 2 * 850 - TIMER_SLACK_MS, `reprise ${event.serverNow - pause.serverNow} ms après la pause`);
  assert.equal(event.scheduledAt - event.serverNow, 850);
});

test('Synchro, mode démocratique : à trois, même ordre pour tous, auteur compris, et reprise échelonnée signée sans second message', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless', democratic: true });
  const seekSigned = announced(host, '⏩ Paul a sauté à 1:40');
  const seek = scheduled(marie, 'seek');
  paul.emit('playback:update', { isPlaying: false, position: 100, reason: 'seek' }, ack);
  const { scheduledAt, serverNow } = await seek;
  await seekSigned;
  await sleep(scheduledAt - serverNow + 50);
  host.emit('lossless:report', { waiting: false, position: 101.2 });
  marie.emit('lossless:report', { waiting: false, position: 100.6 });
  await sleep(100);

  const texts = [];
  host.on('room:chat', (message) => { if (message.type === 'system') { texts.push(message.text); assert.ok(message.textEn, message.text); } });
  const toHost = scheduled(host, 'play');
  const toPaul = scheduled(paul, 'play');
  paul.emit('playback:update', { isPlaying: true, position: 100, reason: 'play' }, ack);
  const event = await toHost;
  assert.equal(event.position, 100);
  assert.equal(event.scheduledAt - event.serverNow, 250, 'même heure de départ, sur l’horloge du serveur');
  assert.deepEqual(await toPaul, event, 'l’auteur du geste suit aussi l’heure prévue');
  await sleep(200);
  assert.deepEqual(texts, ['▶️ Paul a relancé la lecture, reprise échelonnée : Paul tout de suite, Marie dans 0,6 s, Hôte dans 1,2 s.']);
});

test('Synchro : une pause voulue pendant une attente n’est pas levée quand le retardataire est prêt', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  await waitForPaul(host, paul);
  const paused = scheduled(paul, 'pause');
  host.emit('playback:update', { isPlaying: false, position: 0.2, reason: 'pause' }, ack);
  await paused;
  const resumed = scheduled(host, 'play', 1500).then(() => true, () => false);
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  assert.equal(await resumed, false);
});

test('Synchro : un arrivant pendant une attente est attendu, sans ramener le salon en arrière', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless' });
  await startPlaying(host, paul, 30);
  await waitForPaul(host, paul, 29);
  // Marie arrive : son lecteur n'est pas encore placé ni chargé.
  marie.emit('lossless:report', { waiting: false, position: null, ready: false });
  const stillWaiting = announced(host, 'Le salon attend encore Marie.', 4000);
  paul.emit('lossless:report', { waiting: false, position: 29 });
  await stillWaiting;
  const play = scheduled(host, 'play', 4000);
  marie.emit('lossless:report', { waiting: false, position: null, ready: true });
  assert.equal((await play).position, 29);
});

for (const mode of ['pro', 'classic']) {
  test(`Synchro vers ${mode} pendant une attente : la lecture repart, et c’est annoncé`, { skip }, async (t) => {
    const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
    await startPlaying(host, paul);
    await sleep(400);
    await waitForPaul(host, paul);
    const playing = waitFor(paul, 'playback:state', (state) => state.isPlaying);
    const message = announced(paul, 'Reprise');
    host.emit('sync:setMode', { mode });
    const { position } = await playing;
    assert.ok(position < 1, `reprise là où le salon s’est arrêté, reçue à ${position} s`);
    await message;
  });
}

test('Synchro vers Fluide : une pause voulue reste une pause', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  const paused = scheduled(paul, 'pause');
  host.emit('playback:update', { isPlaying: false, position: 1, reason: 'pause' }, ack);
  await paused;
  const changed = waitFor(paul, 'sync:modeChanged');
  host.emit('sync:setMode', { mode: 'pro' });
  await changed;
  await assert.rejects(waitFor(paul, 'playback:state', (state) => state.isPlaying, 400));
});

// Coupure : la connexion se ferme sans que la personne ait quitté le salon.
const cut = (socket) => socket.io.engine.close();
const AWAY = { WATCHPARTY_AWAY_GRACE_MS: '600' };
const isPlaying = (socket) => waitFor(socket, 'playback:state').then((state) => state.isPlaying);

test('Coupure courte : la place, le rang et les droits sont gardés, rien ne s’arrête', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul], hostToken } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless', env: AWAY });
  await startPlaying(host, paul, 50);
  const events = [];
  paul.onAny((event, value) => events.push(event === 'room:chat' ? value.text : event));
  cut(host);
  await sleep(200);
  const back = await connect(t, base, roomId, hostToken, 'Hôte');
  await sleep(800);
  assert.deepEqual(events.filter((event) => /schedule|lossless|Hôte/.test(event) && event !== 'lossless:state'), []);
  const info = waitFor(paul, 'room:info');
  back.emit('control:setMode', { mode: 'host-only' });
  back.emit('sync:setMode', { mode: 'pro' });
  assert.equal((await info).hostId, back.id);
});

test('Synchro : après une longue coupure le salon s’arrête, attend, puis repart d’où la personne en était', { skip }, async (t) => {
  const { base, roomId, host, guests: [paul], tokens: [paulToken] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless', env: AWAY });
  await startPlaying(host, paul, 50);
  const cutAt = Date.now();
  const paused = scheduled(host, 'pause');
  const message = announced(host, 'Pause automatique : le salon attend Paul.');
  cut(paul);
  await Promise.all([paused, message]);
  assert.ok(Date.now() - cutAt >= 600 - TIMER_SLACK_MS, 'jamais avant le délai');
  // Lecture demandée entre-temps : le salon attend toujours.
  host.emit('playback:update', { isPlaying: true, position: 51, reason: 'play' }, ack);
  await announced(host, 'le salon attend encore Paul');

  const back = await connect(t, base, roomId, paulToken, 'Paul');
  const play = scheduled(host, 'play', 4000);
  // Revenu loin derrière : plus aucune limite, personne ne saute.
  back.emit('lossless:report', { waiting: false, position: 12, ready: true });
  assert.equal((await play).position, 12);
});

test('Synchro : « Ne plus attendre » marche pour une personne disparue, par toute personne qui commande', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless', democratic: true, env: AWAY });
  await startPlaying(host, paul, 50);
  const waited = waitFor(marie, 'lossless:state', (state) => state.waitingFor.length === 1);
  cut(paul);
  const { id } = (await waited).waitingFor[0];
  const gone = waitFor(marie, 'room:participants', (list) => list.length === 2);
  const play = scheduled(marie, 'play', 4000);
  marie.emit('lossless:skip', { participantId: id });
  await Promise.all([gone, play]);
});

test('Synchro : l’hôte disparu, le plus ancien commande et peut ne plus l’attendre', { skip }, async (t) => {
  const { host, guests: [paul, marie] } = await openRoom(t, { guests: ['Paul', 'Marie'], syncMode: 'lossless', env: AWAY });
  await startPlaying(host, paul, 50);
  const hostId = host.id;
  const promoted = waitFor(marie, 'room:info', (info) => info.hostId === paul.id);
  const waited = waitFor(paul, 'lossless:state', (state) => state.waitingFor.some(({ id }) => id === hostId));
  cut(host);
  await Promise.all([promoted, waited]);
  const play = scheduled(marie, 'play', 4000);
  paul.emit('lossless:skip', { participantId: hostId });
  await play;
});

test('Synchro : « Quitter » n’est jamais attendu', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless', env: AWAY });
  await startPlaying(host, paul, 50);
  const paused = scheduled(host, 'pause', 1200).then(() => true, () => false);
  paul.disconnect();
  assert.equal(await paused, false);
});

test('Fluide : après une longue coupure le salon continue sans la personne', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'pro', env: AWAY });
  await startPlaying(host, paul, 50);
  const left = announced(host, 'Paul a quitté');
  cut(paul);
  await left;
  host.emit('playback:getState');
  assert.equal(await isPlaying(host), true);
});

test('Appli relancée : entrer de nouveau le code rend la place gardée', { skip }, async (t) => {
  const { base, roomId, roomCode, host, guests: [paul], tokens: [paulToken] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless', env: AWAY });
  await startPlaying(host, paul, 50);
  const waited = waitFor(host, 'lossless:state', (state) => state.waitingFor.length === 1);
  cut(paul);
  await waited;
  assert.equal((await post(base, 'join', { roomCode, nickname: 'Paul', token: paulToken })).token, paulToken);
  const back = waitFor(host, 'room:participants', (list) => list.length === 2 && list.every((p) => p.isActive));
  await connect(t, base, roomId, paulToken, 'Paul');
  await back;
  // Place occupée : le même jeton ne sert pas deux fois.
  assert.notEqual((await post(base, 'join', { roomCode, nickname: 'Paul', token: paulToken })).token, paulToken);
});

test('Synchro : en pause pour lui seul, un invité ne retient ni ne ramène le salon', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul, 50);
  await waitForPaul(host, paul, 40);
  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: null, ready: true, apart: true });
  assert.ok((await play).position >= 50);
});

test('Synchro : un invité sans contrôle ne ramène pas le salon loin en arrière', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul, 600);
  await waitForPaul(host, paul, 598);
  const resume = scheduled(host, 'play', 4000);
  host.emit('lossless:report', { waiting: false, position: 601 });
  paul.emit('lossless:report', { waiting: false, position: 0 });
  assert.equal((await resume).position, 601);
});

test('Synchro : un invité sans contrôle ne ramène pas non plus le salon loin en arrière par étapes', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul, 600);
  await waitForPaul(host, paul, 598);
  const first = scheduled(host, 'play', 4000);
  host.emit('lossless:report', { waiting: false, position: 600 });
  paul.emit('lossless:report', { waiting: false, position: 550 });
  assert.equal((await first).position, 550);
  await sleep(3100);
  await waitForPaul(host, paul, 552);
  const second = scheduled(host, 'play', 4000);
  host.emit('lossless:report', { waiting: false, position: 553 });
  paul.emit('lossless:report', { waiting: false, position: 500 });
  assert.equal((await second).position, 553);
});

test('Synchro : l’hôte très en retard ramène le salon, et ses invités restent attendus là', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul, 600);
  await waitForPaul(host, paul, 598);
  const first = scheduled(host, 'play', 4000);
  host.emit('lossless:report', { waiting: false, position: 500 });
  paul.emit('lossless:report', { waiting: false, position: 600 });
  assert.equal((await first).position, 500);
  await sleep(3100);
  await waitForPaul(host, paul, 501);
  const second = scheduled(host, 'play', 4000);
  host.emit('lossless:report', { waiting: false, position: 503 });
  paul.emit('lossless:report', { waiting: false, position: 501 });
  assert.equal((await second).position, 501);
});

test('Synchro : un invité sans contrôle ne fait pas avancer le salon', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul, 600);
  await waitForPaul(host, paul, 598);
  const resume = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 900 });
  const { position } = await resume;
  assert.ok(position >= 600 && position < 610, `reprise à ${position}`);
});

test('Synchro : une pause pour soi ne permet pas d’enchaîner les attentes', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  await startPlaying(host, paul);
  await waitForPaul(host, paul);
  const play = scheduled(host, 'play', 4000);
  paul.emit('lossless:report', { waiting: false, position: 0.2 });
  await play;
  const paused = scheduled(host, 'pause', 600).then(() => true, () => false);
  paul.emit('lossless:report', { waiting: false, position: null, ready: true, apart: true });
  paul.emit('lossless:report', { waiting: true, position: 0.3 });
  assert.equal(await paused, false);
});

test('Synchro : « Ne plus attendre » ne retire pas une personne dont la coupure est encore courte', { skip }, async (t) => {
  const { host, guests: [paul] } = await openRoom(t, { guests: ['Paul'], syncMode: 'lossless' });
  const { id } = paul;
  const skipped = announced(host, 'attend plus Paul', 500).then(() => true, () => false);
  cut(paul);
  await sleep(100);
  host.emit('lossless:skip', { participantId: id });
  assert.equal(await skipped, false);
});
