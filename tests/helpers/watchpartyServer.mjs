import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

// Démarre le vrai serveur watch party pour les tests, avec de quoi s'y connecter.
// Le serveur tourne depuis un dossier temporaire : la sauvegarde des rooms
// n'écrit rien dans le dépôt. Ses dépendances (express, socket.io…) viennent
// de WATCHPARTY_NODE_MODULES, sinon du node_modules racine ou de Main API.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const depsDir = [process.env.WATCHPARTY_NODE_MODULES, path.join(root, 'node_modules'), path.join(root, 'API/Mainapi/node_modules')]
  .find((dir) => dir && existsSync(path.join(dir, 'express')) && existsSync(path.join(dir, 'socket.io')));
export const skip = depsDir ? false : 'express et socket.io introuvables (WATCHPARTY_NODE_MODULES)';

export const FILM = { src: 'https://cdn.test/film.m3u8', title: 'Film', mediaType: 'movie', mediaId: '100' };

// Port libre attribué par le système : un port tiré au hasard peut être déjà
// pris, et le serveur attend alors sans jamais écouter.
const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

export async function startServer(t, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'watchparty-test-'));
  copyFileSync(path.join(root, 'API/watchpartyAPI/watchparty.js'), path.join(dir, 'watchparty.js'));
  symlinkSync(depsDir, path.join(dir, 'node_modules'), 'junction');
  const port = await freePort();
  const child = spawn(process.execPath, ['watchparty.js'], {
    cwd: dir,
    env: { ...process.env, ...env, WATCHPARTY_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    // Windows refuse de supprimer le dossier d'un processus encore vivant.
    const exited = child.exitCode === null && child.signalCode === null
      ? new Promise((resolve) => child.once('exit', resolve))
      : null;
    child.kill('SIGKILL');
    await exited;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const listening = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('le serveur n’écoute pas')), 10_000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening')) { clearTimeout(timer); resolve(true); }
    });
    // Port repris entre-temps par une autre connexion (tests en parallèle) : on
    // relance sur un autre.
    child.stderr.on('data', (chunk) => {
      if (String(chunk).includes('EADDRINUSE')) { clearTimeout(timer); resolve(false); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`serveur arrêté (code ${code})`)); });
  });
  if (listening) return `http://127.0.0.1:${port}`;
  child.kill('SIGKILL');
  return startServer(t, env);
}

export const post = (base, route, body) => fetch(`${base}/api/watchparty/${route}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}).then((res) => res.json());

export function waitFor(socket, event, accept = () => true, timeout = 3000) {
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

export async function connect(t, base, roomId, token, nickname) {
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

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Salon ouvert par « Hôte » sur le film, avec ses invités (`guests` : leurs
// pseudos) connectés dans l'ordre.
export async function openRoom(t, { guests = ['Invité'], syncMode, democratic = false, env } = {}) {
  const base = await startServer(t, env);
  const created = await post(base, 'create', { nickname: 'Hôte', media: FILM, syncMode });
  const host = await connect(t, base, created.roomId, created.hostToken, 'Hôte');
  const sockets = [];
  const tokens = [];
  for (const nickname of guests) {
    const joined = await post(base, 'join', { roomCode: created.roomCode, nickname });
    tokens.push(joined.token);
    sockets.push(await connect(t, base, created.roomId, joined.token, nickname));
  }
  if (democratic) {
    // L'annonce du mode arrive chez chacun avant cet état : elle ne se mêle pas
    // au chat écouté ensuite.
    const switched = [host, ...sockets].map((socket) => waitFor(socket, 'control:state', (s) => s.controlMode === 'democratic'));
    host.emit('control:setMode', { mode: 'democratic' });
    await Promise.all(switched);
  }
  return {
    base,
    roomId: created.roomId,
    roomCode: created.roomCode,
    hostToken: created.hostToken,
    host,
    guests: sockets,
    tokens,
    guest: sockets[0],
    guestToken: tokens[0],
  };
}
