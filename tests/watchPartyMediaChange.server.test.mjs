import assert from 'node:assert/strict';
import test from 'node:test';
import { io } from 'socket.io-client';
import { FILM, connect, openRoom, post, skip, sleep, startServer, waitFor } from './helpers/watchpartyServer.mjs';

// Vrai serveur watch party, données fictives, un hôte et un invité simulés.

const GRACE_MS = 400;
const GRACE_ENV = { WATCHPARTY_HOST_AWAY_GRACE_MS: String(GRACE_MS) };
const EPISODE_2 = {
  src: 'https://cdn.test/serie-s1e2.m3u8',
  title: 'Série - S01E02',
  mediaType: 'tv',
  mediaId: '200',
  seasonNumber: 1,
  episodeNumber: 2,
  nightflixSources: [{ src: 'https://cdn.test/serie-s1e2.m3u8', label: 'VF' }],
};

// Participant de plus dans une room ouverte.
async function joinAnother(t, { base, roomId, roomCode }, nickname) {
  const { token } = await post(base, 'join', { roomCode, nickname });
  return { token, socket: await connect(t, base, roomId, token, nickname) };
}

test('l’hôte parti choisir le contenu garde sa place, puis l’envoie à son retour', { skip }, async (t) => {
  const { base, roomId, hostToken, host, guest } = await openRoom(t, { env: GRACE_ENV });
  const promotions = [];
  guest.on('room:info', (info) => { if (info.hostId === guest.id) promotions.push(info); });
  const chat = [];
  guest.on('room:chat', (message) => chat.push(message.text));

  for (let i = 0; i < 2; i++) await host.timeout(2000).emitWithAck('media:preparing');
  host.disconnect();
  await sleep(GRACE_MS / 2);
  assert.equal(promotions.length, 0, 'l’invité ne doit pas devenir hôte pendant le délai');

  const roster = waitFor(guest, 'room:participants', (list) => list.length === 2);
  const back = await connect(t, base, roomId, hostToken, 'Hôte');
  assert.deepEqual((await roster).filter((p) => p.isHost).map((p) => p.id), [back.id]);
  await sleep(GRACE_MS);
  assert.equal(promotions.length, 0, 'le délai écoulé ne doit pas promouvoir l’invité une fois l’hôte revenu');

  const updated = waitFor(guest, 'media:updated');
  back.emit('media:change', EPISODE_2);
  assert.equal((await updated).title, 'Série - S01E02');
  // Sa place était gardée : le salon voit le choix en cours, annoncé une fois
  // malgré deux demandes, pas un départ suivi d'une arrivée.
  const choosing = 'L\'hôte choisit le prochain contenu…';
  assert.deepEqual(chat.slice(chat.indexOf(choosing)), [choosing]);
});

test('sans retour de l’hôte, la place revient à l’invité après le délai', { skip }, async (t) => {
  const { base, roomId, hostToken, host, guest } = await openRoom(t, { env: GRACE_ENV });

  // Mesuré avant l'envoi : le serveur fixe l'échéance après l'avoir reçu.
  const askedAt = Date.now();
  await host.timeout(2000).emitWithAck('media:preparing');
  host.disconnect();
  await waitFor(guest, 'room:info', (info) => info.hostId === guest.id, GRACE_MS + 2000);
  assert.ok(Date.now() - askedAt >= GRACE_MS, 'promotion avant la fin du délai');

  // L'hôte qui revient reprend la main : un seul participant reste marqué hôte.
  const roster = waitFor(guest, 'room:participants', (list) => list.length === 2);
  const back = await connect(t, base, roomId, hostToken, 'Hôte');
  const list = await roster;
  assert.deepEqual(list.filter((p) => p.isHost).map((p) => p.id), [back.id]);
});

test('une fois le contenu envoyé, un départ de l’hôte promeut l’invité sans attendre', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { env: GRACE_ENV });

  await host.timeout(2000).emitWithAck('media:preparing');
  const updated = waitFor(guest, 'media:updated');
  host.emit('media:change', EPISODE_2);
  await updated;
  host.disconnect();
  await waitFor(guest, 'room:info', (info) => info.hostId === guest.id, GRACE_MS / 2);
});

