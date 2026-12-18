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

const FILM = { src: 'https://cdn.test/film.m3u8', title: 'Film', mediaType: 'movie', mediaId: '100' };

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
    env: { ...process.env, WATCHPARTY_PORT: String(port) },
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
  const info = waitFor(socket, 'room:info');
  await waitFor(socket, 'connect');
  await info;
  return socket;
}

// Hôte et invité dans une room où l'hôte joue le film depuis 100 s, puis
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
