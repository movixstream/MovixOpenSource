import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

// Vrai serveur watch party, données fictives, un hôte et un invité simulés.
// Le serveur tourne depuis un dossier temporaire : la sauvegarde des rooms
// n'écrit rien dans le dépôt. Ses dépendances (express, socket.io…) viennent
// de WATCHPARTY_NODE_MODULES, sinon du node_modules racine ou de Main API.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const depsDir = [process.env.WATCHPARTY_NODE_MODULES, path.join(root, 'node_modules'), path.join(root, 'API/Mainapi/node_modules')]
  .find((dir) => dir && existsSync(path.join(dir, 'express')) && existsSync(path.join(dir, 'socket.io')));
const skip = depsDir ? false : 'express et socket.io introuvables (WATCHPARTY_NODE_MODULES)';

const GRACE_MS = 400;
const FILM = { src: 'https://cdn.test/film.m3u8', title: 'Film', mediaType: 'movie', mediaId: '100' };
const EPISODE_2 = {
  src: 'https://cdn.test/serie-s1e2.m3u8',
  title: 'Série - S01E02',
  mediaType: 'tv',
  mediaId: '200',
  seasonNumber: 1,
  episodeNumber: 2,
  nightflixSources: [{ src: 'https://cdn.test/serie-s1e2.m3u8', label: 'VF' }],
};

// Port libre attribué par le système : un port tiré au hasard peut être déjà
// pris, et le serveur attend alors sans jamais écouter.
const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

async function startServer(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'watchparty-test-'));
  copyFileSync(path.join(root, 'API/watchpartyAPI/watchparty.js'), path.join(dir, 'watchparty.js'));
  symlinkSync(depsDir, path.join(dir, 'node_modules'), 'dir');
  const port = await freePort();
  const child = spawn(process.execPath, ['watchparty.js'], {
    cwd: dir,
    env: { ...process.env, WATCHPARTY_PORT: String(port), WATCHPARTY_HOST_AWAY_GRACE_MS: String(GRACE_MS) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('le serveur n’écoute pas')), 10_000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`serveur arrêté (code ${code})`)); });
  });
  return `http://127.0.0.1:${port}`;
}