test('seul l’hôte réserve sa place ou change le contenu, et le serveur lui répond', { skip }, async (t) => {
  const { host, guest } = await openRoom(t, { env: GRACE_ENV });
  await assert.rejects(guest.timeout(300).emitWithAck('media:preparing'));
  const updated = waitFor(guest, 'media:updated');
  assert.equal(await host.timeout(2000).emitWithAck('media:change', { ...EPISODE_2, isAnime: true }), true);
  assert.equal((await updated).isAnime, true);
  assert.equal(await guest.timeout(2000).emitWithAck('media:change', FILM), false);
  assert.equal(await host.timeout(2000).emitWithAck('media:change', { title: 'sans source' }), false);
});

test('un invité promu parti choisir garde sa place', { skip }, async (t) => {
  const room = await openRoom(t, { env: GRACE_ENV });
  const { base, roomId, guestToken, host, guest } = room;
  const witness = (await joinAnother(t, room, 'Témoin')).socket;
  const promoted = waitFor(witness, 'room:info', (info) => info.hostId === guest.id);
  host.disconnect();
  await promoted;

  await guest.timeout(2000).emitWithAck('media:preparing');
  guest.disconnect();
  await sleep(GRACE_MS / 4);

  // De retour avec son propre token (pas celui de l'hôte d'origine) : sa place l'attendait.
  const roster = waitFor(witness, 'room:participants', (list) => list.length === 2);
  const back = await connect(t, base, roomId, guestToken, 'Invité');
  assert.deepEqual((await roster).filter((p) => p.isHost).map((p) => p.id), [back.id]);
});

test('la place gardée ne revient qu’au token qui l’a demandée', { skip }, async (t) => {
  const room = await openRoom(t, { env: GRACE_ENV });
  const other = await joinAnother(t, room, 'Autre');
  await room.host.timeout(2000).emitWithAck('media:preparing');
  room.host.disconnect();
  await sleep(GRACE_MS / 4);
  // Un autre invité qui se reconnecte pendant ce temps ne prend pas la place.
  other.socket.disconnect();
  const joined = waitFor(room.guest, 'room:info', (info) => info.participants.some((p) => p.nickname === 'Autre'));
  const again = await connect(t, room.base, room.roomId, other.token, 'Autre');
  assert.notEqual((await joined).hostId, again.id);
  assert.equal(await again.timeout(2000).emitWithAck('media:change', FILM), false);
});

test('la place gardée ne fait pas dépasser la limite de places à son porteur resté connecté', { skip }, async (t) => {
  const base = await startServer(t, GRACE_ENV);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM, maxParticipants: 2 });
  const room = { base, roomId: created.roomId, roomCode: created.roomCode };
  const host = await connect(t, base, created.roomId, created.hostToken, 'Hôte');
  const { token, socket: guest } = await joinAnother(t, room, 'Invité');
  const promoted = waitFor(guest, 'room:info', (info) => info.hostId === guest.id);
  host.disconnect();
  await promoted;
  await joinAnother(t, room, 'Témoin'); // salon plein : 2 sur 2
  await guest.timeout(2000).emitWithAck('media:preparing');

  // Sans quitter le salon, l'invité promu ouvre un autre onglet avec son token.
  const extra = io(`${base}/watchparty`, {
    query: { roomId: created.roomId, token, nickname: 'Invité' },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  t.after(() => extra.disconnect());
  const refused = waitFor(extra, 'error');
  assert.equal((await refused).message, 'This watch party is full.');
});

test('un salon resté sans hôte revient au premier arrivé', { skip }, async (t) => {
  const { base, roomId, guestToken, host, guest } = await openRoom(t, { env: GRACE_ENV });
  // L'hôte part choisir et ne revient pas ; l'invité est déconnecté avant l'échéance.
  await host.timeout(2000).emitWithAck('media:preparing');
  host.disconnect();
  await sleep(GRACE_MS / 4);
  guest.disconnect();
  await sleep(GRACE_MS * 1.5);

  const back = await connect(t, base, roomId, guestToken, 'Invité');
  assert.equal(await back.timeout(2000).emitWithAck('media:change', FILM), true, 'l’invité doit pouvoir piloter le salon');
});