const post = (base, route, body) => fetch(`${base}/api/watchparty/${route}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}).then((res) => res.json());

// Attend un événement qui vérifie `accept`, en échouant au-delà de `timeout`.
function waitFor(socket, event, accept = () => true, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`${event} non reçu`));
    }, timeout);
    const handler = (value) => {
      if (!accept(value)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(value);
    };
    socket.on(event, handler);
  });
}

async function connect(t, base, roomId, token, nickname) {
  const socket = io(`${base}/watchparty`, {
    query: { roomId, token, nickname },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  t.after(() => socket.disconnect());
  // `room:info` part dès la connexion : on l'écoute avant qu'elle aboutisse.
  const info = waitFor(socket, 'room:info');
  await waitFor(socket, 'connect');
  await info;
  return socket;
}

// Hôte et invité connectés à une room créée sur le film.
async function openRoom(t) {
  const base = await startServer(t);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM });
  const joined = await post(base, 'join', { roomCode: created.roomCode, nickname: 'Invité' });
  const host = await connect(t, base, created.roomId, created.hostToken, 'Hôte');
  const guest = await connect(t, base, created.roomId, joined.token, 'Invité');
  return { base, roomId: created.roomId, roomCode: created.roomCode, hostToken: created.hostToken, guestToken: joined.token, host, guest };
}

// Participant de plus dans une room ouverte.
async function joinAnother(t, { base, roomId, roomCode }, nickname) {
  const { token } = await post(base, 'join', { roomCode, nickname });
  return { token, socket: await connect(t, base, roomId, token, nickname) };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('un nouveau contenu envoyé avec ses sources arrive chez l’invité', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);

  const updated = waitFor(guest, 'media:updated');
  const playback = waitFor(guest, 'playback:state');
  host.emit('media:change', EPISODE_2);

  const media = await updated;
  assert.equal(media.title, 'Série - S01E02');
  assert.equal(media.src, EPISODE_2.src);
  assert.equal(media.seasonNumber, 1);
  assert.equal(media.episodeNumber, 2);
  assert.equal(media.nightflixSources[0].src, EPISODE_2.src);
  assert.deepEqual(await playback.then(({ isPlaying, position }) => ({ isPlaying, position })), { isPlaying: false, position: 0 });
  assert.equal(media.isAnime, false);

  // Le drapeau anime passe, mais seulement s'il vaut vraiment `true`.
  for (const [isAnime, expected] of [[true, true], ['oui', false]]) {
    const next = waitFor(guest, 'media:updated');
    host.emit('media:change', { ...EPISODE_2, isAnime });
    assert.equal((await next).isAnime, expected);
  }
});

test('l’hôte parti choisir le contenu garde sa place, puis l’envoie à son retour', { skip }, async (t) => {
  const { base, roomId, hostToken, host, guest } = await openRoom(t);
  const promotions = [];
  guest.on('room:info', (info) => { if (info.hostId === guest.id) promotions.push(info); });
  const chat = [];
  guest.on('room:chat', (message) => chat.push(message.text));

  await host.timeout(2000).emitWithAck('media:preparing');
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
  // Sa place était gardée : le salon voit le choix en cours, pas un départ suivi d'une arrivée.
  const choosing = 'L\'hôte choisit le prochain contenu…';
  assert.deepEqual(chat.slice(chat.indexOf(choosing)), [choosing]);
});

test('sans retour de l’hôte, la place revient à l’invité après le délai', { skip }, async (t) => {
  const { base, roomId, hostToken, host, guest } = await openRoom(t);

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
  const { host, guest } = await openRoom(t);

  await host.timeout(2000).emitWithAck('media:preparing');
  const updated = waitFor(guest, 'media:updated');
  host.emit('media:change', EPISODE_2);
  await updated;
  host.disconnect();
  await waitFor(guest, 'room:info', (info) => info.hostId === guest.id, GRACE_MS / 2);
});

test('un invité ne peut ni réserver la place de l’hôte ni changer le contenu', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);

  await assert.rejects(guest.timeout(300).emitWithAck('media:preparing'));
  let changed = false;
  host.on('media:updated', () => { changed = true; });
  guest.emit('media:change', EPISODE_2);
  await sleep(200);
  assert.equal(changed, false);
});

test('l’hôte reçoit la réponse du serveur à son changement de contenu', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  assert.equal(await host.timeout(2000).emitWithAck('media:change', EPISODE_2), true);
  assert.equal(await guest.timeout(2000).emitWithAck('media:change', FILM), false);
  assert.equal(await host.timeout(2000).emitWithAck('media:change', { title: 'sans source' }), false);
});

test('un invité promu parti choisir garde sa place et envoie le contenu', { skip }, async (t) => {
  const room = await openRoom(t);
  const { base, roomId, guestToken, host, guest } = room;
  const witness = (await joinAnother(t, room, 'Témoin')).socket;
  const promoted = waitFor(witness, 'room:info', (info) => info.hostId === guest.id);
  host.disconnect();
  await promoted;

  const promotions = [];
  witness.on('room:info', (info) => { if (info.hostId === witness.id) promotions.push(info); });
  await guest.timeout(2000).emitWithAck('media:preparing');
  guest.disconnect();
  await sleep(GRACE_MS / 4);

  // De retour avec son propre token (pas celui de l'hôte d'origine) : sa place l'attendait.
  const roster = waitFor(witness, 'room:participants', (list) => list.length === 2);
  const back = await connect(t, base, roomId, guestToken, 'Invité');
  assert.deepEqual((await roster).filter((p) => p.isHost).map((p) => p.id), [back.id]);
  const updated = waitFor(witness, 'media:updated');
  assert.equal(await back.timeout(2000).emitWithAck('media:change', EPISODE_2), true);
  assert.equal((await updated).title, 'Série - S01E02');
  await sleep(GRACE_MS);
  assert.equal(promotions.length, 0, 'le témoin ne doit pas être promu');
});

test('la place gardée ne revient qu’au token qui l’a demandée', { skip }, async (t) => {
  const room = await openRoom(t);
  const other = await joinAnother(t, room, 'Autre');
  await room.host.timeout(2000).emitWithAck('media:preparing');
  room.host.disconnect();
  await sleep(GRACE_MS / 4);
  // Un autre invité qui se reconnecte pendant ce temps ne prend pas la place.
  other.socket.disconnect();
  const again = await connect(t, room.base, room.roomId, other.token, 'Autre');
  const info = await waitFor(room.guest, 'room:info');
  assert.notEqual(info.hostId, again.id);
  assert.equal(await again.timeout(2000).emitWithAck('media:change', FILM), false);
});

test('la place gardée ne fait pas dépasser la limite de places à son porteur resté connecté', { skip }, async (t) => {
  const base = await startServer(t);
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
  const { base, roomId, guestToken, host, guest } = await openRoom(t);
  // L'hôte part choisir et ne revient pas ; l'invité est déconnecté avant l'échéance.
  await host.timeout(2000).emitWithAck('media:preparing');
  host.disconnect();
  await sleep(GRACE_MS / 4);
  guest.disconnect();
  await sleep(GRACE_MS * 1.5);

  const back = await connect(t, base, roomId, guestToken, 'Invité');
  assert.equal(await back.timeout(2000).emitWithAck('media:change', FILM), true, 'l’invité doit pouvoir piloter le salon');
});

test('l’annonce du choix en cours n’est faite qu’une fois', { skip }, async (t) => {
  const { host, guest } = await openRoom(t);
  const chat = [];
  guest.on('room:chat', (message) => chat.push(message.text));
  const choosing = 'L\'hôte choisit le prochain contenu…';
  for (let i = 0; i < 5; i++) await host.timeout(2000).emitWithAck('media:preparing');
  await sleep(100);
  assert.equal(chat.filter((text) => text === choosing).length, 1);
});
